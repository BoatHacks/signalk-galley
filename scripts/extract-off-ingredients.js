#!/usr/bin/env node
// Development script (not published): builds data/ingredients.odbl.json from
// a local copy of the Open Food Facts ingredients taxonomy and the hand-kept
// fields in scripts/catalog-source.json (ARCHITECTURE.md 2.7).
//
//   node scripts/extract-off-ingredients.js <ingredients.txt> [--check]
//
// From the taxonomy it takes each entry's English names (first one is the
// id, the rest become aliases), `allergens` and `vegan`/`vegetarian`
// properties, following parent entries when the entry has none. Everything
// else (name shown, dropped aliases, category, base unit, storage, food classes, untracked,
// opened shelf life) comes from catalog-source.json. Warnings go to stderr:
// a taxonomy allergen missing from the source's expectations, or an entry
// marked non-vegetarian/non-vegan without a matching food class.
// --check compares the result with the committed data file instead of
// writing it.
const fs = require('fs')
const path = require('path')

const OFF_ALLERGENS = {
  'en:gluten': 'gluten',
  'en:crustaceans': 'crustaceans',
  'en:eggs': 'eggs',
  'en:fish': 'fish',
  'en:peanuts': 'peanuts',
  'en:soybeans': 'soybeans',
  'en:milk': 'milk',
  'en:nuts': 'nuts',
  'en:celery': 'celery',
  'en:mustard': 'mustard',
  'en:sesame-seeds': 'sesame',
  'en:sulphur-dioxide-and-sulphites': 'sulphites',
  'en:lupin': 'lupin',
  'en:molluscs': 'molluscs'
}

const NON_VEGETARIAN = ['meat', 'poultry', 'pork', 'fish', 'shellfish', 'gelatin']
const NON_VEGAN = NON_VEGETARIAN.concat(['dairy', 'egg', 'honey'])

function offId (name) {
  return 'en:' + name.trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

// Parses the taxonomy into a Map of id -> { names, parents, props }.
function parseTaxonomy (text) {
  const entries = new Map()
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'))
    const enLine = lines.find(l => l.startsWith('en:') && l.charAt(3) === ' ')
    if (!enLine) continue
    const names = enLine.slice(4).split(',').map(s => s.trim()).filter(Boolean)
    if (!names.length) continue
    const entry = { names, parents: [], props: {} }
    for (const l of lines) {
      if (l.startsWith('<')) {
        // "< en: dairy" or "< en:dairy"
        const m = /^<\s*([a-z]{2}):\s*(.+)$/.exec(l)
        if (m && m[1] === 'en') entry.parents.push(offId(m[2]))
        continue
      }
      const m = /^([a-z_]+):en:\s*(.*)$/.exec(l)
      if (m) entry.props[m[1]] = m[2].trim()
    }
    entries.set(offId(names[0]), entry)
  }
  return entries
}

// Property of an entry, or of its nearest parent that has it.
function inherited (entries, id, prop, seen) {
  const visited = seen || new Set()
  if (visited.has(id)) return undefined
  visited.add(id)
  const e = entries.get(id)
  if (!e) return undefined
  if (e.props[prop] !== undefined) return e.props[prop]
  for (const p of e.parents) {
    const v = inherited(entries, p, prop, visited)
    if (v !== undefined) return v
  }
  return undefined
}

function build (entries, source, warn) {
  const out = []
  for (const s of source) {
    const e = entries.get(s.offId)
    if (!e) {
      warn(`${s.offId}: not in the taxonomy`)
      continue
    }
    const offAllergens = (inherited(entries, s.offId, 'allergens') || '')
      .split(',').map(a => a.trim()).filter(Boolean)
      .map(a => OFF_ALLERGENS[a] || null)
    const allergens = Array.from(new Set(offAllergens.filter(Boolean).concat(s.extraAllergens || []))).sort()
    for (const a of offAllergens.filter(Boolean)) {
      if (!(s.expectAllergens || []).includes(a)) warn(`${s.offId}: taxonomy allergen ${a} not in expectAllergens`)
    }
    for (const a of s.expectAllergens || []) {
      if (!allergens.includes(a)) warn(`${s.offId}: expected allergen ${a} missing`)
    }
    const classes = s.foodClasses || []
    const vegetarian = inherited(entries, s.offId, 'vegetarian')
    const vegan = inherited(entries, s.offId, 'vegan')
    if (vegetarian === 'no' && !classes.some(c => NON_VEGETARIAN.includes(c))) warn(`${s.offId}: vegetarian:no but no matching food class`)
    if (vegan === 'no' && !classes.some(c => NON_VEGAN.includes(c))) warn(`${s.offId}: vegan:no but no matching food class`)
    if (vegan === 'yes' && classes.some(c => NON_VEGAN.includes(c))) warn(`${s.offId}: vegan:yes but food classes ${classes.join(', ')}`)
    const drop = new Set((s.dropAliases || []).map(a => a.toLowerCase()))
    const aliases = e.names.map(n => n.toLowerCase()).filter(n => n !== s.name.toLowerCase() && !drop.has(n))
    out.push({
      id: 'off:' + s.offId,
      name: s.name,
      aliases: Array.from(new Set(aliases.concat(s.aliases || []))),
      category: s.category,
      untracked: Boolean(s.untracked),
      baseUnit: s.baseUnit,
      storageClass: s.storageClass || 'ambient',
      openedShelfLifeDays: s.openedShelfLifeDays == null ? null : s.openedShelfLifeDays,
      openedStorageClass: s.openedStorageClass || null,
      allergens,
      foodClasses: classes.slice().sort(),
      off: { vegan: vegan || null, vegetarian: vegetarian || null },
      ...(s.basePrep ? { basePrep: s.basePrep } : {}),
      ...(s.pieceWeight ? { pieceWeight: s.pieceWeight } : {})
    })
  }
  return out
}

function main () {
  const args = process.argv.slice(2)
  const taxonomyPath = args.find(a => !a.startsWith('--'))
  if (!taxonomyPath) {
    console.error('usage: node scripts/extract-off-ingredients.js <ingredients.txt> [--check]')
    process.exit(2)
  }
  const root = path.join(__dirname, '..')
  const source = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog-source.json'), 'utf8'))
  const entries = parseTaxonomy(fs.readFileSync(taxonomyPath, 'utf8'))
  let warnings = 0
  const result = build(entries, source.ingredients, msg => { warnings++; console.error('warning: ' + msg) })
  const json = JSON.stringify({ source: source.taxonomy, ingredients: result }, null, 2) + '\n'
  const target = path.join(root, 'data', 'ingredients.odbl.json')
  if (args.includes('--check')) {
    const same = fs.existsSync(target) && fs.readFileSync(target, 'utf8') === json
    console.error(same ? 'data/ingredients.odbl.json is up to date' : 'data/ingredients.odbl.json differs')
    process.exit(same ? 0 : 1)
  }
  fs.writeFileSync(target, json)
  console.error(`wrote ${result.length} ingredients, ${warnings} warnings`)
}

if (require.main === module) main()

module.exports = { parseTaxonomy, build, offId, inherited }
