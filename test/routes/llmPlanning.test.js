// Routes added for building a plan through the API in few calls (SPEC 6.1):
// recipe conflicts for given crew, stock per ingredient, several slots at
// once.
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

test('GET /recipes?crew= adds conflicts; excludeConflicts drops allergen and diet conflicts, keeps dislikes', async (t) => {
  const s = await server(t)
  const ana = (await s.post('/crew', { name: 'Ana', dislikes: ['ing:onion'] })).body
  const ben = (await s.post('/crew', { name: 'Ben', allergens: ['milk'] })).body
  await s.post('/recipes', { name: 'Milk rice', yield: 2, lines: [{ ingredientId: 'ing:rice', amount: 100 }, { ingredientId: 'ing:milk', amount: 400 }] })

  let list = (await s.get(`/recipes?crew=${ana.id},${ben.id}`)).body
  const byName = Object.fromEntries(list.map(r => [r.name, r]))
  assert.deepStrictEqual(byName.Chili.conflicts, [{ kind: 'dislike', crewId: ana.id, ingredientId: 'ing:onion' }])
  assert.deepStrictEqual(byName['Milk rice'].conflicts.map(c => [c.kind, c.crewId, c.allergen]), [['allergen', ben.id, 'milk']])

  list = (await s.get(`/recipes?crew=${ana.id},${ben.id}&excludeConflicts=true`)).body
  assert.deepStrictEqual(list.map(r => r.name), ['Chili'])

  assert.strictEqual((await s.get('/recipes')).body[0].conflicts, undefined)
  assert.strictEqual((await s.get('/recipes?crew=nobody')).status, 400)
  assert.strictEqual((await s.get('/recipes?excludeConflicts=true')).status, 400)
})

test('PUT /plans/:id/slots plans several slots and answers with the plan view', async (t) => {
  const s = await server(t)
  await s.post('/crew', { name: 'Ana' })
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 3 })).body
  const meal = name => plan.meals.find(m => m.name === name).id
  const r = await s.put(`/plans/${plan.id}/slots`, {
    slots: [
      { day: 0, meal: meal('dinner'), recipeId: 'starter:chili', servings: 3, eaten: 1 },
      { day: 1, meal: meal('lunch'), recipeId: 'starter:chili' }
    ]
  })
  assert.strictEqual(r.status, 200)
  assert.strictEqual(r.body.plan.id, plan.id)
  assert.deepStrictEqual(r.body.slots.map(x => [x.day, x.state, x.cookedServings]).sort(), [[0, 'planned', 3], [1, 'planned', null]])
  assert.ok(Array.isArray(r.body.conflicts))

  // emptying through the batch
  const emptied = await s.put(`/plans/${plan.id}/slots`, { slots: [{ day: 1, meal: meal('lunch') }] })
  assert.strictEqual(emptied.body.slots.find(x => x.day === 1).state, 'empty')
})

test('PUT /plans/:id/slots is all or nothing and names the failing entry', async (t) => {
  const s = await server(t)
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 2 })).body
  const dinner = plan.meals.find(m => m.name === 'dinner').id
  let r = await s.put(`/plans/${plan.id}/slots`, {
    slots: [
      { day: 0, meal: dinner, recipeId: 'starter:chili' },
      { day: 1, meal: dinner, recipeId: 'nope' }
    ]
  })
  assert.strictEqual(r.status, 400)
  assert.match(r.body.error, /^slots\[1\]: unknown recipe/)
  assert.deepStrictEqual((await s.get('/plans/' + plan.id)).body.slots, [])

  r = await s.put(`/plans/${plan.id}/slots`, { slots: [{ day: 5, meal: dinner, recipeId: 'starter:chili' }] })
  assert.strictEqual(r.status, 400)
  assert.match(r.body.error, /slots\[0\]: day must be/)
  r = await s.put(`/plans/${plan.id}/slots`, { slots: [{ day: 0, meal: dinner }, { day: 0, meal: dinner }] })
  assert.match(r.body.error, /listed twice/)
  r = await s.put(`/plans/${plan.id}/slots`, { slots: [] })
  assert.strictEqual(r.status, 400)
  assert.strictEqual((await s.put('/plans/nope/slots', { slots: [{ day: 0, meal: dinner }] })).status, 404)
})

test('GET /stock lists on hand per mapped ingredient at the vessel site', async (t) => {
  const fake = createFakeStowage()
  fake.addItem({ id: 'can', name: 'Tomatoes 400 g', expires_at: '2027-03-01', placements: [{ location_id: 'loc-locker', quantity: 2 }, { location_id: 'loc-shed', quantity: 10 }] })
  fake.addItem({ id: 'rice', name: 'Rice 1 kg', placements: [{ location_id: 'loc-shed', quantity: 3 }] })
  const s = await server(t, { stowage: fake })
  await s.post('/ingredients/ing:tomatoes/mappings', { itemId: 'can', packSize: 400 })
  await s.post('/ingredients/ing:rice/mappings', { itemId: 'rice', packSize: 1000 })

  let body = (await s.get('/stock')).body
  assert.strictEqual(body.stockKnown, true)
  assert.strictEqual(body.siteId, 'site-boat')
  const tomatoes = body.ingredients.find(i => i.ingredientId === 'ing:tomatoes')
  assert.deepStrictEqual([tomatoes.onHand, tomatoes.unit, tomatoes.earliestExpiry], [800, 'g', '2027-03-01'])
  assert.deepStrictEqual(tomatoes.items.map(i => [i.itemId, i.quantity, i.amount]), [['can', 2, 800]])
  const rice = body.ingredients.find(i => i.ingredientId === 'ing:rice')
  assert.deepStrictEqual([rice.onHand, rice.items], [0, []])

  body = (await s.get('/stock?siteId=site-shed')).body
  assert.strictEqual(body.ingredients.find(i => i.ingredientId === 'ing:rice').onHand, 3000)
})

test('GET /stock without stowage-mgmt says stock is unknown', async (t) => {
  const s = await server(t)
  assert.deepStrictEqual((await s.get('/stock')).body, { stockKnown: false, siteId: null, ingredients: [] })
})

test('PUT /plans/:id/slots accepts item slots and names a bad item entry', async (t) => {
  const fake = createFakeStowage()
  fake.addItem({ id: 'apple', name: 'Apples', placements: [{ location_id: 'loc-locker', quantity: 6 }] })
  const s = await server(t, { stowage: fake })
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 2 })).body
  const snack = plan.meals.find(m => m.name === 'snack').id
  let r = await s.put(`/plans/${plan.id}/slots`, { slots: [{ day: 0, meal: snack, items: [{ itemId: 'apple', quantity: 2 }] }] })
  assert.strictEqual(r.status, 200)
  assert.deepStrictEqual(r.body.slots[0].items.map(i => [i.itemId, i.name, i.quantity]), [['apple', 'Apples', 2]])
  r = await s.put(`/plans/${plan.id}/slots`, { slots: [{ day: 1, meal: snack, recipeId: 'starter:chili' }, { day: 1, meal: plan.meals[0].id, items: [{ itemId: 'pear', quantity: 1 }] }] })
  assert.strictEqual(r.status, 400)
  assert.match(r.body.error, /^slots\[1\]: unknown stowage item pear/)
  assert.strictEqual((await s.get('/plans/' + plan.id)).body.slots.length, 1)
})
