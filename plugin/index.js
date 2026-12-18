const path = require('path')
const { openDb } = require('./db')
const { createRepos } = require('./repos')
const { jsonBodyParser } = require('./jsonBody')
const { withRouteAccess } = require('./routeAccess')
const { schema, resolveConfig } = require('./config')
const registerWebappConfigRoutes = require('./routes/webappConfig')

const PLUGIN_ID = 'signalk-galley'

module.exports = function (app) {
  const plugin = {}
  plugin.id = PLUGIN_ID
  plugin.name = 'Galley'
  plugin.description = 'Recipe database and provisioning planner, with stock from signalk-stowage-mgmt.'
  plugin.schema = schema

  let db = null
  let repos = null
  let config = resolveConfig({})

  plugin.start = function (options) {
    config = resolveConfig(options)
    const dataDir = typeof app.getDataDirPath === 'function'
      ? app.getDataDirPath()
      : path.join(__dirname, '..', 'data-dir')
    db = openDb(dataDir)
    repos = createRepos(db)
    app.debug(`${PLUGIN_ID}: database ready in ${dataDir}`)
    if (typeof app.setPluginStatus === 'function') app.setPluginStatus('Started')
  }

  plugin.stop = function () {
    repos = null
    if (db) {
      db.close()
      db = null
    }
  }

  // The server mounts this router under /plugins/signalk-galley.
  plugin.registerWithRouter = function (serverRouter) {
    const router = withRouteAccess(serverRouter)
    router.use(jsonBodyParser({ limit: 5 * 1024 * 1024 }))
    registerWebappConfigRoutes(router, () => config)
  }

  return plugin
}
