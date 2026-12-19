// environment.mode and environment.time.timezoneOffset, polled every 30 s,
// and the per-browser appearance setting (ARCHITECTURE.md 2.8).
import { signal, effect } from './lib.js'
import { tzOffsetMinutes } from './helpers.js'

const SELF = '/signalk/v1/api/vessels/self/'
const APPEARANCE_KEY = 'signalk-galley-appearance'

export const mode = signal('day')
export const tzOffset = signal(null)
export const appearance = signal(readAppearance())

function readAppearance () {
  try {
    return window.localStorage.getItem(APPEARANCE_KEY) === 'light' ? 'light' : 'console'
  } catch (err) {
    return 'console'
  }
}

export function setAppearance (value) {
  appearance.value = value === 'light' ? 'light' : 'console'
  try { window.localStorage.setItem(APPEARANCE_KEY, appearance.value) } catch (err) {}
}

async function readValue (path) {
  try {
    const res = await fetch(SELF + path, { credentials: 'same-origin' })
    if (!res.ok) return undefined
    const data = await res.json()
    return data && typeof data === 'object' && 'value' in data ? data.value : data
  } catch (err) {
    return undefined
  }
}

async function poll () {
  if (document.hidden) return
  const m = await readValue('environment/mode')
  mode.value = m === 'night' ? 'night' : 'day'
  tzOffset.value = tzOffsetMinutes(await readValue('environment/time/timezoneOffset'))
}

export function startMode () {
  const params = new URLSearchParams(window.location.search)
  if (params.get('mode') === 'night') mode.value = 'night'
  effect(() => {
    const root = document.documentElement
    root.setAttribute('data-mode', mode.value)
    if (appearance.value === 'light') root.setAttribute('data-theme', 'light')
    else root.removeAttribute('data-theme')
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg-base').trim() || '#080a0c')
  })
  if (params.get('mode')) return
  poll()
  setInterval(poll, 30000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })
}
