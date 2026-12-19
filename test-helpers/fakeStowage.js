// In-memory stand-in for signalk-stowage-mgmt 1.4.3's in-process API
// (plugin/api.js there), plus a PropertyValues stub for the fake app.

function createPropertyValues () {
  const history = new Map()
  const subs = new Map()
  function hist (name) {
    if (!history.has(name)) history.set(name, [undefined])
    return history.get(name)
  }
  return {
    emitPropertyValue (name, value) {
      hist(name).push({ timestamp: Date.now(), setter: 'test', name, value })
      for (const cb of subs.get(name) || []) cb(hist(name).slice())
    },
    onPropertyValues (name, cb) {
      if (!subs.has(name)) subs.set(name, new Set())
      subs.get(name).add(cb)
      cb(hist(name).slice())
      return () => subs.get(name).delete(cb)
    }
  }
}

function httpError (statusCode, message) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

// opts.failOn: (method, args, callIndex) => boolean, to inject failures.
function createFakeStowage (opts) {
  const o = opts || {}
  const sites = [{ id: 'site-boat', name: 'Boat', is_vessel: 1 }, { id: 'site-shed', name: 'Shed', is_vessel: 0 }]
  const locations = [
    { id: 'loc-locker', name: 'Locker', site_id: 'site-boat' },
    { id: 'loc-fridge', name: 'Fridge', site_id: 'site-boat' },
    { id: 'loc-freezer', name: 'Freezer', site_id: 'site-boat' },
    { id: 'loc-shed', name: 'Shed shelf', site_id: 'site-shed' }
  ]
  const items = new Map()
  const log = []
  let seq = 0
  let calls = 0

  function siteOfLocation (id) {
    const l = locations.find(x => x.id === id)
    return l ? l.site_id : 'site-boat'
  }

  function shape (it) {
    const placements = it.placements.map(p => ({ id: p.id, location_id: p.location_id, quantity: p.quantity }))
    const perSite = new Map()
    if (placements.length) {
      for (const p of placements) perSite.set(siteOfLocation(p.location_id), (perSite.get(siteOfLocation(p.location_id)) || 0) + p.quantity)
    } else {
      perSite.set(siteOfLocation(it.location_id), it.actual_quantity)
    }
    return Object.assign({}, it, {
      placements,
      site_quantities: Array.from(perSite, ([site_id, quantity]) => ({ site_id, quantity }))
    })
  }

  function find (id) {
    const it = items.get(id)
    if (!it) throw httpError(404, 'item not found')
    return it
  }

  function guard (method, args) {
    calls++
    if (o.failOn && o.failOn(method, args, calls)) throw httpError(500, `injected failure in ${method}`)
  }

  function callerOf (options) {
    if (!options || typeof options.caller !== 'string' || !options.caller.trim()) throw httpError(400, 'caller required')
    return options.caller
  }

  const api = {
    version: o.version || '1.0.0',
    searchItems (query) {
      const q = (query && query.q || '').toLowerCase()
      return Array.from(items.values()).filter(i => i.name.toLowerCase().includes(q)).map(shape)
    },
    getItem (id) {
      return shape(find(id))
    },
    getItems (ids) {
      return ids.filter(id => items.has(id)).map(id => shape(items.get(id)))
    },
    createItem (fields, options) {
      guard('createItem', [fields])
      const caller = callerOf(options)
      const id = 'item-' + (++seq)
      const it = {
        id,
        name: fields.name,
        actual_quantity: fields.actual_quantity === 0 ? 1 : (fields.actual_quantity == null ? 1 : fields.actual_quantity),
        target_quantity: fields.target_quantity == null ? null : fields.target_quantity,
        location_id: fields.location_id || null,
        expires_at: fields.expires_at || null,
        transient: fields.transient ? 1 : 0,
        placements: []
      }
      items.set(id, it)
      log.push({ event: 'created', itemId: id, caller, note: fields.note })
      return shape(it)
    },
    setQuantity (itemId, placementId, quantity, note, options) {
      guard('setQuantity', [itemId, placementId, quantity])
      const caller = callerOf(options)
      const it = find(itemId)
      if (!Number.isInteger(quantity) || quantity < 0) throw httpError(400, 'actual_quantity must be a non-negative integer')
      if (placementId == null) {
        if (it.placements.length) throw httpError(400, 'item is split')
        it.actual_quantity = quantity
      } else {
        const p = it.placements.find(x => x.id === placementId)
        if (!p) throw httpError(404, 'placement not found')
        p.quantity = quantity
        it.placements = it.placements.filter(x => x.quantity > 0)
        it.actual_quantity = it.placements.reduce((s, x) => s + x.quantity, 0)
        if (it.placements.length === 1) {
          it.location_id = it.placements[0].location_id
          it.placements = []
        }
      }
      log.push({ event: 'quantity', itemId, quantity, caller, note })
      return shape(it)
    },
    setExpiry (itemId, expiresAt, options) {
      callerOf(options)
      const it = find(itemId)
      it.expires_at = expiresAt || null
      return shape(it)
    },
    moveItem (itemId, locationId, options) {
      callerOf(options)
      const it = find(itemId)
      it.location_id = locationId || null
      return shape(it)
    },
    deleteItem (itemId, options) {
      guard('deleteItem', [itemId])
      const caller = callerOf(options)
      find(itemId)
      items.delete(itemId)
      log.push({ event: 'deleted', itemId, caller })
    },
    listLocations (query) {
      const site = query && query.site
      return locations.filter(l => !site || l.site_id === site).map(l => Object.assign({}, l))
    },
    listSites () {
      return sites.map(s => Object.assign({}, s))
    }
  }

  return {
    api,
    log,
    items,
    // Adds an item directly (test setup). placements: [{ location_id, quantity }]
    addItem (fields) {
      const id = fields.id || 'item-' + (++seq)
      const placements = (fields.placements || []).map((p, i) => ({ id: `${id}-p${i}`, location_id: p.location_id, quantity: p.quantity }))
      items.set(id, {
        id,
        name: fields.name || id,
        actual_quantity: placements.length ? placements.reduce((s, p) => s + p.quantity, 0) : (fields.quantity == null ? 1 : fields.quantity),
        target_quantity: null,
        location_id: fields.location_id || 'loc-locker',
        expires_at: fields.expires_at || null,
        unit: fields.unit || null,
        transient: fields.transient ? 1 : 0,
        placements
      })
      return id
    }
  }
}

module.exports = { createFakeStowage, createPropertyValues }
