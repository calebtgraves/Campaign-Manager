/**
 * A roll result pinned next to the thing that was clicked (e.g. "+5 to hit" in a
 * stat block). It sits above the anchor, or below when there isn't room, follows it
 * as the page or a panel scrolls, and stays until dismissed or the user clicks elsewhere.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RefreshCw, X } from 'lucide-react'
import { naturalResult } from '../lib/dice'
import { cx } from '../lib/util'
import { useUi } from '../state/UiContext'

const GAP = 8 // space between the anchor and the popover
const EDGE = 8 // keep this far from the viewport edges

export default function RollPopover() {
  const { rollPopover, closeRollPopover, roll } = useUi()
  const ref = useRef(null)
  const [pos, setPos] = useState(null)

  // Position against the anchor, and keep doing so while anything scrolls or resizes.
  useLayoutEffect(() => {
    if (!rollPopover) return undefined
    const place = () => {
      const anchor = rollPopover.anchor
      const el = ref.current
      if (!anchor?.isConnected) return closeRollPopover() // the thing it belonged to is gone
      if (!el) return undefined
      const a = anchor.getBoundingClientRect()
      // offset sizes ignore the entrance animation's scale, so the first placement is exact
      const width = el.offsetWidth
      const height = el.offsetHeight
      const roomAbove = a.top - GAP - EDGE
      const roomBelow = window.innerHeight - a.bottom - GAP - EDGE
      const above = roomAbove >= height || roomAbove > roomBelow
      const top = above ? a.top - GAP - height : a.bottom + GAP
      const left = Math.min(Math.max(EDGE, a.left + a.width / 2 - width / 2), window.innerWidth - width - EDGE)
      const arrow = Math.min(Math.max(14, a.left + a.width / 2 - left), width - 14)
      setPos({ top, left, above, arrow })
      return undefined
    }
    place()
    window.addEventListener('scroll', place, true) // capture: also catches scrolling panels and modals
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [rollPopover, closeRollPopover])

  // Any click outside closes it (clicking another roll closes this one and opens that one).
  useEffect(() => {
    if (!rollPopover) return undefined
    const onDown = (e) => {
      if (ref.current?.contains(e.target)) return
      closeRollPopover()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [rollPopover, closeRollPopover])

  if (!rollPopover) return null
  const { result, label, anchor } = rollPopover
  const nat = naturalResult(result)
  const [subject, what] = label.includes(' — ') ? label.split(' — ') : [label, '']

  return createPortal(
    <div
      ref={ref}
      className={cx('roll-popover', pos?.above === false && 'is-below', nat && `is-${nat}`)}
      style={pos ? { top: pos.top, left: pos.left, '--arrow': `${pos.arrow}px` } : { visibility: 'hidden', top: 0, left: 0 }}
      role="status"
      aria-live="polite"
    >
      <div className="roll-popover__head">
        <span className="roll-popover__label">
          {what || subject}
          {what && subject && <small>{subject}</small>}
        </span>
        <button
          className="roll-popover__icon"
          title="Roll again"
          aria-label="Roll again"
          onClick={() => roll(result.expression, label, { anchor })}
        >
          <RefreshCw size={13} />
        </button>
        <button className="roll-popover__icon" title="Dismiss" aria-label="Dismiss" onClick={closeRollPopover}>
          <X size={14} />
        </button>
      </div>
      <div className="roll-popover__total" key={rollPopover.id}>
        {result.total}
      </div>
      <div className="roll-popover__detail">
        {result.expression} → {result.detail}
      </div>
      {nat === 'crit' && <div className="roll-popover__nat">Natural 20!</div>}
      {nat === 'fumble' && <div className="roll-popover__nat">Natural 1</div>}
    </div>,
    document.body,
  )
}
