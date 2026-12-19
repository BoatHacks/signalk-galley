// Shell: chrome band, tab bar, hash router.
import { html, render, signal, useEffect } from './lib.js'
import { parseHash, ageText, shipTime } from './helpers.js'
import { startMode, tzOffset } from './mode.js'
import { startStore, config, currentPlan, lastUpdated, now, loadError, toast, stowageAvailable } from './store.js'
import { canWrite } from './api.js'
import { PlanView } from './views/plan.js'
import { ShoppingView } from './views/shopping.js'
import { RecipesView } from './views/recipes.js'
import { PortionsView } from './views/portions.js'
import { IngredientsView } from './views/ingredients.js'
import { CrewView } from './views/crew.js'
import { SettingsView } from './views/settings.js'

const route = signal(parseHash(window.location.hash))
window.addEventListener('hashchange', () => { route.value = parseHash(window.location.hash) })

const TABS = [
  { id: 'plan', label: 'Plan', icon: 'calendar3' },
  { id: 'shopping', label: 'Shopping', icon: 'cart3' },
  { id: 'recipes', label: 'Recipes', icon: 'journal-text' },
  { id: 'portions', label: 'Portions', icon: 'box-seam' },
  { id: 'ingredients', label: 'Ingredients', icon: 'basket', more: true },
  { id: 'crew', label: 'Crew', icon: 'people', more: true },
  { id: 'settings', label: 'Settings', icon: 'gear', more: true }
]

const VIEWS = {
  plan: PlanView,
  shopping: ShoppingView,
  recipes: RecipesView,
  portions: PortionsView,
  ingredients: IngredientsView,
  crew: CrewView,
  settings: SettingsView,
  more: MoreView
}

function Chrome () {
  const plan = currentPlan.value
  const cfg = config.value
  const t = shipTime(now.value, tzOffset.value)
  const age = lastUpdated.value ? ageText(now.value - lastUpdated.value) : '-'
  const linkOk = stowageAvailable.value
  const linkText = !cfg ? 'stowage-mgmt -' : linkOk ? 'stowage-mgmt' : cfg.stowageState === 'unsupported' ? 'stowage-mgmt too old' : 'no stowage-mgmt'
  return html`<header class="chrome-band">
    <h1>Galley${plan ? html`<span class="plan-name"> / ${plan.name}</span>` : null}</h1>
    <div class="chrome">
      <span class="age mono" title="updated ago">${age}</span>
      <span class=${'link ' + (linkOk ? 'ok' : 'off')}><span class="dot"></span>${linkText}</span>
      ${canWrite.value ? null : html`<span class="ro">read only</span>`}
      <span class="clock mono">${t.time}</span>
    </div>
  </header>`
}

function TabBar ({ current }) {
  const inMore = current === 'more' || TABS.some(t => t.more && t.id === current)
  return html`<nav class="tabs" aria-label="Sections">
    ${TABS.map(t => html`<a href=${'#/' + t.id} class=${'tab' + (t.more ? ' tab-more-item' : '') + (current === t.id ? ' active' : '')}>
      <i class=${'bi bi-' + t.icon} aria-hidden="true"></i><span>${t.label}</span></a>`)}
    <a href="#/more" class=${'tab tab-more' + (inMore ? ' active' : '')}><i class="bi bi-three-dots" aria-hidden="true"></i><span>More</span></a>
  </nav>`
}

function MoreView () {
  return html`<div class="grid">
    ${TABS.filter(t => t.more).map(t => html`<a class="sk-card theme-teal more-link" href=${'#/' + t.id}>
      <i class=${'bi bi-' + t.icon} aria-hidden="true"></i> ${t.label}</a>`)}
  </div>`
}

function Toast () {
  const t = toast.value
  if (!t) return null
  return html`<div class=${'toast sk-card theme-' + t.kind} role="status" onClick=${() => { toast.value = null }}>${t.text}</div>`
}

function App () {
  const r = route.value
  const id = r.path[0] || 'plan'
  const View = VIEWS[id] || PlanView
  useEffect(() => { window.scrollTo(0, 0) }, [id])
  return html`
    <${Chrome} />
    <${TabBar} current=${id} />
    <main class="page">
      ${loadError.value ? html`<div class="banner sk-card theme-offline">${loadError.value}</div>` : null}
      <${View} route=${r} />
    </main>
    <${Toast} />`
}

startMode()
startStore()
render(html`<${App} />`, document.getElementById('app'))
