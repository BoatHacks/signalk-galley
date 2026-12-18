// Amount display (ARCHITECTURE.md 2.8): base units g, ml and pc, shown with an
// SI prefix to about three significant figures.

function threeSig (n) {
  if (n === 0) return '0'
  const abs = Math.abs(n)
  if (abs >= 1000) return String(Math.round(n))
  return String(Number(n.toPrecision(3)))
}

function formatAmount (value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  if (unit === 'g' && Math.abs(value) >= 1000) return threeSig(value / 1000) + ' kg'
  if (unit === 'ml' && Math.abs(value) >= 1000) return threeSig(value / 1000) + ' l'
  return threeSig(value) + ' ' + unit
}

module.exports = { formatAmount }
