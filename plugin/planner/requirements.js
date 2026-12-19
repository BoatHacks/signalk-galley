// SPEC 2.1, 2.2, 2.5, 2.10, 2.14 and 2.18: ingredient requirements of a plan
// and date-ordered allocation of stock to them.
const { isoDate } = require('./dates')
const {
  EPSILON,
  dayDate,
  compareEvents,
  eatenServings,
  isPortionSlot,
  isItemSlot,
  plannedCookEvents
} = require('./plan')
const { servedLines } = require('./basePrep')

// Stock entries for one ingredient: every mapped item with stock at the
// plan's site, as base-unit amounts.
function stockEntries (ingredientId, mappings, stock) {
  const entries = []
  for (const m of mappings) {
    if (m.ingredientId !== ingredientId) continue
    const item = stock.items[m.itemId]
    if (!item || !(item.quantity > 0)) continue
    if (m.basePrepId || m.prepared) continue // only for lines a base prep session serves (SPEC 2.19)
    entries.push({
      itemId: m.itemId,
      mappingId: m.id,
      opened: Boolean(m.opened),
      expiresAt: isoDate(item.expiresAt),
      remaining: item.quantity * m.packSize
    })
  }
  return entries
}

function byExpiry (a, b) {
  if (a.expiresAt === b.expiresAt) return 0
  if (a.expiresAt === null) return 1
  if (b.expiresAt === null) return -1
  return a.expiresAt < b.expiresAt ? -1 : 1
}

// Takes up to `amount` from the entries for an event dated `date`. Opened
// items go first by earliest expiry and never cover a date after their
// expiry (SPEC 2.10); unopened items follow by earliest expiry.
function allocate (entries, amount, date) {
  const opened = entries.filter(e => e.opened && (e.expiresAt === null || e.expiresAt >= date)).sort(byExpiry)
  const unopened = entries.filter(e => !e.opened).sort(byExpiry)
  let need = amount
  for (const e of opened.concat(unopened)) {
    if (need <= EPSILON) break
    const take = Math.min(e.remaining, need)
    e.remaining -= take
    need -= take
  }
  return amount - Math.max(0, need)
}

// snapshot: plan snapshot (ARCHITECTURE.md 2.4). stock: { items } or null
// when stowage-mgmt is unavailable.
function computeRequirements (snapshot, stock) {
  const { plan, recipes, ingredients, mappings } = snapshot
  const stockKnown = Boolean(stock)
  const itemResult = allocateItemSlots(snapshot, stock)
  stock = itemResult.remainingStock
  const events = plannedCookEvents(snapshot)
  const served = servedLines(snapshot)

  const tracked = new Map() // ingredientId -> { required, needs: [{ date, amount }], usedBy }
  const untracked = new Map() // ingredientId -> usedBy
  const unresolved = new Map() // recipeId -> usedBy

  for (const ev of events) {
    const ref = { kind: ev.kind, id: ev.id, day: ev.day, mealId: ev.mealId }
    let lines
    let factor = 1
    if (ev.kind === 'basePrep') {
      lines = [{ ingredientId: ev.ingredientId, amount: ev.amount }]
    } else {
      const recipe = recipes[ev.recipeId]
      if (!recipe) continue
      if (recipe.unresolvedLines && recipe.unresolvedLines.length) {
        if (!unresolved.has(recipe.id)) unresolved.set(recipe.id, [])
        unresolved.get(recipe.id).push(ref)
      }
      factor = ev.servings / recipe.yield
      const servedHere = ev.kind === 'slot' ? served.get(ev.id) : null
      lines = servedHere ? recipe.lines.filter(l => !servedHere.has(l.ingredientId)) : recipe.lines
    }
    for (const line of lines) {
      const ing = ingredients[line.ingredientId]
      if (!ing) continue
      if (ing.untracked) {
        if (!untracked.has(ing.id)) untracked.set(ing.id, [])
        untracked.get(ing.id).push(ref)
        continue
      }
      const amount = (line.amount || 0) * factor
      if (!tracked.has(ing.id)) tracked.set(ing.id, { required: 0, needs: [], usedBy: [] })
      const t = tracked.get(ing.id)
      t.required += amount
      t.needs.push({ date: dayDate(plan, ev.day), amount })
      if (!t.usedBy.some(u => u.kind === ref.kind && u.id === ref.id)) t.usedBy.push(ref)
    }
  }

  const result = []
  for (const [ingredientId, t] of tracked) {
    const ing = ingredients[ingredientId]
    const mapped = mappings.some(m => m.ingredientId === ingredientId && !m.opened && !m.prepared)
    const row = {
      ingredientId,
      name: ing.name,
      category: ing.category,
      unit: ing.baseUnit,
      untracked: false,
      mapped,
      required: t.required,
      onHand: null,
      covered: null,
      shortfall: t.required,
      usedBy: t.usedBy
    }
    if (stockKnown) {
      const entries = stockEntries(ingredientId, mappings, stock)
      row.onHand = entries.reduce((sum, e) => sum + e.remaining, 0)
      // needs are already in date order because events are
      let covered = 0
      for (const need of t.needs) covered += allocate(entries, need.amount, need.date)
      row.covered = covered
      row.shortfall = Math.max(0, t.required - covered)
      if (row.shortfall < EPSILON) row.shortfall = 0
    }
    result.push(row)
  }

  for (const [ingredientId, usedBy] of untracked) {
    const ing = ingredients[ingredientId]
    const mapped = mappings.some(m => m.ingredientId === ingredientId && !m.opened && !m.prepared)
    let inStock = null
    if (stockKnown) inStock = stockEntries(ingredientId, mappings, stock).length > 0
    result.push({
      ingredientId,
      name: ing.name,
      category: ing.category,
      unit: ing.baseUnit,
      untracked: true,
      mapped,
      inStock,
      required: null,
      onHand: null,
      covered: null,
      shortfall: null,
      usedBy
    })
  }

  result.sort((a, b) => a.name.localeCompare(b.name))

  return {
    stockKnown,
    ingredients: result,
    unresolved: Array.from(unresolved, ([recipeId, usedBy]) => ({
      recipeId,
      recipeName: recipes[recipeId].name,
      lines: recipes[recipeId].unresolvedLines.slice(),
      usedBy
    })),
    items: itemResult.items,
    portions: allocatePortions(snapshot, stock)
  }
}

// Category of an item for the shopping list (SPEC 2.2.3): the category of an
// ingredient the item is mapped to (unopened mappings first), else null.
function itemCategory (itemId, snapshot) {
  const ms = snapshot.mappings.filter(m => m.itemId === itemId)
    .sort((a, b) => Number(Boolean(a.opened)) - Number(Boolean(b.opened)))
  for (const m of ms) {
    const ing = snapshot.ingredients[m.ingredientId]
    if (ing && ing.category) return ing.category
  }
  return null
}

// SPEC 2.2.2: planned item slots take their items' site stock first, in date
// order. Returns per-item rows and a stock copy with the allocated units
// removed, for the ingredient allocation.
function allocateItemSlots (snapshot, stock) {
  const { plan } = snapshot
  const slots = snapshot.slots
    .filter(s => s.state === 'planned' && isItemSlot(s))
    .map(s => Object.assign({ kind: 'slot' }, s))
    .sort(compareEvents(plan))
  if (!slots.length) return { items: [], remainingStock: stock }

  const rows = new Map()
  const left = new Map()
  for (const slot of slots) {
    for (const it of slot.items) {
      if (!rows.has(it.itemId)) {
        const known = stock && stock.items[it.itemId]
        const onHand = stock ? (known && known.quantity > 0 ? known.quantity : 0) : null
        left.set(it.itemId, onHand || 0)
        rows.set(it.itemId, {
          itemId: it.itemId,
          name: (known && known.name) || it.name || it.itemId,
          category: itemCategory(it.itemId, snapshot),
          required: 0,
          onHand,
          covered: stock ? 0 : null,
          shortfall: 0,
          usedBy: []
        })
      }
      const row = rows.get(it.itemId)
      row.required += it.quantity
      row.usedBy.push({ kind: 'slot', id: slot.id, day: slot.day, mealId: slot.mealId })
      if (stock) {
        const take = Math.min(left.get(it.itemId), it.quantity)
        left.set(it.itemId, left.get(it.itemId) - take)
        row.covered += take
      }
    }
  }

  let remainingStock = stock
  if (stock) {
    remainingStock = { items: Object.assign({}, stock.items) }
    for (const [itemId, n] of left) {
      if (remainingStock.items[itemId]) remainingStock.items[itemId] = Object.assign({}, remainingStock.items[itemId], { quantity: n })
    }
  }
  const items = Array.from(rows.values())
  for (const row of items) row.shortfall = row.required - (stock ? row.covered : 0)
  items.sort((a, b) => a.name.localeCompare(b.name))
  return { items, remainingStock }
}

// SPEC 2.14: planned slots that eat from existing portion items take servings
// from portion items of the same recipe, earliest expiry first, in date
// order. Portion items expired before the slot's date are not used.
function allocatePortions (snapshot, stock) {
  const { plan } = snapshot
  const portionByItem = new Map((snapshot.portions || []).map(p => [p.itemId, p]))
  const slots = snapshot.slots
    .filter(s => s.state === 'planned' && isPortionSlot(s) && s.portionSource.itemId)
    .map(s => Object.assign({ kind: 'slot' }, s))
    .sort(compareEvents(plan))

  const remainingByItem = new Map()
  if (stock) {
    for (const p of portionByItem.values()) {
      const item = stock.items[p.itemId]
      if (item && item.quantity > 0) remainingByItem.set(p.itemId, item.quantity)
    }
  }

  const out = []
  for (const slot of slots) {
    const eaten = eatenServings(plan, slot)
    const source = portionByItem.get(slot.portionSource.itemId)
    const row = {
      slotId: slot.id,
      day: slot.day,
      mealId: slot.mealId,
      recipeId: source ? source.recipeId : null,
      eaten,
      covered: null,
      shortfall: null,
      itemIds: []
    }
    if (stock && source) {
      const date = dayDate(plan, slot.day)
      const candidates = Array.from(portionByItem.values())
        .filter(p => p.recipeId === source.recipeId && remainingByItem.get(p.itemId) > 0)
        .map(p => ({ itemId: p.itemId, expiresAt: isoDate(stock.items[p.itemId].expiresAt) }))
        .filter(c => c.expiresAt === null || c.expiresAt >= date)
        .sort(byExpiry)
      let need = eaten
      for (const c of candidates) {
        if (need <= EPSILON) break
        const take = Math.min(remainingByItem.get(c.itemId), need)
        remainingByItem.set(c.itemId, remainingByItem.get(c.itemId) - take)
        need -= take
        row.itemIds.push(c.itemId)
      }
      row.covered = eaten - Math.max(0, need)
      row.shortfall = Math.max(0, need)
    } else if (stock) {
      row.covered = 0
      row.shortfall = eaten
    }
    out.push(row)
  }
  return out
}

module.exports = { computeRequirements, allocate, stockEntries, allocateItemSlots }
