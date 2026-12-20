// Ingredients, mappings, recipes and crew (SPEC 6.1).
const { handle } = require('./http')
const v = require('../validate')
const { NotFoundError, ConflictError, ValidationError, StowageRequestError } = require('../errors')
const { BASE_UNITS, STORAGE_CLASSES, FOOD_CLASSES } = require('../constants')
const { recipeDietConflicts } = require('../planner/conflicts')
const { recipeMakeable } = require('../planner/makeable')
const { applyItemUnits } = require('../planner/units')

const PROVENANCE = ['own', 'importedUrl', 'importedFile', 'starter']

function needsFridge (recipe, ingredients) {
  return recipe.lines.some(l => {
    const ing = ingredients.get(l.ingredientId)
    return ing && (ing.storageClass === 'chilled' || ing.storageClass === 'frozen')
  })
}

function ingredientMap (repos) {
  return new Map(repos.ingredients.list().map(i => [i.id, i]))
}

function withDerived (recipe, ingredients) {
  return Object.assign({}, recipe, { needsFridge: needsFridge(recipe, ingredients) })
}

function ingredientBody (body, config, creating) {
  if (!v.isObject(body)) v.fail('body must be an object')
  v.str(body, 'name', { required: creating, max: 200 })
  v.str(body, 'baseUnit', { required: creating, oneOf: BASE_UNITS })
  v.str(body, 'category', { oneOf: config.categories.map(c => c.name) })
  v.bool(body, 'untracked')
  v.str(body, 'storageClass', { oneOf: STORAGE_CLASSES })
  v.num(body, 'openedShelfLifeDays', { integer: true, min: 0 })
  v.str(body, 'openedStorageClass', { oneOf: STORAGE_CLASSES })
  v.num(body, 'pieceWeight', { min: 0 })
  v.strList(body, 'aliases')
  v.strList(body, 'allergens', { oneOf: config.allergens })
  v.strList(body, 'foodClasses', { oneOf: FOOD_CLASSES })
  basePrepBody(body.basePrep)
  const out = {}
  for (const k of ['name', 'baseUnit', 'category', 'untracked', 'storageClass', 'openedShelfLifeDays',
    'openedStorageClass', 'pieceWeight', 'aliases', 'allergens', 'foodClasses', 'basePrep']) {
    if (body[k] !== undefined) out[k] = body[k]
  }
  if (out.name) out.name = out.name.trim()
  return out
}

// SPEC 2.19: null clears the base prep steps.
function basePrepBody (bp) {
  if (bp === undefined || bp === null) return
  if (!v.isObject(bp)) v.fail('basePrep must be an object or null')
  v.str(bp, 'label', { required: true, max: 100 })
  v.num(bp, 'refAmount', { positive: true })
  v.num(bp, 'activeMinutes', { integer: true, min: 0 })
  v.num(bp, 'cookMinutes', { integer: true, min: 0 })
  v.num(bp, 'chilledShelfLifeDays', { integer: true, min: 0 })
  v.num(bp, 'frozenShelfLifeDays', { integer: true, min: 0 })
  if (bp.chilledShelfLifeDays == null && bp.frozenShelfLifeDays == null) {
    v.fail('basePrep needs a chilled or a frozen shelf life')
  }
}

function crewBody (body, config, repos, creating) {
  if (!v.isObject(body)) v.fail('body must be an object')
  v.str(body, 'name', { required: creating, max: 200 })
  v.strList(body, 'dietTags', { oneOf: Object.keys(config.dietTags) })
  v.strList(body, 'allergens', { oneOf: config.allergens })
  v.strList(body, 'dislikes')
  const unknown = (body.dislikes || []).find(id => !repos.ingredients.get(id))
  if (unknown !== undefined) v.fail(`dislikes: unknown ingredient ${unknown}`)
  const out = {}
  for (const k of ['name', 'dietTags', 'allergens', 'dislikes']) if (body[k] !== undefined) out[k] = body[k]
  if (out.name) out.name = out.name.trim()
  return out
}

function recipeBody (body, repos, creating) {
  if (!v.isObject(body)) v.fail('body must be an object')
  v.str(body, 'name', { required: creating, max: 300 })
  v.num(body, 'yield', { required: creating, positive: true })
  for (const k of ['prepMinutes', 'cookMinutes', 'reheatMinutes', 'chilledShelfLifeDays', 'frozenShelfLifeDays']) {
    v.num(body, k, { integer: true, min: 0 })
  }
  v.str(body, 'steps', { max: 100000 })
  v.bool(body, 'heavyWeather')
  v.bool(body, 'favourite')
  v.num(body, 'rating', { integer: true, min: 1 })
  if (body.rating !== undefined && body.rating !== null && body.rating > 5) v.fail('rating must be between 1 and 5')
  v.str(body, 'sourceUrl', { max: 2000 })
  v.strList(body, 'tags')
  v.strList(body, 'unresolvedLines')
  if (body.provenance !== undefined) {
    if (!v.isObject(body.provenance)) v.fail('provenance must be an object')
    v.str(body.provenance, 'source', { oneOf: PROVENANCE })
    v.str(body.provenance, 'license', { max: 500 })
    v.str(body.provenance, 'attribution', { max: 1000 })
    v.bool(body.provenance, 'aiGenerated')
  }
  if (body.lines !== undefined) {
    if (!Array.isArray(body.lines)) v.fail('lines must be a list')
    body.lines.forEach((l, i) => {
      if (!v.isObject(l)) v.fail(`lines[${i}] must be an object`)
      v.str(l, 'ingredientId', { required: true })
      const ing = repos.ingredients.get(l.ingredientId)
      if (!ing) v.fail(`lines[${i}]: unknown ingredient ${l.ingredientId}`)
      v.num(l, 'amount', { min: 0 })
      if (!ing.untracked && (l.amount === undefined || l.amount === null)) v.fail(`lines[${i}]: amount is required for ${ing.name}`)
      v.str(l, 'note', { max: 500 })
    })
  }
  const out = {}
  for (const k of ['name', 'yield', 'prepMinutes', 'cookMinutes', 'reheatMinutes', 'chilledShelfLifeDays',
    'frozenShelfLifeDays', 'steps', 'heavyWeather', 'favourite', 'rating', 'sourceUrl', 'tags', 'unresolvedLines', 'provenance']) {
    if (body[k] !== undefined) out[k] = body[k]
  }
  if (body.lines !== undefined) {
    out.lines = body.lines.map(l => ({ ingredientId: l.ingredientId, amount: l.amount == null ? null : l.amount, note: l.note || null }))
  }
  return out
}

module.exports = function registerCatalogRoutes (router, ctx) {
  const h = fn => handle(fn, ctx.log)

  // Ingredients
  router.get('/api/ingredients', h((req, res) => {
    res.json(ctx.repos().ingredients.list())
  }))

  router.post('/api/ingredients', h((req, res) => {
    const data = ingredientBody(req.body, ctx.config(), true)
    res.status(201).json(ctx.repos().ingredients.create(data))
  }))

  router.get('/api/ingredients/:id', h((req, res) => {
    const ing = ctx.repos().ingredients.get(req.params.id)
    if (!ing) throw new NotFoundError('ingredient not found')
    res.json(ing)
  }))

  router.put('/api/ingredients/:id', h((req, res) => {
    const data = ingredientBody(req.body, ctx.config(), false)
    const ing = ctx.repos().ingredients.update(req.params.id, data)
    if (!ing) throw new NotFoundError('ingredient not found')
    res.json(ing)
  }))

  router.delete('/api/ingredients/:id', h((req, res) => {
    const db = ctx.db()
    const id = req.params.id
    if (!ctx.repos().ingredients.get(id)) throw new NotFoundError('ingredient not found')
    const recipes = db.prepare(`SELECT DISTINCT r.name FROM recipe_lines l JOIN recipes r ON r.id = l.recipe_id
      WHERE l.ingredient_id = ? ORDER BY r.name`).all(id).map(r => r.name)
    if (recipes.length) throw new ConflictError(`ingredient is used by recipes: ${recipes.join(', ')}`)
    const mappings = db.prepare('SELECT COUNT(*) AS n FROM mappings WHERE ingredient_id = ?').get(id).n
    if (mappings) throw new ConflictError(`ingredient has ${mappings} mapping(s); delete them first`)
    const plans = db.prepare(`SELECT DISTINCT p.name FROM base_prep b JOIN plans p ON p.id = b.plan_id
      WHERE b.ingredient_id = ? ORDER BY p.name`).all(id).map(r => r.name)
    if (plans.length) throw new ConflictError(`ingredient has base prep sessions in plans: ${plans.join(', ')}`)
    ctx.repos().ingredients.remove(id)
    res.status(204).end()
  }))

  // Mappings
  async function checkItem (itemId) {
    const stowage = ctx.stowage()
    if (!stowage || !stowage.isAvailable()) return null
    try {
      return await stowage.getItem(itemId)
    } catch (err) {
      if (err instanceof StowageRequestError && err.stowageStatus === 404) throw new ValidationError('stowage-mgmt item not found')
      throw err
    }
  }

  function mappingBody (body, creating) {
    if (!v.isObject(body)) v.fail('body must be an object')
    v.str(body, 'itemId', { required: creating })
    v.num(body, 'packSize', { required: creating, positive: true })
    v.bool(body, 'preferred')
    v.bool(body, 'prepared')
    const out = {}
    for (const k of ['itemId', 'packSize', 'preferred', 'prepared']) if (body[k] !== undefined) out[k] = body[k]
    return out
  }

  // Only one preferred mapping per ingredient (SPEC 2.4 names "the mapping
  // marked preferred").
  function clearOtherPreferred (ingredientId, keepId) {
    ctx.db().prepare('UPDATE mappings SET preferred = 0 WHERE ingredient_id = ? AND id != ?').run(ingredientId, keepId)
  }

  router.get('/api/ingredients/:id/mappings', h((req, res) => {
    if (!ctx.repos().ingredients.get(req.params.id)) throw new NotFoundError('ingredient not found')
    res.json(ctx.repos().mappings.listForIngredient(req.params.id))
  }))

  router.post('/api/ingredients/:id/mappings', h(async (req, res) => {
    const repos = ctx.repos()
    if (!repos.ingredients.get(req.params.id)) throw new NotFoundError('ingredient not found')
    const data = mappingBody(req.body, true)
    if (repos.mappings.listForIngredient(req.params.id).some(x => x.itemId === data.itemId)) {
      throw new ConflictError('this stowage item is already mapped to the ingredient')
    }
    await checkItem(data.itemId)
    const m = repos.mappings.create(Object.assign({ ingredientId: req.params.id }, data))
    if (m.preferred) clearOtherPreferred(m.ingredientId, m.id)
    res.status(201).json(repos.mappings.get(m.id))
  }))

  router.put('/api/mappings/:id', h(async (req, res) => {
    const repos = ctx.repos()
    const current = repos.mappings.get(req.params.id)
    if (!current) throw new NotFoundError('mapping not found')
    const data = mappingBody(req.body, false)
    if (current.opened && (data.itemId || data.packSize)) {
      throw new ConflictError('opened-pack mappings are managed by signalk-galley')
    }
    if (data.itemId && data.itemId !== current.itemId) await checkItem(data.itemId)
    const m = repos.mappings.update(req.params.id, data)
    if (m.preferred) clearOtherPreferred(m.ingredientId, m.id)
    res.json(repos.mappings.get(m.id))
  }))

  router.delete('/api/mappings/:id', h((req, res) => {
    if (!ctx.repos().mappings.remove(req.params.id)) throw new NotFoundError('mapping not found')
    res.status(204).end()
  }))

  // Recipes
  router.get('/api/recipes', h(async (req, res) => {
    const repos = ctx.repos()
    const q = req.query || {}
    const ingredients = ingredientMap(repos)
    let list = repos.recipes.list({ q: q.q, tag: q.tag, heavyWeather: q.heavyWeather === 'true' })
      .map(r => withDerived(r, ingredients))
    if (q.noFridge === 'true') list = list.filter(r => !r.needsFridge)
    // makeable=true keeps recipes whose lines current stock at the vessel
    // site covers at the recipe's own yield (SPEC 2.22).
    if (q.makeable === 'true') {
      const s = ctx.stowage()
      if (!s || !s.isAvailable()) throw new ConflictError('makeable needs stowage-mgmt')
      const mappings = repos.mappings.list()
      const ingMap = Object.fromEntries(ingredients)
      const siteId = await s.vesselSiteId()
      const stock = await s.stockSnapshot(mappings.map(m => m.itemId), siteId)
      const withUnits = applyItemUnits(mappings, stock, ingMap)
      list = list.filter(r => recipeMakeable(r, ingMap, withUnits, stock))
    }
    // crew=id,id adds each recipe's allergen, diet and dislike conflicts for
    // those crew members; excludeConflicts=true drops recipes with an
    // allergen or diet conflict (a dislike alone keeps the recipe, as it
    // does not mark a plan slot either).
    if (q.crew !== undefined && q.crew !== '') {
      const crewIds = String(q.crew).split(',').map(x => x.trim()).filter(Boolean)
      const crew = {}
      for (const id of crewIds) {
        const c = repos.crew.get(id)
        if (!c) v.fail(`crew: unknown crew member ${id}`)
        crew[id] = c
      }
      const view = { crew, ingredients: Object.fromEntries(ingredients) }
      list = list.map(r => Object.assign(r, { conflicts: recipeDietConflicts(r, crewIds, view, ctx.config().dietTags) }))
      if (q.excludeConflicts === 'true') list = list.filter(r => !r.conflicts.some(c => c.kind !== 'dislike'))
    } else if (q.excludeConflicts === 'true') {
      v.fail('excludeConflicts needs crew')
    }
    res.json(list)
  }))

  router.post('/api/recipes', h((req, res) => {
    const repos = ctx.repos()
    const data = recipeBody(req.body, repos, true)
    res.status(201).json(withDerived(repos.recipes.create(data), ingredientMap(repos)))
  }))

  router.get('/api/recipes/:id', h((req, res) => {
    const repos = ctx.repos()
    const r = repos.recipes.get(req.params.id)
    if (!r) throw new NotFoundError('recipe not found')
    res.json(withDerived(r, ingredientMap(repos)))
  }))

  router.put('/api/recipes/:id', h((req, res) => {
    const repos = ctx.repos()
    const data = recipeBody(req.body, repos, false)
    const r = repos.recipes.update(req.params.id, data)
    if (!r) throw new NotFoundError('recipe not found')
    res.json(withDerived(r, ingredientMap(repos)))
  }))

  router.delete('/api/recipes/:id', h((req, res) => {
    const db = ctx.db()
    const id = req.params.id
    if (!ctx.repos().recipes.get(id)) throw new NotFoundError('recipe not found')
    const plans = db.prepare(`SELECT DISTINCT p.name FROM plans p WHERE p.id IN (
        SELECT plan_id FROM slots WHERE recipe_id = ? UNION SELECT plan_id FROM prep_sessions WHERE recipe_id = ?)
      ORDER BY p.name`).all(id, id).map(r => r.name)
    if (plans.length) throw new ConflictError(`recipe is used in plans: ${plans.join(', ')}`)
    ctx.repos().recipes.remove(id)
    res.status(204).end()
  }))

  // Crew
  router.get('/api/crew', h((req, res) => {
    res.json(ctx.repos().crew.list())
  }))

  router.post('/api/crew', h((req, res) => {
    res.status(201).json(ctx.repos().crew.create(crewBody(req.body, ctx.config(), ctx.repos(), true)))
  }))

  router.put('/api/crew/:id', h((req, res) => {
    const c = ctx.repos().crew.update(req.params.id, crewBody(req.body, ctx.config(), ctx.repos(), false))
    if (!c) throw new NotFoundError('crew member not found')
    res.json(c)
  }))

  router.delete('/api/crew/:id', h((req, res) => {
    const id = req.params.id
    if (!ctx.repos().crew.get(id)) throw new NotFoundError('crew member not found')
    const plans = ctx.db().prepare(`SELECT DISTINCT p.name FROM plan_day_crew c JOIN plans p ON p.id = c.plan_id
      WHERE c.crew_id = ? ORDER BY p.name`).all(id).map(r => r.name)
    if (plans.length) throw new ConflictError(`crew member is on board in plans: ${plans.join(', ')}`)
    ctx.repos().crew.remove(id)
    res.status(204).end()
  }))
}

module.exports.needsFridge = needsFridge
