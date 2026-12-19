// Expiry suggestions (SPEC 6.1 GET /suggestions/expiring): recipes ranked by
// how much soon-expiring stock they use, each ingredient judged by its
// category's window (SPEC 9).
const { isoDate, daysBetween } = require('./dates')

function windowFor (ingredient, config) {
  const w = config.categoryWindows[ingredient.category]
  return typeof w === 'number' ? w : config.globalExpiryWindowDays
}

// Per tracked ingredient: base-unit amount of stock expiring within the
// category window, and the earliest expiry. Opened items already past their
// expiry are left out (SPEC 2.10); unopened items past it still count.
function expiringStock (catalog, stock, config, today) {
  const out = new Map()
  for (const m of catalog.mappings) {
    const ing = catalog.ingredients[m.ingredientId]
    if (!ing || ing.untracked || m.basePrepId || m.prepared) continue
    const item = stock.items[m.itemId]
    if (!item || !(item.quantity > 0)) continue
    const exp = isoDate(item.expiresAt)
    if (!exp) continue
    const daysLeft = daysBetween(today, exp)
    if (daysLeft > windowFor(ing, config)) continue
    if (m.opened && daysLeft < 0) continue
    if (!out.has(ing.id)) out.set(ing.id, { amount: 0, earliestExpiry: exp })
    const e = out.get(ing.id)
    e.amount += item.quantity * m.packSize
    if (exp < e.earliestExpiry) e.earliestExpiry = exp
  }
  return out
}

// catalog: { recipes, ingredients, mappings } (recipes and ingredients keyed
// by id). Score per recipe = sum over expiring ingredients of the share of
// that expiring stock one batch of the recipe (its yield) uses. Untracked
// ingredients carry no amounts and are not scored.
function expiringSuggestions (catalog, stock, config, today) {
  if (!stock) return []
  const expiring = expiringStock(catalog, stock, config, today)
  const results = []
  for (const recipe of Object.values(catalog.recipes)) {
    const perIngredient = new Map()
    for (const line of recipe.lines) {
      if (!expiring.has(line.ingredientId)) continue
      perIngredient.set(line.ingredientId, (perIngredient.get(line.ingredientId) || 0) + (line.amount || 0))
    }
    if (!perIngredient.size) continue
    let score = 0
    let earliest = null
    const ingredients = []
    for (const [ingredientId, used] of perIngredient) {
      const e = expiring.get(ingredientId)
      const share = e.amount > 0 ? Math.min(used, e.amount) / e.amount : 0
      score += share
      if (earliest === null || e.earliestExpiry < earliest) earliest = e.earliestExpiry
      ingredients.push({
        ingredientId,
        name: catalog.ingredients[ingredientId].name,
        expiringAmount: e.amount,
        usedAmount: Math.min(used, e.amount),
        earliestExpiry: e.earliestExpiry,
        daysLeft: daysBetween(today, e.earliestExpiry)
      })
    }
    if (score <= 0) continue
    ingredients.sort((a, b) => (a.earliestExpiry < b.earliestExpiry ? -1 : a.earliestExpiry > b.earliestExpiry ? 1 : 0))
    results.push({ recipeId: recipe.id, name: recipe.name, score, earliestExpiry: earliest, ingredients })
  }
  results.sort((a, b) =>
    b.score - a.score ||
    (a.earliestExpiry < b.earliestExpiry ? -1 : a.earliestExpiry > b.earliestExpiry ? 1 : 0) ||
    a.name.localeCompare(b.name))
  return results
}

module.exports = { expiringSuggestions, expiringStock, windowFor }
