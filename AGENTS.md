@no-slop.md

# signalk-galley: handover for implementation

SignalK server plugin with a webapp: recipe database and provisioning planner that reads and writes stock in signalk-stowage-mgmt. npm: `signalk-galley` (not published yet). GitHub: BoatHacks/signalk-galley. Owner: Tobias C. Rosenstock (humppafreak).

Requirements are in `SPEC.md`, implementation design in `ARCHITECTURE.md`, the phased plan in `docs/plans/mvp-implementation.md`. Read all three before writing code and follow `IMPLEMENTATION_CHECKLIST.md`. If something you need to build is not in SPEC.md, or contradicts it, ask Tobi and update SPEC.md first; implementation choices go in ARCHITECTURE.md.

## Current state (2026-12-19)

- Build steps 1 to 11 are done on branch `claude/project-thread-1e4xbq`, waiting for Tobi's review: catalog, REST API, importers, StowageClient, cook executor, portions and prep offer, webapp, starter recipes, `openApi.json`, icon, screenshots, README. Not published to npm; the first publish and the npm OIDC trusted publisher setup are next (`npm-oidc-publish` skill).
- `public/icon.png` is rendered from `docs/icon.svg`, a hand-drawn stand-in; `docs/icon-prompt.md` has the prompt for a generated one.
- `scripts/dev-server.js --demo` runs the webapp against a fake stowage-mgmt; `scripts/build-openapi.js` rebuilds `openApi.json` (a test fails when a route is missing from it).
- `IMPLEMENTATION_CHECKLIST.md` and `docs/plans/` (`mvp-implementation.md`, `stowage-mgmt-90-dependency.md`) hold the implementation plan.
- Issue #1: regional ingredient availability, post-MVP. Do not build it.
- BoatHacks/signalk-stowage-mgmt#90 (the in-process API `signalk-stowage-mgmt.api.v1`, the `transient` flag, `DELETE /items/:id` at Read/Write, no alarm at quantity 0 without a target) is released in stowage-mgmt 1.4.3 (commit 38240a1). Galley requires 1.4.3 or later.

## Build order

Everything up to step 7 works without stowage-mgmt; use a fake StowageClient in tests until #90 is released.

1. Scaffold per ARCHITECTURE.md 8.1: `package.json` (`files`, keywords, `signalk` object, `engines.node >=22.5.0`, no runtime dependencies), `package-lock.json`, `LICENSE` (full EUPL-1.2 text), `CHANGELOG.md` with an `[Unreleased]` section, `.github/workflows/plugin-ci.yml` pinned to `c8f0dddf76c64c1c6ace083a40a34db839817850 # v2.38.0`, `.github/workflows/cut-release.yml` adapted from stowage-mgmt's.
2. `plugin/index.js`, `db.js`, `tx.js`, `routeAccess.js` (copy the pattern from stowage-mgmt's `plugin/routeAccess.js`), migrations, repos.
3. Ingredient catalog: `scripts/extract-off-ingredients.js`, then hand-checked `data/ingredients.odbl.json` with `data/LICENSE-ODbL.txt` and `data/ATTRIBUTION.md`. Food classes, categories, units and storage classes are added by hand.
4. Ingredients, mappings, recipes, crew: routes and repos. Importers (`schemaOrg`, `mealie`, `tandoor`, `galleyJson`, `ingredientLine`) with unresolved-line handling.
5. Plans, per-plan meals, plan days (crew, passage flag), slots, prep sessions.
6. Planner modules in `plugin/planner/` as pure functions, unit-tested against SPEC.md section 2 rule by rule.
7. StowageClient (`plugin/stowageClient.js`) against the API described in #90, plus the fake for tests.
8. Cook executor with `cook_journal` and retry (ARCHITECTURE.md 2.5).
9. Portions, portion suggestions, prep offer.
10. Webapp (ARCHITECTURE.md 2.8): tabs, appearance setting, print stylesheet, ship-date helpers.
11. Starter recipes (own recipes only; set the AI-generated flag on any written with AI assistance), `public/icon.png` from the prompt in ARCHITECTURE.md 2.8, five screenshots, `openApi.json` and `getOpenApi()`.

## Skills to apply

- `signalk-visuals` (BoatHacks/claude-skills, commit 44bbc34) for the webapp, with the two deviations recorded in SPEC.md 12: buildless Preact and a light mode.
- `signalk-plugin` and `signalk-registry` for packaging; the target registry score is 100.
- `plugin-release` for releases and Tobi's command phrases ("send it!", "what's new?", "bump").
- `npm-oidc-publish` for the first publish (manual with OTP) and the trusted publisher setup.

## Rules from Tobi

- Git identity for every commit, in every repo: `Tobias C. Rosenstock <75011426+humppafreak@users.noreply.github.com>`. Never commit as Claude, `noreply@anthropic.com` or any bot identity, even if a hook or script sets one; report the conflict instead. Unsigned commits are acceptable; signing under a different account's key is not.
- Do not run the test suite after every change. Update tests as you go; run the suite only before cutting a release or when Tobi asks.
- `no-slop.md` applies to replies, commit messages, PR and issue text, docs and code comments.
- Never use the em dash character in anything written in Tobi's name (forum posts, Discord, issue comments posted as him).
- Do not create a GitHub release on every push; only when Tobi asks or when publishing to npm.
- Frontend dependencies are vendored under `public/vendor/`; nothing is loaded from a CDN or the internet at runtime. The server and the browser may have no internet access.
- Never register a plugin route at `/config`; signalk-server reserves `GET /plugins/<id>/config`. Use `/webapp-config`.
- Error responses are flat `{ "error": "..." }`, same as stowage-mgmt.

## Facts checked during design

- signalk-server 2.38.0 hands each plugin `_.assign({}, app, ...)` (`src/interfaces/plugins.ts`), so objects set on one plugin's `app` are invisible to others. PropertyValues (`packages/server-api/src/propertyvalues.ts`) is shared, accepts functions as values, has no start-order guarantee, and caps the server at 1000 values in total.
- stowage-mgmt 1.4.2: `POST /items` stores `actual_quantity: 0` as 1; quantity writes are absolute; `expires_at` is per item, not per placement; `plugin/stockAlerts.js` line 103 raises `alarm` for any item at quantity 0; `DELETE /items/:id` is admin-only.
- The light palette colours in ARCHITECTURE.md 2.8 have at least 4.51:1 contrast on `#ffffff` and `#f2f3f0` (computed, not viewed on a screen).
- signalk-server 2.38.0 with galley and stowage-mgmt 1.4.3 loaded: galley reads `stowageState: available` and a mapping's item check through the API succeeds (run 2026-12-23).
- `test/integration/stowage.test.js` runs galley against a stowage-mgmt checkout given by `STOWAGE_MGMT_PATH` (skipped without it). It passed against 1.4.3 and 1.5.0 on 2026-12-23.

## Not tested

- The webapp on a real Chromium 69 engine; checked headless on current Chromium at 1280 and 412 px wide.
- Whether the registry harness activates a plugin whose recommended companion is absent without a penalty.

## Choices made during design that Tobi has not confirmed explicitly

Ask before changing them, but raise them if one causes trouble:

- Default ingredient categories (SPEC.md 9).
- At night, the night palette overrides the light mode; `theme-color` follows the active background.
- `plugin-ci.yml` pinned to a release SHA, while Tobi's other plugins use `@master`.
- `displayName: "Galley"`, the five screenshot subjects, the repo topics, the icon prompt.
- URL import limits: 10 s timeout, 2 MB, 3 redirects, no private-address blocking.
- The `cook_journal` table and the internal `cooking` state with retry.
- A Read/Write galley user changes stowage stock through the in-process API even without stowage-mgmt write permission.
- Gelatin is excluded by vegetarian, vegan and pescatarian.
- The webapp's item picker calls stowage-mgmt's REST `GET /items?q=` directly from the browser instead of a galley proxy route.
- Starter recipes carry provenance licence `EUPL-1.2` and the AI-generated flag; the list of 20 is in `data/starter-recipes.json`.
- Mapping the same stowage-mgmt item to one ingredient twice is refused with 409.
- The prep offer is collapsed by default above the plan grid.

## Reference sources

- BoatHacks/signalk-stowage-mgmt, d789313: code layout, `routeAccess.js`, `tx.js`, `db.js`, `cut-release.yml`, README's "Known external consumers".
- SignalK/signalk-server, v2.38.0 (c8f0ddd): plugin loading, PropertyValues, `plugin-ci.yml`.
- BoatHacks/claude-skills, 44bbc34: `signalk-visuals/skills/signalk-visuals/SKILL.md` and its `example/index.html`.
- Open Food Facts: `taxonomies/ingredients.txt` in openfoodfacts/openfoodfacts-server (ODbL).
