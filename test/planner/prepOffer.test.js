const test = require('node:test')
const assert = require('node:assert')
const { passageRuns, prepOffer, applyPrepOffer } = require('../../plugin/planner/prepOffer')
const f = require('../helpers/fixtures')

const stew = f.recipe('stew', [], { prepMinutes: 15, cookMinutes: 45, reheatMinutes: 8, chilledShelfLifeDays: 2, frozenShelfLifeDays: 60 })
const curry = f.recipe('curry', [], { prepMinutes: 20, cookMinutes: 30, chilledShelfLifeDays: 3 })
const salad = f.recipe('salad', [], { prepMinutes: 10, cookMinutes: 0 })

test('passage runs are maximal runs of consecutive passage days', () => {
  const snap = f.snapshot({ days: 7, passage: [0, 1, 3, 5, 6] })
  assert.deepStrictEqual(passageRuns(snap.plan), [{ start: 0, end: 1 }, { start: 3, end: 3 }, { start: 5, end: 6 }])
})

test('2.17: slots in a run are proposed for a prep session on the last non-passage day before it', () => {
  const snap = f.snapshot({
    days: 6,
    passage: [2, 3, 4],
    recipes: [stew],
    slots: [
      f.slot('s2', 2, 'dinner', { recipeId: 'stew' }),
      f.slot('s4', 4, 'dinner', { recipeId: 'stew' })
    ]
  })
  const offer = prepOffer(snap, f.config())
  assert.strictEqual(offer.runs.length, 1)
  const run = offer.runs[0]
  assert.strictEqual(run.prepDay, 1)
  // day 2 is 1 day after prep (chilled, 2 days); day 4 is 3 days after (frozen)
  assert.deepStrictEqual(run.proposals.map(p => [p.slotId, p.storage]), [['s2', 'chilled'], ['s4', 'frozen']])
})

test('2.17: a run starting on the first day preps on pre-departure day -1', () => {
  const snap = f.snapshot({
    days: 3,
    passage: [0, 1],
    recipes: [curry],
    slots: [f.slot('s0', 0, 'dinner', { recipeId: 'curry' })]
  })
  assert.strictEqual(prepOffer(snap, f.config()).runs[0].prepDay, -1)
})

test('2.17: recipes without their own shelf life, or slots beyond it, are not proposed', () => {
  const snap = f.snapshot({
    days: 8,
    passage: [1, 2, 3, 4, 5, 6, 7],
    recipes: [curry, salad],
    slots: [
      f.slot('salad', 1, 'lunch', { recipeId: 'salad' }),
      f.slot('far', 5, 'dinner', { recipeId: 'curry' })
    ]
  })
  assert.deepStrictEqual(prepOffer(snap, f.config()).runs, [])
})

test('2.17: slots with the same recipe and storage share one prep session with summed servings', () => {
  const snap = f.snapshot({
    days: 4,
    crew: ['a', 'b', 'c'],
    passage: [1, 2],
    recipes: [stew, curry],
    slots: [
      f.slot('s1', 1, 'lunch', { recipeId: 'stew', cookedServings: 4 }),
      f.slot('s2', 2, 'dinner', { recipeId: 'stew' }),
      f.slot('s3', 2, 'lunch', { recipeId: 'curry' })
    ]
  })
  const run = prepOffer(snap, f.config()).runs[0]
  assert.deepStrictEqual(run.prepSessions.map(p => [p.recipeId, p.storage, p.servings, p.day]), [
    ['stew', 'chilled', 7, 0],
    ['curry', 'chilled', 3, 0]
  ])
})

test('2.17: galley minutes before count prep + cook, after count reheat for proposed slots', () => {
  const snap = f.snapshot({
    days: 3,
    passage: [1, 2],
    recipes: [stew, curry, salad],
    slots: [
      f.slot('s1', 1, 'dinner', { recipeId: 'stew' }), // 60 -> 8
      f.slot('s2', 2, 'dinner', { recipeId: 'curry' }), // 50 -> 10 (config default)
      f.slot('s3', 2, 'lunch', { recipeId: 'salad' }) // 10, not proposed
    ]
  })
  const run = prepOffer(snap, f.config()).runs[0]
  assert.strictEqual(run.minutesBefore, 120)
  assert.strictEqual(run.minutesAfter, 28)
  assert.deepStrictEqual(run.proposals.map(p => [p.minutesBefore, p.minutesAfter]), [[60, 8], [50, 10]])
})

test('2.17: accepting part of an offer regroups prep sessions from the chosen slots only', () => {
  const snap = f.snapshot({
    days: 4,
    passage: [1, 2],
    recipes: [stew],
    slots: [
      f.slot('s1', 1, 'dinner', { recipeId: 'stew' }),
      f.slot('s2', 2, 'dinner', { recipeId: 'stew' })
    ]
  })
  const offer = prepOffer(snap, f.config())
  const r = applyPrepOffer(offer, [{ day: 2, meal: 'dinner' }, { day: 3, meal: 'lunch' }])
  assert.deepStrictEqual(r.prepSessions, [{ key: '0:stew:chilled', day: 0, recipeId: 'stew', storage: 'chilled', servings: 2 }])
  assert.deepStrictEqual(r.slotUpdates, [{ day: 2, mealId: 'dinner', prepKey: '0:stew:chilled', eaten: 2 }])
  assert.deepStrictEqual(r.unknown, [{ day: 3, meal: 'lunch' }])
})
