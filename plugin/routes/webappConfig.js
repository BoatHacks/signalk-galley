// GET /api/webapp-config (not /config, which signalk-server reserves for
// GET /plugins/<id>/config).
module.exports = function registerWebappConfigRoutes (router, getConfig) {
  router.get('/api/webapp-config', (req, res) => {
    const c = getConfig()
    res.json({
      categories: c.categories,
      globalExpiryWindowDays: c.globalExpiryWindowDays,
      dietTags: Object.keys(c.dietTags).map(name => ({ name, excludedClasses: c.dietTags[name] })),
      allergens: c.allergens,
      defaultMeals: c.defaultMeals,
      portionShelfLife: c.portionShelfLife,
      defaultReheatMinutes: c.defaultReheatMinutes
    })
  })
}
