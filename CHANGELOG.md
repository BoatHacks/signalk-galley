# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Plugin scaffold: package metadata, EUPL-1.2 licence, Plugin CI and Cut Release workflows.
- SQLite database (`galley.sqlite`, `node:sqlite`) with numbered migrations and repos for ingredients, mappings, recipes (with free-text tags), crew, plans, meal slots, prep sessions and portion records.
- Route access levels: `GET` routes at Read Only, all other routes at Read/Write.
- `GET /webapp-config`: categories, diet tags, allergens and default meals.
- Planner modules (SPEC section 2): requirements with date-ordered stock allocation, shopping list with plain-text rendering, diet and allergen conflicts, planned portions and portion suggestions, prep offer for passage days, expiry suggestions.
