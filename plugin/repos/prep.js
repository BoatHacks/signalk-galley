const { newId } = require('./util')

function toObject (row) {
  return {
    id: row.id,
    planId: row.plan_id,
    day: row.day,
    recipeId: row.recipe_id,
    servings: row.servings,
    storage: row.storage,
    state: row.state,
    cookedAt: row.cooked_at
  }
}

function createPrepRepo (db) {
  function listForPlan (planId) {
    return db.prepare('SELECT * FROM prep_sessions WHERE plan_id = ? ORDER BY day, created_at').all(planId).map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM prep_sessions WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function create (planId, data) {
    const id = data.id || newId()
    db.prepare('INSERT INTO prep_sessions (id, plan_id, day, recipe_id, servings, storage) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, planId, data.day, data.recipeId, data.servings, data.storage)
    return get(id)
  }

  function update (id, data) {
    const current = get(id)
    if (!current) return null
    const p = Object.assign({}, current, data)
    db.prepare('UPDATE prep_sessions SET day = ?, recipe_id = ?, servings = ?, storage = ? WHERE id = ?')
      .run(p.day, p.recipeId, p.servings, p.storage, id)
    return get(id)
  }

  function setState (id, state, cookedAt) {
    db.prepare('UPDATE prep_sessions SET state = ?, cooked_at = COALESCE(?, cooked_at) WHERE id = ?').run(state, cookedAt || null, id)
    return get(id)
  }

  function remove (id) {
    return db.prepare('DELETE FROM prep_sessions WHERE id = ?').run(id).changes > 0
  }

  return { listForPlan, get, create, update, setState, remove }
}

module.exports = { createPrepRepo }
