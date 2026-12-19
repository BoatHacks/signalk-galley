// SPEC 2.19 and 2.20: base prep of single ingredients. Served lines, warnings
// and the base prep offer.
const { EPSILON, dayInfo, dayDate, cookedServings, isRecipeSlot, mealIndex } = require('./plan')
const { isoDate } = require('./dates')

function finite (v) {
  return typeof v === 'number' && Number.isFinite(v)
}

// Base prep steps of a tracked ingredient with at least one shelf life, or null.
function basePrepSteps (ing) {
  if (!ing || ing.untracked || !ing.basePrep || !ing.basePrep.label) return null
  const bp = ing.basePrep
  if (!finite(bp.chilledShelfLifeDays) && !finite(bp.frozenShelfLifeDays)) return null
  return bp
}

// Shelf life of a base prep item for a storage class: the ingredient's own,
// else the config default portion shelf life.
function basePrepShelfLife (ing, storage, config) {
  const bp = ing && ing.basePrep
  const own = bp ? (storage === 'frozen' ? bp.frozenShelfLifeDays : bp.chilledShelfLifeDays) : null
  if (finite(own)) return own
  return storage === 'frozen' ? config.portionShelfLife.frozen : config.portionShelfLife.chilled
}

// Galley minutes for preparing `amount`: active minutes scaled by amount /
// reference amount, plus cook minutes once.
function basePrepMinutes (steps, amount) {
  const active = finite(steps.activeMinutes) ? steps.activeMinutes : 0
  const cook = finite(steps.cookMinutes) ? steps.cookMinutes : 0
  const ref = finite(steps.refAmount) && steps.refAmount > 0 ? steps.refAmount : null
  return Math.round((ref ? active * amount / ref : active) + cook)
}

// Raw amount of one ingredient a recipe slot needs at its cooked servings.
function slotIngredientAmount (snapshot, slot, ingredientId) {
  if (!isRecipeSlot(slot)) return 0
  const recipe = snapshot.recipes[slot.recipeId]
  if (!recipe) return 0
  const factor = cookedServings(snapshot.plan, slot) / recipe.yield
  return recipe.lines
    .filter(l => l.ingredientId === ingredientId)
    .reduce((sum, l) => sum + (l.amount || 0) * factor, 0)
}

// slotId -> Map(ingredientId -> base prep session) for sessions that are not
// skipped. These lines add nothing to requirements (SPEC 2.19).
function servedLines (snapshot) {
  const out = new Map()
  for (const bp of snapshot.basePrep || []) {
    if (bp.state === 'skipped') continue
    for (const slotId of bp.slotIds || []) {
      if (!out.has(slotId)) out.set(slotId, new Map())
      const m = out.get(slotId)
      if (!m.has(bp.ingredientId)) m.set(bp.ingredientId, bp)
    }
  }
  return out
}

// SPEC 2.19 warnings, each with slotId, day and mealId.
function basePrepIssues (snapshot, config) {
  const issues = []
  for (const bp of snapshot.basePrep || []) {
    if (bp.state !== 'planned' && bp.state !== 'cooked') continue
    const ing = snapshot.ingredients[bp.ingredientId]
    const lastDay = bp.day + basePrepShelfLife(ing, bp.storage, config)
    const served = snapshot.slots.filter(s => (bp.slotIds || []).includes(s.id))
    const open = served.filter(s => s.state === 'planned')
    for (const s of open) {
      if (s.day < bp.day || s.day > lastDay) {
        issues.push({ kind: 'base-prep-window', slotId: s.id, day: s.day, mealId: s.mealId, basePrepId: bp.id, ingredientId: bp.ingredientId, prepDay: bp.day, lastDay })
      }
    }
    if (bp.state === 'planned') {
      const needed = served.reduce((sum, s) => sum + (s.state === 'skipped' ? 0 : slotIngredientAmount(snapshot, s, bp.ingredientId)), 0)
      const amount = bp.amount + (bp.stockAmount || 0)
      if (needed > amount + EPSILON) {
        for (const s of open) {
          issues.push({ kind: 'base-prep-short', slotId: s.id, day: s.day, mealId: s.mealId, basePrepId: bp.id, ingredientId: bp.ingredientId, needed, amount })
        }
      }
    }
  }
  return issues
}

// Prepared items of one ingredient with stock at the plan's site:
// [{ amount, expiresAt }] (SPEC 2.19).
function preparedStock (snapshot, stock, ingredientId) {
  const out = []
  if (!stock) return out
  for (const m of snapshot.mappings) {
    if (m.ingredientId !== ingredientId || !m.prepared || m.basePrepId) continue
    const item = stock.items[m.itemId]
    if (!item || !(item.quantity > 0)) continue
    out.push({ amount: m.opened ? m.packSize : item.quantity * m.packSize, expiresAt: isoDate(item.expiresAt) })
  }
  return out
}

// Stock amount planned sessions of an ingredient still claim: each one's
// stock amount, capped at what its planned served slots need.
function claimedStock (snapshot, ingredientId) {
  let claimed = 0
  for (const bp of snapshot.basePrep || []) {
    if (bp.ingredientId !== ingredientId || bp.state !== 'planned' || !(bp.stockAmount > 0)) continue
    const open = snapshot.slots.filter(s => s.state === 'planned' && (bp.slotIds || []).includes(s.id))
    const needed = open.reduce((sum, s) => sum + slotIngredientAmount(snapshot, s, ingredientId), 0)
    claimed += Math.min(bp.stockAmount, needed)
  }
  return claimed
}

// SPEC 2.19: with stock known, planned sessions claiming more prepared stock
// than the site holds. One warning per planned served slot of those sessions.
function basePrepStockIssues (snapshot, stock) {
  const issues = []
  if (!stock) return issues
  const ids = new Set((snapshot.basePrep || []).filter(b => b.state === 'planned' && b.stockAmount > 0).map(b => b.ingredientId))
  for (const ingredientId of ids) {
    const onHand = preparedStock(snapshot, stock, ingredientId).reduce((sum, e) => sum + e.amount, 0)
    const claimed = claimedStock(snapshot, ingredientId)
    if (claimed <= onHand + EPSILON) continue
    for (const bp of snapshot.basePrep) {
      if (bp.ingredientId !== ingredientId || bp.state !== 'planned' || !(bp.stockAmount > 0)) continue
      for (const s of snapshot.slots.filter(x => x.state === 'planned' && (bp.slotIds || []).includes(x.id))) {
        issues.push({ kind: 'base-prep-stock', slotId: s.id, day: s.day, mealId: s.mealId, basePrepId: bp.id, ingredientId, claimed, onHand })
      }
    }
  }
  return issues
}

// Prep day for a group starting at `day`: that day, or the last non-passage
// day before its passage run (-1 for a run starting on day 0).
function prepDayFor (plan, day) {
  let d = day
  while (d >= 0 && dayInfo(plan, d).passage) d--
  return d
}

// SPEC 2.20. stock: { items } or null. Returns { groups: [{ id, ingredientId,
// label, prepDay, storage, shelfLife, needed, stockAmount, amount (to
// prepare), skipPrep, minutes, minutesSeparate, uses: [{ slotId, day, mealId,
// amount, minutes }] }] } in date order.
function basePrepOffer (snapshot, config, stock) {
  const { plan } = snapshot
  const served = servedLines(snapshot)
  const order = (a, b) => a.day - b.day || mealIndex(plan, a.mealId) - mealIndex(plan, b.mealId)
  const slots = snapshot.slots.filter(s => s.state === 'planned' && isRecipeSlot(s)).sort(order)
  const groups = []
  for (const ing of Object.values(snapshot.ingredients).sort((a, b) => a.name.localeCompare(b.name))) {
    const steps = basePrepSteps(ing)
    if (!steps) continue
    const uses = []
    for (const slot of slots) {
      const s = served.get(slot.id)
      if (s && s.has(ing.id)) continue
      const amount = slotIngredientAmount(snapshot, slot, ing.id)
      if (amount > EPSILON) uses.push({ slotId: slot.id, day: slot.day, mealId: slot.mealId, amount, minutes: basePrepMinutes(steps, amount) })
    }
    const storage = finite(steps.chilledShelfLifeDays) ? 'chilled' : 'frozen'
    const shelfLife = storage === 'chilled' ? steps.chilledShelfLifeDays : steps.frozenShelfLifeDays
    const prepared = preparedStock(snapshot, stock, ing.id)
    let used = claimedStock(snapshot, ing.id)
    let i = 0
    while (i < uses.length) {
      const prepDay = prepDayFor(plan, uses[i].day)
      const group = []
      while (i < uses.length && uses[i].day <= prepDay + shelfLife) group.push(uses[i++])
      if (!group.length) {
        // The first slot's passage run starts more than a shelf life after
        // the prep day; it can't be prepared ahead.
        i++
        continue
      }
      const needed = group.reduce((sum, u) => sum + u.amount, 0)
      const lastDate = dayDate(plan, group[group.length - 1].day)
      const fresh = prepared.filter(e => !e.expiresAt || e.expiresAt >= lastDate).reduce((sum, e) => sum + e.amount, 0)
      let stockAmount = Math.max(0, Math.min(needed, fresh - used))
      if (stockAmount < EPSILON) stockAmount = 0
      if (group.length < 2 && prepDay >= group[0].day && stockAmount === 0) continue
      used += stockAmount
      const amount = needed - stockAmount < EPSILON ? 0 : needed - stockAmount
      groups.push({
        id: `${ing.id}:${prepDay}:${group[0].slotId}`,
        ingredientId: ing.id,
        label: steps.label,
        prepDay,
        storage,
        shelfLife,
        needed,
        stockAmount,
        amount,
        skipPrep: amount === 0,
        minutes: amount > 0 ? basePrepMinutes(steps, amount) : 0,
        minutesSeparate: group.reduce((sum, u) => sum + u.minutes, 0),
        uses: group
      })
    }
  }
  groups.sort((a, b) => a.prepDay - b.prepDay || a.ingredientId.localeCompare(b.ingredientId))
  return { groups }
}

// Base prep sessions for the accepted uses (POST
// /plans/:id/base-prep-offer/apply). selection: [{ day, meal, ingredientId }].
// Each session needs the summed amount of its chosen uses only; the group's
// stock amount covers as much of it as it can, the rest is prepared.
function applyBasePrepOffer (offer, selection) {
  const key = (day, meal, ingredientId) => `${day}|${meal}|${ingredientId}`
  const wanted = new Set(selection.map(s => key(s.day, s.meal, s.ingredientId)))
  const sessions = []
  for (const g of offer.groups) {
    const chosen = g.uses.filter(u => wanted.has(key(u.day, u.mealId, g.ingredientId)))
    for (const u of chosen) wanted.delete(key(u.day, u.mealId, g.ingredientId))
    if (!chosen.length) continue
    const needed = chosen.reduce((sum, u) => sum + u.amount, 0)
    const stockAmount = Math.min(g.stockAmount || 0, needed)
    sessions.push({
      day: g.prepDay,
      ingredientId: g.ingredientId,
      storage: g.storage,
      amount: needed - stockAmount < EPSILON ? 0 : needed - stockAmount,
      stockAmount,
      slotIds: chosen.map(u => u.slotId)
    })
  }
  const unknown = Array.from(wanted, k => {
    const [day, meal, ingredientId] = k.split('|')
    return { day: Number(day), meal, ingredientId }
  })
  return { sessions, unknown }
}

module.exports = {
  basePrepSteps,
  basePrepShelfLife,
  basePrepMinutes,
  slotIngredientAmount,
  servedLines,
  basePrepIssues,
  basePrepStockIssues,
  preparedStock,
  basePrepOffer,
  applyBasePrepOffer
}
