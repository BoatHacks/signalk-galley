# signalk-galley Architecture

Draft 1, 2026-12-18. Requirements are in SPEC.md; section numbers like "SPEC 2.8" refer to it.

## 1. Overview

```
 Browser (MFD, phone, laptop)
 ┌───────────────────────────────┐
 │ webapp: Preact + htm, no build│
 └──────────────┬────────────────┘
                │ REST  /plugins/signalk-galley/api/*
 signalk-server process (one Node.js process)
 ┌──────────────▼──────────────────────────────────────────────┐
 │ signalk-galley backend                                      │
 │  routes ──► services ──► repos ──► galley.sqlite (node:sqlite)│
 │               │                                             │
 │               ├─► planner (pure functions)                  │
 │               └─► StowageClient ──┐                         │
 │                                   │ PropertyValues          │
 │                                   │ 'signalk-stowage-mgmt.api.v1'
 │ signalk-stowage-mgmt  ◄───────────┘                         │
 └─────────────────────────────────────────────────────────────┘
```

The backend owns recipes, the ingredient catalog, mappings, crew, plans, slots, prep sessions and portion records. Stock lives only in stowage-mgmt and is read live for every requirements, shopping list or cook request (SPEC 2.3).

## 2. System Components

### 2.1 Plugin entry (`plugin/index.js`)

Exports the signalk-server plugin object: `id: 'signalk-galley'`, `schema` (SPEC 9), `start`, `stop`, `registerWithRouter`, `getOpenApi`. `start` opens the database, seeds bundled data on first run (2.7), and creates the StowageClient. `stop` unsubscribes from PropertyValues and closes the database.

Routes are registered through a `withRouteAccess` wrapper copied from stowage-mgmt's `plugin/routeAccess.js`: `GET` routes at `readonly`, all others at `readwrite`, via `router.access()` (signalk-server 2.31.0 or later). No route is admin-only.

### 2.2 Database (`plugin/db.js`, `plugin/repos/`)

`DatabaseSync` from `node:sqlite`, file `galley.sqlite` in `app.getDataDirPath()`. A `schema_version` table drives numbered migrations in `plugin/migrations/`. Each repo module (`ingredients`, `mappings`, `recipes`, `crew`, `plans`, `slots`, `prep`, `portions`, `cookJournal`) holds the SQL for one aggregate and returns plain objects. Multi-table writes go through a `runInTransaction` helper, same as stowage-mgmt's `plugin/tx.js`.

### 2.3 StowageClient (`plugin/stowageClient.js`)

The only module that talks to stowage-mgmt.

- On start: `app.onPropertyValues('signalk-stowage-mgmt.api.v1', cb)`. The callback receives the full history of values; the client keeps the last one. `undefined` or `null` means stowage-mgmt is not available. Because plugin start order is undefined, the client never assumes the API is present at start.
- Each method checks for the API object and throws `StowageUnavailableError` if it is missing, or `StowageRequestError` (with stowage-mgmt's error message) if a call fails. Routes map these to HTTP 503 and 502 with the flat `{error}` shape.
- Methods mirror SPEC 1.4 item 1: `searchItems`, `getItem`, `getItems(ids)`, `createItem`, `setQuantity(itemId, placementId|null, quantity, note)`, `setExpiry`, `moveItem`, `deleteItem`, `listLocations`, `listSites`. Every write passes `caller: 'signalk-galley'` and a note naming the recipe and plan, so stowage-mgmt's item log shows why stock changed.
- `api.version` is checked on first use; a major version other than 1 is treated as unavailable, with a plugin status message.

### 2.4 Planner (`plugin/planner/`)

Pure functions with no I/O, given a plan snapshot (plan, slots, prep sessions, recipes, ingredients, mappings) and a stock snapshot (items with site quantity and `expires_at`). Tested without stowage-mgmt or a database.

| Module | SPEC rules |
|---|---|
| `requirements.js` | 2.1, 2.2, 2.5, 2.18; date-ordered stock allocation of 2.10 and 2.14 |
| `shoppingList.js` | 2.4, 2.5, 2.18; also renders the plain-text list |
| `conflicts.js` | 2.6, 2.1 table, 2.15 source warnings |
| `portions.js` | 2.11 to 2.16 (validity of planned portions, suggestions) |
| `prepOffer.js` | 2.17, including galley-minute totals |
| `expiring.js` | expiry suggestions, using each ingredient category's window |

`requirements.js` walks slots and prep sessions in date order and allocates stock to each one: opened items and portion items first by earliest expiry, skipping any whose `expires_at` is before the slot's date, then unopened items by earliest expiry.

### 2.5 Cook executor (`plugin/cook.js`)

Runs SPEC 2.7 to 2.14 for one meal slot or prep session.

1. Read fresh stock for the mapped items from StowageClient.
2. Compute the full list of stowage writes (quantity sets, opened-item creates, portion-item creates, deletes) with planner functions, without writing anything.
3. Write that list to `cook_journal` in galley.sqlite with status `pending`, and set the slot or prep session to the internal state `cooking`.
4. Execute the writes in order, marking each journal entry `done`.
5. When all are done, set the slot to `cooked` and the journal to `complete`.

stowage-mgmt and galley.sqlite cannot share a transaction. If a write fails in step 4, the slot stays `cooking`, the API returns the error, and the Plan tab shows the slot with a retry action. Retry re-runs step 4 from the first entry not marked `done`. Quantity writes are absolute (SPEC 12, race accepted), so a retry recomputes the target quantity from fresh stock and the original deduction amount instead of replaying a stored absolute value. `cooking` is not a SPEC state; to the user it is a failed cook awaiting retry.

### 2.6 Importers (`plugin/importers/`)

- `schemaOrg.js`: fetches a URL with Node's global `fetch`, extracts `application/ld+json` blocks, finds the `Recipe` object (including inside `@graph`), maps `recipeYield`, `prepTime`/`cookTime` (ISO 8601 durations), `recipeIngredient`, `recipeInstructions`, `name`, `url`, `license`, `author`.
- `mealie.js`, `tandoor.js`: parse the respective export files.
- `galleyJson.js`: signalk-galley's own export, round-trip complete (recipes, ingredients, mappings are not exported because item ids are local to one stowage-mgmt).
- `ingredientLine.js`: parses free-text lines ("400 g chopped tomatoes") into amount, unit and name, converts to the base units g, ml or pc, and matches the name against catalog names and aliases. Lines without a confident match are stored on the recipe as unresolved text; the Recipes tab lists them for the user to map to an ingredient. A recipe with unresolved lines can be planned, and its requirements warn that those lines are not counted.

Imported recipes get provenance `imported URL` or `imported file` with the source's license and author when present.

### 2.7 Bundled data (`data/`)

- `data/ingredients.odbl.json`: the ingredient catalog (SPEC 5), ODbL 1.0, with `data/LICENSE-ODbL.txt` and attribution in `data/ATTRIBUTION.md` and the README.
- `data/starter-recipes.json`: own recipes, plugin license, AI-generated flag per recipe.
- `scripts/extract-off-ingredients.js`: development script that reads a local copy of the Open Food Facts `taxonomies/ingredients.txt` and writes candidate entries (names, synonyms, `allergens`, vegan/vegetarian properties). Food classes, categories, units and storage classes are added by hand afterwards. Not run at install time and not part of the npm package.

Seeding runs on first start and on plugin upgrade: entries carry stable ids, new ids are inserted, existing ones are left alone so user edits survive.

### 2.8 Webapp (`public/`)

Buildless Preact + htm, `public/vendor/preact-htm-standalone.js` vendored (same file as stowage-mgmt). ES2018 syntax only, no optional chaining or `??`, so it runs on Chromium 69. Hash router, one module per tab: `app-recipes-tab.js`, `app-ingredients-tab.js`, `app-crew-tab.js`, `app-plan-tab.js`, `app-portions-tab.js`, `app-shopping-tab.js`. `api.js` wraps fetch and the flat error shape. Recipe steps and imported text are rendered as text, never as HTML. A `GET /webapp-config` route (not `/config`, which signalk-server reserves) returns stowage-mgmt availability, configured categories, diet tags, allergens and default meals.

## 3. Data Models

Tables follow SPEC 4 one to one: `ingredients` (+ `ingredient_aliases`, `ingredient_allergens`, `ingredient_classes`), `mappings`, `recipes` (+ `recipe_lines`, `recipe_unresolved_lines`), `crew` (+ `crew_diet_tags`, `crew_allergens`), `plans` (+ `plan_meals`, `plan_days` holding crew-on-board and passage flag), `slots`, `prep_sessions`, `portions`, `cook_journal`. Ids are UUIDs, except bundled ingredients and starter recipes, which use stable string ids (`off:en:chopped-tomatoes`, `starter:chili-sin-carne`). Amounts are stored in the ingredient's base unit as REAL. Dates are ISO 8601 strings; day indices are integers relative to the plan's start date, negative for pre-departure prep.

Config lists (categories with expiry windows, diet tags, allergens, default meals, storage locations per site) live in the plugin configuration via `app.savePluginOptions`, not in the database.

## 4. Technology Stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js ≥22.5.0 | `node:sqlite`, same as stowage-mgmt |
| Storage | SQLite via `node:sqlite` | No native module, no runtime dependency |
| HTTP | signalk-server's plugin router | No `express` at runtime; `express` as devDependency for the test harness only |
| Cross-plugin | signalk-server PropertyValues | Documented in `packages/server-api/src/propertyvalues.ts`; unaffected by per-plugin `app` copies |
| Frontend | Preact + htm, vendored | Buildless, Chromium 69 |
| Tests | `node --test` | Planner modules unit-tested; routes tested against a fake StowageClient |
| CI | SignalK `plugin-ci.yml` reusable workflow | Same as every BoatHacks plugin |
| Release | npm with OIDC trusted publishing | Same as stowage-mgmt |

Runtime dependencies: none.

## 5. Integration Points

- **signalk-stowage-mgmt**: PropertyValues name `signalk-stowage-mgmt.api.v1`, value an object `{version, searchItems, getItem, ...}` (2.3). Requires a stowage-mgmt release with the changes in SPEC 1.4; `package.json` lists it under `signalk.recommends`. Without it, galley runs without stock (SPEC 5).
- **signalk-server**: plugin API (`getDataDirPath`, `savePluginOptions`, `setPluginStatus`, `onPropertyValues`), `router.access()` for permission levels, `getOpenApi()` for the API docs. PropertyValues has a server-wide cap of 1000 values; galley only subscribes and never emits.
- **Recipe websites**: outbound HTTP(S) for URL import only, on user request. Everything else works offline.
- **Open Food Facts**: development-time source of the catalog only; no runtime calls.

## 6. Security Considerations

- **Access levels**: Read Only users can browse recipes, plans and shopping lists. Read/Write users can edit, import, plan and cook. Cooking writes to stowage-mgmt through the in-process API, which carries no Signal K user, so a Read/Write galley user changes stock even without stowage-mgmt write permission. The item log notes `signalk-galley` as the caller.
- **URL import**: the server fetches a URL the user typed. Only `http:` and `https:`, 10 s timeout, 2 MB response limit, at most 3 redirects, HTML parsed only for JSON-LD. No other blocking of private addresses: the server is on the boat's LAN, and Read/Write permission is required.
- **File import**: request body limit 5 MB; JSON parsed with size and depth checks; unknown fields ignored.
- **Rendering**: imported names, steps and notes are rendered as text in the webapp; no `dangerouslySetInnerHTML`.

## 7. File Structure

```
signalk-galley/
├── plugin/
│   ├── index.js
│   ├── db.js
│   ├── tx.js
│   ├── routeAccess.js
│   ├── stowageClient.js
│   ├── cook.js
│   ├── migrations/
│   ├── repos/
│   ├── planner/
│   ├── importers/
│   └── routes/
├── public/
│   ├── index.html
│   ├── style.css
│   ├── js/
│   └── vendor/preact-htm-standalone.js
├── data/
│   ├── ingredients.odbl.json
│   ├── starter-recipes.json
│   ├── LICENSE-ODbL.txt
│   └── ATTRIBUTION.md
├── scripts/extract-off-ingredients.js   (not published)
├── test/
│   ├── planner/
│   ├── importers/
│   └── routes/
├── openApi.json
├── SPEC.md
├── ARCHITECTURE.md
├── CHANGELOG.md
└── README.md
```

## 8. Deployment

Installed from the Signal K App Store or npm as `signalk-galley`, keywords `signalk-node-server-plugin` and `signalk-webapp`. The webapp is served at `/signalk-galley/`, the API at `/plugins/signalk-galley/api/`. Data: `galley.sqlite` in the plugin's data directory; config in the plugin's options file. Requires Node.js ≥22.5.0 and signalk-server ≥2.31.0 (for `router.access()`; older servers make every route admin-only). Stock features need a stowage-mgmt release with the SPEC 1.4 changes, running in the same server.

## 9. Future Considerations

- Regional availability (SPEC 10.2): add a per-ingredient country table populated by a second development script from Open Food Facts product data; `shoppingList.js` and `conflicts.js` already take a per-ingredient flag list and can take an availability lookup.
- Reserve margin and freezer capacity (SPEC 10.2): both are inputs to `requirements.js` and `prepOffer.js`; neither needs a schema change beyond plan and config fields.
- Passage days from the active route: `plan_days.passage` stays the stored truth; a route import would only pre-fill it.
- Per-batch expiry in stowage-mgmt 2.0.0: StowageClient would return expiry per batch, and the allocation in `requirements.js` already works on a list of (quantity, expiry) entries.
- A REST fallback in StowageClient (loopback HTTP with a device token) if PropertyValues ever proves unworkable; the client interface would stay the same.
