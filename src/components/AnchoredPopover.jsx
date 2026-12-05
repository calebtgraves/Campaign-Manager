/**
 * Placement for small popovers pinned to the thing that was clicked (roll results,
 * spell cards): above the anchor, or below when there isn't room, kept inside the
 * viewport, and following the anchor as the page or a panel scrolls.
 */
import { useLayoutEffect, useState } from 'react'

const GAP = 8 // space between the anchor and the popover
const EDGE = 8 // keep this far from the viewport edges

/**
 * Returns { top, left, above, arrow } once placed (null before), for a popover `ref`
 * pinned to `anchor`. Calls `onGone` if the anchor leaves the page. `key` re-places it.
 */
export function useAnchoredPosition(anchor, ref, onGone, key) {
  const [pos, setPos] = useState(null)
  useLayoutEffect(() => {
    if (!anchor) return undefined
    const place = () => {
      const el = ref.current
      if (!anchor.isConnected) return onGone() // the thing it belonged to is gone
      if (!el) return undefined
      const a = anchor.getBoundingClientRect()
      // offset sizes ignore the entrance animation's scale, so the first placement is exact
      const width = el.offsetWidth
      const height = el.offsetHeight
      const roomAbove = a.top - GAP - EDGE
      const roomBelow = window.innerHeight - a.bottom - GAP - EDGE
      const above = roomAbove >= height || roomAbove > roomBelow
      const top = above ? Math.max(EDGE, a.top - GAP - height) : a.bottom + GAP
      const left = Math.min(Math.max(EDGE, a.left + a.width / 2 - width / 2), window.innerWidth - width - EDGE)
      const arrow = Math.min(Math.max(14, a.left + a.width / 2 - left), width - 14)
      setPos({ top, left, above, arrow, room: above ? roomAbove : roomBelow })
      return undefined
    }
    place()
    // Content that loads later (e.g. a spell's text) changes the size.
    const observer = typeof ResizeObserver === 'function' && ref.current ? new ResizeObserver(place) : null
    if (observer) observer.observe(ref.current)
    window.addEventListener('scroll', place, true) // capture: also catches scrolling panels and modals
    window.addEventListener('resize', place)
    return () => {
      observer?.disconnect()
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor, ref, onGone, key])
  return anchor ? pos : null
}
