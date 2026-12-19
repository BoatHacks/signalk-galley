// openApi.json (built by scripts/build-openapi.js) lists every registered
// route, and getOpenApi() returns it.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const pluginFactory = require('../../plugin/index.js')

test('every registered route is in openApi.json', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-test-'))
  const plugin = pluginFactory({ debug () {}, error () {}, getDataDirPath: () => dataDir }, { seedData: { ingredients: [], recipes: [] } })
  const routes = []
  const router = {}
  for (const m of ['get', 'post', 'put', 'delete']) router[m] = (p) => { routes.push([m, p]); return router }
  router.use = () => router
  router.access = () => router
  plugin.start({})
  plugin.registerWithRouter(router)
  plugin.stop()
  fs.rmSync(dataDir, { recursive: true, force: true })
  const doc = plugin.getOpenApi()
  assert.strictEqual(doc.openapi, '3.0.3')
  assert.ok(routes.length > 30)
  for (const [m, p] of routes) {
    const key = p.replace(/:(\w+)/g, '{$1}')
    assert.ok(doc.paths[key] && doc.paths[key][m], `${m.toUpperCase()} ${p} missing from openApi.json`)
  }
})

test('every operation has a unique operationId, a description and resolvable schema refs', () => {
  const doc = require('../../openApi.json')
  const ids = new Set()
  for (const [route, ops] of Object.entries(doc.paths)) {
    for (const [m, op] of Object.entries(ops)) {
      assert.ok(op.operationId, `${m} ${route} has no operationId`)
      assert.ok(!ids.has(op.operationId), `duplicate operationId ${op.operationId}`)
      ids.add(op.operationId)
      assert.ok(op.description, `${m} ${route} has no description`)
    }
  }
  const text = JSON.stringify(doc)
  for (const [, name] of text.matchAll(/"#\/components\/schemas\/(\w+)"/g)) {
    assert.ok(doc.components.schemas[name], `schema ${name} is referenced but not defined`)
  }
})
