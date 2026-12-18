const test = require('node:test')
const assert = require('node:assert')
const { computeRequirements } = require('../../plugin/planner/requirements')
const f = require('../helpers/fixtures')

const rice = f.ingredient('rice')
const beans = f.ingredient('beans')
const pepper = f.ingredient('pepper', { untracked: true })
const chili = f.recipe('chili', [['rice', 400], ['beans', 800], ['pepper', null]], { yield: 4 })

function row (result, id) {
  return result.ingredients.find(r => r.ingredientId === id)
}

test('2.1: required amount sums planned recipe slots and prep sessions, scaled by servings / yield', () => {
  const snap = f.snapshot({
    ingredients: [rice, beans, pepper],
    recipes: [chili],
    slots: [
      f.slot('s1', 0, 'dinner', { recipeId: 'chili', cookedServings: 2, eatenServings: 2 }),
      f.slot('s2', 1, 'dinner', { recipeId: 'chili', cookedServings: 6, eatenServings: 2 })
    ],
    prep: [f.prep('p1', -1, 'chili', 4)]
  })
  const r = computeRequirements(snap, null)
  // 2 + 6 + 4 = 12 servings = 3 batches
  assert.strictEqual(row(r, 'rice').required, 1200)
  assert.strictEqual(row(r, 'beans').required, 2400)
  assert.deepStrictEqual(row(r, 'rice').usedBy.map(u => u.id), ['p1', 's1', 's2'])
})

test('2.1: cooked, skipped and cooking slots and prep sessions add nothing; portion slots add nothing', () => {
  const snap = f.snapshot({
    ingredients: [rice, beans],
    recipes: [chili],
    slots: [
      f.slot('s1', 0, 'dinner', { recipeId: 'chili', state: 'cooked', cookedServings: 4 }),
      f.slot('s2', 1, 'dinner', { recipeId: 'chili', state: 'skipped', cookedServings: 4 }),
      f.slot('s3', 1, 'lunch', { recipeId: 'chili', state: 'cooking', cookedServings: 4 }),
      f.slot('s4', 2, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 2 })
    ],
    prep: [f.prep('p1', 0, 'chili', 4, { state: 'skipped' })]
  })
  const r = computeRequirements(snap, null)
  assert.strictEqual(r.ingredients.length, 0)
})

test('2.2: eaten servings default to crew on board, cooked servings to eaten', () => {
  const snap = f.snapshot({
    crew: ['a', 'b', 'c'],
    ingredients: [rice, beans],
    recipes: [chili],
    slots: [f.slot('s1', 0, 'dinner', { recipeId: 'chili' })]
  })
  const r = computeRequirements(snap, null)
  assert.strictEqual(row(r, 'rice').required, 300)
})

test('2.3 and SPEC 5: without stock, on hand is unknown and shortfall is the full amount', () => {
  const snap = f.snapshot({
    ingredients: [rice, beans],
    recipes: [chili],
    mappings: [f.mapping('m1', 'rice', 'i1', 1000)],
    slots: [f.slot('s1', 0, 'dinner', { recipeId: 'chili', cookedServings: 4 })]
  })
  const r = computeRequirements(snap, null)
  assert.strictEqual(r.stockKnown, false)
  assert.strictEqual(row(r, 'rice').onHand, null)
  assert.strictEqual(row(r, 'rice').shortfall, 400)
})

test('2.5: an ingredient without mapping counts as zero on hand', () => {
  const snap = f.snapshot({
    ingredients: [rice, beans],
    recipes: [chili],
    mappings: [f.mapping('m1', 'rice', 'i1', 1000)],
    slots: [f.slot('s1', 0, 'dinner', { recipeId: 'chili', cookedServings: 4 })]
  })
  const r = computeRequirements(snap, f.stock([{ id: 'i1', quantity: 1 }]))
  assert.strictEqual(row(r, 'beans').mapped, false)
  assert.strictEqual(row(r, 'beans').onHand, 0)
  assert.strictEqual(row(r, 'beans').shortfall, 800)
  assert.strictEqual(row(r, 'rice').mapped, true)
  assert.strictEqual(row(r, 'rice').onHand, 1000)
  assert.strictEqual(row(r, 'rice').shortfall, 0)
})

test('on hand sums quantity x pack size over all mapped items', () => {
  const snap = f.snapshot({
    ingredients: [rice, beans],
    recipes: [chili],
    mappings: [f.mapping('m1', 'beans', 'i1', 400), f.mapping('m2', 'beans', 'i2', 250)],
    slots: [f.slot('s1', 0, 'dinner', { recipeId: 'chili', cookedServings: 8 })]
  })
  const r = computeRequirements(snap, f.stock([{ id: 'i1', quantity: 2 }, { id: 'i2', quantity: 3 }]))
  assert.strictEqual(row(r, 'beans').onHand, 1550)
  assert.strictEqual(row(r, 'beans').shortfall, 50)
})

test('2.10: an opened item covers only slots dated on or before its expiry', () => {
  const milk = f.ingredient('milk', { baseUnit: 'ml', openedShelfLifeDays: 3 })
  const porridge = f.recipe('porridge', [['milk', 400]], { yield: 2 })
  const snap = f.snapshot({
    startDate: '2027-06-01',
    ingredients: [milk],
    recipes: [porridge],
    mappings: [f.mapping('m1', 'milk', 'open1', 500, { opened: true })],
    slots: [
      f.slot('s1', 0, 'breakfast', { recipeId: 'porridge', cookedServings: 1 }),
      f.slot('s2', 2, 'breakfast', { recipeId: 'porridge', cookedServings: 2 })
    ]
  })
  // expires 2027-06-02: covers day 0 (200 ml), not day 2
  const r = computeRequirements(snap, f.stock([{ id: 'open1', quantity: 1, expiresAt: '2027-06-02' }]))
  assert.strictEqual(row(r, 'milk').onHand, 500)
  assert.strictEqual(row(r, 'milk').covered, 200)
  assert.strictEqual(row(r, 'milk').shortfall, 400)
})

test('2.10: opened items are allocated before unopened ones, each earliest expiry first', () => {
  const milk = f.ingredient('milk', { baseUnit: 'ml', openedShelfLifeDays: 3 })
  const porridge = f.recipe('porridge', [['milk', 300]], { yield: 1 })
  const snap = f.snapshot({
    startDate: '2027-06-01',
    ingredients: [milk],
    recipes: [porridge],
    mappings: [
      f.mapping('m1', 'milk', 'carton', 1000),
      f.mapping('m2', 'milk', 'open1', 300, { opened: true })
    ],
    slots: [
      f.slot('s1', 0, 'breakfast', { recipeId: 'porridge', cookedServings: 1 }),
      f.slot('s2', 3, 'breakfast', { recipeId: 'porridge', cookedServings: 1 })
    ]
  })
  // Opened 300 ml expires day 1: covers day 0 entirely; day 3 from the carton.
  const r = computeRequirements(snap, f.stock([
    { id: 'carton', quantity: 1, expiresAt: '2027-07-01' },
    { id: 'open1', quantity: 1, expiresAt: '2027-06-02' }
  ]))
  assert.strictEqual(row(r, 'milk').covered, 600)
  assert.strictEqual(row(r, 'milk').shortfall, 0)
})

test('2.10: an expired opened item does not count, an unopened one past its date still does', () => {
  const milk = f.ingredient('milk', { baseUnit: 'ml' })
  const porridge = f.recipe('porridge', [['milk', 300]], { yield: 1 })
  const snap = f.snapshot({
    startDate: '2027-06-10',
    ingredients: [milk],
    recipes: [porridge],
    mappings: [
      f.mapping('m1', 'milk', 'uht', 200),
      f.mapping('m2', 'milk', 'open1', 300, { opened: true })
    ],
    slots: [f.slot('s1', 0, 'breakfast', { recipeId: 'porridge', cookedServings: 1 })]
  })
  const r = computeRequirements(snap, f.stock([
    { id: 'uht', quantity: 1, expiresAt: '2027-06-01' },
    { id: 'open1', quantity: 1, expiresAt: '2027-06-05' }
  ]))
  assert.strictEqual(row(r, 'milk').covered, 200)
  assert.strictEqual(row(r, 'milk').shortfall, 100)
})

test('2.18: untracked ingredients are not summed and report whether a mapped item has stock', () => {
  const snap = f.snapshot({
    ingredients: [rice, beans, pepper],
    recipes: [chili],
    mappings: [f.mapping('m1', 'pepper', 'pep', 50)],
    slots: [f.slot('s1', 0, 'dinner', { recipeId: 'chili', cookedServings: 4 })]
  })
  let r = computeRequirements(snap, f.stock([{ id: 'pep', quantity: 0 }]))
  assert.strictEqual(row(r, 'pepper').untracked, true)
  assert.strictEqual(row(r, 'pepper').required, null)
  assert.strictEqual(row(r, 'pepper').inStock, false)
  r = computeRequirements(snap, f.stock([{ id: 'pep', quantity: 1 }]))
  assert.strictEqual(row(r, 'pepper').inStock, true)
  r = computeRequirements(snap, null)
  assert.strictEqual(row(r, 'pepper').inStock, null)
})

test('SPEC 5: recipes with unresolved lines are listed with the events that use them', () => {
  const r1 = f.recipe('soup', [['rice', 100]], { unresolvedLines: ['1 bunch lovage'] })
  const snap = f.snapshot({
    ingredients: [rice],
    recipes: [r1],
    slots: [f.slot('s1', 0, 'lunch', { recipeId: 'soup' })]
  })
  const r = computeRequirements(snap, null)
  assert.deepStrictEqual(r.unresolved.map(u => [u.recipeId, u.lines, u.usedBy.map(x => x.id)]), [['soup', ['1 bunch lovage'], ['s1']]])
})

test('2.14: portion slots take from portion items of the same recipe, earliest expiry first, skipping expired ones', () => {
  const snap = f.snapshot({
    startDate: '2027-06-01',
    recipes: [chili],
    portions: [
      { itemId: 'pA', recipeId: 'chili', storage: 'chilled', cookDate: '2027-05-30' },
      { itemId: 'pB', recipeId: 'chili', storage: 'frozen', cookDate: '2027-05-01' },
      { itemId: 'pC', recipeId: 'chili', storage: 'chilled', cookDate: '2027-05-20' }
    ],
    slots: [
      f.slot('s1', 0, 'dinner', { portionSource: { itemId: 'pB' }, eatenServings: 2 }),
      f.slot('s2', 1, 'dinner', { portionSource: { itemId: 'pB' }, eatenServings: 3 })
    ]
  })
  const stock = f.stock([
    { id: 'pA', quantity: 2, expiresAt: '2027-06-02' },
    { id: 'pB', quantity: 4, expiresAt: '2027-08-01' },
    { id: 'pC', quantity: 5, expiresAt: '2027-05-25' }
  ])
  const r = computeRequirements(snap, stock)
  assert.deepStrictEqual(r.portions.map(p => [p.slotId, p.covered, p.shortfall, p.itemIds]), [
    ['s1', 2, 0, ['pA']],
    ['s2', 3, 0, ['pB']]
  ])
})
