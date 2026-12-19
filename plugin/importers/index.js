// Detects the format of an imported file and turns it into recipes
// (SPEC 5, ARCHITECTURE.md 2.6).
const { isZip, readZip } = require('./zip')
const { isMealie, fromMealie } = require('./mealie')
const { isTandoor, fromTandoor } = require('./tandoor')
const { isGalleyJson } = require('./galleyJson')
const { parseHtml, findRecipe, fromRecipe, importUrl } = require('./schemaOrg')
const { resolveLines } = require('./ingredientLine')
const { checkDepth } = require('./common')
const { runInTransaction } = require('../tx')
const { newId } = require('../repos/util')

const MAX_DEPTH = 64

function parseJson (text) {
  const obj = JSON.parse(text)
  checkDepth(obj, MAX_DEPTH)
  return obj
}

// Drafts from one JSON value: Mealie, Tandoor, schema.org JSON-LD, or a list
// of any of them.
function draftsFromJson (obj) {
  if (Array.isArray(obj)) return obj.flatMap(draftsFromJson)
  if (isTandoor(obj)) return [fromTandoor(obj)]
  if (isMealie(obj)) return [fromMealie(obj)]
  const r = findRecipe(obj)
  if (r) return [fromRecipe(r, null)]
  return []
}

function draftsFromZip (buf, depth) {
  const drafts = []
  for (const e of readZip(buf)) {
    if (isZip(e.data) && depth < 2) {
      drafts.push(...draftsFromZip(e.data, depth + 1)) // Tandoor: a ZIP of per-recipe ZIPs
    } else if (/\.json$/i.test(e.name)) {
      let obj
      try {
        obj = parseJson(e.data.toString('utf8'))
      } catch (err) {
        continue
      }
      drafts.push(...draftsFromJson(obj))
    }
  }
  return drafts
}

// body: Buffer (raw upload) or an already parsed JSON value. Returns
// { kind: 'galley', data } or { kind: 'drafts', format, drafts }.
function detect (body) {
  if (Buffer.isBuffer(body)) {
    if (isZip(body)) return { kind: 'drafts', format: 'zip', drafts: draftsFromZip(body, 0) }
    const text = body.toString('utf8').replace(/^\uFEFF/, '')
    const trimmed = text.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) return detect(parseJson(trimmed))
    if (/<html|<script/i.test(trimmed)) {
      const d = parseHtml(trimmed, null)
      return { kind: 'drafts', format: 'html', drafts: d ? [d] : [] }
    }
    throw new Error('unrecognised file: expected JSON, a ZIP export or an HTML page')
  }
  if (isGalleyJson(body)) return { kind: 'galley', data: body }
  return { kind: 'drafts', format: 'json', drafts: draftsFromJson(body) }
}

// Creates recipes from drafts, resolving ingredient lines against the
// catalog. source: 'importedUrl' or 'importedFile'.
function saveDrafts (db, repos, drafts, source) {
  const ingredients = repos.ingredients.list()
  const created = []
  for (const d of drafts) {
    if (!d.name) continue
    const { lines, unresolvedLines } = resolveLines(d.ingredientTexts, ingredients)
    const r = repos.recipes.create({
      name: d.name,
      yield: d.yield,
      prepMinutes: d.prepMinutes,
      cookMinutes: d.cookMinutes,
      steps: d.steps,
      sourceUrl: d.sourceUrl,
      tags: d.tags,
      lines,
      unresolvedLines,
      provenance: { source, license: d.license, attribution: d.attribution, aiGenerated: false }
    })
    created.push({ id: r.id, name: r.name, lines: lines.length, unresolved: unresolvedLines.length })
  }
  return created
}

// Imports signalk-galley JSON: missing ingredients are created with their
// exported ids; a recipe whose id exists gets a new id. Lines whose
// ingredient is neither in the catalog nor in the file become unresolved.
function saveGalley (db, repos, data) {
  const created = []
  runInTransaction(db, () => {
    for (const ing of data.ingredients || []) {
      if (!ing || !ing.id || db.prepare('SELECT 1 FROM ingredients WHERE id = ?').get(ing.id)) continue
      insertIngredient(db, ing)
    }
  })
  for (const r of data.recipes) {
    if (!r || typeof r.name !== 'string' || !(r.yield > 0)) continue
    const lines = []
    const unresolvedLines = Array.isArray(r.unresolvedLines) ? r.unresolvedLines.filter(t => typeof t === 'string') : []
    for (const l of Array.isArray(r.lines) ? r.lines : []) {
      if (l && repos.ingredients.get(l.ingredientId)) {
        lines.push({ ingredientId: l.ingredientId, amount: typeof l.amount === 'number' ? l.amount : null, note: l.note || null })
      } else if (l) {
        unresolvedLines.push(l.note || `${l.amount || ''} ${l.ingredientId}`.trim())
      }
    }
    const id = r.id && !repos.recipes.get(r.id) ? r.id : newId()
    const p = r.provenance || {}
    const saved = repos.recipes.create({
      id,
      name: r.name,
      yield: r.yield,
      prepMinutes: r.prepMinutes,
      cookMinutes: r.cookMinutes,
      reheatMinutes: r.reheatMinutes,
      chilledShelfLifeDays: r.chilledShelfLifeDays,
      frozenShelfLifeDays: r.frozenShelfLifeDays,
      steps: typeof r.steps === 'string' ? r.steps : '',
      heavyWeather: Boolean(r.heavyWeather),
      tags: Array.isArray(r.tags) ? r.tags.filter(t => typeof t === 'string') : [],
      sourceUrl: typeof r.sourceUrl === 'string' ? r.sourceUrl : null,
      lines,
      unresolvedLines,
      provenance: {
        source: ['own', 'importedUrl', 'importedFile', 'starter'].includes(p.source) ? p.source : 'importedFile',
        license: p.license || null,
        attribution: p.attribution || null,
        aiGenerated: Boolean(p.aiGenerated)
      }
    })
    created.push({ id: saved.id, name: saved.name, lines: lines.length, unresolved: unresolvedLines.length })
  }
  return created
}

function insertIngredient (db, ing) {
  const units = ['g', 'ml', 'pc']
  const storage = ['ambient', 'chilled', 'frozen']
  db.prepare(`INSERT INTO ingredients
    (id, name, category, untracked, base_unit, storage_class, opened_shelf_life_days, opened_storage_class, piece_weight)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    String(ing.id), String(ing.name || ing.id), typeof ing.category === 'string' ? ing.category : 'other',
    ing.untracked ? 1 : 0, units.includes(ing.baseUnit) ? ing.baseUnit : 'g',
    storage.includes(ing.storageClass) ? ing.storageClass : 'ambient',
    Number.isInteger(ing.openedShelfLifeDays) && ing.openedShelfLifeDays >= 0 ? ing.openedShelfLifeDays : null,
    storage.includes(ing.openedStorageClass) ? ing.openedStorageClass : null,
    typeof ing.pieceWeight === 'number' && ing.pieceWeight > 0 ? ing.pieceWeight : null
  )
  const ins = (table, col, values) => {
    for (const v of Array.isArray(values) ? values : []) {
      if (typeof v === 'string') db.prepare(`INSERT OR IGNORE INTO ${table} (ingredient_id, ${col}) VALUES (?, ?)`).run(ing.id, v)
    }
  }
  ins('ingredient_aliases', 'alias', ing.aliases)
  ins('ingredient_allergens', 'allergen', ing.allergens)
  ins('ingredient_classes', 'food_class', ing.foodClasses)
}

module.exports = { detect, saveDrafts, saveGalley, importUrl, draftsFromJson }
