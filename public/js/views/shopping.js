// Shopping tab: shopping list grouped by category, requirements, print and
// copy as text, export to signalk-checklist. It never changes stowage-mgmt
// (SPEC 7).
import { html, useState, useEffect } from '../lib.js'
import { api, enc, BASE, exportShoppingListToChecklist } from '../api.js'
import { currentPlan, config, names, lastUpdated, reportError, showToast } from '../store.js'
import { formatAmount, groupByCategory, requirementState } from '../helpers.js'
import { Panel, Btn, Toggle, Empty, Tag } from '../components.js'

function copyText (text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text)
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'absolute'
  ta.style.left = '-9999px'
  document.body.appendChild(ta)
  ta.select()
  const ok = document.execCommand('copy')
  document.body.removeChild(ta)
  return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'))
}

export function ShoppingView () {
  const plan = currentPlan.value
  const [showReq, setShowReq] = useState(false)
  const [list, setList] = useState(null)
  const [req, setReq] = useState(null)
  const planId = plan && plan.id
  useEffect(() => {
    if (!planId) return
    api.get('/plans/' + enc(planId) + '/shopping-list').then(setList).catch(reportError)
    api.get('/plans/' + enc(planId) + '/requirements').then(setReq).catch(reportError)
  }, [planId, lastUpdated.value])

  if (!plan) return html`<${Empty}>No plan yet. Create one in the Plan tab.<//>`
  const n = names.value.ingredients
  const cats = config.value ? config.value.categories.map(c => c.name) : []

  async function copy () {
    try {
      const res = await fetch(BASE + '/plans/' + enc(plan.id) + '/shopping-list.txt', { credentials: 'same-origin' })
      await copyText(await res.text())
      showToast('Shopping list copied', 'green')
    } catch (err) { reportError(err) }
  }

  async function toChecklist () {
    try {
      const created = await exportShoppingListToChecklist(plan.id)
      showToast('Exported to Checklist as "' + created.name + '"', 'green')
    } catch (err) { reportError(err) }
  }

  return html`<div class="shopping">
    <div class="toolbar no-print">
      <div class="toolbar-main"><${Toggle} value=${!showReq} onChange=${v => setShowReq(!v)} labels=${['TO BUY', 'ALL NEEDED']} /></div>
      <div class="row">
        <${Btn} onClick=${() => window.print()}><i class="bi bi-printer"></i> Print<//>
        <${Btn} onClick=${copy}><i class="bi bi-clipboard"></i> Copy<//>
        <a class="btn" href=${BASE + '/plans/' + enc(plan.id) + '/shopping-list.txt'} download=${plan.name + '.txt'}><i class="bi bi-download"></i> .txt</a>
        <${Btn} onClick=${toChecklist} disabled=${!list || !list.lines.length} title="Create a list in signalk-checklist"><i class="bi bi-list-check"></i> To Checklist<//>
      </div>
    </div>
    <h2 class="print-title">${plan.name}: ${showReq ? 'ingredients needed' : 'shopping list'} (${plan.startDate}, ${plan.days} days)</h2>
    ${list && !list.stockKnown ? html`<div class="banner sk-card theme-offline">stowage-mgmt is not available: amounts are the full plan, stock on hand is unknown.</div>` : null}
    ${showReq ? html`<${Requirements} req=${req} n=${n} cats=${cats} />` : html`<${ShoppingList} list=${list} n=${n} cats=${cats} />`}
    ${list && list.unresolved && list.unresolved.length ? html`<${Panel} theme="orange" label="Not in the ingredient list">
      <p class="sub">These recipe lines are not counted; resolve them in the recipe.</p>
      <ul class="plain">${list.unresolved.map(u => html`<li key=${u.recipeId}><a href=${'#/recipes/' + enc(u.recipeId)}>${u.recipeName}</a>: ${u.lines.join('; ')}</li>`)}</ul>
    <//>` : null}
  </div>`
}

function ShoppingList ({ list, n, cats }) {
  if (!list) return html`<p class="sub">Loading...</p>`
  if (!list.lines.length) return html`<${Empty}>Nothing to buy for this plan.<//>`
  return html`<div class="grid shop-grid">${groupByCategory(list.lines, cats).map(g => html`<${Panel} key=${g.category} label=${g.category} theme="teal">
    <table class="kv">${g.lines.map(l => l.item ? html`<tr key=${'item:' + l.itemId}>
      <td>${l.name}</td>
      <td>${l.units} x</td>
    </tr>` : html`<tr key=${l.ingredientId}>
      <td>${n[l.ingredientId] || l.ingredientId}${l.notMapped && list.stockKnown && !l.untracked ? html` <${Tag} theme="offline">not in stowage<//>` : null}</td>
      <td>${l.untracked ? 'check' : formatAmount(l.amount, l.unit)}</td>
    </tr>`)}</table>
  <//>`)}</div>`
}

const REQUIREMENT_LEGEND = [
  requirementState({ required: 1, shortfall: 0 }, true),
  requirementState({ required: 1, shortfall: 1 }, true),
  requirementState({}, false)
]

function Requirements ({ req, n, cats }) {
  if (!req) return html`<p class="sub">Loading...</p>`
  // Items planned in item slots (SPEC 2.2) count in stowage units.
  const items = (req.items || []).map(i => Object.assign({ item: true }, i))
  const lines = req.ingredients.concat(items)
  if (!lines.length) return html`<${Empty}>The plan has no recipes or items yet.<//>`
  return html`<p class="req-legend sub">${REQUIREMENT_LEGEND.map(st => html`<span key=${st.label} class=${'theme-' + st.theme}><i class=${'bi state-icon ' + st.icon} aria-hidden="true"></i>${st.label}</span>`)}</p>
  <div class="grid shop-grid">${groupByCategory(lines, cats).map(g => html`<${Panel} key=${g.category} label=${g.category} theme="teal">
    <table class="kv req">
      <tr class="sub"><td></td><td>needed</td><td>on hand</td><td>short</td></tr>
      ${g.lines.map(l => {
        const st = requirementState(l, req.stockKnown)
        const icon = html`<i class=${'bi state-icon ' + st.icon} role="img" aria-label=${st.label} title=${st.label}></i>`
        if (l.item) {
          return html`<tr key=${'item:' + l.itemId} class=${'theme-' + st.theme}>
            <td>${icon}${l.name}</td>
            <td>${l.required} x</td>
            <td>${req.stockKnown ? l.onHand + ' x' : '-'}</td>
            <td>${req.stockKnown ? l.shortfall + ' x' : '-'}</td>
          </tr>`
        }
        return html`<tr key=${l.ingredientId} class=${'theme-' + st.theme}>
          <td>${icon}${n[l.ingredientId] || l.ingredientId}</td>
          <td>${l.untracked ? '-' : formatAmount(l.required, l.unit)}</td>
          <td>${req.stockKnown && !l.untracked ? formatAmount(l.onHand, l.unit) : l.untracked && l.inStock ? 'yes' : '-'}</td>
          <td>${req.stockKnown && !l.untracked ? formatAmount(l.shortfall, l.unit) : '-'}</td>
        </tr>`
      })}
    </table>
  <//>`)}</div>`
}
