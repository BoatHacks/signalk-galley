// SPEC 2.19 and 2.20: base prep of single ingredients. Served lines, warnings
// and the base prep offer.
const { EPSILON, dayInfo, cookedServings, isRecipeSlot, mealIndex } = require('./plan')

function finite (v) {
  return typeof v === 'number' && Number.isFinite(v)
}

// Base prep steps of a tracked ingredient with at least one shelf life, or null.
function basePrepSteps (ing) {
  if (!ing || ing.untracked || !ing.basePrep || !ing.basePrep.label) return null
  const bp = ing.basePrep
  if (!finite(bp.chilledShelfLifeDays) && !finite(bp.frozenShelfLifeDays)) return null
  return bp
}

// Shelf life of a base prep item for a storage class: the ingredient's own,
// else the config default portion shelf life.
function basePrepShelfLife (ing, storage, config) {
  const bp = ing && ing.basePrep
  const own = bp ? (storage === 'frozen' ? bp.frozenShelfLifeDays : bp.chilledShelfLifeDays) : null
  if (finite(own)) return own
  return storage === 'frozen' ? config.portionShelfLife.frozen : config.portionShelfLife.chilled
}

// Galley minutes for preparing `amount`: active minutes scaled by amount /
// reference amount, plus cook minutes once.
function basePrepMinutes (steps, amount) {
  const active = finite(steps.activeMinutes) ? steps.activeMinutes : 0
  const cook = finite(steps.cookMinutes) ? steps.cookMinutes : 0
  const ref = finite(steps.refAmount) && steps.refAmount > 0 ? steps.refAmount : null
  return Math.round((ref ? active * amount / ref : active) + cook)
}

// Raw amount of one ingredient a recipe slot needs at its cooked servings.
function slotIngredientAmount (snapshot, slot, ingredientId) {
  if (!isRecipeSlot(slot)) return 0
  const recipe = snapshot.recipes[slot.recipeId]
  if (!recipe) return 0
  const factor = cookedServings(snapshot.plan, slot) / recipe.yield
  return recipe.lines
    .filter(l => l.ingredientId === ingredientId)
    .reduce((sum, l) => sum + (l.amount || 0) * factor, 0)
}

// slotId -> Map(ingredientId -> base prep session) for sessions that are not
// skipped. These lines add nothing to requirements (SPEC 2.19).
function servedLines (snapshot) {
  const out = new Map()
  for (const bp of snapshot.basePrep || []) {
    if (bp.state === 'skipped') continue
    for (const slotId of bp.slotIds || []) {
      if (!out.has(slotId)) out.set(slotId, new Map())
      const m = out.get(slotId)
      if (!m.has(bp.ingredientId)) m.set(bp.ingredientId, bp)
    }
  }
  return out
}

// SPEC 2.19 warnings, each with slotId, day and mealId.
function basePrepIssues (snapshot, config) {
  const issues = []
  for (const bp of snapshot.basePrep || []) {
    if (bp.state !== 'planned' && bp.state !== 'cooked') continue
    const ing = snapshot.ingredients[bp.ingredientId]
    const lastDay = bp.day + basePrepShelfLife(ing, bp.storage, config)
    const served = snapshot.slots.filter(s => (bp.slotIds || []).includes(s.id))
    const open = served.filter(s => s.state === 'planned')
    for (const s of open) {
      if (s.day < bp.day || s.day > lastDay) {
        issues.push({ kind: 'base-prep-window', slotId: s.id, day: s.day, mealId: s.mealId, basePrepId: bp.id, ingredientId: bp.ingredientId, prepDay: bp.day, lastDay })
      }
    }
    if (bp.state === 'planned') {
      const needed = served.reduce((sum, s) => sum + (s.state === 'skipped' ? 0 : slotIngredientAmount(snapshot, s, bp.ingredientId)), 0)
      if (needed > bp.amount + EPSILON) {
        for (const s of open) {
          issues.push({ kind: 'base-prep-short', slotId: s.id, day: s.day, mealId: s.mealId, basePrepId: bp.id, ingredientId: bp.ingredientId, needed, amount: bp.amount })
        }
      }
    }
  }
  return issues
}

// Prep day for a group starting at `day`: that day, or the last non-passage
// day before its passage run (-1 for a run starting on day 0).
function prepDayFor (plan, day) {
  let d = day
  while (d >= 0 && dayInfo(plan, d).passage) d--
  return d
}

// SPEC 2.20. Returns { groups: [{ id, ingredientId, label, prepDay, storage,
// shelfLife, amount, minutes, minutesSeparate, uses: [{ slotId, day, mealId,
// amount, minutes }] }] } in date order.
function basePrepOffer (snapshot, config) {
  const { plan } = snapshot
  const served = servedLines(snapshot)
  const order = (a, b) => a.day - b.day || mealIndex(plan, a.mealId) - mealIndex(plan, b.mealId)
  const slots = snapshot.slots.filter(s => s.state === 'planned' && isRecipeSlot(s)).sort(order)
  const groups = []
  for (const ing of Object.values(snapshot.ingredients).sort((a, b) => a.name.localeCompare(b.name))) {
    const steps = basePrepSteps(ing)
    if (!steps) continue
    const uses = []
    for (const slot of slots) {
      const s = served.get(slot.id)
      if (s && s.has(ing.id)) continue
      const amount = slotIngredientAmount(snapshot, slot, ing.id)
      if (amount > EPSILON) uses.push({ slotId: slot.id, day: slot.day, mealId: slot.mealId, amount, minutes: basePrepMinutes(steps, amount) })
    }
    const storage = finite(steps.chilledShelfLifeDays) ? 'chilled' : 'frozen'
    const shelfLife = storage === 'chilled' ? steps.chilledShelfLifeDays : steps.frozenShelfLifeDays
    let i = 0
    while (i < uses.length) {
      const prepDay = prepDayFor(plan, uses[i].day)
      const group = []
      while (i < uses.length && uses[i].day <= prepDay + shelfLife) group.push(uses[i++])
      if (!group.length) {
        // The first slot's passage run starts more than a shelf life after
        // the prep day; it can't be prepared ahead.
        i++
        continue
      }
      if (group.length < 2 && prepDay >= group[0].day) continue
      const amount = group.reduce((sum, u) => sum + u.amount, 0)
      groups.push({
        id: `${ing.id}:${prepDay}:${group[0].slotId}`,
        ingredientId: ing.id,
        label: steps.label,
        prepDay,
        storage,
        shelfLife,
        amount,
        minutes: basePrepMinutes(steps, amount),
        minutesSeparate: group.reduce((sum, u) => sum + u.minutes, 0),
        uses: group
      })
    }
  }
  groups.sort((a, b) => a.prepDay - b.prepDay || a.ingredientId.localeCompare(b.ingredientId))
  return { groups }
}

// Base prep sessions for the accepted uses (POST
// /plans/:id/base-prep-offer/apply). selection: [{ day, meal, ingredientId }].
// Each session gets the summed amount of its chosen uses only.
function applyBasePrepOffer (offer, selection) {
  const key = (day, meal, ingredientId) => `${day}|${meal}|${ingredientId}`
  const wanted = new Set(selection.map(s => key(s.day, s.meal, s.ingredientId)))
  const sessions = []
  for (const g of offer.groups) {
    const chosen = g.uses.filter(u => wanted.has(key(u.day, u.mealId, g.ingredientId)))
    for (const u of chosen) wanted.delete(key(u.day, u.mealId, g.ingredientId))
    if (!chosen.length) continue
    sessions.push({
      day: g.prepDay,
      ingredientId: g.ingredientId,
      storage: g.storage,
      amount: chosen.reduce((sum, u) => sum + u.amount, 0),
      slotIds: chosen.map(u => u.slotId)
    })
  }
  const unknown = Array.from(wanted, k => {
    const [day, meal, ingredientId] = k.split('|')
    return { day: Number(day), meal, ingredientId }
  })
  return { sessions, unknown }
}

module.exports = {
  basePrepSteps,
  basePrepShelfLife,
  basePrepMinutes,
  slotIngredientAmount,
  servedLines,
  basePrepIssues,
  basePrepOffer,
  applyBasePrepOffer
}
