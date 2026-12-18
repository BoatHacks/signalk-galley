const test = require('node:test')
const assert = require('node:assert')
const { resolveConfig } = require('../../plugin/config')

test('SPEC 9: without saved lists, the default diet tags and allergens apply', () => {
  const c = resolveConfig({})
  assert.deepStrictEqual(Object.keys(c.dietTags), ['vegetarian', 'vegan', 'pescatarian'])
  assert.strictEqual(c.allergens.length, 14)
  assert.deepStrictEqual(c.restored, { dietTags: [], allergens: [] })
})

test('SPEC 9: unused defaults can be removed, defaults in use are put back', () => {
  const c = resolveConfig(
    { dietTags: [{ name: 'vegan', excludedClasses: ['meat', 'dairy'] }], allergens: ['gluten'] },
    { dietTags: new Set(['pescatarian']), allergens: new Set(['nuts', 'kiwi']) }
  )
  assert.deepStrictEqual(Object.keys(c.dietTags), ['vegan', 'pescatarian'])
  assert.deepStrictEqual(c.dietTags.vegan, ['meat', 'dairy'])
  assert.deepStrictEqual(c.allergens, ['gluten', 'nuts'])
  assert.deepStrictEqual(c.restored, { dietTags: ['pescatarian'], allergens: ['nuts'] })
})
