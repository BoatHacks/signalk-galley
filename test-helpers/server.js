// Boots the plugin through registerWithRouter() on express against a temp
// data directory, with a fake app and optionally a fake stowage-mgmt.
const express = require('express')
const fs = require('fs')
const os = require('os')
const path = require('path')
const pluginFactory = require('../plugin/index.js')
const { createPropertyValues } = require('./fakeStowage')

async function startTestServer (opts) {
  const o = opts || {}
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-test-'))
  const pv = createPropertyValues()
  const statuses = []
  const fakeApp = {
    debug () {},
    error () {},
    getDataDirPath: () => dataDir,
    setPluginStatus: s => statuses.push(s),
    emitPropertyValue: pv.emitPropertyValue,
    onPropertyValues: pv.onPropertyValues,
    getSelfPath: p => (o.selfPaths || {})[p]
  }
  const plugin = pluginFactory(fakeApp, {
    seedData: o.seedData || { ingredients: [], recipes: [] },
    now: o.now,
    fetch: o.fetch
  })
  plugin.start(o.options || {})
  if (o.stowage) pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', o.stowage.api)

  const app = express()
  if (o.levels) app.use((req, res, next) => next())
  const router = express.Router()
  plugin.registerWithRouter(router)
  app.use('/plugins/signalk-galley', router)
  const server = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)) })
  const base = `http://127.0.0.1:${server.address().port}/plugins/signalk-galley/api`

  async function request (method, p, body, headers) {
    const init = { method, headers: Object.assign({}, headers || {}) }
    if (body !== undefined) {
      if (Buffer.isBuffer(body) || typeof body === 'string') {
        init.body = body
      } else {
        init.body = JSON.stringify(body)
        init.headers['content-type'] = 'application/json'
      }
    }
    const res = await fetch(base + p, init)
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch (err) { json = null }
    return { status: res.status, body: json, text, headers: res.headers }
  }

  return {
    base,
    dataDir,
    plugin,
    statuses,
    propertyValues: pv,
    get: p => request('GET', p),
    post: (p, b, h) => request('POST', p, b, h),
    put: (p, b) => request('PUT', p, b),
    del: p => request('DELETE', p),
    async close () {
      plugin.stop()
      await new Promise(resolve => server.close(resolve))
      fs.rmSync(dataDir, { recursive: true, force: true })
    }
  }
}

module.exports = { startTestServer }
