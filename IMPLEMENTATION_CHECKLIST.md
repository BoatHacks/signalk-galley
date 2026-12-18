# Implementation Checklist

Work through this for every phase in `docs/plans/mvp-implementation.md` and every issue.

## 1. Explore

- [ ] Read the issue or the phase in `docs/plans/mvp-implementation.md`.
- [ ] Read the SPEC.md and ARCHITECTURE.md sections the phase lists.
- [ ] Read the code the change touches. For a pattern stowage-mgmt already has (`routeAccess.js`, `tx.js`, `db.js`, `registerXRoutes(router, getDb, ...)` route modules, `test-helpers/server.js`), copy it from BoatHacks/signalk-stowage-mgmt at d789313 instead of writing a new one.
- [ ] If the change needs something SPEC.md does not say, or contradicts it, ask Tobi and update SPEC.md before writing code. Implementation choices go in ARCHITECTURE.md.

## 2. Plan

- [ ] For anything larger than a one-file fix, write `docs/plans/<issue-or-phase>.md` from `docs/plans/plan-template.md`.
- [ ] List the SPEC rules the change implements; each one gets at least one test.

## 3. Implement and test

- [ ] Planner code stays in `plugin/planner/` as pure functions: no database, no StowageClient, no `Date.now()`. The caller passes the ship date.
- [ ] Only `plugin/stowageClient.js` talks to stowage-mgmt. Tests use the fake from `test-helpers/fakeStowage.js`.
- [ ] Errors are flat `{ "error": "..." }`. StowageUnavailableError maps to 503, StowageRequestError to 502.
- [ ] `GET` routes are `readonly`, all others `readwrite`, through `withRouteAccess`. No route at `/config`; use `/webapp-config`.
- [ ] No runtime dependency in `package.json`. Frontend libraries are vendored under `public/vendor/` with their licence files.
- [ ] Webapp code is ES2017 and its CSS avoids the features ARCHITECTURE.md 2.8 lists (Chromium 69).
- [ ] Add or update tests with the code: `test/planner/` for planner rules, `test/importers/` for importers, `test/routes/` for HTTP routes against the mounted plugin.
- [ ] Run only the tests for the files you changed while working. Do not run the full suite after every change.

## 4. Verify

- [ ] Edge cases from the SPEC rule: zero servings, no mapping, untracked ingredient, expired opened item, stowage-mgmt unavailable.
- [ ] The change matches SPEC.md and follows ARCHITECTURE.md.
- [ ] Run the full suite (`npm test`) when a phase is finished, before a release, or when Tobi asks.

## 5. Document and commit

- [ ] Update SPEC.md or ARCHITECTURE.md if the change altered what they describe.
- [ ] Add a line to `CHANGELOG.md` under `[Unreleased]` for user-visible changes.
- [ ] Tick the phase's boxes in `docs/plans/mvp-implementation.md`.
- [ ] Text follows `no-slop.md`. No temporal words in comments ("new", "now", "recently").
- [ ] Commit as `Tobias C. Rosenstock <75011426+humppafreak@users.noreply.github.com>`. If a hook or script sets another identity, stop and report it.
- [ ] No GitHub release unless Tobi asks or the commit is an npm publish.
