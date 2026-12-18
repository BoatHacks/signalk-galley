let DatabaseSync
try {
  ({ DatabaseSync } = require('node:sqlite'))
} catch (err) {
  throw new Error(
    'signalk-galley requires Node.js 22.5.0 or newer (uses the built-in ' +
    `node:sqlite module). Your Node.js version is ${process.version}.`
  )
}
const path = require('path')
const fs = require('fs')
const { runInTransaction } = require('./tx')
const migrations = require('./migrations')

const DB_FILE = 'galley.sqlite'

// Applies every migration whose number is above the stored schema_version,
// each in its own transaction.
function migrate (db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
  const row = db.prepare('SELECT version FROM schema_version').get()
  if (!row) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run()
  let current = row ? row.version : 0
  for (const m of migrations) {
    if (m.version <= current) continue
    runInTransaction(db, () => {
      m.up(db)
      db.prepare('UPDATE schema_version SET version = ?').run(m.version)
    })
    current = m.version
  }
  return current
}

function openDb (dataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(path.join(dataDir, DB_FILE))
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA wal_autocheckpoint = 1000')
  migrate(db)
  return db
}

module.exports = { openDb, migrate, DB_FILE }
