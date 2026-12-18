// Request body checks. Each throws ValidationError with a message naming the
// field.
const { ValidationError } = require('./errors')

function fail (msg) {
  throw new ValidationError(msg)
}

function isObject (v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function str (body, key, opts) {
  const o = opts || {}
  const v = body[key]
  if (v === undefined || v === null) {
    if (o.required) fail(`${key} is required`)
    return v
  }
  if (typeof v !== 'string') fail(`${key} must be a string`)
  if (o.required && !v.trim()) fail(`${key} must not be empty`)
  if (o.max && v.length > o.max) fail(`${key} is longer than ${o.max} characters`)
  if (o.oneOf && !o.oneOf.includes(v)) fail(`${key} must be one of ${o.oneOf.join(', ')}`)
  return v
}

function num (body, key, opts) {
  const o = opts || {}
  const v = body[key]
  if (v === undefined || v === null) {
    if (o.required) fail(`${key} is required`)
    return v
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${key} must be a number`)
  if (o.integer && !Number.isInteger(v)) fail(`${key} must be an integer`)
  if (o.min !== undefined && v < o.min) fail(`${key} must be at least ${o.min}`)
  if (o.positive && !(v > 0)) fail(`${key} must be greater than 0`)
  return v
}

function bool (body, key) {
  const v = body[key]
  if (v === undefined || v === null) return v
  if (typeof v !== 'boolean') fail(`${key} must be true or false`)
  return v
}

function strList (body, key, opts) {
  const o = opts || {}
  const v = body[key]
  if (v === undefined || v === null) return v
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) fail(`${key} must be a list of strings`)
  if (o.oneOf) {
    const bad = v.find(x => !o.oneOf.includes(x))
    if (bad !== undefined) fail(`${key}: unknown value ${bad}`)
  }
  return v
}

function isoDateStr (body, key, opts) {
  const v = str(body, key, opts)
  if (v !== undefined && v !== null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(`${key} must be a YYYY-MM-DD date`)
  return v
}

function intParam (value, name) {
  if (!/^-?\d+$/.test(String(value))) fail(`${name} must be an integer`)
  return Number(value)
}

module.exports = { fail, isObject, str, num, bool, strList, isoDateStr, intParam }
