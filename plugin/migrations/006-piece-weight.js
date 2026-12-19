// Piece weight (SPEC 2.23): base units (g or ml) of one piece, so a line such
// as "2 Stück Karotte" converts to the base unit of an ingredient counted by
// mass or volume. Existing installs get the bundled values from seed.js.
module.exports = {
  version: 6,
  up (db) {
    db.exec('ALTER TABLE ingredients ADD COLUMN piece_weight REAL CHECK (piece_weight IS NULL OR piece_weight > 0);')
  }
}
