// Tandoor recipe.json (single file, or inside a Tandoor export ZIP).
const { text, uniqueStrings } = require('./common')

function isTandoor (obj) {
  return Boolean(obj && typeof obj === 'object' && typeof obj.name === 'string' && Array.isArray(obj.steps) &&
    obj.steps.some(s => s && Array.isArray(s.ingredients)))
}

function ingredientText (i) {
  if (!i || typeof i !== 'object' || i.is_header) return ''
  if (i.original_text) return text(i.original_text)
  const parts = []
  if (!i.no_amount && i.amount) parts.push(String(i.amount))
  if (i.unit && i.unit.name) parts.push(i.unit.name)
  if (i.food && i.food.name) parts.push(i.food.name)
  if (i.note) parts.push(i.note)
  return text(parts.join(' '))
}

function fromTandoor (r) {
  const steps = r.steps.map(s => text(s.instruction || s.name || '')).filter(Boolean).join('\n')
  const ingredientTexts = []
  for (const s of r.steps) {
    for (const i of s.ingredients || []) {
      const t = ingredientText(i)
      if (t) ingredientTexts.push(t)
    }
  }
  return {
    name: text(r.name),
    yield: typeof r.servings === 'number' && r.servings > 0 ? r.servings : 4,
    prepMinutes: typeof r.working_time === 'number' ? r.working_time : null,
    cookMinutes: typeof r.waiting_time === 'number' ? r.waiting_time : null,
    steps,
    sourceUrl: r.source_url || null,
    tags: uniqueStrings((r.keywords || []).map(k => (k && typeof k === 'object' ? k.name : k))).map(t => t.toLowerCase()),
    license: null,
    attribution: null,
    ingredientTexts
  }
}

module.exports = { isTandoor, fromTandoor }
