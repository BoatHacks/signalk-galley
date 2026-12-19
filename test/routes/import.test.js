const test = require('node:test')
const assert = require('node:assert')
const { startTestServer } = require('../../test-helpers/server')
const seed = require('../helpers/seed')

test('file import creates recipes with unresolved lines; export round-trips', async (t) => {
  const s = await startTestServer({ seedData: seed })
  t.after(() => s.close())
  const mealie = {
    name: 'Tomato rice',
    slug: 'tomato-rice',
    recipeYield: '2',
    recipeIngredient: [{ originalText: '200 g rice' }, { originalText: '400 g chopped tomatoes' }, { originalText: '1 bunch lovage' }],
    recipeInstructions: [{ text: 'Cook.' }]
  }
  let r = await s.post('/import/file', Buffer.from(JSON.stringify(mealie)), { 'content-type': 'application/octet-stream' })
  assert.strictEqual(r.status, 201)
  assert.deepStrictEqual(r.body.recipes.map(x => [x.name, x.lines, x.unresolved]), [['Tomato rice', 2, 1]])
  const recipe = (await s.get('/recipes/' + r.body.recipes[0].id)).body
  assert.strictEqual(recipe.provenance.source, 'importedFile')
  assert.deepStrictEqual(recipe.unresolvedLines, ['1 bunch lovage'])

  const exported = (await s.get('/export')).body
  assert.strictEqual(exported.format, 'signalk-galley')
  assert.strictEqual(exported.recipes.length, 2)

  const other = await startTestServer({ seedData: { ingredients: [], recipes: [] } })
  t.after(() => other.close())
  r = await other.post('/import/file', exported)
  assert.strictEqual(r.status, 201)
  const chili = (await other.get('/recipes/starter:chili')).body
  assert.strictEqual(chili.provenance.aiGenerated, true)
  assert.strictEqual(chili.lines.length, 4)
  assert.strictEqual((await other.get('/ingredients')).body.length, 5)

  r = await s.post('/import/file', Buffer.from('nothing here'), { 'content-type': 'text/plain' })
  assert.strictEqual(r.status, 422)
})

test('URL import uses the injected fetch and reports failures as 422', async (t) => {
  const page = '<script type="application/ld+json">{"@type":"Recipe","name":"Rice","recipeYield":2,"recipeIngredient":["150 g rice"]}</script>'
  const s = await startTestServer({ seedData: seed, fetch: async () => new Response(page, { status: 200 }) })
  t.after(() => s.close())
  let r = await s.post('/import/url', { url: 'https://example.org/rice' })
  assert.strictEqual(r.status, 201)
  const recipe = (await s.get('/recipes/' + r.body.recipes[0].id)).body
  assert.strictEqual(recipe.sourceUrl, 'https://example.org/rice')
  assert.strictEqual(recipe.provenance.source, 'importedUrl')
  r = await s.post('/import/url', { url: 'ftp://example.org' })
  assert.strictEqual(r.status, 422)
})
