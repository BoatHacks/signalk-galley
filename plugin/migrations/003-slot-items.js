// Item slots (SPEC 2.2): stowage items eaten as they are at a meal slot.
// item_name is the name stowage-mgmt returned when the slot was saved, shown
// while stowage-mgmt is unavailable.
module.exports = {
  version: 3,
  up (db) {
    db.exec(`
      CREATE TABLE slot_items (
        slot_id TEXT NOT NULL REFERENCES slots(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        item_id TEXT NOT NULL,
        item_name TEXT,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        PRIMARY KEY (slot_id, item_id)
      );
    `)
  }
}
