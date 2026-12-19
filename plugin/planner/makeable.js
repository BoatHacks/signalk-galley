// Recipes whose lines are all covered by current stock, at their own yield
// and without a plan (SPEC 2.22). Dates and other plans' claims are ignored.
const { EPSILON } = require('./plan')
const { stockEntries } = require('./requirements')

// stock: { items } from the StowageClient. mappings must already carry the
// item units (applyItemUnits).
function recipeMakeable (recipe, ingredients, mappings, stock) {
  if (recipe.unresolvedLines && recipe.unresolvedLines.length) return false
  const need = new Map()
  for (const l of recipe.lines) {
    need.set(l.ingredientId, (need.get(l.ingredientId) || 0) + (l.amount || 0))
  }
  for (const [ingredientId, amount] of need) {
    const ing = ingredients[ingredientId]
    if (!ing) return false
    const entries = stockEntries(ingredientId, mappings, stock)
    if (ing.untracked || !(amount > 0)) {
      if (!entries.length) return false
      continue
    }
    const onHand = entries.reduce((sum, e) => sum + e.remaining, 0)
    if (onHand + EPSILON < amount) return false
  }
  return true
}

module.exports = { recipeMakeable }
