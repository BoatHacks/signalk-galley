// HelloFresh pages embed the ingredient amounts for 2, 3 and 4 servings in
// their __NEXT_DATA__ script (checked on 12 hellofresh.de recipes: the
// 2-serving lines equal the JSON-LD lines). Package sizes make the amounts
// uneven (150, 200, 300 g cream for 2, 3 and 4 servings), so each ingredient
// gets the median of its amount per serving, scaled to the largest yield.
// SPEC 5, "Recipe import".

function nextData (html) {
  const m = /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(html)
  if (!m) return null
  try {
    return JSON.parse(m[1])
  } catch (err) {
    return null
  }
}

// The first object with a yields array, ingredients with names and a recipe name.
function findYields (node, depth) {
  if (!node || typeof node !== 'object' || depth > 14) return null
  if (Array.isArray(node.yields) && Array.isArray(node.ingredients) && node.name) return node
  for (const k of Object.keys(node)) {
    const r = findYields(node[k], depth + 1)
    if (r) return r
  }
  return null
}

function median (values) {
  const v = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

// Pieces round to the nearest half (1.33 Stück Zitrone -> 1.5), other
// amounts from 10 up to whole numbers (13.33 g -> 13), smaller ones to one decimal.
function fmt (n, unit) {
  if (/^st(ü|ue)ck$/i.test(unit)) return String(Math.max(0.5, Math.round(n * 2) / 2))
  if (n >= 10) return String(Math.round(n))
  return String(Math.round(n * 10) / 10)
}

// Units that measure something; without an amount ("g Salz") they say nothing.
const MEASURES = /^(g|kg|ml|l|st(ü|ue)ck|el|tl|esslöffel|teelöffel)$/i

// -> { yield, ingredientTexts } or null when the page has no yields data.
function scaledIngredients (html) {
  const data = nextData(html)
  const rec = data && findYields(data, 0)
  if (!rec) return null
  const names = new Map(rec.ingredients.map(i => [i.id, i.name]))
  const yields = rec.yields
    .filter(y => Number.isFinite(y.yields) && y.yields > 0 && Array.isArray(y.ingredients))
    .sort((a, b) => a.yields - b.yields)
  if (yields.length < 2) return null
  const target = yields[yields.length - 1]
  const out = []
  for (const line of target.ingredients) {
    const name = names.get(line.id)
    if (!name) return null
    const unit = String(line.unit || '').trim()
    // "nach Geschmack" has no amount even when the page gives one.
    if (!(line.amount > 0) || /geschmack/i.test(unit)) {
      out.push(!unit || MEASURES.test(unit) ? name : `${unit} ${name}`)
      continue
    }
    const perServing = []
    for (const y of yields) {
      const l = y.ingredients.find(i => i.id === line.id)
      if (l && l.amount > 0) perServing.push(l.amount / y.yields)
    }
    out.push(`${fmt(median(perServing) * target.yields, unit)} ${unit} ${name}`)
  }
  return { yield: target.yields, ingredientTexts: out }
}

module.exports = { scaledIngredients, nextData }
