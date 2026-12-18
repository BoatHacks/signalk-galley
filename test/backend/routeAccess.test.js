const test = require('node:test')
const assert = require('node:assert')
const { withRouteAccess, accessLevel } = require('../../plugin/routeAccess')

test('GET is readonly, every other method readwrite', () => {
  assert.strictEqual(accessLevel('get'), 'readonly')
  for (const m of ['post', 'put', 'patch', 'delete']) assert.strictEqual(accessLevel(m), 'readwrite')
})

test('servers without router.access() get plain registration', () => {
  const calls = []
  const router = { get: (p) => calls.push(['get', p]), use () {} }
  withRouteAccess(router).get('/api/x', () => {})
  assert.deepStrictEqual(calls, [['get', '/api/x']])
})
