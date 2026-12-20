// Parses a free-text ingredient line ("400 g chopped tomatoes") into amount,
// unit and name, converts the amount to the ingredient's base unit and
// matches the name against catalog names and aliases (ARCHITECTURE.md 2.6).
// Lines without a confident match come back unresolved.

const UNICODE_FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅕': 0.2, '⅛': 0.125 }

// unit word -> [base unit, factor]
const UNITS = {
  g: ['g', 1], gram: ['g', 1], grams: ['g', 1], gr: ['g', 1],
  kg: ['g', 1000], kilogram: ['g', 1000], kilograms: ['g', 1000],
  oz: ['g', 28.3495], ounce: ['g', 28.3495], ounces: ['g', 28.3495],
  lb: ['g', 453.592], lbs: ['g', 453.592], pound: ['g', 453.592], pounds: ['g', 453.592],
  ml: ['ml', 1], milliliter: ['ml', 1], milliliters: ['ml', 1], millilitre: ['ml', 1], millilitres: ['ml', 1],
  cl: ['ml', 10], dl: ['ml', 100],
  l: ['ml', 1000], liter: ['ml', 1000], liters: ['ml', 1000], litre: ['ml', 1000], litres: ['ml', 1000],
  tsp: ['ml', 5], teaspoon: ['ml', 5], teaspoons: ['ml', 5],
  tbsp: ['ml', 15], tablespoon: ['ml', 15], tablespoons: ['ml', 15], tbs: ['ml', 15],
  cup: ['ml', 240], cups: ['ml', 240],
  pc: ['pc', 1], pcs: ['pc', 1], piece: ['pc', 1], pieces: ['pc', 1],
  clove: ['pc', 1], cloves: ['pc', 1],
  // German
  gramm: ['g', 1], kilogramm: ['g', 1000], kilo: ['g', 1000],
  el: ['ml', 15], esslöffel: ['ml', 15], tl: ['ml', 5], teelöffel: ['ml', 5],
  stück: ['pc', 1], stk: ['pc', 1], zehe: ['pc', 1], zehen: ['pc', 1]
}

// Units that only say how much, not what: kept in the note.
const VAGUE_UNITS = ['pinch', 'pinches', 'dash', 'dashes', 'handful', 'handfuls', 'sprig', 'sprigs', 'bunch', 'bunches',
  'can', 'cans', 'tin', 'tins', 'jar', 'jars', 'packet', 'packets', 'pack', 'packs',
  'prise', 'prisen', 'msp', 'bund', 'zweig', 'zweige', 'dose', 'dosen', 'glas', 'packung', 'packungen', 'päckchen']

const DESCRIPTORS = ['chopped', 'diced', 'minced', 'sliced', 'grated', 'crushed', 'fresh', 'freshly', 'dried', 'ground',
  'large', 'small', 'medium', 'finely', 'roughly', 'whole', 'peeled', 'of', 'a', 'an', 'the',
  'about', 'some', 'cooked', 'raw', 'frozen', 'drained', 'rinsed', 'optional']

const SPOONS = ['tsp', 'teaspoon', 'teaspoons', 'tbsp', 'tablespoon', 'tablespoons', 'tbs', 'el', 'esslöffel', 'tl', 'teelöffel']

const WATER = ['water', 'wasser', 'hot water', 'cold water', 'warm water', 'heißes wasser', 'kaltes wasser', 'warmes wasser', 'lauwarmes wasser']

function parseNumber (s) {
  let total = 0
  let found = false
  for (const part of s.trim().split(/\s+/)) {
    if (UNICODE_FRACTIONS[part] !== undefined) {
      total += UNICODE_FRACTIONS[part]
      found = true
      continue
    }
    const mixed = /^(\d+)([½⅓⅔¼¾⅕⅛])$/.exec(part)
    if (mixed) {
      total += Number(mixed[1]) + UNICODE_FRACTIONS[mixed[2]]
      found = true
      continue
    }
    const frac = /^(\d+)\/(\d+)$/.exec(part)
    if (frac && Number(frac[2]) !== 0) {
      total += Number(frac[1]) / Number(frac[2])
      found = true
      continue
    }
    const n = Number(part.replace(',', '.'))
    if (!Number.isFinite(n)) return null
    total += n
    found = true
  }
  return found ? total : null
}

function cleanName (s) {
  return s.toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .split(',')[0]
    .replace(/[^a-z0-9äöüßéèàç\- ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ')
}

// cleanName without descriptor words ("chopped", "large", ...).
function normalizeName (s) {
  return cleanName(s).split(' ').filter(w => w && !DESCRIPTORS.includes(w)).join(' ').trim()
}

function singular (w) {
  if (w.endsWith('oes')) return w.slice(0, -2)
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y'
  if (w.endsWith('es') && /(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2)
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}

function singularPhrase (s) {
  return s.split(' ').map(singular).join(' ')
}

// Index of catalog names and aliases. Keys are tried in order: the cleaned
// name as written, then without descriptor words, each also in singular.
// A key written in the catalog wins over one produced by dropping
// descriptors, so "chopped tomatoes" (an alias of canned tomatoes) and
// "tomatoes" (fresh) stay apart.
function buildIndex (ingredients) {
  const written = new Map()
  const stripped = new Map()
  function put (map, key, ing) {
    if (key && !map.has(key)) map.set(key, ing)
  }
  for (const ing of ingredients) {
    for (const n of [ing.name].concat(ing.aliases || [])) {
      const c = cleanName(n)
      put(written, c, ing)
      put(written, singularPhrase(c), ing)
      const st = normalizeName(n)
      put(stripped, st, ing)
      put(stripped, singularPhrase(st), ing)
    }
  }
  return { written, stripped }
}

function matchName (name, index) {
  // The whole name, with what follows a comma ("Weißer Reis, vorgekocht"),
  // is tried before the part in front of the comma.
  const whole = cleanName(String(name).replace(/,/g, ' '))
  const c = cleanName(name)
  const st = normalizeName(name)
  for (const key of [whole, singularPhrase(whole), c, singularPhrase(c)]) {
    if (key && index.written.has(key)) return index.written.get(key)
  }
  for (const key of [st, singularPhrase(st)]) {
    if (key && index.written.has(key)) return index.written.get(key)
    if (key && index.stripped.has(key)) return index.stripped.get(key)
  }
  if (!st) return null
  // Longest catalog name contained as whole words, if only one has that length.
  const words = ' ' + singularPhrase(st) + ' '
  let best = null
  let bestLen = 0
  let tie = false
  for (const [k, ing] of index.written) {
    if (!words.includes(' ' + k + ' ')) continue
    if (k.length > bestLen) {
      best = ing
      bestLen = k.length
      tie = false
    } else if (k.length === bestLen && ing !== best) {
      tie = true
    }
  }
  return best && !tie ? best : null
}

// Splits "400 g chopped tomatoes" into { amount, unit, rest }.
function splitLine (text) {
  const t = text.trim().replace(/^[-*•]\s*/, '')
  const m = /^((?:\d+(?:[.,]\d+)?|\d+\/\d+|[½⅓⅔¼¾⅕⅛]|\d+[½⅓⅔¼¾⅕⅛])(?:\s+(?:\d+\/\d+|[½⅓⅔¼¾⅕⅛]))?)\s*(.*)$/.exec(t)
  if (!m) return { amount: null, unit: null, rest: t }
  const amount = parseNumber(m[1])
  let rest = m[2]
  // "1 (400 g) can chickpeas": the parenthetical gives the real amount
  const paren = /^\(\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\s*\)\s*(.*)$/.exec(rest)
  if (paren && UNITS[paren[2].toLowerCase()]) {
    const inner = Number(paren[1].replace(',', '.'))
    const after = paren[3].replace(/^(cans?|tins?|jars?|packs?|packets?)\s+/i, '')
    return { amount: amount * inner, unit: paren[2].toLowerCase(), rest: after }
  }
  const u = /^([a-zA-ZäöüßÄÖÜ]+)\.?\s+(.*)$/.exec(rest)
  if (u) {
    const word = u[1].toLowerCase()
    if (UNITS[word] || VAGUE_UNITS.includes(word)) return { amount, unit: word, rest: u[2] }
  }
  rest = rest.replace(/^x\s+/i, '')
  return { amount, unit: null, rest }
}

// Returns { ingredientId, amount, note } or { unresolved: text, reason }.
function parseIngredientLine (text, index) {
  const raw = String(text || '').trim()
  if (!raw) return { unresolved: raw, reason: 'empty line' }
  const { amount, unit, rest } = splitLine(raw)
  const ing = matchName(rest, index) || (unit && VAGUE_UNITS.includes(unit) ? null : matchName(raw, index))
  if (!ing) return { unresolved: raw, reason: 'no matching ingredient' }
  if (ing.untracked) return { ingredientId: ing.id, amount: null, note: raw }
  if (amount === null) return { unresolved: raw, reason: `no amount for ${ing.name}` }
  if (unit === null) {
    if (ing.baseUnit === 'pc') return { ingredientId: ing.id, amount, note: raw }
    if (ing.pieceWeight) return { ingredientId: ing.id, amount: Math.round(amount * ing.pieceWeight * 100) / 100, note: raw }
    return { unresolved: raw, reason: `no unit for ${ing.name} (${ing.baseUnit})` }
  }
  if (VAGUE_UNITS.includes(unit)) return { unresolved: raw, reason: `"${unit}" has no fixed size` }
  const [base, factor] = UNITS[unit]
  if (base === 'pc' && ing.baseUnit !== 'pc' && ing.pieceWeight) {
    return { ingredientId: ing.id, amount: Math.round(amount * factor * ing.pieceWeight * 100) / 100, note: raw }
  }
  // A mass for a liquid counted in ml ("150 g Kochsahne") is taken as 1 g = 1 ml,
  // and so is a spoon of something counted in g ("2 EL Butter" is 30 g).
  if ((base === 'g' && ing.baseUnit === 'ml') || (SPOONS.includes(unit) && ing.baseUnit === 'g')) {
    return { ingredientId: ing.id, amount: Math.round(amount * factor * 100) / 100, note: raw }
  }
  if (base !== ing.baseUnit) return { unresolved: raw, reason: `${unit} does not convert to ${ing.baseUnit} for ${ing.name}` }
  return { ingredientId: ing.id, amount: Math.round(amount * factor * 100) / 100, note: raw }
}

// "13 g Dill/Petersilie" -> ["6.5 g Dill", "6.5 g Petersilie"], with the
// amount shared equally. A line without "/" between two words comes back as is.
function splitCombined (text) {
  const { amount, unit, rest } = splitLine(text)
  const head = rest.split(',')[0]
  if (!/[a-zA-Zäöüß]\s*\/\s*[a-zA-Zäöüß]/.test(head)) return [text]
  const parts = head.split('/').map(x => x.trim()).filter(Boolean)
  if (parts.length < 2) return [text]
  const share = amount === null ? '' : String(Math.round(amount / parts.length * 100) / 100) + ' '
  return parts.map(p => share + (unit ? unit + ' ' : '') + p)
}

// Resolves a list of lines into recipe lines and unresolved texts.
function resolveLines (texts, ingredients) {
  const index = buildIndex(ingredients)
  const lines = []
  const unresolvedLines = []
  for (const t of texts) {
    // Plain water ("400 ml Wasser") is not stock; the step text covers it.
    if (WATER.includes(normalizeName(splitLine(String(t || '')).rest))) continue
    const parts = splitCombined(String(t || ''))
    if (parts.length === 1) {
      const whole = parseIngredientLine(t, index)
      if (whole.unresolved !== undefined) {
        if (whole.unresolved) unresolvedLines.push(whole.unresolved)
      } else {
        lines.push({ ingredientId: whole.ingredientId, amount: whole.amount, note: whole.note })
      }
      continue
    }
    // Each part is matched on its own; the note keeps the line as written.
    for (const p of parts) {
      const r = parseIngredientLine(p, index)
      if (r.unresolved !== undefined) unresolvedLines.push(r.unresolved)
      else lines.push({ ingredientId: r.ingredientId, amount: r.amount, note: t })
    }
  }
  return { lines, unresolvedLines }
}

module.exports = { parseIngredientLine, resolveLines, splitCombined, buildIndex, matchName, splitLine, parseNumber, normalizeName, cleanName }
