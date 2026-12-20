# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Touch drag in planning mode: a long press on a planned meal picks it up, dropping it on an empty slot moves it and on another meal swaps them.
- Step view keeps the screen awake (Wake Lock API, where the browser supports it).
- Tapping a time in a step ("10 Min.", "1,5 Std.", "30 Sek.") starts a countdown timer with a beep and vibration at zero; timers can be extended by a minute.
- Servings control in the step view; ingredient amounts scale and the count stays in the URL.
- Recipe favourite flag, 1 to 5 rating and last cooked date (migration 007; `favourite` and `rating` on `PUT /api/recipes/:id`, `lastCookedAt` set by cooking). The recipe list can show favourites only; the planner's recipe chips list favourites first and show the days since the last cook.
- Recipe set `data/recipe-sets/mediterranean-boat.json`: 60 Catalan, Provençal, Spanish and German recipes for a boat galley without an oven (hob, pan, charcoal grill, Cecotec Mambo), with 40 extra ingredients. Import it as a galley JSON file. A test checks that every recipe set imports without unresolved lines.
- Importing a recipe from a URL opens the imported recipe.
- HelloFresh URL import reads the amounts for 2, 3 and 4 servings from the page data and imports the recipe at the largest count with the median amount per serving, so it scales to any number of people. Steps use the amounts of that count.
- Piece weight on ingredients (SPEC 2.23): "2 Stück Karotte" and "2 carrots" convert to grams on import. Editable on the ingredient, bundled for carrot, celery, potato and tomato. Plain water lines are dropped on import.
- 26 more bundled ingredients (chicken breast, leek, cream, sour cream, salmon, zucchini, mushrooms, nuts and seeds and others) with German names.
- Recipe import understands German ingredient lines: German aliases on the bundled ingredients and German units. Steps from hellofresh.de lose the bracketed amounts for other serving counts and the `\*` marks.
- Day editor: apply the changed crew and passage flag to this day only, the next N days, or all following days. `PUT /api/plans/:id` accepts `through` in a `dayInfo` entry.

### Changed

- HelloFresh import: scaled amounts are rounded (13 g instead of 13.33 g, 1.5 Stück instead of 1.33), "nach Geschmack" lines carry no number and amountless lines lose a bare unit ("g Salz" is "Salz"). A "*" after a word is removed from the steps, not only "\\*".
- Import line parser: a spoon of an ingredient counted in g converts at 1 ml = 1 g ("2 EL Butter" is 30 g); "Dill/Petersilie" becomes two lines sharing the amount; a name is matched in full before the part in front of a comma, so "Weißer Reis, vorgekocht" no longer matches dry rice.
- Bundled ingredients: cooked rice (`off:en:cooked-rice`), and "Paprika multicolor", "Paprika rot/gelb/grün" and "Spitzpaprika" as aliases of bell pepper instead of matching the paprika spice.
- URL import keeps a recipe step with several paragraphs as one step; HelloFresh recipes came in with about 20 step fragments instead of 6.
- Recipe search matches ingredient names and aliases as well as the recipe name, tags and unresolved lines: "spr" finds recipes with spring onions or bamboo sprouts. `GET /api/recipes?q=` matches the recipe name or an ingredient name or alias.
- Shopping tab, "all needed" view: each row shows an icon per state (check for enough, warning triangle for short, question mark for stock unknown) instead of a coloured square, with a legend above the panels. Enough is teal instead of green, so the states can be told apart with red/green colour vision deficiency and on a black-and-white printout.

### Added

- Recipes tab: an "in stock" filter shows only recipes you can make without shopping, from current stock at the vessel site (SPEC 2.22). `GET /api/recipes?makeable=true`.
- Repeat a plan (SPEC 3.5): the Plan tab's Repeat button copies any plan, archived ones included, into a new draft with a new name and start date. Meals, prep and crew per day can each be copied or left out; without crew, the crew members picked are on board every day. Without prep, meals that ate prepped food get the recipe cooked on the day. Days, meal times and passage days are always copied. `POST /api/plans/:id/repeat`.
- Stowage items counted in g, kg, ml or l (stowage-mgmt's unit field) count as that amount per unit, whatever pack size their mapping stores (SPEC 2.21). This applies to stock on hand, the shopping list (shown as an amount, e.g. "5.35 kg" instead of "5350 x 1 g"), deduction on cook and expiry suggestions. Deducting from an item counted in g or ml creates no opened item. The Ingredients tab shows "counted in g" on such mappings and skips the pack size field when mapping one.
- Base prep of single ingredients (SPEC 2.19, 2.20). An ingredient can carry base prep steps: label, active minutes per reference amount, cook minutes and shelf life. Potatoes (peeled and boiled), pasta and rice (cooked) have them by default. The base prep offer groups planned meals that use such an ingredient within its shelf life into one batch, moved before a passage when the first meal is on a passage day. A batch can also be added by hand from the plan's prep row, choosing the ingredient and the meals; a blank amount sums what those meals need. A mapping can be flagged prepared (boiled potatoes in a jar, cut salad): such items count only for meals a base prep session serves, and when they cover a batch the offer is to skip the prep step and use the stock. Cooking a base prep session deducts the raw ingredient and stows the prepared amount as an item that only its meals use. Migration 003; `/api/plans/:id/base-prep` and `/api/plans/:id/base-prep-offer` routes.
- Item slots (SPEC 2.2): a meal slot can hold stowage-mgmt items with whole-unit quantities instead of a recipe, e.g. a snack of trail mix and 2 apples. Eating the slot deducts the items; requirements and the shopping list count them in stowage units; diet checks use the ingredients the items are mapped to. Migration 004 adds `slot_items`.
- Shopping list export to signalk-checklist: the Shopping tab's To Checklist button creates a list with one section per category. `GET /api/plans/:id/shopping-list.checklist.json` returns the list document.
- Crew members have a list of disliked ingredients (`dislikes`). Plan slots whose recipe contains one get a `dislike` note, which does not colour the slot as a conflict.
- Plugin scaffold: package metadata, EUPL-1.2 licence, Plugin CI and Cut Release workflows.
- SQLite database (`galley.sqlite`, `node:sqlite`) with numbered migrations and repos for ingredients, mappings, recipes (with free-text tags), crew, plans, meal slots, prep sessions and portion records.
- Route access levels: `GET` routes at Read Only, all other routes at Read/Write.
- `GET /api/webapp-config`: categories, diet tags, allergens and default meals.
- Plugin configuration (SPEC 9). Default diet tags and allergens can be removed while unused; a removed default that crew or ingredients still use is restored on start and named in the plugin status.
- Ingredient catalog of 58 ingredients from the Open Food Facts taxonomy (ODbL 1.0, `data/`), built by `scripts/extract-off-ingredients.js`; seeded on start without overwriting user edits.
- REST API under `/plugins/signalk-galley/api` for ingredients, mappings, recipes, crew, plans, slots and prep sessions, with requirements, shopping list (JSON and text), portion suggestions, prep offer, portions and expiry suggestions.
- Recipe import from a URL (schema.org JSON-LD), Mealie and Tandoor exports (JSON or ZIP) and signalk-galley JSON; `GET /api/export`. Ingredient lines that don't match the catalog are kept as unresolved lines.
- StowageClient for signalk-stowage-mgmt's in-process API (1.x, stowage-mgmt 1.4.3 or later).
- Cooking a meal slot or prep session deducts stock earliest expiry first, creates opened-pack items and portion items, and resumes from a journal after a failed write.
- Planner modules (SPEC section 2): requirements with date-ordered stock allocation, shopping list with plain-text rendering, diet and allergen conflicts, planned portions and portion suggestions, prep offer for passage days, expiry suggestions.
- Webapp (Plan, Shopping, Recipes, Portions, Ingredients, Crew, Settings): buildless Preact with vendored dependencies, Chromium 69 floor, console palette with day and night modes from `environment.mode`, a per-browser light appearance, phone layout with a bottom tab bar, and a print stylesheet for the shopping list.
- 20 starter recipes (`data/starter-recipes.json`), written with AI assistance and marked as such.
- `openApi.json` and `getOpenApi()`; app icon and screenshots.
- Mapping the same stowage-mgmt item to an ingredient twice is refused with 409.
- `PUT /api/plans/{id}/slots` plans several slots in one transaction and answers with the plan view and its warnings.
- `GET /api/stock`: on hand per mapped ingredient, with items and expiry dates.
- `GET /api/recipes?crew=<ids>` adds allergen, diet and dislike conflicts to each recipe; `excludeConflicts=true` leaves out recipes with an allergen or diet conflict.
- `openApi.json` has an `operationId`, a description and request and response schemas for every route, security schemes, and a planning walkthrough for LLM clients.
