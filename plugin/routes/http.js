const { HttpError } = require('../errors')

function sendError (res, status, message) {
  res.status(status).json({ error: message })
}

// Wraps a route handler: HttpError subclasses map to their status, SQLite
// foreign-key failures to 409, a stopped plugin to 503, anything else to 500.
function handle (fn, log) {
  return async (req, res) => {
    try {
      await fn(req, res)
    } catch (err) {
      if (err instanceof HttpError) return sendError(res, err.status, err.message)
      if (err && err.code === 'ERR_SQLITE_ERROR' && /FOREIGN KEY|UNIQUE|CHECK/.test(err.message)) {
        return sendError(res, 409, err.message)
      }
      if (err && err.code === 'GALLEY_NOT_READY') return sendError(res, 503, err.message)
      if (log) log(err)
      sendError(res, 500, (err && err.message) || 'internal error')
    }
  }
}

function notReady () {
  const err = new Error('signalk-galley is not running')
  err.code = 'GALLEY_NOT_READY'
  return err
}

module.exports = { sendError, handle, notReady }
