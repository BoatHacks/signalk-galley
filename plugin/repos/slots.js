const { newId, numOrNull, strOrNull } = require('./util')

function toObject (row) {
  let portionSource = null
  if (row.source_item_id) portionSource = { itemId: row.source_item_id }
  else if (row.source_prep_id) portionSource = { prepId: row.source_prep_id }
  else if (row.source_slot_id) portionSource = { slotId: row.source_slot_id }
  return {
    id: row.id,
    planId: row.plan_id,
    day: row.day,
    mealId: row.meal_id,
    state: row.state,
    recipeId: row.recipe_id,
    cookedServings: row.cooked_servings,
    eatenServings: row.eaten_servings,
    leftoverStorage: row.leftover_storage,
    portionSource,
    cookedAt: row.cooked_at
  }
}

function createSlotsRepo (db) {
  function listForPlan (planId) {
    return db.prepare('SELECT * FROM slots WHERE plan_id = ? ORDER BY day').all(planId).map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM slots WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function getAt (planId, day, mealId) {
    const row = db.prepare('SELECT * FROM slots WHERE plan_id = ? AND day = ? AND meal_id = ?').get(planId, day, mealId)
    return row ? toObject(row) : null
  }

  // Assigns a slot. data is one of:
  //   { recipeId, cookedServings, eatenServings, leftoverStorage }
  //   { portionSource: { itemId | prepId | slotId }, eatenServings }
  //   null (clears the slot back to empty)
  function assign (planId, day, mealId, data) {
    const d = data || {}
    const ps = d.portionSource || {}
    const values = d.recipeId
      ? [d.recipeId, numOrNull(d.cookedServings), numOrNull(d.eatenServings), strOrNull(d.leftoverStorage), null, null, null]
      : [null, null, numOrNull(d.eatenServings), null, strOrNull(ps.itemId), strOrNull(ps.prepId), strOrNull(ps.slotId)]
    const state = data && (d.recipeId || d.portionSource) ? 'planned' : 'empty'
    const existing = getAt(planId, day, mealId)
    // SPEC 3.3: a slot that gets a different recipe leaves its base prep sessions.
    if (existing && existing.recipeId !== (d.recipeId || null)) {
      db.prepare('DELETE FROM base_prep_slots WHERE slot_id = ?').run(existing.id)
    }
    if (existing) {
      db.prepare(`UPDATE slots SET state = ?, recipe_id = ?, cooked_servings = ?, eaten_servings = ?, leftover_storage = ?,
        source_item_id = ?, source_prep_id = ?, source_slot_id = ? WHERE id = ?`).run(state, ...values, existing.id)
      return get(existing.id)
    }
    const id = newId()
    db.prepare(`INSERT INTO slots (id, plan_id, day, meal_id, state, recipe_id, cooked_servings, eaten_servings,
      leftover_storage, source_item_id, source_prep_id, source_slot_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, planId, day, mealId, state, ...values)
    return get(id)
  }

  function setState (id, state, cookedAt) {
    db.prepare('UPDATE slots SET state = ?, cooked_at = COALESCE(?, cooked_at) WHERE id = ?').run(state, cookedAt || null, id)
    return get(id)
  }

  return { listForPlan, get, getAt, assign, setState }
}

module.exports = { createSlotsRepo }
