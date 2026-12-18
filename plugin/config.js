// Plugin configuration (SPEC.md section 9): the JSON schema shown in the
// server's plugin config screen, and resolveConfig(), which merges saved
// options with the defaults. Diet tags and allergens are full lists in the
// options. A default the user removed while a crew member or ingredient still
// uses it is put back (SPEC 9: defaults in use can't be removed); the server
// saves plugin options itself, so the plugin can't refuse the save.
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
    dietTags: {
      type: 'array',
      title: 'Diet tags',
      description: 'Each tag excludes food classes. A default tag still used by a crew member is restored on start.',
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
      default: Object.keys(DEFAULT_DIET_TAGS).map(name => ({ name, excludedClasses: DEFAULT_DIET_TAGS[name] }))
    },
    allergens: {
      type: 'array',
      title: 'Allergens',
      description: 'Defaults: the 14 allergens of Regulation (EU) No 1169/2011 Annex II. A default still used by a crew member or ingredient is restored on start.',
      items: { type: 'string' },
      default: DEFAULT_ALLERGENS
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

// inUse: { dietTags: Set, allergens: Set } of values crew members and
// ingredients use. restored lists the defaults that were put back.
function resolveConfig (options, inUse) {
  const o = options || {}
  const used = inUse || { dietTags: new Set(), allergens: new Set() }
  const restored = { dietTags: [], allergens: [] }

  const categories = Array.isArray(o.categories) && o.categories.length
    ? o.categories.filter(c => c && typeof c.name === 'string' && c.name.trim())
    : DEFAULT_CATEGORIES.map(name => ({ name }))
  const categoryWindows = {}
  for (const c of categories) {
    categoryWindows[c.name] = isNonNegativeNumber(c.expiryWindowDays) ? c.expiryWindowDays : null
  }

  let dietTags = {}
  if (Array.isArray(o.dietTags)) {
    for (const t of o.dietTags) {
      if (!t || typeof t.name !== 'string' || !t.name.trim() || dietTags[t.name]) continue
      dietTags[t.name] = Array.isArray(t.excludedClasses) ? t.excludedClasses.filter(c => FOOD_CLASSES.includes(c)) : []
    }
  } else {
    dietTags = Object.assign({}, DEFAULT_DIET_TAGS)
  }
  for (const name of Object.keys(DEFAULT_DIET_TAGS)) {
    if (!dietTags[name] && used.dietTags.has(name)) {
      dietTags[name] = DEFAULT_DIET_TAGS[name]
      restored.dietTags.push(name)
    }
  }

  let allergens = []
  if (Array.isArray(o.allergens)) {
    for (const a of o.allergens) {
      if (typeof a === 'string' && a.trim() && !allergens.includes(a)) allergens.push(a)
    }
  } else {
    allergens = DEFAULT_ALLERGENS.slice()
  }
  for (const a of DEFAULT_ALLERGENS) {
    if (!allergens.includes(a) && used.allergens.has(a)) {
      allergens.push(a)
      restored.allergens.push(a)
    }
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
    defaultReheatMinutes: isNonNegativeNumber(o.defaultReheatMinutes) ? o.defaultReheatMinutes : DEFAULTS.defaultReheatMinutes,
    restored
  }
}

module.exports = { schema, resolveConfig, DEFAULTS }
