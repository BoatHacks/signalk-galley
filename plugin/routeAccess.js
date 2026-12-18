// Access levels for the plugin's REST routes, after signalk-stowage-mgmt's
// plugin/routeAccess.js. signalk-server treats every route a plugin registers
// on its router as admin-only unless it is registered through
// router.access('readonly' | 'readwrite') (signalk-server 2.31.0 or later).
//
// GET routes are readonly, all other methods readwrite. No route is
// admin-only (ARCHITECTURE.md 2.1).
const METHODS = ['get', 'post', 'put', 'patch', 'delete']

function accessLevel (method) {
  return method.toUpperCase() === 'GET' ? 'readonly' : 'readwrite'
}

// Wraps the router passed to registerWithRouter so route modules can call
// router.get/post/... while each route is registered at its level. Servers
// without router.access() get the plain router, where every route is
// admin-only.
function withRouteAccess (router) {
  const hasAccess = typeof router.access === 'function'
  const wrapped = {
    use (...args) {
      router.use(...args)
      return wrapped
    }
  }
  for (const method of METHODS) {
    wrapped[method] = (path, ...handlers) => {
      if (hasAccess) {
        router.access(accessLevel(method))[method](path, ...handlers)
      } else {
        router[method](path, ...handlers)
      }
      return wrapped
    }
  }
  return wrapped
}

module.exports = { withRouteAccess, accessLevel }
