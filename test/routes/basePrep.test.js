const test = require('node:test')
const assert = require('node:assert')
const { startTestServer } = require('../../test-helpers/server')
const { createFakeStowage } = require('../../test-helpers/fakeStowage')
const seed = require('../helpers/seed')

const STEPS = { label: 'peeled and boiled', refAmount: 1000, activeMinutes: 15, cookMinutes: 25, chilledShelfLifeDays: 3, frozenShelfLifeDays: null }

async function setup (t) {
  const fake = createFakeStowage()
  const sack = fake.addItem({ id: 'sack', name: 'Potatoes 1 kg', quantity: 3 })
  const s = await startTestServer({
    seedData: seed,
    stowage: fake,
    now: () => new Date('2027-06-01T12:00:00Z'),
    options: { storageLocations: [{ siteId: 'site-boat', storageClass: 'chilled', locationId: 'loc-fridge' }] }
  })
  t.after(() => s.close())
  const potato = (await s.post('/ingredients', { name: 'potatoes', baseUnit: 'g', category: 'fresh produce', basePrep: STEPS })).body
  await s.post(`/ingredients/${encodeURIComponent(potato.id)}/mappings`, { itemId: sack, packSize: 1000 })
  const hash = (await s.post('/recipes', { name: 'Hash', yield: 2, lines: [{ ingredientId: potato.id, amount: 400 }, { ingredientId: 'ing:onion', amount: 1 }] })).body
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 3, crew: [] })).body
  const dinner = plan.meals.find(m => m.name === 'dinner').id
  return { s, fake, potato, hash, plan, dinner }
}

test('ingredient base prep steps round-trip and need a shelf life', async (t) => {
  const { s, potato } = await setup(t)
  assert.deepStrictEqual((await s.get(`/ingredients/${encodeURIComponent(potato.id)}`)).body.basePrep, STEPS)
  const bad = await s.put(`/ingredients/${encodeURIComponent(potato.id)}`, { basePrep: { label: 'boiled' } })
  assert.strictEqual(bad.status, 400)
  const cleared = await s.put(`/ingredients/${encodeURIComponent(potato.id)}`, { basePrep: null })
  assert.strictEqual(cleared.body.basePrep, null)
})

test('offer, apply, cook the base prep, then cook a served meal from it', async (t) => {
  const { s, fake, potato, hash, plan, dinner } = await setup(t)
  await s.put(`/plans/${plan.id}/slots/0/${dinner}`, { recipeId: hash.id, servings: 2 }) // 400 g
  await s.put(`/plans/${plan.id}/slots/2/${dinner}`, { recipeId: hash.id, servings: 3 }) // 600 g
  const offer = (await s.get(`/plans/${plan.id}/base-prep-offer`)).body
  assert.deepStrictEqual(offer.groups.map(g => [g.ingredientId, g.prepDay, g.amount, g.minutes]), [[potato.id, 0, 1000, 40]])

  let r = await s.post(`/plans/${plan.id}/base-prep-offer/apply`, {
    uses: offer.groups[0].uses.map(u => ({ day: u.day, meal: u.mealId, ingredientId: potato.id }))
  })
  assert.strictEqual(r.status, 200, r.text)
  const bp = r.body.basePrep[0]
  assert.strictEqual(bp.slotIds.length, 2)
  assert.deepStrictEqual((await s.get(`/plans/${plan.id}/base-prep-offer`)).body.groups, [])
  const req = (await s.get(`/plans/${plan.id}/requirements`)).body
  assert.strictEqual(req.ingredients.find(i => i.ingredientId === potato.id).required, 1000)

  r = await s.post(`/plans/${plan.id}/slots/0/${dinner}/cook`)
  assert.strictEqual(r.status, 409)
  assert.match(r.body.error, /base prep of potatoes/)

  r = await s.post(`/plans/${plan.id}/base-prep/${bp.id}/cook`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.basePrep.state, 'cooked')
  assert.strictEqual(fake.items.get('sack').actual_quantity, 2)
  const boiled = Array.from(fake.items.values()).find(i => i.transient)
  assert.deepStrictEqual([boiled.name, boiled.actual_quantity, boiled.location_id, boiled.expires_at],
    ['potatoes (peeled and boiled) 2027-06-01', 1, 'loc-fridge', '2027-06-04'])
  const m = (await s.get(`/ingredients/${encodeURIComponent(potato.id)}/mappings`)).body.find(x => x.basePrepId)
  assert.deepStrictEqual([m.basePrepId, m.packSize, m.opened], [bp.id, 1000, true])

  r = await s.post(`/plans/${plan.id}/slots/0/${dinner}/cook`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(fake.items.get('sack').actual_quantity, 2) // raw potatoes untouched
  const left = (await s.get(`/ingredients/${encodeURIComponent(potato.id)}/mappings`)).body.find(x => x.basePrepId)
  assert.strictEqual(left.packSize, 600)
})

test('a slot is served once per ingredient; a new recipe takes it out of the session', async (t) => {
  const { s, potato, hash, plan, dinner } = await setup(t)
  const slot = (await s.put(`/plans/${plan.id}/slots/1/${dinner}`, { recipeId: hash.id })).body
  const body = { day: 0, ingredientId: potato.id, amount: 500, storage: 'chilled', slotIds: [slot.id] }
  const first = await s.post(`/plans/${plan.id}/base-prep`, body)
  assert.strictEqual(first.status, 201, first.text)
  assert.strictEqual((await s.post(`/plans/${plan.id}/base-prep`, body)).status, 409)
  await s.put(`/plans/${plan.id}/slots/1/${dinner}`, { recipeId: 'starter:chili' })
  assert.deepStrictEqual((await s.get(`/plans/${plan.id}/base-prep`)).body[0].slotIds, [])
  const del = await s.del(`/ingredients/${encodeURIComponent(potato.id)}`)
  assert.strictEqual(del.status, 409)
})

test('a jar of prepared potatoes covers a meal without a prep step', async (t) => {
  const { s, fake, potato, hash, plan, dinner } = await setup(t)
  const jar = fake.addItem({ id: 'jar', name: 'Boiled potatoes jar', quantity: 1, expires_at: '2028-01-01' })
  const m = await s.post(`/ingredients/${encodeURIComponent(potato.id)}/mappings`, { itemId: jar, packSize: 500, prepared: true })
  assert.strictEqual(m.body.prepared, true)
  await s.put(`/plans/${plan.id}/slots/1/${dinner}`, { recipeId: hash.id, servings: 2 }) // 400 g
  const offer = (await s.get(`/plans/${plan.id}/base-prep-offer`)).body
  assert.deepStrictEqual(offer.groups.map(g => [g.stockAmount, g.amount, g.skipPrep]), [[400, 0, true]])
  const bp = (await s.post(`/plans/${plan.id}/base-prep-offer/apply`, { uses: [{ day: 1, meal: dinner, ingredientId: potato.id }] })).body.basePrep[0]
  assert.deepStrictEqual([bp.amount, bp.stockAmount], [0, 400])
  assert.strictEqual((await s.post(`/plans/${plan.id}/base-prep/${bp.id}/cook`)).status, 409)
  const r = await s.post(`/plans/${plan.id}/slots/1/${dinner}/cook`)
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(fake.items.get('sack').actual_quantity, 3)
  assert.strictEqual(fake.items.get('jar').actual_quantity, 0)
})

test('SPEC 3.5: repeat copies base prep with its stock amount added and its served slots', async (t) => {
  const { s, potato, hash, plan, dinner } = await setup(t)
  const slot = (await s.put(`/plans/${plan.id}/slots/1/${dinner}`, { recipeId: hash.id })).body
  await s.post(`/plans/${plan.id}/base-prep`, { day: 0, ingredientId: potato.id, amount: 300, stockAmount: 100, storage: 'chilled', slotIds: [slot.id] })
  let r = await s.post(`/plans/${plan.id}/repeat`, { name: 'Again', startDate: '2027-07-01' })
  assert.strictEqual(r.status, 201, r.text)
  let copy = (await s.get('/plans/' + r.body.id)).body
  const newSlot = copy.slots.find(x => x.day === 1)
  assert.deepStrictEqual(copy.basePrep.map(b => [b.amount, b.stockAmount, b.state, b.slotIds]), [[400, 0, 'planned', [newSlot.id]]])
  r = await s.post(`/plans/${plan.id}/repeat`, { name: 'Prep only', startDate: '2027-07-01', include: ['prep'] })
  copy = (await s.get('/plans/' + r.body.id)).body
  assert.deepStrictEqual(copy.basePrep.map(b => b.slotIds), [[]])
})
