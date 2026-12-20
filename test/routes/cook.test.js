const test = require('node:test')
const assert = require('node:assert')
const { startTestServer } = require('../../test-helpers/server')
const { createFakeStowage } = require('../../test-helpers/fakeStowage')
const seed = require('../helpers/seed')

async function setup (t, fakeOpts) {
  const fake = createFakeStowage(fakeOpts)
  const can = fake.addItem({ id: 'can', name: 'Tomatoes 400 g', quantity: 4, expires_at: '2028-01-01' })
  const bean = fake.addItem({ id: 'bean', name: 'Kidney beans 400 g', quantity: 2, expires_at: '2028-01-01' })
  const onion = fake.addItem({ id: 'onion', name: 'Onions', quantity: 5 })
  const s = await startTestServer({
    seedData: seed,
    stowage: fake,
    now: () => new Date('2027-06-01T12:00:00Z'),
    options: { storageLocations: [{ siteId: 'site-boat', storageClass: 'chilled', locationId: 'loc-fridge' }] }
  })
  t.after(() => s.close())
  await s.post('/ingredients/ing:tomatoes/mappings', { itemId: can, packSize: 400 })
  await s.post('/ingredients/ing:beans/mappings', { itemId: bean, packSize: 400 })
  await s.post('/ingredients/ing:onion/mappings', { itemId: onion, packSize: 1 })
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 3, crew: [] })).body
  return { s, fake, plan, dinner: plan.meals.find(m => m.name === 'dinner').id }
}

test('cooking a slot deducts stock, opens a pack and stores leftovers as a portion item', async (t) => {
  const { s, fake, plan, dinner } = await setup(t)
  // Chili yields 4: 600 g tomatoes, 400 g beans, 1 onion. Cook 4, eat 2.
  await s.put(`/plans/${plan.id}/slots/0/${dinner}`, { recipeId: 'starter:chili', servings: 4, eaten: 2 })
  const r = await s.post(`/plans/${plan.id}/slots/0/${dinner}/cook`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.slot.state, 'cooked')
  assert.strictEqual(fake.items.get('can').actual_quantity, 2)
  assert.strictEqual(fake.items.get('bean').actual_quantity, 1)
  assert.strictEqual(fake.items.get('onion').actual_quantity, 4)
  const created = Array.from(fake.items.values()).filter(i => i.transient)
  assert.deepStrictEqual(created.map(i => [i.name, i.actual_quantity, i.location_id, i.expires_at]).sort(), [
    ['Chili (leftovers) 2027-06-01', 2, 'loc-fridge', '2027-06-04'],
    ['Tomatoes 400 g (opened)', 1, 'loc-fridge', '2027-06-04']
  ])
  const openedMapping = (await s.get('/ingredients/ing:tomatoes/mappings')).body.find(m => m.opened)
  assert.strictEqual(openedMapping.packSize, 200)
  const portions = (await s.get('/portions')).body.portions
  assert.deepStrictEqual(portions.map(p => [p.recipeName, p.servingsLeft, p.storage]), [['Chili', 2, 'chilled']])
  assert.ok(fake.log.every(l => l.caller === 'signalk-galley'))

  const again = await s.post(`/plans/${plan.id}/slots/0/${dinner}/cook`)
  assert.strictEqual(again.status, 409)
})

test('a slot eating from a cooked prep session takes its portions and deletes the item at 0', async (t) => {
  const { s, fake, plan, dinner } = await setup(t)
  const prep = (await s.post(`/plans/${plan.id}/prep`, { day: -1, recipeId: 'starter:chili', servings: 2, storage: 'frozen' })).body
  await s.put(`/plans/${plan.id}/slots/1/${dinner}`, { portionSource: { prepId: prep.id }, eaten: 2 })
  let r = await s.post(`/plans/${plan.id}/slots/1/${dinner}/cook`)
  assert.strictEqual(r.status, 409)
  assert.match(r.body.error, /not cooked yet/)
  r = await s.post(`/plans/${plan.id}/prep/${prep.id}/cook`)
  assert.strictEqual(r.status, 200, r.text)
  const portion = Array.from(fake.items.values()).find(i => i.name.startsWith('Chili (prepped)'))
  assert.strictEqual(portion.actual_quantity, 2)
  r = await s.post(`/plans/${plan.id}/slots/1/${dinner}/cook`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(fake.items.has(portion.id), false)
  assert.deepStrictEqual((await s.get('/portions')).body.portions, [])
})

test('a failed write leaves the slot cooking; cooking again resumes and finishes', async (t) => {
  let fail = true
  const { s, fake, plan, dinner } = await setup(t, { failOn: (method, args) => fail && method === 'setQuantity' && args[0] === 'bean' })
  await s.put(`/plans/${plan.id}/slots/0/${dinner}`, { recipeId: 'starter:chili', servings: 4, eaten: 4 })
  let r = await s.post(`/plans/${plan.id}/slots/0/${dinner}/cook`)
  assert.strictEqual(r.status, 502)
  let slot = (await s.get(`/plans/${plan.id}`)).body.slots[0]
  assert.strictEqual(slot.state, 'cooking')
  assert.strictEqual(fake.items.get('can').actual_quantity, 2) // first write went through
  fail = false
  r = await s.post(`/plans/${plan.id}/slots/0/${dinner}/cook`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.resumed, true)
  assert.strictEqual(fake.items.get('can').actual_quantity, 2) // not deducted twice
  assert.strictEqual(fake.items.get('bean').actual_quantity, 1)
  slot = (await s.get(`/plans/${plan.id}`)).body.slots[0]
  assert.strictEqual(slot.state, 'cooked')
})

test('cooking without stowage-mgmt is refused with 503', async (t) => {
  const s = await startTestServer({ seedData: seed })
  t.after(() => s.close())
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 1 })).body
  await s.put(`/plans/${plan.id}/slots/0/${plan.meals[0].id}`, { recipeId: 'starter:chili' })
  const r = await s.post(`/plans/${plan.id}/slots/0/${plan.meals[0].id}/cook`)
  assert.strictEqual(r.status, 503)
})

test('cook now deducts stock outside a plan and stores the servings not eaten', async (t) => {
  const { s, fake } = await setup(t)
  // Chili yields 4: 600 g tomatoes, 400 g beans, 1 onion. Make 6, eat 2 now.
  const r = await s.post('/recipes/starter:chili/cook', { servings: 6, eaten: 2 })
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.stored, 4)
  assert.ok(fake.items.get('onion').actual_quantity < 5, 'onion deducted')
  const portions = (await s.get('/portions')).body.portions
  assert.deepStrictEqual(portions.map(p => [p.recipeName, p.servingsLeft, p.storage]), [['Chili', 4, 'chilled']])
  assert.ok(fake.log.every(l => l.caller === 'signalk-galley'))
  assert.deepStrictEqual((await s.get('/cook-now/pending')).body, [])
})

test('cook now with everything eaten stows nothing and rejects bad numbers', async (t) => {
  const { s, fake } = await setup(t)
  const before = fake.items.size
  assert.strictEqual((await s.post('/recipes/starter:chili/cook', { servings: 2, eaten: 3 })).status, 400)
  assert.strictEqual((await s.post('/recipes/starter:chili/cook', { servings: 0, eaten: 0 })).status, 400)
  assert.strictEqual((await s.post('/recipes/nope/cook', { servings: 2, eaten: 2 })).status, 404)
  const r = await s.post('/recipes/starter:chili/cook', { servings: 2, eaten: 2 })
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.stored, 0)
  assert.deepStrictEqual((await s.get('/portions')).body.portions, [])
  assert.ok(fake.items.size >= before)
})

test('a failed cook now can be resumed without deducting twice', async (t) => {
  let fail = true
  const { s, fake } = await setup(t, { failOn: (method, args) => fail && method === 'setQuantity' && args[0] === 'bean' })
  let r = await s.post('/recipes/starter:chili/cook', { servings: 4, eaten: 3 })
  assert.strictEqual(r.status, 502)
  const pending = (await s.get('/cook-now/pending')).body
  assert.strictEqual(pending.length, 1)
  assert.strictEqual(pending[0].recipeId, 'starter:chili')
  fail = false
  r = await s.post(`/cook-now/${pending[0].id}/resume`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(fake.items.get('can').actual_quantity, 2)
  assert.strictEqual(fake.items.get('bean').actual_quantity, 1)
  assert.deepStrictEqual((await s.get('/portions')).body.portions.map(p => p.servingsLeft), [1])
  assert.strictEqual((await s.post(`/cook-now/${pending[0].id}/resume`)).status, 404)
})

test('cooking sets the recipe last cooked date; favourite and rating are kept across edits', async (t) => {
  const { s } = await setup(t)
  let r = await s.get('/recipes/starter:chili')
  assert.deepStrictEqual([r.body.favourite, r.body.rating, r.body.lastCookedAt], [false, null, null])
  r = await s.put('/recipes/starter:chili', { favourite: true, rating: 4 })
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual((await s.put('/recipes/starter:chili', { rating: 6 })).status, 400)
  await s.post('/recipes/starter:chili/cook', { servings: 4, eaten: 4 })
  r = await s.put('/recipes/starter:chili', { name: 'Chili con carne' })
  assert.deepStrictEqual([r.body.favourite, r.body.rating, typeof r.body.lastCookedAt], [true, 4, 'string'])
  r = await s.put('/recipes/starter:chili', { rating: null })
  assert.strictEqual(r.body.rating, null)
})
