// Numbered migrations, applied in order by db.js. Append new ones; never edit
// one that has been released.
module.exports = [
  require('./001-initial'),
  require('./002-crew-dislikes'),
  require('./003-base-prep'),
  require('./004-slot-items'),
  require('./005-cook-now'),
  require('./006-piece-weight'),
  require('./007-recipe-favourites')
]
