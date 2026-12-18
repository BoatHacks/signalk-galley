# Implementation Plan: dependency on BoatHacks/signalk-stowage-mgmt#90

## Overview

Galley reads and writes stock only through the in-process API that BoatHacks/signalk-stowage-mgmt#90 adds. Phases 1 to 6 and most of 9 and 10 in `mvp-implementation.md` do not touch stowage-mgmt. Phases 7 and 8 are written against a fake StowageClient and are verified against the real API once #90 is merged. Galley's first npm release waits for a stowage-mgmt release that contains all four changes.

## Relevant SPEC/ARCHITECTURE Sections

- SPEC.md 1.4 (the four changes), 2.3, 2.7 to 2.14, 5 (behaviour without stowage-mgmt), 12 ("In-process API instead of HTTP", "Absolute quantity writes, race accepted", "Empty transient items are deleted").
- ARCHITECTURE.md 2.3 (StowageClient), 2.5 (cook executor), 5 (integration points), 8.1 (`signalk.recommends`, registry harness without stowage-mgmt).

## What #90 delivers and what galley uses it for

State of #90 as read on 2026-12-18: open, no PR, stowage-mgmt at 1.4.2 (d789313).

| #90 change | Galley code that depends on it | Without it |
|---|---|---|
| 1. `app.emitPropertyValue('signalk-stowage-mgmt.api.v1', api)`, `version` semver from 1.0.0, functions `searchItems`, `getItem`, `getItems`, `createItem`, `setQuantity`, `setExpiry`, `moveItem`, `deleteItem`, `listLocations`, `listSites`; each write takes `caller` and is logged in `item_log`; errors thrown as `Error` with the REST route's message | `plugin/stowageClient.js`, every on-hand value, cook, mapping item picker | Galley shows on hand as unknown and refuses cook (SPEC 5) |
| 2. `transient` item column, settable on create, in the Item shape and in export/import | Opened items (SPEC 2.8) and portion items (SPEC 2.13) | Galley could not mark its own items |
| 3. `DELETE /items/:id` at Read/Write instead of admin | Users deleting expired opened items or portion items in stowage-mgmt (SPEC 2.10); galley itself deletes through the in-process API, which has no access level | Only admins can clear them |
| 4. No out-of-stock alarm at quantity 0 without a target (`plugin/stockAlerts.js` `computeStockState`, line 103 at d789313) | Not called by galley; prevents an alarm for a transient item that reaches 0 between the quantity write and the delete, and for mapped items the user keeps at 0 | Alarm on every emptied pack |

## Contract galley codes against

The fake (`test-helpers/fakeStowage.js`) implements this shape. If the merged #90 differs, update the fake and this table in the same commit as the StowageClient change.

- Item fields read: `id`, `name`, `actual_quantity`, `target_quantity`, `expires_at`, `transient`, `placements` (each `id`, `location_id`, `quantity`), `site_quantities`. On hand at a plan's site uses `site_quantities[siteId]` (SPEC 1.3).
- `actual_quantity` is a non-negative integer (`plugin/routes/items.js` at d789313 returns 400 otherwise). Galley only writes whole items: pack fractions live in the mapping's pack size (SPEC 2.8).
- `createItem` with quantity 0 is stored as 1 in 1.4.2 (`POST /items`). Galley never creates an item at 0: opened items start at 1, portion items at cooked minus eaten or the prep servings, both at least 1. A slot with cooked equal to eaten creates no portion item.
- `setQuantity(itemId, placementId | null, quantity, note)` is absolute. The cook executor computes it from fresh stock on every attempt, including retries (ARCHITECTURE.md 2.5).
- `deleteItem` is called when a transient item reaches 0 (SPEC 2.8, 2.14). Non-transient items are never deleted by galley.
- `version` major other than 1 is treated as unavailable, with a plugin status message (ARCHITECTURE.md 2.3).

## Approach

1. **Spike, any time, independent of #90.** In a local signalk-server 2.38.0, install two throwaway plugins: one emits an object of functions under a PropertyValues name, the other subscribes and calls a function. Start them in both orders and restart each. This settles "Passing an object of functions through PropertyValues between two plugins", listed as untested in AGENTS.md. If it fails, stop and raise it with Tobi before Phase 7; the fallback in ARCHITECTURE.md 9 (loopback HTTP with a device token) changes SPEC 12.
2. **Phase 7 against the fake.** StowageClient, error mapping, version check, and the `stowageAvailable` flag in `/webapp-config`, all tested with the fake, including a fake that appears after galley's `start()` and disappears on stowage-mgmt stop.
3. **Phase 8 against the fake.** Cook executor and journal, with failure injection in the fake (throw on the Nth write) to test retry.
4. **Integration once #90 is merged.** `test/integration/stowage.test.js` loads stowage-mgmt's plugin from a local checkout given by `STOWAGE_MGMT_PATH` and galley's plugin into one test app with a shared PropertyValues, then runs one cook with an opened pack and one leftover. Skipped when `STOWAGE_MGMT_PATH` is unset, so CI and the registry harness stay green without stowage-mgmt.
5. **Release gate.** Galley 0.1.0 is not published until a stowage-mgmt release with all four changes is on npm. README states the minimum stowage-mgmt version; `package.json` keeps `signalk.recommends: ["signalk-stowage-mgmt"]` (ARCHITECTURE.md 8.1).

## Test Strategy

- Unit: StowageClient with the fake (present, absent, late arrival, retraction to `null`, wrong major version, thrown error mapped to 502).
- Route: `/plans/:id/requirements` and `/shopping-list` with stowage-mgmt absent return on hand as `null`, full required amounts as shortfall; cook returns 503.
- Integration: step 4 above, run by hand before the first release.

## Implementation Steps

- [ ] PropertyValues spike in signalk-server 2.38.0; record the result in AGENTS.md under "Facts checked during design"
- [ ] `test-helpers/fakeStowage.js` implementing the contract above
- [ ] `plugin/stowageClient.js` and its tests (Phase 7)
- [ ] Cook executor against the fake (Phase 8)
- [ ] After #90 merges: compare its API with the contract, update fake and table
- [ ] `test/integration/stowage.test.js` and one manual run
- [ ] After the stowage-mgmt release: set the minimum version in README, then release galley

## Files to Create/Modify

- `test-helpers/fakeStowage.js`
- `plugin/stowageClient.js`
- `test/routes/stowageClient.test.js`
- `test/integration/stowage.test.js`
- `README.md` (minimum stowage-mgmt version)
- `AGENTS.md` (spike result, #90 status)
