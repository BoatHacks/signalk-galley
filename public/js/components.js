// Shared building blocks: panels, fields, buttons, toggles.
import { html } from './lib.js'
import { canWrite } from './api.js'

export function Panel ({ theme, label, children, cls, pulse }) {
  return html`<section class=${'sk-card theme-' + (theme || 'teal') + (pulse ? ' pulse' : '') + (cls ? ' ' + cls : '')}>
    ${label ? html`<h2 class="label">${label}</h2>` : null}
    ${children}
  </section>`
}

export function Field ({ label, children, hint }) {
  return html`<div class="field">
    <label class="f">${label}${children}</label>
    ${hint ? html`<div class="sub">${hint}</div>` : null}
  </div>`
}

export function TextInput ({ value, onInput, placeholder, inputmode, type, list }) {
  return html`<input type=${type || 'text'} value=${value === null || value === undefined ? '' : value}
    inputmode=${inputmode} placeholder=${placeholder} list=${list}
    onInput=${e => onInput(e.target.value)} />`
}

export function Select ({ value, onChange, options, empty }) {
  return html`<select value=${value || ''} onChange=${e => onChange(e.target.value)}>
    ${empty !== undefined ? html`<option value="">${empty}</option>` : null}
    ${options.map(o => typeof o === 'string'
      ? html`<option value=${o} selected=${o === value}>${o}</option>`
      : html`<option value=${o.value} selected=${o.value === value}>${o.label}</option>`)}
  </select>`
}

// A button that writes; hidden after the first 403 (ARCHITECTURE.md 2.8).
export function WriteBtn (props) {
  if (!canWrite.value) return null
  return Btn(props)
}

export function Btn ({ onClick, children, theme, title, disabled, small, type }) {
  return html`<button type=${type || 'button'} class=${'btn' + (theme ? ' theme-' + theme : '') + (small ? ' small' : '')}
    title=${title} disabled=${disabled} onClick=${onClick}>${children}</button>`
}

// Bracket toggle: [ ON ] / [ OFF ].
export function Toggle ({ value, onChange, labels, disabled }) {
  const l = labels || ['ON', 'OFF']
  return html`<span class="toggle">
    <button type="button" aria-pressed=${value ? 'true' : 'false'} disabled=${disabled} onClick=${() => onChange(true)}>[ ${l[0]} ]</button>
    <button type="button" aria-pressed=${value ? 'false' : 'true'} disabled=${disabled} onClick=${() => onChange(false)}>[ ${l[1]} ]</button>
  </span>`
}

// Bracket toggle with more than two choices: [ A ] [ B ] [ C ].
export function Choice ({ value, onChange, options, disabled }) {
  return html`<span class="toggle choice">
    ${options.map(o => html`<button type="button" key=${o.value} aria-pressed=${value === o.value ? 'true' : 'false'}
      disabled=${disabled} onClick=${() => onChange(o.value)}>[ ${o.label} ]</button>`)}
  </span>`
}

// Multi-select as a row of chip buttons.
export function Chips ({ options, selected, onChange, disabled }) {
  const set = selected || []
  return html`<div class="chips">
    ${options.map(o => {
      const on = set.indexOf(o) >= 0
      return html`<button type="button" class="chip" aria-pressed=${on ? 'true' : 'false'} disabled=${disabled}
        onClick=${() => onChange(on ? set.filter(x => x !== o) : set.concat([o]))}>${o}</button>`
    })}
  </div>`
}

export function Tag ({ theme, children }) {
  return html`<span class=${'tag theme-' + (theme || 'teal')}>${children}</span>`
}

export function Empty ({ children }) {
  return html`<p class="sub empty">${children}</p>`
}
