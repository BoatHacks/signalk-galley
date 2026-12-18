function toObject (row) {
  return {
    itemId: row.item_id,
    recipeId: row.recipe_id,
    recipeName: row.recipe_name,
    createdByPrepId: row.created_by_prep_id,
    createdBySlotId: row.created_by_slot_id,
    storage: row.storage,
    cookDate: row.cook_date
  }
}

function createPortionsRepo (db) {
  function list () {
    return db.prepare('SELECT * FROM portions ORDER BY cook_date, item_id').all().map(toObject)
  }

  function get (itemId) {
    const row = db.prepare('SELECT * FROM portions WHERE item_id = ?').get(itemId)
    return row ? toObject(row) : null
  }

  function create (data) {
    db.prepare(`INSERT INTO portions (item_id, recipe_id, recipe_name, created_by_prep_id, created_by_slot_id, storage, cook_date)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      data.itemId, data.recipeId, data.recipeName, data.createdByPrepId || null,
      data.createdBySlotId || null, data.storage, data.cookDate
    )
    return get(data.itemId)
  }

  function remove (itemId) {
    return db.prepare('DELETE FROM portions WHERE item_id = ?').run(itemId).changes > 0
  }

  return { list, get, create, remove }
}

module.exports = { createPortionsRepo }
