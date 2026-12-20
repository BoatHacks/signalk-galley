// Recipe favourite flag, rating (1 to 5) and the date of the last cook
// (SPEC 4). last_cooked_at is set when a cook completes.
module.exports = {
  version: 7,
  up (db) {
    db.exec(`
      ALTER TABLE recipes ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0 CHECK (favourite IN (0, 1));
      ALTER TABLE recipes ADD COLUMN rating INTEGER CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5));
      ALTER TABLE recipes ADD COLUMN last_cooked_at TEXT;
    `)
  }
}
