// Shared helpers over a plan snapshot. The snapshot shape is described in
// ARCHITECTURE.md 2.4.
const { addDays } = require('./dates')

const EPSILON = 1e-9

function dayDate (plan, day) {
  return addDays(plan.startDate, day)
}

function dayInfo (plan, day) {
  const info = plan.dayInfo && plan.dayInfo[day]
  return {
    crew: info && Array.isArray(info.crew) ? info.crew : [],
    passage: Boolean(info && info.passage)
  }
}

function crewCount (plan, day) {
  return dayInfo(plan, day).crew.length
}

function mealIndex (plan, mealId) {
  const i = plan.meals.findIndex(m => m.id === mealId)
  return i === -1 ? plan.meals.length : i
}

// Sort key for date order. Prep and base prep sessions on a day come before
// that day's meals; meals follow the plan's meal order.
function eventOrder (plan, ev) {
  return [ev.day, ev.kind === 'prep' || ev.kind === 'basePrep' ? -1 : mealIndex(plan, ev.mealId)]
}

function compareEvents (plan) {
  return (a, b) => {
    const ka = eventOrder(plan, a)
    const kb = eventOrder(plan, b)
    return ka[0] - kb[0] || ka[1] - kb[1]
  }
}

function hasValue (v) {
  return typeof v === 'number' && Number.isFinite(v)
}

// SPEC 2.2: eaten servings default to the crew on board that day, cooked
// servings to the eaten servings.
function eatenServings (plan, slot) {
  return hasValue(slot.eatenServings) ? slot.eatenServings : crewCount(plan, slot.day)
}

function cookedServings (plan, slot) {
  return hasValue(slot.cookedServings) ? slot.cookedServings : eatenServings(plan, slot)
}

function isRecipeSlot (slot) {
  return Boolean(slot.recipeId)
}

function isPortionSlot (slot) {
  return !slot.recipeId && Boolean(slot.portionSource)
}

// SPEC 2.2: a slot filled with stowage items instead of a recipe.
function isItemSlot (slot) {
  return !slot.recipeId && !slot.portionSource && Array.isArray(slot.items) && slot.items.length > 0
}

// Planned events that need ingredients (SPEC 2.1, 2.19): planned recipe
// slots and planned prep sessions, each with its cooked servings, and planned
// base prep sessions with their ingredient and amount, in date order.
function plannedCookEvents (snapshot) {
  const { plan } = snapshot
  const events = []
  for (const slot of snapshot.slots) {
    if (slot.state !== 'planned' || !isRecipeSlot(slot)) continue
    events.push({
      kind: 'slot',
      id: slot.id,
      day: slot.day,
      mealId: slot.mealId,
      recipeId: slot.recipeId,
      servings: cookedServings(plan, slot)
    })
  }
  for (const prep of snapshot.prep) {
    if (prep.state !== 'planned') continue
    events.push({
      kind: 'prep',
      id: prep.id,
      day: prep.day,
      mealId: null,
      recipeId: prep.recipeId,
      servings: prep.servings
    })
  }
  for (const bp of snapshot.basePrep || []) {
    if (bp.state !== 'planned' || !(bp.amount > 0)) continue
    events.push({
      kind: 'basePrep',
      id: bp.id,
      day: bp.day,
      mealId: null,
      recipeId: null,
      ingredientId: bp.ingredientId,
      amount: bp.amount
    })
  }
  return events.sort(compareEvents(plan))
}

function slotAt (snapshot, day, mealId) {
  return snapshot.slots.find(s => s.day === day && s.mealId === mealId) || null
}

module.exports = {
  EPSILON,
  dayDate,
  dayInfo,
  crewCount,
  mealIndex,
  compareEvents,
  eatenServings,
  cookedServings,
  isRecipeSlot,
  isPortionSlot,
  isItemSlot,
  plannedCookEvents,
  slotAt
}
