// Ingredients tab: catalog entries and their mappings to stowage-mgmt items
// with pack sizes (SPEC 2.2, 4).
import { html, useState, useEffect } from '../lib.js'
import { api, enc, canWrite, searchStowageItems } from '../api.js'
import { ingredients, ingredientsById, config, refreshIngredients, reportError, showToast, stowageAvailable } from '../store.js'
import { formatAmount, itemUnitFactor, parseDecimal, parseInteger, buildHash, byName } from '../helpers.js'
import { Panel, Field, TextInput, Select, Chips, Btn, WriteBtn, Toggle, Tag, Empty } from '../components.js'

const UNITS = ['g', 'ml', 'pc']
const STORAGE = ['ambient', 'chilled', 'frozen']

export function IngredientsView ({ route }) {
  const id = route.path[1]
  if (id === 'new') return html`<${IngredientForm} ingredient=${null} />`
  if (id) {
    const ing = ingredientsById.value[id]
    return ing ? html`<${IngredientDetail} key=${id} ingredient=${ing} />` : html`<${Empty}>Ingredient not found.<//>`
  }
  return html`<${IngredientList} query=${route.query} />`
}

function IngredientList ({ query }) {
  const q = query.q || ''
  const cat = query.cat || ''
  const set = patch => { window.location.hash = buildHash(['ingredients'], Object.assign({ q, cat }, patch)) }
  const needle = q.toLowerCase()
  const cats = config.value ? config.value.categories.map(c => c.name) : []
  const list = ingredients.value.filter(i =>
    (!needle || i.name.toLowerCase().indexOf(needle) >= 0 || i.aliases.some(a => a.toLowerCase().indexOf(needle) >= 0)) &&
    (!cat || i.category === cat)).sort(byName)
  return html`<div>
    <div class="toolbar">
      <div class="toolbar-main"><input type="text" aria-label="Search ingredients" placeholder="Search ingredients" value=${q} onInput=${e => set({ q: e.target.value })} /></div>
      <div class="row">
        <${Select} value=${cat} onChange=${v => set({ cat: v })} options=${cats} empty="all categories" />
        <${WriteBtn} theme="green" onClick=${() => { window.location.hash = '#/ingredients/new' }}>New ingredient<//>
      </div>
    </div>
    ${list.length ? html`<ul class="list">${list.map(i => html`<li key=${i.id}>
      <a href=${'#/ingredients/' + enc(i.id)} class="list-row sk-card theme-teal">
        <span class="list-title">${i.name}</span>
        <span class="sub mono">${i.baseUnit} / ${i.storageClass}</span>
        <span class="tags">
          <${Tag} theme="offline">${i.category || 'other'}<//>
          ${i.untracked ? html`<${Tag} theme="offline">untracked<//>` : null}
          ${i.allergens.map(a => html`<${Tag} key=${a} theme="orange">${a}<//>`)}
        </span>
      </a></li>`)}</ul>` : html`<${Empty}>No ingredients match.<//>`}
  </div>`
}

function IngredientDetail ({ ingredient }) {
  const [editing, setEditing] = useState(false)
  if (editing) return html`<${IngredientForm} ingredient=${ingredient} onDone=${() => setEditing(false)} />`
  const i = ingredient
  async function remove () {
    if (!window.confirm('Delete ingredient "' + i.name + '"?')) return
    try {
      await api.del('/ingredients/' + enc(i.id))
      await refreshIngredients()
      window.location.hash = '#/ingredients'
    } catch (err) { reportError(err) }
  }
  return html`<div>
    <div class="toolbar">
      <div class="toolbar-main"><a href="#/ingredients" class="btn"><i class="bi bi-arrow-left"></i> Ingredients</a></div>
      <div class="row">
        <${WriteBtn} onClick=${() => setEditing(true)}>Edit<//>
        <${WriteBtn} theme="red" onClick=${remove}>Delete<//>
      </div>
    </div>
    <h2 class="page-title">${i.name}</h2>
    <div class="grid">
      <${Panel} label="Details">
        <table class="kv">
          <tr><td>category</td><td>${i.category || '-'}</td></tr>
          <tr><td>unit</td><td>${i.baseUnit}</td></tr>
          <tr><td>storage</td><td>${i.storageClass}</td></tr>
          <tr><td>tracked</td><td>${i.untracked ? 'no' : 'yes'}</td></tr>
          <tr><td>opened keeps</td><td>${i.openedShelfLifeDays === null ? '-' : i.openedShelfLifeDays + ' d ' + (i.openedStorageClass || '')}</td></tr>
          <tr><td>one piece</td><td>${i.pieceWeight ? i.pieceWeight + ' ' + i.baseUnit : '-'}</td></tr>
          <tr><td>base prep</td><td>${i.basePrep ? basePrepSummary(i) : '-'}</td></tr>
          <tr><td>allergens</td><td>${i.allergens.join(', ') || '-'}</td></tr>
          <tr><td>food classes</td><td>${i.foodClasses.join(', ') || '-'}</td></tr>
          <tr><td>aliases</td><td>${i.aliases.join(', ') || '-'}</td></tr>
        </table>
      <//>
      <${Mappings} ingredient=${i} />
    </div>
  </div>`
}

function Mappings ({ ingredient }) {
  const [list, setList] = useState(null)
  const [items, setItems] = useState({})
  const [adding, setAdding] = useState(false)
  const load = () => api.get('/ingredients/' + enc(ingredient.id) + '/mappings').then(setList).catch(reportError)
  useEffect(() => { load() }, [ingredient.id])
  useEffect(() => {
    if (!list || !list.length || !stowageAvailable.value) return
    // Item names come from stowage-mgmt; ignore failures (shown as ids).
    Promise.all(list.map(m => api.get('/plugins/signalk-stowage-mgmt/items/' + enc(m.itemId), { absolute: true }).catch(() => null)))
      .then(res => {
        const m = {}
        res.forEach(it => { if (it) m[it.id] = it })
        setItems(m)
      })
  }, [list])
  async function update (m, patch) {
    try { await api.put('/mappings/' + enc(m.id), patch); load() } catch (err) { reportError(err) }
  }
  async function remove (m) {
    if (!window.confirm('Remove this mapping?')) return
    try { await api.del('/mappings/' + enc(m.id)); load() } catch (err) { reportError(err) }
  }
  return html`<${Panel} label="Stowage items">
    ${!stowageAvailable.value ? html`<p class="sub">stowage-mgmt is not available; mappings cannot be checked or added.</p>` : null}
    ${list && list.length ? html`<table class="kv mappings">${list.map(m => {
      const it = items[m.itemId]
      return html`<tr key=${m.id}>
        <td>${it ? it.name : m.itemId}${m.basePrepId ? html` <${Tag} theme="orange">base prep<//>` : m.prepared ? html` <${Tag} theme="teal">${ingredient.basePrep ? ingredient.basePrep.label : 'prepared'}<//>` : m.opened ? html` <${Tag} theme="orange">opened<//>` : null}${m.preferred ? html` <${Tag} theme="green">preferred<//>` : null}</td>
        <td>${measuredLabel(m, it, ingredient) || formatAmount(m.packSize, ingredient.baseUnit) + ' per unit'}
          ${canWrite.value ? html`<span class="row inline-actions">
            ${m.preferred ? null : html`<${Btn} small onClick=${() => update(m, { preferred: true })}>Prefer<//>`}
            <${Btn} small theme="red" onClick=${() => remove(m)}><i class="bi bi-x-lg"></i><//>
          </span>` : null}</td>
      </tr>`
    })}</table>` : html`<p class="sub">${list ? 'Not mapped: the shopping list shows the full amount.' : 'Loading...'}</p>`}
    ${adding ? html`<${AddMapping} ingredient=${ingredient} onDone=${() => { setAdding(false); load() }} />`
      : stowageAvailable.value ? html`<${WriteBtn} onClick=${() => setAdding(true)}>Map a stowage item<//>` : null}
  <//>`
}

// SPEC 2.21: an item counted in g, kg, ml or l sets its own pack size.
function measuredLabel (m, it, ingredient) {
  if (!it || m.opened || m.basePrepId) return null
  const f = itemUnitFactor(it.unit, ingredient.baseUnit)
  return f === null ? null : 'counted in ' + it.unit.trim() + ', ' + formatAmount(f, ingredient.baseUnit) + ' per unit'
}

function AddMapping ({ ingredient, onDone }) {
  const [q, setQ] = useState(ingredient.name)
  const [results, setResults] = useState([])
  const [itemId, setItemId] = useState('')
  const [pack, setPack] = useState('')
  const [prepared, setPrepared] = useState(false)
  useEffect(() => {
    if (!q.trim()) { setResults([]); return }
    let live = true
    const t = setTimeout(() => {
      searchStowageItems(q.trim()).then(r => { if (live) setResults(r.slice(0, 20)) }).catch(() => { if (live) setResults([]) })
    }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  const chosen = results.find(it => it.id === itemId)
  const factor = chosen ? itemUnitFactor(chosen.unit, ingredient.baseUnit) : null
  async function save (e) {
    e.preventDefault()
    const p = factor !== null ? factor : parseDecimal(pack)
    if (!itemId) return reportError('Choose a stowage item')
    if (!(p > 0)) return reportError('Pack size must be more than 0')
    try {
      await api.post('/ingredients/' + enc(ingredient.id) + '/mappings', { itemId, packSize: p, prepared })
      showToast('Mapped', 'green')
      onDone()
    } catch (err) { reportError(err) }
  }
  return html`<form onSubmit=${save} class="add-mapping">
    <${Field} label="Search stowage-mgmt"><${TextInput} value=${q} onInput=${setQ} /><//>
    <ul class="pick">${results.map(it => html`<li key=${it.id}>
      <button type="button" class="chip" aria-pressed=${itemId === it.id ? 'true' : 'false'} onClick=${() => setItemId(it.id)}>
        ${it.name} <span class="sub mono">x${it.actual_quantity}${it.unit ? ' ' + it.unit : ''}</span></button></li>`)}</ul>
    ${factor !== null
      ? html`<p class="sub">stowage-mgmt counts this item in ${chosen.unit.trim()}: ${formatAmount(factor, ingredient.baseUnit)} per unit.</p>`
      : html`<${Field} label=${'Amount per stowage unit, ' + ingredient.baseUnit} hint="a 400 g can: 400"><${TextInput} value=${pack} onInput=${setPack} inputmode="decimal" /><//>`}
    ${ingredient.basePrep ? html`<${Field} label="Form" hint=${'already ' + ingredient.basePrep.label + ', e.g. bought in a jar: used only for meals with a base prep of ' + ingredient.name}>
      <${Toggle} value=${!prepared} onChange=${v => setPrepared(!v)} labels=${['RAW', ingredient.basePrep.label.toUpperCase()]} /><//>` : null}
    <div class="row"><${Btn} type="submit" theme="green">Add mapping<//><${Btn} onClick=${onDone}>Cancel<//></div>
  </form>`
}

// "peeled and boiled: 15 min per 1000 g + 25 min, keeps 3 d chilled"
function basePrepSummary (i) {
  const b = i.basePrep
  const keeps = [b.chilledShelfLifeDays !== null ? b.chilledShelfLifeDays + ' d chilled' : null, b.frozenShelfLifeDays !== null ? b.frozenShelfLifeDays + ' d frozen' : null].filter(Boolean).join(', ')
  const active = b.activeMinutes ? b.activeMinutes + ' min' + (b.refAmount ? ' per ' + b.refAmount + ' ' + i.baseUnit : '') + ' + ' : ''
  return b.label + ': ' + active + (b.cookMinutes || 0) + ' min, keeps ' + keeps
}

const numText = v => (v === null || v === undefined ? '' : String(v))

function IngredientForm ({ ingredient, onDone }) {
  const cfg = config.value || { categories: [], allergens: [], foodClasses: [] }
  const i = ingredient || { name: '', baseUnit: 'g', category: 'other', untracked: false, storageClass: 'ambient', openedShelfLifeDays: null, openedStorageClass: null, pieceWeight: null, aliases: [], allergens: [], foodClasses: [] }
  const [f, setF] = useState({
    name: i.name,
    baseUnit: i.baseUnit,
    category: i.category || '',
    untracked: i.untracked,
    storageClass: i.storageClass,
    openedShelfLifeDays: i.openedShelfLifeDays === null ? '' : String(i.openedShelfLifeDays),
    openedStorageClass: i.openedStorageClass || '',
    pieceWeight: numText(i.pieceWeight),
    aliases: i.aliases.join(', '),
    allergens: i.allergens,
    foodClasses: i.foodClasses,
    bpLabel: i.basePrep ? i.basePrep.label : '',
    bpRef: numText(i.basePrep && i.basePrep.refAmount),
    bpActive: numText(i.basePrep && i.basePrep.activeMinutes),
    bpCook: numText(i.basePrep && i.basePrep.cookMinutes),
    bpChilled: numText(i.basePrep && i.basePrep.chilledShelfLifeDays),
    bpFrozen: numText(i.basePrep && i.basePrep.frozenShelfLifeDays)
  })
  const set = (k, v) => setF(Object.assign({}, f, { [k]: v }))
  async function save (e) {
    e.preventDefault()
    const days = parseInteger(f.openedShelfLifeDays)
    const pieceWeight = parseDecimal(f.pieceWeight)
    if (!f.name.trim()) return reportError('Name is required')
    if (Number.isNaN(days)) return reportError('Opened shelf life must be a whole number of days')
    if (Number.isNaN(pieceWeight) || (pieceWeight !== null && pieceWeight <= 0)) return reportError('Piece weight must be a positive number')
    let basePrep = null
    if (f.bpLabel.trim()) {
      const ref = parseDecimal(f.bpRef)
      const nums = [f.bpActive, f.bpCook, f.bpChilled, f.bpFrozen].map(parseInteger)
      if (Number.isNaN(ref) || nums.some(n => Number.isNaN(n))) return reportError('Base prep minutes and days must be whole numbers')
      if (nums[2] === null && nums[3] === null) return reportError('Base prep needs a chilled or frozen shelf life')
      basePrep = { label: f.bpLabel.trim(), refAmount: ref, activeMinutes: nums[0], cookMinutes: nums[1], chilledShelfLifeDays: nums[2], frozenShelfLifeDays: nums[3] }
    }
    const body = {
      name: f.name.trim(),
      baseUnit: f.baseUnit,
      untracked: f.untracked,
      storageClass: f.storageClass,
      openedShelfLifeDays: days,
      openedStorageClass: f.openedStorageClass || null,
      pieceWeight: f.baseUnit === 'pc' ? null : pieceWeight,
      aliases: f.aliases.split(',').map(a => a.trim()).filter(Boolean),
      allergens: f.allergens,
      foodClasses: f.foodClasses,
      basePrep
    }
    if (f.category) body.category = f.category
    try {
      const saved = ingredient ? await api.put('/ingredients/' + enc(ingredient.id), body) : await api.post('/ingredients', body)
      await refreshIngredients()
      if (onDone) onDone()
      window.location.hash = '#/ingredients/' + enc(saved.id)
    } catch (err) { reportError(err) }
  }
  const cancel = () => { if (onDone) onDone(); else window.location.hash = '#/ingredients' }
  return html`<${Panel} label=${ingredient ? 'Edit ' + ingredient.name : 'New ingredient'}>
    <form onSubmit=${save}>
      <div class="form-grid">
        <${Field} label="Name"><${TextInput} value=${f.name} onInput=${v => set('name', v)} /><//>
        <${Field} label="Unit"><${Select} value=${f.baseUnit} onChange=${v => set('baseUnit', v)} options=${UNITS} /><//>
        <${Field} label="Category"><${Select} value=${f.category} onChange=${v => set('category', v)} options=${cfg.categories.map(c => c.name)} /><//>
        <${Field} label="Storage"><${Select} value=${f.storageClass} onChange=${v => set('storageClass', v)} options=${STORAGE} /><//>
        <${Field} label="Opened keeps, days"><${TextInput} value=${f.openedShelfLifeDays} onInput=${v => set('openedShelfLifeDays', v)} inputmode="numeric" /><//>
        <${Field} label="Opened storage"><${Select} value=${f.openedStorageClass} onChange=${v => set('openedStorageClass', v)} options=${STORAGE} empty="-" /><//>
        ${f.baseUnit === 'pc' ? null : html`<${Field} label=${'One piece, ' + f.baseUnit} hint="turns '2 pieces' in an imported recipe into this unit"><${TextInput} value=${f.pieceWeight} onInput=${v => set('pieceWeight', v)} inputmode="decimal" /><//>`}
      </div>
      <${Field} label="Tracked in stock" hint="untracked: salt, water and the like; only checked for presence"><${Toggle} value=${!f.untracked} onChange=${v => set('untracked', !v)} labels=${['TRACKED', 'UNTRACKED']} /><//>
      <${Field} label="Aliases, comma separated"><${TextInput} value=${f.aliases} onInput=${v => set('aliases', v)} /><//>
      <h3 class="label">Base prep</h3>
      <p class="sub">Prepared ahead for several meals, e.g. potatoes peeled and boiled. Leave the label empty for none.</p>
      <div class="form-grid">
        <${Field} label="Label"><${TextInput} value=${f.bpLabel} onInput=${v => set('bpLabel', v)} placeholder="peeled and boiled" /><//>
        <${Field} label=${'Active minutes'} hint="peeling, cutting"><${TextInput} value=${f.bpActive} onInput=${v => set('bpActive', v)} inputmode="numeric" /><//>
        <${Field} label=${'per amount (' + f.baseUnit + ')'} hint="blank: per batch"><${TextInput} value=${f.bpRef} onInput=${v => set('bpRef', v)} inputmode="decimal" /><//>
        <${Field} label="Cook minutes" hint="once per batch"><${TextInput} value=${f.bpCook} onInput=${v => set('bpCook', v)} inputmode="numeric" /><//>
        <${Field} label="Keeps chilled, days"><${TextInput} value=${f.bpChilled} onInput=${v => set('bpChilled', v)} inputmode="numeric" /><//>
        <${Field} label="Keeps frozen, days"><${TextInput} value=${f.bpFrozen} onInput=${v => set('bpFrozen', v)} inputmode="numeric" /><//>
      </div>
      <h3 class="label">Allergens</h3>
      <${Chips} options=${cfg.allergens} selected=${f.allergens} onChange=${v => set('allergens', v)} />
      <h3 class="label">Food classes</h3>
      <${Chips} options=${cfg.foodClasses || []} selected=${f.foodClasses} onChange=${v => set('foodClasses', v)} />
      <div class="row"><${Btn} type="submit" theme="green">Save<//><${Btn} onClick=${cancel}>Cancel<//></div>
    </form>
  <//>`
}
