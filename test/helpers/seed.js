// Small catalog for route tests.
const ingredients = [
  { id: 'ing:rice', name: 'rice', aliases: [], category: 'dry goods', untracked: false, baseUnit: 'g', storageClass: 'ambient', openedShelfLifeDays: null, openedStorageClass: null, allergens: [], foodClasses: [] },
  { id: 'ing:tomatoes', name: 'canned tomatoes', aliases: ['chopped tomatoes'], category: 'canned and jarred', untracked: false, baseUnit: 'g', storageClass: 'ambient', openedShelfLifeDays: 3, openedStorageClass: 'chilled', allergens: [], foodClasses: [] },
  { id: 'ing:beans', name: 'kidney beans', aliases: [], category: 'canned and jarred', untracked: false, baseUnit: 'g', storageClass: 'ambient', openedShelfLifeDays: null, openedStorageClass: null, allergens: [], foodClasses: [] },
  { id: 'ing:milk', name: 'milk', aliases: [], category: 'dairy', untracked: false, baseUnit: 'ml', storageClass: 'chilled', openedShelfLifeDays: 3, openedStorageClass: 'chilled', allergens: ['milk'], foodClasses: ['dairy'] },
  { id: 'ing:salt', name: 'salt', aliases: [], category: 'spices and condiments', untracked: true, baseUnit: 'g', storageClass: 'ambient', openedShelfLifeDays: null, openedStorageClass: null, allergens: [], foodClasses: [] },
  { id: 'ing:onion', name: 'onion', aliases: ['onions'], category: 'fresh produce', untracked: false, baseUnit: 'pc', storageClass: 'ambient', openedShelfLifeDays: null, openedStorageClass: null, allergens: [], foodClasses: [] }
]

const recipes = [
  {
    id: 'starter:chili',
    name: 'Chili',
    yield: 4,
    prepMinutes: 15,
    cookMinutes: 30,
    chilledShelfLifeDays: 3,
    frozenShelfLifeDays: 90,
    steps: 'Cook.',
    tags: ['one pot'],
    provenance: { aiGenerated: true },
    lines: [
      { ingredientId: 'ing:tomatoes', amount: 600 },
      { ingredientId: 'ing:beans', amount: 400 },
      { ingredientId: 'ing:onion', amount: 1 },
      { ingredientId: 'ing:salt', amount: null, note: 'to taste' }
    ]
  }
]

module.exports = { ingredients, recipes }
