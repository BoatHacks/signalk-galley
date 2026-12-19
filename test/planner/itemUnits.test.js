const test = require('node:test')
const assert = require('node:assert')
const { itemUnitFactor, applyItemUnits } = require('../../plugin/planner/units')
const { deductIngredients } = require('../../plugin/planner/deduction')
const { renderShoppingListText } = require('../../plugin/planner/shoppingList')
const f = require('../helpers/fixtures')

const potatoes = f.ingredient('potatoes', { openedShelfLifeDays: 3 })
const milk = f.ingredient('milk', { baseUnit: 'ml', openedShelfLifeDays: 3 })
const ingredients = { potatoes, milk }

test('2.21: g, kg, ml, l and their spellings convert; other units and kinds do not', () => {
  assert.strictEqual(itemUnitFactor('g', 'g'), 1)
  assert.strictEqual(itemUnitFactor(' Kg ', 'g'), 1000)
  assert.strictEqual(itemUnitFactor('Gramm', 'g'), 1)
  assert.strictEqual(itemUnitFactor('L', 'ml'), 1000)
  assert.strictEqual(itemUnitFactor('ltr.', 'ml'), 1000)
  assert.strictEqual(itemUnitFactor('dl', 'ml'), 100)
  assert.strictEqual(itemUnitFactor('g', 'ml'), null)
  assert.strictEqual(itemUnitFactor('l', 'g'), null)
  assert.strictEqual(itemUnitFactor('can', 'g'), null)
  assert.strictEqual(itemUnitFactor(null, 'g'), null)
})

test('2.21: mappings take the pack size from the item unit; opened and base prep mappings keep theirs', () => {
  const stock = f.stock([
    { id: 'bag', quantity: 6250, unit: 'g' },
    { id: 'carton', quantity: 3, unit: 'L' },
    { id: 'open', quantity: 1, unit: 'g' },
    { id: 'prep', quantity: 1, unit: 'g' },
    { id: 'can', quantity: 2 }
  ])
  const out = applyItemUnits([
    f.mapping('m1', 'potatoes', 'bag', 1000),
    f.mapping('m2', 'milk', 'carton', 1),
    f.mapping('m3', 'potatoes', 'open', 300, { opened: true }),
    f.mapping('m4', 'potatoes', 'prep', 500, { basePrepId: 'bp' }),
    f.mapping('m5', 'potatoes', 'can', 400)
  ], stock, ingredients)
  assert.deepStrictEqual(out.map(m => [m.packSize, m.itemUnit || null]), [[1, 'g'], [1000, 'L'], [300, null], [500, null], [400, null]])
  assert.strictEqual(applyItemUnits([f.mapping('m1', 'potatoes', 'bag', 1000)], null, ingredients)[0].packSize, 1000)
})

function deduct (lines, mapping, item) {
  const stock = f.stock([item])
  const recipe = f.recipe('r', lines)
  return deductIngredients({
    recipe,
    servings: recipe.yield,
    ingredients,
    mappings: applyItemUnits([mapping], stock, ingredients),
    stock,
    cookDate: '2027-06-01',
    config: f.config(),
    siteId: 's1',
    label: 'test'
  })
}

test('2.21: deducting from an item counted in g rounds up to whole grams and creates no opened item', () => {
  const r = deduct([['potatoes', 350.4]], f.mapping('m1', 'potatoes', 'bag', 1000), { id: 'bag', quantity: 6250, unit: 'g' })
  assert.deepStrictEqual(r.ops.map(o => [o.op, o.units]), [['consume', 351]])
  assert.deepStrictEqual(r.shortfalls, [])
})

test('2.21: deducting from an item counted in l opens one litre for the remainder', () => {
  const r = deduct([['milk', 200]], f.mapping('m1', 'milk', 'carton', 1), { id: 'carton', name: 'Milk', quantity: 3, unit: 'l' })
  assert.deepStrictEqual(r.ops.map(o => [o.op, o.units || o.packSize]), [['consume', 1], ['createOpened', 800]])
})

test('2.21: the text shopping list shows an amount for items counted in g', () => {
  const txt = renderShoppingListText({
    stockKnown: true,
    unresolved: [],
    lines: [{ ingredientId: 'potatoes', name: 'Potatoes', category: 'produce', unit: 'g', amount: 5350, packs: 5350, packSize: 1, itemUnit: 'g', itemName: 'Potatoes' }]
  })
  assert.match(txt, /- Potatoes: 5\.35 kg \(Potatoes\)/)
})
