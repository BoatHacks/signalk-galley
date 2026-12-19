const test = require('node:test')
const assert = require('node:assert')
const path = require('path')
const { pathToFileURL } = require('url')

const load = () => import(pathToFileURL(path.join(__dirname, '../../public/js/helpers.js')).href)

test('timezone offset is (-)hhmm encoded', async () => {
  const h = await load()
  assert.strictEqual(h.tzOffsetMinutes(200), 120)
  assert.strictEqual(h.tzOffsetMinutes('-930'), -570)
  assert.strictEqual(h.tzOffsetMinutes(545), 345)
  assert.strictEqual(h.tzOffsetMinutes(undefined), null)
  assert.strictEqual(h.tzOffsetMinutes('x'), null)
})

test('ship time uses the offset, UTC with Z without it', async () => {
  const h = await load()
  const t = Date.UTC(2027, 5, 1, 23, 30)
  assert.deepStrictEqual(h.shipTime(t, 120), { date: '2027-06-02', time: '01:30' })
  assert.deepStrictEqual(h.shipTime(t, null), { date: '2027-06-01', time: '23:30Z' })
  assert.deepStrictEqual(h.shipTime(t, -570), { date: '2027-06-01', time: '14:00' })
})

test('date arithmetic', async () => {
  const h = await load()
  assert.strictEqual(h.addDays('2027-02-27', 2), '2027-03-01')
  assert.strictEqual(h.addDays('2027-01-01', -1), '2026-12-31')
  assert.strictEqual(h.daysBetween('2027-06-01', '2027-06-08'), 7)
  assert.strictEqual(h.weekday('2027-06-01'), 'Tue')
})

test('amounts use SI prefixes and about three significant figures', async () => {
  const h = await load()
  assert.strictEqual(h.formatAmount(1200, 'g'), '1.2 kg')
  assert.strictEqual(h.formatAmount(2500, 'ml'), '2.5 l')
  assert.strictEqual(h.formatAmount(37.5, 'g'), '37.5 g')
  assert.strictEqual(h.formatAmount(0.25, 'pc'), '0.25 pc')
  assert.strictEqual(h.formatAmount(1574, 'g'), '1.57 kg')
  assert.strictEqual(h.formatAmount(12, 'pc'), '12 pc')
  assert.strictEqual(h.formatAmount(0, 'g'), '0 g')
  assert.strictEqual(h.formatAmount(null, 'g'), '-')
  assert.strictEqual(h.formatAmount(undefined, 'g'), '-')
})

test('number fields', async () => {
  const h = await load()
  assert.strictEqual(h.parseDecimal('1,5'), 1.5)
  assert.strictEqual(h.parseDecimal(' 2 '), 2)
  assert.strictEqual(h.parseDecimal(''), null)
  assert.ok(Number.isNaN(h.parseDecimal('2 kg')))
  assert.strictEqual(h.parseInteger('12'), 12)
  assert.ok(Number.isNaN(h.parseInteger('1.5')))
})

test('hash routes round-trip', async () => {
  const h = await load()
  assert.deepStrictEqual(h.parseHash('#/recipes/starter%3Achili?q=hot+pot&tag='), { path: ['recipes', 'starter:chili'], query: { q: 'hot pot', tag: '' } })
  assert.deepStrictEqual(h.parseHash(''), { path: [], query: {} })
  assert.strictEqual(h.buildHash(['recipes'], { q: 'a b', tag: '' }), '#/recipes?q=a%20b')
  assert.deepStrictEqual(h.parseHash(h.buildHash(['ingredients', 'off:en:rice'], { cat: 'dry goods' })), { path: ['ingredients', 'off:en:rice'], query: { cat: 'dry goods' } })
})

test('state colours: unknown stock is grey, never green', async () => {
  const h = await load()
  const enough = h.requirementState({ required: 100, shortfall: 0 }, true)
  const short = h.requirementState({ required: 100, shortfall: 5 }, true)
  const unknown = h.requirementState({ required: 100, shortfall: 0 }, false)
  assert.strictEqual(enough.theme, 'teal')
  assert.strictEqual(short.theme, 'orange')
  assert.strictEqual(unknown.theme, 'offline')
  assert.strictEqual(h.requirementState({ untracked: true, required: null }, true), unknown)
  assert.strictEqual(new Set([enough.icon, short.icon, unknown.icon]).size, 3)
  assert.strictEqual(h.slotTheme(null, []), 'offline')
  assert.strictEqual(h.slotTheme({ state: 'cooking' }, []), 'red')
  assert.strictEqual(h.slotTheme({ state: 'planned' }, [{}]), 'orange')
  assert.strictEqual(h.slotTheme({ state: 'planned' }, []), 'teal')
  assert.strictEqual(h.slotTheme({ state: 'planned' }, [{ kind: 'dislike' }]), 'teal')
  assert.strictEqual(h.slotTheme({ state: 'cooked' }, []), 'green')
})

test('shopping lines group in category order, unknown categories last', async () => {
  const h = await load()
  const groups = h.groupByCategory([{ category: 'zzz' }, { category: 'dairy' }, { category: 'frozen' }, { category: null }], ['dairy', 'frozen', 'other'])
  assert.deepStrictEqual(groups.map(g => g.category), ['dairy', 'frozen', 'other', 'zzz'])
})

test('warning texts name crew and ingredient', async () => {
  const h = await load()
  const names = { crew: { c1: 'Ana' }, ingredients: { i1: 'beef' } }
  assert.strictEqual(h.warningText({ kind: 'diet', crewId: 'c1', ingredientId: 'i1', dietTag: 'vegetarian', foodClass: 'meat' }, names), 'Ana (vegetarian): beef is meat')
  assert.strictEqual(h.warningText({ kind: 'allergen', crewId: 'c1', ingredientId: 'i1', allergen: 'milk' }, names), 'Ana: beef contains milk')
  assert.strictEqual(h.warningText({ kind: 'dislike', crewId: 'c1', ingredientId: 'i1' }, names), 'Ana does not like beef')
})

test('recipe search matches name, tags, ingredient names and unresolved lines', async () => {
  const h = await load()
  const byId = { a: { id: 'a', name: 'Spring onions', aliases: ['scallions'] }, b: { id: 'b', name: 'Bamboo sprouts' }, c: { id: 'c', name: 'Rice' } }
  const r = (name, ids, extra) => Object.assign({ name, tags: [], unresolvedLines: [], lines: ids.map(i => ({ ingredientId: i })) }, extra)
  const list = [r('Stir fry', ['b', 'c']), r('Omelette', ['a']), r('Rice pudding', ['c']), r('Soup', [], { unresolvedLines: ['2 sprigs thyme'] }), r('Dal', ['x'], { tags: ['spicy'] })]
  const names = q => list.filter(x => h.recipeMatches(x, q, byId)).map(x => x.name)
  assert.deepStrictEqual(names('spr'), ['Stir fry', 'Omelette', 'Soup'])
  assert.deepStrictEqual(names('RICE'), ['Stir fry', 'Rice pudding'])
  assert.deepStrictEqual(names('spicy'), ['Dal'])
  assert.deepStrictEqual(names('scallion'), ['Omelette'])
  assert.deepStrictEqual(names('  '), list.map(x => x.name))
})

test('splitSteps gives one step per non-empty line and drops list markers', async () => {
  const h = await load()
  assert.deepStrictEqual(h.splitSteps('1. Chop.\n\n 2) Fry.\r\n- Serve.\nCook 2.5 min'), ['Chop.', 'Fry.', 'Serve.', 'Cook 2.5 min'])
  assert.deepStrictEqual(h.splitSteps(''), [])
  assert.deepStrictEqual(h.splitSteps(null), [])
})

test('stepLines finds lines by name, alias or last word, plural tolerant', async () => {
  const h = await load()
  const ing = {
    a: { name: 'Chopped tomatoes', aliases: [] },
    b: { name: 'Onion', aliases: ['shallot'] },
    c: { name: 'Rice', aliases: [] },
    d: { name: 'Rice flour', aliases: [] }
  }
  const lines = ['a', 'b', 'c', 'd'].map(id => ({ ingredientId: id }))
  const ids = t => h.stepLines(t, lines, ing).map(l => l.ingredientId)
  assert.deepStrictEqual(ids('Add the tomatoes and two onions.'), ['a', 'b'])
  assert.deepStrictEqual(ids('Fry the shallot, then serve with rice.'), ['b', 'c'])
  assert.deepStrictEqual(ids('Stir.'), [])
})
