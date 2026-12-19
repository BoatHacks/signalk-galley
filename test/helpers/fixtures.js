// Builders for planner snapshots (ARCHITECTURE.md 2.4) used by the planner
// tests.
const { resolveConfig } = require('../../plugin/config')

function ingredient (id, extra) {
  return Object.assign({
    id,
    name: id,
    category: 'dry goods',
    untracked: false,
    baseUnit: 'g',
    storageClass: 'ambient',
    openedShelfLifeDays: null,
    openedStorageClass: null,
    allergens: [],
    foodClasses: []
  }, extra)
}

function recipe (id, lines, extra) {
  return Object.assign({
    id,
    name: id,
    yield: 4,
    prepMinutes: 10,
    cookMinutes: 20,
    reheatMinutes: null,
    chilledShelfLifeDays: null,
    frozenShelfLifeDays: null,
    lines: lines.map(([ingredientId, amount]) => ({ ingredientId, amount, note: null })),
    unresolvedLines: []
  }, extra)
}

function mapping (id, ingredientId, itemId, packSize, extra) {
  return Object.assign({ id, ingredientId, itemId, packSize, preferred: false, opened: false, sourceMappingId: null }, extra)
}

function slot (id, day, mealId, extra) {
  return Object.assign({
    id,
    day,
    mealId,
    state: 'planned',
    recipeId: null,
    cookedServings: null,
    eatenServings: null,
    leftoverStorage: null,
    portionSource: null,
    items: []
  }, extra)
}

function prep (id, day, recipeId, servings, extra) {
  return Object.assign({ id, day, recipeId, servings, storage: 'chilled', state: 'planned' }, extra)
}

function basePrep (id, day, ingredientId, amount, slotIds, extra) {
  return Object.assign({ id, day, ingredientId, amount, storage: 'chilled', state: 'planned', slotIds }, extra)
}

function byId (list) {
  const o = {}
  for (const x of list) o[x.id] = x
  return o
}

// opts: days, crew (ids on board every day), passage (day indices), meals,
// slots, prep, recipes, ingredients, mappings, crewMembers, portions.
function snapshot (opts) {
  const o = opts || {}
  const days = o.days || 3
  const crewIds = o.crew || ['a', 'b']
  const passage = new Set(o.passage || [])
  const dayInfo = {}
  for (let d = 0; d < days; d++) dayInfo[d] = { crew: crewIds.slice(), passage: passage.has(d) }
  if (o.dayInfo) Object.assign(dayInfo, o.dayInfo)
  const meals = (o.meals || ['breakfast', 'lunch', 'dinner']).map(m => ({ id: m, name: m, time: null }))
  return {
    plan: { id: 'p1', name: 'Test plan', siteId: 's1', startDate: o.startDate || '2027-06-01', days, state: 'draft', meals, dayInfo },
    slots: o.slots || [],
    prep: o.prep || [],
    basePrep: o.basePrep || [],
    recipes: byId(o.recipes || []),
    ingredients: byId(o.ingredients || []),
    mappings: o.mappings || [],
    crew: byId(o.crewMembers || crewIds.map(id => ({ id, name: id, dietTags: [], allergens: [] }))),
    portions: o.portions || []
  }
}

// items: [{ id, quantity, expiresAt, name }]
function stock (items) {
  const o = { items: {} }
  for (const i of items) o.items[i.id] = Object.assign({ name: i.id, expiresAt: null }, i)
  return o
}

function config (options) {
  return resolveConfig(options || {})
}

module.exports = { ingredient, recipe, mapping, slot, prep, basePrep, snapshot, stock, config }
