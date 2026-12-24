// Galley against a real signalk-stowage-mgmt (1.4.3 or later), both plugins in
// one express app with shared PropertyValues. Skipped unless
// STOWAGE_MGMT_PATH points at a stowage-mgmt checkout:
//   STOWAGE_MGMT_PATH=../signalk-stowage-mgmt node --test test/integration/stowage.test.js
const test = require('node:test')
const assert = require('node:assert')
const express = require('express')
const fs = require('fs')
const os = require('os')
const path = require('path')
const galleyFactory = require('../../plugin/index.js')
const { createPropertyValues } = require('../../test-helpers/fakeStowage')
const seed = require('../helpers/seed')

const STOWAGE = process.env.STOWAGE_MGMT_PATH

async function boot (t, { galleyFirst = true } = {}) {
  const stowageFactory = require(path.resolve(STOWAGE, 'plugin/index.js'))
  const pv = createPropertyValues()
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'galley-stowage-'))
  const errors = []
  // signalk-server gives each plugin its own shallow copy of app.
  const appFor = id => {
    const dir = path.join(root, id)
    fs.mkdirSync(dir)
    return {
      debug () {},
      error: e => errors.push(e),
      handleMessage () {},
      setPluginStatus () {},
      getSelfPath: () => undefined,
      getDataDirPath: () => dir,
      emitPropertyValue: pv.emitPropertyValue,
      onPropertyValues: pv.onPropertyValues
    }
  }
  const stowage = stowageFactory(appFor('stowage'))
  const galley = galleyFactory(appFor('galley'), {
    seedData: seed,
    now: () => new Date('2027-06-01T12:00:00Z')
  })

  const app = express()
  for (const plugin of [stowage, galley]) {
    const router = express.Router()
    plugin.registerWithRouter(router)
    app.use(`/plugins/${plugin.id}`, router)
  }
  const server = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)) })
  const base = `http://127.0.0.1:${server.address().port}/plugins`

  async function request (method, url, body) {
    const init = { method }
    if (body !== undefined) {
      init.body = JSON.stringify(body)
      init.headers = { 'content-type': 'application/json' }
    }
    const res = await fetch(base + url, init)
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null, text }
  }
  async function ok (method, url, body) {
    const r = await request(method, url, body)
    assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${r.text}`)
    return r.body
  }
  const api = p => `/signalk-galley/api${p}`
  const stock = p => `/signalk-stowage-mgmt${p}`

  t.after(async () => {
    galley.stop()
    stowage.stop()
    await new Promise(resolve => server.close(resolve))
    fs.rmSync(root, { recursive: true, force: true })
  })

  // Stowage's locations are needed for galley's config, so stowage starts
  // once before the start order under test.
  stowage.start({})
  const [site] = await ok('GET', stock('/sites'))
  const locker = await ok('POST', stock('/locations'), { name: 'Locker', type: 'storage_space' })
  const fridge = await ok('POST', stock('/locations'), { name: 'Fridge', type: 'storage_space' })
  stowage.stop()

  const options = { storageLocations: [{ siteId: site.id, storageClass: 'chilled', locationId: fridge.id }] }
  if (galleyFirst) {
    galley.start(options)
    stowage.start({})
  } else {
    stowage.start({})
    galley.start(options)
  }

  return { stowage, request, ok, api, stock, errors, locker, fridge }
}

async function pantry (ctx) {
  const { ok, api, stock, locker, fridge } = ctx
  const add = fields => ok('POST', stock('/items'), Object.assign({ location_id: locker.id }, fields))
  const tomatoes = await add({ name: 'Tomatoes 400 g', actual_quantity: 4, expires_at: '2028-01-01' })
  const beans = await add({ name: 'Kidney beans 400 g', actual_quantity: 3, expires_at: '2028-01-01' })
  const onions = await add({ name: 'Onions', actual_quantity: 5 })
  // Beans split over two locations, so galley has to write a placement.
  await ok('POST', stock(`/items/${beans.id}/split`), { from_location_id: locker.id, to_location_id: fridge.id, quantity: 1 })
  await ok('POST', api('/ingredients/ing:tomatoes/mappings'), { itemId: tomatoes.id, packSize: 400 })
  await ok('POST', api('/ingredients/ing:beans/mappings'), { itemId: beans.id, packSize: 400 })
  await ok('POST', api('/ingredients/ing:onion/mappings'), { itemId: onions.id, packSize: 1 })
  const plan = await ok('POST', api('/plans'), { name: 'Trip', startDate: '2027-06-01', days: 3, crew: [] })
  return { tomatoes, beans, onions, plan, dinner: plan.meals.find(m => m.name === 'dinner').id }
}

test('real stowage-mgmt', { skip: STOWAGE ? false : 'STOWAGE_MGMT_PATH is not set' }, async (suite) => {
  for (const galleyFirst of [true, false]) {
    await suite.test(`galley finds the API when it starts ${galleyFirst ? 'before' : 'after'} stowage-mgmt`, async (t) => {
      const { ok, api } = await boot(t, { galleyFirst })
      const config = await ok('GET', api('/webapp-config'))
      assert.strictEqual(config.stowageState, 'available')
    })
  }

  await suite.test('cooking opens a pack, stores leftovers and deletes them once eaten', async (t) => {
    const ctx = await boot(t)
    const { ok, api, stock, fridge, errors } = ctx
    const { tomatoes, beans, onions, plan, dinner } = await pantry(ctx)
    const item = id => ok('GET', stock(`/items/${id}`))
    const transient = async () => (await ok('GET', stock('/items'))).filter(i => i.transient)

    // Chili yields 4: 600 g tomatoes, 400 g beans, 1 onion. Cook 4, eat 2.
    await ok('PUT', api(`/plans/${plan.id}/slots/0/${dinner}`), { recipeId: 'starter:chili', servings: 4, eaten: 2 })
    const cooked = await ok('POST', api(`/plans/${plan.id}/slots/0/${dinner}/cook`))
    assert.strictEqual(cooked.slot.state, 'cooked')
    assert.strictEqual((await item(tomatoes.id)).actual_quantity, 2)
    assert.strictEqual((await item(beans.id)).actual_quantity, 2)
    assert.strictEqual((await item(onions.id)).actual_quantity, 4)

    const made = (await transient()).sort((a, b) => a.name.localeCompare(b.name))
    assert.deepStrictEqual(made.map(i => [i.name, i.actual_quantity, i.location_id, i.expires_at]), [
      ['Chili (leftovers) 2027-06-01', 2, fridge.id, '2027-06-04'],
      ['Tomatoes 400 g (opened)', 1, fridge.id, '2027-06-04']
    ])

    await ok('PUT', api(`/plans/${plan.id}/slots/1/${dinner}`), {
      portionSource: { slotId: cooked.slot.id }, eaten: 2
    })
    await ok('POST', api(`/plans/${plan.id}/slots/1/${dinner}/cook`))
    assert.deepStrictEqual((await transient()).map(i => i.name), ['Tomatoes 400 g (opened)'])
    assert.deepStrictEqual((await ok('GET', api('/portions'))).portions, [])

    // Writes through the in-process API are logged under the caller name.
    const log = await ok('GET', stock(`/item-log?item_id=${made[0].id}`))
    assert.deepStrictEqual(log.map(e => [e.event, e.user_name]), [
      ['created', 'signalk-galley'],
      ['deleted', 'signalk-galley']
    ])
    assert.deepStrictEqual(errors, [])
  })

  await suite.test('stopping stowage-mgmt makes stock unavailable until it starts again', async (t) => {
    const ctx = await boot(t)
    const { stowage, request, ok, api } = ctx
    const { plan, dinner } = await pantry(ctx)
    await ok('PUT', api(`/plans/${plan.id}/slots/0/${dinner}`), { recipeId: 'starter:chili', servings: 4, eaten: 4 })

    stowage.stop()
    assert.strictEqual((await ok('GET', api('/webapp-config'))).stowageState, 'absent')
    const refused = await request('POST', api(`/plans/${plan.id}/slots/0/${dinner}/cook`))
    assert.strictEqual(refused.status, 503, refused.text)

    stowage.start({})
    const cooked = await ok('POST', api(`/plans/${plan.id}/slots/0/${dinner}/cook`))
    assert.strictEqual(cooked.slot.state, 'cooked')
  })
})
