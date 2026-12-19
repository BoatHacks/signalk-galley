#!/usr/bin/env node
// Development server for the webapp: the plugin router, the webapp under
// /signalk-galley/, a fake stowage-mgmt (in-process API and GET /items) and
// environment.mode. Data lives in a temp directory and is gone on exit.
//   node scripts/dev-server.js [--port 3123] [--night] [--no-stowage] [--demo]
const express = require('express')
const fs = require('fs')
const os = require('os')
const path = require('path')
const pluginFactory = require('../plugin/index.js')
const { createPropertyValues, createFakeStowage } = require('../test-helpers/fakeStowage')

const args = process.argv.slice(2)
const port = Number(args[args.indexOf('--port') + 1]) || 3123
const night = args.includes('--night')
const withStowage = !args.includes('--no-stowage')
const demo = args.includes('--demo')

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-dev-'))
const pv = createPropertyValues()
const stowage = createFakeStowage()
const app = {
  debug () {},
  error: console.error,
  getDataDirPath: () => dataDir,
  setPluginStatus () {},
  setPluginError: console.error,
  emitPropertyValue: pv.emitPropertyValue,
  onPropertyValues: pv.onPropertyValues,
  getSelfPath: p => (p === 'environment.time.timezoneOffset' ? 200 : undefined)
}
const plugin = pluginFactory(app)
plugin.start({})
if (withStowage) pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', stowage.api)

const server = express()
const router = express.Router()
plugin.registerWithRouter(router)
server.use('/plugins/signalk-galley', router)
server.get('/plugins/signalk-stowage-mgmt/items', (req, res) => {
  if (!withStowage) return res.status(404).json({ error: 'not found' })
  res.json(stowage.api.searchItems({ q: req.query.q }))
})
server.get('/plugins/signalk-stowage-mgmt/items/:id', (req, res) => {
  try { res.json(stowage.api.getItem(req.params.id)) } catch (err) { res.status(err.statusCode || 500).json({ error: err.message }) }
})
server.get('/signalk/v1/api/vessels/self/environment/mode', (req, res) => res.json({ value: night ? 'night' : 'day' }))
server.get('/signalk/v1/api/vessels/self/environment/time/timezoneOffset', (req, res) => res.json({ value: 200 }))
server.use('/signalk-galley', express.static(path.join(__dirname, '..', 'public')))
server.get('/', (req, res) => res.redirect('/signalk-galley/'))

async function seedDemo (base) {
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const t = await r.text()
    if (!r.ok) throw new Error(method + ' ' + p + ' ' + r.status + ' ' + t)
    return t ? JSON.parse(t) : null
  }
  const stock = [['off:en:pasta', 'Spaghetti 500 g', 500, 4], ['off:en:peeled-tomatoes', 'Chopped tomatoes 400 g', 400, 6],
    ['off:en:rice', 'Basmati rice 1 kg', 1000, 2], ['off:en:onion', 'Onions', 1, 8], ['off:en:oat-flakes', 'Rolled oats 500 g', 500, 1],
    ['off:en:milk', 'UHT milk 1 l', 1000, 3], ['off:en:egg', 'Eggs', 1, 10],
    ['off:en:potato', 'Boiled potatoes, jar 680 g', 680, 1, true]]
  for (const [ing, name, pack, qty, prepared] of stock) {
    const id = stowage.addItem({ name, placements: [{ location_id: 'loc-locker', quantity: qty }] })
    await call('POST', `/ingredients/${encodeURIComponent(ing)}/mappings`, { itemId: id, packSize: pack, prepared: Boolean(prepared) }).catch(() => {})
  }
  await call('POST', '/crew', { name: 'Ana', dietTags: ['vegetarian'] })
  await call('POST', '/crew', { name: 'Ben', allergens: ['milk'] })
  await call('POST', '/crew', { name: 'Caro', dislikes: ['off:en:onion'] })
  const plan = await call('POST', '/plans', { name: 'Baltic summer', startDate: new Date().toISOString().slice(0, 10), days: 7 })
  const recipes = await call('GET', '/recipes')
  const meal = n => plan.meals.find(m => m.name === n).id
  const pick = i => recipes[i % recipes.length].id
  for (let d = 0; d < 5; d++) {
    await call('PUT', `/plans/${plan.id}/slots/${d}/${meal('dinner')}`, { recipeId: pick(d * 2 + 1) })
    await call('PUT', `/plans/${plan.id}/slots/${d}/${meal('breakfast')}`, { recipeId: pick(d % 2) })
  }
  await call('PUT', `/plans/${plan.id}`, { dayInfo: { 3: { passage: true }, 4: { passage: true } } })
  await call('PUT', `/plans/${plan.id}`, { state: 'active' })
  for (const [recipeId, servings, storage] of [['starter:chili-sin-carne', 6, 'frozen'], ['starter:red-lentil-dal', 4, 'chilled']]) {
    const prep = await call('POST', `/plans/${plan.id}/prep`, { day: -1, recipeId, servings, storage })
    await call('POST', `/plans/${plan.id}/prep/${prep.id}/cook`)
  }
}

server.listen(port, async () => {
  console.log(`signalk-galley dev server: http://127.0.0.1:${port}/signalk-galley/ (data in ${dataDir})`)
  if (demo) await seedDemo(`http://127.0.0.1:${port}/plugins/signalk-galley/api`).catch(err => console.error('demo seed:', err.message))
})
process.on('SIGINT', () => { plugin.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(0) })
process.on('SIGTERM', () => { plugin.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); process.exit(0) })
