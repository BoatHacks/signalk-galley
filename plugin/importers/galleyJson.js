// signalk-galley's own export: recipes with their lines, tags and
// provenance, plus the ingredients they use. Mappings are left out because
// stowage-mgmt item ids are local to one server (ARCHITECTURE.md 2.6).
const FORMAT = 'signalk-galley'
const VERSION = 1

function isGalleyJson (obj) {
  return Boolean(obj && obj.format === FORMAT && Array.isArray(obj.recipes))
}

function exportData (recipes, ingredients) {
  const used = new Set()
  for (const r of recipes) for (const l of r.lines) used.add(l.ingredientId)
  return {
    format: FORMAT,
    version: VERSION,
    ingredients: ingredients.filter(i => used.has(i.id)).map(i => ({
      id: i.id,
      name: i.name,
      aliases: i.aliases,
      category: i.category,
      untracked: i.untracked,
      baseUnit: i.baseUnit,
      storageClass: i.storageClass,
      openedShelfLifeDays: i.openedShelfLifeDays,
      openedStorageClass: i.openedStorageClass,
      pieceWeight: i.pieceWeight,
      allergens: i.allergens,
      foodClasses: i.foodClasses
    })),
    recipes: recipes.map(r => ({
      id: r.id,
      name: r.name,
      yield: r.yield,
      prepMinutes: r.prepMinutes,
      cookMinutes: r.cookMinutes,
      reheatMinutes: r.reheatMinutes,
      chilledShelfLifeDays: r.chilledShelfLifeDays,
      frozenShelfLifeDays: r.frozenShelfLifeDays,
      steps: r.steps,
      heavyWeather: r.heavyWeather,
      tags: r.tags,
      sourceUrl: r.sourceUrl,
      provenance: r.provenance,
      lines: r.lines,
      unresolvedLines: r.unresolvedLines
    }))
  }
}

module.exports = { isGalleyJson, exportData, FORMAT, VERSION }
