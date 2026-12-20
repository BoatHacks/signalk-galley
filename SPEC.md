# signalk-galley Specification

Draft 2, 2026-12-18.

## 1. Introduction

### 1.1 Purpose

signalk-galley is a SignalK server plugin with a webapp that holds a recipe database and plans provisioning for a trip: it assigns recipes to days and meals, computes the ingredients the plan needs for the crew on board, subtracts what is already stowed according to signalk-stowage-mgmt, and produces a shopping list. When a meal is cooked, the plugin deducts the used ingredients from stowage-mgmt. It suggests recipes that use stock close to its expiry date.

### 1.2 Background

Inventory lives in signalk-stowage-mgmt (BoatHacks). signalk-galley does not keep its own stock data; its backend reads and writes stowage-mgmt through an in-process API that stowage-mgmt publishes to other plugins in the same Signal K server process via signalk-server's PropertyValues mechanism (section 1.4). The webapp never calls stowage-mgmt directly. Recipe import follows the schema.org `Recipe` type and the export formats of Mealie and Tandoor.

### 1.3 Terminology

- **Recipe**: a dish with a yield (servings), ingredient lines, steps, and galley attributes.
- **Ingredient**: an entry in the plugin's ingredient catalog ("canned tomatoes", "rice"), with a base unit (g, ml or pc). Recipes reference ingredients, never stowage items.
- **Untracked ingredient**: an ingredient such as a spice, soy sauce or pepper whose amounts are neither summed nor deducted; only whether it is in stock matters.
- **Item**: a stowage-mgmt item (a specific product, e.g. "Mutti chopped tomatoes 400 g").
- **Mapping**: a link from one ingredient to one item, carrying the pack size (how many base units one item contains; taken from the item's unit when stowage-mgmt counts it in g, kg, ml or l, rule 2.21). One ingredient maps to n items.
- **Crew member**: a person with diet constraints (diet tags, allergens) and ingredients they do not like.
- **Food class**: a category of food an ingredient belongs to (meat, dairy, ...), used to check diet tags.
- **Plan**: a trip with a start date, a number of days, crew per day, its own list of meals, and meal slots.
- **Meal**: a named eating time (e.g. breakfast, 07:30) in a plan's meal list. A 6-on/6-off passage plan might have two meals plus snacks.
- **Ingredient category**: one grouping per ingredient (e.g. dairy, dry goods) that sets how many days before expiry the ingredient is used for recipe suggestions.
- **Meal slot**: one day x meal in a plan. It holds a recipe to cook (with cooked servings and eaten servings), a portion source to eat from, or one or more stowage items to eat as they are.
- **Item slot**: a meal slot filled with stowage items and quantities instead of a recipe, e.g. a snack of a 500 g bag of trail mix and 2 apples, or a lunch of 2 cups of instant noodle soup.
- **Prep session**: a recipe cooked on a plan day without a meal being eaten; its servings go to the fridge or freezer. Prep sessions may be dated before the plan's start date (pre-departure prep).
- **Portion item**: a stowage-mgmt item holding cooked servings of one recipe, created by a prep session or by a meal slot that cooked more servings than were eaten (leftovers).
- **Base prep**: one ingredient prepared ahead in bulk for several later meals, e.g. potatoes peeled and boiled, or pasta or rice cooked. The result is stowed as an item that only the meal slots the base prep serves use.
- **Passage day**: a plan day flagged as underway.
- **Prep offer**: a proposal to replace cooking on passage days with eating from prep sessions cooked before the passage.
- **Portion source**: what a meal slot eats from: an existing portion item, or a planned prep session or planned meal slot whose extra servings will become one.
- **On hand**: the amount of an ingredient in stock at the plan's site, summed over all mapped items as the item's quantity at that site x pack size.
- **Shortfall**: required amount minus on hand, when positive.

### 1.4 Required stowage-mgmt changes

stowage-mgmt 1.4.2 lacks the following. Issues are opened against BoatHacks/signalk-stowage-mgmt after ARCHITECTURE.md is written and before the build starts.

1. In-process API for other plugins, published with `app.emitPropertyValue('signalk-stowage-mgmt.api.v1', api)` on start and retracted with `null` on stop: item search and read (with `expires_at`, placements, site quantities), item create, quantity set (item and placement), expiry set, move, delete, location list, site list. Calls are attributed in the item log with a caller name and no Signal K user.
2. A `transient` flag on items, set at creation. signalk-galley sets it on opened items and portion items.
3. `DELETE /items/:id` moved from admin to Read/Write.
4. No out-of-stock alarm for an item with quantity 0 and no `target_quantity`.

## 2. Provisioning Rules

1. Required amount of ingredient I for a plan = sum over all planned (not cooked, not skipped) recipe slots and prep sessions of `line.amount x servings / recipe.yield`. `servings` is the cooked servings, including extra servings meant as leftovers. Slots that eat from a portion source add no ingredients.
2. Default slot eaten servings = number of crew members on board that day; default cooked servings = eaten servings.
3. On hand is computed live from stowage-mgmt at request time, never cached as truth.
4. Shopping list lines are rounded up to whole packs of the mapping marked preferred for that ingredient; if none is preferred, the largest pack size is used.
5. An ingredient with no mapping is listed in the shopping list in base units with a "not mapped" flag and is treated as zero on hand.
6. A meal slot conflicts with diet constraints when, for any crew member on board that day, the recipe contains an ingredient carrying one of their allergens or breaks one of their diet tags (section 2.1). Conflicts are warnings, not blocks. A recipe that contains an ingredient a crew member on board that day dislikes gets a dislike note on the slot; a note does not mark the slot as conflicting.
7. Deduction on cook: for each ingredient line, the plugin deducts from mapped items, earliest expiry first, until the scaled amount is covered. Opened packs (rule 8) normally expire first and are therefore used first.
8. Opened packs: when deduction leaves part of a pack unused, the plugin decrements the source item by one and creates an opened item in stowage-mgmt holding the remainder. The opened item has quantity 1, a mapping flagged `opened` with pack size = remaining amount, and expiry = cook date + the ingredient's opened shelf life, capped at the source item's own expiry. It is placed in the configured location for the ingredient's opened storage class (e.g. fridge for chilled), or in the source item's placement if none is configured. Opened items are created with stowage-mgmt's `transient` flag. When a later deduction uses an opened item completely, the plugin deletes the item and its mapping; when it uses it partly, the plugin reduces the mapping's pack size.
9. An ingredient without an opened shelf life set has no opened items: a partly used pack counts as one consumed item.
10. Expired opened items are never used. Deduction on cook skips opened items whose expiry is before the cook date. For requirements and the shopping list, the plugin allocates stock to planned slots in date order, and an opened item only covers slots dated on or before its expiry. Expired opened items stay in stowage-mgmt until the user removes them; signalk-galley does not delete them.

11. Leftovers: when a recipe slot is cooked with cooked servings greater than eaten servings, the plugin creates a portion item with quantity = cooked − eaten.
12. Prep sessions: cooking a prep session deducts ingredients by rules 7 to 10 and creates a portion item with quantity = its servings.
13. Portion items are created in stowage-mgmt named `<recipe> (leftovers|prepped) <cook date>`, with expiry = cook date + the recipe's chilled or frozen shelf life (by the storage chosen for that cook; default chilled for leftovers, chosen per prep session), placed in the configured location for that storage class.
14. Eating from a portion source: marking such a slot cooked deducts its eaten servings from the portion item, earliest expiry first if several portion items of the same recipe exist. A portion item reaching zero is deleted. Expired portion items are never used (same as rule 10).
15. Planned portions: a slot may reference a planned prep session or planned recipe slot as its source before that source is cooked. It is valid only if dated after the source's cook day and on or before cook day + shelf life. Allocating more servings than the source will produce is a warning. If the source is skipped, slots referencing it show a conflict warning.
16. Portion suggestions: for every prep session and every recipe slot with extra servings, the planner proposes empty slots within the shelf life, earliest first, until the extra servings are used. Proposals are applied only when the user confirms them.
17. Prep offer: for every run of one or more consecutive passage days in a plan, the planner offers to move cooking out of that run. For each planned recipe slot in the run whose recipe has its own chilled or frozen shelf life, it proposes a prep session on the last non-passage day before the run (a pre-departure day if the run starts on the plan's first day) and changes the slot to eat from it. Storage per slot is chilled if the slot is within the recipe's chilled shelf life of the prep day, otherwise frozen if within its frozen shelf life; otherwise the slot is not proposed. Slots with the same recipe and storage share one prep session with the summed servings. The offer shows galley minutes on passage days before (prep + cook minutes of the slots) and after (reheat minutes). The user accepts it as a whole or per slot; nothing changes without confirmation.

18. Untracked ingredients are skipped by rules 1, 4, 5 and 7 to 10: they add nothing to required amounts and cooking never deducts them. The shopping list shows an untracked ingredient used by any planned recipe slot or prep session, without an amount, when none of its mapped items has stock at the plan's site, or when it has no mapping. Restocking untracked items otherwise follows stowage-mgmt's own target quantities and alerts.

19. Base prep: a tracked ingredient may carry base prep steps: a label (e.g. "peeled and boiled"), active minutes per reference amount (peeling, cutting), cook minutes per batch, and a chilled and a frozen shelf life in days (at least one). A base prep session prepares an amount of that ingredient on a plan day (negative for pre-departure), takes a stock amount from prepared items already in stowage, and serves a list of planned recipe slots. Amounts are always raw amounts in the base unit; recipe lines do not change.
    - Prepared items: a mapping can be flagged prepared: the item holds the ingredient already in its base prep form, bought (boiled potatoes or eggs in a jar, washed and cut salad) or prepared earlier. Its pack size is the amount it replaces in the base unit. Prepared items and base prep items count only for lines of slots a base prep session serves, never for other lines, the shopping list's pack rounding or expiry suggestions.
    - Required amounts (rule 1): a planned base prep session adds its amount, not its stock amount. In a slot it serves, the lines of that ingredient add nothing. A skipped base prep session adds nothing, and the slots it serves count their lines again.
    - Cooking a base prep session deducts its amount by rules 7 to 10 and creates a transient stowage item `<ingredient> (<label>) <cook date>` with quantity 1, expiry = cook date + the shelf life for its storage (chilled or frozen; the config default portion shelf life when the ingredient has none for that storage), placed in the configured location for that storage class. signalk-galley tracks the amount left in it like an opened item (rule 8). Only slots the session serves take from it.
    - Cooking a served slot takes that ingredient from base prep items of its session and prepared items first, earliest expiry first and not after their expiry (rule 10), the rest from other stock by rules 7 to 10. Cooking a served slot while its base prep session is planned with an amount above 0 is refused (409), as for portion sources (rule 15); if the session is skipped, the slot uses other stock. A session with amount 0 (stock only) has nothing to cook.
    - Warnings: a served slot dated before the session's day or after its day + shelf life; served slots needing more than the session's amount + stock amount; with stock known, planned sessions of an ingredient claiming more stock amount (capped at what their planned served slots need) than its prepared items hold at the plan's site.

20. Base prep offer: for each ingredient with base prep steps, the planner takes the planned recipe slots that use it and are not served by a planned or cooked base prep session, in date order. Starting at the earliest, the prep day is that slot's day, or, if that is a passage day, the last non-passage day before its passage run (a pre-departure day if the run starts on the plan's first day). Storage is chilled if the ingredient has a chilled shelf life, otherwise frozen. The group takes every later slot dated on or before prep day + that shelf life; the next group starts at the first slot left over. Prepared items at the plan's site that do not expire before the group's last slot, minus the stock amount of planned sessions of that ingredient, cover groups in date order: a group's stock amount is what they cover, and its amount to prepare is the rest. A group is offered when it has at least two slots, when its prep day is before its first slot's day, or when its stock amount is above 0. When stock covers the whole group, the offer is to skip the prep step and use the stock (a session with amount 0). The offer shows the amount, the stock amount, the galley minutes of the batch (active minutes x amount / reference amount + cook minutes) and of preparing it separately for each slot (the same sum per slot). The user accepts it as a whole or per slot; nothing changes without confirmation.
21. Items counted by mass or volume: when stowage-mgmt's `unit` of a mapped item is g, kg, ml, l, cl or dl (case ignored, also gr, gram, grams, gramm, kilo, ltr, liter, litre) and is a mass unit for an ingredient in g or a volume unit for an ingredient in ml, the mapping's pack size is taken from that unit (g 1, kg 1000, ml 1, cl 10, dl 100, l 1000) instead of the stored one, for on hand, requirements, the shopping list, deduction and expiry suggestions. Opened and base prep mappings are not affected. The shopping list shows such a line as an amount (rounded up to whole item units) instead of a pack count. Deduction from an item counted in g or ml creates no opened item (rule 8); one counted in kg or l creates one only when at least 1 g or 1 ml is left. Any other unit, or a unit of the other kind (an item in g for an ingredient in ml), keeps the stored pack size.
22. Recipes makeable now: a recipe is makeable without shopping when it has no unresolved lines and, for every ingredient on its lines, the stock of the mapped items at the vessel site covers the summed line amounts at the recipe's own yield (rule 21 applies to pack sizes; mappings of base prep and prepared items are left out as in rule 7). Untracked ingredients, and lines without an amount, need a mapped item with stock above 0. Dates, expiry and claims by plans are not considered.

22. Cook now: a recipe can be cooked outside any plan, from its detail page. The user enters servings made and servings eaten now (0 to servings made); servings made minus eaten, rounded, become one portion item named `<recipe> (leftovers) <cook date>` by rules 11 and 13, in the chilled or frozen storage the user picks (default chilled). Ingredients are deducted by rules 7 to 10 at the vessel site, with no base prep serving. Portion items from a cook now have no plan slot or prep session as source. A failed stowage write leaves an unfinished cook that can be resumed (as in ARCHITECTURE.md 2.5).
23. Piece weight: an ingredient counted in g or ml may carry the amount of one piece in its base unit (carrot 80 g). The import line parser uses it for "2 Stück Karotte", "2 pieces carrot" and "2 carrots", which then convert to g; without it such a line stays unresolved. Bundled ingredients carry estimated values, and a release that adds one fills it in for installed ingredients that have none. A mass given for an ingredient counted in ml ("150 g Kochsahne") is read as 1 g = 1 ml, and so is a spoon (EL, TL, tbsp, tsp) of an ingredient counted in g ("2 EL Butter" is 30 g). Lines for plain water ("400 ml Wasser") are dropped on import.

### 2.1 Diet tags

Each ingredient carries food classes: `meat`, `poultry`, `pork`, `fish`, `shellfish` (crustaceans and molluscs), `dairy`, `egg`, `honey`, `alcohol`, `gelatin`. A diet tag is a set of excluded classes.

| Diet tag | Excluded classes |
|---|---|
| vegetarian | meat, poultry, pork, fish, shellfish, gelatin |
| vegan | vegetarian's classes plus dairy, egg, honey |
| pescatarian | meat, poultry, pork, gelatin |

Diet tags added in config are a name plus excluded classes.

### 2.2 Item slots

1. An item slot holds one or more stowage-mgmt items, each at most once, each with a quantity in whole stowage units (stowage-mgmt counts whole units). Portion items are not accepted; a slot eats portions through a portion source.
2. Requirements: a planned item slot needs its quantities of those items, not of any ingredient. Planned item slots take their items' stock at the plan's site first; ingredient requirements (rules 2.1 and 2.10) are covered from what is left of those items.
3. Shopping list: an item with a shortfall is listed by item name with the missing number of stowage units, under the category of an ingredient the item is mapped to, otherwise under "other". Rule 2.4 does not apply.
4. Eating: marking an item slot cooked deducts each quantity from the item at the plan's site. When less is in stock than planned, the plugin deducts what is there and reports the difference as a warning; the slot is still cooked. An item reaching zero is deleted if it is transient.
5. Diet conflicts (rule 2.6) are checked against the ingredients the slot's items are mapped to. An item without a mapping is not checked.
6. Portion suggestions (rule 2.16) and the prep offer (rule 2.17) leave item slots alone; an item slot adds no galley minutes.

## 3. Lifecycle

### 3.1 Plan

`draft` → `active` → `archived`. Only one plan is `active` at a time: activating a plan while another is active is refused (409). Shopping lists and expiry suggestions default to the active plan. Shortening a plan's days or removing a meal from its meal list deletes the slots there, cooked ones included.

### 3.2 Meal slot

`empty` → `planned` (recipe, portion source or items assigned) → `cooked` (stock deducted or portions eaten) or `skipped`. `cooked` is final; there is no undo. A `skipped` slot becomes `planned` again when a recipe, portion source or items are assigned. A `planned` or `skipped` slot can be moved to another day and meal; if that slot is not empty, the two swap places. Cooked slots and slots with a cook in progress are not moved (409). Leftover sources and base prep sessions follow the moved slot, so a slot that eats from it keeps eating from it.

### 3.3 Prep session

`planned` → `cooked` (ingredients deducted, portion item created) or `skipped`. `cooked` is final. A `skipped` prep session can be planned again.

A base prep session has the same states: `planned` → `cooked` (amount deducted, base prep item created) or `skipped`. `cooked` is final. A `skipped` session can be planned again. Assigning a different recipe to a served slot removes it from the session.

### 3.5 Repeating a plan

Any plan, archived ones included, can be repeated into a new `draft` plan with a new name and start date. The user chooses which of three parts to copy: meals, prep, crew. The new plan always gets the source plan's number of days, meal list, site and passage flags. Nothing is copied in a cooked or skipped state, and stock is read anew for requirements and the shopping list.

1. Meals: every slot with a recipe, items or a portion source is copied as `planned`, with the same planned servings, eaten servings, leftover storage and item quantities. A slot eating leftovers of another slot eats from the copy of that slot. A slot eating from a prep session eats from the copied session when prep is copied; otherwise it gets the session's recipe, cooking its eaten servings at that meal. A slot eating a portion item from stock gets the portion's recipe the same way; when the recipe is unknown, the slot stays empty.
2. Prep: prep sessions and base prep sessions are copied as `planned` on the same days with the same recipe or ingredient, servings or amount and storage class. A base prep session's stock amount is added to its amount, and it serves the copies of the slots it served when meals are copied.
3. Crew: each day keeps the crew on board of the source day. Without it, every day gets the crew members the user picks, by default all of them. Diet tags, allergens and dislikes belong to the crew member and are not part of the plan.

### 3.4 Deleting records in use

Deleting an ingredient that recipe lines, mappings or base prep sessions use, a recipe that slots or prep sessions use, or a crew member who is on board in a plan is refused (409), naming what still uses it.

## 4. Data Model

- **Ingredient**: id, name, category, untracked flag, base unit, storage class (ambient, chilled, frozen), opened shelf life in days (optional), opened storage class (optional), piece weight (optional, rule 2.23), allergens[], food classes[] (section 2.1), base prep steps (optional, rule 2.19: label, reference amount, active minutes, cook minutes, chilled shelf life, frozen shelf life).
- **Mapping**: ingredient id, stowage item id, pack size (in the ingredient's base unit), preferred flag, opened flag, prepared flag (rule 2.19), source mapping id (for opened mappings).
- **Recipe**: id, name, provenance, yield, prep/cook minutes, steps (text), heavy-weather flag, favourite flag, rating (1 to 5, optional), last cooked date (set when a cook completes, read-only), tags[] (free text), source URL, ingredient lines (ingredient id, amount in base unit, note; for an untracked ingredient the amount is optional and the note holds text such as "to taste"), reheat minutes (optional; config default applies when empty), chilled shelf life in days, frozen shelf life in days (both optional; config defaults apply when empty). "Needs fridge/freezer" is derived: true if any ingredient has storage class chilled or frozen.
- **Crew member**: id, name, diet tags[], allergens[], dislikes[] (catalog ingredient ids). Diet tags and allergens come from fixed lists (section 9). Deleting an ingredient removes it from every crew member's dislikes.
- **Recipe provenance**: source (own, imported URL, imported file, starter set), license, attribution, AI-generated flag.
- **Plan**: id, name, stowage-mgmt site id (default: the vessel site), start date, days, state, meals (ordered list of name and optional time of day, copied from the config default when the plan is created), crew-on-board per day, passage flag per day. On hand, deduction, opened items and portion items all use this site.
- **Meal slot**: plan id, day index, meal id, state, and one of (recipe id, cooked servings, eaten servings, leftover storage class), (portion source: portion item id, prep session id or meal slot id; eaten servings) or (items: stowage item id, item name as last read from stowage-mgmt, quantity in stowage units).
- **Prep session**: plan id, day index (negative for pre-departure), recipe id, servings, storage class (chilled or frozen), state.
- **Base prep session**: plan id, day index (negative for pre-departure), ingredient id, amount to prepare and stock amount (base unit), storage class (chilled or frozen), state, served slot ids.
- **Portion record**: stowage item id, recipe id, created by (prep session or meal slot), storage class, cook date.

## 5. Sources / Inputs

- **stowage-mgmt in-process API**: item search, item quantities per site, expiry dates, item create, quantity writes, delete. If stowage-mgmt is not installed or not started, recipes, plans and ingredient totals still work; on-hand shows as unknown, the shopping list lists full required amounts, and cook deduction is refused with an error.
- **signalk-checklist** (optional): the shopping list export creates a new list there through its REST import route, `POST /plugins/signalk-checklist/lists/import`. Each export creates another list; galley does not update or delete lists it exported.
- **Recipe import**: URL (server fetches the page and parses schema.org `Recipe` JSON-LD), Mealie export, Tandoor export, signalk-galley's own JSON export. Imported ingredient lines that can't be matched to a catalog ingredient are kept as unresolved text for the user to map; a recipe with unresolved lines can be planned, and its requirements warn that those lines are not counted. The line parser understands English and German: the bundled ingredients carry German aliases, and German units (Stück, EL, Esslöffel, TL, Teelöffel, Zehe, Prise, Bund) are recognised. A page that lists ingredient amounts for several serving counts (hellofresh.de gives 2, 3 and 4 in its page data) is imported with the largest count as the yield, and each ingredient's amount is its median amount per serving times that count, because package sizes make the page's amounts uneven (150, 200 and 300 g cream for 2, 3 and 4). That amount is rounded: pieces to the nearest half, amounts of 10 and more to whole numbers, smaller ones to one decimal. A line naming two ingredients with "/" ("10 g Dill/Petersilie") becomes one line per ingredient, sharing the amount. An ingredient name is matched in full, including text after a comma ("Weißer Reis, vorgekocht"), before the part in front of the comma. Planned servings scale every recipe linearly (servings divided by yield). In URL imports, bracketed scaled amounts such as "[3 EL | 4 EL]" and the escape "\\*" are removed from the steps, as on hellofresh.de, and so is a "*" right after a word ("Öl*").
- **Bundled starter set**: recipes plus their ingredient catalog entries, without mappings. Recipes are written from scratch for the plugin and licensed with it; no third-party collection is bundled. Recipes written with AI assistance carry the AI-generated flag.
- **Bundled ingredient catalog**: the ingredients the starter recipes use, extracted from the Open Food Facts ingredients taxonomy (its `allergens` and vegan/vegetarian properties) and hand-checked, with food classes added by hand. Base prep steps are added by hand for potatoes, pasta and rice. Shipped as a separate data file under ODbL 1.0 with Open Food Facts attribution, independent of the plugin code's license. Ingredients the user creates get their flags entered by the user.

## 6. API Specification

### 6.1 REST API

Base path `/plugins/signalk-galley/api`. Errors are flat `{error: "..."}`, matching stowage-mgmt. `openApi.json` documents every route with request and response schemas and an `operationId`, so an LLM or another client can build a plan through the API alone; its description lists the calls in planning order.

- `GET/POST /ingredients`, `GET/PUT/DELETE /ingredients/:id`
- `GET/POST /ingredients/:id/mappings`, `PUT/DELETE /mappings/:id`
- `GET /recipes?q=&tag=&heavyWeather=&noFridge=&makeable=&crew=&excludeConflicts=`, `POST /recipes`. `crew` (comma-separated crew ids) adds each recipe's allergen, diet and dislike conflicts for those crew members; `excludeConflicts=true` leaves out recipes with an allergen or diet conflict, `makeable=true` leaves out recipes stock does not cover (rule 22; 409 without stowage-mgmt), `GET/PUT/DELETE /recipes/:id`
- `POST /import/url` `{url}`, `POST /import/file` (raw body, format auto-detected), `GET /export`
- `GET/POST /crew`, `PUT/DELETE /crew/:id`
- `GET/POST /plans`, `GET/PUT/DELETE /plans/:id`
- `POST /plans/:id/repeat` `{name, startDate, include: ["meals", "prep", "crew"], crew}` new draft plan from this one (section 3.5); `crew` lists the crew on board every day when `include` leaves out crew
- `PUT /plans/:id/slots/:day/:meal` `{recipeId, servings, eaten, leftoverStorage}` or `{portionSource: {itemId | prepId | slotId}, eaten}` or `{items: [{itemId, quantity}]}`
- `POST /plans/:id/slots/move` `{from: {day, meal}, to: {day, meal}}` moves a planned slot, or swaps it with the planned slot at `to`; answered with the plan view and its warnings
- `PUT /plans/:id/slots` `{slots: [{day, meal, ...}]}` several slots with the same bodies, all or none, answered with the plan view and its warnings
- `GET/POST /plans/:id/prep`, `PUT/DELETE /plans/:id/prep/:prepId`, `POST /plans/:id/prep/:prepId/cook`, `POST .../skip`
- `GET/POST /plans/:id/base-prep` `{day, ingredientId, amount, stockAmount, storage, slotIds}`, `PUT/DELETE /plans/:id/base-prep/:basePrepId`, `POST .../cook`, `POST .../skip`
- `GET /plans/:id/base-prep-offer`, `POST /plans/:id/base-prep-offer/apply` `{uses: [{day, meal, ingredientId}]}`
- `GET /plans/:id/portion-suggestions`, `POST /plans/:id/portion-suggestions/apply` `{suggestionIds}`
- `GET /plans/:id/prep-offer`, `POST /plans/:id/prep-offer/apply` `{slots: [{day, meal}]}`
- `GET /portions` portion items currently in stock, with recipe, servings left and expiry
- `POST /plans/:id/slots/:day/:meal/cook`, `POST .../skip`
- `POST /recipes/:id/cook` `{servings, eaten, leftoverStorage}` cook now (rule 2.22); `GET /cook-now/pending` unfinished cook-now cooks, `POST /cook-now/:journalId/resume`
- `GET /plans/:id/requirements` per ingredient: required, on hand, shortfall
- `GET /plans/:id/shopping-list`, `GET /plans/:id/shopping-list.txt` (plain text for printing or sharing), `GET /plans/:id/shopping-list.checklist.json` (list document for signalk-checklist's import: one section per category, one unchecked item per line)
- `GET /stock?siteId=` on hand per mapped ingredient in its base unit, with the items and their expiry, at `siteId`, the active plan's site or the vessel site
- `GET /suggestions/expiring` recipes ranked by how much soon-expiring stock they use, each ingredient judged by its category's window

### 6.2 Events

None in MVP.

## 7. User Interface

Webapp tabs: Recipes (the recipe page has a step-by-step view at `#/recipes/<id>/steps`: the ingredients first, then one page per line of the recipe's steps, a numbered index on top, Back and Next buttons and the arrow keys to move, the page in the URL; a servings control that scales the ingredient amounts (the count is in the URL, amounts written inside step text are not scaled); a time in a step ("10 Min.", "1,5 Std.") starts a countdown timer when tapped, several can run, each beeps when done; the screen is kept awake with the Wake Lock API where the browser has it. The recipe page has a favourite toggle and a 1 to 5 rating, and the list can show favourites only and Cook now: servings made and eaten now, the rest stored), Ingredients (with mappings), Crew, Plan (day x meal grid with conflict and cooked markers, a planning mode with a filterable list of recipe and leftover chips (leftovers of slots, prep sessions, portions in stock) that are dragged onto empty slots; planned slots are dragged onto other slots to move or swap them (on touch screens a planned slot is picked up with a long press and dropped the same way; tapping a chip fills the selected empty slot); recipe chips list favourites first with the days since the last cook, and a cook within 7 days is marked as a recent repeat, a slot editor that assigns a recipe, a portion source or stowage items found by search, a prep row per day including pre-departure days, and portion suggestions to confirm; passage days marked per day (the day editor can apply the changed crew and passage flag to the next N days or to all following days), with the prep offer shown above the grid when rule 2.17 applies and the base prep offer when rule 2.20 does; base prep sessions appear in the prep row; a Repeat action asks for name, start date and which of meals, prep and crew to copy, with a crew picker when crew is not copied), Portions (cooked food in stock), Shopping list (view, print, copy as text, export to signalk-checklist as a new list; it never changes stowage-mgmt). Visual style and constraints follow the BoatHacks signalk-visuals skill: dark console look in day and night (`environment.mode`) with a per-browser light mode for daytime, buildless, Chromium 69 for MFD use, vendored dependencies, 48 px touch targets on phones, light print stylesheet for the shopping list.

### 7.1 Dates

The current date for cooking, expiry checks and "today" in the plan is the ship's local date from `environment.time.timezoneOffset`, or the UTC date when that path is absent.

## 8. Persistence

Recipes, ingredients, mappings, crew, plans and slots survive restarts. Stock quantities are never persisted in signalk-galley.

## 9. Configuration

- ingredient categories (default: dairy, meat and fish, fresh produce, bread and baked goods, dry goods, canned and jarred, frozen, spices and condiments, drinks, other), each with an optional expiry suggestion window in days; categories without one use the global window (default 14, matching stowage-mgmt's Expiring tab)
- default meals for new plans (default: breakfast, lunch, snack, dinner, night snack; no times)
- diet tag list (default: the three tags of section 2.1) and allergen list (default: the 14 allergens of Regulation (EU) No 1169/2011 Annex II); users can add entries, not remove defaults that are in use
- stowage location per site and storage class (ambient, chilled, frozen), used for opened items and portion items
- default portion shelf life (default 3 days chilled, 90 days frozen)
- default reheat minutes (default 10)

## 10. MVP Scope

### 10.1 MVP Features

All items chosen in the brainstorm: manual recipe entry, URL import, Mealie/Tandoor/JSON import, bundled starter set, ingredient catalog with 1:n mappings and pack sizes, crew with diet constraints, plan grid with per-plan meals, shopping list (print/text), deduction on cook, opened packs, expiry suggestions, fridge and heavy-weather filters, leftovers (extra servings at a meal), meal prep sessions including pre-departure prep, portion suggestions, prep offer for passages, base prep of single ingredients with its offer.

### 10.2 Post-MVP / Deferred

- Passage length from the active SignalK route/ETA: not chosen for MVP.
- Fresh water and cooking energy per recipe: not chosen for MVP.
- Regional ingredient availability: deferred by decision; to be filed as a post-MVP issue once BoatHacks/signalk-galley exists. Choices already made: availability derived from Open Food Facts product countries (product counts per ingredient per country; untested for fresh produce), and an ingredient unavailable in the plan's region shows a warning on shopping list lines and on recipes that need it bought. Still open: where the plan's region comes from (chosen per plan, or vessel position).
- Automatic plan generation (filling empty slots): needs the manual planner first.
- Reserve margin (extra days of food on top of the plan): deferred by decision; open whether it counts days or a percentage and whether it covers chilled and frozen food.
- Freezer capacity: deferred by decision. Until then the prep offer can propose more frozen portions than fit.
- Shopping list check-off that stows bought items in stowage-mgmt: rejected for MVP; the list is view/print only.

## 11. References

- signalk-stowage-mgmt: https://github.com/BoatHacks/signalk-stowage-mgmt
- signalk-server PropertyValues: `packages/server-api/src/propertyvalues.ts` in https://github.com/SignalK/signalk-server
- Open Food Facts ingredients taxonomy: `taxonomies/ingredients.txt` in https://github.com/openfoodfacts/openfoodfacts-server
- schema.org Recipe: https://schema.org/Recipe
- Mealie: https://github.com/mealie-recipes/mealie
- Tandoor: https://github.com/TandoorRecipes/recipes

## 12. Design Decisions

- **Separate plugin, not a stowage-mgmt feature.** Keeps stowage-mgmt focused on inventory and reuses the external-consumer pattern already used by maintenance-tracker. Rejected: tables inside stowage-mgmt's DB.
- **Ingredient catalog between recipes and items.** A recipe referencing "canned tomatoes" keeps working when one brand runs out or a new one is stowed. Rejected: recipes referencing items directly.
- **Pack size on the mapping, not on the stowage item.** No schema change to stowage-mgmt needed, and the same item could serve two ingredients with different units. Rejected: adding content size to stowage-mgmt items.
- **Needs-fridge derived from ingredients.** Avoids a manual flag drifting from the ingredient list.
- **Expiry per stowage item, not per placement.** stowage-mgmt 1.4.2 has one `expires_at` per item; per-batch expiry is on its ROADMAP for v2.0.0. Earliest-expiry-first deduction therefore works across items.
- **Missing stowage-mgmt features are added to stowage-mgmt** (section 1.4), released before signalk-galley depends on them. Rejected: signalk-galley shipping read-only until the API exists.
- **In-process API instead of HTTP, handed over through PropertyValues.** No Signal K token or user session is needed when security is enabled. signalk-server 2.38.0 gives each plugin a shallow copy of `app` (`src/interfaces/plugins.ts`, `_.assign({}, app, ...)`), so an object one plugin sets on its `app` is invisible to others; PropertyValues is the documented channel for passing values, including functions, between plugins. Rejected: the shared `app.pluginsMap` reference (internal, marked for removal by a TODO in `src/index.ts`). Rejected: same-origin calls from the galley webapp (permissions depend on who is logged in), backend HTTP with a configured device token.
- **Empty transient items are deleted, and quantity 0 without a target raises no alarm.** All three stowage-mgmt changes in section 1.4 (items 2 to 4) were chosen together.
- **Absolute quantity writes, race accepted.** A concurrent stowage-mgmt edit between galley's read and write is lost. Rejected: a relative consume route.
- **Site per plan.** A plan provisions from one stowage-mgmt site, default the vessel site. Rejected: vessel site only; using other sites as sources on the shopping list.
- **No undo for cooked meals.** Dropped as not useful. Rejected: reversing entries in stowage-mgmt's item log.
- **Fixed diet and allergen lists, extendable in config.** Exact-match conflict checks need a shared vocabulary between crew and ingredients. Rejected: free tags.
- **Starter recipes are own recipes only.** Rejected: USDA MyPlate Kitchen, Wikibooks Cookbook (CC BY-SA 4.0 would force share-alike on the recipe file), pre-1929 public-domain cookbooks.
- **EUPL-1.2 for the code.** Vendored libraries must be EUPL-1.2-compatible (signalk-visuals); the ODbL catalog file keeps its own licence.
- **Light mode in addition to the dark console look.** A per-browser appearance setting; a deviation from signalk-visuals, which keeps the screen dark in both modes, because a dark screen is not always wanted in the galley. At night (`environment.mode`) the night palette applies regardless.
- **Buildless Preact for the webapp.** A deviation from the signalk-visuals guideline default (vanilla custom elements), taken under its exception for form- and table-heavy apps.
- **AI-generated recipes are marked.** The recipe's AI-generated flag is shown in the UI and kept in exports.
- **Portions as stowage items.** Leftovers and prepped food appear in stowage-mgmt's Expiring tab and floorplan like any stowed item, using the same mechanism as opened packs. Rejected: tracking cooked food only inside signalk-galley.
- **Ingredient catalog from Open Food Facts under ODbL.** Their taxonomy already has allergen and vegan/vegetarian properties. ODbL's share-alike applies to the catalog data file only. Rejected: writing the catalog ourselves.
- **Diet tags as excluded food classes.** Pescatarian allows fish and shellfish, excludes meat and poultry.
- **No halal or kosher tags.** Both depend on sourcing and certification that an ingredient catalog can't check, and kosher needs a meat-with-dairy rule on the whole recipe. Users can still add tags in config as excluded classes (e.g. `pork`, `alcohol`).
- **Spices and flavorings are untracked, flagged on the ingredient.** Pepper is untracked in every recipe; the shopping list only flags it when out of stock. Rejected: tracking teaspoons and pinches; ignoring untracked ingredients entirely; a per-recipe-line flag.
- **Prep offer only uses recipes with their own shelf life.** The config default shelf life is a fallback for leftovers, not a statement that a dish keeps; a recipe without its own value (e.g. a salad) is never proposed for prep. Rejected: applying the config defaults to every recipe.
- **Each plan sees all stock at its site.** Two overlapping plans can both count the same tins. Rejected: earlier-dated plans reserving stock first.
- **Meals defined per plan.** Copied from a global default so a watch-schedule passage and a harbour week can have different meals. Rejected: one global meal list.
- **Expiry suggestion window per ingredient category.** Dairy spoils faster than dry legumes or noodles. Rejected: one global window.
- **Base prep belongs to the ingredient.** Tobi asked (2026-12-19) for recurring single ingredients such as boiled potatoes or pasta to be considered for meal prep, with time for peeling, cutting and boiling. The steps sit on the catalog ingredient, recipe lines keep raw amounts, so the shopping list and imports are unchanged. Bought prepared food (boiled potatoes in jars, cut salad) is a prepared mapping of the same ingredient, and the offer skips the prep step when it covers the meals (Tobi, 2026-12-19). Rejected: sub-recipes (a "boiled potatoes" recipe used as a line in other recipes), which touch import, requirements and cooking throughout; a time hint without stock tracking.
- **Prep offer for any passage run.** Offered even for a single passage day. Rejected: a minimum run length.
- **Passage days are flagged by hand.** Deriving them from the active SignalK route stays deferred (section 10.2).
- **Portion suggestions need confirmation.** Rejected: auto-filling empty slots.
- **Opened packs as separate stowage items.** The remainder of an opened tin gets its own item with a shorter expiry, so stowage-mgmt's Expiring tab and earliest-expiry-first deduction handle it without new logic. Rejected: counting a partly used pack as consumed (undercounts stock); tracking open packs only inside signalk-galley (stowage-mgmt would not show them).
