const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { openDb } = require('../../plugin/db')
const { createRepos, loadPlanSnapshot } = require('../../plugin/repos')
const { ConflictError } = require('../../plugin/repos/util')

function tempDb (t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-test-'))
  const db = openDb(dir)
  t.after(() => {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { db, dir }
}

test('migrations run once and record the schema version', (t) => {
  const { db, dir } = tempDb(t)
  assert.strictEqual(db.prepare('SELECT version FROM schema_version').get().version, 6)
  const again = openDb(dir)
  assert.strictEqual(again.prepare('SELECT COUNT(*) AS n FROM schema_version').get().n, 1)
  again.close()
})

test('ingredients, recipes and crew round-trip with their child lists', (t) => {
  const repos = createRepos(tempDb(t).db)
  const rice = repos.ingredients.create({ id: 'off:en:rice', name: 'rice', baseUnit: 'g', category: 'dry goods', aliases: ['long grain rice'] })
  const flour = repos.ingredients.create({ name: 'flour', baseUnit: 'g', allergens: ['gluten'], foodClasses: [] })
  assert.strictEqual(rice.id, 'off:en:rice')
  assert.deepStrictEqual(rice.aliases, ['long grain rice'])
  assert.deepStrictEqual(flour.allergens, ['gluten'])

  const r = repos.recipes.create({
    name: 'Flatbread',
    yield: 4,
    lines: [{ ingredientId: flour.id, amount: 300 }, { ingredientId: rice.id, amount: 100, note: 'cooked' }],
    unresolvedLines: ['a pinch of love'],
    tags: ['bread', 'quick', 'bread'],
    provenance: { source: 'starter', aiGenerated: true }
  })
  assert.deepStrictEqual(r.lines.map(l => [l.ingredientId, l.amount]), [[flour.id, 300], [rice.id, 100]])
  assert.deepStrictEqual(r.unresolvedLines, ['a pinch of love'])
  assert.deepStrictEqual(r.provenance, { source: 'starter', license: null, attribution: null, aiGenerated: true })
  assert.deepStrictEqual(repos.recipes.list({ q: 'flat' }).map(x => x.id), [r.id])
  assert.deepStrictEqual(repos.recipes.list({ q: '%' }), [])
  assert.deepStrictEqual(repos.recipes.list({ q: 'RIC' }).map(x => x.id), [r.id])
  assert.deepStrictEqual(repos.recipes.list({ q: 'long grain' }).map(x => x.id), [r.id])
  assert.deepStrictEqual(r.tags, ['bread', 'quick'])
  assert.deepStrictEqual(repos.recipes.list({ tag: 'quick' }).map(x => x.id), [r.id])
  assert.deepStrictEqual(repos.recipes.list({ tag: 'soup' }), [])

  assert.throws(() => repos.ingredients.remove(flour.id))

  const c = repos.crew.create({ name: 'Ana', dietTags: ['vegan'], allergens: ['nuts'] })
  assert.deepStrictEqual(repos.crew.update(c.id, { allergens: [] }).allergens, [])
  assert.deepStrictEqual(repos.crew.get(c.id).dietTags, ['vegan'])
  const olives = repos.ingredients.create({ name: 'olives', baseUnit: 'g' })
  assert.deepStrictEqual(repos.crew.update(c.id, { dislikes: [olives.id] }).dislikes, [olives.id])
  repos.ingredients.remove(olives.id)
  assert.deepStrictEqual(repos.crew.get(c.id).dislikes, [])
})

test('plans keep days, meals and crew; slots and prep sessions load into a planner snapshot', (t) => {
  const repos = createRepos(tempDb(t).db)
  const ana = repos.crew.create({ name: 'Ana' })
  const ben = repos.crew.create({ name: 'Ben' })
  const ing = repos.ingredients.create({ name: 'rice', baseUnit: 'g' })
  const recipe = repos.recipes.create({ name: 'Rice', yield: 2, lines: [{ ingredientId: ing.id, amount: 150 }] })
  const plan = repos.plans.create({
    name: 'Crossing',
    startDate: '2027-06-01',
    days: 3,
    meals: [{ name: 'lunch' }, { name: 'dinner', time: '19:00' }],
    crew: [ana.id, ben.id]
  })
  assert.deepStrictEqual(plan.meals.map(m => [m.name, m.time]), [['lunch', null], ['dinner', '19:00']])
  assert.deepStrictEqual(Object.keys(plan.dayInfo), ['0', '1', '2'])
  assert.strictEqual(plan.dayInfo[1].crew.length, 2)

  repos.plans.setDay(plan.id, 1, { passage: true, crew: [ana.id] })
  const dinner = plan.meals[1].id
  const s = repos.slots.assign(plan.id, 0, dinner, { recipeId: recipe.id, cookedServings: 4, eatenServings: 2 })
  const prep = repos.prep.create(plan.id, { day: -1, recipeId: recipe.id, servings: 6, storage: 'frozen' })
  repos.slots.assign(plan.id, 1, dinner, { portionSource: { prepId: prep.id }, eatenServings: 1 })

  const snap = loadPlanSnapshot(repos, plan.id)
  assert.strictEqual(snap.plan.dayInfo[1].passage, true)
  assert.deepStrictEqual(snap.plan.dayInfo[1].crew, [ana.id])
  assert.deepStrictEqual(snap.slots.map(x => [x.day, x.state, x.recipeId, x.portionSource]), [
    [0, 'planned', recipe.id, null],
    [1, 'planned', null, { prepId: prep.id }]
  ])
  assert.strictEqual(snap.prep[0].day, -1)
  assert.strictEqual(snap.recipes[recipe.id].lines[0].amount, 150)

  // clearing a slot returns it to empty; shrinking the plan drops later days and their slots
  assert.strictEqual(repos.slots.assign(plan.id, 0, dinner, null).state, 'empty')
  assert.strictEqual(s.id, repos.slots.getAt(plan.id, 0, dinner).id)
  repos.plans.update(plan.id, { days: 1 })
  assert.deepStrictEqual(repos.slots.listForPlan(plan.id).map(x => x.day), [0])
  assert.deepStrictEqual(Object.keys(repos.plans.get(plan.id).dayInfo), ['0'])
})

test('only one plan can be active', (t) => {
  const repos = createRepos(tempDb(t).db)
  const a = repos.plans.create({ name: 'A', startDate: '2027-06-01', days: 1, state: 'active' })
  const b = repos.plans.create({ name: 'B', startDate: '2027-07-01', days: 1 })
  assert.throws(() => repos.plans.update(b.id, { state: 'active' }), ConflictError)
  repos.plans.update(a.id, { state: 'archived' })
  assert.strictEqual(repos.plans.update(b.id, { state: 'active' }).state, 'active')
  assert.strictEqual(repos.plans.getActive().id, b.id)
})
