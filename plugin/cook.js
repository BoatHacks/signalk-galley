// Cook executor (ARCHITECTURE.md 2.5) for one meal slot, prep session or
// base prep session, and for a recipe cooked outside a plan (cookNow).
//   1. fresh stock from StowageClient
//   2. stowage writes computed by planner/deduction.js
//   3. writes stored in cook_journal as pending; target state 'cooking'
//   4. writes executed in order, each entry marked done
//   5. target 'cooked', journal 'complete'
// A failed write leaves the target 'cooking'; cooking it again resumes at the
// first entry not done. Quantity writes are stored as unit deltas and turned
// into absolute values from fresh stock when each one runs.
const { runInTransaction } = require('./tx')
const { newId } = require('./repos/util')
const { loadPlanSnapshot } = require('./repos')
const { ConflictError, NotFoundError, StowageUnavailableError } = require('./errors')
const { deductIngredients, portionOp, eatPortions, basePrepItemOp } = require('./planner/deduction')
const { basePrepShelfLife } = require('./planner/basePrep')
const { applyItemUnits } = require('./planner/units')
const { eatenServings, cookedServings, dayDate, isItemSlot } = require('./planner/plan')

function byIdMap (list) {
  const out = {}
  for (const x of list) out[x.id] = x
  return out
}

function mealName (plan, mealId) {
  const m = plan.meals.find(x => x.id === mealId)
  return m ? m.name : mealId
}

// Recipe whose portions a portion slot eats, from its source.
function portionRecipeId (db, portions, slot) {
  const ps = slot.portionSource
  if (ps.itemId) {
    const p = portions.find(x => x.itemId === ps.itemId)
    if (!p) throw new ConflictError('portion item is not known to signalk-galley')
    return p.recipeId
  }
  if (ps.prepId) {
    const prep = db.prepare('SELECT state, recipe_id FROM prep_sessions WHERE id = ?').get(ps.prepId)
    if (!prep) throw new ConflictError('portion source prep session no longer exists')
    if (prep.state !== 'cooked') throw new ConflictError('the prep session this slot eats from is not cooked yet')
    return prep.recipe_id
  }
  const src = db.prepare('SELECT state, recipe_id FROM slots WHERE id = ?').get(ps.slotId)
  if (!src) throw new ConflictError('portion source slot no longer exists')
  if (src.state !== 'cooked') throw new ConflictError('the meal this slot eats from is not cooked yet')
  return src.recipe_id
}

function createCookExecutor (ctx) {
  const db = () => ctx.db()
  const repos = () => ctx.repos()
  const stowage = () => ctx.stowage()

  function loadTarget (planId, kind, id) {
    const snapshot = loadPlanSnapshot(repos(), planId)
    if (!snapshot) throw new NotFoundError('plan not found')
    const list = kind === 'slot' ? snapshot.slots : kind === 'prep' ? snapshot.prep : snapshot.basePrep
    const target = list.find(x => x.id === id)
    if (!target) throw new NotFoundError(kind === 'slot' ? 'slot not found' : kind === 'prep' ? 'prep session not found' : 'base prep session not found')
    return { snapshot, target }
  }

  async function siteOf (plan) {
    return plan.siteId || stowage().vesselSiteId()
  }

  // Computes the operations for a target in state planned.
  async function computeOps (snapshot, kind, target, cookDate) {
    const { plan, recipes, ingredients, mappings, portions } = snapshot
    const siteId = await siteOf(plan)
    const config = ctx.config()
    const where = kind === 'slot'
      ? `plan ${plan.name} day ${target.day + 1} ${mealName(plan, target.mealId)}`
      : `plan ${plan.name} prep day ${target.day + 1}`
    const shortfallWarnings = shortfalls => shortfalls.map(s => {
      const ing = ingredients[s.ingredientId]
      return `${ing ? ing.name : s.ingredientId}: ${Math.round(s.missing * 100) / 100} ${ing ? ing.baseUnit : ''} not in stock`
    })

    if (kind === 'basePrep') {
      const ing = ingredients[target.ingredientId]
      if (!ing) throw new ConflictError('ingredient no longer exists')
      const line = { ingredientId: ing.id, amount: target.amount, note: null }
      const recipe = { id: null, name: ing.name, yield: 1, lines: [line] }
      const itemIds = mappings.filter(m => m.ingredientId === ing.id).map(m => m.itemId)
      const stock = await stowage().stockSnapshot(itemIds, siteId)
      const d = deductIngredients({ recipe, servings: 1, ingredients, mappings: applyItemUnits(mappings, stock, ingredients), stock, cookDate, config, siteId, label: `${ing.name} base prep, ${where}` })
      const ops = d.ops.concat([basePrepItemOp({
        ingredient: ing,
        basePrepId: target.id,
        amount: target.amount,
        storage: target.storage,
        cookDate,
        config,
        siteId,
        shelfLife: basePrepShelfLife(ing, target.storage, config)
      })])
      return { ops, warnings: shortfallWarnings(d.shortfalls) }
    }

    if (kind === 'slot' && isItemSlot(target)) return itemSlotOps(target, siteId, where)

    if (kind === 'slot' && !target.recipeId) {
      const recipeId = portionRecipeId(db(), portions, target)
      const recipe = recipes[recipeId]
      const stock = await stowage().stockSnapshot(portions.map(p => p.itemId), siteId)
      const eaten = eatenServings(plan, target)
      const r = eatPortions({ recipeId, servings: eaten, portions, stock, cookDate, label: `${recipe ? recipe.name : 'portions'}, ${where}` })
      return { ops: r.ops, warnings: r.missing > 0 ? [`${r.missing} serving(s) not in stock`] : [] }
    }

    const recipe = recipes[target.recipeId]
    if (!recipe) throw new ConflictError('recipe no longer exists')
    const servings = kind === 'slot' ? cookedServings(plan, target) : target.servings
    const itemIds = mappings.filter(m => recipe.lines.some(l => l.ingredientId === m.ingredientId)).map(m => m.itemId)
    const stock = await stowage().stockSnapshot(itemIds, siteId)
    const servedBy = kind === 'slot' ? basePrepServing(snapshot, target) : {}
    const d = deductIngredients({ recipe, servings, ingredients, mappings: applyItemUnits(mappings, stock, ingredients), stock, cookDate, config, siteId, servedBy, label: `${recipe.name}, ${where}` })
    const ops = d.ops.slice()
    if (kind === 'slot') {
      const extra = servings - eatenServings(plan, target)
      const p = portionOp({ kind, recipe, quantity: extra, storage: target.leftoverStorage || 'chilled', cookDate, config, siteId, createdBy: { slotId: target.id } })
      if (p) ops.push(p)
    } else {
      const p = portionOp({ kind, recipe, quantity: target.servings, storage: target.storage, cookDate, config, siteId, createdBy: { prepId: target.id } })
      if (p) ops.push(p)
    }
    return { ops, warnings: shortfallWarnings(d.shortfalls) }
  }

  // SPEC 2.19: ingredientId -> cooked base prep session serving this slot.
  // A planned one refuses the cook; a skipped one leaves other stock.
  function basePrepServing (snapshot, slot) {
    const out = {}
    for (const bp of snapshot.basePrep || []) {
      if (!(bp.slotIds || []).includes(slot.id) || bp.state === 'skipped') continue
      // A stock-only session (amount 0) has nothing to cook (SPEC 2.19).
      if (bp.state !== 'cooked' && !(bp.state === 'planned' && !(bp.amount > 0))) {
        const ing = snapshot.ingredients[bp.ingredientId]
        throw new ConflictError(`the base prep of ${ing ? ing.name : bp.ingredientId} for this meal is not cooked yet; cook or skip it first`)
      }
      if (!out[bp.ingredientId]) out[bp.ingredientId] = bp.id
    }
    return out
  }

  // SPEC 2.2.4: an item slot consumes its items at the plan's site, capped at
  // what is in stock; the rest is reported as warnings.
  async function itemSlotOps (target, siteId, where) {
    const stock = await stowage().stockSnapshot(target.items.map(i => i.itemId), siteId)
    const ops = []
    const warnings = []
    for (const it of target.items) {
      const item = stock.items[it.itemId]
      const name = (item && item.name) || it.name || it.itemId
      const have = item && item.quantity > 0 ? item.quantity : 0
      const units = Math.min(have, it.quantity)
      if (units > 0) ops.push({ op: 'consume', itemId: it.itemId, units, note: `eaten at ${where}` })
      if (!item) warnings.push(`${name}: not in stowage-mgmt`)
      else if (units < it.quantity) warnings.push(`${name}: ${it.quantity - units} not in stock`)
    }
    return { ops, warnings }
  }

  function setTargetState (kind, id, state, cookedAt) {
    if (kind === 'recipe') return
    if (kind === 'slot') repos().slots.setState(id, state, cookedAt)
    else if (kind === 'prep') repos().prep.setState(id, state, cookedAt)
    else repos().basePrep.setState(id, state, cookedAt)
  }

  // Decrements an item by units at the plan's site, splitting across
  // placements when the item is split. Deletes a transient item at 0.
  async function decrement (itemId, units, note, siteId) {
    const s = stowage()
    const item = await s.getItem(itemId)
    if (!item.placements || !item.placements.length) {
      const next = Math.max(0, item.actual_quantity - units)
      if (next === 0 && (item.transient === 1 || item.transient === true)) {
        await s.deleteItem(itemId)
        return 0
      }
      await s.setQuantity(itemId, null, next, note)
      return next
    }
    const siteLocations = siteId ? new Set((await s.listLocations({ site: siteId })).map(l => l.id)) : null
    let left = units
    for (const p of item.placements.slice().sort((a, b) => a.quantity - b.quantity)) {
      if (left <= 0) break
      if (siteLocations && p.location_id && !siteLocations.has(p.location_id)) continue
      const take = Math.min(p.quantity, left)
      await s.setQuantity(itemId, p.id, p.quantity - take, note)
      left -= take
    }
    const fresh = await s.getItem(itemId)
    if (fresh.actual_quantity === 0 && (fresh.transient === 1 || fresh.transient === true)) await s.deleteItem(itemId)
    return fresh.actual_quantity
  }

  async function runOp (op, siteId, cookDate) {
    const s = stowage()
    const r = repos()
    switch (op.op) {
      case 'consume':
        await decrement(op.itemId, op.units, op.note, siteId)
        return
      case 'useOpened':
        await s.deleteItem(op.itemId).catch(err => {
          if (err.stowageStatus !== 404) throw err
        })
        r.mappings.remove(op.mappingId)
        return
      case 'reduceOpened':
        db().prepare('UPDATE mappings SET pack_size = ? WHERE id = ?').run(op.packSize, op.mappingId)
        return
      case 'createOpened': {
        const item = await s.createItem({
          name: op.name,
          actual_quantity: 1,
          location_id: op.locationId || undefined,
          expires_at: op.expiresAt,
          transient: true,
          note: op.note
        })
        r.mappings.create({ ingredientId: op.ingredientId, itemId: item.id, packSize: op.packSize, opened: true, sourceMappingId: op.sourceMappingId, basePrepId: op.basePrepId || null, prepared: Boolean(op.prepared) })
        return
      }
      case 'createPortion': {
        const item = await s.createItem({
          name: op.name,
          actual_quantity: op.quantity,
          location_id: op.locationId || undefined,
          expires_at: op.expiresAt,
          transient: true,
          note: op.note
        })
        r.portions.create({
          itemId: item.id,
          recipeId: op.recipeId,
          recipeName: op.recipeName,
          createdByPrepId: op.createdBy.prepId || null,
          createdBySlotId: op.createdBy.slotId || null,
          storage: op.storage,
          cookDate
        })
        return
      }
      case 'eatPortion': {
        const left = await decrement(op.itemId, op.units, op.note, siteId)
        if (left === 0) r.portions.remove(op.itemId)
        return
      }
      default:
        throw new Error(`unknown cook operation ${op.op}`)
    }
  }

  async function execute (journalId, kind, id, siteId, cookDate) {
    const entries = db().prepare("SELECT seq, payload FROM cook_journal_entries WHERE journal_id = ? AND status = 'pending' ORDER BY seq").all(journalId)
    for (const e of entries) {
      await runOp(JSON.parse(e.payload), siteId, cookDate)
      db().prepare("UPDATE cook_journal_entries SET status = 'done' WHERE journal_id = ? AND seq = ?").run(journalId, e.seq)
    }
    runInTransaction(db(), () => {
      setTargetState(kind, id, 'cooked', cookDate)
      const rid = kind === 'recipe' ? id
        : kind === 'slot' ? (db().prepare('SELECT recipe_id FROM slots WHERE id = ?').get(id) || {}).recipe_id
          : kind === 'prep' ? (db().prepare('SELECT recipe_id FROM prep_sessions WHERE id = ?').get(id) || {}).recipe_id : null
      if (rid) repos().recipes.markCooked(rid, cookDate)
      db().prepare("UPDATE cook_journal SET status = 'complete' WHERE id = ?").run(journalId)
    })
  }

  // kind: 'slot' | 'prep' | 'basePrep'. Returns { state, warnings, journalId }.
  async function cook (planId, kind, id) {
    const { snapshot, target } = loadTarget(planId, kind, id)
    if (target.state === 'cooked') throw new ConflictError('already cooked')
    if (target.state === 'skipped') throw new ConflictError('skipped; plan it again before cooking')
    if (kind === 'slot' && target.state === 'empty') throw new ConflictError('nothing planned in this slot')
    if (!stowage() || !stowage().isAvailable()) throw new StowageUnavailableError()
    const siteId = await siteOf(snapshot.plan)

    if (target.state === 'cooking') {
      const j = db().prepare("SELECT id, cook_date FROM cook_journal WHERE target_kind = ? AND target_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1").get(kind, id)
      if (j) {
        await execute(j.id, kind, id, siteId, j.cook_date)
        return { state: 'cooked', warnings: [], journalId: j.id, resumed: true }
      }
    }

    const cookDate = ctx.today()
    const { ops, warnings } = await computeOps(snapshot, kind, target, cookDate)
    const journalId = newId()
    runInTransaction(db(), () => {
      db().prepare('INSERT INTO cook_journal (id, target_kind, target_id, status, cook_date) VALUES (?, ?, ?, ?, ?)').run(journalId, kind, id, 'pending', cookDate)
      const ins = db().prepare('INSERT INTO cook_journal_entries (journal_id, seq, action, payload) VALUES (?, ?, ?, ?)')
      ops.forEach((op, seq) => ins.run(journalId, seq, op.op, JSON.stringify(op)))
      setTargetState(kind, id, 'cooking')
    })
    await execute(journalId, kind, id, siteId, cookDate)
    return { state: 'cooked', warnings, journalId, resumed: false }
  }

  // SPEC 2.22: cooks a recipe outside any plan. servings are made, eaten are
  // eaten now; the rest becomes one portion item. Stock is read at the vessel
  // site. Returns { state, warnings, journalId, resumed, stored }.
  async function cookNow (input) {
    const { recipeId, servings, eaten, storage } = input
    const recipe = repos().recipes.get(recipeId)
    if (!recipe) throw new NotFoundError('recipe not found')
    if (!stowage() || !stowage().isAvailable()) throw new StowageUnavailableError()
    const siteId = await stowage().vesselSiteId()
    const cookDate = ctx.today()
    const ingredients = byIdMap(repos().ingredients.list())
    const mappings = repos().mappings.list()
    const itemIds = mappings.filter(m => recipe.lines.some(l => l.ingredientId === m.ingredientId)).map(m => m.itemId)
    const stock = await stowage().stockSnapshot(itemIds, siteId)
    const d = deductIngredients({ recipe, servings, ingredients, mappings: applyItemUnits(mappings, stock, ingredients), stock, cookDate, config: ctx.config(), siteId, servedBy: {}, label: `${recipe.name}, cooked now` })
    const ops = d.ops.slice()
    const p = portionOp({ kind: 'slot', recipe, quantity: servings - eaten, storage: storage || 'chilled', cookDate, config: ctx.config(), siteId, createdBy: {} })
    if (p) ops.push(p)
    const warnings = d.shortfalls.map(s => {
      const ing = ingredients[s.ingredientId]
      return `${ing ? ing.name : s.ingredientId}: ${Math.round(s.missing * 100) / 100} ${ing ? ing.baseUnit : ''} not in stock`
    })
    const journalId = newId()
    runInTransaction(db(), () => {
      db().prepare('INSERT INTO cook_journal (id, target_kind, target_id, status, cook_date) VALUES (?, ?, ?, ?, ?)').run(journalId, 'recipe', recipeId, 'pending', cookDate)
      const ins = db().prepare('INSERT INTO cook_journal_entries (journal_id, seq, action, payload) VALUES (?, ?, ?, ?)')
      ops.forEach((op, seq) => ins.run(journalId, seq, op.op, JSON.stringify(op)))
    })
    await execute(journalId, 'recipe', recipeId, siteId, cookDate)
    return { state: 'cooked', warnings, journalId, resumed: false, stored: p ? p.quantity : 0 }
  }

  // Cook-now journals that stopped part-way.
  function pendingCookNow () {
    return db().prepare("SELECT id, target_id AS recipeId, cook_date AS cookDate FROM cook_journal WHERE target_kind = 'recipe' AND status = 'pending' ORDER BY created_at").all()
  }

  async function resumeCookNow (journalId) {
    const j = db().prepare("SELECT id, target_id, cook_date FROM cook_journal WHERE id = ? AND target_kind = 'recipe' AND status = 'pending'").get(journalId)
    if (!j) throw new NotFoundError('no unfinished cook with this id')
    if (!stowage() || !stowage().isAvailable()) throw new StowageUnavailableError()
    await execute(j.id, 'recipe', j.target_id, await stowage().vesselSiteId(), j.cook_date)
    return { state: 'cooked', warnings: [], journalId: j.id, resumed: true }
  }

  return { cook, computeOps, cookNow, pendingCookNow, resumeCookNow }
}

module.exports = { createCookExecutor, dayDate }
