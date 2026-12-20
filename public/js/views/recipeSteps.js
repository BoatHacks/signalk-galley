// Step-by-step view: page 0 lists the ingredients, then one page per step.
// The page number lives in the hash (?s=2) so a reload keeps the place.
import { html, useEffect, useState } from '../lib.js'
import { enc } from '../api.js'
import { recipesById, ingredientsById } from '../store.js'
import { formatAmount, splitSteps, splitDurations, clockText, buildHash } from '../helpers.js'
import { Panel, Empty } from '../components.js'

let timerSeq = 0
let audio = null

// A short double beep. The context is created on the tap that starts a timer,
// because browsers only allow sound after a gesture.
function primeAudio () {
  try {
    const C = window.AudioContext || window.webkitAudioContext
    if (C && !audio) audio = new C()
    if (audio && audio.resume) audio.resume()
  } catch (e) { audio = null }
}
function beep () {
  if (navigator.vibrate) navigator.vibrate([200, 100, 200])
  if (!audio) return
  ;[0, 0.25].forEach(at => {
    const o = audio.createOscillator()
    const g = audio.createGain()
    o.frequency.value = 880
    g.gain.value = 0.2
    o.connect(g)
    g.connect(audio.destination)
    o.start(audio.currentTime + at)
    o.stop(audio.currentTime + at + 0.15)
  })
}

// Keeps the screen on while the view is open (Wake Lock API; browsers without
// it, such as Chromium 69, just let the screen sleep). The lock is dropped
// when the tab is hidden, so it is requested again on return.
function useWakeLock () {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!navigator.wakeLock) return undefined
    let lock = null
    let gone = false
    const take = () => {
      if (gone || document.visibilityState !== 'visible' || lock) return
      navigator.wakeLock.request('screen').then(l => {
        if (gone) { l.release(); return }
        lock = l
        setHeld(true)
        l.addEventListener('release', () => { lock = null; setHeld(false) })
      }, () => {})
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', take)
      if (lock) lock.release()
    }
  }, [])
  return held
}

// Countdown timers started by tapping a time in a step. They live in this
// component, so they keep running while the steps are paged.
function useTimers () {
  const [timers, setTimers] = useState([])
  const [, tick] = useState(0)
  const running = timers.length > 0
  useEffect(() => {
    if (!running) return undefined
    const t = setInterval(() => {
      tick(n => n + 1)
      const now = Date.now()
      if (timers.some(x => now >= x.end && Math.floor((now - x.end) / 1000) % 3 === 0)) beep()
    }, 1000)
    return () => clearInterval(t)
  }, [running, timers])
  return {
    timers,
    start: (label, seconds) => { primeAudio(); setTimers(l => l.concat({ id: ++timerSeq, label, end: Date.now() + seconds * 1000 })) },
    add: (id, seconds) => setTimers(l => l.map(x => x.id === id ? Object.assign({}, x, { end: Math.max(x.end, Date.now()) + seconds * 1000 }) : x)),
    stop: id => setTimers(l => l.filter(x => x.id !== id))
  }
}

function StepText ({ text, onTime }) {
  return html`<p class="step-text">${splitDurations(text).map((p, i) => p.seconds
    ? html`<button type="button" class="time-chip" key=${i} title="Start a timer" onClick=${() => onTime(p)}><i class="bi bi-stopwatch"></i> ${p.text}</button>`
    : p.text)}</p>`
}

export function RecipeSteps ({ id, page, servings }) {
  const r = recipesById.value[id]
  const steps = r ? splitSteps(r.steps) : []
  const last = steps.length
  const awake = useWakeLock()
  const tm = useTimers()
  const sv = parseInt(servings, 10)
  const [n, setN] = useState(sv > 0 ? Math.min(99, sv) : null)
  const portions = n || (r ? r.yield : 1)
  const raw = parseInt(page, 10)
  const cur = Number.isNaN(raw) ? 0 : Math.max(0, Math.min(last, raw))
  const go = pg => {
    if (pg < 0 || pg > last) return
    window.location.hash = buildHash(['recipes', id, 'steps'], { s: pg ? String(pg) : '', n: n && r && n !== r.yield ? String(n) : '' })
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
  }, [cur, last, id, n])
  if (!r) return html`<${Empty}>Recipe not found. <a href="#/recipes">All recipes</a><//>`
  const ing = ingredientsById.value
  const factor = portions / r.yield
  const setPortions = v => {
    const next = Math.max(1, Math.min(99, v))
    setN(next)
    window.history.replaceState(null, '', buildHash(['recipes', id, 'steps'], { s: cur ? String(cur) : '', n: next !== r.yield ? String(next) : '' }))
  }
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
    <div class="step-tools">
      <span class="servings" role="group" aria-label="Servings">
        <button type="button" class="btn small" aria-label="Fewer servings" disabled=${portions <= 1} onClick=${() => setPortions(portions - 1)}><i class="bi bi-dash-lg"></i></button>
        <span class="mono">${portions} serving${portions === 1 ? '' : 's'}</span>
        <button type="button" class="btn small" aria-label="More servings" disabled=${portions >= 99} onClick=${() => setPortions(portions + 1)}><i class="bi bi-plus-lg"></i></button>
      </span>
      ${portions !== r.yield ? html`<button type="button" class="btn small" onClick=${() => setPortions(r.yield)}>Reset to ${r.yield}</button>` : null}
      ${awake ? html`<span class="sub"><i class="bi bi-brightness-high"></i> screen stays on</span>` : null}
    </div>
    ${tm.timers.length ? html`<ul class="plain timers" aria-label="Timers">${tm.timers.map(x => {
      const left = (x.end - Date.now()) / 1000
      return html`<li key=${x.id} class=${'timer' + (left <= 0 ? ' done' : '')}>
        <span class="mono timer-clock">${left <= 0 ? 'Done' : clockText(left)}</span>
        <span class="sub">${x.label}</span>
        <button type="button" class="btn small" onClick=${() => tm.add(x.id, 60)}>+1 min</button>
        <button type="button" class="btn small" aria-label="Stop timer" onClick=${() => tm.stop(x.id)}><i class="bi bi-x-lg"></i></button>
      </li>`
    })}</ul>` : null}
    <p class="sub mono">${cur === 0 ? 'Ingredients' : 'Step ' + cur + ' of ' + last}</p>
    ${cur === 0
      ? html`<${Panel} label=${'Ingredients for ' + portions + ' servings'}>
          <table class="kv">${r.lines.map((l, i) => {
            const g = ing[l.ingredientId]
            return html`<tr key=${i}><td>${g ? g.name : l.ingredientId}${l.note ? html` <span class="sub">${l.note}</span>` : null}</td>
              <td>${l.amount === null ? '-' : formatAmount(l.amount * factor, g ? g.baseUnit : '')}</td></tr>`
          })}</table>
          ${r.unresolvedLines.length ? html`<div class="warn-block"><h3 class="label">Unresolved, not counted</h3>
            <ul class="plain">${r.unresolvedLines.map((t, i) => html`<li key=${i}>${t}</li>`)}</ul></div>` : null}
        <//>`
      : html`<div>
          ${cur > 1 ? html`<button type="button" class="step-side" onClick=${() => go(cur - 1)}><span class="sub mono">Previous, step ${cur - 1}</span>${steps[cur - 2]}</button>` : null}
          <${Panel} label=${'Step ' + cur} cls="step-current">
            <${StepText} text=${steps[cur - 1]} onTime=${p => tm.start('Step ' + cur + ': ' + p.text, p.seconds)} />
            ${portions !== r.yield ? html`<p class="sub">Amounts written in the step are for ${r.yield} servings.</p>` : null}
          <//>
          ${cur < last ? html`<button type="button" class="step-side" onClick=${() => go(cur + 1)}><span class="sub mono">Next, step ${cur + 1}</span>${steps[cur]}</button>` : null}
        </div>`}
    ${nav}
  </div>`
}
