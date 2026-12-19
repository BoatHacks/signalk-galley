#!/usr/bin/env node
// Writes openApi.json from the route table below. test/backend/openapi.test.js
// checks that every registered route is listed.
const fs = require('fs')
const path = require('path')
const pkg = require('../package.json')

const ref = n => ({ $ref: '#/components/schemas/' + n })
const json = schema => ({ content: { 'application/json': { schema } } })
const ok = (schema, desc) => ({ description: desc || 'OK', ...(schema ? json(schema) : {}) })
const err = { description: 'Error', ...json(ref('Error')) }
const p = (name, desc) => ({ name, in: 'path', required: true, schema: { type: 'string' }, description: desc })
const q = (name, desc, type) => ({ name, in: 'query', required: false, schema: { type: type || 'string' }, description: desc })

// [method, path, tag, summary, { params, body, response, status }]
const ROUTES = [
  ['get', '/api/webapp-config', 'Config', 'Lists and stowage-mgmt state for the webapp', { response: ref('WebappConfig') }],
  ['get', '/api/ingredients', 'Ingredients', 'List ingredients', { response: { type: 'array', items: ref('Ingredient') } }],
  ['post', '/api/ingredients', 'Ingredients', 'Create an ingredient', { body: ref('Ingredient'), response: ref('Ingredient'), status: 201 }],
  ['get', '/api/ingredients/{id}', 'Ingredients', 'Get an ingredient', { params: [p('id')], response: ref('Ingredient') }],
  ['put', '/api/ingredients/{id}', 'Ingredients', 'Update an ingredient', { params: [p('id')], body: ref('Ingredient'), response: ref('Ingredient') }],
  ['delete', '/api/ingredients/{id}', 'Ingredients', 'Delete an ingredient (409 while a recipe uses it)', { params: [p('id')], status: 204 }],
  ['get', '/api/ingredients/{id}/mappings', 'Ingredients', 'List the stowage-mgmt items mapped to an ingredient', { params: [p('id')], response: { type: 'array', items: ref('Mapping') } }],
  ['post', '/api/ingredients/{id}/mappings', 'Ingredients', 'Map a stowage-mgmt item with its pack size', { params: [p('id')], body: ref('Mapping'), response: ref('Mapping'), status: 201 }],
  ['put', '/api/mappings/{id}', 'Ingredients', 'Update a mapping', { params: [p('id')], body: ref('Mapping'), response: ref('Mapping') }],
  ['delete', '/api/mappings/{id}', 'Ingredients', 'Delete a mapping', { params: [p('id')], status: 204 }],
  ['get', '/api/recipes', 'Recipes', 'List recipes', { params: [q('q', 'name contains'), q('tag', 'has this tag'), q('heavyWeather', 'true: heavy-weather recipes only'), q('noFridge', 'true: recipes without chilled ingredients')], response: { type: 'array', items: ref('Recipe') } }],
  ['post', '/api/recipes', 'Recipes', 'Create a recipe', { body: ref('Recipe'), response: ref('Recipe'), status: 201 }],
  ['get', '/api/recipes/{id}', 'Recipes', 'Get a recipe', { params: [p('id')], response: ref('Recipe') }],
  ['put', '/api/recipes/{id}', 'Recipes', 'Update a recipe', { params: [p('id')], body: ref('Recipe'), response: ref('Recipe') }],
  ['delete', '/api/recipes/{id}', 'Recipes', 'Delete a recipe (409 while a plan uses it)', { params: [p('id')], status: 204 }],
  ['post', '/api/import/url', 'Import', 'Import a recipe from a web page (schema.org JSON-LD)', { body: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } }, response: ref('ImportResult'), status: 201 }],
  ['post', '/api/import/file', 'Import', 'Import a file: Mealie or Tandoor export, schema.org JSON or HTML, galley export (raw body, up to 5 MB)', { rawBody: true, response: ref('ImportResult'), status: 201 }],
  ['get', '/api/export', 'Import', 'Export ingredients, mappings, recipes and crew as galley JSON', { response: { type: 'object' } }],
  ['get', '/api/crew', 'Crew', 'List crew', { response: { type: 'array', items: ref('CrewMember') } }],
  ['post', '/api/crew', 'Crew', 'Add a crew member', { body: ref('CrewMember'), response: ref('CrewMember'), status: 201 }],
  ['put', '/api/crew/{id}', 'Crew', 'Update a crew member', { params: [p('id')], body: ref('CrewMember'), response: ref('CrewMember') }],
  ['delete', '/api/crew/{id}', 'Crew', 'Remove a crew member', { params: [p('id')], status: 204 }],
  ['get', '/api/plans', 'Plans', 'List plans', { response: { type: 'array', items: ref('Plan') } }],
  ['post', '/api/plans', 'Plans', 'Create a plan with the default meals and all crew', { body: ref('Plan'), response: ref('Plan'), status: 201 }],
  ['get', '/api/plans/{id}', 'Plans', 'Plan with slots, prep sessions and warnings', { params: [p('id')], response: ref('PlanView') }],
  ['put', '/api/plans/{id}', 'Plans', 'Update a plan: name, dates, meals, state, day crew and passage flag. Shortening or removing meals deletes their slots.', { params: [p('id')], body: ref('Plan'), response: ref('Plan') }],
  ['delete', '/api/plans/{id}', 'Plans', 'Delete a plan', { params: [p('id')], status: 204 }],
  ['put', '/api/plans/{id}/slots/{day}/{meal}', 'Plans', 'Plan a slot: a recipe, a portion source, or empty ({})', { params: [p('id'), p('day', '0-based plan day'), p('meal', 'meal id')], body: ref('SlotInput'), response: ref('Slot') }],
  ['post', '/api/plans/{id}/slots/{day}/{meal}/skip', 'Plans', 'Skip a slot', { params: [p('id'), p('day'), p('meal')], response: ref('Slot') }],
  ['post', '/api/plans/{id}/slots/{day}/{meal}/cook', 'Cooking', 'Cook a slot: deduct ingredients in stowage-mgmt and stow leftovers (503 without stowage-mgmt)', { params: [p('id'), p('day'), p('meal')], response: ref('CookResult') }],
  ['get', '/api/plans/{id}/prep', 'Plans', 'List prep sessions', { params: [p('id')], response: { type: 'array', items: ref('PrepSession') } }],
  ['post', '/api/plans/{id}/prep', 'Plans', 'Add a prep session (day may be before the plan starts)', { params: [p('id')], body: ref('PrepSession'), response: ref('PrepSession'), status: 201 }],
  ['put', '/api/plans/{id}/prep/{prepId}', 'Plans', 'Update a prep session', { params: [p('id'), p('prepId')], body: ref('PrepSession'), response: ref('PrepSession') }],
  ['delete', '/api/plans/{id}/prep/{prepId}', 'Plans', 'Delete a prep session', { params: [p('id'), p('prepId')], status: 204 }],
  ['post', '/api/plans/{id}/prep/{prepId}/skip', 'Plans', 'Skip a prep session', { params: [p('id'), p('prepId')], response: ref('PrepSession') }],
  ['post', '/api/plans/{id}/prep/{prepId}/cook', 'Cooking', 'Cook a prep session and stow the portions', { params: [p('id'), p('prepId')], response: ref('CookResult') }],
  ['get', '/api/plans/{id}/base-prep', 'Plans', 'List base prep sessions', { params: [p('id')], response: { type: 'array', items: ref('BasePrepSession') } }],
  ['post', '/api/plans/{id}/base-prep', 'Plans', 'Add a base prep session: one ingredient prepared ahead for the listed slots', { params: [p('id')], body: ref('BasePrepSession'), response: ref('BasePrepSession'), status: 201 }],
  ['put', '/api/plans/{id}/base-prep/{basePrepId}', 'Plans', 'Update a base prep session', { params: [p('id'), p('basePrepId')], body: ref('BasePrepSession'), response: ref('BasePrepSession') }],
  ['delete', '/api/plans/{id}/base-prep/{basePrepId}', 'Plans', 'Delete a base prep session', { params: [p('id'), p('basePrepId')], status: 204 }],
  ['post', '/api/plans/{id}/base-prep/{basePrepId}/skip', 'Plans', 'Skip a base prep session', { params: [p('id'), p('basePrepId')], response: ref('BasePrepSession') }],
  ['post', '/api/plans/{id}/base-prep/{basePrepId}/cook', 'Cooking', 'Cook a base prep session: deduct the raw ingredient and stow the prepared amount', { params: [p('id'), p('basePrepId')], response: ref('CookResult') }],
  ['get', '/api/plans/{id}/requirements', 'Planner', 'Per ingredient: required, on hand, covered, shortfall', { params: [p('id')], response: { type: 'object' } }],
  ['get', '/api/plans/{id}/shopping-list', 'Planner', 'Shopping list; never changes stowage-mgmt', { params: [p('id')], response: { type: 'object' } }],
  ['get', '/api/plans/{id}/shopping-list.txt', 'Planner', 'Shopping list as plain text', { params: [p('id')], text: true }],
  ['get', '/api/plans/{id}/portion-suggestions', 'Planner', 'Empty slots that leftovers or prepped portions could fill', { params: [p('id')], response: { type: 'array', items: { type: 'object' } } }],
  ['post', '/api/plans/{id}/portion-suggestions/apply', 'Planner', 'Plan the chosen suggestions', { params: [p('id')], body: { type: 'object', required: ['suggestionIds'], properties: { suggestionIds: { type: 'array', items: { type: 'string' } } } }, response: { type: 'object' } }],
  ['get', '/api/plans/{id}/prep-offer', 'Planner', 'Passage runs with meals that could be cooked beforehand', { params: [p('id')], response: { type: 'object' } }],
  ['post', '/api/plans/{id}/prep-offer/apply', 'Planner', 'Turn the chosen passage meals into prep sessions', { params: [p('id')], body: { type: 'object', required: ['slots'], properties: { slots: { type: 'array', items: { type: 'object', properties: { day: { type: 'integer' }, meal: { type: 'string' } } } } } }, response: { type: 'object' } }],
  ['get', '/api/plans/{id}/base-prep-offer', 'Planner', 'Ingredients with base prep steps that recur across planned meals, grouped into batches', { params: [p('id')], response: { type: 'object' } }],
  ['post', '/api/plans/{id}/base-prep-offer/apply', 'Planner', 'Turn the chosen uses into base prep sessions', { params: [p('id')], body: { type: 'object', required: ['uses'], properties: { uses: { type: 'array', items: { type: 'object', properties: { day: { type: 'integer' }, meal: { type: 'string' }, ingredientId: { type: 'string' } } } } } }, response: { type: 'object' } }],
  ['get', '/api/portions', 'Cooking', 'Cooked portions in stock, with servings left and expiry', { response: { type: 'object' } }],
  ['get', '/api/suggestions/expiring', 'Planner', 'Recipes ranked by how much soon-expiring stock they use', { response: { type: 'object' } }]
]

const obj = props => ({ type: 'object', properties: props })
const S = { type: 'string' }
const N = { type: 'number' }
const I = { type: 'integer' }
const B = { type: 'boolean' }
const SA = { type: 'array', items: S }
const nul = t => Object.assign({ nullable: true }, t)

const schemas = {
  Error: { type: 'object', required: ['error'], properties: { error: S } },
  Ingredient: obj({ id: S, name: S, category: nul(S), untracked: B, baseUnit: { type: 'string', enum: ['g', 'ml', 'pc'] }, storageClass: { type: 'string', enum: ['ambient', 'chilled', 'frozen'] }, openedShelfLifeDays: nul(I), openedStorageClass: nul(S), aliases: SA, allergens: SA, foodClasses: SA, basePrep: nul(obj({ label: S, refAmount: nul(N), activeMinutes: nul(I), cookMinutes: nul(I), chilledShelfLifeDays: nul(I), frozenShelfLifeDays: nul(I) })) }),
  Mapping: obj({ id: S, ingredientId: S, itemId: S, packSize: N, preferred: B, opened: B, sourceMappingId: nul(S), basePrepId: nul(S), prepared: B }),
  RecipeLine: obj({ ingredientId: S, amount: nul(N), note: nul(S) }),
  Recipe: obj({ id: S, name: S, yield: N, prepMinutes: nul(I), cookMinutes: nul(I), reheatMinutes: nul(I), chilledShelfLifeDays: nul(I), frozenShelfLifeDays: nul(I), steps: S, heavyWeather: B, tags: SA, sourceUrl: nul(S), provenance: obj({ source: S, license: nul(S), attribution: nul(S), aiGenerated: B }), lines: { type: 'array', items: ref('RecipeLine') }, unresolvedLines: SA, needsFridge: B }),
  ImportResult: obj({ recipes: { type: 'array', items: ref('Recipe') } }),
  CrewMember: obj({ id: S, name: S, dietTags: SA, allergens: SA, dislikes: SA }),
  Meal: obj({ id: S, name: S, time: nul(S) }),
  Plan: obj({ id: S, name: S, siteId: nul(S), startDate: { type: 'string', format: 'date' }, days: I, state: { type: 'string', enum: ['draft', 'active', 'archived'] }, meals: { type: 'array', items: ref('Meal') }, crew: SA, dayInfo: { type: 'object', additionalProperties: obj({ crew: SA, passage: B }) } }),
  PortionSource: obj({ itemId: S, prepId: S, slotId: S }),
  SlotInput: obj({ recipeId: S, servings: N, eaten: N, leftoverStorage: { type: 'string', enum: ['chilled', 'frozen'] }, portionSource: ref('PortionSource') }),
  Slot: obj({ id: S, planId: S, day: I, mealId: S, state: { type: 'string', enum: ['empty', 'planned', 'cooking', 'cooked', 'skipped'] }, recipeId: nul(S), cookedServings: nul(N), eatenServings: nul(N), leftoverStorage: nul(S), portionSource: nul(ref('PortionSource')), cookedAt: nul(S) }),
  PrepSession: obj({ id: S, planId: S, day: I, recipeId: S, servings: N, storage: { type: 'string', enum: ['chilled', 'frozen'] }, state: S, cookedAt: nul(S) }),
  BasePrepSession: obj({ id: S, planId: S, day: I, ingredientId: S, amount: N, stockAmount: N, storage: { type: 'string', enum: ['chilled', 'frozen'] }, state: S, cookedAt: nul(S), slotIds: SA }),
  PlanView: obj({ plan: ref('Plan'), slots: { type: 'array', items: ref('Slot') }, prep: { type: 'array', items: ref('PrepSession') }, basePrep: { type: 'array', items: ref('BasePrepSession') }, conflicts: { type: 'array', items: { type: 'object' } }, stockKnown: B }),
  CookResult: obj({ state: S, warnings: SA, journalId: S, resumed: B }),
  WebappConfig: obj({ stowageAvailable: B, stowageState: { type: 'string', enum: ['absent', 'available', 'unsupported'] }, shipDate: S, categories: { type: 'array', items: obj({ name: S, expiryWindowDays: nul(I) }) }, globalExpiryWindowDays: I, dietTags: { type: 'array', items: obj({ name: S, excludedClasses: SA }) }, allergens: SA, foodClasses: SA, defaultMeals: { type: 'array', items: obj({ name: S, time: nul(S) }) }, portionShelfLife: obj({ chilled: I, frozen: I }) })
}

const paths = {}
for (const [method, route, tag, summary, o] of ROUTES) {
  const op = { tags: [tag], summary, responses: {} }
  if (o.params) op.parameters = o.params
  if (o.body) op.requestBody = { required: true, ...json(o.body) }
  if (o.rawBody) op.requestBody = { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }
  const status = String(o.status || 200)
  op.responses[status] = o.text ? { description: 'OK', content: { 'text/plain': { schema: S } } } : status === '204' ? { description: 'Deleted' } : ok(o.response)
  op.responses.default = err
  paths[route] = paths[route] || {}
  paths[route][method] = op
}

const doc = {
  openapi: '3.0.3',
  info: { title: 'Galley', description: pkg.description, version: pkg.version, license: { name: 'EUPL-1.2', url: 'https://interoperable-europe.ec.europa.eu/collection/eupl/eupl-text-eupl-12' } },
  servers: [{ url: '/plugins/signalk-galley' }],
  tags: ['Config', 'Ingredients', 'Recipes', 'Import', 'Crew', 'Plans', 'Planner', 'Cooking'].map(name => ({ name })),
  paths,
  components: { schemas }
}
fs.writeFileSync(path.join(__dirname, '..', 'openApi.json'), JSON.stringify(doc, null, 2) + '\n')
console.log(Object.keys(paths).length + ' paths')
