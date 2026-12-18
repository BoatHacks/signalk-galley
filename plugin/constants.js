// Fixed vocabularies from SPEC.md sections 2.1 and 9.

const FOOD_CLASSES = [
  'meat', 'poultry', 'pork', 'fish', 'shellfish',
  'dairy', 'egg', 'honey', 'alcohol', 'gelatin'
]

const VEGETARIAN = ['meat', 'poultry', 'pork', 'fish', 'shellfish', 'gelatin']

// Diet tag name -> excluded food classes (SPEC 2.1 table).
const DEFAULT_DIET_TAGS = {
  vegetarian: VEGETARIAN,
  vegan: VEGETARIAN.concat(['dairy', 'egg', 'honey']),
  pescatarian: ['meat', 'poultry', 'pork', 'gelatin']
}

// Regulation (EU) No 1169/2011 Annex II.
const DEFAULT_ALLERGENS = [
  'gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soybeans', 'milk',
  'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs'
]

const DEFAULT_CATEGORIES = [
  'dairy', 'meat and fish', 'fresh produce', 'bread and baked goods',
  'dry goods', 'canned and jarred', 'frozen', 'spices and condiments',
  'drinks', 'other'
]

const DEFAULT_MEALS = ['breakfast', 'lunch', 'snack', 'dinner', 'night snack']

const BASE_UNITS = ['g', 'ml', 'pc']
const STORAGE_CLASSES = ['ambient', 'chilled', 'frozen']
const PORTION_STORAGE = ['chilled', 'frozen']

module.exports = {
  FOOD_CLASSES,
  DEFAULT_DIET_TAGS,
  DEFAULT_ALLERGENS,
  DEFAULT_CATEGORIES,
  DEFAULT_MEALS,
  BASE_UNITS,
  STORAGE_CLASSES,
  PORTION_STORAGE
}
