const { createIngredientsRepo } = require('./ingredients')
const { createMappingsRepo } = require('./mappings')
const { createRecipesRepo } = require('./recipes')
const { createCrewRepo } = require('./crew')
const { createPlansRepo } = require('./plans')
const { createSlotsRepo } = require('./slots')
const { createPrepRepo } = require('./prep')
const { createPortionsRepo } = require('./portions')
const { createBasePrepRepo } = require('./basePrep')

function createRepos (db) {
  return {
    ingredients: createIngredientsRepo(db),
    mappings: createMappingsRepo(db),
    recipes: createRecipesRepo(db),
    crew: createCrewRepo(db),
    plans: createPlansRepo(db),
    slots: createSlotsRepo(db),
    prep: createPrepRepo(db),
    portions: createPortionsRepo(db),
    basePrep: createBasePrepRepo(db)
  }
}

function byId (list) {
  const out = {}
  for (const x of list) out[x.id] = x
  return out
}

// Plan snapshot for the planner (ARCHITECTURE.md 2.4), or null.
function loadPlanSnapshot (repos, planId) {
  const plan = repos.plans.get(planId)
  if (!plan) return null
  return {
    plan,
    slots: repos.slots.listForPlan(planId),
    prep: repos.prep.listForPlan(planId),
    basePrep: repos.basePrep.listForPlan(planId),
    recipes: byId(repos.recipes.list()),
    ingredients: byId(repos.ingredients.list()),
    mappings: repos.mappings.list(),
    crew: byId(repos.crew.list()),
    portions: repos.portions.list()
  }
}

module.exports = { createRepos, loadPlanSnapshot }
