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

function fmt (n) {
  return String(Math.round(n * 100) / 100)
}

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
    if (!(line.amount > 0)) {
      out.push(`${line.unit} ${name}`)
      continue
    }
    const perServing = []
    for (const y of yields) {
      const l = y.ingredients.find(i => i.id === line.id)
      if (l && l.amount > 0) perServing.push(l.amount / y.yields)
    }
    out.push(`${fmt(median(perServing) * target.yields)} ${line.unit} ${name}`)
  }
  return { yield: target.yields, ingredientTexts: out }
}

module.exports = { scaledIngredients, nextData }
