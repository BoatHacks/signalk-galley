const test = require('node:test')
const assert = require('node:assert')
const { addDays, daysBetween, isoDate, shipDate } = require('../../plugin/planner/dates')
const { formatAmount } = require('../../plugin/planner/units')

test('date arithmetic works on calendar dates in UTC', () => {
  assert.strictEqual(addDays('2027-02-27', 2), '2027-03-01')
  assert.strictEqual(addDays('2027-06-01', -1), '2027-05-31')
  assert.strictEqual(daysBetween('2027-06-01', '2027-06-10'), 9)
  assert.strictEqual(isoDate('2027-06-01T12:00:00Z'), '2027-06-01')
  assert.strictEqual(isoDate(null), null)
})

test('SPEC 7.1: ship date uses environment.time.timezoneOffset in (-)hhmm form, else UTC', () => {
  const now = new Date('2027-06-01T22:30:00Z')
  assert.strictEqual(shipDate(now, undefined), '2027-06-01')
  assert.strictEqual(shipDate(now, 130), '2027-06-02') // +01:30 -> 00:00 next day
  assert.strictEqual(shipDate(now, 100), '2027-06-01') // +01:00 -> 23:30
  assert.strictEqual(shipDate(new Date('2027-06-01T02:00:00Z'), -400), '2027-05-31')
})

test('amounts show SI prefixes to about three significant figures', () => {
  assert.strictEqual(formatAmount(1200, 'g'), '1.2 kg')
  assert.strictEqual(formatAmount(2500, 'ml'), '2.5 l')
  assert.strictEqual(formatAmount(250, 'g'), '250 g')
  assert.strictEqual(formatAmount(12.345, 'g'), '12.3 g')
  assert.strictEqual(formatAmount(3, 'pc'), '3 pc')
  assert.strictEqual(formatAmount(1234567, 'g'), '1235 kg')
  assert.strictEqual(formatAmount(null, 'g'), '-')
})
