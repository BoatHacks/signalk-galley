// The only module that talks to signalk-stowage-mgmt (ARCHITECTURE.md 2.3).
// stowage-mgmt 1.4.3 publishes its in-process API with
// app.emitPropertyValue('signalk-stowage-mgmt.api.v1', api) and retracts it
// with null. Writes take a final { caller } argument.
const { StowageUnavailableError, StowageRequestError } = require('./errors')

const PROPERTY = 'signalk-stowage-mgmt.api.v1'
const CALLER = 'signalk-galley'

function majorOf (version) {
  const m = /^(\d+)\./.exec(String(version || ''))
  return m ? Number(m[1]) : null
}

function createStowageClient (app, opts) {
  const o = opts || {}
  let api = null
  let unsubscribe = null
  let state = 'absent' // absent | available | unsupported

  function setApi (value) {
    const before = state
    if (!value || typeof value !== 'object') {
      api = null
      state = 'absent'
    } else if (majorOf(value.version) !== 1) {
      api = null
      state = 'unsupported'
    } else {
      api = value
      state = 'available'
    }
    if (before !== state && o.onChange) o.onChange(state, value && value.version)
  }

  function start () {
    if (typeof app.onPropertyValues !== 'function') return
    // The callback gets the whole history, starting with undefined; the last
    // entry is the current value.
    unsubscribe = app.onPropertyValues(PROPERTY, history => {
      const last = Array.isArray(history) && history.length ? history[history.length - 1] : undefined
      setApi(last ? last.value : null)
    })
  }

  function stop () {
    if (typeof unsubscribe === 'function') unsubscribe()
    unsubscribe = null
    setApi(null)
  }

  function requireApi () {
    if (state === 'unsupported') throw new StowageUnavailableError('stowage-mgmt API version is not supported (need 1.x)')
    if (!api) throw new StowageUnavailableError()
    return api
  }

  async function call (fn) {
    const a = requireApi()
    try {
      return await fn(a)
    } catch (err) {
      if (err instanceof StowageUnavailableError) throw err
      throw new StowageRequestError((err && err.message) || 'stowage-mgmt request failed', err && err.statusCode)
    }
  }

  const caller = { caller: CALLER }

  const client = {
    start,
    stop,
    state: () => state,
    isAvailable: () => state === 'available',
    version: () => (api ? api.version : null),

    searchItems: (query) => call(a => a.searchItems(query || {})),
    getItem: (id) => call(a => a.getItem(id)),
    getItems: (ids) => call(a => a.getItems(ids)),
    createItem: (fields) => call(a => a.createItem(fields, caller)),
    setQuantity: (itemId, placementId, quantity, note) => call(a => a.setQuantity(itemId, placementId, quantity, note, caller)),
    setExpiry: (itemId, expiresAt) => call(a => a.setExpiry(itemId, expiresAt, caller)),
    moveItem: (itemId, locationId) => call(a => a.moveItem(itemId, locationId, caller)),
    deleteItem: (itemId) => call(a => a.deleteItem(itemId, caller)),
    listLocations: (query) => call(a => a.listLocations(query || {})),
    listSites: () => call(a => a.listSites()),

    async vesselSiteId () {
      const sites = await client.listSites()
      const v = sites.find(s => s.is_vessel === 1 || s.is_vessel === true)
      return v ? v.id : (sites[0] ? sites[0].id : null)
    },

    // Stock snapshot for the planner (ARCHITECTURE.md 2.4): quantity is the
    // item's quantity at siteId. Unknown ids are left out.
    async stockSnapshot (itemIds, siteId) {
      const ids = Array.from(new Set(itemIds))
      const items = ids.length ? await client.getItems(ids) : []
      return { items: toStockItems(items, siteId) }
    }
  }
  return client
}

function siteQuantity (item, siteId) {
  if (!siteId) return item.actual_quantity
  const entry = (item.site_quantities || []).find(q => q.site_id === siteId)
  return entry ? entry.quantity : 0
}

function toStockItems (items, siteId) {
  const out = {}
  for (const it of items) {
    out[it.id] = {
      id: it.id,
      name: it.name,
      quantity: siteQuantity(it, siteId),
      totalQuantity: it.actual_quantity,
      expiresAt: it.expires_at || null,
      unit: it.unit || null,
      transient: it.transient === 1 || it.transient === true,
      locationId: it.location_id || null,
      placements: (it.placements || []).map(p => ({ id: p.id, locationId: p.location_id, quantity: p.quantity }))
    }
  }
  return out
}

module.exports = { createStowageClient, toStockItems, siteQuantity, PROPERTY, CALLER }
