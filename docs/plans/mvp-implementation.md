# Implementation Plan: signalk-galley MVP

## Overview

Build the MVP of SPEC.md 10.1 in eleven phases, in the build order of AGENTS.md. Phases 1 to 6 need no stowage-mgmt. Phases 7 and 8 are built against a fake StowageClient until BoatHacks/signalk-stowage-mgmt#90 is merged and released; `stowage-mgmt-90-dependency.md` covers that dependency. Each phase ends with a full `npm test` run and a commit; tick its boxes here as it lands.

## Relevant SPEC/ARCHITECTURE Sections

All of SPEC.md (Draft 2) and ARCHITECTURE.md (Draft 2). Each phase lists the sections it implements.

## Approach

Two lines of work can run at the same time:

- **Galley without stock**: Phases 1 to 6, the stock-free parts of 9, and 10. Phase 6 (planner) only needs the plan snapshot shape from Phase 5 and a stock snapshot shape, so it can start once Phase 2 has fixed the table layout.
- **Stock**: #90 in stowage-mgmt, then Phases 7 and 8.

The planner is pure (ARCHITECTURE.md 2.4): routes load a plan snapshot from the repos and a stock snapshot from StowageClient, call the planner, and return the result. The cook executor uses the same planner functions to compute its writes before executing them (ARCHITECTURE.md 2.5).

### Dependency graph

```
1 scaffold ─► 2 core ─┬─► 3 catalog ─► 4 recipes/crew/import ─► 5 plans ─┬─► 9 portions/prep offer ─► 10 webapp ─► 11 release prep
                      └─► 6 planner ──────────────────────────────────────┤
#90 (stowage-mgmt) ─► 7 StowageClient (fake first) ─► 8 cook executor ────┘
```

## Questions for Tobi

SPEC.md does not answer these. Each blocks the phase named; per AGENTS.md, the answer goes into SPEC.md before the code.

1. `GET /recipes?tag=` (SPEC 6.1) has no recipe tags in the data model (SPEC 4). Add a `tags[]` field to Recipe, or drop the parameter? (Phase 4)
2. Deleting an ingredient that recipe lines or mappings reference, a recipe that slots or prep sessions reference, or a crew member who is on board in a plan: refuse with 409, or cascade? (Phases 4, 5)
3. Setting a plan `active` while another is active (SPEC 3.1): refuse with 409, or move the other one back to `draft`? (Phase 5)
4. Shortening a plan's `days`, moving its start date, or removing a meal from its meal list when slots exist there: refuse, or delete the slots? Cooked slots cannot be undone (SPEC 3.2). (Phase 5)
5. Can a `skipped` slot or prep session be planned again, or is `skipped` final like `cooked`? SPEC 3.2 and 3.3 call only `cooked` final. (Phase 5)

Implementation choices this plan makes, recorded in ARCHITECTURE.md when the phase lands:

- Unresolved import lines are resolved through `PUT /recipes/:id` (the body carries `lines` and `unresolvedLines`); no separate route.
- Retry of a failed cook is the same `POST .../cook` on a slot or prep session in the internal `cooking` state; it resumes the journal (ARCHITECTURE.md 2.5).
- `GET /webapp-config` includes `stowageAvailable` and the ship date so the webapp needs no second request.

## Phases

### Phase 1: Scaffold

SPEC 9 (config keys only); ARCHITECTURE.md 4, 7, 8.1.

- [x] `package.json` per ARCHITECTURE.md 8.1: `files`, keywords, `signalk` object (`displayName`, `appIcon`, `screenshots`, `recommends`), `engines.node: >=22.5.0`, `scripts.test: node --test`, `express` as the only devDependency, no runtime dependencies
- [x] `package-lock.json` from `npm install`
- [x] `LICENSE`: full EUPL-1.2 text
- [x] `CHANGELOG.md` with `[Unreleased]`
- [x] `README.md` skeleton: install, stowage-mgmt requirement, access levels, ODbL attribution placeholder
- [x] `.github/workflows/plugin-ci.yml` calling `SignalK/signalk-server/.github/workflows/plugin-ci.yml@c8f0dddf76c64c1c6ace083a40a34db839817850 # v2.38.0`
- [x] `.github/workflows/cut-release.yml` adapted from stowage-mgmt's (version and CHANGELOG check, tests, tag, release, npm OIDC publish)
- [x] `.gitignore`

Done when `npm ci && npm test` passes with zero tests and CI runs on a PR.

### Phase 2: Plugin core

SPEC 6.1 (error shape), 7.1, 8, 9; ARCHITECTURE.md 2.1, 2.2, 3, 6.

- [x] `plugin/index.js`: plugin object, `schema` with every SPEC 9 key and its default (categories with optional window, global window 14, default meals, diet tags, the 14 Annex II allergens, storage locations per site and storage class, portion shelf life 3/90, reheat minutes 10), `start`, `stop`, `registerWithRouter`
- [x] `plugin/db.js` (`DatabaseSync`, `galley.sqlite` in `app.getDataDirPath()`, `schema_version`), `plugin/tx.js`, `plugin/routeAccess.js` copied from stowage-mgmt d789313
- [x] `plugin/migrations/001-initial.js`: every table in ARCHITECTURE.md 3, including `cook_journal` and the internal `cooking` state
- [x] `plugin/shipDate.js`: ship local date from `environment.time.timezoneOffset`, UTC date without it (SPEC 7.1)
- [x] `plugin/jsonBody.js` with the 5 MB limit and depth check (ARCHITECTURE.md 6)
- [x] `GET /webapp-config`
- [x] `test-helpers/server.js`: mounts the plugin on express with a fake `app` (data dir in a temp folder, PropertyValues stub, `getSelfPath`)
- [x] Tests: migration from empty, restart keeps data, `withRouteAccess` levels, ship date with positive, negative and missing offset

### Phase 3: Ingredient catalog

SPEC 2.1, 4 (Ingredient), 5 (bundled catalog), 12 (Open Food Facts); ARCHITECTURE.md 2.7.

The catalog holds the ingredients the starter recipes use, so pick the starter recipe list (names and ingredient lists, about 20 dishes) here; the recipes themselves are written in Phase 11.

- [x] Download `taxonomies/ingredients.txt` from openfoodfacts/openfoodfacts-server; record the commit in `data/ATTRIBUTION.md`
- [x] `scripts/extract-off-ingredients.js`: reads the local taxonomy, writes candidates (names, synonyms, `allergens`, vegan/vegetarian properties) for a list of ingredient ids
- [x] `data/ingredients.odbl.json`, hand-checked, with food classes, category, base unit, storage class, untracked flag, opened shelf life and opened storage class added by hand; stable ids `off:en:...`
- [x] `data/LICENSE-ODbL.txt`, `data/ATTRIBUTION.md`, attribution in README
- [x] Seeding in `start()`: insert missing ids, leave existing rows alone (ARCHITECTURE.md 2.7)
- [x] Tests: seeding twice inserts once; a user-edited bundled ingredient survives reseeding; the extract script on a small taxonomy fixture

### Phase 4: Ingredients, mappings, recipes, crew, import

SPEC 2.6, 2.1, 4, 5 (import), 6.1; ARCHITECTURE.md 2.6, 6. Needs answers to questions 1 and 2.

- [x] Repos and routes: `/ingredients`, `/ingredients/:id/mappings`, `/mappings/:id`, `/recipes` with `q`, `heavyWeather`, `noFridge` (derived from ingredient storage class), `/crew`
- [x] Mapping writes accept any item id; when stowage-mgmt is available the route checks the item exists (after Phase 7)
- [x] Recipe provenance and AI-generated flag stored and returned
- [x] `plugin/importers/ingredientLine.js`: amount, unit, name; unit conversion to g, ml, pc; match against names and aliases; unresolved otherwise
- [x] `schemaOrg.js` (JSON-LD, `@graph`, ISO 8601 durations), with the URL limits of ARCHITECTURE.md 6: `http:`/`https:` only, 10 s, 2 MB, 3 redirects
- [x] `mealie.js`, `tandoor.js`, `galleyJson.js`; `POST /import/file` detects the format; `GET /export`
- [x] Config: diet tags and allergens can be added; a default in use cannot be removed (SPEC 9)
- [x] Tests: each importer on a fixture file (no network in tests; `schemaOrg.js` gets HTML through an injected fetch), `ingredientLine.js` table of lines, galley JSON round trip, route CRUD and 400/404/409 shapes

### Phase 5: Plans, slots, prep sessions

SPEC 3, 4 (Plan, Meal slot, Prep session), 6.1; ARCHITECTURE.md 3. Needs answers to questions 2 to 5.

- [x] Plans: CRUD, state transitions, one `active` plan, meals copied from config on create, `plan_days` with crew on board and passage flag, site id defaulting to the vessel site (from StowageClient when available, else stored as `null` and resolved later)
- [x] `PUT /plans/:id/slots/:day/:meal` for both slot bodies; default eaten = crew on board, default cooked = eaten (SPEC 2.2)
- [x] Prep sessions: CRUD, negative day index for pre-departure, storage class chilled or frozen
- [x] `POST .../skip` for slots and prep sessions
- [x] `plugin/planSnapshot.js`: loads plan, slots, prep sessions and the recipes, ingredients and mappings they reference, in the shape the planner takes
- [x] Tests: state transitions, slot validation (unknown recipe, unknown meal, day out of range), snapshot contents

### Phase 6: Planner

SPEC 2 (all rules), 2.1; ARCHITECTURE.md 2.4. Pure functions, one test file per module, one `describe` per SPEC rule.

- [x] Fixture builders in `test/planner/fixtures.js` for plan and stock snapshots
- [x] `requirements.js`: rules 2.1, 2.2, 2.5, 2.18; unresolved lines warning; date-ordered allocation with expired opened and portion items skipped (2.10, 2.14); on hand `null` when the stock snapshot is absent
- [x] `shoppingList.js`: 2.4 (preferred pack, else largest), 2.5 (not mapped), 2.18 (untracked out of stock or unmapped); plain-text rendering
- [x] `conflicts.js`: 2.6 with the 2.1 table and config diet tags; 2.15 source warnings (over-allocation, skipped source, out-of-window source)
- [x] `portions.js`: 2.15 validity, 2.16 suggestions (earliest empty slots within shelf life)
- [x] `prepOffer.js`: 2.17 (runs of passage days, prep day choice, chilled/frozen choice, grouping by recipe and storage, galley minutes before and after)
- [x] `expiring.js`: recipes ranked by soon-expiring stock, category window or global window
- [x] `deduction.js`: 2.7 to 2.10 and 2.14 as a function from (stock snapshot, slot or prep session, cook date) to a list of writes; used by Phase 8
- [x] Routes: `GET /plans/:id/requirements`, `/shopping-list`, `/shopping-list.txt`, `/portion-suggestions`, `/prep-offer`, `/suggestions/expiring`, with stock from StowageClient once Phase 7 exists and `null` before

### Phase 7: StowageClient

SPEC 1.4, 5; ARCHITECTURE.md 2.3, 5. Detail in `stowage-mgmt-90-dependency.md`.

- [ ] PropertyValues spike (can run before this phase) (not run against a real server; covered by the fake in `test-helpers/fakeStowage.js`)
- [x] `test-helpers/fakeStowage.js`
- [x] `plugin/stowageClient.js`: subscription, last value wins, `StowageUnavailableError`, `StowageRequestError`, version check, `caller: 'signalk-galley'` and a note on every write
- [x] Route error mapping 503/502; `stowageAvailable` in `/webapp-config`; plugin status message
- [x] Wire stock snapshots into the Phase 6 routes and item checks into Phase 4 mapping routes

### Phase 8: Cook executor

SPEC 2.7 to 2.14, 3.2, 3.3; ARCHITECTURE.md 2.5.

- [x] `plugin/cook.js`: fresh stock, `deduction.js` writes, journal `pending`, state `cooking`, execute in order, `done` per entry, state `cooked`, journal `complete`
- [x] Retry from the first entry not `done`, recomputing absolute quantities from fresh stock
- [x] Portion records written for leftovers and prep sessions (2.11 to 2.13); portion item names `<recipe> (leftovers|prepped) <cook date>`; locations from config per site and storage class
- [x] Eating from a portion source (2.14), deleting a portion item at 0
- [x] Routes: `POST /plans/:id/slots/:day/:meal/cook`, `POST /plans/:id/prep/:prepId/cook`; 503 without stowage-mgmt
- [x] Tests with the fake: opened pack created, opened pack used fully (deleted) and partly (pack size reduced), expired opened item skipped, ingredient without opened shelf life, leftovers, prep session, failure on write N then retry, cook of a `cooked` slot refused

### Phase 9: Portions, portion suggestions, prep offer

SPEC 2.15 to 2.17, 6.1, 7 (Portions tab data); ARCHITECTURE.md 2.4.

- [x] `GET /portions`: portion items in stock with recipe, servings left and expiry (portion records joined with StowageClient items)
- [x] `POST /plans/:id/portion-suggestions/apply` `{suggestionIds}`; suggestion ids are stable for an unchanged plan (hash of slot and source)
- [x] `POST /plans/:id/prep-offer/apply` `{slots}`: creates prep sessions and changes slots in one `runInTransaction`; no stowage-mgmt writes
- [x] Tests: apply twice is a no-op the second time; applying a subset of the prep offer

### Phase 10: Webapp

SPEC 7, 7.1; ARCHITECTURE.md 2.8. Apply the `signalk-visuals` skill (BoatHacks/claude-skills 44bbc34) with the two deviations in SPEC 12.

- [x] Vendor Preact 10, htm, @preact/signals, Bootstrap Icons under `public/vendor/` with licence files
- [x] `public/index.html`, `style.css` (console, light and night palettes, print stylesheet), `js/mode.js`, hash router, polling layer
- [x] Pure helpers in `public/js/helpers.js` with tests in `test/frontend/`: amount formatting with SI prefixes, ship date and time, hash routes
- [x] Tabs: Plan (grid, prep row, passage marks, prep offer, portion suggestions, conflict and cooked markers, retry on `cooking`), Shopping list (view, print, copy text), Recipes (filters, unresolved lines), Portions, Ingredients with mappings, Crew, Settings (appearance)
- [x] Below 900 px bottom tab bar and 48 px targets; from 900 px grid plus detail
- [x] Write controls hidden after the first 403; `confirm()` before deletes and cook
- [x] Headless screenshots in day, night, light, phone width, desktop width, stowage-mgmt unavailable; check them by eye

### Phase 11: Starter recipes and release prep

SPEC 5 (starter set), 12; ARCHITECTURE.md 2.7, 2.8 (branding), 8.1.

- [x] `data/starter-recipes.json`: own recipes for the list picked in Phase 3, stable ids `starter:...`, AI-generated flag on every recipe written with AI assistance, chilled/frozen shelf life where a dish keeps
- [x] `public/icon.png` (512 x 512) from the prompt in ARCHITECTURE.md 2.8; prompt in `docs/icon-prompt.md`
- [x] Five screenshots in `docs/screenshots/` (Plan grid, Shopping list, Recipe, Portions, phone Plan view)
- [x] `openApi.json` for every SPEC 6.1 route and `getOpenApi()`
- [x] README: usage per tab, configuration table, endpoint table, access levels, ODbL attribution, minimum stowage-mgmt version
- [ ] Registry check with the `signalk-registry` skill; target 100
- [ ] First publish per `npm-oidc-publish` (manual with OTP), then trusted publisher; only after the stowage-mgmt release with #90

## Test Strategy

- `node --test`, no other runner. Planner and importer tests need no database and no network.
- Route tests mount the plugin through `test-helpers/server.js` with the fake StowageClient.
- One integration test against a real stowage-mgmt checkout, skipped without `STOWAGE_MGMT_PATH` (see `stowage-mgmt-90-dependency.md`).
- The registry harness runs `npm test` without stowage-mgmt and without network access; no test may depend on either.
- Full suite at the end of each phase and before a release, not after every change (AGENTS.md).

## Files to Create/Modify

The file structure in ARCHITECTURE.md 7, plus `test-helpers/server.js`, `test-helpers/fakeStowage.js`, `plugin/shipDate.js`, `plugin/jsonBody.js`, `plugin/planSnapshot.js`, `plugin/planner/deduction.js`, `test/frontend/`, `test/integration/`, `.github/workflows/`, `.gitignore`. Update AGENTS.md "Current state" at the end of each phase.
