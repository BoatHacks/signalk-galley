const { newId, bool } = require('./util')

function toObject (row) {
  return {
    id: row.id,
    ingredientId: row.ingredient_id,
    itemId: row.item_id,
    packSize: row.pack_size,
    preferred: row.preferred === 1,
    opened: row.opened === 1,
    sourceMappingId: row.source_mapping_id,
    basePrepId: row.base_prep_id,
    prepared: row.prepared === 1
  }
}

function createMappingsRepo (db) {
  function list () {
    return db.prepare('SELECT * FROM mappings ORDER BY created_at, id').all().map(toObject)
  }

  function listForIngredient (ingredientId) {
    return db.prepare('SELECT * FROM mappings WHERE ingredient_id = ? ORDER BY created_at, id').all(ingredientId).map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM mappings WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function create (data) {
    const id = data.id || newId()
    db.prepare(`INSERT INTO mappings (id, ingredient_id, item_id, pack_size, preferred, opened, source_mapping_id, base_prep_id, prepared)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, data.ingredientId, data.itemId, data.packSize, bool(data.preferred), bool(data.opened),
      data.sourceMappingId || null, data.basePrepId || null, bool(data.prepared)
    )
    return get(id)
  }

  function update (id, data) {
    const current = get(id)
    if (!current) return null
    const m = Object.assign({}, current, data)
    db.prepare('UPDATE mappings SET item_id = ?, pack_size = ?, preferred = ?, prepared = ? WHERE id = ?')
      .run(m.itemId, m.packSize, bool(m.preferred), bool(m.prepared), id)
    return get(id)
  }

  function remove (id) {
    return db.prepare('DELETE FROM mappings WHERE id = ?').run(id).changes > 0
  }

  return { list, listForIngredient, get, create, update, remove }
}

module.exports = { createMappingsRepo }
