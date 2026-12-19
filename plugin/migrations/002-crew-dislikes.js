// Crew dislikes (SPEC 4): ingredients a crew member does not like. Deleting the
// ingredient or the crew member removes the row.
module.exports = {
  version: 2,
  up (db) {
    db.exec(`
      CREATE TABLE crew_dislikes (
        crew_id TEXT NOT NULL REFERENCES crew(id) ON DELETE CASCADE,
        ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
        PRIMARY KEY (crew_id, ingredient_id)
      );
      CREATE INDEX idx_crew_dislikes_ingredient ON crew_dislikes(ingredient_id);
    `)
  }
}
