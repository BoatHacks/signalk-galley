const { newId, bool, numOrNull, strOrNull } = require('./util')
const { runInTransaction } = require('../tx')

function createIngredientsRepo (db) {
  const children = [
    ['ingredient_aliases', 'alias', 'aliases'],
    ['ingredient_allergens', 'allergen', 'allergens'],
    ['ingredient_classes', 'food_class', 'foodClasses']
  ]

  function childValues (table, column, id) {
    return db.prepare(`SELECT ${column} AS v FROM ${table} WHERE ingredient_id = ? ORDER BY ${column}`).all(id).map(r => r.v)
  }

  function toObject (row) {
    const o = {
      id: row.id,
      name: row.name,
      category: row.category,
      untracked: row.untracked === 1,
      baseUnit: row.base_unit,
      storageClass: row.storage_class,
      openedShelfLifeDays: row.opened_shelf_life_days,
      openedStorageClass: row.opened_storage_class
    }
    for (const [table, column, key] of children) o[key] = childValues(table, column, row.id)
    return o
  }

  function writeChildren (id, data) {
    for (const [table, column, key] of children) {
      if (!Array.isArray(data[key])) continue
      db.prepare(`DELETE FROM ${table} WHERE ingredient_id = ?`).run(id)
      const ins = db.prepare(`INSERT OR IGNORE INTO ${table} (ingredient_id, ${column}) VALUES (?, ?)`)
      for (const v of data[key]) ins.run(id, v)
    }
  }

  function list () {
    return db.prepare('SELECT * FROM ingredients ORDER BY name').all().map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM ingredients WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function create (data) {
    const id = data.id || newId()
    runInTransaction(db, () => {
      db.prepare(`INSERT INTO ingredients
        (id, name, category, untracked, base_unit, storage_class, opened_shelf_life_days, opened_storage_class)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, data.name, data.category || 'other', bool(data.untracked), data.baseUnit,
        data.storageClass || 'ambient', numOrNull(data.openedShelfLifeDays), strOrNull(data.openedStorageClass)
      )
      writeChildren(id, data)
    })
    return get(id)
  }

  function update (id, data) {
    const current = get(id)
    if (!current) return null
    const merged = Object.assign({}, current, data)
    runInTransaction(db, () => {
      db.prepare(`UPDATE ingredients SET name = ?, category = ?, untracked = ?, base_unit = ?,
        storage_class = ?, opened_shelf_life_days = ?, opened_storage_class = ?, updated_at = datetime('now')
        WHERE id = ?`).run(
        merged.name, merged.category, bool(merged.untracked), merged.baseUnit, merged.storageClass,
        numOrNull(merged.openedShelfLifeDays), strOrNull(merged.openedStorageClass), id
      )
      writeChildren(id, data)
    })
    return get(id)
  }

  // Throws a SQLite constraint error if a recipe line still uses it.
  function remove (id) {
    return db.prepare('DELETE FROM ingredients WHERE id = ?').run(id).changes > 0
  }

  return { list, get, create, update, remove }
}

module.exports = { createIngredientsRepo }
