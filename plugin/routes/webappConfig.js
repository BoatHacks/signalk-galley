// GET /api/webapp-config (not /config, which signalk-server reserves for
// GET /plugins/<id>/config).
const { FOOD_CLASSES } = require('../constants')

module.exports = function registerWebappConfigRoutes (router, ctx) {
  router.get('/api/webapp-config', (req, res) => {
    const c = ctx.config()
    const s = ctx.stowage()
    res.json({
      stowageAvailable: Boolean(s && s.isAvailable()),
      stowageState: s ? s.state() : 'absent',
      shipDate: ctx.today(),
      categories: c.categories,
      globalExpiryWindowDays: c.globalExpiryWindowDays,
      dietTags: Object.keys(c.dietTags).map(name => ({ name, excludedClasses: c.dietTags[name] })),
      allergens: c.allergens,
      foodClasses: FOOD_CLASSES,
      defaultMeals: c.defaultMeals,
      portionShelfLife: c.portionShelfLife,
      defaultReheatMinutes: c.defaultReheatMinutes
    })
  })
}
