// SPEC 2.4, 2.5, 2.18 and 2.2.3: shopping list from computed requirements, and its
// plain-text rendering.
const { EPSILON } = require('./plan')
const { formatAmount } = require('./units')

// Mapping used for pack rounding: the preferred one, else the largest pack.
// Opened mappings never count.
function packMapping (ingredientId, mappings) {
  const candidates = mappings.filter(m => m.ingredientId === ingredientId && !m.opened && !m.prepared)
  if (!candidates.length) return null
  const preferred = candidates.filter(m => m.preferred)
  const pool = preferred.length ? preferred : candidates
  return pool.reduce((best, m) => (m.packSize > best.packSize ? m : best))
}

// requirements: computeRequirements() result. stock (optional) supplies item
// names for the pack lines.
function buildShoppingList (requirements, snapshot, stock) {
  const lines = []
  for (const r of requirements.ingredients) {
    if (r.untracked) {
      // SPEC 2.18: listed without an amount when no mapped item has stock or
      // there is no mapping. With stock unknown, every untracked one is listed.
      if (r.mapped && r.inStock === true) continue
      lines.push({
        ingredientId: r.ingredientId,
        name: r.name,
        category: r.category,
        untracked: true,
        notMapped: !r.mapped
      })
      continue
    }
    if (!(r.shortfall > EPSILON)) continue
    const mapping = packMapping(r.ingredientId, snapshot.mappings)
    const line = {
      ingredientId: r.ingredientId,
      name: r.name,
      category: r.category,
      unit: r.unit,
      untracked: false,
      amount: r.shortfall,
      notMapped: !mapping
    }
    if (mapping) {
      line.itemId = mapping.itemId
      line.packSize = mapping.packSize
      line.packs = Math.ceil(r.shortfall / mapping.packSize - EPSILON)
      if (mapping.itemUnit) line.itemUnit = mapping.itemUnit // SPEC 2.21
      const item = stock && stock.items[mapping.itemId]
      line.itemName = item && item.name ? item.name : null
    }
    lines.push(line)
  }
  // SPEC 2.2.3: items planned in item slots, in stowage units.
  for (const r of requirements.items || []) {
    if (!(r.shortfall > EPSILON)) continue
    lines.push({
      itemId: r.itemId,
      name: r.name,
      category: r.category,
      untracked: false,
      item: true,
      units: r.shortfall,
      notMapped: false
    })
  }
  lines.sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name))
  return {
    stockKnown: requirements.stockKnown,
    lines,
    unresolved: requirements.unresolved
  }
}

function renderLine (l) {
  if (l.item) return `- ${l.name}: ${l.units} x`
  if (l.untracked) return `- ${l.name}${l.notMapped ? ' (not mapped)' : ''}`
  if (l.notMapped) return `- ${l.name}: ${formatAmount(l.amount, l.unit)} (not mapped)`
  // SPEC 2.21: an item counted in g, kg, ml or l is bought by amount.
  const pack = l.itemUnit ? formatAmount(l.packs * l.packSize, l.unit) : `${l.packs} x ${formatAmount(l.packSize, l.unit)}`
  return `- ${l.name}: ${pack}${l.itemName ? ` (${l.itemName})` : ''}`
}

// Plain text for printing or sharing (GET /plans/:id/shopping-list.txt).
function renderShoppingListText (list, opts) {
  const o = opts || {}
  const out = []
  if (o.title) out.push(o.title, '')
  if (!list.stockKnown) out.push('Stock unknown: stowage-mgmt is not available. Full amounts listed.', '')
  let category
  for (const l of list.lines) {
    if (l.category !== category) {
      if (category !== undefined) out.push('')
      category = l.category
      out.push((category || 'other').toUpperCase())
    }
    out.push(renderLine(l))
  }
  if (!list.lines.length) out.push('Nothing to buy.')
  if (list.unresolved.length) {
    out.push('', 'Not counted (unresolved recipe lines):')
    for (const u of list.unresolved) {
      for (const text of u.lines) out.push(`- ${u.recipeName}: ${text}`)
    }
  }
  return out.join('\n') + '\n'
}

// List document for signalk-checklist's POST /plugins/signalk-checklist/lists/import
// (GET /plans/:id/shopping-list.checklist.json): one section per category,
// one unchecked item per line, labelled like the text rendering. Unresolved
// recipe lines are left out because they are not counted.
function renderShoppingListChecklist (list, opts) {
  const o = opts || {}
  const items = []
  let category
  for (const l of list.lines) {
    if (l.category !== category) {
      category = l.category
      items.push({ type: 'section', label: category || 'other' })
    }
    items.push({ type: 'item', label: renderLine(l).slice(2), checked: false })
  }
  return { name: o.name || 'Shopping list', items }
}

module.exports = { buildShoppingList, renderShoppingListText, renderShoppingListChecklist, packMapping }
