const { newId, bool, strOrNull, ConflictError } = require('./util')
const { runInTransaction } = require('../tx')

function createPlansRepo (db) {
  function meals (planId) {
    return db.prepare('SELECT id, name, time FROM plan_meals WHERE plan_id = ? ORDER BY position').all(planId)
      .map(r => ({ id: r.id, name: r.name, time: r.time }))
  }

  function dayInfo (planId) {
    const info = {}
    for (const r of db.prepare('SELECT day, passage FROM plan_days WHERE plan_id = ? ORDER BY day').all(planId)) {
      info[r.day] = { crew: [], passage: r.passage === 1 }
    }
    for (const r of db.prepare('SELECT day, crew_id FROM plan_day_crew WHERE plan_id = ? ORDER BY day, crew_id').all(planId)) {
      if (info[r.day]) info[r.day].crew.push(r.crew_id)
    }
    return info
  }

  function toObject (row) {
    return {
      id: row.id,
      name: row.name,
      siteId: row.site_id,
      startDate: row.start_date,
      days: row.days,
      state: row.state,
      meals: meals(row.id),
      dayInfo: dayInfo(row.id)
    }
  }

  function list () {
    return db.prepare('SELECT * FROM plans ORDER BY start_date DESC, name').all().map(toObject)
  }

  function get (id) {
    const row = db.prepare('SELECT * FROM plans WHERE id = ?').get(id)
    return row ? toObject(row) : null
  }

  function getActive () {
    const row = db.prepare("SELECT * FROM plans WHERE state = 'active'").get()
    return row ? toObject(row) : null
  }

  function assertActivatable (id, state) {
    if (state !== 'active') return
    const active = db.prepare("SELECT id FROM plans WHERE state = 'active'").get()
    if (active && active.id !== id) throw new ConflictError('another plan is already active')
  }

  // Keeps meals whose id is given (renamed or reordered), adds those without
  // an id, and deletes the rest together with their slots.
  function writeMeals (planId, list) {
    const keep = new Set()
    list.forEach((m, position) => {
      const existing = m.id && db.prepare('SELECT id FROM plan_meals WHERE id = ? AND plan_id = ?').get(m.id, planId)
      if (existing) {
        db.prepare('UPDATE plan_meals SET name = ?, time = ?, position = ? WHERE id = ?')
          .run(m.name, strOrNull(m.time), position, m.id)
        keep.add(m.id)
      } else {
        const id = newId()
        db.prepare('INSERT INTO plan_meals (id, plan_id, position, name, time) VALUES (?, ?, ?, ?, ?)')
          .run(id, planId, position, m.name, strOrNull(m.time))
        keep.add(id)
      }
    })
    for (const m of meals(planId)) {
      if (!keep.has(m.id)) db.prepare('DELETE FROM plan_meals WHERE id = ?').run(m.id)
    }
  }

  // Makes plan_days hold exactly days 0..days-1; slots on removed days go.
  // New days get defaultCrew.
  function resizeDays (planId, days, defaultCrew) {
    db.prepare('DELETE FROM plan_days WHERE plan_id = ? AND day >= ?').run(planId, days)
    db.prepare('DELETE FROM slots WHERE plan_id = ? AND day >= ?').run(planId, days)
    const has = db.prepare('SELECT 1 FROM plan_days WHERE plan_id = ? AND day = ?')
    for (let day = 0; day < days; day++) {
      if (has.get(planId, day)) continue
      db.prepare('INSERT INTO plan_days (plan_id, day, passage) VALUES (?, ?, 0)').run(planId, day)
      writeDayCrew(planId, day, defaultCrew || [])
    }
  }

  function writeDayCrew (planId, day, crew) {
    db.prepare('DELETE FROM plan_day_crew WHERE plan_id = ? AND day = ?').run(planId, day)
    const ins = db.prepare('INSERT OR IGNORE INTO plan_day_crew (plan_id, day, crew_id) VALUES (?, ?, ?)')
    for (const c of crew) ins.run(planId, day, c)
  }

  // data: name, siteId, startDate, days, state, meals [{ name, time }],
  // crew (default crew on board for every day), dayInfo ({ <day>: { crew,
  // passage } } overriding the default for those days). Callers inside a
  // transaction pass inTx so no nested BEGIN is opened.
  function create (data, inTx) {
    const id = data.id || newId()
    const write = () => {
      assertActivatable(id, data.state)
      db.prepare('INSERT INTO plans (id, name, site_id, start_date, days, state) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, data.name, strOrNull(data.siteId), data.startDate, data.days, data.state || 'draft')
      writeMeals(id, data.meals || [])
      resizeDays(id, data.days, data.crew)
      for (const [day, info] of Object.entries(data.dayInfo || {})) {
        const d = Number(day)
        if (d < 0 || d >= data.days) continue
        if (info.passage !== undefined) {
          db.prepare('UPDATE plan_days SET passage = ? WHERE plan_id = ? AND day = ?').run(bool(info.passage), id, d)
        }
        if (Array.isArray(info.crew)) writeDayCrew(id, d, info.crew)
      }
    }
    if (inTx) write()
    else runInTransaction(db, write)
    return get(id)
  }

  function update (id, data) {
    const current = get(id)
    if (!current) return null
    const p = Object.assign({}, current, data)
    runInTransaction(db, () => {
      assertActivatable(id, p.state)
      db.prepare(`UPDATE plans SET name = ?, site_id = ?, start_date = ?, days = ?, state = ?, updated_at = datetime('now')
        WHERE id = ?`).run(p.name, strOrNull(p.siteId), p.startDate, p.days, p.state, id)
      if (Array.isArray(data.meals)) writeMeals(id, data.meals)
      if (data.days !== undefined && data.days !== current.days) resizeDays(id, p.days, data.crew)
    })
    return get(id)
  }

  // data: { crew: [crewId], passage: bool }; either may be omitted.
  function setDay (planId, day, data) {
    const row = db.prepare('SELECT 1 FROM plan_days WHERE plan_id = ? AND day = ?').get(planId, day)
    if (!row) return false
    runInTransaction(db, () => {
      if (data.passage !== undefined) {
        db.prepare('UPDATE plan_days SET passage = ? WHERE plan_id = ? AND day = ?').run(bool(data.passage), planId, day)
      }
      if (Array.isArray(data.crew)) writeDayCrew(planId, day, data.crew)
    })
    return true
  }

  function remove (id) {
    return db.prepare('DELETE FROM plans WHERE id = ?').run(id).changes > 0
  }

  return { list, get, getActive, create, update, setDay, remove }
}

module.exports = { createPlansRepo }
