const { newId } = require('./util')
const { runInTransaction } = require('../tx')

function createCrewRepo (db) {
  function toObject (row) {
    return {
      id: row.id,
      name: row.name,
      dietTags: db.prepare('SELECT diet_tag AS v FROM crew_diet_tags WHERE crew_id = ? ORDER BY diet_tag').all(row.id).map(r => r.v),
      allergens: db.prepare('SELECT allergen AS v FROM crew_allergens WHERE crew_id = ? ORDER BY allergen').all(row.id).map(r => r.v),
      dislikes: db.prepare('SELECT ingredient_id AS v FROM crew_dislikes WHERE crew_id = ? ORDER BY ingredient_id').all(row.id).map(r => r.v)
    }
  }

  function writeChildren (id, data) {
    if (Array.isArray(data.dietTags)) {
      db.prepare('DELETE FROM crew_diet_tags WHERE crew_id = ?').run(id)
      const ins = db.prepare('INSERT OR IGNORE INTO crew_diet_tags (crew_id, diet_tag) VALUES (?, ?)')
      for (const t of data.dietTags) ins.run(id, t)
    }
    if (Array.isArray(data.allergens)) {
      db.prepare('DELETE FROM crew_allergens WHERE crew_id = ?').run(id)
      const ins = db.prepare('INSERT OR IGNORE INTO crew_allergens (crew_id, allergen) VALUES (?, ?)')
      for (const a of data.allergens) ins.run(id, a)
    }
    if (Array.isArray(data.dislikes)) {
      db.prepare('DELETE FROM crew_dislikes WHERE crew_id = ?').run(id)
      const ins = db.prepare('INSERT OR IGNORE INTO crew_dislikes (crew_id, ingredient_id) VALUES (?, ?)')
      for (const i of data.dislikes) ins.run(id, i)
    }
  }

  function list () {
    return db.prepare('SELECT * FROM crew ORDER BY name').all().map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM crew WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function create (data) {
    const id = data.id || newId()
    runInTransaction(db, () => {
      db.prepare('INSERT INTO crew (id, name) VALUES (?, ?)').run(id, data.name)
      writeChildren(id, data)
    })
    return get(id)
  }

  function update (id, data) {
    if (!get(id)) return null
    runInTransaction(db, () => {
      if (typeof data.name === 'string') db.prepare('UPDATE crew SET name = ? WHERE id = ?').run(data.name, id)
      writeChildren(id, data)
    })
    return get(id)
  }

  function remove (id) {
    return db.prepare('DELETE FROM crew WHERE id = ?').run(id).changes > 0
  }

  return { list, get, create, update, remove }
}

module.exports = { createCrewRepo }
