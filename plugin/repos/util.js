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

const { NotFoundError, ConflictError } = require('../errors')

module.exports = { newId, bool, numOrNull, strOrNull, NotFoundError, ConflictError }
