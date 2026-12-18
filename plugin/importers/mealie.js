// Mealie recipe JSON (single recipe or the recipes in a Mealie export ZIP).
const { isoMinutes, parseYield, text, uniqueStrings } = require('./common')

function isMealie (obj) {
  return Boolean(obj && typeof obj === 'object' && typeof obj.name === 'string' &&
    Array.isArray(obj.recipeIngredient) && (obj.slug !== undefined || obj.recipeIngredient.some(i => i && typeof i === 'object')))
}

function minutes (v) {
  const iso = isoMinutes(v)
  if (iso !== null) return iso
  if (typeof v !== 'string') return null
  let total = 0
  let found = false
  const h = /(\d+(?:\.\d+)?)\s*(?:h|hour|hours|hrs?)\b/i.exec(v)
  const m = /(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i.exec(v)
  if (h) { total += Number(h[1]) * 60; found = true }
  if (m) { total += Number(m[1]); found = true }
  return found ? Math.round(total) : null
}

function ingredientText (i) {
  if (typeof i === 'string') return text(i)
  if (!i || typeof i !== 'object') return ''
  if (i.originalText) return text(i.originalText)
  if (i.display) return text(i.display)
  const parts = []
  if (i.quantity) parts.push(String(i.quantity))
  if (i.unit) parts.push(typeof i.unit === 'object' ? i.unit.name : i.unit)
  if (i.food) parts.push(typeof i.food === 'object' ? i.food.name : i.food)
  if (i.note) parts.push(i.note)
  return text(parts.join(' '))
}

function fromMealie (r) {
  const steps = (Array.isArray(r.recipeInstructions) ? r.recipeInstructions : [])
    .map(s => text(typeof s === 'string' ? s : (s.text || s.title || ''))).filter(Boolean).join('\n')
  const tags = uniqueStrings([].concat(r.tags || [], r.recipeCategory || []).map(t => (t && typeof t === 'object' ? t.name : t)))
  return {
    name: text(r.name),
    yield: parseYield(r.recipeYield) || parseYield(r.recipeServings) || 4,
    prepMinutes: minutes(r.prepTime),
    cookMinutes: minutes(r.performTime || r.cookTime),
    steps,
    sourceUrl: r.orgURL || null,
    tags: tags.map(t => t.toLowerCase()),
    license: null,
    attribution: null,
    ingredientTexts: r.recipeIngredient
      .filter(i => !(i && typeof i === 'object' && i.title && !i.food && !i.note && !i.display))
      .map(ingredientText).filter(Boolean)
  }
}

module.exports = { isMealie, fromMealie }
