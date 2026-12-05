/**
 * A number you can scroll like a wheel and still type into.
 *
 * - Mouse wheel / trackpad: it moves exactly like scrolling a page (bigger numbers sit below), so it
 *   follows the system's scroll direction setting, "natural" or not; browsers already apply that
 *   setting to wheel events. Scrolling quickly speeds up; holding Shift moves by 10.
 * - Drag (mouse or touch): the numbers follow the pointer. Or click a faded neighbouring number.
 * - The centre is a real text box: type a number, use ↓/↑ for more/less (Shift for 10), Enter submits the form.
 *   After the wheel changes it, the number is selected so typing replaces it.
 */
import { useEffect, useRef, useState } from 'react'
import { cx } from '../lib/util'

const DRAG_STEP_PX = 14 // drag distance per step
const TRACKPAD_STEP_PX = 30 // trackpads send many small deltas; this much scrolling is one step

export default function NumberWheel({ value, onChange, min = 0, max = 9999, label = 'Amount', autoFocus = false, placeholder = '0' }) {
  const rootRef = useRef(null)
  const inputRef = useRef(null)
  const n = Math.min(max, Math.max(min, Math.floor(Number(value) || 0)))
  // Which way the last change went, so the numbers roll in from the right side.
  const [roll, setRoll] = useState({ dir: 0, key: 0 })
  const live = useRef({ n, acc: 0, last: 0, streak: 0, drag: null })
  live.current.n = n

  const setTo = (next, { select = true } = {}) => {
    const clamped = Math.min(max, Math.max(min, Math.round(next)))
    if (clamped === live.current.n) return
    // Work out the direction now: the state updater runs later, after live.current.n has changed.
    const dir = clamped > live.current.n ? 1 : -1
    setRoll((r) => ({ dir, key: r.key + 1 }))
    live.current.n = clamped
    onChange(String(clamped))
    if (select)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
  }
  const setToRef = useRef(setTo)
  setToRef.current = setTo

  // Wheel: must be a non-passive listener so the page (or modal) doesn't scroll too.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      e.preventDefault()
      const s = live.current
      // Shift+wheel arrives as horizontal scroll in some browsers.
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
      if (!delta) return
      let notches
      if (e.deltaMode !== 0 || Math.abs(delta) >= 50) {
        notches = Math.sign(delta) // a mouse wheel click is one step, however large its delta
      } else {
        s.acc += delta
        if (Math.abs(s.acc) < TRACKPAD_STEP_PX) return
        notches = Math.trunc(s.acc / TRACKPAD_STEP_PX)
        s.acc -= notches * TRACKPAD_STEP_PX
      }
      const now = performance.now()
      s.streak = now - s.last < 90 ? s.streak + 1 : 0
      s.last = now
      const speed = e.shiftKey ? 10 : s.streak > 14 ? 5 : s.streak > 6 ? 2 : 1
      setToRef.current(s.n + notches * speed) // wheel down (positive delta) = more
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Drag up/down; a click without dragging on a neighbour picks it.
  const onPointerDown = (e) => {
    if (e.button !== 0) return
    // Stop the browser's own text-selection drag in the box, which would swallow the drag.
    // A plain click still focuses the box (see onPointerUp).
    e.preventDefault()
    live.current.drag = { y: e.clientY, start: live.current.n, moved: false, id: e.pointerId }
  }
  const onPointerMove = (e) => {
    const d = live.current.drag
    if (!d) return
    // The numbers follow the pointer, like a touchscreen: drag up to bring the bigger numbers below into view.
    const dy = d.y - e.clientY
    if (!d.moved && Math.abs(dy) < 5) return
    if (!d.moved) {
      d.moved = true
      rootRef.current?.setPointerCapture(d.id)
    }
    setTo(d.start + Math.trunc(dy / DRAG_STEP_PX))
  }
  const onPointerUp = (e) => {
    const d = live.current.drag
    live.current.drag = null
    if (!d) return
    if (d.moved) {
      rootRef.current?.releasePointerCapture?.(d.id)
      return
    }
    const pick = e.target.closest('[data-wheel-value]')
    if (pick) setTo(Number(pick.dataset.wheelValue))
    else {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }

  const onKeyDown = (e) => {
    const step = e.shiftKey ? 10 : 1
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setTo(n - step)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setTo(n + step)
    }
  }

  // Two numbers either side: smaller above, larger below (blank past the limits).
  const neighbour = (offset) => {
    const v = n + offset
    return v < min || v > max ? null : v
  }

  return (
    <div
      ref={rootRef}
      className="number-wheel"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (live.current.drag = null)}
      title="Scroll or drag to change, or type a number"
    >
      <div key={roll.key} className={cx('number-wheel__drum', roll.dir > 0 && 'is-up', roll.dir < 0 && 'is-down')}>
        {[-2, -1].map((o) => (
          <span key={o} className={cx('number-wheel__side', `is-far-${-o}`)} data-wheel-value={neighbour(o) ?? undefined} aria-hidden="true">
            {neighbour(o) ?? ''}
          </span>
        ))}
        <input
          ref={inputRef}
          className="number-wheel__input"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          placeholder={placeholder}
          value={value}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '').slice(0, String(max).length)
            onChange(digits === '' ? '' : String(Math.min(max, Number(digits))))
          }}
          onKeyDown={onKeyDown}
          onFocus={(e) => e.target.select()}
          aria-label={label}
          autoFocus={autoFocus}
        />
        {[1, 2].map((o) => (
          <span key={o} className={cx('number-wheel__side', `is-far-${o}`)} data-wheel-value={neighbour(o) ?? undefined} aria-hidden="true">
            {neighbour(o) ?? ''}
          </span>
        ))}
      </div>
      <span className="number-wheel__fade" aria-hidden="true" />
    </div>
  )
}
