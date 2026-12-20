// Plan tab: plan picker and settings, day x meal grid with a prep row, slot,
// prep and base prep editors, prep offer, base prep offer, portion
// suggestions, expiry suggestions.
import { html, useState, useEffect, signal } from '../lib.js'
import { api, enc, canWrite, searchStowageItems } from '../api.js'
import {
  plans, currentPlan, planView, recipes, recipesById, ingredients, ingredientsById, crew, config, names, today, lastUpdated,
  selectPlan, refreshPlans, refreshPlan, reportError, showToast, stowageAvailable
} from '../store.js'
import { touchDragHandlers } from '../touchDrag.js'
import { addDays, weekday, daysBetween, parseInteger, parseDecimal, slotTheme, warningText, byName, formatAmount } from '../helpers.js'
import { Panel, Field, TextInput, Select, Btn, WriteBtn, Toggle, Choice, Tag, Empty } from '../components.js'

const wide = signal(window.matchMedia('(min-width: 900px)').matches)
window.matchMedia('(min-width: 900px)').addListener(e => { wide.value = e.matches })

async function act (fn, okText) {
  try {
    const r = await fn()
    if (okText) showToast(okText, 'green')
    await refreshPlans()
    await refreshPlan()
    return r
  } catch (err) {
    reportError(err)
    return null
  }
}

function recipeName (id) {
  const r = recipesById.value[id]
  return r ? r.name : (id || '-')
}

function ingredientOf (id) {
  return ingredientsById.value[id] || null
}

// "potatoes, peeled and boiled"
function basePrepName (ingredientId) {
  const ing = ingredientOf(ingredientId)
  if (!ing) return ingredientId
  return ing.name + (ing.basePrep ? ', ' + ing.basePrep.label : '')
}

function amountText (ingredientId, amount) {
  const ing = ingredientOf(ingredientId)
  return formatAmount(amount, ing ? ing.baseUnit : '')
}

// What a slot shows in its cell.
function slotLabel (slot, view) {
  if (!slot || slot.state === 'empty') return ''
  if (slot.recipeId) return recipeName(slot.recipeId)
  if (slot.items && slot.items.length) {
    return slot.items.map(i => i.quantity + ' x ' + (i.name || i.itemId)).join(', ')
  }
  const ps = slot.portionSource
  if (!ps) return slot.state
  if (ps.slotId) {
    const src = view.slots.find(s => s.id === ps.slotId)
    return 'leftovers: ' + (src ? recipeName(src.recipeId) : '?')
  }
  if (ps.prepId) {
    const p = view.prep.find(x => x.id === ps.prepId)
    return 'prepped: ' + (p ? recipeName(p.recipeId) : '?')
  }
  return 'portion from stock'
}

export function PlanView () {
  const plan = currentPlan.value
  const view = planView.value
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [selected, setSelected] = useState(null)
  const [focusDay, setFocusDay] = useState(0)
  const [preDays, setPreDays] = useState(0)
  const [planning, setPlanning] = useState(false)

  useEffect(() => { setSelected(null); setPreDays(0); setRepeating(false) }, [plan && plan.id])
  useEffect(() => {
    // On a phone the editor sits below the grid; bring it into view.
    if (!selected || wide.value) return
    const el = document.querySelector('.plan-layout .detail')
    if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [selected])
  useEffect(() => {
    // Start the phone view on today when the plan covers it.
    if (plan) {
      const d = daysBetween(plan.startDate, today.value)
      setFocusDay(d >= 0 && d < plan.days ? d : 0)
    }
  }, [plan && plan.id])

  if (!plans.value.length || creating) {
    return html`<${NewPlan} onDone=${() => setCreating(false)} canCancel=${plans.value.length > 0} />`
  }
  if (!plan) return html`<${PlanPicker} onNew=${() => setCreating(true)} />`

  const v = view && view.plan.id === plan.id ? view : null
  return html`<div>
    <${PlanPicker} onNew=${() => setCreating(true)} onEdit=${() => setEditing(!editing)} onRepeat=${() => setRepeating(!repeating)} />
    ${editing ? html`<${PlanSettings} plan=${plan} onDone=${() => setEditing(false)} />` : null}
    ${repeating ? html`<${RepeatPlan} plan=${plan} onDone=${() => setRepeating(false)} />` : null}
    ${v ? html`
      <${PrepOffer} plan=${plan} />
      <${BasePrepOffer} plan=${plan} />
      ${canWrite.value ? html`<div class="row"><${Btn} small theme=${planning ? 'green' : undefined} onClick=${() => setPlanning(!planning)} title="Drag recipes onto empty slots"><i class="bi bi-grid-3x2-gap"></i> Planning mode<//></div>` : null}
      ${planning && canWrite.value ? html`<${RecipePalette} view=${v} selected=${selected} />` : null}
      <div class=${'plan-layout' + (selected && wide.value ? ' with-detail' : '')}>
        <${Grid} view=${v} selected=${selected} onSelect=${setSelected} planning=${planning && canWrite.value}
          focusDay=${focusDay} setFocusDay=${setFocusDay} preDays=${preDays} setPreDays=${setPreDays} />
        ${selected ? html`<div class="detail">
          ${selected.kind === 'slot' ? html`<${SlotEditor} key=${selected.day + ':' + selected.mealId} view=${v} day=${selected.day} mealId=${selected.mealId} onClose=${() => setSelected(null)} />` : null}
          ${selected.kind === 'prep' ? html`<${PrepEditor} key=${'p' + (selected.id || 'new' + selected.day)} view=${v} prepId=${selected.id} day=${selected.day} onClose=${() => setSelected(null)} />` : null}
          ${selected.kind === 'basePrep' ? html`<${BasePrepEditor} key=${'b' + (selected.id || 'new' + selected.day)} view=${v} basePrepId=${selected.id} day=${selected.day} onClose=${() => setSelected(null)} />` : null}
          ${selected.kind === 'day' ? html`<${DayEditor} key=${'d' + selected.day} view=${v} day=${selected.day} onClose=${() => setSelected(null)} />` : null}
        </div>` : null}
      </div>
      <${PortionSuggestions} plan=${plan} />
      ${plan.state === 'active' ? html`<${ExpiringSuggestions} />` : null}
    ` : html`<p class="sub">Loading plan...</p>`}
  </div>`
}

function PlanPicker ({ onNew, onEdit, onRepeat }) {
  const plan = currentPlan.value
  const list = plans.value
  async function setState (state) {
    if (state === 'archived' && !window.confirm('Archive "' + plan.name + '"? An archived plan cannot be reopened.')) return
    await act(() => api.put('/plans/' + enc(plan.id), { state }), 'Plan is ' + state)
  }
  async function remove () {
    if (!window.confirm('Delete plan "' + plan.name + '"? Its slots and prep sessions are deleted too.')) return
    await act(() => api.del('/plans/' + enc(plan.id)), 'Plan deleted')
    selectPlan(null)
  }
  return html`<div class="toolbar">
    <div class="toolbar-main">
      <select aria-label="Plan" value=${plan ? plan.id : ''} onChange=${e => selectPlan(e.target.value)}>
        ${plan ? null : html`<option value="">Choose a plan</option>`}
        ${list.map(p => html`<option value=${p.id} selected=${plan && p.id === plan.id}>${p.name} (${p.state}, ${p.startDate})</option>`)}
      </select>
    </div>
    ${plan ? html`<${Tag} theme=${plan.state === 'active' ? 'green' : plan.state === 'draft' ? 'teal' : 'offline'}>${plan.state}<//>` : null}
    <div class="row">
      ${plan && onEdit ? html`<${WriteBtn} onClick=${onEdit}>Edit<//>` : null}
      ${plan && onRepeat ? html`<${WriteBtn} onClick=${onRepeat}>Repeat<//>` : null}
      ${plan && plan.state === 'draft' ? html`<${WriteBtn} theme="green" onClick=${() => setState('active')}>Activate<//>` : null}
      ${plan && plan.state === 'active' ? html`<${WriteBtn} onClick=${() => setState('archived')}>Archive<//>` : null}
      ${plan ? html`<${WriteBtn} theme="red" onClick=${remove}>Delete<//>` : null}
      <${WriteBtn} onClick=${onNew}>New plan<//>
    </div>
  </div>`
}

function NewPlan ({ onDone, canCancel }) {
  const [name, setName] = useState('')
  const [start, setStart] = useState(today.value)
  const [days, setDays] = useState('7')
  async function submit (e) {
    e.preventDefault()
    const d = parseInteger(days)
    if (!name.trim()) return reportError('Name is required')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return reportError('Start date must be YYYY-MM-DD')
    if (!(d >= 1)) return reportError('Days must be a whole number of at least 1')
    try {
      const plan = await api.post('/plans', { name: name.trim(), startDate: start, days: d })
      await refreshPlans()
      selectPlan(plan.id)
      onDone()
    } catch (err) { reportError(err) }
  }
  if (!canWrite.value) return html`<${Empty}>No plans yet.<//>`
  return html`<${Panel} label="New plan">
    <form onSubmit=${submit} class="form-grid">
      <${Field} label="Name"><${TextInput} value=${name} onInput=${setName} placeholder="Summer cruise" /><//>
      <${Field} label="Start date"><${TextInput} value=${start} onInput=${setStart} placeholder="YYYY-MM-DD" /><//>
      <${Field} label="Days"><${TextInput} value=${days} onInput=${setDays} inputmode="numeric" /><//>
      <div class="row">
        <${Btn} type="submit" theme="green">Create<//>
        ${canCancel ? html`<${Btn} onClick=${onDone}>Cancel<//>` : null}
      </div>
    </form>
    <p class="sub">The plan gets the default meals and every crew member on board each day; change both afterwards.</p>
  <//>`
}

// SPEC 3.5: copy this plan into a new draft, choosing meals, prep and crew.
function RepeatPlan ({ plan, onDone }) {
  const [name, setName] = useState(plan.name)
  const [start, setStart] = useState(today.value)
  const [parts, setParts] = useState({ meals: true, prep: true, crew: true })
  const [onBoard, setOnBoard] = useState(crew.value.map(c => c.id))
  const setPart = (k, val) => setParts(Object.assign({}, parts, { [k]: val }))
  async function submit (e) {
    e.preventDefault()
    if (!name.trim()) return reportError('Name is required')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return reportError('Start date must be YYYY-MM-DD')
    const include = Object.keys(parts).filter(k => parts[k])
    const body = { name: name.trim(), startDate: start, include }
    if (!parts.crew) body.crew = onBoard
    try {
      const created = await api.post('/plans/' + enc(plan.id) + '/repeat', body)
      await refreshPlans()
      selectPlan(created.id)
      showToast('Plan "' + created.name + '" created', 'green')
      onDone()
    } catch (err) { reportError(err) }
  }
  return html`<${Panel} label=${'Repeat "' + plan.name + '"'}>
    <form onSubmit=${submit} class="form-grid">
      <${Field} label="Name"><${TextInput} value=${name} onInput=${setName} /><//>
      <${Field} label="Start date"><${TextInput} value=${start} onInput=${setStart} placeholder="YYYY-MM-DD" /><//>
      <${Field} label="Meals"><${Choice} value=${parts.meals} onChange=${val => setPart('meals', val)} options=${[{ value: true, label: 'COPY' }, { value: false, label: 'SKIP' }]} /><//>
      <${Field} label="Prep"><${Choice} value=${parts.prep} onChange=${val => setPart('prep', val)} options=${[{ value: true, label: 'COPY' }, { value: false, label: 'SKIP' }]} /><//>
      <${Field} label="Crew per day"><${Choice} value=${parts.crew} onChange=${val => setPart('crew', val)} options=${[{ value: true, label: 'COPY' }, { value: false, label: 'PICK' }]} /><//>
      ${parts.crew ? null : html`<div class="span-all">
        <h3 class="label">On board every day</h3>
        ${crew.value.length ? html`<div class="chips">${crew.value.map(c => {
          const on = onBoard.indexOf(c.id) >= 0
          return html`<button type="button" class="chip" aria-pressed=${on ? 'true' : 'false'} key=${c.id}
            onClick=${() => setOnBoard(on ? onBoard.filter(x => x !== c.id) : onBoard.concat([c.id]))}>${c.name}</button>`
        })}</div>` : html`<${Empty}>No crew yet. Add them in the Crew tab.<//>`}
      </div>`}
      <div class="row span-all">
        <${Btn} type="submit" theme="green">Create draft<//>
        <${Btn} onClick=${onDone}>Cancel<//>
      </div>
    </form>
    <p class="sub">Days, meal times and passage days are always copied. ${parts.prep || !parts.meals ? '' : 'Meals that ate prepped food are cooked fresh on the day. '}Diet tags, allergies and dislikes come from the Crew tab. The shopping list uses the stock in stowage when you open it.</p>
  <//>`
}

function PlanSettings ({ plan, onDone }) {
  const [name, setName] = useState(plan.name)
  const [start, setStart] = useState(plan.startDate)
  const [days, setDays] = useState(String(plan.days))
  const [meals, setMeals] = useState(plan.meals.map(m => ({ id: m.id, name: m.name, time: m.time || '' })))
  function setMeal (i, k, val) {
    setMeals(meals.map((m, j) => j === i ? Object.assign({}, m, { [k]: val }) : m))
  }
  function move (i, d) {
    const j = i + d
    if (j < 0 || j >= meals.length) return
    const next = meals.slice()
    const t = next[i]; next[i] = next[j]; next[j] = t
    setMeals(next)
  }
  async function save (e) {
    e.preventDefault()
    const d = parseInteger(days)
    if (!(d >= 1)) return reportError('Days must be a whole number of at least 1')
    const removedMeals = plan.meals.filter(m => !meals.some(x => x.id === m.id)).length
    if ((d < plan.days || removedMeals) &&
      !window.confirm('Shortening the plan or removing a meal deletes its slots, cooked ones included. Continue?')) return
    const body = {
      name: name.trim(),
      startDate: start,
      days: d,
      meals: meals.filter(m => m.name.trim()).map(m => {
        const out = { name: m.name.trim(), time: m.time || null }
        if (m.id) out.id = m.id
        return out
      })
    }
    const r = await act(() => api.put('/plans/' + enc(plan.id), body), 'Plan saved')
    if (r) onDone()
  }
  return html`<${Panel} label="Plan settings">
    <form onSubmit=${save}>
      <div class="form-grid">
        <${Field} label="Name"><${TextInput} value=${name} onInput=${setName} /><//>
        <${Field} label="Start date"><${TextInput} value=${start} onInput=${setStart} placeholder="YYYY-MM-DD" /><//>
        <${Field} label="Days"><${TextInput} value=${days} onInput=${setDays} inputmode="numeric" /><//>
      </div>
      <h3 class="label">Meals</h3>
      ${meals.map((m, i) => html`<div class="meal-row" key=${m.id || 'n' + i}>
        <input type="text" aria-label="Meal name" value=${m.name} onInput=${e => setMeal(i, 'name', e.target.value)} />
        <input type="text" aria-label="Time" class="time" placeholder="HH:MM" value=${m.time} onInput=${e => setMeal(i, 'time', e.target.value)} />
        <${Btn} small title="Move up" onClick=${() => move(i, -1)}><i class="bi bi-arrow-up"></i><//>
        <${Btn} small title="Move down" onClick=${() => move(i, 1)}><i class="bi bi-arrow-down"></i><//>
        <${Btn} small theme="red" title="Remove" onClick=${() => setMeals(meals.filter((x, j) => j !== i))}><i class="bi bi-x-lg"></i><//>
      </div>`)}
      <div class="row">
        <${Btn} onClick=${() => setMeals(meals.concat([{ name: '', time: '' }]))}>Add meal<//>
        <${Btn} type="submit" theme="green">Save<//>
        <${Btn} onClick=${onDone}>Cancel<//>
      </div>
    </form>
  <//>`
}

// Grid cell badge: conflict count, or a dislike count when only dislikes apply.
function warnBadge (w) {
  const hard = w.filter(x => x.kind !== 'dislike').length
  if (hard) return html`<span class="sub warn"><i class="bi bi-exclamation-triangle"></i> ${hard}</span>`
  if (w.length) return html`<span class="sub"><i class="bi bi-hand-thumbs-down"></i> ${w.length}</span>`
  return null
}

function warningsFor (view, slotId) {
  return view.conflicts.filter(c => c.slotId === slotId)
}

function Grid ({ view, selected, onSelect, planning, focusDay, setFocusDay, preDays, setPreDays }) {
  const plan = view.plan
  const minPrep = view.prep.concat(view.basePrep || []).reduce((m, p) => Math.min(m, p.day), 0)
  const first = Math.min(minPrep, -preDays)
  const allDays = []
  for (let d = first; d < plan.days; d++) allDays.push(d)
  const days = wide.value ? allDays : [Math.max(first, Math.min(focusDay, plan.days - 1))]
  const todayIdx = daysBetween(plan.startDate, today.value)
  const slotAt = (d, mealId) => view.slots.find(s => s.day === d && s.mealId === mealId)
  const isSel = (kind, a, b) => selected && selected.kind === kind && (kind === 'slot' ? selected.day === a && selected.mealId === b : kind === 'prep' ? selected.id === a && (a || selected.day === b) : kind === 'basePrep' ? selected.id === a && (a || selected.day === b) : selected.day === a)

  const dayHeader = d => {
    const info = plan.dayInfo[d] || { crew: [], passage: false }
    const date = addDays(plan.startDate, d)
    return html`<button type="button" class=${'day-head' + (d === todayIdx ? ' today' : '') + (isSel('day', d) ? ' sel' : '')}
      onClick=${() => d >= 0 && onSelect({ kind: 'day', day: d })} disabled=${d < 0}>
      <span class="mono">${weekday(date)} ${date.slice(5)}</span>
      <span class="sub">${d < 0 ? 'before departure' : html`<i class="bi bi-person"></i> ${info.crew.length}${info.passage ? html` <i class="bi bi-water" title="passage"></i> passage` : ''}`}</span>
    </button>`
  }

  const prepCell = d => html`<div class="cell prep-cell">
    ${view.prep.filter(p => p.day === d).map(p => html`<button type="button" key=${p.id}
      class=${'slot sk-card theme-' + (p.state === 'cooking' ? 'red' : p.state === 'cooked' ? 'green' : p.state === 'skipped' ? 'offline' : 'teal') + (isSel('prep', p.id) ? ' sel' : '') + (p.state === 'cooking' ? ' pulse' : '')}
      onClick=${() => onSelect({ kind: 'prep', id: p.id })}>
      <span class="slot-name">${recipeName(p.recipeId)}</span>
      <span class="sub mono">${p.servings} x ${p.storage}${p.state !== 'planned' ? ' / ' + p.state : ''}</span>
    </button>`)}
    ${(view.basePrep || []).filter(b => b.day === d).map(b => html`<button type="button" key=${b.id}
      class=${'slot sk-card theme-' + (b.state === 'cooking' ? 'red' : b.state === 'cooked' ? 'green' : b.state === 'skipped' ? 'offline' : 'teal') + (isSel('basePrep', b.id) ? ' sel' : '') + (b.state === 'cooking' ? ' pulse' : '')}
      onClick=${() => onSelect({ kind: 'basePrep', id: b.id })}>
      <span class="slot-name"><i class="bi bi-basket"></i> ${basePrepName(b.ingredientId)}</span>
      <span class="sub mono">${b.amount > 0 ? amountText(b.ingredientId, b.amount) : 'from stock'} / ${b.slotIds.length} meal${b.slotIds.length === 1 ? '' : 's'}${b.state !== 'planned' ? ' / ' + b.state : ''}</span>
    </button>`)}
    ${canWrite.value ? html`<button type="button" class=${'add-prep' + (isSel('prep', null, d) ? ' sel' : '')} onClick=${() => onSelect({ kind: 'prep', id: null, day: d })}>
      <i class="bi bi-plus"></i> prep</button>` : null}
    ${canWrite.value ? html`<button type="button" class=${'add-prep' + (isSel('basePrep', null, d) ? ' sel' : '')} onClick=${() => onSelect({ kind: 'basePrep', id: null, day: d })}>
      <i class="bi bi-plus"></i> base prep</button>` : null}
  </div>`

  const slotCell = (d, meal) => {
    if (d < 0) return html`<div class="cell"></div>`
    const slot = slotAt(d, meal.id)
    const w = slot ? warningsFor(view, slot.id) : []
    const theme = slotTheme(slot, w)
    const isEmpty = !slot || slot.state === 'empty'
    const movable = planning && slot && (slot.state === 'planned' || slot.state === 'skipped')
    const canDrop = planning && (!slot || (slot.state !== 'cooked' && slot.state !== 'cooking'))
    const drop = canDrop ? {
      draggable: movable ? 'true' : undefined,
      onDragStart: movable ? e => { dragChip = { move: { day: d, meal: meal.id } }; e.dataTransfer.setData('text/plain', 'slot'); e.dataTransfer.effectAllowed = 'move' } : undefined,
      onDragEnd: movable ? () => { dragChip = null } : undefined,
      ...(movable ? touchDragHandlers({ day: d, meal: meal.id }, (from, to) => moveSlot(view.plan.id, from, to)) : {}),
      onDragOver: e => { if (dragChip && !(dragChip.move && dragChip.move.day === d && dragChip.move.meal === meal.id) && (isEmpty || dragChip.move)) { e.preventDefault(); e.currentTarget.classList.add('drop-over') } },
      onDragLeave: e => e.currentTarget.classList.remove('drop-over'),
      onDrop: e => {
        e.preventDefault()
        e.currentTarget.classList.remove('drop-over')
        const chip = dragChip
        dragChip = null
        if (!chip) return
        if (chip.move) moveSlot(view.plan.id, chip.move, { day: d, meal: meal.id })
        else if (isEmpty) placeChip(view.plan.id, d, meal.id, chip)
      }
    } : {}
    return html`<button type="button" ...${drop} data-drop-day=${canDrop && (isEmpty || movable) ? d : undefined} data-drop-meal=${canDrop && (isEmpty || movable) ? meal.id : undefined} class=${'cell slot sk-card theme-' + theme + (isSel('slot', d, meal.id) ? ' sel' : '') + (slot && slot.state === 'cooking' ? ' pulse' : '') + (isEmpty ? ' empty' : '') + (canDrop && isEmpty ? ' droppable' : '') + (movable ? ' movable' : '')}
      onClick=${() => onSelect({ kind: 'slot', day: d, mealId: meal.id })}>
      <span class="slot-name">${slotLabel(slot, view) || html`<span class="sub">-</span>`}</span>
      ${slot && slot.state !== 'planned' && slot.state !== 'empty' ? html`<span class="sub">${slot.state === 'cooking' ? 'cook failed, retry' : slot.state}</span>` : null}
      ${warnBadge(w)}
    </button>`
  }

  return html`<div class="plan-grid-wrap">
    ${wide.value ? html`<div class="row grid-tools">
      <${Btn} small onClick=${() => setPreDays(preDays + 1)} title="Show one more day before departure for prep">
        <i class="bi bi-chevron-double-left"></i> day before<//>
    </div>` : html`<div class="day-nav">
      <${Btn} onClick=${() => setFocusDay(Math.max(first, focusDay - 1))} title="Previous day"><i class="bi bi-chevron-left"></i><//>
      ${dayHeader(days[0])}
      <${Btn} onClick=${() => setFocusDay(Math.min(plan.days - 1, focusDay + 1))} title="Next day"><i class="bi bi-chevron-right"></i><//>
    </div>`}
    <div class="plan-grid" style=${'grid-template-columns: ' + (wide.value ? '7.5rem ' : '6rem ') + 'repeat(' + days.length + ', minmax(' + (wide.value ? '9rem' : '0') + ', 1fr))'}>
      ${wide.value ? html`<div class="corner"></div>${days.map(d => html`<div class="head" key=${'h' + d}>${dayHeader(d)}</div>`)}` : null}
      <div class="row-label">prep</div>
      ${days.map(d => html`<div key=${'p' + d}>${prepCell(d)}</div>`)}
      ${plan.meals.map(meal => html`
        <div class="row-label" key=${'l' + meal.id}>${meal.name}${meal.time ? html`<span class="sub mono"> ${meal.time}</span>` : null}</div>
        ${days.map(d => html`<div key=${meal.id + d}>${slotCell(d, meal)}</div>`)}
      `)}
    </div>
    ${!wide.value && minPrep >= 0 ? html`<div class="row"><${Btn} small onClick=${() => { setPreDays(preDays + 1); setFocusDay(-preDays - 1) }}>Prep before departure<//></div>` : null}
  </div>`
}

// A chip is { label, recipeId } or { label, portionSource: { slotId | prepId | itemId } }.
let dragChip = null

function placeChip (planId, day, mealId, chip) {
  const body = chip.recipeId ? { recipeId: chip.recipeId } : { portionSource: chip.portionSource }
  return act(() => api.put('/plans/' + enc(planId) + '/slots/' + day + '/' + enc(mealId), body), 'Planned ' + chip.label)
}

function moveSlot (planId, from, to) {
  return act(() => api.post('/plans/' + enc(planId) + '/slots/move', { from, to }), 'Moved')
}

// Planning mode: recipe chips to drag onto empty slots. Mouse drag works
// directly; on touch screens a planned slot is picked up with a long press,
// and tapping a chip fills the selected empty slot.
function RecipePalette ({ view, selected }) {
  const [filter, setFilter] = useState('')
  const [stockPortions, setStockPortions] = useState([])
  const q = filter.trim().toLowerCase()
  useEffect(() => {
    if (!stowageAvailable.value) return
    api.get('/portions').then(r => setStockPortions(r.portions || [])).catch(() => {})
  }, [view.plan.id])
  const plan = view.plan
  const dayOf = d => ' (day ' + (d + 1) + ')'
  // Favourites first, then by name; the hint shows days since the last cook.
  const chips = recipes.value.slice().sort((a, b) => (b.favourite ? 1 : 0) - (a.favourite ? 1 : 0) || byName(a, b))
    .filter(r => !q || r.name.toLowerCase().indexOf(q) >= 0 || (r.tags || []).some(t => String(t).toLowerCase().indexOf(q) >= 0))
    .map(r => {
      const ago = r.lastCookedAt ? daysBetween(r.lastCookedAt, today.value) : null
      return { key: 'r' + r.id, label: r.name, recipeId: r.id, favourite: r.favourite, hint: ago === null ? null : ago <= 0 ? 'today' : ago + ' d ago', recent: ago !== null && ago <= 7 }
    })
  const leftovers = []
  view.slots.filter(s => s.recipeId && s.state !== 'skipped' && s.cookedServings > s.eatenServings).forEach(s => {
    leftovers.push({ key: 's' + s.id, label: 'Leftover: ' + recipeName(s.recipeId) + dayOf(s.day), search: recipeName(s.recipeId), portionSource: { slotId: s.id } })
  })
  view.prep.filter(p => p.state !== 'skipped').forEach(p => {
    leftovers.push({ key: 'p' + p.id, label: 'Prepped: ' + recipeName(p.recipeId) + dayOf(p.day), search: recipeName(p.recipeId), portionSource: { prepId: p.id } })
  })
  stockPortions.forEach(p => {
    leftovers.push({ key: 'i' + p.itemId, label: 'In stock: ' + (p.name || recipeName(p.recipeId)), search: p.name || recipeName(p.recipeId), portionSource: { itemId: p.itemId } })
  })
  const list = leftovers.filter(c => !q || c.search.toLowerCase().indexOf(q) >= 0 || 'leftover prepped in stock'.indexOf(q) >= 0).concat(chips)
  const target = selected && selected.kind === 'slot' ? view.slots.find(s => s.day === selected.day && s.mealId === selected.mealId) : null
  const targetEmpty = selected && selected.kind === 'slot' && (!target || target.state === 'empty')
  const meal = targetEmpty ? view.plan.meals.find(m => m.id === selected.mealId) : null
  return html`<${Panel} label="Recipes" cls="recipe-palette">
    <${TextInput} value=${filter} onInput=${setFilter} placeholder="Filter by name or tag" />
    <p class="sub">${targetEmpty ? 'Drag a recipe or leftover onto an empty slot, or tap one to fill ' + (meal ? meal.name : '') + ' on day ' + (selected.day + 1) + '.' : 'Drag a recipe or leftover onto an empty slot, or select an empty slot and tap a chip.'}</p>
    <div class="chips recipe-chips">
      ${list.map(c => html`<button type="button" key=${c.key} class=${'chip' + (c.portionSource ? ' portion-chip' : '') + (c.recent ? ' recent' : '')} draggable="true" title=${c.hint ? 'cooked ' + c.hint : undefined}
        onDragStart=${e => { dragChip = c; e.dataTransfer.setData('text/plain', c.label); e.dataTransfer.effectAllowed = 'copy' }}
        onDragEnd=${() => { dragChip = null }}
        onClick=${() => { if (targetEmpty) placeChip(plan.id, selected.day, selected.mealId, c) }}>${c.favourite ? html`<i class="bi bi-star-fill"></i> ` : null}${c.label}${c.hint ? html` <span class="sub">${c.hint}</span>` : null}</button>`)}
      ${list.length ? null : html`<span class="sub">No recipe matches.</span>`}
    </div>
  <//>`
}

function crewCount (plan, day) {
  const info = plan.dayInfo[day]
  return info ? info.crew.length : 0
}

function SlotEditor ({ view, day, mealId, onClose }) {
  const plan = view.plan
  const meal = plan.meals.find(m => m.id === mealId)
  const slot = view.slots.find(s => s.day === day && s.mealId === mealId)
  const locked = slot && (slot.state === 'cooked' || slot.state === 'cooking')
  const [mode, setMode] = useState(slot && slot.portionSource ? 'portion' : slot && slot.items && slot.items.length ? 'items' : 'recipe')
  const [items, setItems] = useState(slot && slot.items ? slot.items.map(i => ({ itemId: i.itemId, name: i.name, quantity: String(i.quantity) })) : [])
  const [recipeId, setRecipeId] = useState(slot && slot.recipeId ? slot.recipeId : '')
  const [filter, setFilter] = useState('')
  const [servings, setServings] = useState(slot && slot.cookedServings !== null && slot.cookedServings !== undefined ? String(slot.cookedServings) : '')
  const [eaten, setEaten] = useState(slot && slot.eatenServings !== null && slot.eatenServings !== undefined ? String(slot.eatenServings) : '')
  const [storage, setStorage] = useState(slot && slot.leftoverStorage ? slot.leftoverStorage : 'chilled')
  const ps = slot && slot.portionSource
  const [source, setSource] = useState(ps ? (ps.slotId ? 'slot:' + ps.slotId : ps.prepId ? 'prep:' + ps.prepId : 'item:' + ps.itemId) : '')
  const [stockPortions, setStockPortions] = useState([])
  const crewN = crewCount(plan, day)
  const warnings = slot ? warningsFor(view, slot.id) : []
  const servedBy = slot ? (view.basePrep || []).filter(b => b.state !== 'skipped' && b.slotIds.indexOf(slot.id) >= 0) : []

  useEffect(() => {
    if (mode !== 'portion' || !stowageAvailable.value) return
    api.get('/portions').then(r => setStockPortions(r.portions || [])).catch(() => {})
  }, [mode])

  const recipeOptions = recipes.value.slice().sort(byName)
    .filter(r => !filter || r.name.toLowerCase().indexOf(filter.toLowerCase()) >= 0 || r.id === recipeId)
    .map(r => ({ value: r.id, label: r.name + (r.heavyWeather ? ' (heavy weather)' : '') + (r.needsFridge ? ' (fridge)' : '') }))

  const sourceOptions = []
  view.slots.filter(s => s.recipeId && s.day <= day && !(s.day === day && s.mealId === mealId) && s.state !== 'skipped')
    .forEach(s => {
      const m = plan.meals.find(x => x.id === s.mealId)
      sourceOptions.push({ value: 'slot:' + s.id, label: 'Leftovers: ' + recipeName(s.recipeId) + ' (day ' + (s.day + 1) + ' ' + (m ? m.name : '') + ')' })
    })
  view.prep.filter(p => p.day <= day && p.state !== 'skipped').forEach(p => {
    sourceOptions.push({ value: 'prep:' + p.id, label: 'Prepped: ' + recipeName(p.recipeId) + ' (' + p.storage + ', day ' + (p.day + 1) + ')' })
  })
  stockPortions.forEach(p => {
    sourceOptions.push({ value: 'item:' + p.itemId, label: 'In stock: ' + (p.name || recipeName(p.recipeId)) + (p.servingsLeft !== null ? ' (' + p.servingsLeft + ' left)' : '') })
  })

  const path = '/plans/' + enc(plan.id) + '/slots/' + day + '/' + enc(mealId)
  async function save () {
    const e = parseDecimal(eaten)
    if (Number.isNaN(e)) return reportError('Eaten servings must be a number')
    let body
    if (mode === 'items') {
      if (!items.length) return reportError('Add at least one stowage item')
      const list = []
      for (const it of items) {
        const q = parseInteger(it.quantity)
        if (!(q >= 1)) return reportError('Quantity of ' + (it.name || it.itemId) + ' must be a whole number of at least 1')
        list.push({ itemId: it.itemId, name: it.name, quantity: q })
      }
      body = { items: list }
    } else if (mode === 'recipe') {
      if (!recipeId) return reportError('Choose a recipe')
      const s = parseDecimal(servings)
      if (Number.isNaN(s)) return reportError('Servings must be a number')
      body = { recipeId }
      if (s !== null) body.servings = s
      if (e !== null) body.eaten = e
      body.leftoverStorage = storage
    } else {
      if (!source) return reportError('Choose where the portion comes from')
      const i = source.indexOf(':')
      const k = source.slice(0, i)
      const ref = {}
      ref[k === 'slot' ? 'slotId' : k === 'prep' ? 'prepId' : 'itemId'] = source.slice(i + 1)
      body = { portionSource: ref }
      if (e !== null) body.eaten = e
    }
    await act(() => api.put(path, body), 'Saved')
  }
  async function clear () { await act(() => api.put(path, {}), 'Cleared') }
  async function skip () { await act(() => api.post(path + '/skip'), 'Skipped') }
  async function cook () {
    const what = slot.items && slot.items.length ? 'Eat ' + slotLabel(slot, view) + '? This takes the items out of stowage-mgmt.'
      : 'Cook ' + slotLabel(slot, view) + '? This takes the ingredients out of stowage-mgmt.'
    if (!window.confirm(what)) return
    const r = await act(() => api.post(path + '/cook'))
    if (r) showToast(r.warnings && r.warnings.length ? 'Cooked. ' + r.warnings.join('; ') : 'Cooked', r.warnings && r.warnings.length ? 'orange' : 'green')
  }

  const date = addDays(plan.startDate, day)
  return html`<${Panel} label=${(meal ? meal.name : '') + ' / ' + weekday(date) + ' ' + date} theme=${slotTheme(slot, warnings)}>
    <div class="row close-row"><${Btn} small onClick=${onClose} title="Close"><i class="bi bi-x-lg"></i><//></div>
    ${warnings.length ? html`<ul class="warnings">${warnings.map((w, i) => html`<li key=${i}><i class=${w.kind === 'dislike' ? 'bi bi-hand-thumbs-down' : 'bi bi-exclamation-triangle'}></i> ${warningText(w, names.value)}</li>`)}</ul>` : null}
    ${servedBy.map(b => html`<p class="sub" key=${b.id}><i class="bi bi-basket"></i> ${basePrepName(b.ingredientId)} ${b.amount > 0 ? 'from base prep on day ' + (b.day + 1) + (b.state === 'cooked' ? ' (cooked)' : '') : 'from prepared stock'}</p>`)}
    ${slot && slot.state === 'cooked' ? html`<p class="sub">Cooked on ${slot.cookedAt}.</p>` : null}
    ${slot && slot.state === 'cooking' ? html`<p class="warn">The cook stopped part-way. Cook again to finish the remaining stock changes.</p>` : null}
    ${slot && slot.state === 'skipped' ? html`<p class="sub">Skipped. Save a recipe, portion or items to plan it again.</p>` : null}
    ${locked && slot.items && slot.items.length ? html`<ul class="plain">${slot.items.map(i => html`<li key=${i.itemId}>${i.quantity} x ${i.name || i.itemId}</li>`)}</ul>` : null}
    ${locked ? null : html`
      <div class="field"><${Choice} value=${mode} onChange=${setMode} disabled=${!canWrite.value}
        options=${[{ value: 'recipe', label: 'RECIPE' }, { value: 'portion', label: 'PORTION' }, { value: 'items', label: 'ITEMS' }]} /></div>
      ${mode === 'items' ? html`<${SlotItems} items=${items} onChange=${setItems} />` : mode === 'recipe' ? html`
        <${Field} label="Find recipe"><${TextInput} value=${filter} onInput=${setFilter} placeholder="name" /><//>
        <${Field} label="Recipe"><${Select} value=${recipeId} onChange=${setRecipeId} options=${recipeOptions} empty="-" /><//>
        <div class="form-grid">
          <${Field} label="Servings cooked" hint=${'blank: crew on board (' + crewN + ')'}><${TextInput} value=${servings} onInput=${setServings} inputmode="decimal" /><//>
          <${Field} label="Eaten at this meal" hint=${'blank: ' + crewN}><${TextInput} value=${eaten} onInput=${setEaten} inputmode="decimal" /><//>
          <${Field} label="Leftovers go"><${Select} value=${storage} onChange=${setStorage} options=${['chilled', 'frozen']} /><//>
        </div>
      ` : html`
        <${Field} label="Portion from"><${Select} value=${source} onChange=${setSource} options=${sourceOptions} empty="-" /><//>
        ${!stowageAvailable.value ? html`<p class="sub">Portions in stock need stowage-mgmt.</p>` : null}
        <${Field} label="Servings eaten" hint=${'blank: ' + crewN}><${TextInput} value=${eaten} onInput=${setEaten} inputmode="decimal" /><//>
      `}
    `}
    <div class="row">
      ${locked ? null : html`<${WriteBtn} theme="green" onClick=${save}>Save<//>`}
      ${slot && slot.state === 'planned' ? html`<${WriteBtn} onClick=${skip}>Skip<//>` : null}
      ${slot && (slot.state === 'planned' || slot.state === 'cooking') ? html`<${WriteBtn} theme="orange" onClick=${cook} disabled=${!stowageAvailable.value} title=${stowageAvailable.value ? '' : 'needs stowage-mgmt'}>${slot.state === 'cooking' ? 'Retry cook' : 'Cook'}<//>` : null}
      ${slot && !locked && slot.state !== 'empty' ? html`<${WriteBtn} theme="red" onClick=${clear}>Clear<//>` : null}
    </div>
  <//>`
}

// Item slot editor (SPEC 2.2): stowage items with whole-unit quantities.
// Search goes to stowage-mgmt's REST API from the browser, like the mapping
// item picker.
function SlotItems ({ items, onChange }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState([])
  const [portionIds, setPortionIds] = useState({})
  useEffect(() => {
    // Portion items are eaten through a portion source; keep them out.
    if (!stowageAvailable.value) return
    api.get('/portions').then(r => {
      const ids = {}
      ;(r.portions || []).forEach(p => { ids[p.itemId] = true })
      setPortionIds(ids)
    }).catch(() => {})
  }, [])
  useEffect(() => {
    if (!q.trim() || !stowageAvailable.value) { setResults([]); return }
    let live = true
    const t = setTimeout(() => {
      searchStowageItems(q.trim()).then(r => { if (live) setResults(r.filter(it => !portionIds[it.id]).slice(0, 20)) }).catch(() => { if (live) setResults([]) })
    }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [q, portionIds])
  function add (it) {
    if (items.some(x => x.itemId === it.id)) return
    onChange(items.concat([{ itemId: it.id, name: it.name, quantity: '1' }]))
  }
  function setQty (i, value) {
    onChange(items.map((x, j) => j === i ? Object.assign({}, x, { quantity: value }) : x))
  }
  return html`<div class="slot-items">
    ${items.length ? html`<table class="kv">${items.map((it, i) => html`<tr key=${it.itemId}>
      <td>${it.name || it.itemId}</td>
      <td><input type="text" inputmode="numeric" class="qty" value=${it.quantity} onInput=${e => setQty(i, e.target.value)} aria-label=${'Quantity of ' + (it.name || it.itemId)} />
        <${Btn} small theme="red" onClick=${() => onChange(items.filter((x, j) => j !== i))} title="Remove"><i class="bi bi-x-lg"></i><//></td>
    </tr>`)}</table>` : html`<p class="sub">No items yet. Quantities count whole stowage units.</p>`}
    ${stowageAvailable.value ? html`
      <${Field} label="Search stowage-mgmt"><${TextInput} value=${q} onInput=${setQ} placeholder="trail mix, apples" /><//>
      <ul class="pick">${results.map(it => html`<li key=${it.id}>
        <button type="button" class="chip" aria-pressed=${items.some(x => x.itemId === it.id) ? 'true' : 'false'} onClick=${() => add(it)}>
          ${it.name} <span class="sub mono">x${it.actual_quantity}</span></button></li>`)}</ul>
    ` : html`<p class="sub">Adding items needs stowage-mgmt.</p>`}
  </div>`
}

function PrepEditor ({ view, prepId, day, onClose }) {
  const plan = view.plan
  const prep = prepId ? view.prep.find(p => p.id === prepId) : null
  const d = prep ? prep.day : day
  const [recipeId, setRecipeId] = useState(prep ? prep.recipeId : '')
  const [servings, setServings] = useState(prep ? String(prep.servings) : '')
  const [storage, setStorage] = useState(prep ? prep.storage : 'chilled')
  const [prepDay, setPrepDay] = useState(String(d + 1))
  const locked = prep && (prep.state === 'cooked' || prep.state === 'cooking')
  const base = '/plans/' + enc(plan.id) + '/prep'

  async function save () {
    const s = parseDecimal(servings)
    const dd = Number(prepDay) - 1
    if (!recipeId) return reportError('Choose a recipe')
    if (!(s > 0)) return reportError('Servings must be more than 0')
    if (!Number.isInteger(dd)) return reportError('Day must be a whole number')
    const body = { day: dd, recipeId, servings: s, storage }
    const r = await act(() => prep ? api.put(base + '/' + enc(prep.id), body) : api.post(base, body), 'Prep saved')
    if (r && !prep) onClose()
  }
  async function remove () {
    if (!window.confirm('Delete this prep session?')) return
    const r = await act(() => api.del(base + '/' + enc(prep.id)), 'Prep deleted')
    if (r === null) onClose()
  }
  async function skip () { await act(() => api.post(base + '/' + enc(prep.id) + '/skip'), 'Skipped') }
  async function cook () {
    if (!window.confirm('Cook ' + recipeName(prep.recipeId) + ' for ' + prep.servings + ' portions? This takes the ingredients out of stowage-mgmt and stows the portions.')) return
    const r = await act(() => api.post(base + '/' + enc(prep.id) + '/cook'))
    if (r) showToast(r.warnings && r.warnings.length ? 'Cooked. ' + r.warnings.join('; ') : 'Cooked', r.warnings && r.warnings.length ? 'orange' : 'green')
  }

  const date = addDays(plan.startDate, d)
  return html`<${Panel} label=${'Prep / ' + weekday(date) + ' ' + date}>
    <div class="row close-row"><${Btn} small onClick=${onClose} title="Close"><i class="bi bi-x-lg"></i><//></div>
    ${prep && prep.state !== 'planned' ? html`<p class="sub">${prep.state === 'cooking' ? 'The cook stopped part-way. Cook again to finish.' : prep.state === 'skipped' ? 'Skipped. Save to plan it again.' : 'Cooked on ' + prep.cookedAt + '.'}</p>` : null}
    ${locked ? html`<p>${recipeName(prep.recipeId)}: ${prep.servings} portions, ${prep.storage}</p>` : html`
      <${Field} label="Recipe"><${Select} value=${recipeId} onChange=${setRecipeId} options=${recipes.value.slice().sort(byName).map(r => ({ value: r.id, label: r.name }))} empty="-" /><//>
      <div class="form-grid">
        <${Field} label="Portions"><${TextInput} value=${servings} onInput=${setServings} inputmode="decimal" /><//>
        <${Field} label="Storage"><${Select} value=${storage} onChange=${setStorage} options=${['chilled', 'frozen']} /><//>
        <${Field} label="Plan day" hint="0 or less: before departure"><${TextInput} value=${prepDay} onInput=${setPrepDay} type="number" /><//>
      </div>
    `}
    <div class="row">
      ${locked ? null : html`<${WriteBtn} theme="green" onClick=${save}>Save<//>`}
      ${prep && prep.state === 'planned' ? html`<${WriteBtn} onClick=${skip}>Skip<//>` : null}
      ${prep && (prep.state === 'planned' || prep.state === 'cooking') ? html`<${WriteBtn} theme="orange" onClick=${cook} disabled=${!stowageAvailable.value}>${prep.state === 'cooking' ? 'Retry cook' : 'Cook'}<//>` : null}
      ${prep && !locked ? html`<${WriteBtn} theme="red" onClick=${remove}>Delete<//>` : null}
    </div>
  <//>`
}

// Raw amount of one ingredient a recipe slot needs at its cooked servings
// (planner/basePrep.js slotIngredientAmount).
function slotIngredientAmount (plan, slot, ingredientId) {
  const r = slot.recipeId ? recipesById.value[slot.recipeId] : null
  if (!r) return 0
  const eaten = typeof slot.eatenServings === 'number' ? slot.eatenServings : crewCount(plan, slot.day)
  const cooked = typeof slot.cookedServings === 'number' ? slot.cookedServings : eaten
  return r.lines.filter(l => l.ingredientId === ingredientId).reduce((sum, l) => sum + (l.amount || 0) * cooked / r.yield, 0)
}

function defaultStorage (ingredientId) {
  const ing = ingredientOf(ingredientId)
  const b = ing && ing.basePrep
  return b && b.chilledShelfLifeDays === null && b.frozenShelfLifeDays !== null ? 'frozen' : 'chilled'
}

// Days a base prep item keeps (planner/basePrep.js basePrepShelfLife).
function keepsDays (ingredientId, storage) {
  const ing = ingredientOf(ingredientId)
  const b = ing && ing.basePrep
  const own = b ? (storage === 'frozen' ? b.frozenShelfLifeDays : b.chilledShelfLifeDays) : null
  if (typeof own === 'number') return own
  const c = config.value && config.value.portionShelfLife
  return c ? (storage === 'frozen' ? c.frozen : c.chilled) : 3
}

// New base prep session (basePrepId null, day given) or an existing one.
function BasePrepEditor ({ view, basePrepId, day, onClose }) {
  const plan = view.plan
  const list = view.basePrep || []
  const bp = basePrepId ? list.find(b => b.id === basePrepId) : null
  const [ingredientId, setIngredientIdRaw] = useState(bp ? bp.ingredientId : '')
  const [amount, setAmount] = useState(bp ? String(bp.amount) : '')
  const [stockAmount, setStockAmount] = useState(bp && bp.stockAmount ? String(bp.stockAmount) : '')
  const [storage, setStorage] = useState(bp ? bp.storage : 'chilled')
  const [prepDay, setPrepDay] = useState(String((bp ? bp.day : day) + 1))
  const [slotIds, setSlotIds] = useState(bp ? bp.slotIds : null) // null: not chosen yet
  if (basePrepId && !bp) return null
  const locked = bp && (bp.state === 'cooked' || bp.state === 'cooking')
  const base = '/plans/' + enc(plan.id) + '/base-prep'
  const ing = ingredientOf(ingredientId)
  const unit = ing ? ing.baseUnit : ''
  const d = Number(prepDay) - 1

  function setIngredientId (id) {
    setIngredientIdRaw(id)
    setStorage(defaultStorage(id))
    setSlotIds(null)
  }

  // Planned recipe meals that use the ingredient and no other planned or
  // cooked session of it serves.
  const taken = new Set()
  list.forEach(b => {
    if (b.id !== (bp && bp.id) && b.ingredientId === ingredientId && b.state !== 'skipped') b.slotIds.forEach(id => taken.add(id))
  })
  const candidates = ingredientId
    ? view.slots.filter(s => s.recipeId && (s.state === 'planned' || (bp && bp.slotIds.indexOf(s.id) >= 0)) && !taken.has(s.id))
      .map(s => ({ slot: s, amount: slotIngredientAmount(plan, s, ingredientId) }))
      .filter(c => c.amount > 0)
      .sort((a, b) => a.slot.day - b.slot.day || plan.meals.findIndex(m => m.id === a.slot.mealId) - plan.meals.findIndex(m => m.id === b.slot.mealId))
    : []
  const keeps = ingredientId ? keepsDays(ingredientId, storage) : 0
  const inWindow = c => Number.isInteger(d) && c.slot.day >= d && c.slot.day <= d + keeps
  const chosen = slotIds || candidates.filter(c => c.slot.state === 'planned' && inWindow(c)).map(c => c.slot.id)
  const needed = candidates.filter(c => chosen.indexOf(c.slot.id) >= 0).reduce((sum, c) => sum + c.amount, 0)

  const ingredientOptions = ingredients.value.filter(i => !i.untracked).slice()
    .sort((a, b) => (a.basePrep ? 0 : 1) - (b.basePrep ? 0 : 1) || byName(a, b))
    .map(i => ({ value: i.id, label: i.name + (i.basePrep ? ', ' + i.basePrep.label : '') }))

  function toggle (id, on) {
    setSlotIds(on ? chosen.concat([id]) : chosen.filter(x => x !== id))
  }

  async function save () {
    if (!ingredientId) return reportError('Choose an ingredient')
    const typed = parseDecimal(amount)
    const fromStock = parseDecimal(stockAmount) || 0
    if (Number.isNaN(typed) || Number.isNaN(fromStock)) return reportError('Amounts must be numbers')
    const a = typed === null ? Math.max(0, Math.round(needed - fromStock)) : typed
    if (!(a > 0) && !(fromStock > 0)) return reportError('Enter an amount or choose meals')
    if (!Number.isInteger(d)) return reportError('Day must be a whole number')
    const body = { day: d, ingredientId, amount: a, stockAmount: fromStock, storage, slotIds: chosen }
    const r = await act(() => bp ? api.put(base + '/' + enc(bp.id), body) : api.post(base, body), 'Base prep saved')
    if (r && !bp) onClose()
  }
  async function remove () {
    if (!window.confirm('Delete this base prep session? Its meals use their own ingredients again.')) return
    const r = await act(() => api.del(base + '/' + enc(bp.id)), 'Base prep deleted')
    if (r === null) onClose()
  }
  async function skip () { await act(() => api.post(base + '/' + enc(bp.id) + '/skip'), 'Skipped') }
  async function cook () {
    if (!window.confirm('Prepare ' + amountText(bp.ingredientId, bp.amount) + ' ' + basePrepName(bp.ingredientId) + '? This takes the ingredient out of stowage-mgmt and stows the prepared amount.')) return
    const r = await act(() => api.post(base + '/' + enc(bp.id) + '/cook'))
    if (r) showToast(r.warnings && r.warnings.length ? 'Done. ' + r.warnings.join('; ') : 'Done', r.warnings && r.warnings.length ? 'orange' : 'green')
  }

  const date = addDays(plan.startDate, bp ? bp.day : day)
  const mealLabel = s => {
    const m = plan.meals.find(x => x.id === s.mealId)
    return 'Day ' + (s.day + 1) + ' ' + (m ? m.name : '') + ': ' + recipeName(s.recipeId)
  }
  const served = bp ? bp.slotIds.map(id => view.slots.find(s => s.id === id)).filter(Boolean) : []
  return html`<${Panel} label=${(bp ? 'Base prep / ' : 'New base prep / ') + weekday(date) + ' ' + date}>
    <div class="row close-row"><${Btn} small onClick=${onClose} title="Close"><i class="bi bi-x-lg"></i><//></div>
    ${bp ? html`<p>${basePrepName(bp.ingredientId)}</p>` : null}
    ${bp && bp.state !== 'planned' ? html`<p class="sub">${bp.state === 'cooking' ? 'The cook stopped part-way. Cook again to finish.' : bp.state === 'skipped' ? 'Skipped; its meals use their own ingredients. Save to plan it again.' : 'Prepared on ' + bp.cookedAt + '.'}</p>` : null}
    ${bp && bp.state === 'planned' && !(bp.amount > 0) ? html`<p class="sub">Uses ${amountText(bp.ingredientId, bp.stockAmount)} already prepared in stowage; nothing to cook.</p>` : null}
    ${locked ? html`
      <p>${amountText(bp.ingredientId, bp.amount)}, ${bp.storage}</p>
      <h3 class="label">For</h3>
      ${served.length ? html`<ul class="plain">${served.map(s => html`<li key=${s.id}>${mealLabel(s)}${s.state !== 'planned' ? ' (' + s.state + ')' : ''}</li>`)}</ul>` : html`<p class="sub">No meals.</p>`}
    ` : html`
      ${bp ? null : html`<${Field} label="Ingredient" hint="ingredients with base prep steps first"><${Select} value=${ingredientId} onChange=${setIngredientId} options=${ingredientOptions} empty="-" /><//>`}
      <div class="form-grid">
        <${Field} label=${'Amount to prepare' + (unit ? ' (' + unit + ', raw)' : '')} hint=${'blank: what the meals need, less stock' + (needed > 0 ? ' (' + amountText(ingredientId, needed) + ' needed)' : '')}><${TextInput} value=${amount} onInput=${setAmount} inputmode="decimal" /><//>
        <${Field} label=${'From stock' + (unit ? ' (' + unit + ')' : '')} hint="already prepared, e.g. in jars"><${TextInput} value=${stockAmount} onInput=${setStockAmount} inputmode="decimal" /><//>
        <${Field} label="Storage" hint=${ingredientId ? 'keeps ' + keeps + ' day' + (keeps === 1 ? '' : 's') : ''}><${Select} value=${storage} onChange=${setStorage} options=${['chilled', 'frozen']} /><//>
        <${Field} label="Plan day" hint="0 or less: before departure"><${TextInput} value=${prepDay} onInput=${v => { setPrepDay(v); if (!bp) setSlotIds(null) }} type="number" /><//>
      </div>
      ${ingredientId ? html`
        <h3 class="label">For</h3>
        ${candidates.length ? html`<ul class="checklist">${candidates.map(c => html`<li key=${c.slot.id}><label>
          <input type="checkbox" checked=${chosen.indexOf(c.slot.id) >= 0} onChange=${e => toggle(c.slot.id, e.target.checked)} />
          ${mealLabel(c.slot)}, ${amountText(ingredientId, c.amount)}${inWindow(c) ? '' : html` <span class="warn">(${c.slot.day < d ? 'before the prep day' : 'after it keeps'})</span>`}${c.slot.state !== 'planned' ? ' (' + c.slot.state + ')' : ''}</label></li>`)}</ul>`
          : html`<p class="sub">No planned meal uses ${ing ? ing.name : 'it'} without a base prep yet.</p>`}
      ` : null}
    `}
    <div class="row">
      ${locked ? null : html`<${WriteBtn} theme="green" onClick=${save}>Save<//>`}
      ${bp && bp.state === 'planned' ? html`<${WriteBtn} onClick=${skip}>Skip<//>` : null}
      ${bp && (bp.state === 'cooking' || (bp.state === 'planned' && bp.amount > 0)) ? html`<${WriteBtn} theme="orange" onClick=${cook} disabled=${!stowageAvailable.value}>${bp.state === 'cooking' ? 'Retry cook' : 'Cook'}<//>` : null}
      ${bp && !locked ? html`<${WriteBtn} theme="red" onClick=${remove}>Delete<//>` : null}
    </div>
  <//>`
}

function DayEditor ({ view, day, onClose }) {
  const plan = view.plan
  const info = plan.dayInfo[day] || { crew: [], passage: false }
  const [onBoard, setOnBoard] = useState(info.crew)
  const [passage, setPassage] = useState(info.passage)
  const [range, setRange] = useState('this')
  const [count, setCount] = useState('1')
  const left = plan.days - 1 - day
  async function save () {
    const body = { dayInfo: {} }
    const entry = { crew: onBoard, passage }
    if (range !== 'this' && left > 0) {
      // Following days only get what was changed here, so their other setting stays.
      const sameCrew = onBoard.length === info.crew.length && onBoard.every(c => info.crew.indexOf(c) >= 0)
      const next = range === 'all' ? left : Math.min(left, parseInteger(count) || 1)
      if (sameCrew) delete entry.crew
      if (passage === info.passage) delete entry.passage
      entry.through = day + next
    }
    body.dayInfo[day] = entry
    await act(() => api.put('/plans/' + enc(plan.id), body), 'Day saved')
  }
  const date = addDays(plan.startDate, day)
  return html`<${Panel} label=${'Day ' + (day + 1) + ' / ' + weekday(date) + ' ' + date}>
    <div class="row close-row"><${Btn} small onClick=${onClose} title="Close"><i class="bi bi-x-lg"></i><//></div>
    <h3 class="label">On board</h3>
    ${crew.value.length ? html`<div class="chips">${crew.value.map(c => {
      const on = onBoard.indexOf(c.id) >= 0
      return html`<button type="button" class="chip" aria-pressed=${on ? 'true' : 'false'} key=${c.id}
        onClick=${() => setOnBoard(on ? onBoard.filter(x => x !== c.id) : onBoard.concat([c.id]))}>${c.name}</button>`
    })}</div>` : html`<${Empty}>No crew yet. Add them in the Crew tab.<//>`}
    <${Field} label="Passage day"><${Toggle} value=${passage} onChange=${setPassage} labels=${['PASSAGE', 'HARBOUR']} /><//>
    ${left > 0 ? html`<${Field} label="Apply to"><${Choice} value=${range} onChange=${setRange}
      options=${[{ value: 'this', label: 'THIS DAY' }, { value: 'next', label: 'NEXT DAYS' }, { value: 'all', label: 'ALL FOLLOWING' }]} /><//>
    ${range === 'next' ? html`<${Field} label=${'Number of following days (at most ' + left + ')'}><${TextInput} value=${count} onInput=${setCount} inputmode="numeric" /><//>` : null}` : null}
    <div class="row"><${WriteBtn} theme="green" onClick=${save}>Save<//></div>
  <//>`
}

function useFetch (path, deps) {
  const [data, setData] = useState(null)
  useEffect(() => {
    let live = true
    api.get(path).then(d => { if (live) setData(d) }).catch(() => { if (live) setData(null) })
    return () => { live = false }
  }, deps)
  return data
}

function PrepOffer ({ plan }) {
  const offer = useFetch('/plans/' + enc(plan.id) + '/prep-offer', [plan.id, lastUpdated.value])
  const [chosen, setChosen] = useState({})
  const [open, setOpen] = useState({})
  if (!offer || !offer.runs.length || !canWrite.value) return null
  const key = p => p.day + ':' + p.mealId
  async function apply (run) {
    const slots = run.proposals.filter(p => chosen[key(p)] !== false).map(p => ({ day: p.day, meal: p.mealId }))
    if (!slots.length) return
    await act(() => api.post('/plans/' + enc(plan.id) + '/prep-offer/apply', { slots }), 'Prep sessions added')
  }
  return html`<div>${offer.runs.map(run => html`<${Panel} theme="teal" key=${run.start} label=${'Prep offer: passage day ' + (run.start + 1) + (run.end > run.start ? ' to ' + (run.end + 1) : '')}>
    <div class="row offer-head">
      <span class="sub">Cook ${run.proposals.length} meal${run.proposals.length === 1 ? '' : 's'} on day ${run.prepDay + 1} instead: galley time on passage drops from ${run.minutesBefore} to ${run.minutesAfter} minutes.</span>
      <${Btn} small onClick=${() => setOpen(Object.assign({}, open, { [run.start]: !open[run.start] }))}>${open[run.start] ? 'Hide' : 'Review'}<//>
    </div>
    ${open[run.start] ? html`<div><ul class="checklist">${run.proposals.map(p => {
      const m = plan.meals.find(x => x.id === p.mealId)
      const on = chosen[key(p)] !== false
      return html`<li key=${key(p)}><label><input type="checkbox" checked=${on} onChange=${e => setChosen(Object.assign({}, chosen, { [key(p)]: e.target.checked }))} />
        ${recipeName(p.recipeId)}, day ${p.day + 1} ${m ? m.name : ''}: ${p.servings} portions ${p.storage}</label></li>`
    })}</ul>
    <${WriteBtn} theme="green" onClick=${() => apply(run)}>Add prep sessions<//></div>` : null}
  <//>`)}</div>`
}

// SPEC 2.20: batches of one ingredient for several meals.
function BasePrepOffer ({ plan }) {
  const offer = useFetch('/plans/' + enc(plan.id) + '/base-prep-offer', [plan.id, lastUpdated.value])
  const [chosen, setChosen] = useState({})
  const [open, setOpen] = useState({})
  if (!offer || !offer.groups.length || !canWrite.value) return null
  const key = (g, u) => g.id + '|' + u.slotId
  async function apply (g) {
    const uses = g.uses.filter(u => chosen[key(g, u)] !== false).map(u => ({ day: u.day, meal: u.mealId, ingredientId: g.ingredientId }))
    if (!uses.length) return
    await act(() => api.post('/plans/' + enc(plan.id) + '/base-prep-offer/apply', { uses }), g.skipPrep ? 'Meals use prepared stock' : 'Base prep added')
  }
  return html`<div>${offer.groups.map(g => html`<${Panel} theme="teal" key=${g.id} label=${'Base prep: ' + basePrepName(g.ingredientId)}>
    <div class="row offer-head">
      <span class="sub">${g.skipPrep
        ? html`${amountText(g.ingredientId, g.stockAmount)} already prepared in stowage covers ${g.uses.length === 1 ? 'this meal' : 'these ' + g.uses.length + ' meals'}: skip the prep step${g.minutesSeparate ? ' and save ' + g.minutesSeparate + ' minutes' : ''}.`
        : g.stockAmount > 0
        ? html`${amountText(g.ingredientId, g.stockAmount)} already prepared in stowage; prepare the other ${amountText(g.ingredientId, g.amount)} on day ${g.prepDay + 1} for ${g.uses.length} meal${g.uses.length === 1 ? '' : 's'}: ${g.minutes} minutes.`
        : g.uses.length === 1
        ? html`Prepare ${amountText(g.ingredientId, g.amount)} on day ${g.prepDay + 1}, before the passage (keeps ${g.shelfLife} day${g.shelfLife === 1 ? '' : 's'} ${g.storage}): ${g.minutes} minutes off the passage.`
        : html`Prepare ${amountText(g.ingredientId, g.amount)} on day ${g.prepDay + 1} for ${g.uses.length} meals (keeps ${g.shelfLife} day${g.shelfLife === 1 ? '' : 's'} ${g.storage}): ${g.minutes} minutes once instead of ${g.minutesSeparate} spread over the meals.`}</span>
      <${Btn} small onClick=${() => setOpen(Object.assign({}, open, { [g.id]: !open[g.id] }))}>${open[g.id] ? 'Hide' : 'Review'}<//>
    </div>
    ${open[g.id] ? html`<div><ul class="checklist">${g.uses.map(u => {
      const m = plan.meals.find(x => x.id === u.mealId)
      const slot = (planView.value ? planView.value.slots : []).find(s => s.id === u.slotId)
      const on = chosen[key(g, u)] !== false
      return html`<li key=${u.slotId}><label><input type="checkbox" checked=${on} onChange=${e => setChosen(Object.assign({}, chosen, { [key(g, u)]: e.target.checked }))} />
        Day ${u.day + 1} ${m ? m.name : ''}: ${slot ? recipeName(slot.recipeId) : ''}, ${amountText(g.ingredientId, u.amount)}</label></li>`
    })}</ul>
    <${WriteBtn} theme="green" onClick=${() => apply(g)}>${g.skipPrep ? 'Use stock' : 'Add base prep'}<//></div>` : null}
  <//>`)}</div>`
}

function PortionSuggestions ({ plan }) {
  const list = useFetch('/plans/' + enc(plan.id) + '/portion-suggestions', [plan.id, lastUpdated.value])
  const [off, setOff] = useState({})
  if (!list || !list.length || !canWrite.value) return null
  async function apply () {
    const ids = list.filter(s => !off[s.id]).map(s => s.id)
    if (!ids.length) return
    await act(() => api.post('/plans/' + enc(plan.id) + '/portion-suggestions/apply', { suggestionIds: ids }), 'Portions planned')
  }
  return html`<${Panel} label="Leftovers and prepped portions to plan" theme="teal">
    <ul class="checklist">${list.map(s => {
      const m = plan.meals.find(x => x.id === s.mealId)
      return html`<li key=${s.id}><label><input type="checkbox" checked=${!off[s.id]} onChange=${e => setOff(Object.assign({}, off, { [s.id]: !e.target.checked }))} />
        ${recipeName(s.recipeId)} (${s.sourceKind === 'prep' ? 'prepped' : 'leftovers'}) for day ${s.day + 1} ${m ? m.name : ''}: ${s.eaten} servings${s.partial ? ', not enough for everyone' : ''}</label></li>`
    })}</ul>
    <${WriteBtn} theme="green" onClick=${apply}>Plan selected<//>
  <//>`
}

function ExpiringSuggestions () {
  const data = useFetch('/suggestions/expiring', [lastUpdated.value])
  if (!data || !data.stockKnown || !data.recipes.length) return null
  return html`<${Panel} label="Uses stock that expires soon" theme="orange">
    <ul class="plain">${data.recipes.slice(0, 5).map(r => html`<li key=${r.recipeId}>
      <a href=${'#/recipes/' + enc(r.recipeId)}>${r.name}</a>
      <span class="sub"> ${r.ingredients.map(i => i.name + ' ' + i.earliestExpiry).join(', ')}</span>
    </li>`)}</ul>
  <//>`
}
