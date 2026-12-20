// Recipes tab: list with search, tag, heavy-weather and fridge filters;
// recipe detail; editor; import and export.
import { html, useState, useRef, useEffect } from '../lib.js'
import { api, enc, BASE, canWrite } from '../api.js'
import { recipes, recipesById, stowageAvailable, ingredients, ingredientsById, refreshRecipes, refreshIngredients, reportError, showToast } from '../store.js'
import { RecipeSteps } from './recipeSteps.js'
import { splitSteps, formatAmount, parseDecimal, parseInteger, buildHash, byName, recipeMatches } from '../helpers.js'
import { Panel, Field, TextInput, Select, Btn, WriteBtn, Toggle, Tag, Empty } from '../components.js'

export function RecipesView ({ route }) {
  const id = route.path[1]
  if (id === 'new') return html`<${RecipeEditor} recipe=${null} />`
  if (id && route.path[2] === 'edit') {
    const r = recipesById.value[id]
    return r ? html`<${RecipeEditor} key=${id} recipe=${r} />` : html`<${Empty}>Recipe not found.<//>`
  }
  if (id && route.path[2] === 'steps') return html`<${RecipeSteps} key=${id} id=${id} page=${route.query.s} servings=${route.query.n} />`
  if (id) return html`<${RecipeDetail} id=${id} />`
  return html`<${RecipeList} query=${route.query} />`
}

function RecipeList ({ query }) {
  const q = query.q || ''
  const tag = query.tag || ''
  const heavy = query.heavy === '1'
  const noFridge = query.nofridge === '1'
  const favOnly = query.fav === '1'
  const inStock = query.instock === '1' && stowageAvailable.value
  const set = patch => { window.location.hash = buildHash(['recipes'], Object.assign({ q, tag, heavy: heavy ? '1' : '', nofridge: noFridge ? '1' : '', fav: favOnly ? '1' : '', instock: query.instock === '1' ? '1' : '' }, patch)) }
  const [makeable, setMakeable] = useState(null)
  useEffect(() => {
    if (!inStock) { setMakeable(null); return undefined }
    let live = true
    api.get('/recipes?makeable=true').then(l => { if (live) setMakeable(new Set(l.map(r => r.id))) }, err => { if (live) { setMakeable(null); reportError(err) } })
    return () => { live = false }
  }, [inStock, recipes.value])
  const tags = {}
  recipes.value.forEach(r => r.tags.forEach(t => { tags[t] = true }))
  const list = recipes.value.filter(r =>
    recipeMatches(r, q, ingredientsById.value) &&
    (!tag || r.tags.indexOf(tag) >= 0) &&
    (!heavy || r.heavyWeather) &&
    (!noFridge || !r.needsFridge) &&
    (!favOnly || r.favourite) &&
    (!inStock || (makeable && makeable.has(r.id)))
  ).sort(byName)

  return html`<div>
    <div class="toolbar">
      <div class="toolbar-main"><input type="text" aria-label="Search recipes" placeholder="Search recipes or ingredients" value=${q} onInput=${e => set({ q: e.target.value })} /></div>
      <div class="row">
        <${WriteBtn} theme="green" onClick=${() => { window.location.hash = '#/recipes/new' }}>New recipe<//>
      </div>
    </div>
    <div class="filters row">
      <button type="button" class="chip" aria-pressed=${heavy ? 'true' : 'false'} onClick=${() => set({ heavy: heavy ? '' : '1' })}><i class="bi bi-tsunami"></i> heavy weather</button>
      <button type="button" class="chip" aria-pressed=${favOnly ? 'true' : 'false'} onClick=${() => set({ fav: favOnly ? '' : '1' })}><i class="bi bi-star-fill"></i> favourites</button>
      <button type="button" class="chip" aria-pressed=${noFridge ? 'true' : 'false'} onClick=${() => set({ nofridge: noFridge ? '' : '1' })}><i class="bi bi-snow"></i> no fridge</button>
      ${stowageAvailable.value ? html`<button type="button" class="chip" aria-pressed=${inStock ? 'true' : 'false'} onClick=${() => set({ instock: inStock ? '' : '1' })}><i class="bi bi-box-seam"></i> in stock</button>` : null}
      ${Object.keys(tags).sort().map(t => html`<button type="button" class="chip" key=${t} aria-pressed=${tag === t ? 'true' : 'false'} onClick=${() => set({ tag: tag === t ? '' : t })}>${t}</button>`)}
    </div>
    ${list.length ? html`<ul class="list">${list.map(r => html`<li key=${r.id}>
      <a href=${'#/recipes/' + enc(r.id)} class=${'list-row sk-card theme-' + (r.unresolvedLines.length ? 'orange' : 'teal')}>
        <span class="list-title">${r.favourite ? html`<i class="bi bi-star-fill" title="favourite"></i> ` : null}${r.name}</span>
        <span class="sub mono">${r.yield} serv${r.prepMinutes || r.cookMinutes ? ' / ' + ((r.prepMinutes || 0) + (r.cookMinutes || 0)) + ' min' : ''}${r.rating ? ' / ' + r.rating + '/5' : ''}</span>
        <span class="tags">
          ${r.heavyWeather ? html`<${Tag} theme="teal">heavy weather<//>` : null}
          ${r.needsFridge ? html`<${Tag} theme="offline">fridge<//>` : null}
          ${r.unresolvedLines.length ? html`<${Tag} theme="orange">${r.unresolvedLines.length} unresolved<//>` : null}
          ${r.tags.map(t => html`<${Tag} key=${t} theme="offline">${t}<//>`)}
        </span>
      </a></li>`)}</ul>` : html`<${Empty}>No recipes match.<//>`}
    ${canWrite.value ? html`<${ImportPanel} />` : null}
  </div>`
}

function ImportPanel () {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef(null)
  async function done (r) {
    await Promise.all([refreshRecipes(), refreshIngredients()])
    const n = r && r.recipes ? r.recipes.length : 0
    const unresolved = r && r.recipes ? r.recipes.filter(x => x.unresolvedLines && x.unresolvedLines.length).length : 0
    showToast('Imported ' + n + ' recipe' + (n === 1 ? '' : 's') + (unresolved ? ', ' + unresolved + ' with unresolved lines' : ''), unresolved ? 'orange' : 'green')
  }
  async function fromUrl (e) {
    e.preventDefault()
    if (!url.trim()) return
    setBusy(true)
    try {
      const r = await api.post('/import/url', { url: url.trim() })
      await done(r)
      setUrl('')
      if (r.recipes && r.recipes.length === 1) window.location.hash = '#/recipes/' + enc(r.recipes[0].id)
    } catch (err) { reportError(err) }
    setBusy(false)
  }
  async function fromFile (e) {
    const f = e.target.files && e.target.files[0]
    if (!f) return
    setBusy(true)
    try {
      const buf = await new Promise((resolve, reject) => {
        const rd = new FileReader()
        rd.onload = () => resolve(rd.result)
        rd.onerror = () => reject(rd.error)
        rd.readAsArrayBuffer(f)
      })
      await done(await api.post('/import/file', buf, { raw: true }))
    } catch (err) { reportError(err) }
    if (fileRef.current) fileRef.current.value = ''
    setBusy(false)
  }
  return html`<${Panel} label="Import and export" theme="teal">
    <form onSubmit=${fromUrl} class="row import-row">
      <input type="text" aria-label="Recipe URL" placeholder="https://... recipe page" value=${url} onInput=${e => setUrl(e.target.value)} />
      <${Btn} type="submit" disabled=${busy}>Import URL<//>
    </form>
    <div class="row">
      <label class="btn file-btn">Import file<input type="file" ref=${fileRef} onChange=${fromFile} disabled=${busy} /></label>
      <a class="btn" href=${BASE + '/export'} download="signalk-galley-export.json">Export all</a>
    </div>
    <p class="sub">Files: Mealie or Tandoor exports (zip or JSON), schema.org JSON or HTML, galley exports.</p>
  <//>`
}

function RecipeDetail ({ id }) {
  const r = recipesById.value[id]
  if (!r) return html`<${Empty}>Recipe not found. <a href="#/recipes">All recipes</a><//>`
  const ing = ingredientsById.value
  const [cooking, setCooking] = useState(false)
  async function remove () {
    if (!window.confirm('Delete recipe "' + r.name + '"?')) return
    try {
      await api.del('/recipes/' + enc(r.id))
      await refreshRecipes()
      window.location.hash = '#/recipes'
    } catch (err) { reportError(err) }
  }
  const p = r.provenance || {}
  return html`<div>
    <div class="toolbar">
      <div class="toolbar-main"><a href="#/recipes" class="btn"><i class="bi bi-arrow-left"></i> Recipes</a></div>
      <div class="row">
        ${splitSteps(r.steps).length ? html`<a class="btn theme-teal" href=${'#/recipes/' + enc(r.id) + '/steps'}><i class="bi bi-list-ol"></i> Step by step</a>` : null}
        <${WriteBtn} theme="orange" onClick=${() => setCooking(!cooking)} disabled=${!stowageAvailable.value} title=${stowageAvailable.value ? '' : 'needs stowage-mgmt'}>Cook now<//>
        <${WriteBtn} onClick=${() => { window.location.hash = '#/recipes/' + enc(r.id) + '/edit' }}>Edit<//>
        <${WriteBtn} theme="red" onClick=${remove}>Delete<//>
      </div>
    </div>
    <h2 class="page-title">${r.name}</h2>
    ${cooking ? html`<${CookNowPanel} recipe=${r} onDone=${() => setCooking(false)} />` : null}
    <${Marks} recipe=${r} />
    <div class="tags">
      ${r.heavyWeather ? html`<${Tag} theme="teal">heavy weather<//>` : null}
      ${r.needsFridge ? html`<${Tag} theme="offline">needs fridge<//>` : null}
      ${r.tags.map(t => html`<${Tag} key=${t} theme="offline">${t}<//>`)}
    </div>
    <div class="grid">
      <${Panel} label="Ingredients">
        <p class="sub mono">for ${r.yield} servings</p>
        <table class="kv">${r.lines.map((l, i) => {
          const g = ing[l.ingredientId]
          return html`<tr key=${i}><td>${g ? g.name : l.ingredientId}${l.note ? html` <span class="sub">${l.note}</span>` : null}</td>
            <td>${l.amount === null ? '-' : formatAmount(l.amount, g ? g.baseUnit : '')}</td></tr>`
        })}</table>
        ${r.unresolvedLines.length ? html`<div class="warn-block">
          <h3 class="label">Unresolved, not counted</h3>
          <ul class="plain">${r.unresolvedLines.map((t, i) => html`<li key=${i}>${t}</li>`)}</ul>
        </div>` : null}
      <//>
      <${Panel} label="Times">
        <table class="kv">
          <tr><td>prep</td><td>${r.prepMinutes === null ? '-' : r.prepMinutes + ' min'}</td></tr>
          <tr><td>cook</td><td>${r.cookMinutes === null ? '-' : r.cookMinutes + ' min'}</td></tr>
          <tr><td>reheat</td><td>${r.reheatMinutes === null ? 'default' : r.reheatMinutes + ' min'}</td></tr>
          <tr><td>keeps chilled</td><td>${r.chilledShelfLifeDays === null ? 'default' : r.chilledShelfLifeDays + ' d'}</td></tr>
          <tr><td>keeps frozen</td><td>${r.frozenShelfLifeDays === null ? 'default' : r.frozenShelfLifeDays + ' d'}</td></tr>
        </table>
      <//>
      <${Panel} label="Steps" cls="wide">
        <div class="steps">${r.steps || '-'}</div>
      <//>
      <${Panel} label="Source" theme="offline" cls="wide">
        <p class="sub">${p.source || '-'}${p.aiGenerated ? ', written with AI assistance' : ''}${p.attribution ? ' / ' + p.attribution : ''}${p.license ? ' / ' + p.license : ''}</p>
        ${r.sourceUrl ? html`<p class="sub">${r.sourceUrl}</p>` : null}
      <//>
    </div>
  </div>`
}

// Favourite flag, rating and the last cook date. Anyone with write access can
// change the flag and the rating.
function Marks ({ recipe }) {
  const save = patch => async () => {
    try {
      await api.put('/recipes/' + enc(recipe.id), patch)
      await refreshRecipes()
    } catch (err) { reportError(err) }
  }
  return html`<div class="row marks">
    <button type="button" class="chip" aria-pressed=${recipe.favourite ? 'true' : 'false'} disabled=${!canWrite.value}
      onClick=${save({ favourite: !recipe.favourite })}><i class=${'bi bi-star' + (recipe.favourite ? '-fill' : '')}></i> favourite</button>
    <span class="rating" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map(n => html`<button type="button" key=${n} class="chip"
      aria-label=${n + ' of 5'} aria-pressed=${recipe.rating === n ? 'true' : 'false'} disabled=${!canWrite.value}
      onClick=${save({ rating: recipe.rating === n ? null : n })}><i class=${'bi bi-star' + (recipe.rating >= n ? '-fill' : '')}></i></button>`)}</span>
    <span class="sub mono">${recipe.lastCookedAt ? 'cooked last ' + recipe.lastCookedAt : 'not cooked yet'}</span>
  </div>`
}

// SPEC 2.22: cook a recipe outside any plan. Servings made split into eaten
// now and stored as a portion item.
function CookNowPanel ({ recipe, onDone }) {
  const [made, setMade] = useState(String(recipe.yield))
  const [eaten, setEaten] = useState(String(recipe.yield))
  const [storage, setStorage] = useState('chilled')
  const [pending, setPending] = useState([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.get('/cook-now/pending').then(list => setPending(list.filter(j => j.recipeId === recipe.id))).catch(() => {})
  }, [recipe.id])
  const m = parseDecimal(made)
  const e = parseDecimal(eaten)
  const valid = m !== null && e !== null && m > 0 && e >= 0 && e <= m
  const stored = valid ? Math.round(m - e) : 0
  function setMadeKeepingStored (text) {
    // Eating everything stays the default until the eaten field is edited.
    if (eaten === made) setEaten(text)
    setMade(text)
  }
  async function run (fn) {
    setBusy(true)
    try {
      const r = await fn()
      const warn = r.warnings && r.warnings.length
      showToast(warn ? 'Cooked. ' + r.warnings.join('; ') : 'Cooked', warn ? 'orange' : 'green')
      onDone()
    } catch (err) {
      reportError(err)
      api.get('/cook-now/pending').then(list => setPending(list.filter(j => j.recipeId === recipe.id))).catch(() => {})
    } finally { setBusy(false) }
  }
  function cook () {
    const what = 'Cook ' + recipe.name + ' now? This takes the ingredients out of stowage-mgmt' + (stored > 0 ? ' and stows ' + stored + ' serving(s) as a portion item.' : '.')
    if (!window.confirm(what)) return
    run(() => api.post('/recipes/' + enc(recipe.id) + '/cook', { servings: m, eaten: e, leftoverStorage: storage }))
  }
  return html`<${Panel} label="Cook now" theme="orange">
    ${pending.map(j => html`<p class="warn" key=${j.id}>An earlier cook of this recipe (${j.cookDate}) stopped part-way.
      <${WriteBtn} theme="orange" onClick=${() => run(() => api.post('/cook-now/' + enc(j.id) + '/resume'))} disabled=${busy}>Finish it<//></p>`)}
    <div class="row">
      <${Field} label="Servings made"><${TextInput} value=${made} onInput=${setMadeKeepingStored} inputmode="decimal" /><//>
      <${Field} label="Eaten now"><${TextInput} value=${eaten} onInput=${setEaten} inputmode="decimal" /><//>
      <${Field} label="Stored servings"><span class="mono">${valid ? stored : '-'}</span><//>
      ${stored > 0 ? html`<${Field} label="Stored"><${Select} value=${storage} onChange=${setStorage} options=${['chilled', 'frozen']} /><//>` : null}
    </div>
    ${!valid ? html`<p class="warn">Eaten must be between 0 and servings made.</p>` : null}
    <div class="row">
      <${WriteBtn} theme="orange" onClick=${cook} disabled=${!valid || busy || !stowageAvailable.value}>Cook<//>
      <${Btn} onClick=${onDone}>Cancel<//>
    </div>
  <//>`
}

function numText (n) { return n === null || n === undefined ? '' : String(n) }

function RecipeEditor ({ recipe }) {
  const r = recipe || { name: '', yield: 4, prepMinutes: null, cookMinutes: null, reheatMinutes: null, chilledShelfLifeDays: null, frozenShelfLifeDays: null, steps: '', heavyWeather: false, tags: [], lines: [], unresolvedLines: [] }
  const [f, setF] = useState({
    name: r.name,
    yield: numText(r.yield),
    prepMinutes: numText(r.prepMinutes),
    cookMinutes: numText(r.cookMinutes),
    reheatMinutes: numText(r.reheatMinutes),
    chilledShelfLifeDays: numText(r.chilledShelfLifeDays),
    frozenShelfLifeDays: numText(r.frozenShelfLifeDays),
    steps: r.steps || '',
    heavyWeather: r.heavyWeather,
    tags: r.tags.join(', ')
  })
  const byId = ingredientsById.value
  const [lines, setLines] = useState(r.lines.map(l => ({ name: byId[l.ingredientId] ? byId[l.ingredientId].name : l.ingredientId, amount: numText(l.amount), note: l.note || '' })))
  const [unresolved, setUnresolved] = useState(r.unresolvedLines.slice())
  const set = (k, v) => setF(Object.assign({}, f, { [k]: v }))
  const ingByName = {}
  ingredients.value.forEach(i => { ingByName[i.name.toLowerCase()] = i })
  const setLine = (i, k, v) => setLines(lines.map((l, j) => j === i ? Object.assign({}, l, { [k]: v }) : l))

  async function save (e) {
    e.preventDefault()
    const body = { name: f.name.trim(), steps: f.steps, heavyWeather: f.heavyWeather, unresolvedLines: unresolved }
    body.tags = f.tags.split(',').map(t => t.trim()).filter(Boolean)
    const y = parseDecimal(f.yield)
    if (!body.name) return reportError('Name is required')
    if (!(y > 0)) return reportError('Servings must be more than 0')
    body.yield = y
    for (const k of ['prepMinutes', 'cookMinutes', 'reheatMinutes', 'chilledShelfLifeDays', 'frozenShelfLifeDays']) {
      const n = parseInteger(f[k])
      if (Number.isNaN(n)) return reportError(k + ' must be a whole number')
      body[k] = n
    }
    body.lines = []
    for (const l of lines) {
      if (!l.name.trim()) continue
      const ing = ingByName[l.name.trim().toLowerCase()]
      if (!ing) return reportError('Unknown ingredient "' + l.name + '"; add it in the Ingredients tab first')
      const a = parseDecimal(l.amount)
      if (Number.isNaN(a)) return reportError('Amount for ' + ing.name + ' must be a number')
      body.lines.push({ ingredientId: ing.id, amount: a, note: l.note.trim() || null })
    }
    try {
      const saved = recipe ? await api.put('/recipes/' + enc(recipe.id), body) : await api.post('/recipes', body)
      await refreshRecipes()
      window.location.hash = '#/recipes/' + enc(saved.id)
    } catch (err) { reportError(err) }
  }

  return html`<form onSubmit=${save}>
    <div class="toolbar">
      <div class="toolbar-main"><a href=${recipe ? '#/recipes/' + enc(recipe.id) : '#/recipes'} class="btn"><i class="bi bi-arrow-left"></i> Cancel</a></div>
      <div class="row"><${Btn} type="submit" theme="green">Save<//></div>
    </div>
    <div class="grid">
      <${Panel} label=${recipe ? 'Edit recipe' : 'New recipe'}>
        <${Field} label="Name"><${TextInput} value=${f.name} onInput=${v => set('name', v)} /><//>
        <div class="form-grid">
          <${Field} label="Servings"><${TextInput} value=${f.yield} onInput=${v => set('yield', v)} inputmode="decimal" /><//>
          <${Field} label="Prep min"><${TextInput} value=${f.prepMinutes} onInput=${v => set('prepMinutes', v)} inputmode="numeric" /><//>
          <${Field} label="Cook min"><${TextInput} value=${f.cookMinutes} onInput=${v => set('cookMinutes', v)} inputmode="numeric" /><//>
          <${Field} label="Reheat min" hint="blank: default"><${TextInput} value=${f.reheatMinutes} onInput=${v => set('reheatMinutes', v)} inputmode="numeric" /><//>
          <${Field} label="Keeps chilled, days" hint="blank: default"><${TextInput} value=${f.chilledShelfLifeDays} onInput=${v => set('chilledShelfLifeDays', v)} inputmode="numeric" /><//>
          <${Field} label="Keeps frozen, days" hint="blank: default"><${TextInput} value=${f.frozenShelfLifeDays} onInput=${v => set('frozenShelfLifeDays', v)} inputmode="numeric" /><//>
        </div>
        <${Field} label="Tags, comma separated"><${TextInput} value=${f.tags} onInput=${v => set('tags', v)} placeholder="one pot, quick" /><//>
        <${Field} label="Heavy weather"><${Toggle} value=${f.heavyWeather} onChange=${v => set('heavyWeather', v)} labels=${['YES', 'NO']} /><//>
      <//>
      <${Panel} label="Ingredients">
        <datalist id="ingredient-names">${ingredients.value.map(i => html`<option key=${i.id} value=${i.name} />`)}</datalist>
        ${lines.map((l, i) => {
          const ing = ingByName[l.name.trim().toLowerCase()]
          return html`<div class="line-row" key=${i}>
            <input type="text" class=${ing || !l.name ? '' : 'invalid'} list="ingredient-names" aria-label="Ingredient" placeholder="ingredient" value=${l.name} onInput=${e => setLine(i, 'name', e.target.value)} />
            <input type="text" class="amount" inputmode="decimal" aria-label="Amount" placeholder=${ing && ing.untracked ? 'opt.' : 'amount'} value=${l.amount} onInput=${e => setLine(i, 'amount', e.target.value)} />
            <span class="unit sub mono">${ing ? ing.baseUnit : ''}</span>
            <input type="text" class="note" aria-label="Note" placeholder="note" value=${l.note} onInput=${e => setLine(i, 'note', e.target.value)} />
            <${Btn} small theme="red" title="Remove" onClick=${() => setLines(lines.filter((x, j) => j !== i))}><i class="bi bi-x-lg"></i><//>
          </div>`
        })}
        <${Btn} onClick=${() => setLines(lines.concat([{ name: '', amount: '', note: '' }]))}>Add ingredient<//>
        ${unresolved.length ? html`<div class="warn-block">
          <h3 class="label">Unresolved lines</h3>
          <p class="sub">Not counted in shopping or cooking. Add each as an ingredient above, then remove it here.</p>
          ${unresolved.map((t, i) => html`<div class="row unresolved-row" key=${i}><span>${t}</span>
            <${Btn} small onClick=${() => setUnresolved(unresolved.filter((x, j) => j !== i))}>Remove<//></div>`)}
        </div>` : null}
      <//>
      <${Panel} label="Steps" cls="wide">
        <textarea rows="12" aria-label="Steps" value=${f.steps} onInput=${e => set('steps', e.target.value)}></textarea>
      <//>
    </div>
  </form>`
}
