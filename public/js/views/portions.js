// Portions tab: cooked food in stock (SPEC 7), from stowage-mgmt.
import { html, useState, useEffect } from '../lib.js'
import { api, enc } from '../api.js'
import { recipesById, lastUpdated, today, reportError } from '../store.js'
import { daysBetween } from '../helpers.js'
import { Panel, Empty } from '../components.js'

export function PortionsView () {
  const [data, setData] = useState(null)
  useEffect(() => { api.get('/portions').then(setData).catch(reportError) }, [lastUpdated.value])
  if (!data) return html`<p class="sub">Loading...</p>`
  if (!data.stockKnown) return html`<div class="banner sk-card theme-offline">stowage-mgmt is not available: portions in stock are unknown.</div>`
  if (!data.portions.length) return html`<${Empty}>No cooked portions in stock.<//>`
  const list = data.portions.slice().sort((a, b) => String(a.expiresAt || '9999').localeCompare(String(b.expiresAt || '9999')))
  return html`<div class="grid">${list.map(p => {
    const r = recipesById.value[p.recipeId]
    const left = p.expiresAt ? daysBetween(today.value, p.expiresAt) : null
    const theme = p.expired ? 'red' : left !== null && left <= 1 ? 'orange' : 'teal'
    return html`<${Panel} key=${p.itemId} theme=${theme} label=${p.storage}>
      <div class="value">${p.servingsLeft === null ? '-' : p.servingsLeft}<small>servings</small></div>
      <p>${r ? html`<a href=${'#/recipes/' + enc(r.id)}>${r.name}</a>` : (p.name || p.recipeId)}</p>
      <p class="sub mono">${p.expiresAt ? (p.expired ? 'expired ' : 'keeps until ') + p.expiresAt : 'no expiry date'}</p>
    <//>`
  })}</div>`
}
