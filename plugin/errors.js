// Error types mapped to HTTP status codes by plugin/routes/http.js.
class HttpError extends Error {
  constructor (status, message) {
    super(message)
    this.status = status
  }
}

class ValidationError extends HttpError {
  constructor (message) { super(400, message) }
}

class NotFoundError extends HttpError {
  constructor (message) { super(404, message) }
}

class ConflictError extends HttpError {
  constructor (message) { super(409, message) }
}

// stowage-mgmt is not installed, not started, or has an unsupported API
// version (ARCHITECTURE.md 2.3).
class StowageUnavailableError extends HttpError {
  constructor (message) { super(503, message || 'stowage-mgmt is not available') }
}

// A call into stowage-mgmt's API threw; message is stowage-mgmt's.
class StowageRequestError extends HttpError {
  constructor (message, statusCode) {
    super(502, message)
    this.stowageStatus = statusCode || null
  }
}

module.exports = {
  HttpError,
  ValidationError,
  NotFoundError,
  ConflictError,
  StowageUnavailableError,
  StowageRequestError
}
