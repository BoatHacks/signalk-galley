// Step-by-step view: page 0 lists the ingredients, then one page per step.
// The page number lives in the hash (?s=2) so a reload keeps the place.
import { html, useEffect } from '../lib.js'
import { enc } from '../api.js'
import { recipesById, ingredientsById } from '../store.js'
import { formatAmount, splitSteps, stepLines, buildHash } from '../helpers.js'
import { Panel, Empty } from '../components.js'

export function RecipeSteps ({ id, page }) {
  const r = recipesById.value[id]
  const steps = r ? splitSteps(r.steps) : []
  const last = steps.length
  const raw = parseInt(page, 10)
  const cur = Number.isNaN(raw) ? 0 : Math.max(0, Math.min(last, raw))
  const go = n => {
    if (n < 0 || n > last) return
    window.location.hash = buildHash(['recipes', id, 'steps'], { s: n ? String(n) : '' })
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const onKey = e => {
      const t = e.target && e.target.tagName
      if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'ArrowRight') go(cur + 1)
      else if (e.key === 'ArrowLeft') go(cur - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cur, last, id])
  if (!r) return html`<${Empty}>Recipe not found. <a href="#/recipes">All recipes</a><//>`
  const ing = ingredientsById.value
  const used = cur > 0 ? stepLines(steps[cur - 1], r.lines, ing) : []
  const nav = html`<div class="step-nav">
    <button type="button" class="btn" disabled=${cur === 0} onClick=${() => go(cur - 1)}><i class="bi bi-arrow-left"></i> Back</button>
    ${cur < last
      ? html`<button type="button" class="btn theme-teal" onClick=${() => go(cur + 1)}>${cur === 0 ? 'Start' : 'Next'} <i class="bi bi-arrow-right"></i></button>`
      : html`<a class="btn theme-green" href=${'#/recipes/' + enc(id)}>Done</a>`}
  </div>`
  return html`<div class="step-view">
    <div class="toolbar">
      <div class="toolbar-main"><a href=${'#/recipes/' + enc(id)} class="btn"><i class="bi bi-arrow-left"></i> ${r.name}</a></div>
    </div>
    <nav class="step-index" aria-label="Steps">
      <button type="button" class="chip" aria-pressed=${cur === 0 ? 'true' : 'false'} aria-current=${cur === 0 ? 'step' : undefined} onClick=${() => go(0)}>Ingredients</button>
      ${steps.map((t, i) => html`<button type="button" class="chip" key=${i} aria-label=${'Step ' + (i + 1)}
        aria-pressed=${cur === i + 1 ? 'true' : 'false'} aria-current=${cur === i + 1 ? 'step' : undefined} onClick=${() => go(i + 1)}>${i + 1}</button>`)}
    </nav>
    <p class="sub mono">${cur === 0 ? 'Ingredients' : 'Step ' + cur + ' of ' + last}</p>
    ${cur === 0
      ? html`<${Panel} label=${'Ingredients for ' + r.yield + ' servings'}>
          <table class="kv">${r.lines.map((l, i) => {
            const g = ing[l.ingredientId]
            return html`<tr key=${i}><td>${g ? g.name : l.ingredientId}${l.note ? html` <span class="sub">${l.note}</span>` : null}</td>
              <td>${l.amount === null ? '-' : formatAmount(l.amount, g ? g.baseUnit : '')}</td></tr>`
          })}</table>
          ${r.unresolvedLines.length ? html`<div class="warn-block"><h3 class="label">Unresolved, not counted</h3>
            <ul class="plain">${r.unresolvedLines.map((t, i) => html`<li key=${i}>${t}</li>`)}</ul></div>` : null}
        <//>`
      : html`<div>
          ${cur > 1 ? html`<button type="button" class="step-side" onClick=${() => go(cur - 1)}><span class="sub mono">Previous, step ${cur - 1}</span>${steps[cur - 2]}</button>` : null}
          <${Panel} label=${'Step ' + cur} cls="step-current">
            <p class="step-text">${steps[cur - 1]}</p>
            ${used.length ? html`<h3 class="label">Needed in this step</h3>
              <table class="kv">${used.map((l, i) => {
                const g = ing[l.ingredientId]
                return html`<tr key=${i}><td>${g ? g.name : l.ingredientId}${l.note ? html` <span class="sub">${l.note}</span>` : null}</td>
                  <td>${l.amount === null ? '-' : formatAmount(l.amount, g ? g.baseUnit : '')}</td></tr>`
              })}</table>` : null}
          <//>
          ${cur < last ? html`<button type="button" class="step-side" onClick=${() => go(cur + 1)}><span class="sub mono">Next, step ${cur + 1}</span>${steps[cur]}</button>` : null}
        </div>`}
    ${nav}
  </div>`
}
