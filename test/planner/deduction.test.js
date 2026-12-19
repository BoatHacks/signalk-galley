const test = require('node:test')
const assert = require('node:assert')
const { deductIngredients, portionOp, eatPortions } = require('../../plugin/planner/deduction')
const f = require('../helpers/fixtures')

const tomatoes = f.ingredient('tomatoes', { openedShelfLifeDays: 3, openedStorageClass: 'chilled' })
const beans = f.ingredient('beans')
const salt = f.ingredient('salt', { untracked: true })

function run (recipe, mappings, items, extra) {
  return deductIngredients(Object.assign({
    recipe,
    servings: recipe.yield,
    ingredients: { tomatoes, beans, salt },
    mappings,
    stock: f.stock(items),
    cookDate: '2027-06-01',
    config: f.config({ storageLocations: [{ siteId: 's1', storageClass: 'chilled', locationId: 'fridge' }] }),
    siteId: 's1',
    label: 'test'
  }, extra))
}

test('2.7: earliest expiry first; untracked ingredients are not deducted (2.18)', () => {
  const r = run(f.recipe('r', [['beans', 800], ['salt', null]]), [
    f.mapping('m1', 'beans', 'late', 400),
    f.mapping('m2', 'beans', 'early', 400)
  ], [
    { id: 'late', quantity: 5, expiresAt: '2028-01-01' },
    { id: 'early', quantity: 1, expiresAt: '2027-07-01' }
  ])
  assert.deepStrictEqual(r.ops.map(o => [o.op, o.itemId, o.units]), [['consume', 'early', 1], ['consume', 'late', 1]])
  assert.deepStrictEqual(r.shortfalls, [])
})

test('2.8: a partly used pack becomes an opened item with the remainder, expiry capped at the source item', () => {
  const r = run(f.recipe('r', [['tomatoes', 500]]), [f.mapping('m1', 'tomatoes', 'can', 400)], [
    { id: 'can', name: 'Tomatoes 400 g', quantity: 3, expiresAt: '2027-06-03', locationId: 'locker' }
  ])
  assert.deepStrictEqual(r.ops.map(o => o.op), ['consume', 'createOpened'])
  assert.strictEqual(r.ops[0].units, 2)
  const opened = r.ops[1]
  assert.strictEqual(opened.packSize, 300)
  assert.strictEqual(opened.expiresAt, '2027-06-03') // cook date + 3 = 06-04, capped at 06-03
  assert.strictEqual(opened.locationId, 'fridge')
  assert.strictEqual(opened.name, 'Tomatoes 400 g (opened)')
})

test('2.8: opened items are used first; used fully they are deleted, partly their pack size shrinks', () => {
  const mappings = [
    f.mapping('m1', 'tomatoes', 'can', 400),
    f.mapping('mo', 'tomatoes', 'open1', 150, { opened: true })
  ]
  const items = [{ id: 'can', quantity: 2, expiresAt: '2028-01-01' }, { id: 'open1', quantity: 1, expiresAt: '2027-06-02' }]
  let r = run(f.recipe('r', [['tomatoes', 100]]), mappings, items)
  assert.deepStrictEqual(r.ops, [{ op: 'reduceOpened', mappingId: 'mo', packSize: 50 }])
  r = run(f.recipe('r', [['tomatoes', 550]]), mappings, items)
  assert.deepStrictEqual(r.ops.map(o => [o.op, o.itemId || o.mappingId, o.units]), [['useOpened', 'open1', undefined], ['consume', 'can', 1]])
})

test('2.9: without an opened shelf life a partly used pack counts as consumed', () => {
  const r = run(f.recipe('r', [['beans', 500]]), [f.mapping('m1', 'beans', 'b', 400)], [{ id: 'b', quantity: 3 }])
  assert.deepStrictEqual(r.ops.map(o => [o.op, o.units]), [['consume', 2]])
})

test('2.10: expired opened items are skipped', () => {
  const r = run(f.recipe('r', [['tomatoes', 100]]), [
    f.mapping('m1', 'tomatoes', 'can', 400),
    f.mapping('mo', 'tomatoes', 'old', 300, { opened: true })
  ], [{ id: 'can', quantity: 1 }, { id: 'old', quantity: 1, expiresAt: '2027-05-30' }])
  assert.deepStrictEqual(r.ops.map(o => o.op), ['consume', 'createOpened'])
})

test('missing stock is reported as a shortfall', () => {
  const r = run(f.recipe('r', [['beans', 1000]]), [f.mapping('m1', 'beans', 'b', 400)], [{ id: 'b', quantity: 1 }])
  assert.deepStrictEqual(r.shortfalls, [{ ingredientId: 'beans', missing: 600 }])
})

test('2.11 to 2.13: portion items are named, sized and dated by storage', () => {
  const recipe = f.recipe('chili', [], { name: 'Chili', chilledShelfLifeDays: 4 })
  const p = portionOp({ kind: 'slot', recipe, quantity: 2, storage: 'chilled', cookDate: '2027-06-01', config: f.config(), siteId: 's1', createdBy: { slotId: 's' } })
  assert.strictEqual(p.name, 'Chili (leftovers) 2027-06-01')
  assert.strictEqual(p.expiresAt, '2027-06-05')
  const q = portionOp({ kind: 'prep', recipe, quantity: 6, storage: 'frozen', cookDate: '2027-06-01', config: f.config(), siteId: 's1', createdBy: { prepId: 'p' } })
  assert.strictEqual(q.name, 'Chili (prepped) 2027-06-01')
  assert.strictEqual(q.expiresAt, '2027-08-30') // config default 90 days frozen
  assert.strictEqual(portionOp({ kind: 'slot', recipe, quantity: 0, storage: 'chilled', cookDate: '2027-06-01', config: f.config() }), null)
})

test('2.14: eating takes portions of the same recipe, earliest expiry first, skipping expired ones', () => {
  const portions = [
    { itemId: 'a', recipeId: 'chili' },
    { itemId: 'b', recipeId: 'chili' },
    { itemId: 'c', recipeId: 'chili' },
    { itemId: 'd', recipeId: 'other' }
  ]
  const stock = f.stock([
    { id: 'a', quantity: 2, expiresAt: '2027-06-05' },
    { id: 'b', quantity: 2, expiresAt: '2027-06-03' },
    { id: 'c', quantity: 9, expiresAt: '2027-05-31' },
    { id: 'd', quantity: 9, expiresAt: '2027-06-02' }
  ])
  const r = eatPortions({ recipeId: 'chili', servings: 3, portions, stock, cookDate: '2027-06-01', label: 'x' })
  assert.deepStrictEqual(r.ops.map(o => [o.itemId, o.units]), [['b', 2], ['a', 1]])
  assert.strictEqual(r.missing, 0)
})
