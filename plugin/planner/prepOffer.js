// SPEC 2.17: prep offer for runs of consecutive passage days.
const {
  dayInfo,
  eatenServings,
  cookedServings,
  isRecipeSlot,
  isPortionSlot,
  mealIndex
} = require('./plan')
const { ownShelfLife } = require('./portions')

// Maximal runs of consecutive passage days within the plan.
function passageRuns (plan) {
  const runs = []
  let start = null
  for (let day = 0; day <= plan.days; day++) {
    const passage = day < plan.days && dayInfo(plan, day).passage
    if (passage && start === null) start = day
    if (!passage && start !== null) {
      runs.push({ start, end: day - 1 })
      start = null
    }
  }
  return runs
}

function minutes (v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function reheatMinutes (recipe, config) {
  return typeof recipe.reheatMinutes === 'number' && Number.isFinite(recipe.reheatMinutes)
    ? recipe.reheatMinutes
    : config.defaultReheatMinutes
}

// Storage for a slot `distance` days after the prep day: chilled within the
// recipe's own chilled shelf life, else frozen within its own frozen shelf
// life, else null (not proposed).
function storageFor (recipe, distance) {
  const chilled = ownShelfLife(recipe, 'chilled')
  if (chilled !== null && distance <= chilled) return 'chilled'
  const frozen = ownShelfLife(recipe, 'frozen')
  if (frozen !== null && distance <= frozen) return 'frozen'
  return null
}

function groupPrep (proposals, prepDay) {
  const groups = new Map()
  for (const p of proposals) {
    const key = p.recipeId + ':' + p.storage
    if (!groups.has(key)) {
      groups.set(key, { key, day: prepDay, recipeId: p.recipeId, storage: p.storage, servings: 0, slots: [] })
    }
    const g = groups.get(key)
    g.servings += p.servings
    g.slots.push({ day: p.day, mealId: p.mealId })
  }
  return Array.from(groups.values())
}

// Galley minutes on passage days: before = prep + cook minutes of the planned
// recipe slots in the run plus reheat minutes of slots already eating from
// portions; after = the same with every proposed slot changed to reheating.
function prepOffer (snapshot, config) {
  const { plan, recipes } = snapshot
  const runs = []
  for (const run of passageRuns(plan)) {
    // Runs are maximal, so the day before the start is never a passage day;
    // for a run starting on day 0 it is the pre-departure day -1.
    const prepDay = run.start - 1
    const proposals = []
    let before = 0
    let saved = 0
    const slots = snapshot.slots
      .filter(s => s.day >= run.start && s.day <= run.end && s.state === 'planned')
      .sort((a, b) => a.day - b.day || mealIndex(plan, a.mealId) - mealIndex(plan, b.mealId))
    for (const slot of slots) {
      if (isPortionSlot(slot)) {
        const src = portionRecipe(snapshot, slot)
        if (src) before += reheatMinutes(src, config)
        continue
      }
      if (!isRecipeSlot(slot)) continue
      const recipe = recipes[slot.recipeId]
      if (!recipe) continue
      const cookMinutes = minutes(recipe.prepMinutes) + minutes(recipe.cookMinutes)
      before += cookMinutes
      const storage = storageFor(recipe, slot.day - prepDay)
      if (!storage) continue
      const reheat = reheatMinutes(recipe, config)
      saved += cookMinutes - reheat
      proposals.push({
        slotId: slot.id,
        day: slot.day,
        mealId: slot.mealId,
        recipeId: slot.recipeId,
        storage,
        servings: cookedServings(plan, slot),
        eaten: eatenServings(plan, slot),
        minutesBefore: cookMinutes,
        minutesAfter: reheat
      })
    }
    if (!proposals.length) continue
    runs.push({
      start: run.start,
      end: run.end,
      prepDay,
      proposals,
      prepSessions: groupPrep(proposals, prepDay),
      minutesBefore: before,
      minutesAfter: before - saved
    })
  }
  return { runs }
}

function portionRecipe (snapshot, slot) {
  const ps = slot.portionSource
  let recipeId = null
  if (ps.prepId) {
    const p = snapshot.prep.find(x => x.id === ps.prepId)
    recipeId = p && p.recipeId
  } else if (ps.slotId) {
    const s = snapshot.slots.find(x => x.id === ps.slotId)
    recipeId = s && s.recipeId
  } else if (ps.itemId) {
    const p = (snapshot.portions || []).find(x => x.itemId === ps.itemId)
    recipeId = p && p.recipeId
  }
  return recipeId ? snapshot.recipes[recipeId] : null
}

// Changes for the accepted slots (POST /plans/:id/prep-offer/apply). The
// selection is a list of { day, meal }; prep sessions are regrouped from the
// selected proposals only, so accepting part of an offer sums only those
// servings. Each slot update names its prep session by key.
function applyPrepOffer (offer, selection) {
  const wanted = new Set(selection.map(s => s.day + ':' + s.meal))
  const prepSessions = []
  const slotUpdates = []
  for (const run of offer.runs) {
    const chosen = run.proposals.filter(p => wanted.has(p.day + ':' + p.mealId))
    for (const p of chosen) wanted.delete(p.day + ':' + p.mealId)
    for (const g of groupPrep(chosen, run.prepDay)) {
      const key = `${run.prepDay}:${g.key}`
      prepSessions.push({ key, day: g.day, recipeId: g.recipeId, storage: g.storage, servings: g.servings })
      for (const p of chosen.filter(c => c.recipeId === g.recipeId && c.storage === g.storage)) {
        slotUpdates.push({ day: p.day, mealId: p.mealId, prepKey: key, eaten: p.eaten })
      }
    }
  }
  const unknown = Array.from(wanted, k => {
    const i = k.indexOf(':')
    return { day: Number(k.slice(0, i)), meal: k.slice(i + 1) }
  })
  return { prepSessions, slotUpdates, unknown }
}

module.exports = { passageRuns, prepOffer, applyPrepOffer, storageFor }
