// Bundled data (ARCHITECTURE.md 2.7): the extract script, seeding, and the
// starter recipes against the catalog.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { parseTaxonomy, build } = require('../../scripts/extract-off-ingredients')
const pluginFactory = require('../../plugin/index.js')
const { openDb } = require('../../plugin/db')
const { seedBundledData } = require('../../plugin/seed')

const TAXONOMY = `# comment
en: dairy, dairy products
vegan:en: no

< en:dairy
en: milk, whole milk, cow milk
fr: lait
allergens:en: en:milk

en: beef stock, beef broth
vegetarian:en: no
vegan:en: no
`

test('extract script: names, inherited properties, warnings', () => {
  const entries = parseTaxonomy(TAXONOMY)
  assert.deepStrictEqual(entries.get('en:milk').parents, ['en:dairy'])
  const warnings = []
  const out = build(entries, [
    { offId: 'en:milk', name: 'milk', category: 'dairy', baseUnit: 'ml', storageClass: 'chilled', expectAllergens: ['milk'], foodClasses: ['dairy'], dropAliases: ['cow milk'] },
    { offId: 'en:beef-stock', name: 'beef stock', category: 'spices and condiments', baseUnit: 'ml', untracked: true },
    { offId: 'en:unknown', name: 'x', baseUnit: 'g' }
  ], w => warnings.push(w))
  assert.strictEqual(out.length, 2)
  assert.deepStrictEqual(out[0].aliases, ['whole milk'])
  assert.deepStrictEqual(out[0].allergens, ['milk'])
  assert.strictEqual(out[0].off.vegan, 'no')
  assert.ok(warnings.some(w => /en:unknown: not in the taxonomy/.test(w)))
  assert.ok(warnings.some(w => /en:beef-stock: vegetarian:no but no matching food class/.test(w)))
})

test('seeding inserts once and keeps user edits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-test-'))
  const db = openDb(dir)
  const first = seedBundledData(db)
  assert.ok(first.ingredients >= 58)
  assert.strictEqual(first.recipes, 20)
  db.prepare("UPDATE ingredients SET name = 'risotto rice' WHERE id = 'off:en:rice'").run()
  const second = seedBundledData(db)
  assert.deepStrictEqual(second, { ingredients: 0, recipes: 0 })
  assert.strictEqual(db.prepare("SELECT name FROM ingredients WHERE id = 'off:en:rice'").get().name, 'risotto rice')
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('starter recipes are valid, AI-flagged and use only catalog ingredients', () => {
  const catalog = require('../../data/ingredients.odbl.json').ingredients
  const byId = new Map(catalog.map(i => [i.id, i]))
  const { recipes } = require('../../data/starter-recipes.json')
  const ids = new Set()
  for (const r of recipes) {
    assert.match(r.id, /^starter:[a-z0-9-]+$/)
    assert.ok(!ids.has(r.id), 'duplicate ' + r.id)
    ids.add(r.id)
    assert.strictEqual(r.provenance.aiGenerated, true, r.id)
    assert.ok(r.yield > 0 && r.steps.length > 0 && r.lines.length > 0, r.id)
    for (const l of r.lines) {
      const ing = byId.get(l.ingredientId)
      assert.ok(ing, `${r.id}: unknown ingredient ${l.ingredientId}`)
      if (!ing.untracked) assert.ok(l.amount > 0, `${r.id}: ${l.ingredientId} needs an amount`)
    }
  }
})

test('the plugin seeds the bundled data on start', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-test-'))
  const plugin = pluginFactory({ debug () {}, error () {}, getDataDirPath: () => dir })
  plugin.start({})
  plugin.stop()
  const db = openDb(dir)
  assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM recipes WHERE id LIKE 'starter:%'").get().n, 20)
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
