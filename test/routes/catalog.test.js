const test = require('node:test')
const assert = require('node:assert')
const { startTestServer } = require('../../test-helpers/server')
const { createFakeStowage } = require('../../test-helpers/fakeStowage')
const seed = require('../helpers/seed')

async function server (t, opts) {
  const s = await startTestServer(Object.assign({ seedData: seed }, opts))
  t.after(() => s.close())
  return s
}

test('bundled data is seeded once and user edits survive a restart', async (t) => {
  const s = await server(t)
  let r = await s.get('/ingredients')
  assert.strictEqual(r.body.length, 6)
  await s.put('/ingredients/ing:rice', { name: 'basmati rice' })
  s.plugin.stop()
  s.plugin.start({})
  r = await s.get('/ingredients/ing:rice')
  assert.strictEqual(r.body.name, 'basmati rice')
  r = await s.get('/recipes/starter:chili')
  assert.strictEqual(r.body.provenance.source, 'starter')
  assert.strictEqual(r.body.provenance.aiGenerated, true)
  assert.deepStrictEqual(r.body.tags, ['one pot'])
})

test('ingredient validation errors are flat { error } with 400', async (t) => {
  const s = await server(t)
  let r = await s.post('/ingredients', { name: 'x', baseUnit: 'cups' })
  assert.strictEqual(r.status, 400)
  assert.deepStrictEqual(Object.keys(r.body), ['error'])
  r = await s.post('/ingredients', { name: 'kiwi', baseUnit: 'pc', allergens: ['made-up'] })
  assert.strictEqual(r.status, 400)
  r = await s.post('/ingredients', { name: 'kiwi', baseUnit: 'pc', category: 'fresh produce' })
  assert.strictEqual(r.status, 201)
  r = await s.get('/ingredients/nope')
  assert.strictEqual(r.status, 404)
})

test('SPEC 3.4: deleting an ingredient, recipe or crew member in use is refused with 409', async (t) => {
  const s = await server(t)
  let r = await s.del('/ingredients/ing:beans')
  assert.strictEqual(r.status, 409)
  assert.match(r.body.error, /Chili/)
  await s.post('/ingredients/ing:rice/mappings', { itemId: 'item-x', packSize: 1000 })
  r = await s.del('/ingredients/ing:rice')
  assert.strictEqual(r.status, 409)

  const crew = (await s.post('/crew', { name: 'Ana' })).body
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 2 })).body
  r = await s.del('/crew/' + crew.id)
  assert.strictEqual(r.status, 409)
  await s.put(`/plans/${plan.id}/slots/0/${plan.meals[0].id}`, { recipeId: 'starter:chili' })
  r = await s.del('/recipes/starter:chili')
  assert.strictEqual(r.status, 409)
  assert.match(r.body.error, /Trip/)
})

test('crew dislikes take known ingredient ids', async (t) => {
  const s = await server(t)
  const crew = (await s.post('/crew', { name: 'Ana', dislikes: ['ing:beans'] })).body
  assert.deepStrictEqual(crew.dislikes, ['ing:beans'])
  const r = await s.put('/crew/' + crew.id, { dislikes: ['ing:ghost'] })
  assert.strictEqual(r.status, 400)
  assert.match(r.body.error, /ing:ghost/)
})

test('recipes filter by name, tag, heavy weather and fridge need', async (t) => {
  const s = await server(t)
  await s.post('/recipes', { name: 'Milk rice', yield: 2, heavyWeather: true, tags: ['sweet'], lines: [{ ingredientId: 'ing:rice', amount: 100 }, { ingredientId: 'ing:milk', amount: 500 }] })
  assert.deepStrictEqual((await s.get('/recipes?q=milk')).body.map(r => r.name), ['Milk rice'])
  assert.deepStrictEqual((await s.get('/recipes?tag=one%20pot')).body.map(r => r.name), ['Chili'])
  assert.deepStrictEqual((await s.get('/recipes?heavyWeather=true')).body.map(r => r.name), ['Milk rice'])
  assert.deepStrictEqual((await s.get('/recipes?noFridge=true')).body.map(r => r.name), ['Chili'])
  const r = await s.post('/recipes', { name: 'Bad', yield: 1, lines: [{ ingredientId: 'ing:rice' }] })
  assert.strictEqual(r.status, 400)
  assert.match(r.body.error, /amount is required/)
})

test('one preferred mapping per ingredient; item ids are checked when stowage-mgmt is available', async (t) => {
  const fake = createFakeStowage()
  const item1 = fake.addItem({ name: 'Rice 1 kg' })
  const item2 = fake.addItem({ name: 'Rice 5 kg' })
  const s = await server(t, { stowage: fake })
  const a = (await s.post('/ingredients/ing:rice/mappings', { itemId: item1, packSize: 1000, preferred: true })).body
  const b = (await s.post('/ingredients/ing:rice/mappings', { itemId: item2, packSize: 5000, preferred: true })).body
  const list = (await s.get('/ingredients/ing:rice/mappings')).body
  assert.strictEqual(list.find(m => m.id === a.id).preferred, false)
  assert.strictEqual(list.find(m => m.id === b.id).preferred, true)
  let r = await s.post('/ingredients/ing:rice/mappings', { itemId: 'missing', packSize: 1 })
  assert.strictEqual(r.status, 400)
  r = await s.post('/ingredients/ing:rice/mappings', { itemId: item1, packSize: 500 })
  assert.strictEqual(r.status, 409)
})

test('webapp-config reports stowage-mgmt availability and the ship date', async (t) => {
  const s = await server(t, { now: () => new Date('2027-06-01T23:30:00Z'), selfPaths: { 'environment.time.timezoneOffset': { value: 100 } } })
  const r = await s.get('/webapp-config')
  assert.strictEqual(r.body.stowageAvailable, false)
  assert.strictEqual(r.body.shipDate, '2027-06-02')
})

test('makeable=true keeps recipes that current stock covers (SPEC 2.22)', async (t) => {
  let r = await (await server(t)).get('/recipes?makeable=true')
  assert.strictEqual(r.status, 409)
  const fake = createFakeStowage()
  const tomatoes = fake.addItem({ name: 'Tomatoes 400 g', quantity: 1 })
  const beans = fake.addItem({ name: 'Beans 400 g', quantity: 1 })
  const onion = fake.addItem({ name: 'Onion', quantity: 2 })
  const salt = fake.addItem({ name: 'Salt', quantity: 1 })
  const s = await server(t, { stowage: fake })
  await s.post('/ingredients/ing:tomatoes/mappings', { itemId: tomatoes, packSize: 400 })
  await s.post('/ingredients/ing:beans/mappings', { itemId: beans, packSize: 400 })
  await s.post('/ingredients/ing:onion/mappings', { itemId: onion, packSize: 1 })
  await s.post('/ingredients/ing:salt/mappings', { itemId: salt, packSize: 1 })
  r = await s.get('/recipes?makeable=true')
  assert.strictEqual(r.body.length, 0) // 600 g tomatoes needed, 400 g in stock
  fake.items.get(tomatoes).actual_quantity = 2
  r = await s.get('/recipes?makeable=true')
  assert.deepStrictEqual(r.body.map(x => x.id), ['starter:chili'])
  fake.items.get(salt).actual_quantity = 0
  r = await s.get('/recipes?makeable=true')
  assert.strictEqual(r.body.length, 0)
})
