const { newId, bool, numOrNull, strOrNull } = require('./util')
const { runInTransaction } = require('../tx')

const PROVENANCE_DB = { own: 'own', importedUrl: 'imported_url', importedFile: 'imported_file', starter: 'starter' }
const PROVENANCE_API = { own: 'own', imported_url: 'importedUrl', imported_file: 'importedFile', starter: 'starter' }

function createRecipesRepo (db) {
  function lines (recipeId) {
    return db.prepare('SELECT ingredient_id, amount, note FROM recipe_lines WHERE recipe_id = ? ORDER BY position')
      .all(recipeId)
      .map(r => ({ ingredientId: r.ingredient_id, amount: r.amount, note: r.note }))
  }

  function unresolvedLines (recipeId) {
    return db.prepare('SELECT text FROM recipe_unresolved_lines WHERE recipe_id = ? ORDER BY position')
      .all(recipeId).map(r => r.text)
  }

  function tags (recipeId) {
    return db.prepare('SELECT tag FROM recipe_tags WHERE recipe_id = ? ORDER BY tag').all(recipeId).map(r => r.tag)
  }

  function toObject (row) {
    return {
      id: row.id,
      name: row.name,
      yield: row.yield,
      prepMinutes: row.prep_minutes,
      cookMinutes: row.cook_minutes,
      reheatMinutes: row.reheat_minutes,
      chilledShelfLifeDays: row.chilled_shelf_life_days,
      frozenShelfLifeDays: row.frozen_shelf_life_days,
      steps: row.steps,
      heavyWeather: row.heavy_weather === 1,
      favourite: row.favourite === 1,
      rating: row.rating,
      lastCookedAt: row.last_cooked_at,
      tags: tags(row.id),
      sourceUrl: row.source_url,
      provenance: {
        source: PROVENANCE_API[row.provenance_source],
        license: row.license,
        attribution: row.attribution,
        aiGenerated: row.ai_generated === 1
      },
      lines: lines(row.id),
      unresolvedLines: unresolvedLines(row.id)
    }
  }

  function writeLines (id, data) {
    if (Array.isArray(data.tags)) {
      db.prepare('DELETE FROM recipe_tags WHERE recipe_id = ?').run(id)
      const ins = db.prepare('INSERT OR IGNORE INTO recipe_tags (recipe_id, tag) VALUES (?, ?)')
      for (const t of data.tags) {
        if (typeof t === 'string' && t.trim()) ins.run(id, t.trim())
      }
    }
    if (Array.isArray(data.lines)) {
      db.prepare('DELETE FROM recipe_lines WHERE recipe_id = ?').run(id)
      const ins = db.prepare('INSERT INTO recipe_lines (id, recipe_id, position, ingredient_id, amount, note) VALUES (?, ?, ?, ?, ?, ?)')
      data.lines.forEach((l, i) => ins.run(newId(), id, i, l.ingredientId, numOrNull(l.amount), strOrNull(l.note)))
    }
    if (Array.isArray(data.unresolvedLines)) {
      db.prepare('DELETE FROM recipe_unresolved_lines WHERE recipe_id = ?').run(id)
      const ins = db.prepare('INSERT INTO recipe_unresolved_lines (id, recipe_id, position, text) VALUES (?, ?, ?, ?)')
      data.unresolvedLines.forEach((t, i) => ins.run(newId(), id, i, t))
    }
  }

  // Filters: q (substring of the name or an ingredient name or alias, case-insensitive), tag (exact), heavyWeather
  // (true only).
  // The noFridge filter needs ingredient storage classes and is applied by
  // the caller.
  function list (filters) {
    const f = filters || {}
    const where = []
    const params = []
    if (f.q) {
      where.push("(name LIKE ? ESCAPE '\\' OR id IN (SELECT l.recipe_id FROM recipe_lines l JOIN ingredients i ON i.id = l.ingredient_id WHERE i.name LIKE ? ESCAPE '\\' OR i.id IN (SELECT ingredient_id FROM ingredient_aliases WHERE alias LIKE ? ESCAPE '\\')))")
      const like = '%' + String(f.q).replace(/[\\%_]/g, c => '\\' + c) + '%'
      params.push(like, like, like)
    }
    if (f.tag) {
      where.push('id IN (SELECT recipe_id FROM recipe_tags WHERE tag = ?)')
      params.push(String(f.tag))
    }
    if (f.heavyWeather) where.push('heavy_weather = 1')
    const sql = 'SELECT * FROM recipes' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY name'
    return db.prepare(sql).all(...params).map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function columns (r) {
    const p = r.provenance || {}
    return [
      r.name, r.yield, numOrNull(r.prepMinutes), numOrNull(r.cookMinutes), numOrNull(r.reheatMinutes),
      numOrNull(r.chilledShelfLifeDays), numOrNull(r.frozenShelfLifeDays), r.steps || '', bool(r.heavyWeather),
      strOrNull(r.sourceUrl), PROVENANCE_DB[p.source] || 'own', strOrNull(p.license), strOrNull(p.attribution),
      bool(p.aiGenerated)
    ]
  }

  function create (data) {
    const id = data.id || newId()
    runInTransaction(db, () => {
      db.prepare(`INSERT INTO recipes
        (name, yield, prep_minutes, cook_minutes, reheat_minutes, chilled_shelf_life_days, frozen_shelf_life_days,
         steps, heavy_weather, source_url, provenance_source, license, attribution, ai_generated, id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...columns(data), id)
      writeLines(id, data)
      setMarks(id, data)
    })
    return get(id)
  }

  function update (id, data) {
    const current = get(id)
    if (!current) return null
    const merged = Object.assign({}, current, data)
    runInTransaction(db, () => {
      db.prepare(`UPDATE recipes SET name = ?, yield = ?, prep_minutes = ?, cook_minutes = ?, reheat_minutes = ?,
        chilled_shelf_life_days = ?, frozen_shelf_life_days = ?, steps = ?, heavy_weather = ?, source_url = ?,
        provenance_source = ?, license = ?, attribution = ?, ai_generated = ?, updated_at = datetime('now')
        WHERE id = ?`).run(...columns(merged), id)
      writeLines(id, data)
      setMarks(id, data)
    })
    return get(id)
  }

  // Favourite flag and rating (null clears it). Both are kept out of columns()
  // so a recipe import or edit that omits them leaves them alone.
  function setMarks (id, data) {
    if (data.favourite !== undefined) db.prepare('UPDATE recipes SET favourite = ? WHERE id = ?').run(bool(data.favourite), id)
    if (data.rating !== undefined) db.prepare('UPDATE recipes SET rating = ? WHERE id = ?').run(numOrNull(data.rating), id)
  }

  function markCooked (id, date) {
    db.prepare('UPDATE recipes SET last_cooked_at = ? WHERE id = ?').run(date, id)
  }

  // Throws a SQLite constraint error if a slot or prep session uses it.
  function remove (id) {
    return db.prepare('DELETE FROM recipes WHERE id = ?').run(id).changes > 0
  }

  return { list, get, create, update, remove, markCooked }
}

module.exports = { createRecipesRepo }
