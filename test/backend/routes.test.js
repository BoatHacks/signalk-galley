const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const express = require('express')
const pluginFactory = require('../../plugin/index.js')

// Mimics signalk-server's plugin router: routes registered through
// router.access(level) are recorded with that level, plain ones as admin.
function recordingRouter () {
  const router = express.Router()
  const levels = {}
  const plain = {}
  for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
    plain[m] = router[m].bind(router)
    router[m] = (p, ...handlers) => {
      levels[m.toUpperCase() + ' ' + p] = 'admin'
      return plain[m](p, ...handlers)
    }
  }
  router.access = (level) => {
    const registrar = {}
    for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
      registrar[m] = (p, ...handlers) => {
        levels[m.toUpperCase() + ' ' + p] = level
        plain[m](p, ...handlers)
        return registrar
      }
    }
    return registrar
  }
  return { router, levels }
}

async function startServer (t, options) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-test-'))
  const plugin = pluginFactory({ debug () {}, error () {}, getDataDirPath: () => dataDir }, { seedData: { ingredients: [], recipes: [] } })
  plugin.start(options || {})
  const { router, levels } = recordingRouter()
  plugin.registerWithRouter(router)
  const app = express()
  app.use('/plugins/signalk-galley', router)
  const server = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)) })
  t.after(async () => {
    plugin.stop()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(dataDir, { recursive: true, force: true })
  })
  return { base: `http://127.0.0.1:${server.address().port}/plugins/signalk-galley`, levels }
}

test('GET routes are readonly and no route is admin-only', async (t) => {
  const { levels } = await startServer(t)
  assert.strictEqual(levels['GET /api/webapp-config'], 'readonly')
  for (const [route, level] of Object.entries(levels)) {
    assert.notStrictEqual(level, 'admin', route)
    assert.strictEqual(level, route.startsWith('GET ') ? 'readonly' : 'readwrite', route)
  }
  assert.strictEqual(levels['GET /config'], undefined)
})

test('GET /api/webapp-config returns the configured lists', async (t) => {
  const { base } = await startServer(t, {
    allergens: ['kiwi', 'milk'],
    dietTags: [{ name: 'vegan', excludedClasses: ['meat'] }, { name: 'no pork', excludedClasses: ['pork'] }],
    categories: [{ name: 'dairy', expiryWindowDays: 5 }, { name: 'other' }]
  })
  const res = await fetch(base + '/api/webapp-config')
  assert.strictEqual(res.status, 200)
  const body = await res.json()
  assert.deepStrictEqual(body.allergens, ['kiwi', 'milk'])
  assert.deepStrictEqual(body.dietTags, [
    { name: 'vegan', excludedClasses: ['meat'] },
    { name: 'no pork', excludedClasses: ['pork'] }
  ])
  assert.deepStrictEqual(body.categories, [{ name: 'dairy', expiryWindowDays: 5 }, { name: 'other', expiryWindowDays: null }])
  assert.deepStrictEqual(body.defaultMeals.map(m => m.name), ['breakfast', 'lunch', 'snack', 'dinner', 'night snack'])
  assert.deepStrictEqual(body.portionShelfLife, { chilled: 3, frozen: 90 })
})
