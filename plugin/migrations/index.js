// Numbered migrations, applied in order by db.js. Append new ones; never edit
// one that has been released.
module.exports = [
  require('./001-initial'),
  require('./002-crew-dislikes'),
  require('./003-slot-items')
]
