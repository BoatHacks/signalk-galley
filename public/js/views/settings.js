// Settings tab: per-browser appearance, plugin configuration pointer,
// stowage-mgmt status and data attribution.
import { html } from '../lib.js'
import { appearance, setAppearance, mode, tzOffset } from '../mode.js'
import { config } from '../store.js'
import { Panel, Field, Toggle } from '../components.js'

export function SettingsView () {
  const cfg = config.value
  return html`<div class="grid">
    <${Panel} label="Appearance">
      <${Field} label="This browser" hint="Light applies in day mode only; at night the night palette is used in both."><${Toggle}
        value=${appearance.value === 'console'} onChange=${v => setAppearance(v ? 'console' : 'light')} labels=${['CONSOLE', 'LIGHT']} /><//>
      <p class="sub">environment.mode: ${mode.value}. Ship time: ${tzOffset.value === null ? 'UTC (no environment.time.timezoneOffset)' : 'UTC' + (tzOffset.value >= 0 ? '+' : '-') + Math.floor(Math.abs(tzOffset.value) / 60) + ':' + String(Math.abs(tzOffset.value) % 60).padStart(2, '0')}.</p>
    <//>
    <${Panel} label="stowage-mgmt" theme=${cfg && cfg.stowageAvailable ? 'green' : 'offline'}>
      <p>${!cfg ? '-' : cfg.stowageAvailable ? 'Connected. Stock, cooking and portions work.' : cfg.stowageState === 'unsupported' ? 'Installed, but too old. Galley needs signalk-stowage-mgmt 1.4.3 or later.' : 'Not running. Planning works; stock, cooking and portions need signalk-stowage-mgmt 1.4.3 or later.'}</p>
    <//>
    <${Panel} label="Plugin configuration">
      <p class="sub">Categories and expiry windows, default meals, diet tags, allergens, stowage locations for portions and opened packs, shelf lives and reheat time are set in the Signal K admin UI under Server, Plugin Config, Galley.</p>
      ${cfg ? html`<table class="kv">
        <tr><td>default meals</td><td>${cfg.defaultMeals.map(m => m.name).join(', ')}</td></tr>
        <tr><td>portion shelf life</td><td>${cfg.portionShelfLife.chilled} d chilled, ${cfg.portionShelfLife.frozen} d frozen</td></tr>
        <tr><td>expiry window</td><td>${cfg.globalExpiryWindowDays} d</td></tr>
      </table>` : null}
    <//>
    <${Panel} label="Data" theme="offline">
      <p class="sub">The ingredient catalog is derived from the Open Food Facts ingredients taxonomy, available under the Open Database License (ODbL). Starter recipes are written for this plugin.</p>
    <//>
  </div>`
}
