// SPEC 2.11 to 2.16: portion sources, validity of planned portions and
// portion suggestions.
const {
  crewCount,
  eatenServings,
  cookedServings,
  isPortionSlot,
  isRecipeSlot,
  slotAt
} = require('./plan')

// Recipe's own shelf life for a storage class, or null.
function ownShelfLife (recipe, storage) {
  const v = storage === 'frozen' ? recipe.frozenShelfLifeDays : recipe.chilledShelfLifeDays
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

// Own shelf life, or the config default (SPEC 9).
function shelfLife (recipe, storage, config) {
  const own = ownShelfLife(recipe, storage)
  if (own !== null) return own
  return storage === 'frozen' ? config.portionShelfLife.frozen : config.portionShelfLife.chilled
}

// A planned source (prep session or recipe slot) and what it will produce.
function plannedSource (snapshot, config, kind, id) {
  if (kind === 'prep') {
    const prep = snapshot.prep.find(p => p.id === id)
    if (!prep) return null
    const recipe = snapshot.recipes[prep.recipeId]
    return {
      kind,
      id,
      day: prep.day,
      recipeId: prep.recipeId,
      state: prep.state,
      storage: prep.storage,
      produced: prep.servings,
      shelfLife: recipe ? shelfLife(recipe, prep.storage, config) : 0
    }
  }
  const slot = snapshot.slots.find(s => s.id === id)
  if (!slot || !isRecipeSlot(slot)) return null
  const recipe = snapshot.recipes[slot.recipeId]
  const storage = slot.leftoverStorage || 'chilled'
  return {
    kind: 'slot',
    id,
    day: slot.day,
    recipeId: slot.recipeId,
    state: slot.state,
    storage,
    produced: Math.max(0, cookedServings(snapshot.plan, slot) - eatenServings(snapshot.plan, slot)),
    shelfLife: recipe ? shelfLife(recipe, storage, config) : 0
  }
}

function sourceRef (portionSource) {
  if (!portionSource) return null
  if (portionSource.prepId) return { kind: 'prep', id: portionSource.prepId }
  if (portionSource.slotId) return { kind: 'slot', id: portionSource.slotId }
  return null
}

// SPEC 2.15: valid if dated after the source's cook day and on or before cook
// day + shelf life.
function withinShelfLife (source, day) {
  return day > source.day && day <= source.day + source.shelfLife
}

function consumersOf (snapshot, kind, id) {
  return snapshot.slots.filter(s => {
    if (!isPortionSlot(s) || s.state === 'skipped' || s.state === 'empty') return false
    const ref = sourceRef(s.portionSource)
    return ref && ref.kind === kind && ref.id === id
  })
}

// SPEC 2.15 warnings for slots that reference a planned prep session or
// planned recipe slot.
function plannedSourceIssues (snapshot, config) {
  const issues = []
  const overChecked = new Set()
  for (const slot of snapshot.slots) {
    if (slot.state !== 'planned' || !isPortionSlot(slot)) continue
    const ref = sourceRef(slot.portionSource)
    if (!ref) continue
    const base = { slotId: slot.id, day: slot.day, mealId: slot.mealId, sourceKind: ref.kind, sourceId: ref.id }
    const source = plannedSource(snapshot, config, ref.kind, ref.id)
    if (!source) {
      issues.push(Object.assign({ kind: 'source-missing' }, base))
      continue
    }
    if (source.state === 'skipped') {
      issues.push(Object.assign({ kind: 'source-skipped' }, base))
      continue
    }
    if (!withinShelfLife(source, slot.day)) {
      issues.push(Object.assign({ kind: 'source-window', sourceDay: source.day, lastDay: source.day + source.shelfLife }, base))
    }
    const key = ref.kind + ':' + ref.id
    if (!overChecked.has(key)) {
      overChecked.add(key)
      const consumers = consumersOf(snapshot, ref.kind, ref.id)
      const allocated = consumers.reduce((sum, s) => sum + eatenServings(snapshot.plan, s), 0)
      if (allocated > source.produced) {
        for (const s of consumers.filter(c => c.state === 'planned')) {
          issues.push({
            kind: 'source-over-allocated',
            slotId: s.id,
            day: s.day,
            mealId: s.mealId,
            sourceKind: ref.kind,
            sourceId: ref.id,
            allocated,
            produced: source.produced
          })
        }
      }
    }
  }
  return issues
}

function isEmptySlot (snapshot, day, mealId) {
  const s = slotAt(snapshot, day, mealId)
  return !s || s.state === 'empty'
}

// SPEC 2.16: for every planned prep session and planned recipe slot with extra
// servings, propose empty slots within the shelf life, earliest first, until
// the extra servings are used. Sources are handled in date order, and an empty
// slot is proposed for one source only. Ids are stable for an unchanged plan,
// so the apply route can recompute the list and match them.
function portionSuggestions (snapshot, config) {
  const { plan } = snapshot
  const sources = []
  for (const prep of snapshot.prep) {
    if (prep.state === 'planned') sources.push(plannedSource(snapshot, config, 'prep', prep.id))
  }
  for (const slot of snapshot.slots) {
    if (slot.state !== 'planned' || !isRecipeSlot(slot)) continue
    const src = plannedSource(snapshot, config, 'slot', slot.id)
    if (src.produced > 0) sources.push(src)
  }
  sources.sort((a, b) => a.day - b.day || (a.kind === b.kind ? 0 : a.kind === 'prep' ? -1 : 1))

  const claimed = new Set()
  const suggestions = []
  for (const src of sources) {
    const allocated = consumersOf(snapshot, src.kind, src.id)
      .reduce((sum, s) => sum + eatenServings(plan, s), 0)
    let remaining = src.produced - allocated
    const lastDay = Math.min(src.day + src.shelfLife, plan.days - 1)
    for (let day = Math.max(src.day + 1, 0); day <= lastDay && remaining > 0; day++) {
      const crew = crewCount(plan, day)
      if (crew === 0) continue
      for (const meal of plan.meals) {
        if (remaining <= 0) break
        const key = day + ':' + meal.id
        if (claimed.has(key) || !isEmptySlot(snapshot, day, meal.id)) continue
        const eaten = Math.min(crew, remaining)
        claimed.add(key)
        remaining -= eaten
        suggestions.push({
          id: `${src.kind}:${src.id}:${day}:${meal.id}`,
          sourceKind: src.kind,
          sourceId: src.id,
          recipeId: src.recipeId,
          day,
          mealId: meal.id,
          eaten,
          partial: eaten < crew
        })
      }
    }
  }
  return suggestions
}

// Slot updates for the confirmed suggestion ids (POST
// /plans/:id/portion-suggestions/apply). Unknown ids are returned separately.
function applyPortionSuggestions (suggestions, ids) {
  const wanted = new Set(ids)
  const updates = []
  for (const s of suggestions) {
    if (!wanted.has(s.id)) continue
    wanted.delete(s.id)
    updates.push({
      day: s.day,
      mealId: s.mealId,
      portionSource: s.sourceKind === 'prep' ? { prepId: s.sourceId } : { slotId: s.sourceId },
      eaten: s.eaten
    })
  }
  return { updates, unknownIds: Array.from(wanted) }
}

module.exports = {
  ownShelfLife,
  shelfLife,
  plannedSource,
  sourceRef,
  withinShelfLife,
  plannedSourceIssues,
  portionSuggestions,
  applyPortionSuggestions
}
