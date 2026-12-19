// Crew tab: names, diet tags and allergens (SPEC 2.1, 2.6).
import { html, useState } from '../lib.js'
import { api, enc, canWrite } from '../api.js'
import { crew, config, refreshCrew, refreshPlan, reportError, showToast } from '../store.js'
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
        ${canWrite.value ? html`<div class="row"><${Btn} small onClick=${() => setEditing(c.id)}>Edit<//></div>` : null}
      <//>`)}</div>` : html`<${Empty}>No crew yet. New plans put every crew member on board each day.<//>`}
  </div>`
}

function CrewForm ({ member, onDone }) {
  const cfg = config.value || { dietTags: [], allergens: [] }
  const [name, setName] = useState(member ? member.name : '')
  const [diet, setDiet] = useState(member ? member.dietTags : [])
  const [allergens, setAllergens] = useState(member ? member.allergens : [])
  async function save (e) {
    e.preventDefault()
    if (!name.trim()) return reportError('Name is required')
    const body = { name: name.trim(), dietTags: diet, allergens }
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
      <div class="row">
        <${Btn} type="submit" theme="green">Save<//>
        <${Btn} onClick=${onDone}>Cancel<//>
        ${member ? html`<${Btn} theme="red" onClick=${remove}>Remove<//>` : null}
      </div>
    </form>
  <//>`
}
