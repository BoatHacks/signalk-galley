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

async function crewAndPlan (s, body) {
  const a = (await s.post('/crew', { name: 'Ana' })).body
  const b = (await s.post('/crew', { name: 'Ben', allergens: ['milk'] })).body
  const plan = (await s.post('/plans', Object.assign({ name: 'Trip', startDate: '2027-06-01', days: 4 }, body))).body
  return { a, b, plan, meal: name => plan.meals.find(m => m.name === name).id }
}

test('plans copy the default meals and put every crew member on board', async (t) => {
  const s = await server(t)
  const { a, b, plan } = await crewAndPlan(s)
  assert.deepStrictEqual(plan.meals.map(m => m.name), ['breakfast', 'lunch', 'snack', 'dinner', 'night snack'])
  assert.deepStrictEqual(plan.dayInfo[0].crew.sort(), [a.id, b.id].sort())
  assert.strictEqual(plan.state, 'draft')
})

test('SPEC 3.1: draft -> active -> archived; a second active plan is refused', async (t) => {
  const s = await server(t)
  const { plan } = await crewAndPlan(s)
  const other = (await s.post('/plans', { name: 'Other', startDate: '2027-07-01', days: 2 })).body
  assert.strictEqual((await s.put('/plans/' + plan.id, { state: 'active' })).body.state, 'active')
  let r = await s.put('/plans/' + other.id, { state: 'active' })
  assert.strictEqual(r.status, 409)
  assert.match(r.body.error, /Trip/)
  r = await s.put('/plans/' + plan.id, { state: 'draft' })
  assert.strictEqual(r.status, 409)
  assert.strictEqual((await s.put('/plans/' + plan.id, { state: 'archived' })).body.state, 'archived')
  assert.strictEqual((await s.put('/plans/' + other.id, { state: 'active' })).body.state, 'active')
})

test('SPEC 3.1: shortening a plan or removing a meal deletes its slots', async (t) => {
  const s = await server(t)
  const { plan, meal } = await crewAndPlan(s)
  await s.put(`/plans/${plan.id}/slots/3/${meal('dinner')}`, { recipeId: 'starter:chili' })
  await s.put(`/plans/${plan.id}/slots/0/${meal('lunch')}`, { recipeId: 'starter:chili' })
  await s.put(`/plans/${plan.id}/slots/1/${meal('lunch')}`, { portionSource: { slotId: (await s.get('/plans/' + plan.id)).body.slots.find(x => x.day === 3).id }, eaten: 1 })
  await s.put('/plans/' + plan.id, { days: 2 })
  let full = (await s.get('/plans/' + plan.id)).body
  assert.deepStrictEqual(full.slots.map(x => [x.day, x.state]).sort(), [[0, 'planned'], [1, 'empty']])
  await s.put('/plans/' + plan.id, { meals: plan.meals.filter(m => m.name !== 'lunch') })
  full = (await s.get('/plans/' + plan.id)).body
  assert.deepStrictEqual(full.slots, [])
  assert.strictEqual(full.plan.meals.length, 4)
})

test('slots: validation, skip, re-plan after skip (SPEC 3.2), and day info', async (t) => {
  const s = await server(t)
  const { a, plan, meal } = await crewAndPlan(s)
  let r = await s.put(`/plans/${plan.id}/slots/9/${meal('dinner')}`, { recipeId: 'starter:chili' })
  assert.strictEqual(r.status, 404)
  r = await s.put(`/plans/${plan.id}/slots/0/nope`, { recipeId: 'starter:chili' })
  assert.strictEqual(r.status, 404)
  r = await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'missing' })
  assert.strictEqual(r.status, 400)
  r = await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'starter:chili', servings: 1, eaten: 2 })
  assert.strictEqual(r.status, 400)
  r = await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'starter:chili' })
  assert.strictEqual(r.body.state, 'planned')
  assert.strictEqual((await s.post(`/plans/${plan.id}/slots/0/${meal('dinner')}/skip`)).body.state, 'skipped')
  r = await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'starter:chili' })
  assert.strictEqual(r.body.state, 'planned')
  r = await s.put('/plans/' + plan.id, { dayInfo: { 1: { crew: [a.id], passage: true } } })
  assert.deepStrictEqual(r.body.dayInfo[1], { crew: [a.id], passage: true })
  r = await s.put('/plans/' + plan.id, { dayInfo: { 1: { crew: ['ghost'] } } })
  assert.strictEqual(r.status, 400)
})

test('requirements and shopping list without stowage-mgmt list full amounts; conflicts come with the plan', async (t) => {
  const s = await server(t)
  const { plan, meal } = await crewAndPlan(s)
  await s.post('/recipes', { name: 'Milk rice', yield: 2, lines: [{ ingredientId: 'ing:rice', amount: 100 }, { ingredientId: 'ing:milk', amount: 400 }] })
  const milkRice = (await s.get('/recipes?q=milk')).body[0]
  await s.put(`/plans/${plan.id}/slots/0/${meal('breakfast')}`, { recipeId: milkRice.id })
  await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'starter:chili' })
  const reqs = (await s.get(`/plans/${plan.id}/requirements`)).body
  assert.strictEqual(reqs.stockKnown, false)
  assert.strictEqual(reqs.ingredients.find(i => i.ingredientId === 'ing:milk').shortfall, 400)
  const full = (await s.get('/plans/' + plan.id)).body
  assert.deepStrictEqual(full.conflicts.map(c => [c.kind, c.allergen]), [['allergen', 'milk']])
  const txt = await s.get(`/plans/${plan.id}/shopping-list.txt`)
  assert.match(txt.headers.get('content-type'), /text\/plain/)
  assert.match(txt.text, /Stock unknown/)
  assert.match(txt.text, /- milk: 400 ml \(not mapped\)/)
  const doc = (await s.get(`/plans/${plan.id}/shopping-list.checklist.json`)).body
  assert.strictEqual(doc.name, `Shopping: ${plan.name} (${plan.startDate})`)
  assert.ok(doc.items.some(i => i.type === 'item' && i.label === 'milk: 400 ml (not mapped)' && i.checked === false))
})

test('requirements use stock at the plan site when stowage-mgmt is available', async (t) => {
  const fake = createFakeStowage()
  fake.addItem({ id: 'can', name: 'Tomatoes 400 g', placements: [{ location_id: 'loc-locker', quantity: 1 }, { location_id: 'loc-shed', quantity: 10 }] })
  const s = await server(t, { stowage: fake })
  const { plan, meal } = await crewAndPlan(s)
  assert.strictEqual(plan.siteId, 'site-boat')
  await s.post('/ingredients/ing:tomatoes/mappings', { itemId: 'can', packSize: 400, preferred: true })
  await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'starter:chili', servings: 4 })
  const tomatoes = (await s.get(`/plans/${plan.id}/requirements`)).body.ingredients.find(i => i.ingredientId === 'ing:tomatoes')
  assert.deepStrictEqual([tomatoes.required, tomatoes.onHand, tomatoes.shortfall], [600, 400, 200])
  const list = (await s.get(`/plans/${plan.id}/shopping-list`)).body
  assert.deepStrictEqual(list.lines.find(l => l.ingredientId === 'ing:tomatoes').packs, 1)
})

test('2.21: an item counted in g counts 1 g per unit, whatever pack size its mapping stores', async (t) => {
  const fake = createFakeStowage()
  fake.addItem({ id: 'loose', name: 'Tomatoes loose', unit: 'g', quantity: 250 })
  const s = await server(t, { stowage: fake })
  const { plan, meal } = await crewAndPlan(s)
  await s.post('/ingredients/ing:tomatoes/mappings', { itemId: 'loose', packSize: 500, preferred: true })
  await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'starter:chili', servings: 4 })
  const tomatoes = (await s.get(`/plans/${plan.id}/requirements`)).body.ingredients.find(i => i.ingredientId === 'ing:tomatoes')
  assert.deepStrictEqual([tomatoes.required, tomatoes.onHand, tomatoes.shortfall], [600, 250, 350])
  const line = (await s.get(`/plans/${plan.id}/shopping-list`)).body.lines.find(l => l.ingredientId === 'ing:tomatoes')
  assert.deepStrictEqual([line.packs, line.packSize, line.itemUnit], [350, 1, 'g'])
  assert.match((await s.get(`/plans/${plan.id}/shopping-list.txt`)).text, /- canned tomatoes: 350 g \(Tomatoes loose\)/i)
  const stock = (await s.get('/stock')).body.ingredients.find(i => i.ingredientId === 'ing:tomatoes')
  assert.deepStrictEqual([stock.onHand, stock.items[0].itemUnit], [250, 'g'])
})

test('portion suggestions apply once; a second apply changes nothing', async (t) => {
  const s = await server(t)
  const { plan, meal } = await crewAndPlan(s)
  await s.put(`/plans/${plan.id}/slots/0/${meal('dinner')}`, { recipeId: 'starter:chili', servings: 6, eaten: 2 })
  const suggestions = (await s.get(`/plans/${plan.id}/portion-suggestions`)).body
  assert.deepStrictEqual(suggestions.map(x => [x.day, x.eaten]), [[1, 2], [1, 2]])
  const ids = suggestions.map(x => x.id)
  let r = await s.post(`/plans/${plan.id}/portion-suggestions/apply`, { suggestionIds: ids })
  assert.deepStrictEqual(r.body, { applied: 2, unknownIds: [] })
  r = await s.post(`/plans/${plan.id}/portion-suggestions/apply`, { suggestionIds: ids })
  assert.deepStrictEqual(r.body, { applied: 0, unknownIds: ids })
})

test('prep offer: accepting a subset creates one prep session and changes only those slots', async (t) => {
  const s = await server(t)
  const { plan, meal } = await crewAndPlan(s)
  await s.put('/plans/' + plan.id, { dayInfo: { 1: { passage: true }, 2: { passage: true } } })
  await s.put(`/plans/${plan.id}/slots/1/${meal('dinner')}`, { recipeId: 'starter:chili' })
  await s.put(`/plans/${plan.id}/slots/2/${meal('dinner')}`, { recipeId: 'starter:chili' })
  const offer = (await s.get(`/plans/${plan.id}/prep-offer`)).body
  assert.strictEqual(offer.runs[0].proposals.length, 2)
  const r = await s.post(`/plans/${plan.id}/prep-offer/apply`, { slots: [{ day: 2, meal: meal('dinner') }] })
  assert.strictEqual(r.body.prepSessions.length, 1)
  assert.deepStrictEqual([r.body.prepSessions[0].day, r.body.prepSessions[0].servings, r.body.prepSessions[0].storage], [0, 2, 'chilled'])
  const full = (await s.get('/plans/' + plan.id)).body
  const day2 = full.slots.find(x => x.day === 2)
  assert.deepStrictEqual(day2.portionSource, { prepId: r.body.prepSessions[0].id })
  assert.strictEqual(full.slots.find(x => x.day === 1).recipeId, 'starter:chili')
})

test('prep sessions: pre-departure days, skip and re-plan by editing (SPEC 3.3)', async (t) => {
  const s = await server(t)
  const { plan } = await crewAndPlan(s)
  let r = await s.post(`/plans/${plan.id}/prep`, { day: -2, recipeId: 'starter:chili', servings: 8, storage: 'frozen' })
  assert.strictEqual(r.status, 201)
  const id = r.body.id
  assert.strictEqual((await s.post(`/plans/${plan.id}/prep/${id}/skip`)).body.state, 'skipped')
  r = await s.put(`/plans/${plan.id}/prep/${id}`, { servings: 6 })
  assert.deepStrictEqual([r.body.state, r.body.servings], ['planned', 6])
  r = await s.post(`/plans/${plan.id}/prep`, { day: 0, recipeId: 'starter:chili', servings: 2, storage: 'ambient' })
  assert.strictEqual(r.status, 400)
})
