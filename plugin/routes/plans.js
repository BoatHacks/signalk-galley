// Plans, slots, prep sessions, planner views and cooking (SPEC 3, 6.1).
const { handle } = require('./http')
const v = require('../validate')
const { HttpError, NotFoundError, ConflictError } = require('../errors')
const { runInTransaction } = require('../tx')
const { loadPlanSnapshot } = require('../repos')
const { PORTION_STORAGE } = require('../constants')
const planner = require('../planner')
const { applyItemUnits } = require('../planner/units')

const STATES = ['draft', 'active', 'archived']
const TRANSITIONS = { draft: ['active'], active: ['archived'], archived: [] }

// Item ids whose stock a plan view needs: every mapped item, every portion
// item and every item of an item slot.
function stockItemIds (snapshot) {
  const slotItems = []
  for (const s of snapshot.slots) for (const it of s.items || []) slotItems.push(it.itemId)
  return snapshot.mappings.map(m => m.itemId).concat((snapshot.portions || []).map(p => p.itemId), slotItems)
}

module.exports = function registerPlanRoutes (router, ctx) {
  const h = fn => handle(fn, ctx.log)

  function snapshotOr404 (id) {
    const s = loadPlanSnapshot(ctx.repos(), id)
    if (!s) throw new NotFoundError('plan not found')
    return s
  }

  // null when stowage-mgmt is not available (SPEC 5). Also replaces the
  // snapshot's mappings with ones whose pack size follows the item's unit
  // (SPEC 2.21).
  async function stockFor (snapshot) {
    const s = ctx.stowage()
    if (!s || !s.isAvailable()) return null
    const siteId = snapshot.plan.siteId || await s.vesselSiteId()
    const stock = await s.stockSnapshot(stockItemIds(snapshot), siteId)
    snapshot.mappings = applyItemUnits(snapshot.mappings, stock, snapshot.ingredients)
    return stock
  }

  function planBody (body, creating) {
    if (!v.isObject(body)) v.fail('body must be an object')
    v.str(body, 'name', { required: creating, max: 200 })
    v.isoDateStr(body, 'startDate', { required: creating })
    v.num(body, 'days', { required: creating, integer: true, min: 1 })
    if (body.days > 366) v.fail('days must be at most 366')
    v.str(body, 'siteId')
    v.str(body, 'state', { oneOf: STATES })
    v.strList(body, 'crew')
    if (body.meals !== undefined) {
      if (!Array.isArray(body.meals) || !body.meals.length) v.fail('meals must be a non-empty list')
      body.meals.forEach((m, i) => {
        if (!v.isObject(m)) v.fail(`meals[${i}] must be an object`)
        v.str(m, 'name', { required: true, max: 100 })
        v.str(m, 'time', { max: 5 })
        if (m.time && !/^\d{2}:\d{2}$/.test(m.time)) v.fail(`meals[${i}].time must be HH:MM`)
        v.str(m, 'id')
      })
    }
    if (body.dayInfo !== undefined) {
      if (!v.isObject(body.dayInfo)) v.fail('dayInfo must be an object keyed by day')
      for (const [day, info] of Object.entries(body.dayInfo)) {
        v.intParam(day, 'dayInfo day')
        if (!v.isObject(info)) v.fail(`dayInfo.${day} must be an object`)
        if (info.through !== undefined && (!Number.isInteger(info.through) || info.through < Number(day))) {
          v.fail(`dayInfo.${day}.through must be an integer day at or after ${day}`)
        }
        v.strList(info, 'crew')
        v.bool(info, 'passage')
      }
    }
    const crewIds = new Set(ctx.repos().crew.list().map(c => c.id))
    const unknown = (body.crew || []).concat(...Object.values(body.dayInfo || {}).map(i => i.crew || []))
      .find(id => !crewIds.has(id))
    if (unknown) v.fail(`unknown crew member ${unknown}`)
    return body
  }

  function planView (snapshot, stock) {
    return {
      plan: snapshot.plan,
      slots: snapshot.slots,
      prep: snapshot.prep,
      basePrep: snapshot.basePrep,
      conflicts: planner.findConflicts(snapshot, ctx.config(), stock),
      stockKnown: Boolean(stock)
    }
  }

  router.get('/api/plans', h((req, res) => {
    res.json(ctx.repos().plans.list())
  }))

  router.post('/api/plans', h(async (req, res) => {
    const body = planBody(req.body, true)
    const repos = ctx.repos()
    if (body.state === 'archived') v.fail('a plan starts as draft or active')
    let siteId = body.siteId || null
    const s = ctx.stowage()
    if (!siteId && s && s.isAvailable()) siteId = await s.vesselSiteId()
    const plan = repos.plans.create({
      name: body.name.trim(),
      startDate: body.startDate,
      days: body.days,
      state: body.state || 'draft',
      siteId,
      meals: body.meals || ctx.config().defaultMeals,
      crew: body.crew || repos.crew.list().map(c => c.id)
    })
    res.status(201).json(plan)
  }))

  router.get('/api/plans/:id', h(async (req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    const stock = await stockFor(snapshot).catch(() => null)
    res.json(planView(snapshot, stock))
  }))

  router.put('/api/plans/:id', h((req, res) => {
    const repos = ctx.repos()
    const current = repos.plans.get(req.params.id)
    if (!current) throw new NotFoundError('plan not found')
    const body = planBody(req.body, false)
    if (body.state && body.state !== current.state && !TRANSITIONS[current.state].includes(body.state)) {
      throw new ConflictError(`a ${current.state} plan cannot become ${body.state}`)
    }
    if (body.state === 'active' && current.state !== 'active') {
      const active = repos.plans.getActive()
      if (active) throw new ConflictError(`plan "${active.name}" is active; archive it first`)
    }
    const data = {}
    for (const k of ['name', 'startDate', 'days', 'siteId', 'state', 'meals', 'crew']) {
      if (body[k] !== undefined) data[k] = body[k]
    }
    if (data.meals) {
      const known = new Set(current.meals.map(m => m.id))
      const bad = data.meals.find(m => m.id && !known.has(m.id))
      if (bad) v.fail(`unknown meal id ${bad.id}`)
    }
    // SPEC 3.1: shortening the plan or removing meals deletes their slots
    // (plans repo); slots that ate from a deleted slot become empty.
    let plan = repos.plans.update(current.id, data)
    emptyOrphanedPortionSlots(plan.id)
    for (const [day, info] of Object.entries(body.dayInfo || {})) {
      const d = Number(day)
      if (d < 0 || d >= plan.days) v.fail(`dayInfo day ${d} is outside the plan`)
      // through: the same crew and passage values also go to the days after d, up to and including through
      const last = Math.min(info.through === undefined ? d : info.through, plan.days - 1)
      for (let t = d; t <= last; t++) repos.plans.setDay(plan.id, t, info)
    }
    plan = repos.plans.get(plan.id)
    res.json(plan)
  }))

  router.delete('/api/plans/:id', h((req, res) => {
    if (!ctx.repos().plans.remove(req.params.id)) throw new NotFoundError('plan not found')
    res.status(204).end()
  }))

  // SPEC 3.5: copies a plan into a new draft. include picks meals, prep, crew.
  const REPEAT_PARTS = ['meals', 'prep', 'crew']

  router.post('/api/plans/:id/repeat', h((req, res) => {
    const repos = ctx.repos()
    const snapshot = snapshotOr404(req.params.id)
    const body = req.body
    if (!v.isObject(body)) v.fail('body must be an object')
    v.str(body, 'name', { required: true, max: 200 })
    if (!body.name.trim()) v.fail('name is required')
    v.isoDateStr(body, 'startDate', { required: true })
    v.strList(body, 'include')
    v.strList(body, 'crew')
    const include = new Set(body.include || REPEAT_PARTS)
    const badPart = [...include].find(x => !REPEAT_PARTS.includes(x))
    if (badPart) v.fail(`include may hold meals, prep and crew, not ${badPart}`)
    const allCrew = repos.crew.list().map(c => c.id)
    const unknown = (body.crew || []).find(id => !allCrew.includes(id))
    if (unknown) v.fail(`unknown crew member ${unknown}`)

    const src = snapshot.plan
    const dayInfo = {}
    for (const [day, info] of Object.entries(src.dayInfo)) {
      dayInfo[day] = include.has('crew') ? { passage: info.passage, crew: info.crew } : { passage: info.passage }
    }
    const plan = runInTransaction(ctx.db(), () => {
      const created = repos.plans.create({
        name: body.name.trim(),
        startDate: body.startDate,
        days: src.days,
        state: 'draft',
        siteId: src.siteId,
        meals: src.meals.map(m => ({ name: m.name, time: m.time })),
        crew: body.crew || allCrew,
        dayInfo
      }, true)
      const mealIds = new Map(src.meals.map((m, i) => [m.id, created.meals[i].id]))

      const prepIds = new Map()
      if (include.has('prep')) {
        for (const p of snapshot.prep) {
          prepIds.set(p.id, repos.prep.create(created.id, { day: p.day, recipeId: p.recipeId, servings: p.servings, storage: p.storage }).id)
        }
      }

      // Slots eating leftovers point at a recipe slot, so they go in a second
      // pass once every recipe slot has its copy.
      const slotIds = new Map()
      const copySlot = (slot, data) => {
        if (!data) return
        const copy = repos.slots.assign(created.id, slot.day, mealIds.get(slot.mealId), data)
        slotIds.set(slot.id, copy.id)
      }
      const fresh = (recipeId, eaten) => recipeId && repos.recipes.get(recipeId)
        ? { recipeId, cookedServings: eaten, eatenServings: eaten }
        : null
      if (include.has('meals')) {
        const later = []
        for (const slot of snapshot.slots) {
          const ps = slot.portionSource
          if (slot.recipeId) {
            copySlot(slot, { recipeId: slot.recipeId, cookedServings: slot.cookedServings, eatenServings: slot.eatenServings, leftoverStorage: slot.leftoverStorage })
          } else if (slot.items && slot.items.length) {
            copySlot(slot, { items: slot.items })
          } else if (ps && ps.slotId) {
            later.push(slot)
          } else if (ps && ps.prepId) {
            if (prepIds.has(ps.prepId)) copySlot(slot, { portionSource: { prepId: prepIds.get(ps.prepId) }, eatenServings: slot.eatenServings })
            else {
              const p = snapshot.prep.find(x => x.id === ps.prepId)
              copySlot(slot, fresh(p && p.recipeId, slot.eatenServings))
            }
          } else if (ps && ps.itemId) {
            const portion = repos.portions.get(ps.itemId)
            copySlot(slot, fresh(portion && portion.recipeId, slot.eatenServings))
          }
        }
        for (const slot of later) {
          const source = slotIds.get(slot.portionSource.slotId)
          if (source) copySlot(slot, { portionSource: { slotId: source }, eatenServings: slot.eatenServings })
        }
      }

      if (include.has('prep')) {
        for (const b of snapshot.basePrep) {
          repos.basePrep.create(created.id, {
            day: b.day,
            ingredientId: b.ingredientId,
            amount: b.amount + (b.stockAmount || 0),
            storage: b.storage,
            slotIds: b.slotIds.map(id => slotIds.get(id)).filter(Boolean)
          }, true)
        }
      }
      return created
    })
    res.status(201).json(repos.plans.get(plan.id))
  }))

  // A planned slot whose portion source was deleted (the foreign key set it
  // to NULL) holds nothing; it goes back to empty.
  function emptyOrphanedPortionSlots (planId) {
    ctx.db().prepare(`UPDATE slots SET state = 'empty', eaten_servings = NULL
      WHERE plan_id = ? AND state = 'planned' AND recipe_id IS NULL
        AND source_item_id IS NULL AND source_prep_id IS NULL AND source_slot_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM slot_items WHERE slot_items.slot_id = slots.id)`).run(planId)
  }

  // Slots
  function slotParams (req, plan) {
    const day = v.intParam(req.params.day, 'day')
    if (day < 0 || day >= plan.days) throw new NotFoundError('day is outside the plan')
    const meal = plan.meals.find(m => m.id === req.params.meal)
    if (!meal) throw new NotFoundError('meal not found in this plan')
    return { day, mealId: meal.id }
  }

  // SPEC 2.2.1: validates an item slot body and reads item names from
  // stowage-mgmt when it is available.
  async function itemSlotData (body) {
    const list = body.items
    if (!Array.isArray(list) || !list.length) v.fail('items must be a non-empty list')
    if (list.length > 50) v.fail('items may hold at most 50 entries')
    const seen = new Set()
    const items = list.map((it, i) => {
      if (!v.isObject(it)) v.fail(`items[${i}] must be an object`)
      v.str(it, 'itemId', { required: true })
      v.num(it, 'quantity', { required: true, integer: true, min: 1 })
      v.str(it, 'name', { max: 200 })
      if (seen.has(it.itemId)) v.fail(`item ${it.itemId} is listed twice`)
      seen.add(it.itemId)
      if (ctx.repos().portions.get(it.itemId)) v.fail('portion items are eaten through a portion source, not as items')
      return { itemId: it.itemId, quantity: it.quantity, name: it.name || null }
    })
    const s = ctx.stowage()
    if (s && s.isAvailable()) {
      const found = await s.getItems(items.map(i => i.itemId))
      const byId = new Map(found.map(f => [f.id, f]))
      const missing = items.find(i => !byId.has(i.itemId))
      if (missing) v.fail(`unknown stowage item ${missing.itemId}`)
      for (const i of items) i.name = byId.get(i.itemId).name
    }
    return { items }
  }

  function isItemBody (body) {
    return v.isObject(body) && body.items !== undefined && !body.recipeId && !body.portionSource
  }

  // Validates one slot body and assigns it. body {} or without recipeId,
  // portionSource and items empties the slot. itemData: itemSlotData(body),
  // resolved beforehand because it reads stowage-mgmt.
  function assignSlot (repos, plan, day, mealId, body, itemData) {
    const existing = repos.slots.getAt(plan.id, day, mealId)
    if (existing && (existing.state === 'cooked' || existing.state === 'cooking')) {
      throw new ConflictError(existing.state === 'cooked' ? 'slot is cooked' : 'slot has a cook in progress; retry the cook')
    }
    if (itemData) return repos.slots.assign(plan.id, day, mealId, itemData)
    if (!v.isObject(body) || (!body.recipeId && !body.portionSource)) {
      return repos.slots.assign(plan.id, day, mealId, null)
    }
    v.num(body, 'servings', { min: 0 })
    v.num(body, 'eaten', { min: 0 })
    if (body.recipeId) {
      v.str(body, 'recipeId', { required: true })
      v.str(body, 'leftoverStorage', { oneOf: PORTION_STORAGE })
      if (!repos.recipes.get(body.recipeId)) v.fail('unknown recipe')
      if (typeof body.servings === 'number' && typeof body.eaten === 'number' && body.servings < body.eaten) {
        v.fail('servings must be at least eaten')
      }
      return repos.slots.assign(plan.id, day, mealId, {
        recipeId: body.recipeId,
        cookedServings: body.servings,
        eatenServings: body.eaten,
        leftoverStorage: body.leftoverStorage
      })
    }
    const ps = body.portionSource
    if (!v.isObject(ps)) v.fail('portionSource must be an object')
    const keys = ['itemId', 'prepId', 'slotId'].filter(k => ps[k])
    if (keys.length !== 1) v.fail('portionSource needs exactly one of itemId, prepId, slotId')
    if (ps.itemId && !repos.portions.get(ps.itemId)) v.fail('unknown portion item')
    if (ps.prepId) {
      const p = repos.prep.get(ps.prepId)
      if (!p || p.planId !== plan.id) v.fail('unknown prep session in this plan')
    }
    if (ps.slotId) {
      const s = repos.slots.get(ps.slotId)
      if (!s || s.planId !== plan.id || !s.recipeId) v.fail('portionSource.slotId must be a recipe slot in this plan')
      if (existing && s.id === existing.id) v.fail('a slot cannot eat from itself')
    }
    return repos.slots.assign(plan.id, day, mealId, { portionSource: { [keys[0]]: ps[keys[0]] }, eatenServings: body.eaten })
  }

  router.put('/api/plans/:id/slots/:day/:meal', h(async (req, res) => {
    const repos = ctx.repos()
    const plan = repos.plans.get(req.params.id)
    if (!plan) throw new NotFoundError('plan not found')
    const { day, mealId } = slotParams(req, plan)
    const itemData = isItemBody(req.body) ? await itemSlotData(req.body) : null
    res.json(assignSlot(repos, plan, day, mealId, req.body, itemData))
  }))

  // SPEC 6.1: move a planned slot to another day and meal, or swap two.
  router.post('/api/plans/:id/slots/move', h(async (req, res) => {
    const repos = ctx.repos()
    const plan = repos.plans.get(req.params.id)
    if (!plan) throw new NotFoundError('plan not found')
    if (!v.isObject(req.body) || !v.isObject(req.body.from) || !v.isObject(req.body.to)) v.fail('from and to must be { day, meal }')
    const pos = (o, name) => {
      if (!Number.isInteger(o.day) || o.day < 0 || o.day >= plan.days) v.fail(`${name}.day must be an integer from 0 to ${plan.days - 1}`)
      if (typeof o.meal !== 'string' || !plan.meals.some(m => m.id === o.meal)) v.fail(`${name}.meal must be a meal id of this plan`)
      return { day: o.day, mealId: o.meal }
    }
    const from = pos(req.body.from, 'from')
    const to = pos(req.body.to, 'to')
    if (from.day === to.day && from.mealId === to.mealId) v.fail('from and to are the same slot')
    runInTransaction(ctx.db(), () => {
      const a = repos.slots.getAt(plan.id, from.day, from.mealId)
      if (!a || a.state === 'empty') throw new NotFoundError('the slot to move is empty')
      const b = repos.slots.getAt(plan.id, to.day, to.mealId)
      for (const s of [a, b]) {
        if (s && (s.state === 'cooked' || s.state === 'cooking')) {
          throw new ConflictError(s.state === 'cooked' ? 'a cooked slot cannot be moved' : 'a slot with a cook in progress cannot be moved; retry the cook')
        }
      }
      repos.slots.swapPositions(a, b, to)
    })
    const snapshot = snapshotOr404(plan.id)
    const stock = await stockFor(snapshot).catch(() => null)
    res.json(planView(snapshot, stock))
  }))

  // Several slots in one transaction (SPEC 6.1): all are assigned or none.
  // Answers with the plan view, so the caller sees the conflicts at once.
  router.put('/api/plans/:id/slots', h(async (req, res) => {
    const repos = ctx.repos()
    const plan = repos.plans.get(req.params.id)
    if (!plan) throw new NotFoundError('plan not found')
    if (!v.isObject(req.body) || !Array.isArray(req.body.slots) || !req.body.slots.length) {
      v.fail('slots must be a non-empty list of { day, meal, ... }')
    }
    if (req.body.slots.length > 1000) v.fail('at most 1000 slots per request')
    const itemData = []
    for (const [i, entry] of req.body.slots.entries()) {
      if (!isItemBody(entry)) continue
      try {
        itemData[i] = await itemSlotData(entry)
      } catch (err) {
        if (err instanceof HttpError) err.message = `slots[${i}]: ${err.message}`
        throw err
      }
    }
    const seen = new Set()
    runInTransaction(ctx.db(), () => {
      req.body.slots.forEach((entry, i) => {
        const at = `slots[${i}]`
        if (!v.isObject(entry)) v.fail(`${at} must be an object`)
        if (!Number.isInteger(entry.day) || entry.day < 0 || entry.day >= plan.days) v.fail(`${at}: day must be an integer from 0 to ${plan.days - 1}`)
        if (typeof entry.meal !== 'string' || !plan.meals.some(m => m.id === entry.meal)) v.fail(`${at}: meal must be a meal id of this plan`)
        const key = entry.day + ':' + entry.meal
        if (seen.has(key)) v.fail(`${at}: day ${entry.day} meal ${entry.meal} is listed twice`)
        seen.add(key)
        try {
          assignSlot(repos, plan, entry.day, entry.meal, entry, itemData[i])
        } catch (err) {
          if (err instanceof HttpError) err.message = `${at}: ${err.message}`
          throw err
        }
      })
    })
    const snapshot = snapshotOr404(plan.id)
    const stock = await stockFor(snapshot).catch(() => null)
    res.json(planView(snapshot, stock))
  }))

  router.post('/api/plans/:id/slots/:day/:meal/skip', h((req, res) => {
    const repos = ctx.repos()
    const plan = repos.plans.get(req.params.id)
    if (!plan) throw new NotFoundError('plan not found')
    const { day, mealId } = slotParams(req, plan)
    const slot = repos.slots.getAt(plan.id, day, mealId)
    if (!slot || slot.state !== 'planned') throw new ConflictError('only a planned slot can be skipped')
    res.json(repos.slots.setState(slot.id, 'skipped'))
  }))

  router.post('/api/plans/:id/slots/:day/:meal/cook', h(async (req, res) => {
    const repos = ctx.repos()
    const plan = repos.plans.get(req.params.id)
    if (!plan) throw new NotFoundError('plan not found')
    const { day, mealId } = slotParams(req, plan)
    const slot = repos.slots.getAt(plan.id, day, mealId)
    if (!slot) throw new ConflictError('nothing planned in this slot')
    const result = await ctx.cook().cook(plan.id, 'slot', slot.id)
    res.json(Object.assign({ slot: repos.slots.get(slot.id) }, result))
  }))

  // Cook now (SPEC 2.22): a recipe cooked outside any plan.
  router.post('/api/recipes/:id/cook', h(async (req, res) => {
    const body = req.body
    if (!v.isObject(body)) v.fail('body must be an object')
    v.num(body, 'servings', { required: true })
    v.num(body, 'eaten', { required: true, min: 0 })
    v.str(body, 'leftoverStorage', { oneOf: PORTION_STORAGE })
    if (!(body.servings > 0)) v.fail('servings must be above 0')
    if (body.eaten > body.servings) v.fail('eaten must not exceed servings')
    const result = await ctx.cook().cookNow({ recipeId: req.params.id, servings: body.servings, eaten: body.eaten, storage: body.leftoverStorage })
    res.json(result)
  }))

  router.get('/api/cook-now/pending', h((req, res) => {
    res.json(ctx.cook().pendingCookNow())
  }))

  router.post('/api/cook-now/:journalId/resume', h(async (req, res) => {
    res.json(await ctx.cook().resumeCookNow(req.params.journalId))
  }))

  // Prep sessions
  function prepBody (body, plan, creating) {
    if (!v.isObject(body)) v.fail('body must be an object')
    v.num(body, 'day', { required: creating, integer: true })
    if (typeof body.day === 'number' && body.day >= plan.days) v.fail('day is after the plan ends')
    v.str(body, 'recipeId', { required: creating })
    if (body.recipeId && !ctx.repos().recipes.get(body.recipeId)) v.fail('unknown recipe')
    v.num(body, 'servings', { required: creating, positive: true })
    v.str(body, 'storage', { required: creating, oneOf: PORTION_STORAGE })
    const out = {}
    for (const k of ['day', 'recipeId', 'servings', 'storage']) if (body[k] !== undefined) out[k] = body[k]
    return out
  }

  function prepOr404 (plan, prepId) {
    const p = ctx.repos().prep.get(prepId)
    if (!p || p.planId !== plan.id) throw new NotFoundError('prep session not found')
    return p
  }

  function planOr404 (id) {
    const plan = ctx.repos().plans.get(id)
    if (!plan) throw new NotFoundError('plan not found')
    return plan
  }

  router.get('/api/plans/:id/prep', h((req, res) => {
    const plan = planOr404(req.params.id)
    res.json(ctx.repos().prep.listForPlan(plan.id))
  }))

  router.post('/api/plans/:id/prep', h((req, res) => {
    const plan = planOr404(req.params.id)
    res.status(201).json(ctx.repos().prep.create(plan.id, prepBody(req.body, plan, true)))
  }))

  router.put('/api/plans/:id/prep/:prepId', h((req, res) => {
    const plan = planOr404(req.params.id)
    const p = prepOr404(plan, req.params.prepId)
    if (p.state === 'cooked' || p.state === 'cooking') throw new ConflictError(`prep session is ${p.state}`)
    const updated = ctx.repos().prep.update(p.id, prepBody(req.body, plan, false))
    // SPEC 3.3: editing a skipped prep session plans it again.
    res.json(p.state === 'skipped' ? ctx.repos().prep.setState(p.id, 'planned') : updated)
  }))

  router.delete('/api/plans/:id/prep/:prepId', h((req, res) => {
    const plan = planOr404(req.params.id)
    const p = prepOr404(plan, req.params.prepId)
    if (p.state === 'cooked' || p.state === 'cooking') throw new ConflictError(`prep session is ${p.state}`)
    ctx.repos().prep.remove(p.id)
    emptyOrphanedPortionSlots(plan.id)
    res.status(204).end()
  }))

  router.post('/api/plans/:id/prep/:prepId/skip', h((req, res) => {
    const plan = planOr404(req.params.id)
    const p = prepOr404(plan, req.params.prepId)
    if (p.state !== 'planned') throw new ConflictError('only a planned prep session can be skipped')
    res.json(ctx.repos().prep.setState(p.id, 'skipped'))
  }))

  router.post('/api/plans/:id/prep/:prepId/cook', h(async (req, res) => {
    const plan = planOr404(req.params.id)
    const p = prepOr404(plan, req.params.prepId)
    const result = await ctx.cook().cook(plan.id, 'prep', p.id)
    res.json(Object.assign({ prep: ctx.repos().prep.get(p.id) }, result))
  }))

  // Base prep sessions (SPEC 2.19)
  function basePrepBody (body, plan, creating) {
    const repos = ctx.repos()
    if (!v.isObject(body)) v.fail('body must be an object')
    v.num(body, 'day', { required: creating, integer: true })
    if (typeof body.day === 'number' && body.day >= plan.days) v.fail('day is after the plan ends')
    v.str(body, 'ingredientId', { required: creating })
    if (body.ingredientId) {
      const ing = repos.ingredients.get(body.ingredientId)
      if (!ing) v.fail('unknown ingredient')
      if (ing.untracked) v.fail('an untracked ingredient has no amounts to prepare')
    }
    v.num(body, 'amount', { required: creating, min: 0 })
    v.num(body, 'stockAmount', { min: 0 })
    const amount = body.amount !== undefined ? body.amount : null
    if (creating && !(amount > 0) && !(body.stockAmount > 0)) v.fail('amount or stockAmount must be greater than 0')
    v.str(body, 'storage', { required: creating, oneOf: PORTION_STORAGE })
    v.strList(body, 'slotIds')
    for (const id of body.slotIds || []) {
      const s = repos.slots.get(id)
      if (!s || s.planId !== plan.id || !s.recipeId) v.fail(`slotIds: ${id} is not a recipe slot in this plan`)
    }
    const out = {}
    for (const k of ['day', 'ingredientId', 'amount', 'stockAmount', 'storage', 'slotIds']) if (body[k] !== undefined) out[k] = body[k]
    return out
  }

  // A slot is served for one ingredient by at most one planned or cooked
  // session (ARCHITECTURE.md 2.4).
  function checkServedOnce (planId, ingredientId, slotIds, exceptId) {
    const taken = new Set()
    for (const bp of ctx.repos().basePrep.listForPlan(planId)) {
      if (bp.id === exceptId || bp.ingredientId !== ingredientId || bp.state === 'skipped') continue
      for (const id of bp.slotIds) taken.add(id)
    }
    const dup = slotIds.find(id => taken.has(id))
    if (dup) throw new ConflictError(`slot ${dup} is already served by another base prep session of this ingredient`)
  }

  function basePrepOr404 (plan, basePrepId) {
    const bp = ctx.repos().basePrep.get(basePrepId)
    if (!bp || bp.planId !== plan.id) throw new NotFoundError('base prep session not found')
    return bp
  }

  router.get('/api/plans/:id/base-prep', h((req, res) => {
    const plan = planOr404(req.params.id)
    res.json(ctx.repos().basePrep.listForPlan(plan.id))
  }))

  router.post('/api/plans/:id/base-prep', h((req, res) => {
    const plan = planOr404(req.params.id)
    const data = basePrepBody(req.body, plan, true)
    checkServedOnce(plan.id, data.ingredientId, data.slotIds || [])
    res.status(201).json(ctx.repos().basePrep.create(plan.id, data))
  }))

  router.put('/api/plans/:id/base-prep/:basePrepId', h((req, res) => {
    const plan = planOr404(req.params.id)
    const bp = basePrepOr404(plan, req.params.basePrepId)
    if (bp.state === 'cooked' || bp.state === 'cooking') throw new ConflictError(`base prep session is ${bp.state}`)
    const data = basePrepBody(req.body, plan, false)
    const merged = Object.assign({}, bp, data)
    if (!(merged.amount > 0) && !(merged.stockAmount > 0)) v.fail('amount or stockAmount must be greater than 0')
    checkServedOnce(plan.id, merged.ingredientId, merged.slotIds, bp.id)
    const updated = ctx.repos().basePrep.update(bp.id, data)
    res.json(bp.state === 'skipped' ? ctx.repos().basePrep.setState(bp.id, 'planned') : updated)
  }))

  router.delete('/api/plans/:id/base-prep/:basePrepId', h((req, res) => {
    const plan = planOr404(req.params.id)
    const bp = basePrepOr404(plan, req.params.basePrepId)
    if (bp.state === 'cooked' || bp.state === 'cooking') throw new ConflictError(`base prep session is ${bp.state}`)
    ctx.repos().basePrep.remove(bp.id)
    res.status(204).end()
  }))

  router.post('/api/plans/:id/base-prep/:basePrepId/skip', h((req, res) => {
    const plan = planOr404(req.params.id)
    const bp = basePrepOr404(plan, req.params.basePrepId)
    if (bp.state !== 'planned') throw new ConflictError('only a planned base prep session can be skipped')
    res.json(ctx.repos().basePrep.setState(bp.id, 'skipped'))
  }))

  router.post('/api/plans/:id/base-prep/:basePrepId/cook', h(async (req, res) => {
    const plan = planOr404(req.params.id)
    const bp = basePrepOr404(plan, req.params.basePrepId)
    if (!(bp.amount > 0) && bp.state === 'planned') throw new ConflictError('nothing to prepare: this base prep session uses prepared stock only')
    const result = await ctx.cook().cook(plan.id, 'basePrep', bp.id)
    res.json(Object.assign({ basePrep: ctx.repos().basePrep.get(bp.id) }, result))
  }))

  router.get('/api/plans/:id/base-prep-offer', h(async (req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    const stock = await stockFor(snapshot).catch(() => null)
    res.json(Object.assign({ stockKnown: Boolean(stock) }, planner.basePrepOffer(snapshot, ctx.config(), stock)))
  }))

  router.post('/api/plans/:id/base-prep-offer/apply', h(async (req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    const stock = await stockFor(snapshot).catch(() => null)
    if (!v.isObject(req.body) || !Array.isArray(req.body.uses)) v.fail('uses must be a list of { day, meal, ingredientId }')
    req.body.uses.forEach((u, i) => {
      if (!v.isObject(u) || !Number.isInteger(u.day) || typeof u.meal !== 'string' || typeof u.ingredientId !== 'string') {
        v.fail(`uses[${i}] must be { day, meal, ingredientId }`)
      }
    })
    const result = planner.applyBasePrepOffer(planner.basePrepOffer(snapshot, ctx.config(), stock), req.body.uses)
    const repos = ctx.repos()
    const created = []
    runInTransaction(ctx.db(), () => {
      for (const s of result.sessions) created.push(repos.basePrep.create(snapshot.plan.id, s, true))
    })
    res.json({ basePrep: created, unknown: result.unknown })
  }))

  // Planner views
  router.get('/api/plans/:id/requirements', h(async (req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    const stock = await stockFor(snapshot)
    res.json(planner.computeRequirements(snapshot, stock))
  }))

  async function shoppingList (id) {
    const snapshot = snapshotOr404(id)
    const stock = await stockFor(snapshot)
    const reqs = planner.computeRequirements(snapshot, stock)
    return { snapshot, list: planner.buildShoppingList(reqs, snapshot, stock) }
  }

  router.get('/api/plans/:id/shopping-list', h(async (req, res) => {
    const { list } = await shoppingList(req.params.id)
    res.json(list)
  }))

  router.get('/api/plans/:id/shopping-list.txt', h(async (req, res) => {
    const { snapshot, list } = await shoppingList(req.params.id)
    res.type('text/plain; charset=utf-8').send(planner.renderShoppingListText(list, {
      title: `Shopping list: ${snapshot.plan.name} (${snapshot.plan.startDate}, ${snapshot.plan.days} days)`
    }))
  }))

  router.get('/api/plans/:id/shopping-list.checklist.json', h(async (req, res) => {
    const { snapshot, list } = await shoppingList(req.params.id)
    res.json(planner.renderShoppingListChecklist(list, {
      name: `Shopping: ${snapshot.plan.name} (${snapshot.plan.startDate})`
    }))
  }))

  router.get('/api/plans/:id/portion-suggestions', h((req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    res.json(planner.portionSuggestions(snapshot, ctx.config()))
  }))

  router.post('/api/plans/:id/portion-suggestions/apply', h((req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    if (!v.isObject(req.body)) v.fail('body must be an object')
    v.strList(req.body, 'suggestionIds')
    if (!req.body.suggestionIds) v.fail('suggestionIds is required')
    const { updates, unknownIds } = planner.applyPortionSuggestions(planner.portionSuggestions(snapshot, ctx.config()), req.body.suggestionIds)
    const repos = ctx.repos()
    runInTransaction(ctx.db(), () => {
      for (const u of updates) repos.slots.assign(snapshot.plan.id, u.day, u.mealId, { portionSource: u.portionSource, eatenServings: u.eaten })
    })
    res.json({ applied: updates.length, unknownIds })
  }))

  router.get('/api/plans/:id/prep-offer', h((req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    res.json(planner.prepOffer(snapshot, ctx.config()))
  }))

  router.post('/api/plans/:id/prep-offer/apply', h((req, res) => {
    const snapshot = snapshotOr404(req.params.id)
    if (!v.isObject(req.body) || !Array.isArray(req.body.slots)) v.fail('slots must be a list of { day, meal }')
    req.body.slots.forEach((s, i) => {
      if (!v.isObject(s) || !Number.isInteger(s.day) || typeof s.meal !== 'string') v.fail(`slots[${i}] must be { day, meal }`)
    })
    const result = planner.applyPrepOffer(planner.prepOffer(snapshot, ctx.config()), req.body.slots)
    const repos = ctx.repos()
    const created = []
    runInTransaction(ctx.db(), () => {
      const idByKey = {}
      for (const p of result.prepSessions) {
        const prep = repos.prep.create(snapshot.plan.id, { day: p.day, recipeId: p.recipeId, servings: p.servings, storage: p.storage })
        idByKey[p.key] = prep.id
        created.push(prep)
      }
      for (const u of result.slotUpdates) {
        repos.slots.assign(snapshot.plan.id, u.day, u.mealId, { portionSource: { prepId: idByKey[u.prepKey] }, eatenServings: u.eaten })
      }
    })
    res.json({ prepSessions: created, slotsChanged: result.slotUpdates.length, unknown: result.unknown })
  }))

  // Portions in stock (SPEC 6.1 GET /portions)
  router.get('/api/portions', h(async (req, res) => {
    const repos = ctx.repos()
    const portions = repos.portions.list()
    const s = ctx.stowage()
    if (!s || !s.isAvailable()) {
      return res.json({ stockKnown: false, portions: portions.map(p => Object.assign({}, p, { servingsLeft: null, expiresAt: null })) })
    }
    const items = portions.length ? await s.getItems(portions.map(p => p.itemId)) : []
    const byId = new Map(items.map(i => [i.id, i]))
    const today = ctx.today()
    res.json({
      stockKnown: true,
      portions: portions.filter(p => byId.has(p.itemId)).map(p => {
        const it = byId.get(p.itemId)
        const expiresAt = it.expires_at ? String(it.expires_at).slice(0, 10) : null
        return Object.assign({}, p, {
          name: it.name,
          servingsLeft: it.actual_quantity,
          expiresAt,
          expired: Boolean(expiresAt && expiresAt < today)
        })
      })
    })
  }))

  // Stock per mapped ingredient (SPEC 6.1 GET /stock) at siteId, else the
  // active plan's site, else the vessel site. Amounts are in the
  // ingredient's base unit: item quantity times pack size.
  router.get('/api/stock', h(async (req, res) => {
    const repos = ctx.repos()
    const s = ctx.stowage()
    if (!s || !s.isAvailable()) return res.json({ stockKnown: false, siteId: null, ingredients: [] })
    const q = req.query || {}
    const active = repos.plans.getActive()
    const siteId = q.siteId || (active && active.siteId) || await s.vesselSiteId()
    const stored = repos.mappings.list()
    const stock = await s.stockSnapshot(stored.map(m => m.itemId), siteId)
    const mappings = applyItemUnits(stored, stock, Object.fromEntries(repos.ingredients.list().map(i => [i.id, i])))
    const byIngredient = new Map()
    for (const m of mappings) {
      if (!byIngredient.has(m.ingredientId)) byIngredient.set(m.ingredientId, [])
      byIngredient.get(m.ingredientId).push(m)
    }
    const out = []
    for (const [ingredientId, ms] of byIngredient) {
      const ing = repos.ingredients.get(ingredientId)
      if (!ing) continue
      const items = []
      for (const m of ms) {
        const it = stock.items[m.itemId]
        if (!it || !(it.quantity > 0)) continue
        items.push({
          itemId: m.itemId,
          name: it.name,
          quantity: it.quantity,
          packSize: m.packSize,
          itemUnit: m.itemUnit || null,
          amount: it.quantity * m.packSize,
          opened: Boolean(m.opened),
          prepared: Boolean(m.prepared || m.basePrepId),
          expiresAt: it.expiresAt ? String(it.expiresAt).slice(0, 10) : null
        })
      }
      const dates = items.map(i => i.expiresAt).filter(Boolean).sort()
      out.push({
        ingredientId,
        name: ing.name,
        category: ing.category,
        unit: ing.baseUnit,
        untracked: Boolean(ing.untracked),
        onHand: items.reduce((sum, i) => sum + i.amount, 0),
        earliestExpiry: dates.length ? dates[0] : null,
        items
      })
    }
    out.sort((a, b) => a.name.localeCompare(b.name))
    res.json({ stockKnown: true, siteId, ingredients: out })
  }))

  // Expiry suggestions (SPEC 6.1 GET /suggestions/expiring), for the active
  // plan's site or the vessel site.
  router.get('/api/suggestions/expiring', h(async (req, res) => {
    const repos = ctx.repos()
    const s = ctx.stowage()
    if (!s || !s.isAvailable()) return res.json({ stockKnown: false, recipes: [] })
    const active = repos.plans.getActive()
    const siteId = (active && active.siteId) || await s.vesselSiteId()
    const mappings = repos.mappings.list()
    const ingredients = Object.fromEntries(repos.ingredients.list().map(i => [i.id, i]))
    const stock = await s.stockSnapshot(mappings.map(m => m.itemId), siteId)
    const catalog = {
      recipes: Object.fromEntries(repos.recipes.list().map(r => [r.id, r])),
      ingredients,
      mappings: applyItemUnits(mappings, stock, ingredients)
    }
    res.json({ stockKnown: true, recipes: planner.expiringSuggestions(catalog, stock, ctx.config(), ctx.today()) })
  }))
}
