const { randomUUID } = require('crypto')

function newId () {
  return randomUUID()
}

function bool (v) {
  return v ? 1 : 0
}

function numOrNull (v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function strOrNull (v) {
  return typeof v === 'string' && v !== '' ? v : null
}

class NotFoundError extends Error {}
class ConflictError extends Error {}

module.exports = { newId, bool, numOrNull, strOrNull, NotFoundError, ConflictError }
