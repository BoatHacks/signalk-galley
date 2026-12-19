// Amount display (ARCHITECTURE.md 2.8): base units g, ml and pc, shown with an
// SI prefix to about three significant figures.

function threeSig (n) {
  if (n === 0) return '0'
  const abs = Math.abs(n)
  if (abs >= 1000) return String(Math.round(n))
  return String(Number(n.toPrecision(3)))
}

function formatAmount (value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  if (unit === 'g' && Math.abs(value) >= 1000) return threeSig(value / 1000) + ' kg'
  if (unit === 'ml' && Math.abs(value) >= 1000) return threeSig(value / 1000) + ' l'
  return threeSig(value) + ' ' + unit
}

// stowage-mgmt item units (free text, e.g. "g", "Kg", "L") that count an
// item in mass or volume: unit -> [base unit, base units per item unit].
const ITEM_UNITS = {
  g: ['g', 1],
  gr: ['g', 1],
  gram: ['g', 1],
  grams: ['g', 1],
  gramm: ['g', 1],
  kg: ['g', 1000],
  kilo: ['g', 1000],
  ml: ['ml', 1],
  cl: ['ml', 10],
  dl: ['ml', 100],
  l: ['ml', 1000],
  ltr: ['ml', 1000],
  liter: ['ml', 1000],
  litre: ['ml', 1000]
}

// Base units of `baseUnit` in one item unit, or null when the item unit is
// not a mass or volume unit of the same kind (SPEC 2.21).
function itemUnitFactor (itemUnit, baseUnit) {
  const key = String(itemUnit || '').trim().toLowerCase().replace(/\.$/, '')
  const entry = ITEM_UNITS[key]
  return entry && entry[0] === baseUnit ? entry[1] : null
}

// SPEC 2.21: mappings whose item is counted in g, kg, ml or l take their pack
// size from the item's unit instead of the stored pack size. Opened and base
// prep mappings are left alone: galley sets their pack size itself.
// ingredients: by id. stock: { items } or null. Returns a new list; changed
// mappings carry itemUnit (the item's unit as stowage-mgmt shows it).
function applyItemUnits (mappings, stock, ingredients) {
  if (!stock) return mappings
  return mappings.map(m => {
    if (m.opened || m.basePrepId) return m
    const item = stock.items[m.itemId]
    const ing = ingredients[m.ingredientId]
    if (!item || !ing) return m
    const factor = itemUnitFactor(item.unit, ing.baseUnit)
    if (factor === null) return m
    return Object.assign({}, m, { packSize: factor, itemUnit: item.unit.trim() })
  })
}

module.exports = { formatAmount, itemUnitFactor, applyItemUnits }
