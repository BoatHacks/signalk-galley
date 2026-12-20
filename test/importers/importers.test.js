const test = require('node:test')
const assert = require('node:assert')
const zlib = require('zlib')
const { parseIngredientLine, buildIndex, parseNumber } = require('../../plugin/importers/ingredientLine')
const { parseHtml, importUrl } = require('../../plugin/importers/schemaOrg')
const { detect } = require('../../plugin/importers')
const { isoMinutes, parseYield } = require('../../plugin/importers/common')
const { readZip } = require('../../plugin/importers/zip')
const catalog = require('../../data/ingredients.odbl.json').ingredients

const index = buildIndex(catalog)

test('ingredient lines convert to base units and match catalog names', () => {
  const cases = [
    ['400 g chopped tomatoes', 'off:en:peeled-tomatoes', 400],
    ['300 g tomatoes, diced', 'off:en:tomato', 300],
    ['1 kg potatoes', 'off:en:potato', 1000],
    ['2 onions, diced', 'off:en:onion', 2],
    ['3 cloves garlic', 'off:en:garlic', 3],
    ['1 (400 g) can chickpeas, drained', 'off:en:chickpea', 400],
    ['200ml coconut milk', 'off:en:coconut-milk', 200],
    ['1 ½ l milk', 'off:en:milk', 1500],
    ['500 g spaghetti', 'off:en:pasta', 500]
  ]
  for (const [line, id, amount] of cases) {
    assert.deepStrictEqual(parseIngredientLine(line, index), { ingredientId: id, amount, note: line }, line)
  }
})

test('untracked ingredients match without amount; unclear lines stay unresolved', () => {
  assert.strictEqual(parseIngredientLine('½ tsp salt', index).amount, null)
  assert.strictEqual(parseIngredientLine('½ tsp salt', index).ingredientId, 'off:en:salt')
  assert.match(parseIngredientLine('1 1/2 cups rice', index).reason, /does not convert/)
  assert.match(parseIngredientLine('1 can black beans', index).reason, /no fixed size/)
  assert.match(parseIngredientLine('4 chicken thighs', index).reason, /no unit/)
  assert.match(parseIngredientLine('2 dragon fruits', index).reason, /no matching/)
  assert.strictEqual(parseNumber('1 1/2'), 1.5)
})

test('ISO 8601 durations and yields', () => {
  assert.strictEqual(isoMinutes('PT1H30M'), 90)
  assert.strictEqual(isoMinutes('P0DT45M'), 45)
  assert.strictEqual(isoMinutes('soon'), null)
  assert.strictEqual(parseYield('4 servings'), 4)
  assert.strictEqual(parseYield(['6', '6 portions']), 6)
})

const html = `<html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"x"},
{"@type":["Recipe"],"name":"Tomato rice","recipeYield":"2 servings","prepTime":"PT10M","totalTime":"PT40M",
"keywords":"easy, One Pot","recipeCategory":"Dinner","author":{"@type":"Person","name":"Sam"},"license":"https://creativecommons.org/licenses/by/4.0/",
"recipeIngredient":["200 g rice","400 g chopped tomatoes","1 pinch &amp; a half of saffron"],
"recipeInstructions":[{"@type":"HowToSection","name":"Base","itemListElement":[{"@type":"HowToStep","text":"Fry the onion."}]},{"@type":"HowToStep","text":"Add <b>rice</b>."}]}]}
</script></head><body></body></html>`

test('schema.org Recipe JSON-LD inside @graph is mapped', () => {
  const r = parseHtml(html, 'https://example.org/r')
  assert.strictEqual(r.name, 'Tomato rice')
  assert.strictEqual(r.yield, 2)
  assert.strictEqual(r.prepMinutes, 10)
  assert.strictEqual(r.cookMinutes, 30)
  assert.deepStrictEqual(r.tags, ['easy', 'one pot', 'dinner'])
  assert.strictEqual(r.attribution, 'Sam')
  assert.strictEqual(r.steps, 'Base:\nFry the onion.\nAdd rice .')
  assert.strictEqual(r.ingredientTexts.length, 3)
})

test('URL import follows at most 3 redirects and refuses non-http URLs', async () => {
  let hops = 0
  const fakeFetch = async (url) => {
    hops++
    if (url.endsWith('/final')) return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
    return new Response('', { status: 302, headers: { location: url.endsWith('/a') ? '/final' : '/a' } })
  }
  const r = await importUrl('https://example.org/start', fakeFetch)
  assert.strictEqual(r.name, 'Tomato rice')
  assert.strictEqual(hops, 3)
  const loop = async (url) => new Response('', { status: 302, headers: { location: url + 'x' } })
  await assert.rejects(importUrl('https://example.org/', loop), /too many redirects/)
  await assert.rejects(importUrl('file:///etc/passwd', fakeFetch), /only http and https/)
})

const mealie = {
  name: 'Lentil soup',
  slug: 'lentil-soup',
  recipeYield: '4 servings',
  prepTime: '15 minutes',
  performTime: '1 hour 5 minutes',
  orgURL: 'https://example.org/soup',
  tags: [{ name: 'Soup' }],
  recipeCategory: [{ name: 'Dinner' }],
  recipeIngredient: [{ originalText: '250 g red lentils' }, { quantity: 1, unit: { name: 'l' }, food: { name: 'vegetable stock' } }],
  recipeInstructions: [{ text: 'Simmer.' }]
}

const tandoor = {
  name: 'Fried rice',
  servings: 2,
  working_time: 10,
  waiting_time: 15,
  keywords: [{ name: 'Leftovers' }],
  steps: [{ instruction: 'Fry.', ingredients: [{ amount: 300, unit: { name: 'g' }, food: { name: 'rice' } }, { is_header: true, note: 'Sauce' }, { amount: 2, food: { name: 'eggs' } }] }]
}

// Writes a ZIP with stored (uncompressed) entries.
function makeZip (files) {
  const parts = []
  const central = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content)
    const nameBuf = Buffer.from(name)
    const crc = zlib.crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    parts.push(local, nameBuf, data)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE(20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt32LE(crc, 16)
    c.writeUInt32LE(data.length, 20)
    c.writeUInt32LE(data.length, 24)
    c.writeUInt16LE(nameBuf.length, 28)
    c.writeUInt32LE(offset, 42)
    central.push(c, nameBuf)
    offset += 30 + nameBuf.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat(parts.concat([cd, end]))
}

test('file import detects Mealie and Tandoor JSON, their ZIP exports, and galley JSON', () => {
  let d = detect(Buffer.from(JSON.stringify(mealie)))
  assert.strictEqual(d.drafts[0].name, 'Lentil soup')
  assert.strictEqual(d.drafts[0].prepMinutes, 15)
  assert.strictEqual(d.drafts[0].cookMinutes, 65)
  assert.deepStrictEqual(d.drafts[0].tags, ['soup', 'dinner'])
  assert.deepStrictEqual(d.drafts[0].ingredientTexts, ['250 g red lentils', '1 l vegetable stock'])

  d = detect(tandoor)
  assert.deepStrictEqual(d.drafts[0].ingredientTexts, ['300 g rice', '2 eggs'])

  const tandoorZip = makeZip({ 'export.zip': makeZip({ 'recipe.json': JSON.stringify(tandoor) }) })
  d = detect(tandoorZip)
  assert.deepStrictEqual(d.drafts.map(x => x.name), ['Fried rice'])

  const mealieZip = makeZip({ 'recipes/lentil-soup/lentil-soup.json': JSON.stringify(mealie), 'recipes/lentil-soup/images/x.webp': 'xx' })
  assert.deepStrictEqual(detect(mealieZip).drafts.map(x => x.name), ['Lentil soup'])
  assert.strictEqual(readZip(mealieZip).length, 2)

  d = detect({ format: 'signalk-galley', version: 1, recipes: [], ingredients: [] })
  assert.strictEqual(d.kind, 'galley')
  assert.throws(() => detect(Buffer.from('hello')), /unrecognised file/)
})

test('German lines, units and HelloFresh step markup', () => {
  const cases = [
    ['150 g Tomatenmark', 'off:en:tomato-concentrate', 150],
    ['1 Stück Zwiebel', 'off:en:onion', 1],
    ['2 Zehen Knoblauch', 'off:en:garlic', 2],
    ['400 g Kartoffeln', 'off:en:potato', 400]
  ]
  for (const [line, id, amount] of cases) {
    assert.deepStrictEqual(parseIngredientLine(line, index), { ingredientId: id, amount, note: line }, line)
  }
  assert.strictEqual(parseIngredientLine('nach Geschmack Salz', index).ingredientId, 'off:en:salt')
  const ld = { '@type': 'Recipe', name: 'x', recipeYield: 2, recipeInstructions: [{ '@type': 'HowToStep', text: '2 EL [3 EL | 4 EL] Butter\\* erhitzen.' }] }
  const r = parseHtml('<script type="application/ld+json">' + JSON.stringify(ld) + '</script>', 'https://example.org/r')
  assert.strictEqual(r.steps, '2 EL Butter erhitzen.')
})

test('piece weight converts pieces to the base unit; plain water is dropped', () => {
  const { resolveLines } = require('../../plugin/importers/ingredientLine')
  assert.deepStrictEqual(parseIngredientLine('2 Stück Karotte', index), { ingredientId: 'off:en:carrot', amount: 160, note: '2 Stück Karotte' })
  assert.strictEqual(parseIngredientLine('3 carrots', index).amount, 240)
  assert.strictEqual(parseIngredientLine('1 Stück Porree', index).amount, 200)
  const r = resolveLines(['400 ml Wasser', '250 g Hähnchenbrustfilet', '150 g Kochsahne leicht'], catalog)
  assert.deepStrictEqual(r.unresolvedLines, [])
  assert.deepStrictEqual(r.lines.map(l => l.ingredientId), ['off:en:chicken-breast', 'off:en:cream'])
})

test('a page with JSON-LD: every ingredient row and step on the page is imported', () => {
  const { resolveLines } = require('../../plugin/importers/ingredientLine')
  const fx = require('../fixtures/multi-serving-page.json')
  const r = parseHtml('<script type="application/ld+json">' + JSON.stringify(fx.jsonLd) + '</script>', fx.source)
  assert.deepStrictEqual(r.ingredientTexts, fx.pageIngredients.map(([a, b]) => a + ' ' + b))
  // the page prints "[3 EL | 4 EL]" for other serving counts and "*" for items not in the box
  const norm = x => x.replace(/\s+/g, ' ').trim()
  assert.deepStrictEqual(r.steps.split('\n').map(norm),
    fx.pageSteps.map(x => norm(x.replace(/\s*\[[^\]|]*\|[^\]]*\]/g, '').replace(/\*/g, ''))))
  assert.strictEqual(r.yield, 2)
  assert.strictEqual(r.cookMinutes, 30)
  const res = resolveLines(r.ingredientTexts, catalog)
  assert.deepStrictEqual(res.unresolvedLines, [])
  assert.strictEqual(res.lines.length, 12)
})

test('HelloFresh yields: amounts per serving scale the recipe to the largest serving count', () => {
  const { resolveLines } = require('../../plugin/importers/ingredientLine')
  const fx = require('../fixtures/multi-serving-page.json')
  const html = '<script type="application/ld+json">' + JSON.stringify(fx.jsonLd) + '</script>' +
    '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ props: { pageProps: { recipe: fx.nextData } } }) + '</script>'
  const r = parseHtml(html, fx.source)
  assert.strictEqual(r.yield, 4)
  // the page's rows for 4 servings, except the amounts that package sizes make uneven
  const page4 = fx.pageIngredientsByYield['4']
  const got = r.ingredientTexts
  assert.strictEqual(got.length, page4.length)
  const differs = got.filter((g, i) => g !== page4[i])
  // Petersilie is 10 g for 2, 3 and 4 servings: median 3.33 g per serving, 13 g for 4
  assert.deepStrictEqual(differs, ['13 g Petersilie'])
  // per serving, the result matches the page at 2 servings wherever the page scales evenly
  const perServing = got.map(g => Number(g.split(' ')[0]) / 4)
  assert.strictEqual(perServing[0] * 2, 250)
  assert.strictEqual(perServing[3] * 2, 150)
  // steps use the 4-serving amounts
  assert.ok(r.steps.includes('4 EL Butter an'))
  assert.ok(r.steps.includes('Koche 600 ml Wasser auf'))
  assert.ok(r.steps.includes('200 ml Wasser und die Sahne'))
  assert.ok(!r.steps.includes('['))
  const res = resolveLines(got, catalog)
  assert.deepStrictEqual(res.unresolvedLines, [])
  assert.strictEqual(res.lines.find(l => l.ingredientId === 'off:en:butter').amount, 60)
})

test('a step with several paragraphs stays one step', () => {
  const ld = { '@type': 'Recipe', name: 'x', recipeInstructions: [
    { '@type': 'HowToStep', text: '<p>Heize den Backofen vor. </p>\n<p>Hähnchen schneiden.</p>' },
    { '@type': 'HowToStep', text: 'Anrichten. \n\nGuten Appetit!' }] }
  const r = parseHtml('<script type="application/ld+json">' + JSON.stringify(ld) + '</script>', 'u')
  assert.strictEqual(r.steps, 'Heize den Backofen vor. Hähnchen schneiden.\nAnrichten. Guten Appetit!')
  const plain = parseHtml('<script type="application/ld+json">' + JSON.stringify({ '@type': 'Recipe', name: 'y', recipeInstructions: 'Eins.\nZwei.' }) + '</script>', 'u')
  assert.strictEqual(plain.steps, 'Eins.\nZwei.')
})

test('HelloFresh lines: spoons of solids, combined herbs, Paprika multicolor, text after a comma', () => {
  const { resolveLines, splitCombined } = require('../../plugin/importers/ingredientLine')
  // a spoon of something counted in g is read as 1 ml = 1 g
  assert.deepStrictEqual(parseIngredientLine('2 Esslöffel Butter', index), { ingredientId: 'off:en:butter', amount: 30, note: '2 Esslöffel Butter' })
  assert.strictEqual(parseIngredientLine('2 TL Zucker', index).amount, 10)
  // "Paprika multicolor" is the vegetable, "Paprikapulver" the spice
  assert.strictEqual(parseIngredientLine('4 Stück Paprika multicolor', index).ingredientId, 'off:en:bell-pepper')
  assert.strictEqual(parseIngredientLine('2 Stück rote Spitzpaprika', index).ingredientId, 'off:en:bell-pepper')
  // the whole name wins over the part in front of the comma
  assert.strictEqual(parseIngredientLine('900 g Weißer Reis, vorgekocht', index).ingredientId, 'off:en:cooked-rice')
  assert.strictEqual(parseIngredientLine('300 g tomatoes, diced', index).ingredientId, 'off:en:tomato')
  // two herbs in one line share the amount
  assert.deepStrictEqual(splitCombined('13 g Petersilie glatt/Thymian'), ['6.5 g Petersilie glatt', '6.5 g Thymian'])
  assert.deepStrictEqual(splitCombined('1/2 cup rice'), ['1/2 cup rice'])
  const r = resolveLines(['20 g Petersilie/Thymian'], catalog)
  assert.deepStrictEqual(r.lines, [
    { ingredientId: 'off:en:parsley', amount: 10, note: '20 g Petersilie/Thymian' },
    { ingredientId: 'off:en:thyme', amount: null, note: '20 g Petersilie/Thymian' }])
})

test('HelloFresh steps: a "*" after a word is removed, a lone "*" stays', () => {
  const ld = { '@type': 'Recipe', name: 'x', recipeInstructions: [{ '@type': 'HowToStep', text: '<p>2 EL Öl* erhitzen, Salz* und Pfeffer*.</p>' }, { '@type': 'HowToStep', text: 'Fußnote: * nicht in der Box' }] }
  const r = parseHtml('<script type="application/ld+json">' + JSON.stringify(ld) + '</script>', 'u')
  assert.strictEqual(r.steps, '2 EL Öl erhitzen, Salz und Pfeffer.\nFußnote: * nicht in der Box')
})

test('HelloFresh yields: pieces round to halves, "nach Geschmack" and amountless measures drop the number', () => {
  const nd = { props: { pageProps: { recipe: { name: 'x', ingredients: [{ id: 'a', name: 'Zitrone' }, { id: 'b', name: 'Öl' }, { id: 'c', name: 'Salz' }],
    yields: [
      { yields: 2, ingredients: [{ id: 'a', amount: 1, unit: 'Stück' }, { id: 'b', amount: 1, unit: 'nach Geschmack' }, { id: 'c', amount: 0, unit: 'g' }] },
      { yields: 3, ingredients: [{ id: 'a', amount: 1, unit: 'Stück' }, { id: 'b', amount: 1, unit: 'nach Geschmack' }, { id: 'c', amount: 0, unit: 'g' }] },
      { yields: 4, ingredients: [{ id: 'a', amount: 1, unit: 'Stück' }, { id: 'b', amount: 2, unit: 'nach Geschmack' }, { id: 'c', amount: 0, unit: 'g' }] }] } } } }
  const html = '<script type="application/ld+json">' + JSON.stringify({ '@type': 'Recipe', name: 'x' }) + '</script>' +
    '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify(nd) + '</script>'
  // Zitrone: median 1/3 per serving, 1.33 for 4, rounded to 1.5
  assert.deepStrictEqual(parseHtml(html, 'u').ingredientTexts, ['1.5 Stück Zitrone', 'nach Geschmack Öl', 'Salz'])
})
