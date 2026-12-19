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
  if (res.status === 403 && method !== 'GET') canWrite.value = false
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
