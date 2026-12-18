# signalk-galley Architecture

Draft 2, 2026-12-18. Requirements are in SPEC.md; section numbers like "SPEC 2.8" refer to it.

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
| `deduction.js` | 2.7 to 2.10, 2.14: the list of stowage writes for one cook, used by the cook executor (2.5) |

`requirements.js` walks slots and prep sessions in date order and allocates stock to each one: opened items and portion items first by earliest expiry, skipping any whose `expires_at` is before the slot's date, then unopened items by earliest expiry.

Planner input, as built by `loadPlanSnapshot()` in `plugin/repos/index.js`:

- `plan`: `{id, name, siteId, startDate, days, state, meals: [{id, name, time}], dayInfo: {<day>: {crew: [crewId], passage}}}`; `meals` is in display order.
- `slots`: `{id, day, mealId, state, recipeId, cookedServings, eatenServings, leftoverStorage, portionSource}`, where `portionSource` is `null`, `{itemId}`, `{prepId}` or `{slotId}`. `null` servings mean the SPEC 2.2 defaults.
- `prep`: `{id, day, recipeId, servings, storage, state}`.
- `recipes`, `ingredients`, `crew`: objects keyed by id, in the repo shapes. `mappings`: a list. `portions`: portion records `{itemId, recipeId, storage, cookDate}`.
- Stock: `{items: {<itemId>: {name, quantity, expiresAt}}}` with `quantity` at the plan's site, or `null` when stowage-mgmt is unavailable.

Implementation rules the SPEC leaves open:

- Date order: prep sessions on a day come before that day's meals; meals follow the plan's meal order.
- `requirements.js` reports per ingredient `required`, `onHand` (all mapped stock at the site), `covered` (what the date-ordered allocation could assign) and `shortfall = required - covered`. Slots in the internal `cooking` state add no requirements.
- Unopened items past their `expires_at` still count as stock; only opened items and portion items are skipped when expired (SPEC 2.10, 2.14).
- Portion suggestions handle sources in date order, give each empty slot to one source only, and propose `min(crew on board, servings left)`, marking a slot with fewer servings than crew as `partial`. Only planned sources are used. Suggestion ids are `<prep|slot>:<sourceId>:<day>:<mealId>`, so the apply route recomputes the list and matches ids.
- Prep offer: a prep session's servings are the summed cooked servings of its slots, so extra servings meant as leftovers are kept. Galley minutes count prep + cook minutes of planned recipe slots and reheat minutes of slots already eating portions; "after" replaces each proposed slot's prep + cook minutes with its reheat minutes.
- Expiry suggestions: a recipe's score is the sum, over its ingredients with expiring stock, of the share of that stock one batch (the recipe's yield) uses. Untracked ingredients are not scored.

### 2.5 Cook executor (`plugin/cook.js`)

Runs SPEC 2.7 to 2.14 for one meal slot or prep session.

1. Read fresh stock for the mapped items from StowageClient.
2. Compute the full list of stowage writes (quantity sets, opened-item creates, portion-item creates, deletes) with planner functions, without writing anything.
3. Write that list to `cook_journal` in galley.sqlite with status `pending`, and set the slot or prep session to the internal state `cooking`.
4. Execute the writes in order, marking each journal entry `done`.
5. When all are done, set the slot to `cooked` and the journal to `complete`.

stowage-mgmt and galley.sqlite cannot share a transaction. If a write fails in step 4, the slot stays `cooking`, the API returns the error, and the Plan tab shows the slot with a retry action. Retry re-runs step 4 from the first entry not marked `done`. Quantity writes are absolute (SPEC 12, race accepted), so a retry recomputes the target quantity from fresh stock and the original deduction amount instead of replaying a stored absolute value. `cooking` is not a SPEC state; to the user it is a failed cook awaiting retry.

### 2.6 Importers (`plugin/importers/`)

- `schemaOrg.js`: fetches a URL with Node's global `fetch`, extracts `application/ld+json` blocks, finds the `Recipe` object (including inside `@graph`), maps `keywords` and `recipeCategory` to tags, `recipeYield`, `prepTime`/`cookTime` (ISO 8601 durations), `recipeIngredient`, `recipeInstructions`, `name`, `url`, `license`, `author`.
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

Follows the BoatHacks `signalk-visuals` skill (BoatHacks/claude-skills, 44bbc34), with two deviations: buildless Preact instead of vanilla custom elements (the exception the skill allows for form- and table-heavy apps), and a light mode, because a dark screen is not always wanted in the galley.

- **Stack**: Preact 10, htm, @preact/signals with a polling layer, a small hash router (`#/plan/<id>`, `#/recipes?q=`), Bootstrap Icons. All vendored under `public/vendor/` as pinned ESM files with their licence files, imported by relative path; all EUPL-1.2-compatible (MIT). Nothing is loaded from the internet. Recipe steps are plain text with line breaks; no Markdown library.
- **Browser floor**: Chromium 69 (Navico/B&G MFDs). Own code is ES2017: no `?.`, `??`, logical assignment, private fields; no `structuredClone`, `Array.prototype.at`, `Object.fromEntries`, `Promise.allSettled` or `globalThis` without a polyfill. CSS avoids flexbox `gap`, `:is()`, `aspect-ratio`, `:has()`; every `clamp()` has a plain declaration before it.
- **Day and night**: `public/js/mode.js` polls `GET /signalk/v1/api/vessels/self/environment/mode` every 30 s and sets `data-mode` on `<html>`; `index.html` ships `data-mode="day"`, and anything other than the literal `night` means day. Colours come only from CSS variables, each with an `-rgb` triplet.
- **Appearance setting** (per browser, in `localStorage` inside `try/catch`, default Console):
  - Console: the skill's palette, `--bg-base: #080a0c`, dark in day and night.
  - Light: `data-theme="light"` on `<html>`, used while `data-mode` is day: `--bg-base #f2f3f0`, `--bg-panel #ffffff`, `--bg-panel-muted #e8e9e5`, `--text-main #111417`, `--text-muted #555a60`, `--color-green #1a7f4b`, `--color-teal #16697a`, `--color-orange #a35400`, `--color-red #c62828`, `--color-grey #6b6b6b`. Each colour has at least 4.5:1 contrast on `#ffffff` and on `#f2f3f0` (lowest: green on `#f2f3f0`, 4.51:1). When `environment.mode` is night, the skill's night palette applies in both settings.
  - `theme-color` meta is set by `mode.js` to the active `--bg-base`.
- **Panels and state**: flat, `border-radius: 0`, corner brackets, `.theme-*` classes setting `--theme-color`. Thin guideline borders (nav-station density). State colours: green for a stock line fully covered, orange for a shortfall or warning (diet conflict, unresolved lines, planned portion over-allocated), red for a failed cook awaiting retry or an expired portion still assigned, grey when stowage-mgmt is unavailable or a value is unknown. On-hand amounts without stowage-mgmt show `-`, never `0`.
- **Typography**: `--font-ui` for text, `--font-data` with tabular numbers for amounts, servings and times; uppercase tracked labels.
- **Amounts**: stored in g, ml or pc (SPEC 4). Displayed with SI prefixes to about three significant figures (`1200 g` → `1.2 kg`, `2500 ml` → `2.5 l`). No Signal K paths are involved, so `meta.displayUnits` does not apply.
- **Dates and times**: plan and expiry dates are `YYYY-MM-DD`. "Today" and meal times use ship local time from `environment.time.timezoneOffset` (polled with the mode); without it, UTC, and times carry a trailing `Z`. The browser's own timezone is never used. The backend uses the same rule for cook dates (2.5) via `app.getSelfPath('environment.time.timezoneOffset')`.
- **Polling**: plan, requirements and shopping list refetch every 30 s while the tab is visible, paused while `document.hidden`. No WebSocket: galley publishes no Signal K data and needs only `environment.mode` and the timezone offset.
- **Layout**: below 900 px a bottom tab bar (Plan, Shopping, Recipes, Portions, More → Ingredients, Crew, Settings) shows one view at a time, single column, 48 x 48 px targets. From 900 px the plan grid shows days as columns and meals as rows with the prep row on top, and the selected slot's detail beside it. Long lists are capped at about 60 % of the viewport height.
- **Forms**: `appearance: none`, transparent inputs with a 2px bottom border, bracket-style toggles, visible `outline: 2px solid var(--color-teal)` focus. Amounts use `type="text"` with `inputmode="decimal"`, servings `inputmode="numeric"`, parsed in JavaScript. `confirm()` before deleting a recipe, ingredient, crew member or plan, and before cooking (it writes to stowage-mgmt). After the first 403 on a write, write controls are hidden for that session.
- **Print**: a `@media print` stylesheet for the Shopping list prints black text on white with no chrome, panels or brackets, in both appearance settings.
- **Chrome**: a muted top band with the plan name, an "updated Ns ago" age, a stowage-mgmt link indicator (dot plus text, grey and labelled when unavailable) and the ship clock.
- **Branding**: `signalk.appIcon` is `public/icon.png` (512 x 512), linked as the favicon. Icon in the skill's house style; prompt kept in `docs/icon-prompt.md`:

  ```
  New app icon, flat vector style, for a SignalK plugin called "signalk-galley", which plans
  meals and provisioning for a boat trip and tracks what the galley uses from the stores.

  Subject: a golden squirrel in a white chef's hat, stirring a gold cooking pot with a brown
  wooden spoon.

  Style: 4 colors only: navy blue background (#002058), gold (#FDBB15), white for the hat,
  brown for the spoon. Flat colors, no shading, no gradients, no shadows, thick simple shapes.
  No text, no letters, no numbers.

  Composition: square canvas, background fills the whole square, no rounded corners, no border.
  The squirrel is centered and fills about 70 percent of the frame. It must stay readable when
  scaled down to 72 x 72 pixels, so leave out small details. Make sure it looks like a squirrel
  (bushy tail, ear tufts).

  Output: 1024 x 1024 PNG.
  ```

- **Other**: `<meta name="viewport" content="width=device-width, initial-scale=1">`, a `<noscript>` line, `prefers-reduced-motion` disables the pulse on red panels. Imported text is rendered as text, never as HTML. A `GET /api/webapp-config` route (not `/config`, which signalk-server reserves) returns stowage-mgmt availability, categories, diet tags, allergens and default meals.

## 3. Data Models

Tables follow SPEC 4 one to one: `ingredients` (+ `ingredient_aliases`, `ingredient_allergens`, `ingredient_classes`), `mappings`, `recipes` (+ `recipe_lines`, `recipe_unresolved_lines`, `recipe_tags`), `crew` (+ `crew_diet_tags`, `crew_allergens`), `plans` (+ `plan_meals`, `plan_days` holding crew-on-board and passage flag), `plan_day_crew`, `slots`, `prep_sessions`, `portions`, `cook_journal` (+ `cook_journal_entries`, one row per stowage write). Ids are UUIDs, except bundled ingredients and starter recipes, which use stable string ids (`off:en:chopped-tomatoes`, `starter:chili-sin-carne`). Amounts are stored in the ingredient's base unit as REAL. Dates are ISO 8601 strings; day indices are integers relative to the plan's start date, negative for pre-departure prep.

Config lists (categories with expiry windows, diet tags, allergens, default meals, storage locations per site) live in the plugin configuration via `app.savePluginOptions`, not in the database. Diet tags and allergens are full lists in the configuration, defaulting to `plugin/constants.js`. signalk-server saves plugin options without asking the plugin, so a removed default can't be refused at save time; on start, `resolveConfig()` puts back any default diet tag a crew member uses and any default allergen a crew member or ingredient uses, and names them in the plugin status.

## 4. Technology Stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js ≥22.5.0 | `node:sqlite`, same as stowage-mgmt |
| Storage | SQLite via `node:sqlite` | No native module, no runtime dependency |
| HTTP | signalk-server's plugin router | No `express` at runtime; `express` as devDependency for the test harness only |
| Cross-plugin | signalk-server PropertyValues | Documented in `packages/server-api/src/propertyvalues.ts`; unaffected by per-plugin `app` copies |
| Frontend | Preact 10 + htm + @preact/signals, Bootstrap Icons, vendored | Buildless, Chromium 69; signalk-visuals skill with its Preact exception |
| Tests | `node --test` | Planner modules, amount formatting, ship-date and hash-route helpers unit-tested; routes tested against a fake StowageClient; headless screenshots of the webapp in day, night, phone and desktop width, and with stowage-mgmt unavailable |
| CI | SignalK `plugin-ci.yml` reusable workflow | Same as every BoatHacks plugin |
| Release | npm with OIDC trusted publishing | Same as stowage-mgmt |

Runtime dependencies: none. Licence: EUPL-1.2 for the code; vendored frontend libraries are MIT; `data/ingredients.odbl.json` is ODbL 1.0.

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
- **Write controls**: hidden in the webapp after the first 403, so a Read Only user doesn't see buttons that fail.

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
│   ├── icon.png
│   └── vendor/
├── data/
│   ├── ingredients.odbl.json
│   ├── starter-recipes.json
│   ├── LICENSE-ODbL.txt
│   └── ATTRIBUTION.md
├── docs/
│   ├── icon-prompt.md
│   └── plans/               (implementation plans, not published)
├── scripts/extract-off-ingredients.js   (not published)
├── test/
│   ├── planner/
│   ├── importers/
│   └── routes/
├── openApi.json
├── SPEC.md
├── ARCHITECTURE.md
├── IMPLEMENTATION_CHECKLIST.md
├── CHANGELOG.md
├── README.md
└── LICENSE                  (EUPL-1.2)
```

## 8. Deployment

Installed from the Signal K App Store or npm as `signalk-galley`, keywords `signalk-node-server-plugin` and `signalk-webapp`. The webapp is served at `/signalk-galley/`, the API at `/plugins/signalk-galley/api/`. Data: `galley.sqlite` in the plugin's data directory; config in the plugin's options file. Requires Node.js ≥22.5.0 and signalk-server ≥2.31.0 (for `router.access()`; older servers make every route admin-only). Stock features need a stowage-mgmt release with the SPEC 1.4 changes, running in the same server.

### 8.1 Package and registry

Per the `signalk-plugin` and `signalk-registry` skills; target registry score 100.

- `package.json`: `name: signalk-galley`, `license: EUPL-1.2`, `main: plugin/index.js`, `engines.node: >=22.5.0`, keywords `signalk-node-server-plugin`, `signalk-webapp`, `signalk-category-utility`. `files`: `plugin/`, `public/`, `data/`, `docs/screenshots/`, `openApi.json`, `LICENSE`, `CHANGELOG.md` (not `scripts/`, `test/`, `docs/plans/`). No runtime dependencies; `package-lock.json` committed so `npm ci` and `npm audit --omit=dev` work.
- `signalk` object: `displayName: "Galley"`, `appIcon: "./public/icon.png"`, `screenshots` (Plan grid, Shopping list, Recipe, Portions, phone Plan view, each in `docs/screenshots/`), `recommends: ["signalk-stowage-mgmt"]`. stowage-mgmt goes in `recommends`, not `requires`, because galley runs without it (SPEC 5).
- Registry harness: the plugin must install, load, activate and pass `npm test` in a server without stowage-mgmt and without network access, so `start()` makes no outbound requests and treats a missing stowage-mgmt API as normal.
- CI: `.github/workflows/plugin-ci.yml` using `SignalK/signalk-server/.github/workflows/plugin-ci.yml@c8f0dddf76c64c1c6ace083a40a34db839817850 # v2.38.0`, pinned to a release commit, not `@master`.
- Release: `cut-release.yml` as in stowage-mgmt (checks version and CHANGELOG entry, runs tests, tags, creates the GitHub release, publishes to npm with OIDC trusted publishing). The first npm publish is manual with OTP, then the trusted publisher is configured (`npm-oidc-publish` skill).
- GitHub repo metadata at creation: description "Recipe database and provisioning planner for Signal K", homepage `https://www.npmjs.com/package/signalk-galley`, topics `signalk`, `signalk-plugin`, `marine`, `galley`, `provisioning`, `recipes`.

## 9. Future Considerations

- Regional availability (SPEC 10.2): add a per-ingredient country table populated by a second development script from Open Food Facts product data; `shoppingList.js` and `conflicts.js` already take a per-ingredient flag list and can take an availability lookup.
- Reserve margin and freezer capacity (SPEC 10.2): both are inputs to `requirements.js` and `prepOffer.js`; neither needs a schema change beyond plan and config fields.
- Passage days from the active route: `plan_days.passage` stays the stored truth; a route import would only pre-fill it.
- Per-batch expiry in stowage-mgmt 2.0.0: StowageClient would return expiry per batch, and the allocation in `requirements.js` already works on a list of (quantity, expiry) entries.
- A REST fallback in StowageClient (loopback HTTP with a device token) if PropertyValues ever proves unworkable; the client interface would stay the same.
