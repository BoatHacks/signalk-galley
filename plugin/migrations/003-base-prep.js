// Base prep (SPEC 2.19, 2.20): base prep steps on ingredients, base prep
// sessions with the slots they serve, the base prep item and prepared item
// markers on mappings,
// and cook_journal rebuilt so target_kind accepts 'basePrep'.
const BUNDLED = [
  // [id, label, reference amount, active minutes, cook minutes, chilled days, frozen days]
  ['off:en:potato', 'peeled and boiled', 1000, 15, 25, 3, null],
  ['off:en:pasta', 'cooked', 500, 2, 12, 3, null],
  ['off:en:rice', 'cooked', 500, 2, 20, 1, null]
]

module.exports = {
  version: 3,
  BUNDLED,
  up (db) {
    db.exec(`
      ALTER TABLE ingredients ADD COLUMN base_prep_label TEXT;
      ALTER TABLE ingredients ADD COLUMN base_prep_ref_amount REAL CHECK (base_prep_ref_amount IS NULL OR base_prep_ref_amount > 0);
      ALTER TABLE ingredients ADD COLUMN base_prep_active_minutes INTEGER CHECK (base_prep_active_minutes IS NULL OR base_prep_active_minutes >= 0);
      ALTER TABLE ingredients ADD COLUMN base_prep_cook_minutes INTEGER CHECK (base_prep_cook_minutes IS NULL OR base_prep_cook_minutes >= 0);
      ALTER TABLE ingredients ADD COLUMN base_prep_chilled_days INTEGER CHECK (base_prep_chilled_days IS NULL OR base_prep_chilled_days >= 0);
      ALTER TABLE ingredients ADD COLUMN base_prep_frozen_days INTEGER CHECK (base_prep_frozen_days IS NULL OR base_prep_frozen_days >= 0);

      ALTER TABLE mappings ADD COLUMN base_prep_id TEXT;
      ALTER TABLE mappings ADD COLUMN prepared INTEGER NOT NULL DEFAULT 0 CHECK (prepared IN (0, 1));

      CREATE TABLE base_prep (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        day INTEGER NOT NULL,
        ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
        amount REAL NOT NULL CHECK (amount >= 0),
        stock_amount REAL NOT NULL DEFAULT 0 CHECK (stock_amount >= 0),
        storage TEXT NOT NULL CHECK (storage IN ('chilled', 'frozen')),
        state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned', 'cooking', 'cooked', 'skipped')),
        cooked_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE base_prep_slots (
        base_prep_id TEXT NOT NULL REFERENCES base_prep(id) ON DELETE CASCADE,
        slot_id TEXT NOT NULL REFERENCES slots(id) ON DELETE CASCADE,
        PRIMARY KEY (base_prep_id, slot_id)
      );

      CREATE INDEX idx_base_prep_plan ON base_prep(plan_id);
      CREATE INDEX idx_base_prep_ingredient ON base_prep(ingredient_id);
      CREATE INDEX idx_base_prep_slots_slot ON base_prep_slots(slot_id);
      CREATE INDEX idx_mappings_base_prep ON mappings(base_prep_id);

      CREATE TABLE cook_journal_new (
        id TEXT PRIMARY KEY,
        target_kind TEXT NOT NULL CHECK (target_kind IN ('slot', 'prep', 'basePrep')),
        target_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'complete')),
        cook_date TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE cook_journal_entries_new (
        journal_id TEXT NOT NULL REFERENCES cook_journal_new(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        action TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
        PRIMARY KEY (journal_id, seq)
      );
      INSERT INTO cook_journal_new SELECT id, target_kind, target_id, status, cook_date, created_at FROM cook_journal;
      INSERT INTO cook_journal_entries_new SELECT journal_id, seq, action, payload, status FROM cook_journal_entries;
      DROP TABLE cook_journal_entries;
      DROP TABLE cook_journal;
      ALTER TABLE cook_journal_new RENAME TO cook_journal;
      ALTER TABLE cook_journal_entries_new RENAME TO cook_journal_entries;
      CREATE INDEX idx_cook_journal_target ON cook_journal(target_kind, target_id);
    `)
    const upd = db.prepare(`UPDATE ingredients SET base_prep_label = ?, base_prep_ref_amount = ?, base_prep_active_minutes = ?,
      base_prep_cook_minutes = ?, base_prep_chilled_days = ?, base_prep_frozen_days = ?
      WHERE id = ? AND base_prep_label IS NULL`)
    for (const [id, label, ref, active, cook, chilled, frozen] of BUNDLED) upd.run(label, ref, active, cook, chilled, frozen, id)
  }
}
