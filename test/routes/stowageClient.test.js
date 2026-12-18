const test = require('node:test')
const assert = require('node:assert')
const { createStowageClient } = require('../../plugin/stowageClient')
const { createFakeStowage, createPropertyValues } = require('../../test-helpers/fakeStowage')
const { StowageUnavailableError, StowageRequestError } = require('../../plugin/errors')

function setup () {
  const pv = createPropertyValues()
  const changes = []
  const client = createStowageClient({ onPropertyValues: pv.onPropertyValues }, { onChange: s => changes.push(s) })
  return { pv, client, changes }
}

test('the API may arrive after start and be retracted with null', async () => {
  const { pv, client, changes } = setup()
  client.start()
  assert.strictEqual(client.isAvailable(), false)
  await assert.rejects(client.listSites(), StowageUnavailableError)
  const fake = createFakeStowage()
  pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', fake.api)
  assert.strictEqual(client.isAvailable(), true)
  assert.strictEqual(await client.vesselSiteId(), 'site-boat')
  pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', null)
  assert.strictEqual(client.isAvailable(), false)
  assert.deepStrictEqual(changes, ['available', 'absent'])
})

test('an API emitted before start is picked up from the history', () => {
  const { pv, client } = setup()
  pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', createFakeStowage().api)
  client.start()
  assert.strictEqual(client.isAvailable(), true)
})

test('a major version other than 1 is unavailable', async () => {
  const { pv, client } = setup()
  client.start()
  pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', createFakeStowage({ version: '2.0.0' }).api)
  assert.strictEqual(client.state(), 'unsupported')
  await assert.rejects(client.listSites(), /version is not supported/)
})

test('writes carry caller signalk-galley; thrown errors become StowageRequestError with the status', async () => {
  const { pv, client } = setup()
  const fake = createFakeStowage()
  client.start()
  pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', fake.api)
  const item = await client.createItem({ name: 'Rice', actual_quantity: 2 })
  await client.setQuantity(item.id, null, 1, 'note')
  assert.deepStrictEqual(fake.log.map(l => [l.event, l.caller]), [['created', 'signalk-galley'], ['quantity', 'signalk-galley']])
  await assert.rejects(client.getItem('nope'), err => err instanceof StowageRequestError && err.stowageStatus === 404)
})

test('stock snapshot uses the quantity at the requested site', async () => {
  const { pv, client } = setup()
  const fake = createFakeStowage()
  const id = fake.addItem({ name: 'Beans', placements: [{ location_id: 'loc-locker', quantity: 3 }, { location_id: 'loc-shed', quantity: 5 }] })
  client.start()
  pv.emitPropertyValue('signalk-stowage-mgmt.api.v1', fake.api)
  const boat = await client.stockSnapshot([id, 'unknown'], 'site-boat')
  const shed = await client.stockSnapshot([id], 'site-shed')
  assert.strictEqual(boat.items[id].quantity, 3)
  assert.strictEqual(shed.items[id].quantity, 5)
  assert.deepStrictEqual(Object.keys(boat.items), [id])
})
