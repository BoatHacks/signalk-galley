// SPEC 2.7 to 2.14: the stowage writes for one cook, computed from a stock
// snapshot without writing anything (ARCHITECTURE.md 2.5). The cook executor
// stores the result in cook_journal and runs it.
//
// Operations:
//   { op: 'consume', itemId, units, note }               unopened packs used
//   { op: 'useOpened', itemId, mappingId, note }          opened item used up: delete item and mapping
//   { op: 'reduceOpened', mappingId, packSize }           opened item partly used (galley only)
//   { op: 'createOpened', ingredientId, sourceItemId, sourceMappingId, name, packSize, expiresAt, locationId, note, basePrepId }
//                                                        basePrepId set: a base prep item (SPEC 2.19)
//   { op: 'createPortion', recipeId, recipeName, name, quantity, storage, expiresAt, locationId, createdBy, note }
//   { op: 'eatPortion', itemId, units, note }             portion servings eaten; delete at 0
const { isoDate, addDays } = require('./dates')
const { EPSILON } = require('./plan')
const { shelfLife } = require('./portions')

function byExpiry (a, b) {
  if (a.expiresAt === b.expiresAt) return 0
  if (a.expiresAt === null) return 1
  if (b.expiresAt === null) return -1
  return a.expiresAt < b.expiresAt ? -1 : 1
}

function locationFor (config, siteId, storageClass) {
  const l = config.storageLocations.find(x => x.siteId === siteId && x.storageClass === storageClass)
  return l ? l.locationId : null
}

function minDate (a, b) {
  if (!a) return b
  if (!b) return a
  return a < b ? a : b
}

// input:
//   recipe, servings (cooked servings), ingredients (by id), mappings (list),
//   stock ({ items } with site quantities), cookDate, config, siteId, label
//   (text for notes, e.g. "Chili, plan Crossing day 2 dinner"), servedBy
//   (optional, ingredientId -> base prep session id whose item this cook
//   takes that ingredient from first, SPEC 2.19)
// Returns { ops, shortfalls: [{ ingredientId, missing }] }.
function deductIngredients (input) {
  const { recipe, servings, ingredients, mappings, stock, cookDate, config, siteId, label } = input
  const servedBy = input.servedBy || {}
  const ops = []
  const shortfalls = []
  const remainingUnits = new Map() // itemId -> units left in this computation
  const openedLeft = new Map() // mappingId -> pack size left
  const note = `signalk-galley: ${label}`
  const factor = servings / recipe.yield

  for (const line of recipe.lines) {
    const ing = ingredients[line.ingredientId]
    if (!ing || ing.untracked) continue // SPEC 2.18
    let need = (line.amount || 0) * factor
    if (need <= EPSILON) continue

    const candidates = []
    for (const m of mappings) {
      if (m.ingredientId !== ing.id) continue
      // Base prep items serve only the lines their session serves; prepared
      // items serve lines any session serves (SPEC 2.19).
      if (m.basePrepId && m.basePrepId !== servedBy[ing.id]) continue
      if (m.prepared && !servedBy[ing.id]) continue
      const item = stock.items[m.itemId]
      if (!item) continue
      const units = remainingUnits.has(m.itemId) ? remainingUnits.get(m.itemId) : item.quantity
      if (!(units > 0)) continue
      const expiresAt = isoDate(item.expiresAt)
      if (m.opened) {
        if (expiresAt && expiresAt < cookDate) continue // SPEC 2.10
        const size = openedLeft.has(m.id) ? openedLeft.get(m.id) : m.packSize
        if (size <= EPSILON) continue
        candidates.push({ opened: true, basePrep: Boolean(m.basePrepId || m.prepared), mapping: m, item, expiresAt, size })
      } else if (m.prepared) {
        if (expiresAt && expiresAt < cookDate) continue
        candidates.push({ opened: false, basePrep: true, mapping: m, item, expiresAt, units })
      } else {
        candidates.push({ opened: false, mapping: m, item, expiresAt, units })
      }
    }
    const ordered = candidates.filter(c => c.basePrep).sort(byExpiry)
      .concat(candidates.filter(c => c.opened && !c.basePrep).sort(byExpiry))
      .concat(candidates.filter(c => !c.opened && !c.basePrep).sort(byExpiry))

    for (const c of ordered) {
      if (need <= EPSILON) break
      if (c.opened) {
        if (need >= c.size - EPSILON) {
          ops.push({ op: 'useOpened', itemId: c.item.id, mappingId: c.mapping.id, note })
          need -= c.size
          openedLeft.set(c.mapping.id, 0)
          remainingUnits.set(c.item.id, 0)
        } else {
          const left = c.size - need
          ops.push({ op: 'reduceOpened', mappingId: c.mapping.id, packSize: left })
          openedLeft.set(c.mapping.id, left)
          need = 0
        }
        continue
      }
      const pack = c.mapping.packSize
      const whole = Math.min(c.units, Math.floor(need / pack + EPSILON))
      let used = whole
      let rest = need - whole * pack
      if (rest < EPSILON) rest = 0
      let opened = null
      if (rest > 0 && c.units > whole) {
        used += 1 // the partly used pack leaves the source item either way
        // SPEC 2.21: an item counted in g or ml has no opened pack to keep;
        // less than one base unit left of a kg or l is not kept either.
        const keep = !c.mapping.itemUnit || pack - rest >= 1 - EPSILON
        if (keep && typeof ing.openedShelfLifeDays === 'number') {
          // SPEC 2.8: the remainder becomes an opened item
          const storage = ing.openedStorageClass || ing.storageClass
          opened = {
            op: 'createOpened',
            ingredientId: ing.id,
            sourceItemId: c.item.id,
            sourceMappingId: c.mapping.id,
            prepared: Boolean(c.mapping.prepared),
            name: `${c.item.name} (opened)`,
            packSize: pack - rest,
            expiresAt: minDate(addDays(cookDate, ing.openedShelfLifeDays), isoDate(c.item.expiresAt)),
            locationId: locationFor(config, siteId, storage) || c.item.locationId || null,
            note
          }
        }
        // SPEC 2.9: without an opened shelf life the pack counts as consumed.
        rest = 0
      }
      if (used > 0) {
        ops.push({ op: 'consume', itemId: c.item.id, units: used, note })
        remainingUnits.set(c.item.id, c.units - used)
        need = Math.max(0, need - used * pack)
      }
      if (opened) ops.push(opened)
    }
    if (need > EPSILON) shortfalls.push({ ingredientId: ing.id, missing: need })
  }
  return { ops, shortfalls }
}

// SPEC 2.11 to 2.13: the portion item a cook creates, or null.
function portionOp (input) {
  const { recipe, quantity, storage, cookDate, config, siteId, createdBy, kind } = input
  if (!(quantity > 0)) return null
  const word = kind === 'prep' ? 'prepped' : 'leftovers'
  return {
    op: 'createPortion',
    recipeId: recipe.id,
    recipeName: recipe.name,
    name: `${recipe.name} (${word}) ${cookDate}`,
    quantity: Math.round(quantity),
    storage,
    expiresAt: addDays(cookDate, shelfLife(recipe, storage, config)),
    locationId: locationFor(config, siteId, storage),
    createdBy,
    note: `signalk-galley: ${recipe.name} ${word}`
  }
}

// SPEC 2.14: eating servings from portion items of one recipe, earliest
// expiry first, skipping expired ones. portions: portion records;
// stock: { items }. Returns { ops, missing }.
function eatPortions (input) {
  const { recipeId, servings, portions, stock, cookDate, label } = input
  const candidates = portions
    .filter(p => p.recipeId === recipeId && stock.items[p.itemId] && stock.items[p.itemId].quantity > 0)
    .map(p => ({ itemId: p.itemId, units: stock.items[p.itemId].quantity, expiresAt: isoDate(stock.items[p.itemId].expiresAt) }))
    .filter(c => !c.expiresAt || c.expiresAt >= cookDate)
    .sort(byExpiry)
  const ops = []
  let need = servings
  for (const c of candidates) {
    if (need <= EPSILON) break
    const units = Math.min(c.units, Math.ceil(need - EPSILON))
    ops.push({ op: 'eatPortion', itemId: c.itemId, units, note: `signalk-galley: ${label}` })
    need -= units
  }
  return { ops, missing: Math.max(0, need) }
}

// SPEC 2.19: the base prep item a cooked base prep session creates.
function basePrepItemOp (input) {
  const { ingredient, basePrepId, amount, storage, cookDate, config, siteId, shelfLife } = input
  const label = ingredient.basePrep && ingredient.basePrep.label ? ingredient.basePrep.label : 'prepped'
  return {
    op: 'createOpened',
    ingredientId: ingredient.id,
    sourceItemId: null,
    sourceMappingId: null,
    basePrepId,
    name: `${ingredient.name} (${label}) ${cookDate}`,
    packSize: amount,
    expiresAt: addDays(cookDate, shelfLife),
    locationId: locationFor(config, siteId, storage),
    note: `signalk-galley: ${ingredient.name} ${label}`
  }
}

module.exports = { deductIngredients, portionOp, eatPortions, locationFor, basePrepItemOp }
