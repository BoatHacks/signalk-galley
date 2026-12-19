const test = require('node:test')
const assert = require('node:assert')
const { computeRequirements } = require('../../plugin/planner/requirements')
const { buildShoppingList, renderShoppingListText, renderShoppingListChecklist, packMapping } = require('../../plugin/planner/shoppingList')
const f = require('../helpers/fixtures')

const tomatoes = f.ingredient('tomatoes', { name: 'canned tomatoes', category: 'canned and jarred' })
const pasta = f.ingredient('pasta', { category: 'dry goods' })
const salt = f.ingredient('salt', { untracked: true, category: 'spices and condiments' })
const oregano = f.ingredient('oregano', { untracked: true, category: 'spices and condiments' })
const sauce = f.recipe('sauce', [['tomatoes', 800], ['pasta', 500], ['salt', null], ['oregano', null]], { yield: 4 })

function list (mappings, stockItems, servings) {
  const snap = f.snapshot({
    ingredients: [tomatoes, pasta, salt, oregano],
    recipes: [sauce],
    mappings,
    slots: [f.slot('s1', 0, 'dinner', { recipeId: 'sauce', cookedServings: servings || 4 })]
  })
  const stock = stockItems ? f.stock(stockItems) : null
  return buildShoppingList(computeRequirements(snap, stock), snap, stock)
}

function line (l, id) {
  return l.lines.find(x => x.ingredientId === id)
}

test('2.4: lines round up to whole packs of the preferred mapping', () => {
  const l = list([
    f.mapping('big', 'tomatoes', 'i-big', 2500),
    f.mapping('small', 'tomatoes', 'i-small', 400, { preferred: true })
  ], [{ id: 'i-small', quantity: 1, name: 'Chopped tomatoes 400 g' }])
  const t = line(l, 'tomatoes')
  assert.strictEqual(t.amount, 400)
  assert.strictEqual(t.itemId, 'i-small')
  assert.strictEqual(t.packs, 1)
  assert.strictEqual(t.itemName, 'Chopped tomatoes 400 g')
})

test('2.4: without a preferred mapping the largest pack size is used', () => {
  const m = packMapping('tomatoes', [
    f.mapping('a', 'tomatoes', 'i1', 400),
    f.mapping('b', 'tomatoes', 'i2', 800),
    f.mapping('c', 'tomatoes', 'i3', 1200, { opened: true })
  ])
  assert.strictEqual(m.id, 'b')
})

test('2.4: a shortfall that is an exact multiple of the pack size buys no extra pack', () => {
  const l = list([f.mapping('m', 'tomatoes', 'i1', 400)], [], 8)
  assert.strictEqual(line(l, 'tomatoes').amount, 1600)
  assert.strictEqual(line(l, 'tomatoes').packs, 4)
})

test('2.5: an unmapped ingredient is listed in base units with a not-mapped flag', () => {
  const l = list([f.mapping('m', 'tomatoes', 'i1', 400)], [])
  const p = line(l, 'pasta')
  assert.strictEqual(p.notMapped, true)
  assert.strictEqual(p.amount, 500)
  assert.strictEqual(p.unit, 'g')
  assert.strictEqual(p.packs, undefined)
})

test('ingredients fully covered by stock are not listed', () => {
  const l = list([f.mapping('m', 'pasta', 'i1', 500)], [{ id: 'i1', quantity: 3 }])
  assert.strictEqual(line(l, 'pasta'), undefined)
})

test('2.18: untracked ingredients are listed without amount when out of stock or unmapped', () => {
  const l = list([f.mapping('m', 'salt', 'salt-item', 500)], [{ id: 'salt-item', quantity: 0 }])
  assert.deepStrictEqual(line(l, 'salt'), {
    ingredientId: 'salt', name: 'salt', category: 'spices and condiments', untracked: true, notMapped: false
  })
  assert.strictEqual(line(l, 'oregano').notMapped, true)
})

test('2.18: an untracked ingredient with stock is not listed', () => {
  const l = list([f.mapping('m', 'salt', 'salt-item', 500)], [{ id: 'salt-item', quantity: 1 }])
  assert.strictEqual(line(l, 'salt'), undefined)
})

test('SPEC 5: without stock every untracked ingredient and the full amounts are listed', () => {
  const l = list([f.mapping('m', 'salt', 'salt-item', 500), f.mapping('t', 'tomatoes', 'i1', 400)], null)
  assert.strictEqual(l.stockKnown, false)
  assert.ok(line(l, 'salt'))
  assert.strictEqual(line(l, 'tomatoes').packs, 2)
})

test('plain text groups lines by category', () => {
  const l = list([f.mapping('t', 'tomatoes', 'i1', 400)], [{ id: 'i1', quantity: 0, name: 'Chopped tomatoes' }], 8)
  const text = renderShoppingListText(l, { title: 'Test plan' })
  assert.strictEqual(text, [
    'Test plan',
    '',
    'CANNED AND JARRED',
    '- canned tomatoes: 4 x 400 g (Chopped tomatoes)',
    '',
    'DRY GOODS',
    '- pasta: 1 kg (not mapped)',
    '',
    'SPICES AND CONDIMENTS',
    '- oregano (not mapped)',
    '- salt (not mapped)',
    ''
  ].join('\n'))
})

test('checklist export: one section per category, one unchecked item per line', () => {
  const l = list([f.mapping('m', 'tomatoes', 'i1', 400)], [{ id: 'i1', quantity: 0, name: 'Tomatoes 400 g' }])
  const doc = renderShoppingListChecklist(l, { name: 'Shopping: Trip (2027-01-02)' })
  assert.deepStrictEqual(doc, {
    name: 'Shopping: Trip (2027-01-02)',
    items: [
      { type: 'section', label: 'canned and jarred' },
      { type: 'item', label: 'canned tomatoes: 2 x 400 g (Tomatoes 400 g)', checked: false },
      { type: 'section', label: 'dry goods' },
      { type: 'item', label: 'pasta: 500 g (not mapped)', checked: false },
      { type: 'section', label: 'spices and condiments' },
      { type: 'item', label: 'oregano (not mapped)', checked: false },
      { type: 'item', label: 'salt (not mapped)', checked: false }
    ]
  })
})
