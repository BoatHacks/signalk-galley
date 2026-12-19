// Crew tab: names, diet tags, allergens and disliked ingredients (SPEC 2.1, 2.6).
import { html, useState } from '../lib.js'
import { api, enc, canWrite } from '../api.js'
import { crew, config, ingredients, ingredientsById, refreshCrew, refreshPlan, reportError, showToast } from '../store.js'
import { byName } from '../helpers.js'
import { Panel, Field, TextInput, Chips, Btn, WriteBtn, Empty } from '../components.js'

export function CrewView () {
  const [editing, setEditing] = useState(null)
  const list = crew.value.slice().sort(byName)
  return html`<div>
    <div class="toolbar"><div class="toolbar-main"></div>
      <div class="row"><${WriteBtn} theme="green" onClick=${() => setEditing('new')}>Add crew member<//></div></div>
    ${editing === 'new' ? html`<${CrewForm} member=${null} onDone=${() => setEditing(null)} />` : null}
    ${list.length ? html`<div class="grid">${list.map(c => editing === c.id
      ? html`<${CrewForm} key=${c.id} member=${c} onDone=${() => setEditing(null)} />`
      : html`<${Panel} key=${c.id} label=${c.name} theme=${c.dietTags.length || c.allergens.length ? 'orange' : 'teal'}>
        <p class="sub">${c.dietTags.length ? c.dietTags.join(', ') : 'no diet tags'}</p>
        <p class="sub">${c.allergens.length ? 'allergic to ' + c.allergens.join(', ') : 'no allergens'}</p>
        ${c.dislikes.length ? html`<p class="sub">does not like ${c.dislikes.map(ingName).join(', ')}</p>` : null}
        ${canWrite.value ? html`<div class="row"><${Btn} small onClick=${() => setEditing(c.id)}>Edit<//></div>` : null}
      <//>`)}</div>` : html`<${Empty}>No crew yet. New plans put every crew member on board each day.<//>`}
  </div>`
}

function ingName (id) {
  const ing = ingredientsById.value[id]
  return ing ? ing.name : id
}

function CrewForm ({ member, onDone }) {
  const cfg = config.value || { dietTags: [], allergens: [] }
  const [name, setName] = useState(member ? member.name : '')
  const [diet, setDiet] = useState(member ? member.dietTags : [])
  const [allergens, setAllergens] = useState(member ? member.allergens : [])
  const [dislikes, setDislikes] = useState(member ? member.dislikes : [])
  const [dislikeName, setDislikeName] = useState('')
  function addDislike () {
    const q = dislikeName.trim().toLowerCase()
    if (!q) return
    const ing = ingredients.value.find(i => i.name.toLowerCase() === q)
    if (!ing) return reportError('No ingredient named ' + dislikeName.trim())
    if (dislikes.indexOf(ing.id) < 0) setDislikes(dislikes.concat([ing.id]))
    setDislikeName('')
  }
  async function save (e) {
    e.preventDefault()
    if (!name.trim()) return reportError('Name is required')
    const body = { name: name.trim(), dietTags: diet, allergens, dislikes }
    try {
      if (member) await api.put('/crew/' + enc(member.id), body)
      else await api.post('/crew', body)
      await refreshCrew()
      await refreshPlan()
      onDone()
    } catch (err) { reportError(err) }
  }
  async function remove () {
    if (!window.confirm('Remove ' + member.name + ' from the crew?')) return
    try {
      await api.del('/crew/' + enc(member.id))
      await refreshCrew()
      showToast(member.name + ' removed', 'green')
      onDone()
    } catch (err) { reportError(err) }
  }
  return html`<${Panel} label=${member ? 'Edit ' + member.name : 'New crew member'} cls="wide">
    <form onSubmit=${save}>
      <${Field} label="Name"><${TextInput} value=${name} onInput=${setName} /><//>
      <h3 class="label">Diet</h3>
      <${Chips} options=${cfg.dietTags.map(d => d.name)} selected=${diet} onChange=${setDiet} />
      <h3 class="label">Allergens</h3>
      <${Chips} options=${cfg.allergens} selected=${allergens} onChange=${setAllergens} />
      <h3 class="label">Does not like</h3>
      <p class="sub">Plan slots with these ingredients get a note; they are not marked as conflicts.</p>
      <div class="chips">${dislikes.map(id => html`<button type="button" class="chip" aria-pressed="true" key=${id}
        title="Remove" onClick=${() => setDislikes(dislikes.filter(x => x !== id))}>${ingName(id)} <i class="bi bi-x-lg"></i></button>`)}</div>
      <datalist id="dislike-names">${ingredients.value.map(i => html`<option key=${i.id} value=${i.name} />`)}</datalist>
      <div class="row">
        <input type="text" list="dislike-names" aria-label="Disliked ingredient" placeholder="ingredient" value=${dislikeName}
          onInput=${e => setDislikeName(e.target.value)} onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); addDislike() } }} />
        <${Btn} onClick=${addDislike}>Add<//>
      </div>
      <div class="row">
        <${Btn} type="submit" theme="green">Save<//>
        <${Btn} onClick=${onDone}>Cancel<//>
        ${member ? html`<${Btn} theme="red" onClick=${remove}>Remove<//>` : null}
      </div>
    </form>
  <//>`
}
