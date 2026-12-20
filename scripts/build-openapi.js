#!/usr/bin/env node
// Writes openApi.json from the route table below. test/backend/openapi.test.js
// checks that every registered route is listed and that every operation has
// an operationId and a description.
const fs = require('fs')
const path = require('path')
const pkg = require('../package.json')
const { FOOD_CLASSES, BASE_UNITS, STORAGE_CLASSES, PORTION_STORAGE } = require('../plugin/constants')

const ref = n => ({ $ref: '#/components/schemas/' + n })
const json = schema => ({ content: { 'application/json': { schema } } })
const arr = items => ({ type: 'array', items })
const S = { type: 'string' }
const N = { type: 'number' }
const I = { type: 'integer' }
const B = { type: 'boolean' }
const SA = arr(S)
const d = (description, schema) => Object.assign({ description }, schema)
const nul = t => Object.assign({ nullable: true }, t)
const ro = t => Object.assign({ readOnly: true }, t)
const en = (values, description) => Object.assign({ type: 'string', enum: values }, description ? { description } : {})
const obj = (props, required) => Object.assign({ type: 'object', properties: props }, required ? { required } : {})
const date = description => ({ type: 'string', format: 'date', description })

const p = (name, description) => ({ name, in: 'path', required: true, schema: S, description })
const q = (name, description, schema) => ({ name, in: 'query', required: false, schema: schema || S, description })
const PLAN = p('id', 'plan id')
const DAY = { name: 'day', in: 'path', required: true, schema: I, description: '0-based day of the plan; day 0 is the start date' }
const MEAL = p('meal', 'meal id from the plan\'s `meals`')
const PREP = p('prepId', 'prep session id')

// Body schemas for create (required fields) and update (every field optional;
// fields left out keep their value).
function bodies (name, props, required) {
  return {
    [name + 'Create']: obj(props, required),
    [name + 'Update']: Object.assign(obj(props), { description: 'Fields left out keep their value. Lists replace the stored list.' })
  }
}

// ---------------------------------------------------------------- schemas

const Conflict = obj({
  kind: en(['allergen', 'diet', 'dislike'], 'allergen: the ingredient carries an allergen of the crew member. diet: the ingredient has a food class the crew member\'s diet tag excludes. dislike: the crew member dislikes the ingredient; a dislike does not mark the slot.'),
  crewId: S,
  ingredientId: S,
  allergen: d('kind allergen only', S),
  dietTag: d('kind diet only', S),
  foodClass: d('kind diet only', S)
}, ['kind', 'crewId', 'ingredientId'])

const PlanWarning = obj({
  kind: en(['allergen', 'diet', 'dislike', 'portion-missing', 'portion-expired', 'source-missing', 'source-skipped', 'source-window', 'source-over-allocated', 'base-prep-window', 'base-prep-short', 'base-prep-stock', 'item-missing'],
    'allergen, diet, dislike: as in RecipeConflict. portion-missing: the portion item is no longer in stock. portion-expired: the portion item expires before the slot\'s date. source-missing: the portion source was deleted. source-skipped: the portion source was skipped. source-window: the slot is after the source\'s last day within its shelf life. source-over-allocated: the slots eating from the source eat more servings than it makes. base-prep-window: the slot is after the base prep\'s last day within its shelf life. base-prep-short: the served slots need more than the session\'s amount plus stock amount. base-prep-stock: planned stock amounts claim more prepared stock than is on hand. item-missing: an item of an item slot is no longer in stowage-mgmt.'),
  slotId: S,
  day: I,
  mealId: S,
  crewId: S,
  ingredientId: S,
  allergen: S,
  dietTag: S,
  foodClass: S,
  itemId: d('portion-missing, portion-expired, item-missing', S),
  itemName: d('item-missing', nul(S)),
  expiresAt: d('portion-expired', S),
  sourceDay: d('source-window', I),
  lastDay: d('source-window: last plan day the source keeps until', I),
  sourceKind: d('source-over-allocated', en(['prep', 'slot'])),
  sourceId: d('source-over-allocated', S),
  allocated: d('source-over-allocated: servings planned from the source', N),
  produced: d('source-over-allocated: servings the source makes', N),
  basePrepId: d('base-prep-*', S),
  prepDay: d('base-prep-window', I),
  needed: d('base-prep-short: raw amount the served slots need', N),
  amount: d('base-prep-short: amount + stock amount of the session', N),
  claimed: d('base-prep-stock', N),
  onHand: d('base-prep-stock', N)
}, ['kind', 'slotId', 'day', 'mealId'])

const ingredientProps = {
  name: S,
  baseUnit: en(BASE_UNITS, 'unit for every amount of this ingredient: recipe lines, pack sizes, requirements'),
  category: d('one of the configured categories (GET /api/webapp-config)', S),
  untracked: d('true for staples such as salt or water: never counted, deducted or bought by amount', B),
  storageClass: en(STORAGE_CLASSES),
  openedShelfLifeDays: d('days an opened pack keeps', nul(I)),
  openedStorageClass: nul(en(STORAGE_CLASSES)),
  pieceWeight: d('g or ml of one piece (SPEC 2.23), so "2 Stück" converts to the base unit; null for none', nul(N)),
  aliases: SA,
  allergens: d('from the configured allergen list', SA),
  foodClasses: arr(en(FOOD_CLASSES)),
  basePrep: d('base prep steps (SPEC 2.19), e.g. potatoes peeled and boiled; null for none. Needs a chilled or a frozen shelf life.', nul(obj({
    label: d('e.g. "peeled and boiled"', S),
    refAmount: d('base-unit amount activeMinutes refers to', nul(N)),
    activeMinutes: d('peeling, cutting per refAmount', nul(I)),
    cookMinutes: d('per batch', nul(I)),
    chilledShelfLifeDays: nul(I),
    frozenShelfLifeDays: nul(I)
  })))
}

const recipeLine = obj({
  ingredientId: S,
  amount: d('in the ingredient\'s base unit, for the recipe\'s yield. Required unless the ingredient is untracked.', nul(N)),
  note: d('free text, e.g. "to taste" or "diced"', nul(S))
}, ['ingredientId'])

const provenance = obj({
  source: en(['own', 'importedUrl', 'importedFile', 'starter']),
  license: nul(S),
  attribution: nul(S),
  aiGenerated: d('set on recipes written with AI assistance', B)
})

const recipeProps = {
  name: S,
  yield: d('servings the ingredient amounts make', N),
  prepMinutes: nul(I),
  cookMinutes: nul(I),
  reheatMinutes: d('null: the configured default applies', nul(I)),
  chilledShelfLifeDays: d('days cooked portions keep chilled; null: the configured default applies', nul(I)),
  frozenShelfLifeDays: d('days cooked portions keep frozen; null: the configured default applies', nul(I)),
  steps: d('method as free text', S),
  heavyWeather: d('can be cooked underway in heavy weather', B),
  favourite: d('marked as a favourite', B),
  rating: d('1 to 5 stars; null: not rated', nul(I)),
  lastCookedAt: d('ship date of the last completed cook; read-only', nul(S)),
  tags: SA,
  sourceUrl: nul(S),
  provenance,
  lines: arr(ref('RecipeLine')),
  unresolvedLines: d('imported ingredient lines not matched to a catalog ingredient; not counted in requirements', SA)
}

const crewProps = {
  name: S,
  dietTags: d('from the configured diet tags (GET /api/webapp-config)', SA),
  allergens: d('from the configured allergen list', SA),
  dislikes: d('ingredient ids', SA)
}

const mealProps = { id: d('on PUT: keep an existing meal by its id; meals without an id are added, meals left out are deleted with their slots', S), name: S, time: d('HH:MM', nul(S)) }
const dayInfoEntry = obj({ crew: d('crew member ids on board that day', SA), passage: d('a passage day (prep offer, SPEC 2.17)', B), through: d('on PUT: also apply crew and passage to every day up to and including this one; days past the plan end are ignored', I) })
const dayInfo = Object.assign(obj({}), { description: 'keyed by 0-based day', additionalProperties: dayInfoEntry })

const planProps = {
  name: S,
  startDate: date('date of day 0'),
  days: d('1 to 366', I),
  siteId: d('stowage-mgmt site; default: the vessel site', nul(S)),
  state: en(['draft', 'active', 'archived'], 'draft -> active -> archived. Only one plan can be active.'),
  meals: arr(obj(mealProps, ['name']))
}

const portionSource = d('exactly one of the three', obj({
  itemId: d('a cooked portion item in stock (GET /api/portions)', S),
  prepId: d('a prep session of this plan', S),
  slotId: d('a recipe slot of this plan; eats its extra servings', S)
}))

const slotItem = obj({ itemId: d('stowage-mgmt item id', S), name: d('read from stowage-mgmt when it is available', nul(S)), quantity: d('whole stowage units', { type: 'integer', minimum: 1 }) }, ['itemId', 'quantity'])

const slotInput = d('A recipe, a portion source, stowage items eaten as they are (e.g. 2 apples), or {} to empty the slot.', obj({
  recipeId: S,
  servings: d('servings cooked; default: eaten. Servings above eaten become leftover portions.', N),
  eaten: d('servings eaten at this meal; default: crew on board that day', N),
  leftoverStorage: en(PORTION_STORAGE, 'storage for leftover servings; default chilled'),
  portionSource,
  items: d('item slot: 1 to 50 stowage-mgmt items with whole-unit quantities; not portion items', arr(ref('SlotItem')))
}))

const stockItem = obj({
  itemId: S,
  name: d('stowage-mgmt item name', S),
  quantity: d('item quantity at the site', N),
  packSize: d('base-unit amount per item, from the mapping or from the item unit (SPEC 2.21)', N),
  itemUnit: d('the item unit (g, kg, ml, l...) packSize was taken from, SPEC 2.21', nul(S)),
  amount: d('quantity x packSize', N),
  opened: d('an opened pack managed by galley', B),
  prepared: d('a prepared item (SPEC 2.19); counts only for slots a base prep session serves', B),
  expiresAt: date('stowage-mgmt expiry, or null')
})

const schemas = Object.assign({
  Error: obj({ error: S }, ['error']),
  WebappConfig: obj({
    stowageAvailable: B,
    stowageState: en(['absent', 'available', 'unsupported']),
    shipDate: date('today in ship local time'),
    categories: arr(obj({ name: S, expiryWindowDays: nul(I) })),
    globalExpiryWindowDays: I,
    dietTags: arr(obj({ name: S, excludedClasses: arr(en(FOOD_CLASSES)) })),
    allergens: SA,
    foodClasses: arr(en(FOOD_CLASSES)),
    defaultMeals: arr(obj({ name: S, time: nul(S) })),
    portionShelfLife: obj({ chilled: d('days', N), frozen: d('days', N) }),
    defaultReheatMinutes: N
  }),

  Ingredient: obj(Object.assign({ id: ro(d('UUID, or a stable id such as off:en:rice for bundled ingredients', S)) }, ingredientProps)),
  Mapping: obj({
    id: ro(S),
    ingredientId: ro(S),
    itemId: d('stowage-mgmt item id', S),
    packSize: d('base-unit amount one item holds', N),
    preferred: d('used for pack rounding on the shopping list; one per ingredient', B),
    opened: ro(d('an opened-pack mapping created by cooking', B)),
    sourceMappingId: ro(nul(S)),
    prepared: d('the item holds the ingredient already in its base prep form (bought or prepared earlier); packSize is the raw amount it replaces', B),
    basePrepId: ro(d('set on the item a cooked base prep session created', nul(S)))
  }),
  MappingCreate: obj({ itemId: S, packSize: N, preferred: B, prepared: B }, ['itemId', 'packSize']),
  MappingUpdate: obj({ itemId: S, packSize: N, preferred: B, prepared: B }),
  RecipeLine: recipeLine,
  Recipe: obj(Object.assign({ id: ro(S) }, recipeProps, {
    needsFridge: ro(d('derived: an ingredient is chilled or frozen', B)),
    conflicts: ro(d('only with ?crew=: allergen, diet and dislike conflicts for those crew members', arr(ref('RecipeConflict'))))
  })),
  RecipeConflict: Conflict,
  ImportResult: obj({ recipes: arr(ref('Recipe')) }),
  GalleyExport: obj({
    format: en(['signalk-galley']),
    version: I,
    ingredients: d('ingredients the recipes use', arr(ref('Ingredient'))),
    recipes: arr(ref('Recipe'))
  }),
  CrewMember: obj(Object.assign({ id: ro(S) }, crewProps)),

  Meal: obj({ id: S, name: S, time: nul(S) }),
  Plan: obj(Object.assign({ id: ro(S) }, planProps, {
    meals: arr(ref('Meal')),
    dayInfo
  })),
  PlanCreate: obj(Object.assign({}, planProps, {
    crew: d('crew on board every day; default: all crew members', SA)
  }), ['name', 'startDate', 'days']),
  PlanUpdate: Object.assign(obj(Object.assign({}, planProps, {
    crew: d('crew on board every day', SA),
    dayInfo: Object.assign({}, dayInfo, { description: 'per-day crew and passage flag, keyed by 0-based day; days left out keep their values' })
  })), { description: 'Fields left out keep their value. Shortening the plan or removing a meal deletes its slots, cooked ones included.' }),
  PlanRepeat: obj({
    name: S,
    startDate: date('start date of the new plan'),
    include: d('parts to copy; default all three', arr(en(['meals', 'prep', 'crew']))),
    crew: d('crew on board every day when include leaves out crew; default: all crew members', SA)
  }, ['name', 'startDate']),
  PortionSource: obj({ itemId: nul(S), prepId: nul(S), slotId: nul(S) }),
  SlotItem: slotItem,
  SlotInput: slotInput,
  SlotBatch: obj({
    slots: d('1 to 1000 entries, at most one per day and meal', arr(Object.assign({}, slotInput, {
      properties: Object.assign({ day: d('0-based plan day', I), meal: d('meal id', S) }, slotInput.properties),
      required: ['day', 'meal']
    })))
  }, ['slots']),
  SlotPosition: obj({ day: d('0-based plan day', I), meal: d('meal id', S) }, ['day', 'meal']),
  Slot: obj({
    id: S,
    planId: S,
    day: I,
    mealId: S,
    state: en(['empty', 'planned', 'cooking', 'cooked', 'skipped'], 'cooking: a cook failed part-way; POST .../cook again to finish it'),
    recipeId: nul(S),
    cookedServings: d('null: defaults apply (see SlotInput)', nul(N)),
    eatenServings: nul(N),
    leftoverStorage: nul(S),
    portionSource: nul(ref('PortionSource')),
    items: d('item slots only; empty otherwise', arr(ref('SlotItem'))),
    cookedAt: nul(S)
  }),
  PrepSession: obj({
    id: ro(S),
    planId: ro(S),
    day: d('0-based plan day; negative for prep before departure', I),
    recipeId: S,
    servings: N,
    storage: en(PORTION_STORAGE),
    state: ro(en(['planned', 'cooking', 'cooked', 'skipped'])),
    cookedAt: ro(nul(S))
  }),
  PrepSessionCreate: obj({ day: I, recipeId: S, servings: N, storage: en(PORTION_STORAGE) }, ['day', 'recipeId', 'servings', 'storage']),
  PrepSessionUpdate: obj({ day: I, recipeId: S, servings: N, storage: en(PORTION_STORAGE) }),
  BasePrepSession: obj(Object.assign({ id: ro(S), planId: ro(S) }, { day: d('0-based plan day; negative before departure', I), ingredientId: d('a tracked ingredient with base prep steps', S), amount: d('raw base-unit amount to prepare; 0 when stock covers everything', N), stockAmount: d('raw base-unit amount taken from prepared items in stock', N), storage: en(PORTION_STORAGE), slotIds: d('planned recipe slots of this plan the session serves', SA) }, { state: ro(en(['planned', 'cooking', 'cooked', 'skipped'])), cookedAt: ro(nul(S)) })),
  BasePrepSessionCreate: obj({ day: d('0-based plan day; negative before departure', I), ingredientId: d('a tracked ingredient with base prep steps', S), amount: d('raw base-unit amount to prepare; 0 when stock covers everything', N), stockAmount: d('raw base-unit amount taken from prepared items in stock', N), storage: en(PORTION_STORAGE), slotIds: d('planned recipe slots of this plan the session serves', SA) }, ['day', 'ingredientId', 'amount', 'storage']),
  BasePrepSessionUpdate: obj({ day: d('0-based plan day; negative before departure', I), ingredientId: d('a tracked ingredient with base prep steps', S), amount: d('raw base-unit amount to prepare; 0 when stock covers everything', N), stockAmount: d('raw base-unit amount taken from prepared items in stock', N), storage: en(PORTION_STORAGE), slotIds: d('planned recipe slots of this plan the session serves', SA) }),
  BasePrepOffer: obj({
    stockKnown: B,
    groups: arr(obj({
      id: S, ingredientId: S, label: S,
      prepDay: I, storage: en(PORTION_STORAGE), shelfLife: I,
      needed: d('raw amount the group\'s slots need', N),
      stockAmount: d('covered by prepared items in stock', N),
      amount: d('to prepare', N),
      skipPrep: d('stock covers the whole group', B),
      minutes: d('galley minutes for the batch', N),
      minutesSeparate: d('galley minutes preparing it for each slot separately', N),
      uses: arr(obj({ slotId: S, day: I, mealId: S, amount: N, minutes: N }))
    }))
  }),
  PlanWarning,
  PlanView: obj({
    plan: ref('Plan'),
    slots: d('slots that were ever set; a day and meal without a slot is empty', arr(ref('Slot'))),
    prep: arr(ref('PrepSession')),
    basePrep: arr(ref('BasePrepSession')),
    conflicts: arr(ref('PlanWarning')),
    stockKnown: d('false when stowage-mgmt is not available; portion stock warnings are then left out', B)
  }),
  CookNow: obj({
    servings: d('servings made, above 0', N),
    eaten: d('servings eaten now, 0 to servings', N),
    leftoverStorage: en(PORTION_STORAGE, 'storage for the servings not eaten; default chilled')
  }, ['servings', 'eaten']),
  CookNowResult: obj({
    state: en(['cooked']),
    warnings: d('e.g. ingredients not in stock; the cook still completes', SA),
    journalId: S,
    resumed: B,
    stored: d('servings stowed as a portion item (servings minus eaten, rounded)', I)
  }),
  PendingCookNow: obj({ id: d('journal id for POST /api/cook-now/{journalId}/resume', S), recipeId: S, cookDate: date('ship date of the cook') }),
  CookResult: obj({
    state: en(['cooked']),
    warnings: d('e.g. ingredients or portions not in stock; the cook still completes', SA),
    journalId: S,
    resumed: d('true when this call finished an earlier failed cook', B),
    slot: d('slot cooks only', ref('Slot')),
    prep: d('prep cooks only', ref('PrepSession')),
    basePrep: d('base prep cooks only', ref('BasePrepSession'))
  }),

  UsedBy: obj({ kind: en(['slot', 'prep']), id: S, day: I, mealId: nul(S) }),
  Requirements: obj({
    stockKnown: B,
    ingredients: arr(obj({
      ingredientId: S,
      name: S,
      category: S,
      unit: en(BASE_UNITS),
      untracked: B,
      mapped: d('has a stowage-mgmt mapping', B),
      inStock: d('untracked only: a mapped item has stock; null when stock is unknown', nul(B)),
      required: d('base-unit amount the planned slots and prep sessions need; null when untracked', nul(N)),
      onHand: d('base-unit amount at the plan\'s site; null when stock is unknown or untracked', nul(N)),
      covered: d('part of required the stock covers, by date and expiry; null when stock is unknown', nul(N)),
      shortfall: d('required - covered; the full required amount when stock is unknown', nul(N)),
      usedBy: arr(ref('UsedBy'))
    })),
    unresolved: arr(obj({ recipeId: S, recipeName: S, lines: SA, usedBy: arr(ref('UsedBy')) })),
    items: d('items planned in item slots, in stowage units', arr(obj({
      itemId: S, name: S, category: S,
      required: d('units', N), onHand: nul(N), covered: nul(N), shortfall: nul(N), usedBy: arr(ref('UsedBy'))
    }))),
    portions: d('planned slots eating existing portion items', arr(obj({
      slotId: S, day: I, mealId: S, recipeId: nul(S), eaten: N, covered: nul(N), shortfall: nul(N), itemIds: SA
    })))
  }),
  ShoppingList: obj({
    stockKnown: d('false: full required amounts are listed', B),
    lines: arr(obj({
      ingredientId: d('ingredient lines only', S),
      name: S,
      category: S,
      item: d('true for a stowage item from an item slot', B),
      units: d('item lines: stowage units to buy', N),
      unit: d('tracked only', en(BASE_UNITS)),
      untracked: B,
      amount: d('tracked only: base-unit shortfall', N),
      notMapped: d('no stowage-mgmt mapping, so no pack size', B),
      itemId: d('mapped only: item used for pack rounding', S),
      itemName: nul(S),
      packSize: N,
      packs: d('packs to buy; for an item counted in g, kg, ml or l, item units to buy', I),
      itemUnit: d('set when packSize comes from the item unit (SPEC 2.21)', S)
    })),
    unresolved: arr(obj({ recipeId: S, recipeName: S, lines: SA, usedBy: arr(ref('UsedBy')) }))
  }),
  ChecklistDocument: obj({
    name: S,
    items: arr(obj({ type: en(['section', 'item']), label: S, checked: d('items only; always false', B) }, ['type', 'label']))
  }),
  PortionSuggestion: obj({
    id: d('pass to POST .../portion-suggestions/apply; stable while the plan is unchanged', S),
    sourceKind: en(['prep', 'slot']),
    sourceId: S,
    recipeId: S,
    day: I,
    mealId: S,
    eaten: N,
    partial: d('feeds only part of the crew on board', B)
  }),
  PrepOffer: obj({
    runs: arr(obj({
      start: d('first passage day of the run', I),
      end: I,
      prepDay: d('day before the run; -1 is before departure', I),
      proposals: arr(obj({
        slotId: S, day: I, mealId: S, recipeId: S, storage: en(PORTION_STORAGE), servings: N, eaten: N,
        minutesBefore: d('prep + cook minutes now', N),
        minutesAfter: d('reheat minutes when prepped', N)
      })),
      prepSessions: arr(obj({ key: S, day: I, recipeId: S, storage: en(PORTION_STORAGE), servings: N, slots: arr(obj({ day: I, mealId: S })) })),
      minutesBefore: d('galley minutes on the run\'s days now', N),
      minutesAfter: d('galley minutes with every proposal accepted', N)
    }))
  }),
  Portions: obj({
    stockKnown: B,
    portions: arr(obj({
      itemId: S,
      recipeId: S,
      recipeName: S,
      name: d('stowage-mgmt item name; stock known only', S),
      createdByPrepId: nul(S),
      createdBySlotId: nul(S),
      storage: en(PORTION_STORAGE),
      cookDate: S,
      servingsLeft: d('null when stock is unknown', nul(N)),
      expiresAt: nul(S),
      expired: B
    }))
  }),
  Stock: obj({
    stockKnown: d('false when stowage-mgmt is not available; ingredients is then empty', B),
    siteId: nul(S),
    ingredients: d('every ingredient with at least one mapping', arr(obj({
      ingredientId: S,
      name: S,
      category: S,
      unit: en(BASE_UNITS),
      untracked: B,
      onHand: d('base-unit amount at the site', N),
      earliestExpiry: date('earliest expiry of the items in stock, or null'),
      items: d('mapped items with stock at the site', arr(stockItem))
    })))
  }),
  ExpiringSuggestions: obj({
    stockKnown: B,
    recipes: arr(obj({
      recipeId: S,
      name: S,
      score: d('sum over expiring ingredients of the share of their expiring stock the recipe uses', N),
      earliestExpiry: S,
      ingredients: arr(obj({ ingredientId: S, name: S, expiringAmount: N, usedAmount: N, earliestExpiry: S, daysLeft: I }))
    }))
  })
},
bodies('Ingredient', ingredientProps, ['name', 'baseUnit']),
bodies('Recipe', recipeProps, ['name', 'yield']),
bodies('CrewMember', crewProps, ['name'])
)

// ---------------------------------------------------------------- routes

// [method, path, tag, operationId, summary, description, { params, body, response, status, rawBody, text }]
const ROUTES = [
  ['get', '/api/webapp-config', 'Config', 'getWebappConfig', 'Configured lists and stowage-mgmt state',
    'Diet tags with the food classes they exclude, allergens, categories, default meals, shelf-life defaults, today\'s ship date and whether stowage-mgmt is available. Read this first: crew diet tags and allergens and ingredient categories must come from these lists.',
    { response: ref('WebappConfig') }],

  ['get', '/api/ingredients', 'Ingredients', 'listIngredients', 'List ingredients',
    'The whole ingredient catalog with base unit, storage class, allergens and food classes.',
    { response: arr(ref('Ingredient')) }],
  ['post', '/api/ingredients', 'Ingredients', 'createIngredient', 'Create an ingredient', 'Returns the ingredient with its id.',
    { body: ref('IngredientCreate'), response: ref('Ingredient'), status: 201 }],
  ['get', '/api/ingredients/{id}', 'Ingredients', 'getIngredient', 'Get an ingredient', 'One ingredient by id.',
    { params: [p('id', 'ingredient id')], response: ref('Ingredient') }],
  ['put', '/api/ingredients/{id}', 'Ingredients', 'updateIngredient', 'Update an ingredient', 'Fields left out keep their value.',
    { params: [p('id', 'ingredient id')], body: ref('IngredientUpdate'), response: ref('Ingredient') }],
  ['delete', '/api/ingredients/{id}', 'Ingredients', 'deleteIngredient', 'Delete an ingredient',
    '409 while a recipe uses it or it has mappings. Removes it from crew dislikes.',
    { params: [p('id', 'ingredient id')], status: 204 }],
  ['get', '/api/ingredients/{id}/mappings', 'Ingredients', 'listMappings', 'List an ingredient\'s stowage-mgmt items',
    'Mappings link an ingredient to stowage-mgmt items with the base-unit amount one item holds.',
    { params: [p('id', 'ingredient id')], response: arr(ref('Mapping')) }],
  ['post', '/api/ingredients/{id}/mappings', 'Ingredients', 'createMapping', 'Map a stowage-mgmt item',
    'Item ids come from stowage-mgmt\'s own API (GET /plugins/signalk-stowage-mgmt/items?q=). 409 when the item is already mapped to this ingredient; 400 when stowage-mgmt does not know the item.',
    { params: [p('id', 'ingredient id')], body: ref('MappingCreate'), response: ref('Mapping'), status: 201 }],
  ['put', '/api/mappings/{id}', 'Ingredients', 'updateMapping', 'Update a mapping', '409 for item or pack size changes on an opened-pack mapping.',
    { params: [p('id', 'mapping id')], body: ref('MappingUpdate'), response: ref('Mapping') }],
  ['delete', '/api/mappings/{id}', 'Ingredients', 'deleteMapping', 'Delete a mapping', 'Leaves the stowage-mgmt item alone.',
    { params: [p('id', 'mapping id')], status: 204 }],

  ['get', '/api/recipes', 'Recipes', 'listRecipes', 'List recipes',
    'Every recipe with its ingredient lines. With crew, each recipe gets the allergen, diet and dislike conflicts for those crew members; add excludeConflicts=true to leave out recipes with an allergen or diet conflict.',
    {
      params: [
        q('q', 'recipe name, or an ingredient name or alias, contains'),
        q('tag', 'has this tag'),
        q('heavyWeather', 'true: heavy-weather recipes only', en(['true', 'false'])),
        q('noFridge', 'true: recipes without chilled or frozen ingredients', en(['true', 'false'])),
        q('makeable', 'true: only recipes current stock covers at their yield (needs stowage-mgmt)', en(['true', 'false'])),
        q('crew', 'comma-separated crew member ids; adds conflicts to each recipe'),
        q('excludeConflicts', 'true: drop recipes with an allergen or diet conflict for crew (needs crew)', en(['true', 'false']))
      ],
      response: arr(ref('Recipe'))
    }],
  ['post', '/api/recipes', 'Recipes', 'createRecipe', 'Create a recipe',
    'Line amounts are in each ingredient\'s base unit for the recipe\'s yield. Set provenance.aiGenerated on recipes an AI wrote.',
    { body: ref('RecipeCreate'), response: ref('Recipe'), status: 201 }],
  ['post', '/api/recipes/{id}/cook', 'Cooking', 'cookRecipeNow', 'Cook a recipe now',
    'Cooks a recipe outside any plan. Deducts the ingredients at the vessel site as a slot cook does, and stows servings minus eaten as one portion item. Changes stock. 503 without stowage-mgmt; a 502 leaves an unfinished cook (GET /api/cook-now/pending) to resume.',
    { params: [p('id', 'recipe id')], body: ref('CookNow'), response: ref('CookNowResult') }],
  ['get', '/api/cook-now/pending', 'Cooking', 'listPendingCookNow', 'List unfinished cook-now cooks', 'Cooks of recipes outside a plan that stopped part-way because stowage-mgmt failed.',
    { response: arr(ref('PendingCookNow')) }],
  ['post', '/api/cook-now/{journalId}/resume', 'Cooking', 'resumeCookNow', 'Finish an unfinished cook-now cook', 'Runs the stowage writes not yet done. 404 when there is none with this id.',
    { params: [p('journalId', 'journal id from GET /api/cook-now/pending')], response: ref('CookNowResult') }],
  ['get', '/api/recipes/{id}', 'Recipes', 'getRecipe', 'Get a recipe', 'One recipe by id.',
    { params: [p('id', 'recipe id')], response: ref('Recipe') }],
  ['put', '/api/recipes/{id}', 'Recipes', 'updateRecipe', 'Update a recipe', 'Fields left out keep their value; lines replaces all lines.',
    { params: [p('id', 'recipe id')], body: ref('RecipeUpdate'), response: ref('Recipe') }],
  ['delete', '/api/recipes/{id}', 'Recipes', 'deleteRecipe', 'Delete a recipe', '409 while a plan uses it.',
    { params: [p('id', 'recipe id')], status: 204 }],
  ['post', '/api/import/url', 'Import', 'importRecipeUrl', 'Import a recipe from a web page',
    'The server fetches the page (10 s, 2 MB, 3 redirects) and reads its schema.org Recipe JSON-LD. Lines that match no catalog ingredient are kept in unresolvedLines. 422 when the page has no recipe.',
    { body: obj({ url: S }, ['url']), response: ref('ImportResult'), status: 201 }],
  ['post', '/api/import/file', 'Import', 'importRecipeFile', 'Import a recipe file',
    'Mealie or Tandoor export (zip or JSON), schema.org JSON or HTML, or a galley export. Raw body up to 5 MB; the format is detected.',
    { rawBody: true, response: ref('ImportResult'), status: 201 }],
  ['get', '/api/export', 'Import', 'exportRecipes', 'Export recipes as galley JSON',
    'All recipes and the ingredients they use, in the format POST /api/import/file reads.',
    { response: ref('GalleyExport') }],

  ['get', '/api/crew', 'Crew', 'listCrew', 'List crew', 'Crew members with diet tags, allergens and disliked ingredient ids.',
    { response: arr(ref('CrewMember')) }],
  ['post', '/api/crew', 'Crew', 'createCrewMember', 'Add a crew member', 'Diet tags and allergens must be in GET /api/webapp-config.',
    { body: ref('CrewMemberCreate'), response: ref('CrewMember'), status: 201 }],
  ['put', '/api/crew/{id}', 'Crew', 'updateCrewMember', 'Update a crew member', 'Fields left out keep their value.',
    { params: [p('id', 'crew member id')], body: ref('CrewMemberUpdate'), response: ref('CrewMember') }],
  ['delete', '/api/crew/{id}', 'Crew', 'deleteCrewMember', 'Remove a crew member', '409 while a plan has them on board.',
    { params: [p('id', 'crew member id')], status: 204 }],

  ['get', '/api/plans', 'Plans', 'listPlans', 'List plans', 'Plans without slots; GET /api/plans/{id} has those.',
    { response: arr(ref('Plan')) }],
  ['post', '/api/plans', 'Plans', 'createPlan', 'Create a plan',
    'Meals default to the configured meals and crew to every crew member, on board every day. A plan starts as draft unless state is active.',
    { body: ref('PlanCreate'), response: ref('Plan'), status: 201 }],
  ['get', '/api/plans/{id}', 'Plans', 'getPlan', 'Get a plan with slots, prep sessions and warnings',
    'Warnings are not errors: planning is never refused for a conflict. Check conflicts after planning and replace slots with allergen or diet conflicts.',
    { params: [PLAN], response: ref('PlanView') }],
  ['put', '/api/plans/{id}', 'Plans', 'updatePlan', 'Update a plan',
    'Name, dates, meals, state, crew on board per day (dayInfo) and passage days. Shortening the plan or removing a meal deletes its slots. 409 for a second active plan or a backwards state change.',
    { params: [PLAN], body: ref('PlanUpdate'), response: ref('Plan') }],
  ['delete', '/api/plans/{id}', 'Plans', 'deletePlan', 'Delete a plan', 'Deletes its slots and prep sessions; portion items already in stowage-mgmt stay.',
    { params: [PLAN], status: 204 }],
  ['post', '/api/plans/{id}/repeat', 'Plans', 'repeatPlan', 'Repeat a plan as a new draft',
    'Copies any plan, archived ones included, into a new draft with the same days, meals, site and passage days. meals copies planned slots; a slot eating from a prep session that is not copied gets the session\'s recipe, and a slot eating a stock portion gets the portion\'s recipe. prep copies prep and base prep sessions. crew copies crew on board per day; without it every day gets crew. Nothing is copied as cooked or skipped.',
    { params: [PLAN], body: ref('PlanRepeat'), response: ref('Plan'), status: 201 }],
  ['put', '/api/plans/{id}/slots', 'Plans', 'setSlots', 'Plan several slots at once',
    'Each entry is a SlotInput with day and meal. All entries are applied in one transaction, in list order, or none is: an error names the failing entry as slots[i]. Answers with the plan view including its warnings. 409 for a cooked slot or a slot with a cook in progress.',
    { params: [PLAN], body: ref('SlotBatch'), response: ref('PlanView') }],
  ['post', '/api/plans/{id}/slots/move', 'Plans', 'moveSlot', 'Move or swap planned slots',
    'Moves the slot at from to the day and meal of to. When to holds a planned or skipped slot, the two swap places. Leftover sources and base prep sessions follow the food. 404 when from is empty, 409 when either slot is cooked or has a cook in progress. Answers with the plan view including its warnings.',
    { params: [PLAN], body: { type: 'object', required: ['from', 'to'], properties: { from: ref('SlotPosition'), to: ref('SlotPosition') } }, response: ref('PlanView') }],
  ['put', '/api/plans/{id}/slots/{day}/{meal}', 'Plans', 'setSlot', 'Plan one slot',
    'A recipe, a portion source, stowage items, or {} to empty the slot. Re-planning a skipped slot is allowed; a cooked slot gives 409.',
    { params: [PLAN, DAY, MEAL], body: ref('SlotInput'), response: ref('Slot') }],
  ['post', '/api/plans/{id}/slots/{day}/{meal}/skip', 'Plans', 'skipSlot', 'Skip a slot', 'Only a planned slot. A skipped slot needs no ingredients.',
    { params: [PLAN, DAY, MEAL], response: ref('Slot') }],
  ['post', '/api/plans/{id}/slots/{day}/{meal}/cook', 'Cooking', 'cookSlot', 'Cook a slot',
    'Deducts the ingredients (or an item slot\'s items) in stowage-mgmt, earliest expiry first, and stows leftover servings as a portion item. Changes stock; do not call while only planning. 503 without stowage-mgmt.',
    { params: [PLAN, DAY, MEAL], response: ref('CookResult') }],
  ['get', '/api/plans/{id}/prep', 'Plans', 'listPrepSessions', 'List prep sessions', 'Batch cooking sessions of the plan.',
    { params: [PLAN], response: arr(ref('PrepSession')) }],
  ['post', '/api/plans/{id}/prep', 'Plans', 'createPrepSession', 'Add a prep session',
    'Cooks servings of a recipe on a day for later meals; slots eat from it with portionSource.prepId. day may be negative (before departure).',
    { params: [PLAN], body: ref('PrepSessionCreate'), response: ref('PrepSession'), status: 201 }],
  ['put', '/api/plans/{id}/prep/{prepId}', 'Plans', 'updatePrepSession', 'Update a prep session', 'Editing a skipped session plans it again. 409 once cooked.',
    { params: [PLAN, PREP], body: ref('PrepSessionUpdate'), response: ref('PrepSession') }],
  ['delete', '/api/plans/{id}/prep/{prepId}', 'Plans', 'deletePrepSession', 'Delete a prep session', 'Slots that ate from it become empty. 409 once cooked.',
    { params: [PLAN, PREP], status: 204 }],
  ['post', '/api/plans/{id}/prep/{prepId}/skip', 'Plans', 'skipPrepSession', 'Skip a prep session', 'Only a planned session.',
    { params: [PLAN, PREP], response: ref('PrepSession') }],
  ['post', '/api/plans/{id}/prep/{prepId}/cook', 'Cooking', 'cookPrepSession', 'Cook a prep session',
    'Deducts the ingredients and stows the servings as a portion item. Changes stock. 503 without stowage-mgmt.',
    { params: [PLAN, PREP], response: ref('CookResult') }],

  ['get', '/api/plans/{id}/base-prep', 'Plans', 'listBasePrepSessions', 'List base prep sessions',
    'Single ingredients prepared ahead in bulk (SPEC 2.19), e.g. potatoes boiled for three meals.',
    { params: [PLAN], response: arr(ref('BasePrepSession')) }],
  ['post', '/api/plans/{id}/base-prep', 'Plans', 'createBasePrepSession', 'Add a base prep session',
    'Prepares an amount of one ingredient on a day for the listed recipe slots, whose lines of that ingredient then add nothing to requirements. amount or stockAmount must be above 0. 409 when a slot is already served for that ingredient.',
    { params: [PLAN], body: ref('BasePrepSessionCreate'), response: ref('BasePrepSession'), status: 201 }],
  ['put', '/api/plans/{id}/base-prep/{basePrepId}', 'Plans', 'updateBasePrepSession', 'Update a base prep session', 'Fields left out keep their value. 409 once cooked.',
    { params: [PLAN, p('basePrepId', 'base prep session id')], body: ref('BasePrepSessionUpdate'), response: ref('BasePrepSession') }],
  ['delete', '/api/plans/{id}/base-prep/{basePrepId}', 'Plans', 'deleteBasePrepSession', 'Delete a base prep session', 'The served slots count their lines again. 409 once cooked.',
    { params: [PLAN, p('basePrepId', 'base prep session id')], status: 204 }],
  ['post', '/api/plans/{id}/base-prep/{basePrepId}/skip', 'Plans', 'skipBasePrepSession', 'Skip a base prep session', 'Only a planned session; the served slots count their lines again.',
    { params: [PLAN, p('basePrepId', 'base prep session id')], response: ref('BasePrepSession') }],
  ['post', '/api/plans/{id}/base-prep/{basePrepId}/cook', 'Cooking', 'cookBasePrepSession', 'Cook a base prep session',
    'Deducts the raw ingredient and stows the prepared amount as an item only the served slots use. Changes stock. 409 for a stock-only session (amount 0); 503 without stowage-mgmt.',
    { params: [PLAN, p('basePrepId', 'base prep session id')], response: ref('CookResult') }],

  ['get', '/api/plans/{id}/requirements', 'Planner', 'getRequirements', 'Ingredient requirements of a plan',
    'Per ingredient: required, on hand at the plan\'s site, covered by stock in date and expiry order, and shortfall.',
    { params: [PLAN], response: ref('Requirements') }],
  ['get', '/api/plans/{id}/shopping-list', 'Planner', 'getShoppingList', 'Shopping list of a plan',
    'Shortfalls rounded up to whole packs of the preferred (else largest) mapped item. Never changes stowage-mgmt.',
    { params: [PLAN], response: ref('ShoppingList') }],
  ['get', '/api/plans/{id}/shopping-list.txt', 'Planner', 'getShoppingListText', 'Shopping list as plain text', 'Grouped by category, for printing or sharing.',
    { params: [PLAN], text: true }],
  ['get', '/api/plans/{id}/shopping-list.checklist.json', 'Planner', 'getShoppingListChecklist', 'Shopping list as a signalk-checklist document',
    'The shopping list in the format signalk-checklist\'s POST /plugins/signalk-checklist/lists/import reads: one section per category, one unchecked item per line.',
    { params: [PLAN], response: ref('ChecklistDocument') }],
  ['get', '/api/plans/{id}/portion-suggestions', 'Planner', 'listPortionSuggestions', 'Empty slots that planned extra servings could fill',
    'For prep sessions and recipe slots with servings above eaten: empty slots within the shelf life, earliest first.',
    { params: [PLAN], response: arr(ref('PortionSuggestion')) }],
  ['post', '/api/plans/{id}/portion-suggestions/apply', 'Planner', 'applyPortionSuggestions', 'Plan chosen portion suggestions',
    'Ids not in the current suggestions come back in unknownIds.',
    { params: [PLAN], body: obj({ suggestionIds: SA }, ['suggestionIds']), response: obj({ applied: I, unknownIds: SA }) }],
  ['get', '/api/plans/{id}/prep-offer', 'Planner', 'getPrepOffer', 'Passage meals that could be cooked beforehand',
    'For each run of passage days: recipe slots whose recipe keeps from the day before the run, and the galley minutes saved.',
    { params: [PLAN], response: ref('PrepOffer') }],
  ['post', '/api/plans/{id}/prep-offer/apply', 'Planner', 'applyPrepOffer', 'Turn chosen passage meals into prep sessions',
    'Creates prep sessions and points the chosen slots at them.',
    {
      params: [PLAN],
      body: obj({ slots: arr(obj({ day: I, meal: d('meal id', S) }, ['day', 'meal'])) }, ['slots']),
      response: obj({ prepSessions: arr(ref('PrepSession')), slotsChanged: I, unknown: arr(obj({ day: I, meal: S })) })
    }],
  ['get', '/api/plans/{id}/base-prep-offer', 'Planner', 'getBasePrepOffer', 'Ingredients worth preparing in bulk',
    'For ingredients with base prep steps: planned slots that use them, grouped by shelf life into batches (SPEC 2.20), with amount, stock amount and minutes saved.',
    { params: [PLAN], response: ref('BasePrepOffer') }],
  ['post', '/api/plans/{id}/base-prep-offer/apply', 'Planner', 'applyBasePrepOffer', 'Turn chosen uses into base prep sessions',
    'Creates base prep sessions for the chosen slot and ingredient pairs; pairs not in the current offer come back in unknown.',
    {
      params: [PLAN],
      body: obj({ uses: arr(obj({ day: I, meal: d('meal id', S), ingredientId: S }, ['day', 'meal', 'ingredientId'])) }, ['uses']),
      response: obj({ basePrep: arr(ref('BasePrepSession')), unknown: arr(obj({ day: I, meal: S, ingredientId: S })) })
    }],
  ['get', '/api/portions', 'Cooking', 'listPortions', 'Cooked portions in stock',
    'Leftovers and prepped food galley stowed, with servings left and expiry. Plan them with portionSource.itemId.',
    { response: ref('Portions') }],
  ['get', '/api/stock', 'Planner', 'getStock', 'Stock per ingredient',
    'On hand per mapped ingredient in its base unit, with the stowage-mgmt items and expiry dates. Site: siteId, else the active plan\'s site, else the vessel site.',
    { params: [q('siteId', 'stowage-mgmt site id')], response: ref('Stock') }],
  ['get', '/api/suggestions/expiring', 'Planner', 'listExpiringSuggestions', 'Recipes that use soon-expiring stock',
    'Ranked by how much of the expiring stock they use; each ingredient is judged by its category\'s expiry window.',
    { response: ref('ExpiringSuggestions') }]
]

const DESCRIPTION = `${pkg.description}

All amounts are in the ingredient's base unit (g, ml or pc). Days are 0-based plan days; day 0 is the plan's start date, negative days are before departure. Errors are \`{ "error": "..." }\`. GET routes need Signal K read access, all others read/write access.

Building a meal plan (for example with an LLM):

1. \`GET /api/webapp-config\`: diet tags, allergens, meals, ship date, whether stowage-mgmt is available.
2. \`GET /api/crew\`, then \`GET /api/recipes?crew=<ids>&excludeConflicts=true\` for recipes every crew member can eat. \`GET /api/ingredients\` names the ingredient ids in recipe lines and dislikes.
3. \`GET /api/stock\`, \`GET /api/suggestions/expiring\` and \`GET /api/portions\`: what is on board, what should be eaten first, and cooked portions to use up.
4. \`POST /api/plans\` (draft), then \`PUT /api/plans/{id}\` with \`dayInfo\` for crew changes and passage days.
5. \`PUT /api/plans/{id}/slots\` with every slot in one call. A recipe slot with servings above eaten makes leftovers; \`GET\` and \`POST .../portion-suggestions/apply\` plan them into later empty slots. \`GET\` and \`POST .../prep-offer/apply\` move passage meals into prep sessions; \`GET\` and \`POST .../base-prep-offer/apply\` batch single ingredients such as boiled potatoes.
6. \`GET /api/plans/{id}\`: replace slots with allergen or diet warnings. \`GET .../requirements\` and \`GET .../shopping-list\` show what has to be bought.

Planning never changes stowage-mgmt stock; only the cook routes do.`

const paths = {}
for (const [method, route, tag, operationId, summary, description, o] of ROUTES) {
  const op = { tags: [tag], operationId, summary, description, responses: {} }
  if (o.params) op.parameters = o.params
  if (o.body) op.requestBody = { required: true, ...json(o.body) }
  if (o.rawBody) op.requestBody = { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }
  const status = String(o.status || 200)
  op.responses[status] = o.text
    ? { description: 'OK', content: { 'text/plain': { schema: S } } }
    : status === '204' ? { description: 'Deleted' } : { description: 'OK', ...(o.response ? json(o.response) : {}) }
  op.responses.default = { description: 'Error', ...json(ref('Error')) }
  op['x-signalk-access'] = method === 'get' ? 'readonly' : 'readwrite'
  paths[route] = paths[route] || {}
  paths[route][method] = op
}

const doc = {
  openapi: '3.0.3',
  info: { title: 'Galley', description: DESCRIPTION, version: pkg.version, license: { name: 'EUPL-1.2', url: 'https://interoperable-europe.ec.europa.eu/collection/eupl/eupl-text-eupl-12' } },
  servers: [{ url: '/plugins/signalk-galley' }],
  security: [{ bearerAuth: [] }, { cookieAuth: [] }, {}],
  tags: [
    { name: 'Config', description: 'Configured lists' },
    { name: 'Ingredients', description: 'Ingredient catalog and stowage-mgmt mappings' },
    { name: 'Recipes', description: 'Recipes' },
    { name: 'Import', description: 'Recipe import and export' },
    { name: 'Crew', description: 'Crew members and their diets' },
    { name: 'Plans', description: 'Plans, slots and prep sessions' },
    { name: 'Planner', description: 'Read-only planner views and suggestions' },
    { name: 'Cooking', description: 'Cooking: changes stowage-mgmt stock' }
  ],
  paths,
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Signal K access token, when server security is on' },
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'JAUTHENTICATION', description: 'Signal K login cookie' }
    },
    schemas
  }
}
fs.writeFileSync(path.join(__dirname, '..', 'openApi.json'), JSON.stringify(doc, null, 2) + '\n')
console.log(Object.keys(paths).length + ' paths, ' + ROUTES.length + ' operations')
