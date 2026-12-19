const path = require('path')
const { openDb } = require('./db')
const { createRepos } = require('./repos')
const { jsonBodyParser } = require('./jsonBody')
const { withRouteAccess } = require('./routeAccess')
const { schema, resolveConfig } = require('./config')
const { seedBundledData } = require('./seed')
const { createStowageClient } = require('./stowageClient')
const { createCookExecutor } = require('./cook')
const { shipDate } = require('./planner/dates')
const { notReady } = require('./routes/http')
const registerWebappConfigRoutes = require('./routes/webappConfig')
const registerCatalogRoutes = require('./routes/catalog')
const registerImportExportRoutes = require('./routes/importExport')
const registerPlanRoutes = require('./routes/plans')

const PLUGIN_ID = 'signalk-galley'

module.exports = function (app, opts) {
  const o = opts || {}
  const plugin = {}
  plugin.id = PLUGIN_ID
  plugin.name = 'Galley'
  plugin.description = 'Recipe database and provisioning planner, with stock from signalk-stowage-mgmt.'
  plugin.schema = schema

  let db = null
  let repos = null
  let config = resolveConfig({})
  let restoredNote = ''
  const stowage = createStowageClient(app, { onChange: updateStatus })
  const cook = createCookExecutor({
    db: () => requireDb(),
    repos: () => requireRepos(),
    config: () => config,
    stowage: () => stowage,
    today
  })

  function requireDb () {
    if (!db) throw notReady()
    return db
  }

  function requireRepos () {
    if (!repos) throw notReady()
    return repos
  }

  // environment.time.timezoneOffset, (-)hhmm, or undefined.
  function tzOffset () {
    if (typeof app.getSelfPath !== 'function') return undefined
    const v = app.getSelfPath('environment.time.timezoneOffset')
    if (v && typeof v === 'object') return v.value
    return v
  }

  function today () {
    return shipDate(o.now ? o.now() : new Date(), tzOffset())
  }

  function updateStatus () {
    if (!db || typeof app.setPluginStatus !== 'function') return
    const state = stowage.state()
    const stock = state === 'available'
      ? `stowage-mgmt API ${stowage.version()}`
      : state === 'unsupported' ? 'stowage-mgmt API version not supported' : 'stowage-mgmt not available, stock unknown'
    app.setPluginStatus(`Started; ${stock}${restoredNote}`)
  }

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
    const seeded = seedBundledData(db, o.seedData)
    config = resolveConfig(options, valuesInUse())
    const kept = config.restored.dietTags.concat(config.restored.allergens)
    restoredNote = kept.length ? `; kept defaults still in use: ${kept.join(', ')}` : ''
    app.debug(`${PLUGIN_ID}: database ready in ${dataDir}; seeded ${seeded.ingredients} ingredients, ${seeded.recipes} recipes`)
    stowage.start()
    updateStatus()
  }

  plugin.stop = function () {
    stowage.stop()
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
    const ctx = {
      db: requireDb,
      repos: requireRepos,
      config: () => config,
      stowage: () => stowage,
      cook: () => cook,
      today,
      log: err => app.error(err)
    }
    registerWebappConfigRoutes(router, ctx)
    registerCatalogRoutes(router, ctx)
    registerImportExportRoutes(router, ctx, { fetch: o.fetch })
    registerPlanRoutes(router, ctx)
  }

  plugin.getOpenApi = function () {
    return require('../openApi.json')
  }

  return plugin
}
