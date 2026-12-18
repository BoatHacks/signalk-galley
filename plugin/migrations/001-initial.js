// Tables follow SPEC.md section 4 (ARCHITECTURE.md 3). Amounts are REAL in the
// ingredient's base unit; dates are ISO 8601 strings; day indices are relative
// to the plan's start date, negative for pre-departure prep sessions.
module.exports = {
  version: 1,
  up (db) {
    db.exec(`
      CREATE TABLE ingredients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'other',
        untracked INTEGER NOT NULL DEFAULT 0 CHECK (untracked IN (0, 1)),
        base_unit TEXT NOT NULL CHECK (base_unit IN ('g', 'ml', 'pc')),
        storage_class TEXT NOT NULL DEFAULT 'ambient' CHECK (storage_class IN ('ambient', 'chilled', 'frozen')),
        opened_shelf_life_days INTEGER CHECK (opened_shelf_life_days IS NULL OR opened_shelf_life_days >= 0),
        opened_storage_class TEXT CHECK (opened_storage_class IS NULL OR opened_storage_class IN ('ambient', 'chilled', 'frozen')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE ingredient_aliases (
        ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
        alias TEXT NOT NULL,
        PRIMARY KEY (ingredient_id, alias)
      );

      CREATE TABLE ingredient_allergens (
        ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
        allergen TEXT NOT NULL,
        PRIMARY KEY (ingredient_id, allergen)
      );

      CREATE TABLE ingredient_classes (
        ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
        food_class TEXT NOT NULL,
        PRIMARY KEY (ingredient_id, food_class)
      );

      CREATE TABLE mappings (
        id TEXT PRIMARY KEY,
        ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
        item_id TEXT NOT NULL,
        pack_size REAL NOT NULL CHECK (pack_size > 0),
        preferred INTEGER NOT NULL DEFAULT 0 CHECK (preferred IN (0, 1)),
        opened INTEGER NOT NULL DEFAULT 0 CHECK (opened IN (0, 1)),
        source_mapping_id TEXT REFERENCES mappings(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE recipes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        yield REAL NOT NULL CHECK (yield > 0),
        prep_minutes INTEGER,
        cook_minutes INTEGER,
        reheat_minutes INTEGER,
        chilled_shelf_life_days INTEGER,
        frozen_shelf_life_days INTEGER,
        steps TEXT NOT NULL DEFAULT '',
        heavy_weather INTEGER NOT NULL DEFAULT 0 CHECK (heavy_weather IN (0, 1)),
        source_url TEXT,
        provenance_source TEXT NOT NULL DEFAULT 'own' CHECK (provenance_source IN ('own', 'imported_url', 'imported_file', 'starter')),
        license TEXT,
        attribution TEXT,
        ai_generated INTEGER NOT NULL DEFAULT 0 CHECK (ai_generated IN (0, 1)),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE recipe_lines (
        id TEXT PRIMARY KEY,
        recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
        amount REAL CHECK (amount IS NULL OR amount >= 0),
        note TEXT
      );

      CREATE TABLE recipe_unresolved_lines (
        id TEXT PRIMARY KEY,
        recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        text TEXT NOT NULL
      );

      CREATE TABLE recipe_tags (
        recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
        tag TEXT NOT NULL,
        PRIMARY KEY (recipe_id, tag)
      );

      CREATE TABLE crew (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE crew_diet_tags (
        crew_id TEXT NOT NULL REFERENCES crew(id) ON DELETE CASCADE,
        diet_tag TEXT NOT NULL,
        PRIMARY KEY (crew_id, diet_tag)
      );

      CREATE TABLE crew_allergens (
        crew_id TEXT NOT NULL REFERENCES crew(id) ON DELETE CASCADE,
        allergen TEXT NOT NULL,
        PRIMARY KEY (crew_id, allergen)
      );

      CREATE TABLE plans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        site_id TEXT,
        start_date TEXT NOT NULL,
        days INTEGER NOT NULL CHECK (days > 0),
        state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'active', 'archived')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE UNIQUE INDEX idx_plans_one_active ON plans(state) WHERE state = 'active';

      CREATE TABLE plan_meals (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        name TEXT NOT NULL,
        time TEXT
      );

      CREATE TABLE plan_days (
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        day INTEGER NOT NULL,
        passage INTEGER NOT NULL DEFAULT 0 CHECK (passage IN (0, 1)),
        PRIMARY KEY (plan_id, day)
      );

      CREATE TABLE plan_day_crew (
        plan_id TEXT NOT NULL,
        day INTEGER NOT NULL,
        crew_id TEXT NOT NULL REFERENCES crew(id) ON DELETE CASCADE,
        PRIMARY KEY (plan_id, day, crew_id),
        FOREIGN KEY (plan_id, day) REFERENCES plan_days(plan_id, day) ON DELETE CASCADE
      );

      CREATE TABLE prep_sessions (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        day INTEGER NOT NULL,
        recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
        servings REAL NOT NULL CHECK (servings > 0),
        storage TEXT NOT NULL CHECK (storage IN ('chilled', 'frozen')),
        state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'cooking', 'cooked', 'skipped')),
        cooked_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE slots (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        day INTEGER NOT NULL,
        meal_id TEXT NOT NULL REFERENCES plan_meals(id) ON DELETE CASCADE,
        state TEXT NOT NULL DEFAULT 'empty' CHECK (state IN ('empty', 'planned', 'cooking', 'cooked', 'skipped')),
        recipe_id TEXT REFERENCES recipes(id) ON DELETE RESTRICT,
        cooked_servings REAL CHECK (cooked_servings IS NULL OR cooked_servings >= 0),
        eaten_servings REAL CHECK (eaten_servings IS NULL OR eaten_servings >= 0),
        leftover_storage TEXT CHECK (leftover_storage IS NULL OR leftover_storage IN ('chilled', 'frozen')),
        source_item_id TEXT,
        source_prep_id TEXT REFERENCES prep_sessions(id) ON DELETE SET NULL,
        source_slot_id TEXT REFERENCES slots(id) ON DELETE SET NULL,
        cooked_at TEXT,
        UNIQUE (plan_id, day, meal_id),
        CHECK (
          (recipe_id IS NULL) OR
          (source_item_id IS NULL AND source_prep_id IS NULL AND source_slot_id IS NULL)
        )
      );

      CREATE TABLE portions (
        item_id TEXT PRIMARY KEY,
        recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
        recipe_name TEXT NOT NULL,
        created_by_prep_id TEXT REFERENCES prep_sessions(id) ON DELETE SET NULL,
        created_by_slot_id TEXT REFERENCES slots(id) ON DELETE SET NULL,
        storage TEXT NOT NULL CHECK (storage IN ('chilled', 'frozen')),
        cook_date TEXT NOT NULL
      );

      CREATE TABLE cook_journal (
        id TEXT PRIMARY KEY,
        target_kind TEXT NOT NULL CHECK (target_kind IN ('slot', 'prep')),
        target_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete')),
        cook_date TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE cook_journal_entries (
        journal_id TEXT NOT NULL REFERENCES cook_journal(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        action TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
        PRIMARY KEY (journal_id, seq)
      );

      CREATE INDEX idx_mappings_ingredient ON mappings(ingredient_id);
      CREATE INDEX idx_mappings_item ON mappings(item_id);
      CREATE INDEX idx_recipe_lines_recipe ON recipe_lines(recipe_id);
      CREATE INDEX idx_recipe_lines_ingredient ON recipe_lines(ingredient_id);
      CREATE INDEX idx_recipe_tags_tag ON recipe_tags(tag);
      CREATE INDEX idx_slots_plan ON slots(plan_id);
      CREATE INDEX idx_prep_plan ON prep_sessions(plan_id);
      CREATE INDEX idx_cook_journal_target ON cook_journal(target_kind, target_id);
    `)
  }
}
