// Cook now (SPEC 2.22): a recipe cooked outside any plan is journalled with
// target_kind 'recipe' and the recipe id as target_id. SQLite cannot change a
// CHECK constraint, so cook_journal and its entries are rebuilt as in 003.
module.exports = {
  version: 5,
  up (db) {
    db.exec(`
      CREATE TABLE cook_journal_new (
        id TEXT PRIMARY KEY,
        target_kind TEXT NOT NULL CHECK (target_kind IN ('slot', 'prep', 'basePrep', 'recipe')),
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
  }
}
