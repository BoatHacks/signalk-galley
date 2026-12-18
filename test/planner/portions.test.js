const test = require('node:test')
const assert = require('node:assert')
const {
  plannedSourceIssues,
  portionSuggestions,
  applyPortionSuggestions,
  shelfLife
} = require('../../plugin/planner/portions')
const f = require('../helpers/fixtures')

const stew = f.recipe('stew', [], { chilledShelfLifeDays: 2, frozenShelfLifeDays: 60 })
const salad = f.recipe('salad', [])

test('shelf life falls back to the config defaults (3 days chilled, 90 frozen)', () => {
  const c = f.config()
  assert.strictEqual(shelfLife(stew, 'chilled', c), 2)
  assert.strictEqual(shelfLife(salad, 'chilled', c), 3)
  assert.strictEqual(shelfLife(salad, 'frozen', c), 90)
})

test('2.15: a planned portion is valid after the cook day and up to cook day + shelf life', () => {
  const snap = f.snapshot({
    days: 5,
    recipes: [stew],
    prep: [f.prep('p1', 0, 'stew', 10, { storage: 'chilled' })],
    slots: [
      f.slot('same', 0, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 2 }),
      f.slot('ok1', 1, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 2 }),
      f.slot('ok2', 2, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 2 }),
      f.slot('late', 3, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 2 })
    ]
  })
  const issues = plannedSourceIssues(snap, f.config())
  assert.deepStrictEqual(issues.map(i => [i.kind, i.slotId]), [['source-window', 'same'], ['source-window', 'late']])
})

test('2.15: allocating more servings than the source produces warns on each planned consumer', () => {
  const snap = f.snapshot({
    recipes: [stew],
    slots: [
      f.slot('src', 0, 'dinner', { recipeId: 'stew', cookedServings: 5, eatenServings: 2 }),
      f.slot('c1', 1, 'lunch', { portionSource: { slotId: 'src' }, eatenServings: 2 }),
      f.slot('c2', 1, 'dinner', { portionSource: { slotId: 'src' }, eatenServings: 2 })
    ]
  })
  const issues = plannedSourceIssues(snap, f.config())
  assert.deepStrictEqual(issues.map(i => [i.kind, i.slotId, i.allocated, i.produced]), [
    ['source-over-allocated', 'c1', 4, 3],
    ['source-over-allocated', 'c2', 4, 3]
  ])
})

test('2.15: a skipped source shows a conflict on the slots referencing it', () => {
  const snap = f.snapshot({
    recipes: [stew],
    prep: [f.prep('p1', 0, 'stew', 4, { state: 'skipped' })],
    slots: [f.slot('c1', 1, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 2 })]
  })
  assert.deepStrictEqual(plannedSourceIssues(snap, f.config()).map(i => i.kind), ['source-skipped'])
})

test('2.16: extra servings are proposed for empty slots within the shelf life, earliest first', () => {
  const snap = f.snapshot({
    days: 4,
    crew: ['a', 'b'],
    recipes: [stew],
    slots: [
      f.slot('src', 0, 'dinner', { recipeId: 'stew', cookedServings: 7, eatenServings: 2 }),
      f.slot('full', 1, 'breakfast', { recipeId: 'salad' })
    ]
  })
  const s = portionSuggestions(snap, f.config())
  // 5 extra: day 1 lunch (2), day 1 dinner (2), day 2 breakfast (1, partial)
  assert.deepStrictEqual(s.map(x => [x.day, x.mealId, x.eaten, x.partial]), [
    [1, 'lunch', 2, false],
    [1, 'dinner', 2, false],
    [2, 'breakfast', 1, true]
  ])
  assert.strictEqual(s[0].id, 'slot:src:1:lunch')
})

test('2.16: suggestions stay inside the plan and the shelf life, and skip servings already allocated', () => {
  const snap = f.snapshot({
    days: 2,
    recipes: [stew],
    meals: ['dinner'],
    prep: [f.prep('p1', 0, 'stew', 20, { storage: 'chilled' })],
    slots: [f.slot('c1', 1, 'dinner', { portionSource: { prepId: 'p1' }, eatenServings: 2 })]
  })
  assert.deepStrictEqual(portionSuggestions(snap, f.config()), [])
})

test('2.16: an empty slot is proposed for one source only', () => {
  const snap = f.snapshot({
    days: 3,
    meals: ['dinner'],
    recipes: [stew],
    prep: [f.prep('p1', 0, 'stew', 2), f.prep('p2', 0, 'stew', 2)]
  })
  const s = portionSuggestions(snap, f.config())
  assert.deepStrictEqual(s.map(x => [x.sourceId, x.day]), [['p1', 1], ['p2', 2]])
})

test('2.16: applying returns slot updates only for confirmed ids', () => {
  const suggestions = [
    { id: 'prep:p1:1:dinner', sourceKind: 'prep', sourceId: 'p1', day: 1, mealId: 'dinner', eaten: 2 },
    { id: 'slot:s1:2:lunch', sourceKind: 'slot', sourceId: 's1', day: 2, mealId: 'lunch', eaten: 1 }
  ]
  const r = applyPortionSuggestions(suggestions, ['slot:s1:2:lunch', 'nope'])
  assert.deepStrictEqual(r, {
    updates: [{ day: 2, mealId: 'lunch', portionSource: { slotId: 's1' }, eaten: 1 }],
    unknownIds: ['nope']
  })
})
