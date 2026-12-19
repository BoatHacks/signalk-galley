// Seeds bundled data (ARCHITECTURE.md 2.7) on every start: entries carry
// stable ids, missing ids are inserted, existing rows are left alone so user
// edits survive.
const fs = require('fs')
const path = require('path')
const { runInTransaction } = require('./tx')

const DATA_DIR = path.join(__dirname, '..', 'data')

function readJson (file) {
  const p = path.join(DATA_DIR, file)
  if (!fs.existsSync(p)) return null
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

// data (optional) overrides the bundled files:
// { ingredients: [...], recipes: [...] }. Returns the number of rows inserted.
function seedBundledData (db, data) {
  const d = data || {}
  const ingredients = d.ingredients || ((readJson('ingredients.odbl.json') || {}).ingredients) || []
  const recipes = d.recipes || ((readJson('starter-recipes.json') || {}).recipes) || []
  const inserted = { ingredients: 0, recipes: 0 }
  runInTransaction(db, () => {
    for (const ing of ingredients) {
      if (db.prepare('SELECT 1 FROM ingredients WHERE id = ?').get(ing.id)) {
        // Bundled aliases and piece weights added by a later release reach installed ingredients.
        for (const a of ing.aliases || []) db.prepare('INSERT OR IGNORE INTO ingredient_aliases (ingredient_id, alias) VALUES (?, ?)').run(ing.id, a)
        if (ing.pieceWeight != null) db.prepare('UPDATE ingredients SET piece_weight = ? WHERE id = ? AND piece_weight IS NULL').run(ing.pieceWeight, ing.id)
        continue
      }
      insertIngredient(db, ing)
      inserted.ingredients++
    }
    for (const r of recipes) {
      if (db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(r.id)) continue
      // A starter recipe whose ingredient the user deleted is skipped.
      const missing = r.lines.some(l => !db.prepare('SELECT 1 FROM ingredients WHERE id = ?').get(l.ingredientId))
      if (missing) continue
      insertRecipe(db, r)
      inserted.recipes++
    }
  })
  return inserted

  function insertIngredient (db, ing) {
    db.prepare(`INSERT INTO ingredients
      (id, name, category, untracked, base_unit, storage_class, opened_shelf_life_days, opened_storage_class,
       base_prep_label, base_prep_ref_amount, base_prep_active_minutes, base_prep_cook_minutes, base_prep_chilled_days, base_prep_frozen_days, piece_weight)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      ing.id, ing.name, ing.category, ing.untracked ? 1 : 0, ing.baseUnit, ing.storageClass,
      ing.openedShelfLifeDays == null ? null : ing.openedShelfLifeDays, ing.openedStorageClass || null,
      ...basePrepValues(ing.basePrep), ing.pieceWeight == null ? null : ing.pieceWeight
    )
    for (const a of ing.aliases || []) db.prepare('INSERT OR IGNORE INTO ingredient_aliases (ingredient_id, alias) VALUES (?, ?)').run(ing.id, a)
    for (const a of ing.allergens || []) db.prepare('INSERT OR IGNORE INTO ingredient_allergens (ingredient_id, allergen) VALUES (?, ?)').run(ing.id, a)
    for (const c of ing.foodClasses || []) db.prepare('INSERT OR IGNORE INTO ingredient_classes (ingredient_id, food_class) VALUES (?, ?)').run(ing.id, c)
  }

  function insertRecipe (db, r) {
    // repos.recipes.create opens its own transaction, and node:sqlite
    // refuses a nested BEGIN, so the rows are written here directly.
    const p = r.provenance || {}
    db.prepare(`INSERT INTO recipes
      (id, name, yield, prep_minutes, cook_minutes, reheat_minutes, chilled_shelf_life_days, frozen_shelf_life_days,
       steps, heavy_weather, source_url, provenance_source, license, attribution, ai_generated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'starter', ?, ?, ?)`).run(
      r.id, r.name, r.yield, r.prepMinutes == null ? null : r.prepMinutes, r.cookMinutes == null ? null : r.cookMinutes,
      r.reheatMinutes == null ? null : r.reheatMinutes,
      r.chilledShelfLifeDays == null ? null : r.chilledShelfLifeDays,
      r.frozenShelfLifeDays == null ? null : r.frozenShelfLifeDays,
      r.steps || '', r.heavyWeather ? 1 : 0, null, p.license || null, p.attribution || null, p.aiGenerated ? 1 : 0
    )
    r.lines.forEach((l, i) => {
      db.prepare('INSERT INTO recipe_lines (id, recipe_id, position, ingredient_id, amount, note) VALUES (?, ?, ?, ?, ?, ?)')
        .run(r.id + ':' + i, r.id, i, l.ingredientId, l.amount == null ? null : l.amount, l.note || null)
    })
    for (const t of r.tags || []) db.prepare('INSERT OR IGNORE INTO recipe_tags (recipe_id, tag) VALUES (?, ?)').run(r.id, t)
  }
}

function basePrepValues (bp) {
  if (!bp || !bp.label) return [null, null, null, null, null, null]
  const n = v => (v == null ? null : v)
  return [bp.label, n(bp.refAmount), n(bp.activeMinutes), n(bp.cookMinutes), n(bp.chilledShelfLifeDays), n(bp.frozenShelfLifeDays)]
}

module.exports = { seedBundledData }
