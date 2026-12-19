const test = require('node:test')
const assert = require('node:assert')
const { computeRequirements } = require('../../plugin/planner/requirements')
const { buildShoppingList, renderShoppingListText } = require('../../plugin/planner/shoppingList')
const { findConflicts } = require('../../plugin/planner/conflicts')
const { prepOffer } = require('../../plugin/planner/prepOffer')
const f = require('../helpers/fixtures')

const apple = f.ingredient('apple', { category: 'fresh produce', baseUnit: 'pc' })
const nuts = f.ingredient('nuts', { allergens: ['nuts'] })
const crumble = f.recipe('crumble', [['apple', 4]], { yield: 4 })

function snap (slots, extra) {
  return f.snapshot(Object.assign({
    ingredients: [apple, nuts],
    recipes: [crumble],
    mappings: [f.mapping('m1', 'apple', 'apples', 1), f.mapping('m2', 'nuts', 'trail', 500)],
    slots
  }, extra))
}

const snack = (id, day, items, extra) => f.slot(id, day, 'lunch', Object.assign({ items }, extra))

test('2.2.2: item slots need their items in stowage units, allocated in date order', () => {
  const s = snap([
    snack('s1', 0, [{ itemId: 'trail', name: 'Trail mix 500 g', quantity: 1 }, { itemId: 'apples', name: 'Apples', quantity: 2 }]),
    snack('s2', 1, [{ itemId: 'trail', name: 'Trail mix 500 g', quantity: 2 }]),
    snack('s3', 2, [{ itemId: 'trail', quantity: 5 }], { state: 'cooked' })
  ])
  const r = computeRequirements(s, f.stock([{ id: 'trail', name: 'Trail mix 500 g', quantity: 2 }, { id: 'apples', name: 'Apples', quantity: 10 }]))
  const trail = r.items.find(i => i.itemId === 'trail')
  assert.deepStrictEqual([trail.required, trail.onHand, trail.covered, trail.shortfall], [3, 2, 2, 1])
  assert.deepStrictEqual(trail.usedBy.map(u => u.id), ['s1', 's2'])
  assert.strictEqual(r.items.find(i => i.itemId === 'apples').shortfall, 0)
  assert.deepStrictEqual(r.ingredients, [])
})

test('2.2.2: ingredient requirements are covered from what item slots leave', () => {
  const s = snap([
    f.slot('d1', 0, 'dinner', { recipeId: 'crumble', cookedServings: 4 }),
    snack('s1', 1, [{ itemId: 'apples', quantity: 8 }])
  ])
  const r = computeRequirements(s, f.stock([{ id: 'apples', quantity: 10 }]))
  const row = r.ingredients.find(i => i.ingredientId === 'apple')
  // the snack on day 1 still takes its 8 apples first; 2 are left for the crumble
  assert.deepStrictEqual([row.required, row.onHand, row.covered, row.shortfall], [4, 2, 2, 2])
})

test('2.2.2: without stock, item slots list the full quantity as shortfall', () => {
  const r = computeRequirements(snap([snack('s1', 0, [{ itemId: 'trail', name: 'Trail mix', quantity: 2 }])]), null)
  assert.deepStrictEqual(r.items.map(i => [i.name, i.required, i.onHand, i.shortfall]), [['Trail mix', 2, null, 2]])
})

test('2.2.3: the shopping list names the item, in units, under its ingredient category', () => {
  const s = snap([snack('s1', 0, [{ itemId: 'apples', name: 'Apples', quantity: 3 }, { itemId: 'noodles', name: 'Noodle cup', quantity: 2 }])])
  const stock = f.stock([{ id: 'apples', name: 'Apples', quantity: 1 }, { id: 'noodles', name: 'Noodle cup', quantity: 0 }])
  const list = buildShoppingList(computeRequirements(s, stock), s, stock)
  assert.deepStrictEqual(list.lines.map(l => [l.name, l.category, l.units, l.item]), [
    ['Noodle cup', null, 2, true],
    ['Apples', 'fresh produce', 2, true]
  ])
  const text = renderShoppingListText(list)
  assert.match(text, /- Apples: 2 x/)
  assert.match(text, /OTHER\n- Noodle cup: 2 x/)
})

test('2.2.5: item slots are checked against the ingredients their items map to', () => {
  const s = snap([snack('s1', 0, [{ itemId: 'trail', quantity: 1 }, { itemId: 'unmapped', quantity: 1 }])], {
    crew: ['a'],
    crewMembers: [{ id: 'a', name: 'a', dietTags: [], allergens: ['nuts'], dislikes: [] }]
  })
  const c = findConflicts(s, f.config(), f.stock([{ id: 'trail', quantity: 1 }]))
  assert.deepStrictEqual(c.map(x => [x.kind, x.ingredientId || x.itemId]), [['allergen', 'nuts'], ['item-missing', 'unmapped']])
})

test('2.2.6: the prep offer leaves item slots alone', () => {
  const s = snap([snack('s1', 1, [{ itemId: 'trail', quantity: 1 }])], { passage: [1] })
  assert.deepStrictEqual(prepOffer(s, f.config()).runs, [])
})
