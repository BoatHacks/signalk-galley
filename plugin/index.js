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

  // Diet tags and allergens that crew members and ingredients use.
  function valuesInUse () {
    return {
      dietTags: new Set(db.prepare('SELECT DISTINCT diet_tag AS v FROM crew_diet_tags').all().map(r => r.v)),
      allergens: new Set(db.prepare(
        'SELECT allergen AS v FROM crew_allergens UNION SELECT allergen FROM ingredient_allergens'
      ).all().map(r => r.v))
    }
  }

  plugin.start = function (options) {
    const dataDir = typeof app.getDataDirPath === 'function'
      ? app.getDataDirPath()
      : path.join(__dirname, '..', 'data-dir')
    db = openDb(dataDir)
    repos = createRepos(db)
    config = resolveConfig(options, valuesInUse())
    app.debug(`${PLUGIN_ID}: database ready in ${dataDir}`)
    const kept = config.restored.dietTags.concat(config.restored.allergens)
    const status = kept.length ? `Started; kept defaults still in use: ${kept.join(', ')}` : 'Started'
    if (typeof app.setPluginStatus === 'function') app.setPluginStatus(status)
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
