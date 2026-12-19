// Bundled recipe sets in data/recipe-sets/ import into a fresh install with
// every line resolved against the bundled catalog plus the set's own
// ingredients, and an amount on every line of a tracked ingredient.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const { startTestServer } = require('../../test-helpers/server')

const dir = path.join(__dirname, '..', '..', 'data', 'recipe-sets')
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'ingredients.odbl.json'), 'utf8')).ingredients

for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
  test(`recipe set ${file} imports without unresolved lines`, async (t) => {
    const set = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
    const s = await startTestServer({ seedData: { ingredients: catalog, recipes: [] } })
    t.after(() => s.close())
    const r = await s.post('/import/file', set)
    assert.strictEqual(r.status, 201)
    assert.strictEqual(r.body.recipes.length, set.recipes.length)
    assert.deepStrictEqual(r.body.recipes.filter(x => x.unresolved > 0), [])
    const tracked = new Set(catalog.concat(set.ingredients || []).filter(i => !i.untracked).map(i => i.id))
    for (const recipe of set.recipes) {
      assert.strictEqual(r.body.recipes.find(x => x.name === recipe.name).lines, recipe.lines.length, recipe.name)
      for (const l of recipe.lines) {
        if (tracked.has(l.ingredientId)) assert.strictEqual(typeof l.amount, 'number', `${recipe.name}: ${l.ingredientId} needs an amount`)
      }
    }
  })
}
