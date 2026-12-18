// Date helpers on ISO 8601 calendar dates (YYYY-MM-DD). All arithmetic runs in
// UTC so the server's own timezone never shifts a date.

const DAY_MS = 24 * 60 * 60 * 1000

// First ten characters of an ISO date or timestamp, or null.
function isoDate (value) {
  if (typeof value !== 'string' || value.length < 10) return null
  const d = value.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null
}

function toUtcMs (date) {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function addDays (date, n) {
  return new Date(toUtcMs(date) + n * DAY_MS).toISOString().slice(0, 10)
}

// Whole days from a to b (b - a).
function daysBetween (a, b) {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS)
}

// Ship's local date (SPEC 7.1). tzOffset is environment.time.timezoneOffset,
// a number in (-)hhmm form (e.g. -400, 130); without it the UTC date is used.
function shipDate (now, tzOffset) {
  const ms = now instanceof Date ? now.getTime() : Number(now)
  let offsetMinutes = 0
  if (typeof tzOffset === 'number' && Number.isFinite(tzOffset) && Math.abs(tzOffset) <= 1400) {
    const sign = tzOffset < 0 ? -1 : 1
    const abs = Math.abs(Math.trunc(tzOffset))
    offsetMinutes = sign * (Math.floor(abs / 100) * 60 + (abs % 100))
  }
  return new Date(ms + offsetMinutes * 60 * 1000).toISOString().slice(0, 10)
}

module.exports = { isoDate, addDays, daysBetween, shipDate }
