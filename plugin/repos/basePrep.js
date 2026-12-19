// Base prep sessions (SPEC 2.19) and the slots each one serves.
const { newId } = require('./util')
const { runInTransaction } = require('../tx')

function createBasePrepRepo (db) {
  function slotIds (id) {
    return db.prepare(`SELECT b.slot_id FROM base_prep_slots b JOIN slots s ON s.id = b.slot_id
      WHERE b.base_prep_id = ? ORDER BY s.day, s.meal_id`).all(id).map(r => r.slot_id)
  }

  function toObject (row) {
    return {
      id: row.id,
      planId: row.plan_id,
      day: row.day,
      ingredientId: row.ingredient_id,
      amount: row.amount,
      stockAmount: row.stock_amount,
      storage: row.storage,
      state: row.state,
      cookedAt: row.cooked_at,
      slotIds: slotIds(row.id)
    }
  }

  function listForPlan (planId) {
    return db.prepare('SELECT * FROM base_prep WHERE plan_id = ? ORDER BY day, created_at').all(planId).map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM base_prep WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function writeSlots (id, ids) {
    db.prepare('DELETE FROM base_prep_slots WHERE base_prep_id = ?').run(id)
    const ins = db.prepare('INSERT OR IGNORE INTO base_prep_slots (base_prep_id, slot_id) VALUES (?, ?)')
    for (const s of ids) ins.run(id, s)
  }

  // Callers inside a transaction pass inTx so no nested BEGIN is opened.
  function create (planId, data, inTx) {
    const id = data.id || newId()
    const write = () => {
      db.prepare('INSERT INTO base_prep (id, plan_id, day, ingredient_id, amount, stock_amount, storage) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, planId, data.day, data.ingredientId, data.amount, data.stockAmount || 0, data.storage)
      writeSlots(id, data.slotIds || [])
    }
    if (inTx) write()
    else runInTransaction(db, write)
    return get(id)
  }

  function update (id, data) {
    const current = get(id)
    if (!current) return null
    const p = Object.assign({}, current, data)
    runInTransaction(db, () => {
      db.prepare('UPDATE base_prep SET day = ?, ingredient_id = ?, amount = ?, stock_amount = ?, storage = ? WHERE id = ?')
        .run(p.day, p.ingredientId, p.amount, p.stockAmount || 0, p.storage, id)
      if (Array.isArray(data.slotIds)) writeSlots(id, data.slotIds)
    })
    return get(id)
  }

  function setState (id, state, cookedAt) {
    db.prepare('UPDATE base_prep SET state = ?, cooked_at = COALESCE(?, cooked_at) WHERE id = ?').run(state, cookedAt || null, id)
    return get(id)
  }

  function remove (id) {
    return db.prepare('DELETE FROM base_prep WHERE id = ?').run(id).changes > 0
  }

  return { listForPlan, get, create, update, setState, remove }
}

module.exports = { createBasePrepRepo }
