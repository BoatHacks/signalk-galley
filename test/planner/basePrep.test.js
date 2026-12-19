const test = require('node:test')
const assert = require('node:assert')
const { basePrepOffer, applyBasePrepOffer, basePrepIssues, basePrepStockIssues, basePrepMinutes } = require('../../plugin/planner/basePrep')
const { computeRequirements } = require('../../plugin/planner/requirements')
const { deductIngredients } = require('../../plugin/planner/deduction')
const f = require('../helpers/fixtures')

const steps = { label: 'peeled and boiled', refAmount: 1000, activeMinutes: 15, cookMinutes: 25, chilledShelfLifeDays: 3, frozenShelfLifeDays: null }
const potato = f.ingredient('potato', { category: 'fresh produce', basePrep: steps })
const onion = f.ingredient('onion', { baseUnit: 'pc' })
// yield 4; 800 g potatoes per batch
const hash = f.recipe('hash', [['potato', 800], ['onion', 1]])
const salad = f.recipe('salad', [['potato', 400]])
const soup = f.recipe('soup', [['onion', 2]])

function snap (opts) {
  return f.snapshot(Object.assign({ ingredients: [potato, onion], recipes: [hash, salad, soup] }, opts))
}

test('2.19: batch minutes scale active minutes by amount and add cook minutes once', () => {
  assert.strictEqual(basePrepMinutes(steps, 2000), 55)
  assert.strictEqual(basePrepMinutes(steps, 500), 33)
})

test('2.20: slots using the ingredient within its shelf life form one group from the first slot day', () => {
  const s = snap({
    days: 6,
    slots: [
      f.slot('a', 0, 'dinner', { recipeId: 'hash' }), // 2 servings: 400 g
      f.slot('b', 2, 'lunch', { recipeId: 'salad' }), // 200 g
      f.slot('c', 3, 'dinner', { recipeId: 'hash', cookedServings: 4 }), // 800 g
      f.slot('d', 4, 'dinner', { recipeId: 'hash' }), // day 4 > 0 + 3: next group, alone
      f.slot('e', 1, 'dinner', { recipeId: 'soup' })
    ]
  })
  const offer = basePrepOffer(s, f.config())
  assert.strictEqual(offer.groups.length, 1)
  const g = offer.groups[0]
  assert.strictEqual(g.prepDay, 0)
  assert.strictEqual(g.storage, 'chilled')
  assert.deepStrictEqual(g.uses.map(u => [u.slotId, u.amount]), [['a', 400], ['b', 200], ['c', 800]])
  assert.strictEqual(g.amount, 1400)
  assert.strictEqual(g.minutes, 46) // 15 x 1.4 + 25
  assert.strictEqual(g.minutesSeparate, 31 + 28 + 37)
  assert.strictEqual(g.id, 'potato:0:a')
})

test('2.20: a single slot on a passage day moves the prep to the day before the passage', () => {
  const s = snap({
    days: 4,
    passage: [0, 1],
    slots: [f.slot('a', 1, 'dinner', { recipeId: 'hash' })]
  })
  const g = basePrepOffer(s, f.config()).groups[0]
  assert.strictEqual(g.prepDay, -1)
  assert.deepStrictEqual(g.uses.map(u => u.slotId), ['a'])
})

test('2.20: a single slot on a harbour day and slots already served are not offered', () => {
  const s = snap({
    days: 4,
    slots: [
      f.slot('a', 0, 'dinner', { recipeId: 'hash' }),
      f.slot('b', 1, 'dinner', { recipeId: 'hash' })
    ],
    basePrep: [f.basePrep('bp', 0, 'potato', 400, ['b'])]
  })
  assert.deepStrictEqual(basePrepOffer(s, f.config()).groups, [])
})

test('2.20: ingredients without base prep steps or untracked ones are never offered', () => {
  const s = snap({
    days: 3,
    ingredients: [f.ingredient('potato'), onion],
    slots: [f.slot('a', 0, 'dinner', { recipeId: 'hash' }), f.slot('b', 1, 'dinner', { recipeId: 'hash' })]
  })
  assert.deepStrictEqual(basePrepOffer(s, f.config()).groups, [])
})

test('2.20: accepting part of a group sums the chosen slots only', () => {
  const s = snap({
    days: 4,
    slots: [
      f.slot('a', 0, 'dinner', { recipeId: 'hash' }),
      f.slot('b', 1, 'dinner', { recipeId: 'hash' }),
      f.slot('c', 2, 'dinner', { recipeId: 'salad' })
    ]
  })
  const r = applyBasePrepOffer(basePrepOffer(s, f.config()), [
    { day: 0, meal: 'dinner', ingredientId: 'potato' },
    { day: 2, meal: 'dinner', ingredientId: 'potato' },
    { day: 3, meal: 'dinner', ingredientId: 'potato' }
  ])
  assert.deepStrictEqual(r.sessions, [{ day: 0, ingredientId: 'potato', storage: 'chilled', amount: 600, stockAmount: 0, slotIds: ['a', 'c'] }])
  assert.deepStrictEqual(r.unknown, [{ day: 3, meal: 'dinner', ingredientId: 'potato' }])
})

test('2.19: a planned session adds its amount; served lines add nothing unless it is skipped', () => {
  const slots = [
    f.slot('a', 1, 'dinner', { recipeId: 'hash' }), // 400 g potato, 0.5 onion
    f.slot('b', 2, 'dinner', { recipeId: 'hash' })
  ]
  const req = bp => computeRequirements(snap({ days: 3, slots, basePrep: [bp] }), null)
  const potatoRow = r => r.ingredients.find(i => i.ingredientId === 'potato')
  let r = req(f.basePrep('bp', 0, 'potato', 1000, ['a', 'b']))
  assert.strictEqual(potatoRow(r).required, 1000)
  assert.deepStrictEqual(potatoRow(r).usedBy.map(u => u.kind), ['basePrep'])
  assert.strictEqual(r.ingredients.find(i => i.ingredientId === 'onion').required, 1)
  r = req(f.basePrep('bp', 0, 'potato', 1000, ['a', 'b'], { state: 'skipped' }))
  assert.strictEqual(potatoRow(r).required, 800)
  r = req(f.basePrep('bp', 0, 'potato', 1000, ['a', 'b'], { state: 'cooked' }))
  assert.strictEqual(potatoRow(r), undefined)
})

test('2.19: base prep items are not stock for unserved lines', () => {
  const s = snap({
    days: 2,
    slots: [f.slot('a', 0, 'dinner', { recipeId: 'hash' })],
    mappings: [
      f.mapping('raw', 'potato', 'sack', 1000),
      f.mapping('boiled', 'potato', 'box', 900, { opened: true, basePrepId: 'other' })
    ]
  })
  const r = computeRequirements(s, f.stock([{ id: 'sack', quantity: 1 }, { id: 'box', quantity: 1 }]))
  assert.strictEqual(r.ingredients.find(i => i.ingredientId === 'potato').onHand, 1000)
})

test('2.19: window and amount warnings for served slots', () => {
  const s = snap({
    days: 6,
    slots: [
      f.slot('a', 1, 'dinner', { recipeId: 'hash' }),
      f.slot('b', 5, 'dinner', { recipeId: 'hash' })
    ],
    basePrep: [f.basePrep('bp', 1, 'potato', 500, ['a', 'b'])]
  })
  const issues = basePrepIssues(s, f.config())
  assert.deepStrictEqual(issues.filter(i => i.kind === 'base-prep-window').map(i => [i.slotId, i.lastDay]), [['b', 4]])
  assert.deepStrictEqual(issues.filter(i => i.kind === 'base-prep-short').map(i => [i.slotId, i.needed, i.amount]), [['a', 800, 500], ['b', 800, 500]])
})

test('2.19: a served line takes from its base prep item first, then raw stock', () => {
  const mappings = [
    f.mapping('raw', 'potato', 'sack', 1000),
    f.mapping('boiled', 'potato', 'box', 300, { opened: true, basePrepId: 'bp' }),
    f.mapping('foreign', 'potato', 'box2', 900, { opened: true, basePrepId: 'other' })
  ]
  const stock = f.stock([{ id: 'sack', quantity: 2 }, { id: 'box', quantity: 1 }, { id: 'box2', quantity: 1 }])
  const input = { recipe: hash, servings: 2, ingredients: { potato, onion }, mappings, stock, cookDate: '2027-06-01', config: f.config(), siteId: 's1', label: 'x' }
  const served = deductIngredients(Object.assign({ servedBy: { potato: 'bp' } }, input))
  assert.deepStrictEqual(served.ops.filter(o => o.op !== 'createOpened').map(o => [o.op, o.itemId || o.mappingId]), [['useOpened', 'box'], ['consume', 'sack']])
  const unserved = deductIngredients(input)
  assert.deepStrictEqual(unserved.ops.map(o => [o.op, o.itemId]), [['consume', 'sack']])
})

test('2.20: prepared stock that covers a group turns the offer into skipping the prep', () => {
  const s = snap({
    days: 4,
    slots: [
      f.slot('a', 0, 'dinner', { recipeId: 'hash' }), // 400 g
      f.slot('b', 1, 'dinner', { recipeId: 'hash' })
    ],
    mappings: [f.mapping('jar', 'potato', 'jars', 500, { prepared: true })]
  })
  const offer = st => basePrepOffer(s, f.config(), f.stock(st)).groups[0]
  let g = offer([{ id: 'jars', quantity: 2, expiresAt: '2028-01-01' }])
  assert.deepStrictEqual([g.needed, g.stockAmount, g.amount, g.skipPrep, g.minutes], [800, 800, 0, true, 0])
  g = offer([{ id: 'jars', quantity: 1, expiresAt: '2028-01-01' }])
  assert.deepStrictEqual([g.stockAmount, g.amount, g.skipPrep], [500, 300, false])
  // a jar expiring before the last meal does not count
  g = offer([{ id: 'jars', quantity: 2, expiresAt: '2027-06-01' }])
  assert.deepStrictEqual([g.stockAmount, g.amount], [0, 800])
  const r = applyBasePrepOffer(basePrepOffer(s, f.config(), f.stock([{ id: 'jars', quantity: 1 }])), [{ day: 1, meal: 'dinner', ingredientId: 'potato' }])
  assert.deepStrictEqual(r.sessions.map(x => [x.amount, x.stockAmount]), [[0, 400]])
})

test('2.20: a single harbour meal is offered when prepared stock covers it', () => {
  const s = snap({
    days: 2,
    slots: [f.slot('a', 0, 'dinner', { recipeId: 'hash' })],
    mappings: [f.mapping('jar', 'potato', 'jars', 500, { prepared: true })]
  })
  assert.strictEqual(basePrepOffer(s, f.config(), null).groups.length, 0)
  assert.strictEqual(basePrepOffer(s, f.config(), f.stock([{ id: 'jars', quantity: 1 }])).groups[0].skipPrep, true)
})

test('2.19: stock-only sessions add nothing to requirements and warn when the jars are gone', () => {
  const s = snap({
    days: 3,
    slots: [f.slot('a', 1, 'dinner', { recipeId: 'hash' })],
    mappings: [f.mapping('jar', 'potato', 'jars', 500, { prepared: true }), f.mapping('raw', 'potato', 'sack', 1000)],
    basePrep: [f.basePrep('bp', 0, 'potato', 0, ['a'], { stockAmount: 400 })]
  })
  const r = computeRequirements(s, f.stock([{ id: 'jars', quantity: 0 }, { id: 'sack', quantity: 1 }]))
  assert.strictEqual(r.ingredients.find(i => i.ingredientId === 'potato'), undefined)
  assert.deepStrictEqual(basePrepStockIssues(s, f.stock([{ id: 'jars', quantity: 1 }])), [])
  assert.deepStrictEqual(basePrepStockIssues(s, f.stock([{ id: 'jars', quantity: 0 }])).map(i => [i.slotId, i.claimed, i.onHand]), [['a', 400, 0]])
})

test('2.19: prepared items serve only served lines and never round the shopping list', () => {
  const mappings = [f.mapping('raw', 'potato', 'sack', 1000), f.mapping('jar', 'potato', 'jars', 500, { prepared: true })]
  const stock = f.stock([{ id: 'sack', quantity: 2 }, { id: 'jars', quantity: 1 }])
  const input = { recipe: hash, servings: 2, ingredients: { potato, onion }, mappings, stock, cookDate: '2027-06-01', config: f.config(), siteId: 's1', label: 'x' }
  assert.deepStrictEqual(deductIngredients(Object.assign({ servedBy: { potato: 'bp' } }, input)).ops.map(o => [o.op, o.itemId]), [['consume', 'jars']])
  assert.deepStrictEqual(deductIngredients(input).ops.map(o => [o.op, o.itemId]), [['consume', 'sack']])
  const { packMapping } = require('../../plugin/planner/shoppingList')
  assert.strictEqual(packMapping('potato', [mappings[1]]), null)
})
