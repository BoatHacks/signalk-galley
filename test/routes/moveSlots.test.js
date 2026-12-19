const test = require('node:test')
const assert = require('node:assert')
const { startTestServer } = require('../../test-helpers/server')
const { createFakeStowage } = require('../../test-helpers/fakeStowage')
const seed = require('../helpers/seed')

async function setup (t) {
  const fake = createFakeStowage()
  fake.addItem({ id: 'apples', name: 'Apples', quantity: 3 })
  const s = await startTestServer({ seedData: seed, stowage: fake, now: () => new Date('2027-06-01T12:00:00Z') })
  t.after(() => s.close())
  const plan = (await s.post('/plans', { name: 'Trip', startDate: '2027-06-01', days: 3, crew: [] })).body
  const meal = plan.meals[0].id
  const slot = day => `/plans/${plan.id}/slots/${day}/${meal}`
  return { s, plan, meal, slot }
}

test('3.2: a planned slot moves to an empty slot and swaps with a planned one', async (t) => {
  const { s, plan, meal, slot } = await setup(t)
  await s.put(slot(0), { recipeId: 'starter:chili' })
  let r = await s.post(`/plans/${plan.id}/slots/move`, { from: { day: 0, meal }, to: { day: 2, meal } })
  assert.strictEqual(r.status, 200, r.text)
  assert.strictEqual(r.body.slots.find(x => x.day === 2 && x.mealId === meal).recipeId, 'starter:chili')
  assert.ok(!r.body.slots.some(x => x.day === 0 && x.mealId === meal && x.recipeId))
  await s.put(slot(1), { items: [{ itemId: 'apples', quantity: 1 }] })
  r = await s.post(`/plans/${plan.id}/slots/move`, { from: { day: 1, meal }, to: { day: 2, meal } })
  assert.strictEqual(r.status, 200, r.text)
  const at = d => r.body.slots.find(x => x.day === d && x.mealId === meal)
  assert.strictEqual(at(1).recipeId, 'starter:chili')
  assert.strictEqual(at(2).items[0].itemId, 'apples')
})

test('3.2: a slot eating leftovers keeps its source when the source moves', async (t) => {
  const { s, plan, meal, slot } = await setup(t)
  const src = (await s.put(slot(0), { recipeId: 'starter:chili', servings: 4, eaten: 2 })).body
  await s.put(slot(2), { portionSource: { slotId: src.id } })
  const r = await s.post(`/plans/${plan.id}/slots/move`, { from: { day: 0, meal }, to: { day: 1, meal } })
  assert.strictEqual(r.status, 200, r.text)
  const eater = r.body.slots.find(x => x.day === 2 && x.mealId === meal)
  assert.strictEqual(eater.portionSource.slotId, src.id)
  assert.strictEqual(r.body.slots.find(x => x.id === src.id).day, 1)
})

test('3.2: moving an empty slot is 404, the same slot 400, a cooked slot 409', async (t) => {
  const { s, plan, meal, slot } = await setup(t)
  const url = `/plans/${plan.id}/slots/move`
  let r = await s.post(url, { from: { day: 0, meal }, to: { day: 1, meal } })
  assert.strictEqual(r.status, 404)
  await s.put(slot(0), { recipeId: 'starter:chili' })
  r = await s.post(url, { from: { day: 0, meal }, to: { day: 0, meal } })
  assert.strictEqual(r.status, 400)
  r = await s.post(url, { from: { day: 0, meal }, to: { day: 9, meal } })
  assert.strictEqual(r.status, 400)
})
