// Pure helpers for the webapp, unit-tested in test/frontend/. ES2017 only
// (Chromium 69, ARCHITECTURE.md 2.8).

// environment.time.timezoneOffset is (-)hhmm encoded: 200 is +2 h, -930 is
// -9 h 30. Returns minutes, or null when absent or not a number.
export function tzOffsetMinutes (value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!isFinite(n)) return null
  const abs = Math.abs(Math.trunc(n))
  const minutes = Math.floor(abs / 100) * 60 + abs % 100
  return n < 0 ? -minutes : minutes
}

function pad (n) { return n < 10 ? '0' + n : String(n) }

// Ship local date and time for an epoch in ms. Without an offset: UTC, and
// the time carries a trailing Z. The browser's timezone is never used.
export function shipTime (nowMs, offsetMinutes) {
  const known = typeof offsetMinutes === 'number'
  const d = new Date(nowMs + (known ? offsetMinutes : 0) * 60000)
  return {
    date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
    time: pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + (known ? '' : 'Z')
  }
}

export function addDays (isoDate, n) {
  const p = isoDate.split('-').map(Number)
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n))
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
}

export function daysBetween (fromIso, toIso) {
  const a = fromIso.split('-').map(Number)
  const b = toIso.split('-').map(Number)
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000)
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export function weekday (isoDate) {
  const p = isoDate.split('-').map(Number)
  return WEEKDAYS[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()]
}

// About three significant figures, no grouping, no trailing zeros.
export function sig3 (n) {
  if (n === 0) return '0'
  const abs = Math.abs(n)
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3
  let s = n.toFixed(digits)
  if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '')
  return s === '-0' ? '0' : s
}

// Amounts are stored in g, ml or pc. 1200 g -> 1.2 kg, 2500 ml -> 2.5 l.
// No value -> '-', never 0.
export function formatAmount (value, unit) {
  if (value === null || value === undefined || !isFinite(value)) return '-'
  if (unit === 'g' && Math.abs(value) >= 1000) return sig3(value / 1000) + ' kg'
  if (unit === 'ml' && Math.abs(value) >= 1000) return sig3(value / 1000) + ' l'
  return sig3(value) + (unit ? ' ' + unit : '')
}

// SPEC 2.21: base units in one stowage item unit when stowage-mgmt counts the
// item in g, kg, ml or l and that matches the ingredient's base unit, else
// null. Same table as plugin/planner/units.js.
const ITEM_UNITS = {
  g: ['g', 1], gr: ['g', 1], gram: ['g', 1], grams: ['g', 1], gramm: ['g', 1], kg: ['g', 1000], kilo: ['g', 1000],
  ml: ['ml', 1], cl: ['ml', 10], dl: ['ml', 100], l: ['ml', 1000], ltr: ['ml', 1000], liter: ['ml', 1000], litre: ['ml', 1000]
}
export function itemUnitFactor (itemUnit, baseUnit) {
  const e = ITEM_UNITS[String(itemUnit || '').trim().toLowerCase().replace(/\.$/, '')]
  return e && e[0] === baseUnit ? e[1] : null
}

// Decimal text field: accepts a comma as the decimal mark. '' -> null,
// anything else that is not a number -> NaN.
export function parseDecimal (text) {
  const s = String(text === undefined || text === null ? '' : text).trim().replace(',', '.')
  if (s === '') return null
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return NaN
  return Number(s)
}

export function parseInteger (text) {
  const s = String(text === undefined || text === null ? '' : text).trim()
  if (s === '') return null
  return /^\d+$/.test(s) ? Number(s) : NaN
}

// '#/recipes/abc?q=chili' -> { path: ['recipes', 'abc'], query: { q: 'chili' } }
export function parseHash (hash) {
  const raw = String(hash || '').replace(/^#\/?/, '')
  const qi = raw.indexOf('?')
  const pathPart = qi >= 0 ? raw.slice(0, qi) : raw
  const queryPart = qi >= 0 ? raw.slice(qi + 1) : ''
  const path = pathPart.split('/').filter(Boolean).map(decodeURIComponent)
  const query = {}
  queryPart.split('&').filter(Boolean).forEach(pair => {
    const i = pair.indexOf('=')
    const k = decodeURIComponent(i >= 0 ? pair.slice(0, i) : pair)
    query[k] = i >= 0 ? decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' ')) : ''
  })
  return { path, query }
}

export function buildHash (path, query) {
  const p = '#/' + path.map(encodeURIComponent).join('/')
  const q = Object.keys(query || {})
    .filter(k => query[k] !== undefined && query[k] !== null && query[k] !== '')
    .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(query[k]))
  return q.length ? p + '?' + q.join('&') : p
}

// "updated Ns ago" text.
export function ageText (ms) {
  if (ms === null || ms === undefined || ms < 0) return '-'
  const s = Math.floor(ms / 1000)
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm'
  return Math.floor(s / 3600) + 'h'
}

// Theme class for a requirements line: green when fully covered, orange on a
// shortfall, grey when stock is unknown or the ingredient is untracked.
// State of a requirements row: theme class, icon and label. Enough is teal,
// not green, and each state has its own icon shape, so the states stay apart
// with red/green colour vision deficiency and in black-and-white print.
const REQUIREMENT_STATES = {
  enough: { theme: 'teal', icon: 'bi-check-square-fill', label: 'enough on hand' },
  short: { theme: 'orange', icon: 'bi-exclamation-triangle-fill', label: 'short' },
  unknown: { theme: 'offline', icon: 'bi-question-square', label: 'stock unknown' }
}

export function requirementState (line, stockKnown) {
  if (!stockKnown || line.untracked || line.required === null || line.required === undefined) return REQUIREMENT_STATES.unknown
  return line.shortfall > 0 ? REQUIREMENT_STATES.short : REQUIREMENT_STATES.enough
}

// Theme class for a plan slot. 'cooking' is a cook that failed part-way and
// waits for a retry (ARCHITECTURE.md 2.5).
export function slotTheme (slot, warnings) {
  if (!slot || slot.state === 'empty') return 'offline'
  if (slot.state === 'cooking') return 'red'
  if (slot.state === 'skipped') return 'offline'
  if (warnings && warnings.some(w => w.kind !== 'dislike')) return 'orange'
  if (slot.state === 'cooked') return 'green'
  return 'teal'
}

// Shopping list lines grouped by category, in the configured category order;
// unknown categories go last in name order.
export function groupByCategory (lines, categoryOrder) {
  const order = (categoryOrder || []).slice()
  const groups = {}
  lines.forEach(l => {
    const c = l.category || 'other'
    if (!groups[c]) groups[c] = []
    groups[c].push(l)
  })
  const extra = Object.keys(groups).filter(c => order.indexOf(c) < 0).sort()
  return order.concat(extra).filter(c => groups[c]).map(c => ({ category: c, lines: groups[c] }))
}

// Human text for a plan warning (conflicts from GET /plans/:id).
export function warningText (w, names) {
  const crew = (names.crew && names.crew[w.crewId]) || 'crew member'
  const ing = (names.ingredients && names.ingredients[w.ingredientId]) || w.ingredientId
  switch (w.kind) {
    case 'allergen': return crew + ': ' + ing + ' contains ' + w.allergen
    case 'dislike': return crew + ' does not like ' + ing
    case 'diet': return crew + ' (' + w.dietTag + '): ' + ing + ' is ' + w.foodClass
    case 'portion-missing': return 'portion item is no longer in stock'
    case 'item-missing': return (w.itemName || w.itemId) + ' is no longer in stowage-mgmt'
    case 'portion-expired': return 'portion expires ' + w.expiresAt + ', before this meal'
    case 'source-missing': return 'portion source was removed'
    case 'source-skipped': return 'portion source was skipped'
    case 'source-window': return 'portion source keeps only until day ' + (w.lastDay + 1)
    case 'source-over-allocated': return 'source makes ' + w.produced + ' servings, ' + w.allocated + ' planned'
    case 'base-prep-window': return 'prepared ' + ing + ' keeps from day ' + (w.prepDay + 1) + ' until day ' + (w.lastDay + 1)
    case 'base-prep-stock': return 'base prep counts on ' + formatAmount(w.claimed, '') + ' prepared ' + ing + ' in stock, ' + formatAmount(w.onHand, '') + ' on board'
    case 'base-prep-short': return 'base prep of ' + ing + ' makes ' + formatAmount(w.amount, '') + ', served meals need ' + formatAmount(w.needed, '')
    default: return w.kind
  }
}

// Recipe search: case-insensitive substring of the recipe name, a tag, an
// ingredient name or alias, or an unresolved line.
export function recipeMatches (recipe, q, ingredientsById) {
  const needle = String(q || '').trim().toLowerCase()
  if (!needle) return true
  const has = s => String(s || '').toLowerCase().indexOf(needle) >= 0
  return has(recipe.name) ||
    (recipe.tags || []).some(has) ||
    (recipe.lines || []).some(l => { const i = ingredientsById[l.ingredientId]; return Boolean(i) && (has(i.name) || (i.aliases || []).some(has)) }) ||
    (recipe.unresolvedLines || []).some(has)
}

export function byName (a, b) {
  const x = String(a.name || '').toLowerCase()
  const y = String(b.name || '').toLowerCase()
  return x < y ? -1 : x > y ? 1 : 0
}

// Recipe steps are plain text, one step per line. A leading "1.", "1)" or
// "-" is dropped because the step view numbers them itself.
export function splitSteps (text) {
  return String(text || '').split(/\r?\n/)
    .map(l => l.trim().replace(/^(?:\d+\s*[.)]|[-*])\s+/, ''))
    .filter(Boolean)
}

// Recipe lines whose ingredient a step mentions: by name, alias, or the last
// word of the name ("chopped tomatoes" is found by "tomatoes"), with a
// trailing plural s or es tolerated.
export function stepLines (stepText, lines, ingredientsById) {
  const text = ' ' + String(stepText || '').toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ') + ' '
  const stem = w => w.replace(/(?:es|s)$/, '')
  const found = term => {
    const t = term.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ').trim()
    if (t.length < 3) return false
    const words = t.split(' ')
    words[words.length - 1] = stem(words[words.length - 1])
    return text.indexOf(' ' + words.join(' ')) >= 0 && new RegExp(' ' + words.join(' ') + '(?:es|s)? ').test(text)
  }
  return (lines || []).filter(l => {
    const i = ingredientsById[l.ingredientId]
    if (!i) return false
    const names = [i.name].concat(i.aliases || [])
    const parts = i.name.trim().split(/\s+/)
    if (parts.length > 1) names.push(parts[parts.length - 1])
    return names.some(found)
  })
}
