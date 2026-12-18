// Plugin configuration (SPEC.md section 9): the JSON schema shown in the
// server's plugin config screen, and resolveConfig(), which merges saved
// options with the defaults. Default diet tags and allergens are constants,
// and the options only hold additions, so a default can never be removed.
const {
  FOOD_CLASSES,
  DEFAULT_DIET_TAGS,
  DEFAULT_ALLERGENS,
  DEFAULT_CATEGORIES,
  DEFAULT_MEALS,
  STORAGE_CLASSES
} = require('./constants')

const DEFAULTS = {
  globalExpiryWindowDays: 14,
  portionShelfLife: { chilledDays: 3, frozenDays: 90 },
  defaultReheatMinutes: 10
}

const schema = {
  type: 'object',
  properties: {
    categories: {
      type: 'array',
      title: 'Ingredient categories',
      description: 'Each category can set how many days before expiry its ingredients are used for recipe suggestions. Categories without a window use the global window.',
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', title: 'Name' },
          expiryWindowDays: { type: 'number', title: 'Expiry suggestion window (days)' }
        }
      },
      default: DEFAULT_CATEGORIES.map(name => ({ name }))
    },
    globalExpiryWindowDays: {
      type: 'number',
      title: 'Global expiry suggestion window (days)',
      default: DEFAULTS.globalExpiryWindowDays
    },
    defaultMeals: {
      type: 'array',
      title: 'Default meals for new plans',
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', title: 'Name' },
          time: { type: 'string', title: 'Time of day (HH:MM, optional)' }
        }
      },
      default: DEFAULT_MEALS.map(name => ({ name }))
    },
    extraDietTags: {
      type: 'array',
      title: 'Additional diet tags',
      description: 'Added to vegetarian, vegan and pescatarian.',
      items: {
        type: 'object',
        required: ['name', 'excludedClasses'],
        properties: {
          name: { type: 'string', title: 'Name' },
          excludedClasses: {
            type: 'array',
            title: 'Excluded food classes',
            items: { type: 'string', enum: FOOD_CLASSES },
            uniqueItems: true
          }
        }
      },
      default: []
    },
    extraAllergens: {
      type: 'array',
      title: 'Additional allergens',
      description: 'Added to the 14 allergens of Regulation (EU) No 1169/2011 Annex II.',
      items: { type: 'string' },
      default: []
    },
    storageLocations: {
      type: 'array',
      title: 'Storage locations for opened packs and portions',
      items: {
        type: 'object',
        required: ['siteId', 'storageClass', 'locationId'],
        properties: {
          siteId: { type: 'string', title: 'stowage-mgmt site id' },
          storageClass: { type: 'string', title: 'Storage class', enum: STORAGE_CLASSES },
          locationId: { type: 'string', title: 'stowage-mgmt location id' }
        }
      },
      default: []
    },
    portionShelfLife: {
      type: 'object',
      title: 'Default portion shelf life',
      properties: {
        chilledDays: { type: 'number', title: 'Chilled (days)', default: DEFAULTS.portionShelfLife.chilledDays },
        frozenDays: { type: 'number', title: 'Frozen (days)', default: DEFAULTS.portionShelfLife.frozenDays }
      }
    },
    defaultReheatMinutes: {
      type: 'number',
      title: 'Default reheat minutes',
      default: DEFAULTS.defaultReheatMinutes
    }
  }
}

function isNonNegativeNumber (v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0
}

function resolveConfig (options) {
  const o = options || {}

  const categories = Array.isArray(o.categories) && o.categories.length
    ? o.categories.filter(c => c && typeof c.name === 'string' && c.name.trim())
    : DEFAULT_CATEGORIES.map(name => ({ name }))
  const categoryWindows = {}
  for (const c of categories) {
    categoryWindows[c.name] = isNonNegativeNumber(c.expiryWindowDays) ? c.expiryWindowDays : null
  }

  const dietTags = Object.assign({}, DEFAULT_DIET_TAGS)
  for (const t of Array.isArray(o.extraDietTags) ? o.extraDietTags : []) {
    if (!t || typeof t.name !== 'string' || !t.name.trim() || dietTags[t.name]) continue
    const excluded = Array.isArray(t.excludedClasses) ? t.excludedClasses.filter(c => FOOD_CLASSES.includes(c)) : []
    dietTags[t.name] = excluded
  }

  const allergens = DEFAULT_ALLERGENS.slice()
  for (const a of Array.isArray(o.extraAllergens) ? o.extraAllergens : []) {
    if (typeof a === 'string' && a.trim() && !allergens.includes(a)) allergens.push(a)
  }

  const defaultMeals = Array.isArray(o.defaultMeals) && o.defaultMeals.length
    ? o.defaultMeals
      .filter(m => m && typeof m.name === 'string' && m.name.trim())
      .map(m => ({ name: m.name, time: typeof m.time === 'string' && m.time ? m.time : null }))
    : DEFAULT_MEALS.map(name => ({ name, time: null }))

  const storageLocations = (Array.isArray(o.storageLocations) ? o.storageLocations : [])
    .filter(l => l && l.siteId && l.locationId && STORAGE_CLASSES.includes(l.storageClass))

  const psl = o.portionShelfLife || {}
  return {
    categories: categories.map(c => ({ name: c.name, expiryWindowDays: categoryWindows[c.name] })),
    categoryWindows,
    globalExpiryWindowDays: isNonNegativeNumber(o.globalExpiryWindowDays) ? o.globalExpiryWindowDays : DEFAULTS.globalExpiryWindowDays,
    defaultMeals,
    dietTags,
    allergens,
    storageLocations,
    portionShelfLife: {
      chilled: isNonNegativeNumber(psl.chilledDays) ? psl.chilledDays : DEFAULTS.portionShelfLife.chilledDays,
      frozen: isNonNegativeNumber(psl.frozenDays) ? psl.frozenDays : DEFAULTS.portionShelfLife.frozenDays
    },
    defaultReheatMinutes: isNonNegativeNumber(o.defaultReheatMinutes) ? o.defaultReheatMinutes : DEFAULTS.defaultReheatMinutes
  }
}

module.exports = { schema, resolveConfig, DEFAULTS }
