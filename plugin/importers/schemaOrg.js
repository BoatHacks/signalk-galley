// schema.org Recipe from JSON-LD in an HTML page (ARCHITECTURE.md 2.6).
const { isoMinutes, parseYield, text, uniqueStrings } = require('./common')
const hellofresh = require('./hellofresh')

const MAX_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 10000
const MAX_REDIRECTS = 3

function isRecipe (node) {
  if (!node || typeof node !== 'object') return false
  const t = node['@type']
  return t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))
}

function findRecipe (node, depth) {
  if (!node || typeof node !== 'object' || (depth || 0) > 6) return null
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipe(n, (depth || 0) + 1)
      if (r) return r
    }
    return null
  }
  if (isRecipe(node)) return node
  if (node['@graph']) return findRecipe(node['@graph'], (depth || 0) + 1)
  if (node.mainEntity) return findRecipe(node.mainEntity, (depth || 0) + 1)
  return null
}

function jsonLdBlocks (html) {
  const out = []
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let m
  while ((m = re.exec(html)) !== null) {
    try {
      out.push(JSON.parse(m[1].trim()))
    } catch (err) {
      // skip a broken block; another one may hold the recipe
    }
  }
  return out
}

// HelloFresh steps give "2 EL [3 EL | 4 EL] Butter\*" for 2, 3 and 4 servings.
// pick 'last' keeps the largest serving count's value, otherwise the first
// value, which matches the recipe's yield of 2. "*" or "\*" right after a word
// ("Öl*", "Salz\*") marks items not in the box.
function cleanStep (s, pick) {
  const t = pick === 'last'
    ? s.replace(/\d+(?:[.,]\d+)?(?:\s+[^\s[\]\d|]+)?\s*\[[^\]|]*\|\s*([^\]|]*?)\s*\]/g, '$1')
    : s
  return t.replace(/\s*\[[^\]|]*\|[^\]]*\]/g, '').replace(/\\\*/g, '').replace(/(\S)\*/g, '$1')
}

function instructions (value, pick) {
  const steps = []
  // Inside a list or a HowToStep, line breaks and <p> tags belong to one step
  // (HelloFresh puts one <p> per sentence in a step). A bare string is
  // one step per line.
  function walk (v, inStep) {
    if (!v) return
    if (typeof v === 'string') {
      const t = cleanStep(text(v), pick)
      steps.push(inStep ? t.replace(/\s+/g, ' ').trim() : t)
      return
    }
    if (Array.isArray(v)) {
      v.forEach(x => walk(x, true))
      return
    }
    if (typeof v === 'object') {
      if (v.itemListElement) {
        if (v.name) steps.push(text(v.name) + ':')
        walk(v.itemListElement, true)
      } else {
        walk(v.text || v.name, true)
      }
    }
  }
  walk(value)
  return steps.filter(Boolean).join('\n')
}

function names (value) {
  const list = Array.isArray(value) ? value : [value]
  return list.map(v => (v && typeof v === 'object' ? v.name : v)).filter(Boolean).map(text)
}

function tags (recipe) {
  const out = []
  if (typeof recipe.keywords === 'string') out.push(...recipe.keywords.split(','))
  else if (Array.isArray(recipe.keywords)) out.push(...recipe.keywords)
  out.push(...names(recipe.recipeCategory), ...names(recipe.recipeCuisine))
  return uniqueStrings(out).map(t => t.toLowerCase())
}

// Recipe object -> importer result: recipe fields plus ingredient texts.
function fromRecipe (recipe, sourceUrl, opts) {
  const license = typeof recipe.license === 'string' ? recipe.license : (recipe.license && recipe.license.url) || null
  const author = names(recipe.author).join(', ') || null
  const prep = isoMinutes(recipe.prepTime)
  const cook = isoMinutes(recipe.cookTime)
  const total = isoMinutes(recipe.totalTime)
  return {
    name: text(recipe.name) || 'Imported recipe',
    yield: parseYield(recipe.recipeYield) || 4,
    prepMinutes: prep,
    cookMinutes: cook !== null ? cook : (total !== null && prep !== null ? Math.max(0, total - prep) : total),
    steps: instructions(recipe.recipeInstructions, opts && opts.pick),
    sourceUrl: sourceUrl || (typeof recipe.url === 'string' ? recipe.url : null),
    tags: tags(recipe),
    license,
    attribution: author,
    ingredientTexts: (Array.isArray(recipe.recipeIngredient) ? recipe.recipeIngredient : (recipe.ingredients || []))
      .map(text).filter(Boolean)
  }
}

function parseHtml (html, sourceUrl) {
  for (const block of jsonLdBlocks(html)) {
    const r = findRecipe(block)
    if (!r) continue
    // Pages that give amounts for several serving counts: use the largest.
    const scaled = hellofresh.scaledIngredients(html)
    if (!scaled) return fromRecipe(r, sourceUrl)
    const d = fromRecipe(r, sourceUrl, { pick: 'last' })
    return Object.assign(d, scaled)
  }
  return null
}

// Fetches a page with the limits of ARCHITECTURE.md 6. fetchImpl is the
// global fetch, replaceable in tests.
async function fetchPage (url, fetchImpl) {
  const doFetch = fetchImpl || fetch
  let current = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed
    try {
      parsed = new URL(current)
    } catch (err) {
      throw new Error('invalid URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('only http and https URLs can be imported')
    const res = await doFetch(parsed.href, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': 'signalk-galley recipe import' }
    })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location'), parsed.href).href
      continue
    }
    if (!res.ok) throw new Error(`page returned HTTP ${res.status}`)
    const len = Number(res.headers.get('content-length') || 0)
    if (len > MAX_BYTES) throw new Error('page is larger than 2 MB')
    if (!res.body || typeof res.body.getReader !== 'function') {
      const t = await res.text()
      if (Buffer.byteLength(t) > MAX_BYTES) throw new Error('page is larger than 2 MB')
      return { html: t, url: parsed.href }
    }
    const reader = res.body.getReader()
    const chunks = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_BYTES) {
        await reader.cancel()
        throw new Error('page is larger than 2 MB')
      }
      chunks.push(Buffer.from(value))
    }
    return { html: Buffer.concat(chunks).toString('utf8'), url: parsed.href }
  }
  throw new Error('too many redirects')
}

async function importUrl (url, fetchImpl) {
  const page = await fetchPage(url, fetchImpl)
  const r = parseHtml(page.html, url)
  if (!r) throw new Error('no schema.org Recipe found on the page')
  return r
}

module.exports = { parseHtml, fromRecipe, findRecipe, importUrl, fetchPage, jsonLdBlocks }
