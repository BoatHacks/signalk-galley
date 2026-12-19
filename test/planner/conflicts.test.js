const test = require('node:test')
const assert = require('node:assert')
const { findConflicts } = require('../../plugin/planner/conflicts')
const f = require('../helpers/fixtures')

const ingredients = [
  f.ingredient('flour', { allergens: ['gluten'] }),
  f.ingredient('gelatin', { foodClasses: ['gelatin'] }),
  f.ingredient('honey', { foodClasses: ['honey'] }),
  f.ingredient('tuna', { foodClasses: ['fish'], allergens: ['fish'] }),
  f.ingredient('bacon', { foodClasses: ['meat', 'pork'] }),
  f.ingredient('wine', { foodClasses: ['alcohol'] })
]

function crew (id, dietTags, allergens, dislikes) {
  return { id, name: id, dietTags: dietTags || [], allergens: allergens || [], dislikes: dislikes || [] }
}

function run (recipeLines, members, opts) {
  const o = opts || {}
  const snap = f.snapshot(Object.assign({
    crew: members.map(m => m.id),
    crewMembers: members,
    ingredients,
    recipes: [f.recipe('r', recipeLines.map(i => [i, 100]))],
    slots: [f.slot('s1', 0, 'dinner', { recipeId: 'r' })]
  }, o.snapshot))
  return findConflicts(snap, f.config(o.config), o.stock || null)
}

test('2.6: an ingredient carrying a crew allergen conflicts', () => {
  const c = run(['flour'], [crew('a', [], ['gluten'])])
  assert.deepStrictEqual(c, [{ slotId: 's1', day: 0, mealId: 'dinner', kind: 'allergen', crewId: 'a', ingredientId: 'flour', allergen: 'gluten' }])
})

test('2.6: an ingredient a crew member dislikes gives a dislike warning', () => {
  const c = run(['bacon', 'honey'], [crew('a', [], [], ['bacon']), crew('b')])
  assert.deepStrictEqual(c, [{ slotId: 's1', day: 0, mealId: 'dinner', kind: 'dislike', crewId: 'a', ingredientId: 'bacon' }])
})

test('2.1: vegetarian excludes gelatin, vegan excludes honey, pescatarian allows fish', () => {
  assert.strictEqual(run(['gelatin'], [crew('v', ['vegetarian'])])[0].foodClass, 'gelatin')
  assert.strictEqual(run(['honey'], [crew('v', ['vegetarian'])]).length, 0)
  assert.strictEqual(run(['honey'], [crew('v', ['vegan'])])[0].dietTag, 'vegan')
  assert.strictEqual(run(['tuna'], [crew('p', ['pescatarian'])]).length, 0)
  const bacon = run(['bacon'], [crew('p', ['pescatarian'])])
  assert.deepStrictEqual(bacon.map(c => c.foodClass).sort(), ['meat', 'pork'])
})

test('2.1: diet tags added in config exclude their classes', () => {
  const c = run(['wine', 'bacon'], [crew('h', ['no alcohol'])], {
    config: { dietTags: [{ name: 'no alcohol', excludedClasses: ['alcohol'] }] }
  })
  assert.deepStrictEqual(c.map(x => [x.dietTag, x.ingredientId]), [['no alcohol', 'wine']])
})

test('2.6: only crew on board that day are checked', () => {
  const members = [crew('a'), crew('g', [], ['gluten'])]
  const c = run(['flour'], members, {
    snapshot: { dayInfo: { 0: { crew: ['a'], passage: false } } }
  })
  assert.strictEqual(c.length, 0)
})

test('2.6: a slot eating from a prep session is checked against the prep recipe', () => {
  const members = [crew('v', ['vegetarian'])]
  const snap = {
    prep: [f.prep('p1', 0, 'r', 4)],
    slots: [f.slot('s2', 1, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 1 })]
  }
  const c = run(['bacon'], members, { snapshot: snap })
  assert.ok(c.some(x => x.slotId === 's2' && x.kind === 'diet'))
})

test('2.14: an existing portion item expired before the slot date, or gone, is flagged', () => {
  const snap = {
    startDate: '2027-06-01',
    portions: [{ itemId: 'pi', recipeId: 'r', storage: 'chilled', cookDate: '2027-05-28' }],
    slots: [
      f.slot('s1', 2, 'dinner', { portionSource: { itemId: 'pi' }, eatenServings: 1 }),
      f.slot('s2', 2, 'lunch', { portionSource: { itemId: 'gone' }, eatenServings: 1 })
    ]
  }
  const stock = f.stock([{ id: 'pi', quantity: 2, expiresAt: '2027-06-02' }])
  const c = run(['flour'], [crew('a')], { snapshot: snap, stock })
  assert.deepStrictEqual(c.map(x => [x.kind, x.slotId]).sort(), [['portion-expired', 's1'], ['portion-missing', 's2']])
})

test('repeated lines of one ingredient give one conflict', () => {
  const c = run(['flour', 'flour'], [crew('a', [], ['gluten'])])
  assert.strictEqual(c.length, 1)
})
