// Shared state as signals, plus the polling layer: plan views refetch every
// 30 s while the tab is visible (ARCHITECTURE.md 2.8).
import { signal, computed, batch } from './lib.js'
import { api, enc } from './api.js'
import { shipTime } from './helpers.js'
import { tzOffset } from './mode.js'

export const config = signal(null)
export const plans = signal([])
export const ingredients = signal([])
export const crew = signal([])
export const recipes = signal([])
export const selectedPlanId = signal(readSelected())
export const planView = signal(null) // GET /plans/:id
export const lastUpdated = signal(null)
export const now = signal(Date.now())
export const loadError = signal(null)
export const toast = signal(null)

export const stowageAvailable = computed(() => Boolean(config.value && config.value.stowageAvailable))
export const today = computed(() => shipTime(now.value, tzOffset.value).date)

export const ingredientsById = computed(() => {
  const m = {}
  ingredients.value.forEach(i => { m[i.id] = i })
  return m
})
export const recipesById = computed(() => {
  const m = {}
  recipes.value.forEach(r => { m[r.id] = r })
  return m
})
export const crewById = computed(() => {
  const m = {}
  crew.value.forEach(c => { m[c.id] = c })
  return m
})
export const names = computed(() => {
  const n = { crew: {}, ingredients: {} }
  crew.value.forEach(c => { n.crew[c.id] = c.name })
  ingredients.value.forEach(i => { n.ingredients[i.id] = i.name })
  return n
})

// The plan the Plan and Shopping tabs show: the chosen one if it still
// exists, else the active plan, else the newest draft.
export const currentPlan = computed(() => {
  const list = plans.value
  const chosen = list.find(p => p.id === selectedPlanId.value)
  if (chosen) return chosen
  return list.find(p => p.state === 'active') || list.filter(p => p.state === 'draft').slice(-1)[0] || null
})

function readSelected () {
  try { return window.localStorage.getItem('signalk-galley-plan') } catch (err) { return null }
}

export function selectPlan (id) {
  selectedPlanId.value = id
  try { window.localStorage.setItem('signalk-galley-plan', id || '') } catch (err) {}
  refreshPlan()
}

export function showToast (text, kind) {
  toast.value = { text, kind: kind || 'teal', at: Date.now() }
  setTimeout(() => { if (toast.value && Date.now() - toast.value.at >= 4900) toast.value = null }, 5000)
}

export function reportError (err) {
  showToast(err && err.message ? err.message : String(err), 'red')
}

export async function refreshConfig () {
  config.value = await api.get('/webapp-config')
}
export async function refreshPlans () {
  plans.value = await api.get('/plans')
}
export async function refreshIngredients () {
  ingredients.value = await api.get('/ingredients')
}
export async function refreshCrew () {
  crew.value = await api.get('/crew')
}
export async function refreshRecipes () {
  recipes.value = await api.get('/recipes')
}

export async function refreshPlan () {
  const p = currentPlan.value
  if (!p) {
    planView.value = null
    return
  }
  try {
    const view = await api.get('/plans/' + enc(p.id))
    batch(() => {
      planView.value = view
      lastUpdated.value = Date.now()
      loadError.value = null
    })
  } catch (err) {
    loadError.value = err.message
  }
}

export async function refreshAll () {
  try {
    await Promise.all([refreshConfig(), refreshPlans(), refreshIngredients(), refreshCrew(), refreshRecipes()])
    loadError.value = null
  } catch (err) {
    loadError.value = err.message
  }
  await refreshPlan()
}

// Calls fn every ms while the page is visible; returns a stop function.
export function poll (fn, ms) {
  let timer = null
  function tick () {
    if (!document.hidden) Promise.resolve(fn()).catch(() => {})
  }
  function onVisible () { if (!document.hidden) tick() }
  timer = setInterval(tick, ms)
  document.addEventListener('visibilitychange', onVisible)
  return function stop () {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

export function startStore () {
  setInterval(() => { now.value = Date.now() }, 1000)
  refreshAll()
  poll(() => Promise.all([refreshConfig(), refreshPlans()]).then(refreshPlan), 30000)
}
