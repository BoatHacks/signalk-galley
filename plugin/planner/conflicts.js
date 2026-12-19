// SPEC 2.6 with the diet tag table of 2.1 and crew dislikes, and the
// planned-portion warnings of 2.14 and 2.15. Conflicts are warnings; nothing
// here blocks planning.
const { isoDate } = require('./dates')
const { dayDate, dayInfo, isPortionSlot, isItemSlot } = require('./plan')
const { plannedSourceIssues, sourceRef } = require('./portions')
const { basePrepIssues, basePrepStockIssues } = require('./basePrep')

// Recipe a slot serves: its own, or the recipe of its portion source.
function slotRecipeId (snapshot, slot) {
  if (slot.recipeId) return slot.recipeId
  if (!slot.portionSource) return null
  if (slot.portionSource.itemId) {
    const p = (snapshot.portions || []).find(x => x.itemId === slot.portionSource.itemId)
    return p ? p.recipeId : null
  }
  const ref = sourceRef(slot.portionSource)
  if (!ref) return null
  if (ref.kind === 'prep') {
    const prep = snapshot.prep.find(p => p.id === ref.id)
    return prep ? prep.recipeId : null
  }
  const src = snapshot.slots.find(s => s.id === ref.id)
  return src ? src.recipeId : null
}

// Diet, allergen and dislike conflicts of one recipe for the given crew ids.
function recipeDietConflicts (recipe, crewIds, snapshot, dietTags) {
  const out = []
  const seen = new Set()
  function add (c) {
    const key = [c.kind, c.crewId, c.ingredientId, c.allergen || c.dietTag, c.foodClass || ''].join('|')
    if (seen.has(key)) return
    seen.add(key)
    out.push(c)
  }
  for (const crewId of crewIds) {
    const member = snapshot.crew[crewId]
    if (!member) continue
    for (const line of recipe.lines) {
      const ing = snapshot.ingredients[line.ingredientId]
      if (!ing) continue
      for (const allergen of member.allergens || []) {
        if ((ing.allergens || []).includes(allergen)) {
          add({ kind: 'allergen', crewId, ingredientId: ing.id, allergen })
        }
      }
      if ((member.dislikes || []).includes(ing.id)) {
        add({ kind: 'dislike', crewId, ingredientId: ing.id })
      }
      for (const tag of member.dietTags || []) {
        const excluded = dietTags[tag] || []
        for (const foodClass of ing.foodClasses || []) {
          if (excluded.includes(foodClass)) {
            add({ kind: 'diet', crewId, ingredientId: ing.id, dietTag: tag, foodClass })
          }
        }
      }
    }
  }
  return out
}

// SPEC 2.2.5: an item slot is checked against the ingredients its items are
// mapped to, as if they were the lines of a recipe.
function itemSlotLines (snapshot, slot) {
  const ids = new Set(slot.items.map(i => i.itemId))
  const seen = new Set()
  const lines = []
  for (const m of snapshot.mappings) {
    if (!ids.has(m.itemId) || seen.has(m.ingredientId)) continue
    seen.add(m.ingredientId)
    lines.push({ ingredientId: m.ingredientId })
  }
  return lines
}

// snapshot: plan snapshot. stock: { items } or null. Returns a flat list of
// warnings, each with slotId, day and mealId.
function findConflicts (snapshot, config, stock) {
  const { plan } = snapshot
  const out = []
  for (const slot of snapshot.slots) {
    if (slot.state !== 'planned' && slot.state !== 'cooking') continue
    const base = { slotId: slot.id, day: slot.day, mealId: slot.mealId }
    const recipeId = slotRecipeId(snapshot, slot)
    const recipe = isItemSlot(slot) ? { lines: itemSlotLines(snapshot, slot) } : recipeId && snapshot.recipes[recipeId]
    if (recipe) {
      const crewIds = dayInfo(plan, slot.day).crew
      for (const c of recipeDietConflicts(recipe, crewIds, snapshot, config.dietTags)) {
        out.push(Object.assign({}, base, c))
      }
    }
    // Items of an item slot that stowage-mgmt no longer knows (SPEC 2.2).
    if (stock && slot.state === 'planned' && isItemSlot(slot)) {
      for (const it of slot.items) {
        if (!stock.items[it.itemId]) out.push(Object.assign({ kind: 'item-missing', itemId: it.itemId, itemName: it.name }, base))
      }
    }
    // Existing portion items (SPEC 2.14): gone from stock, or expired before
    // the slot's date.
    if (stock && slot.state === 'planned' && isPortionSlot(slot) && slot.portionSource.itemId) {
      const item = stock.items[slot.portionSource.itemId]
      if (!item || !(item.quantity > 0)) {
        out.push(Object.assign({ kind: 'portion-missing', itemId: slot.portionSource.itemId }, base))
      } else {
        const exp = isoDate(item.expiresAt)
        if (exp && exp < dayDate(plan, slot.day)) {
          out.push(Object.assign({ kind: 'portion-expired', itemId: slot.portionSource.itemId, expiresAt: exp }, base))
        }
      }
    }
  }
  return out.concat(plannedSourceIssues(snapshot, config), basePrepIssues(snapshot, config), basePrepStockIssues(snapshot, stock))
}

module.exports = { findConflicts, recipeDietConflicts, slotRecipeId }
