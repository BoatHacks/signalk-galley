const test = require('node:test')
const assert = require('node:assert')
const { expiringSuggestions } = require('../../plugin/planner/expiring')
const f = require('../helpers/fixtures')

const yoghurt = f.ingredient('yoghurt', { category: 'dairy' })
const lentils = f.ingredient('lentils', { category: 'dry goods' })
const soy = f.ingredient('soy', { category: 'spices and condiments', untracked: true })

function catalog (recipes, mappings) {
  const snap = f.snapshot({ ingredients: [yoghurt, lentils, soy], recipes, mappings })
  return { recipes: snap.recipes, ingredients: snap.ingredients, mappings: snap.mappings }
}

const config = f.config({
  categories: [{ name: 'dairy', expiryWindowDays: 3 }, { name: 'dry goods' }, { name: 'spices and condiments' }],
  globalExpiryWindowDays: 30
})

test('each ingredient is judged by its category window, else the global window', () => {
  const cat = catalog(
    [f.recipe('dal', [['lentils', 250], ['yoghurt', 100]])],
    [f.mapping('m1', 'yoghurt', 'y', 500), f.mapping('m2', 'lentils', 'l', 500)]
  )
  const stock = f.stock([
    { id: 'y', quantity: 1, expiresAt: '2027-06-05' }, // 4 days, dairy window 3: not expiring
    { id: 'l', quantity: 1, expiresAt: '2027-06-20' } // 19 days, global 30: expiring
  ])
  const s = expiringSuggestions(cat, stock, config, '2027-06-01')
  assert.deepStrictEqual(s.map(r => r.ingredients.map(i => i.ingredientId)), [['lentils']])
})

test('recipes are ranked by the share of expiring stock they use', () => {
  const cat = catalog(
    [
      f.recipe('dal', [['lentils', 500]]),
      f.recipe('soup', [['lentils', 100]]),
      f.recipe('toast', [])
    ],
    [f.mapping('m', 'lentils', 'l', 500)]
  )
  const stock = f.stock([{ id: 'l', quantity: 1, expiresAt: '2027-06-10' }])
  const s = expiringSuggestions(cat, stock, config, '2027-06-01')
  assert.deepStrictEqual(s.map(r => [r.recipeId, r.score]), [['dal', 1], ['soup', 0.2]])
  assert.strictEqual(s[0].ingredients[0].daysLeft, 9)
})

test('untracked ingredients and expired opened items are not counted', () => {
  const cat = catalog(
    [f.recipe('stirfry', [['soy', null], ['yoghurt', 100]])],
    [f.mapping('ms', 'soy', 'soy-item', 150), f.mapping('mo', 'yoghurt', 'open', 200, { opened: true })]
  )
  const stock = f.stock([
    { id: 'soy-item', quantity: 1, expiresAt: '2027-06-02' },
    { id: 'open', quantity: 1, expiresAt: '2027-05-30' }
  ])
  assert.deepStrictEqual(expiringSuggestions(cat, stock, config, '2027-06-01'), [])
})

test('without stock there are no suggestions', () => {
  assert.deepStrictEqual(expiringSuggestions(catalog([], []), null, config, '2027-06-01'), [])
})
