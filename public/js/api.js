// REST client for /plugins/signalk-galley/api. Errors are flat { error }.
import { signal } from './lib.js'

export const BASE = '/plugins/signalk-galley/api'
// Set after the first 403 on a write; write controls hide for the session.
export const canWrite = signal(true)

export class ApiError extends Error {
  constructor (status, message) {
    super(message)
    this.status = status
  }
}

async function request (method, path, body, opts) {
  const init = { method, credentials: 'same-origin', headers: {} }
  if (body !== undefined) {
    if (opts && opts.raw) {
      init.body = body
      init.headers['content-type'] = 'application/octet-stream'
    } else {
      init.body = JSON.stringify(body)
      init.headers['content-type'] = 'application/json'
    }
  }
  const res = await fetch((opts && opts.absolute ? '' : BASE) + path, init)
  // A 403 from another plugin's route says nothing about galley access.
  if (res.status === 403 && method !== 'GET' && !(opts && opts.absolute)) canWrite.value = false
  if (res.status === 204) return null
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch (err) { data = null }
  if (!res.ok) {
    throw new ApiError(res.status, (data && data.error) || ('HTTP ' + res.status))
  }
  return data
}

export const api = {
  get: (p, opts) => request('GET', p, undefined, opts),
  post: (p, body, opts) => request('POST', p, body === undefined ? {} : body, opts),
  put: (p, body) => request('PUT', p, body),
  del: p => request('DELETE', p)
}

export function enc (s) { return encodeURIComponent(s) }

// Item search in stowage-mgmt's own REST API, for the mapping item picker.
// The browser calls it directly; galley has no proxy route for it.
export function searchStowageItems (q) {
  return api.get('/plugins/signalk-stowage-mgmt/items?q=' + enc(q), { absolute: true })
}

// Shopping list export to signalk-checklist: galley renders the list
// document, the browser posts it to signalk-checklist's own import route with
// the user's session, so galley needs no token for checklist. Each export
// creates a new list; checklist adds -2, -3 to the id on a name clash.
export async function exportShoppingListToChecklist (planId) {
  const doc = await api.get('/plans/' + enc(planId) + '/shopping-list.checklist.json')
  try {
    return await api.post('/plugins/signalk-checklist/lists/import', doc, { absolute: true })
  } catch (err) {
    if (err.status === 404) throw new ApiError(404, 'signalk-checklist is not installed or not running')
    if (err.status === 401 || err.status === 403) throw new ApiError(err.status, 'No write access to signalk-checklist')
    throw err
  }
}
