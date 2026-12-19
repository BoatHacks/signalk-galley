const test = require('node:test')
const assert = require('node:assert')
const { startTestServer } = require('../../test-helpers/server')
const { createFakeStowage } = require('../../test-helpers/fakeStowage')
const seed = require('../helpers/seed')

async function setup (t, withStowage) {
  const fake = withStowage === false ? null : createFakeStowage()
  if (fake) {
    fake.addItem({ id: 'trail', name: 'Trail mix 500 g', quantity: 3 })
    fake.addItem({ id: 'apples', name: 'Apples', quantity: 1 })
    fake.addItem({ id: 'noodles', name: 'Noodle cup', quantity: 2, transient: true })
  }
  const s = await startTestServer({ seedData: seed, stowage: fake, now: () => new Date('2027-06-01T12:00:00Z') })
  t.after(() => s.close())
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 3, crew: [] })).body
  const meal = name => plan.meals.find(m => m.name === name).id
  return { s, fake, plan, path: (day, name) => `/plans/${plan.id}/slots/${day}/${meal(name)}` }
}

test('2.2.1: a slot takes stowage items with whole-unit quantities and names from stowage-mgmt', async (t) => {
  const { s, plan, path } = await setup(t)
  let r = await s.put(path(0, 'snack'), { items: [{ itemId: 'trail', quantity: 1, name: 'typed' }, { itemId: 'apples', quantity: 2 }] })
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.state, 'planned')
  assert.deepStrictEqual(r.body.items, [
    { itemId: 'trail', name: 'Trail mix 500 g', quantity: 1 },
    { itemId: 'apples', name: 'Apples', quantity: 2 }
  ])
  for (const bad of [
    { items: [] },
    { items: [{ itemId: 'trail', quantity: 0.5 }] },
    { items: [{ itemId: 'trail', quantity: 1 }, { itemId: 'trail', quantity: 1 }] },
    { items: [{ itemId: 'nope', quantity: 1 }] }
  ]) {
    r = await s.put(path(0, 'snack'), bad)
    assert.strictEqual(r.status, 400, JSON.stringify(bad))
  }
  // switching to a recipe drops the items; clearing empties the slot
  r = await s.put(path(0, 'snack'), { recipeId: 'starter:chili' })
  assert.deepStrictEqual(r.body.items, [])
  r = await s.put(path(0, 'snack'), {})
  assert.strictEqual(r.body.state, 'empty')
  // editing the plan does not empty an item slot
  await s.put(path(1, 'lunch'), { items: [{ itemId: 'noodles', quantity: 2 }] })
  await s.put(`/plans/${plan.id}`, { name: 'Trip 2' })
  const slot = (await s.get(`/plans/${plan.id}`)).body.slots.find(x => x.day === 1)
  assert.strictEqual(slot.state, 'planned')
})

test('2.2.3: requirements and the shopping list carry item shortfalls', async (t) => {
  const { s, plan, path } = await setup(t)
  await s.put(path(0, 'snack'), { items: [{ itemId: 'apples', quantity: 2 }] })
  await s.put(path(1, 'snack'), { items: [{ itemId: 'apples', quantity: 2 }, { itemId: 'trail', quantity: 1 }] })
  const req = (await s.get(`/plans/${plan.id}/requirements`)).body
  assert.deepStrictEqual(req.items.map(i => [i.itemId, i.required, i.onHand, i.shortfall]), [['apples', 4, 1, 3], ['trail', 1, 3, 0]])
  const txt = await s.get(`/plans/${plan.id}/shopping-list.txt`)
  assert.match(txt.text, /- Apples: 3 x/)
})

test('2.2.4: eating an item slot deducts the items, deletes transient items at 0 and warns when short', async (t) => {
  const { s, fake, path } = await setup(t)
  await s.put(path(0, 'snack'), { items: [{ itemId: 'trail', quantity: 1 }, { itemId: 'apples', quantity: 2 }, { itemId: 'noodles', quantity: 2 }] })
  const r = await s.post(path(0, 'snack') + '/cook')
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.slot.state, 'cooked')
  assert.strictEqual(fake.items.get('trail').actual_quantity, 2)
  assert.strictEqual(fake.items.get('apples').actual_quantity, 0)
  assert.strictEqual(fake.items.has('noodles'), false)
  assert.deepStrictEqual(r.body.warnings, ['Apples: 1 not in stock'])
  assert.ok(fake.log.filter(l => l.itemId === 'trail').every(l => l.caller === 'signalk-galley'))
})

test('2.2.1: without stowage-mgmt the typed names are kept and eating is refused', async (t) => {
  const { s, path } = await setup(t, false)
  let r = await s.put(path(0, 'snack'), { items: [{ itemId: 'trail', quantity: 1, name: 'Trail mix' }] })
  assert.strictEqual(r.status, 200, r.text)
  assert.deepStrictEqual(r.body.items, [{ itemId: 'trail', name: 'Trail mix', quantity: 1 }])
  r = await s.post(path(0, 'snack') + '/cook')
  assert.strictEqual(r.status, 503)
})
