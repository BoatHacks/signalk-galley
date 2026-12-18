# Attribution

`data/ingredients.odbl.json` is a database derived from the Open Food Facts ingredients taxonomy and is licensed under the [Open Database License (ODbL) 1.0](LICENSE-ODbL.txt). The rest of signalk-galley is licensed under EUPL-1.2.

Contains information from [Open Food Facts](https://world.openfoodfacts.org/), which is made available here under the Open Database License (ODbL).

- Source: `taxonomies/food/ingredients.txt` in [openfoodfacts/openfoodfacts-server](https://github.com/openfoodfacts/openfoodfacts-server), commit `953f42d056561aa0e645ef0e816d4ed57dc75939`.
- Taken from it: English names (id and aliases), `allergens`, `vegan` and `vegetarian` properties, inherited from parent entries where the entry has none.
- Added by hand in `scripts/catalog-source.json`: display name, category, base unit, storage class, untracked flag, opened shelf life and storage class, food classes, and allergens the taxonomy leaves out (gluten on pasta, rolled oats, bread and soy sauce).
- Built with `node scripts/extract-off-ingredients.js <ingredients.txt>`.

Ingredients a user creates or edits in the plugin are their own data.
