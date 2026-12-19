const { newId, numOrNull, strOrNull } = require('./util')

function toObject (row, items) {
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
    items: items || [],
    cookedAt: row.cooked_at
  }
}

function createSlotsRepo (db) {
  function itemRow (r) {
    return { itemId: r.item_id, name: r.item_name, quantity: r.quantity }
  }

  function itemsOf (slotId) {
    return db.prepare('SELECT * FROM slot_items WHERE slot_id = ? ORDER BY seq').all(slotId).map(itemRow)
  }

  function listForPlan (planId) {
    const bySlot = new Map()
    const rows = db.prepare(`SELECT si.* FROM slot_items si JOIN slots s ON s.id = si.slot_id
      WHERE s.plan_id = ? ORDER BY si.slot_id, si.seq`).all(planId)
    for (const r of rows) {
      if (!bySlot.has(r.slot_id)) bySlot.set(r.slot_id, [])
      bySlot.get(r.slot_id).push(itemRow(r))
    }
    return db.prepare('SELECT * FROM slots WHERE plan_id = ? ORDER BY day').all(planId)
      .map(row => toObject(row, bySlot.get(row.id)))
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM slots WHERE id = ?').get(id)
    return row ? toObject(row, itemsOf(row.id)) : null
  }

  function getAt (planId, day, mealId) {
    const row = db.prepare('SELECT * FROM slots WHERE plan_id = ? AND day = ? AND meal_id = ?').get(planId, day, mealId)
    return row ? toObject(row, itemsOf(row.id)) : null
  }

  function setItems (slotId, items) {
    db.prepare('DELETE FROM slot_items WHERE slot_id = ?').run(slotId)
    const ins = db.prepare('INSERT INTO slot_items (slot_id, seq, item_id, item_name, quantity) VALUES (?, ?, ?, ?, ?)')
    items.forEach((it, seq) => ins.run(slotId, seq, it.itemId, strOrNull(it.name), it.quantity))
  }

  // Assigns a slot. data is one of:
  //   { recipeId, cookedServings, eatenServings, leftoverStorage }
  //   { portionSource: { itemId | prepId | slotId }, eatenServings }
  //   { items: [{ itemId, name, quantity }] } (SPEC 2.2)
  //   null (clears the slot back to empty)
  // Runs in a savepoint, so it is atomic inside or outside a transaction.
  function assign (planId, day, mealId, data) {
    db.exec('SAVEPOINT slot_assign')
    try {
      const out = assignInner(planId, day, mealId, data)
      db.exec('RELEASE slot_assign')
      return out
    } catch (err) {
      db.exec('ROLLBACK TO slot_assign')
      db.exec('RELEASE slot_assign')
      throw err
    }
  }

  function assignInner (planId, day, mealId, data) {
    const d = data || {}
    const ps = d.portionSource || {}
    const items = !d.recipeId && !d.portionSource && Array.isArray(d.items) ? d.items : []
    let values
    if (d.recipeId) values = [d.recipeId, numOrNull(d.cookedServings), numOrNull(d.eatenServings), strOrNull(d.leftoverStorage), null, null, null]
    else if (d.portionSource) values = [null, null, numOrNull(d.eatenServings), null, strOrNull(ps.itemId), strOrNull(ps.prepId), strOrNull(ps.slotId)]
    else values = [null, null, null, null, null, null, null]
    const state = data && (d.recipeId || d.portionSource || items.length) ? 'planned' : 'empty'
    const existing = getAt(planId, day, mealId)
    let id
    // SPEC 3.3: a slot that gets a different recipe leaves its base prep sessions.
    if (existing && existing.recipeId !== (d.recipeId || null)) {
      db.prepare('DELETE FROM base_prep_slots WHERE slot_id = ?').run(existing.id)
    }
    if (existing) {
      id = existing.id
      db.prepare(`UPDATE slots SET state = ?, recipe_id = ?, cooked_servings = ?, eaten_servings = ?, leftover_storage = ?,
        source_item_id = ?, source_prep_id = ?, source_slot_id = ? WHERE id = ?`).run(state, ...values, id)
    } else {
      id = newId()
      db.prepare(`INSERT INTO slots (id, plan_id, day, meal_id, state, recipe_id, cooked_servings, eaten_servings,
        leftover_storage, source_item_id, source_prep_id, source_slot_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, planId, day, mealId, state, ...values)
    }
    setItems(id, items)
    return get(id)
  }

  // Moves slot `a` to the day and meal of slot `b`, or swaps the two when `b`
  // holds anything. Rows keep their ids, so leftover sources and base prep
  // sessions follow the food. An empty `b` row is deleted.
  function swapPositions (a, b, to) {
    if (b && b.state === 'empty') db.prepare('DELETE FROM slots WHERE id = ?').run(b.id)
    else if (b) db.prepare('UPDATE slots SET day = -1 WHERE id = ?').run(b.id)
    const set = db.prepare('UPDATE slots SET day = ?, meal_id = ? WHERE id = ?')
    const aFrom = { day: a.day, mealId: a.mealId }
    set.run(to.day, to.mealId, a.id)
    if (b && b.state !== 'empty') set.run(aFrom.day, aFrom.mealId, b.id)
    return { moved: get(a.id), other: b && b.state !== 'empty' ? get(b.id) : null }
  }

  function setState (id, state, cookedAt) {
    db.prepare('UPDATE slots SET state = ?, cooked_at = COALESCE(?, cooked_at) WHERE id = ?').run(state, cookedAt || null, id)
    return get(id)
  }

  return { listForPlan, get, getAt, assign, setState, swapPositions }
}

module.exports = { createSlotsRepo }
