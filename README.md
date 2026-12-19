# signalk-galley

Recipe database and provisioning planner for Signal K. Plan meals per day for
a trip, get a shopping list against what is already on board, and take the
ingredients out of stock when a meal is cooked. Stock lives in
[signalk-stowage-mgmt](https://github.com/BoatHacks/signalk-stowage-mgmt).

![Plan grid](docs/screenshots/plan.png)

## What it does

- Recipes: manual entry, import from a recipe web page (schema.org), Mealie or
  Tandoor exports, galley JSON. 20 starter recipes are included. Filters for
  heavy weather and for recipes that need no fridge.
- Recipe sets in `data/recipe-sets/`, imported with Recipes → Import file:
  `mediterranean-boat.json` has 60 Catalan, Provençal, Spanish and German
  dishes for a boat without an oven: hob, pan, charcoal grill (tag `grill`,
  each with a pan method) and a Cecotec Mambo cooking robot (tag `mambo`).
  Wheat products are spelt or rye.
- Ingredients: a catalog of 58 ingredients from Open Food Facts, each mapped to
  one or more stowage-mgmt items with a pack size (a 400 g can, a 1 l carton).
- Crew with diet tags (vegetarian, vegan, pescatarian) and the 14 EU
  allergens; the plan warns when a meal does not suit someone on board that day.
- Plans: a day x meal grid with per-plan meals, crew per day, passage days,
  prep sessions (also before departure), leftovers and prepped portions.
- Shopping list: what the plan needs minus what is on board, grouped by
  category, printable, copyable as text, and exportable as a new list to
  signalk-checklist. It never changes stowage-mgmt.
- Cooking a meal deducts the ingredients from stowage-mgmt (earliest expiry
  first), tracks opened packs, and stows leftovers and prepped portions as
  items with an expiry date.
- Suggestions: recipes that use stock that expires soon, empty slots that
  leftovers can fill, a prep offer for passage days, and a base prep offer for
  single ingredients that several meals use (boil 2 kg of potatoes once for
  three meals).

## Requirements

- Signal K server with Node.js 22.5 or later (`node:sqlite`).
- [signalk-stowage-mgmt](https://www.npmjs.com/package/signalk-stowage-mgmt)
  1.4.3 or later for stock, shopping against stock, cooking and portions.
  Without it, recipes, crew, plans and a full-amount shopping list still work.

## Install

Install "Galley" from the Signal K App Store, or `npm install signalk-galley`
in the server's directory, then enable it under Server, Plugin Config. The
webapp is at `/signalk-galley/` and in the server's Webapps list.

## Configuration

In the plugin configuration: ingredient categories with expiry suggestion
windows, default meals for new plans, diet tags and allergens, stowage-mgmt
locations for portions and opened packs per site and storage class, default
portion shelf life (3 days chilled, 90 frozen) and reheat time.

## Access

With Signal K security on, `GET` routes need Read Only access and every write
needs Read/Write. A Read/Write galley user changes stowage-mgmt stock when
cooking, through stowage-mgmt's in-process API.

## Browser support

The webapp runs on Chromium 69 (Navico and B&G displays) and current
browsers. It loads nothing from the internet; Preact, htm, signals and
Bootstrap Icons are vendored under `public/vendor/`. The display follows
`environment.mode` for day and night and uses ship time from
`environment.time.timezoneOffset` (UTC with a trailing Z without it).

## API

REST API under `/plugins/signalk-galley/api`, described in
[`openApi.json`](openApi.json) and shown in the server's OpenAPI viewer.
Errors are `{ "error": "..." }`.

The document is complete enough for an LLM to build a meal plan: give it
`openApi.json` and a Signal K access token with read/write access. Its
`info.description` lists the calls in order: crew and compatible recipes,
stock and expiring food, plan creation, all slots in one
`PUT /api/plans/{id}/slots`, then warnings and the shopping list. Planning
never changes stowage-mgmt stock; only the cook routes do.

## Development

```
npm ci
npm test
node scripts/dev-server.js --demo     # webapp with a fake stowage-mgmt at http://127.0.0.1:3123/signalk-galley/
node scripts/build-openapi.js         # after changing routes
```

## Licence

EUPL-1.2, except:

- `data/ingredients.odbl.json`: derived from the Open Food Facts ingredients
  taxonomy, Open Database License 1.0. Contains information from
  [Open Food Facts](https://world.openfoodfacts.org/), which is made available
  here under the ODbL. See [data/ATTRIBUTION.md](data/ATTRIBUTION.md).
- `public/vendor/`: Preact, @preact/signals and Bootstrap Icons (MIT), htm
  (Apache-2.0); licence files are next to each library, see
  [public/vendor/README.md](public/vendor/README.md).
