// Helpers shared by the importers.

// ISO 8601 duration (PT1H30M, P0DT45M) to whole minutes, or null.
function isoMinutes (value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value)
  if (typeof value !== 'string') return null
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(value.trim())
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return null
  const total = Number(m[1] || 0) * 1440 + Number(m[2] || 0) * 60 + Number(m[3] || 0) + Number(m[4] || 0) / 60
  return Math.round(total)
}

// "4 servings", 4, ["4", "4 servings"] -> 4; null if no positive number.
function parseYield (value) {
  const list = Array.isArray(value) ? value : [value]
  for (const v of list) {
    if (typeof v === 'number' && v > 0) return v
    if (typeof v === 'string') {
      const m = /(\d+(?:[.,]\d+)?)/.exec(v)
      if (m) {
        const n = Number(m[1].replace(',', '.'))
        if (n > 0) return n
      }
    }
  }
  return null
}

function text (v) {
  if (v === null || v === undefined) return ''
  return String(v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').trim()
}

function uniqueStrings (list) {
  const out = []
  for (const s of list) {
    const t = text(s)
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

// Throws if a parsed JSON value nests deeper than maxDepth (ARCHITECTURE.md 6).
function checkDepth (value, maxDepth) {
  const stack = [[value, 0]]
  while (stack.length) {
    const [v, d] = stack.pop()
    if (d > maxDepth) throw new Error(`JSON nests deeper than ${maxDepth} levels`)
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) stack.push([v[k], d + 1])
    }
  }
}

module.exports = { isoMinutes, parseYield, text, uniqueStrings, checkDepth }
