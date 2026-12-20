// Touch drag for planned meals. HTML5 drag and drop does not start from a
// finger, so a long press (350 ms) on a movable slot picks it up; moving
// before the press completes scrolls the page as usual. The slot under the
// finger is found with elementFromPoint and must carry data-drop-day and
// data-drop-meal; onDrop(from, to) gets { day, meal } objects.
const HOLD_MS = 350
const SLOP = 8

export function touchDragHandlers (from, onDrop) {
  let timer = null
  let active = false
  let start = null
  let over = null

  const clearOver = () => { if (over) over.classList.remove('drop-over'); over = null }
  const finish = el => {
    clearTimeout(timer)
    timer = null
    clearOver()
    if (active && el) el.classList.remove('touch-dragging')
    active = false
  }
  const targetAt = t => {
    const el = document.elementFromPoint(t.clientX, t.clientY)
    const cell = el && el.closest ? el.closest('[data-drop-day]') : null
    if (!cell) return null
    const to = { day: Number(cell.getAttribute('data-drop-day')), meal: cell.getAttribute('data-drop-meal') }
    return to.day === from.day && to.meal === from.meal ? null : { cell, to }
  }

  return {
    onTouchStart: e => {
      if (e.touches.length !== 1) return
      const el = e.currentTarget
      const t = e.touches[0]
      start = { x: t.clientX, y: t.clientY }
      clearTimeout(timer)
      timer = setTimeout(() => {
        active = true
        el.classList.add('touch-dragging')
        if (navigator.vibrate) navigator.vibrate(30)
      }, HOLD_MS)
    },
    onTouchMove: e => {
      const t = e.touches[0]
      if (!active) {
        if (start && (Math.abs(t.clientX - start.x) > SLOP || Math.abs(t.clientY - start.y) > SLOP)) clearTimeout(timer)
        return
      }
      e.preventDefault()
      const hit = targetAt(t)
      const next = hit ? hit.cell : null
      if (next !== over) {
        clearOver()
        over = next
        if (over) over.classList.add('drop-over')
      }
    },
    onTouchEnd: e => {
      const el = e.currentTarget
      const wasActive = active
      const t = e.changedTouches[0]
      const hit = wasActive && e.type === 'touchend' ? targetAt(t) : null
      finish(el)
      if (wasActive) {
        e.preventDefault()
        if (hit) onDrop(from, hit.to)
      }
    },
    onTouchCancel: e => finish(e.currentTarget),
    onContextMenu: e => { if (timer || active) e.preventDefault() }
  }
}
