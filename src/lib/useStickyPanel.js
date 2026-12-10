/**
 * A sticky column that may be taller than the window. Pure CSS sticky would pin its top
 * and hide its bottom until the page ends; an inner scrollbar would capture the wheel.
 * Instead its `top` follows the page's scrolling between two limits: scrolling down, the
 * column moves up with the page until its bottom is in view, then stays; scrolling up, it
 * moves back until its top is in view. A column that fits just stays under the top bar.
 * Only while the element is position: sticky (narrow layouts make it static).
 *
 * useStickyPanel(ref) always sticks that column (the Journal's side column).
 * useStickyShorter([refA, refB]) sticks whichever of two side-by-side columns is shorter,
 * so the longer one scrolls with the page. It gives the shorter one the class `is-sticky`;
 * the page's CSS makes `.is-sticky` position: sticky (and static on narrow layouts).
 */
import { useEffect } from 'react'

const SWITCH_MARGIN = 40 // px the other column must be shorter by before they swap, so near-equal ones don't flicker

function topbarHeight() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-height')) || 64
}

function useFollow(getEls, choose, gap, deps) {
  useEffect(() => {
    const els = getEls().filter(Boolean)
    if (!els.length) return undefined
    let lastY = window.scrollY
    let stuck = null
    let top = null

    const apply = () => {
      const y = window.scrollY
      const dy = y - lastY
      lastY = y
      const next = choose(els, stuck)
      if (next !== stuck) {
        const start = next ? next.getBoundingClientRect().top : null // before it sticks, so it doesn't jump
        for (const el of els) {
          el.classList.toggle('is-sticky', el === next)
          el.style.top = ''
        }
        stuck = next
        top = start
      } else if (top != null) {
        top -= dy
      }
      if (!stuck) return
      if (getComputedStyle(stuck).position !== 'sticky') {
        stuck.style.top = ''
        top = null
        return
      }
      const highest = topbarHeight() + gap // its top just under the top bar
      const lowest = Math.min(highest, window.innerHeight - stuck.offsetHeight - gap) // its bottom just above the window's
      top = Math.max(lowest, Math.min(highest, top ?? highest))
      stuck.style.top = `${top}px`
    }

    apply()
    window.addEventListener('scroll', apply, { passive: true })
    window.addEventListener('resize', apply)
    const observer = new ResizeObserver(apply) // columns grow and shrink as their content changes
    els.forEach((el) => observer.observe(el))
    return () => {
      window.removeEventListener('scroll', apply)
      window.removeEventListener('resize', apply)
      observer.disconnect()
      for (const el of els) {
        el.style.top = ''
        el.classList.remove('is-sticky')
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}

export function useStickyPanel(ref, { gap = 16 } = {}) {
  useFollow(() => [ref.current], (els) => els[0], gap, [ref, gap])
}

export function useStickyShorter([a, b], { gap = 16 } = {}) {
  useFollow(
    () => [a.current, b.current],
    (els, stuck) => {
      const [x, y] = els
      if (!y) return x
      const hx = x.offsetHeight
      const hy = y.offsetHeight
      if (stuck === x) return hy < hx - SWITCH_MARGIN ? y : x
      if (stuck === y) return hx < hy - SWITCH_MARGIN ? x : y
      return hx <= hy ? x : y
    },
    gap,
    [a, b, gap],
  )
}
