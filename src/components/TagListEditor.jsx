/**
 * An ordered list of names as chips (used for the calendar's weekdays).
 *
 * - Type in the box at the end; Enter, comma or Tab adds it. Pasting
 *   "Moonday, Toilday, Wealday" adds all three.
 * - Click a chip to rename it (Enter or clicking away saves, Escape cancels).
 * - × removes a chip; Backspace in the empty box removes the last one.
 * - Drag a chip to reorder: it lifts off and follows the pointer, a dashed gap shows
 *   where it will land, the others make room as you go, letting go anywhere
 *   keeps the new order, and the row scrolls by itself near either edge.
 *   (On touch screens, drag by the grip so a swipe still scrolls the row.)
 * - The chips sit in one row that scrolls sideways (the mouse wheel scrolls it too);
 *   the add box is the last thing in the row, so you scroll to the end to add one.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GripVertical, Plus, X } from 'lucide-react'
import { cx } from '../lib/util'

const split = (text) =>
  text
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean)

const DRAG_START_PX = 5 // movement before a press becomes a drag (otherwise it's a click)
const EDGE_PX = 48 // how close to an edge before the row scrolls by itself
const MAX_SCROLL_SPEED = 14 // px per frame at the very edge

/** `list` with the item at `from` moved to `to`. */
function moved(list, from, to) {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** numbered: show each chip's position (weekdays, moon phases); off for plain lists like proficiencies. */
export default function TagListEditor({ values, onChange, label = 'item', min = 1, placeholder, numbered = true, wrap = false }) {
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(null) // index being renamed
  const [editText, setEditText] = useState('')
  const [drag, setDrag] = useState(null) // { from, to } while dragging
  const [ghost, setGhost] = useState(null) // where the lifted chip floats: { left, top, width }
  const addRef = useRef(null)
  const scrollRef = useRef(null)
  const scrollToEnd = useRef(false)
  const dragRef = useRef(null) // live drag state for the pointer handlers and the auto-scroll loop
  const justDragged = useRef(false) // swallow the click that follows a drag (it would start a rename)
  const [edges, setEdges] = useState({ left: false, right: false })

  // Which ends have more chips past them (for the fade hints).
  const updateEdges = () => {
    const el = scrollRef.current
    if (!el) return
    const left = el.scrollLeft > 2
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }))
  }

  // After adding, show the new chip(s) at the end.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && scrollToEnd.current) {
      el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' })
      scrollToEnd.current = false
    }
    updateEdges()
  }, [values])

  // An ordinary (vertical) mouse wheel scrolls the row sideways.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      const atStart = el.scrollLeft <= 0 && e.deltaY < 0
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaY > 0
      if (atStart || atEnd) return // let the page scroll on past the ends
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('resize', updateEdges)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('resize', updateEdges)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const add = (text) => {
    const names = split(text)
    if (names.length) {
      scrollToEnd.current = true
      onChange([...values, ...names])
    }
    setDraft('')
  }
  const remove = (i) => values.length > min && onChange(values.filter((_, j) => j !== i))
  const startEdit = (i) => {
    if (justDragged.current) return // this "click" was the end of a drag
    setEditing(i)
    setEditText(values[i])
  }
  const saveEdit = () => {
    if (editing === null) return
    const name = editText.trim()
    if (name && name !== values[editing]) onChange(values.map((v, j) => (j === editing ? name : v)))
    setEditing(null)
  }

  /* ----- Dragging (pointer events, so it works with the scrolling row and touch) ----- */

  /** Where the dragged chip would land for a pointer at `x`: how many other chips sit left of it. */
  const targetIndex = (x, from) => {
    const chips = [...(scrollRef.current?.querySelectorAll('[data-chip-index]') || [])]
    return chips.filter((c) => Number(c.dataset.chipIndex) !== from).filter((c) => {
      const r = c.getBoundingClientRect()
      return r.left + r.width / 2 < x
    }).length
  }

  const updateTarget = () => {
    const d = dragRef.current
    if (!d?.active) return
    const to = targetIndex(d.x, d.from)
    if (to !== d.to) {
      d.to = to
      setDrag({ from: d.from, to })
    }
  }

  // While dragging near either edge, scroll the row (faster the closer to the edge).
  const autoScroll = () => {
    const d = dragRef.current
    const el = scrollRef.current
    if (!d?.active || !el) return
    const r = el.getBoundingClientRect()
    let speed = 0
    if (d.x < r.left + EDGE_PX) speed = -MAX_SCROLL_SPEED * Math.min(1, (r.left + EDGE_PX - d.x) / EDGE_PX)
    else if (d.x > r.right - EDGE_PX) speed = MAX_SCROLL_SPEED * Math.min(1, (d.x - (r.right - EDGE_PX)) / EDGE_PX)
    if (speed) {
      el.scrollLeft += speed
      updateTarget()
    }
    d.frame = requestAnimationFrame(autoScroll)
  }

  const endDrag = (commit) => {
    const d = dragRef.current
    dragRef.current = null
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerCancel)
    if (!d) return
    cancelAnimationFrame(d.frame)
    if (d.active) {
      justDragged.current = true
      setTimeout(() => (justDragged.current = false), 0)
      if (commit && d.to !== d.from) onChange(moved(values, d.from, d.to))
    }
    document.body.classList.remove('is-grabbing')
    setDrag(null)
    setGhost(null)
  }

  // Window-level listeners: the same function objects every render (so removing them works),
  // each calling the latest handlers below.
  const handlers = useRef({})
  const { current: onPointerMove } = useRef((e) => handlers.current.move(e))
  const { current: onPointerUp } = useRef(() => handlers.current.up())
  const { current: onPointerCancel } = useRef(() => handlers.current.cancel())
  handlers.current = {
    move: (e) => {
      const d = dragRef.current
      if (!d) return
      d.x = e.clientX
      d.y = e.clientY
      if (!d.active) {
        if (Math.abs(e.clientX - d.startX) < DRAG_START_PX && Math.abs(e.clientY - d.startY) < DRAG_START_PX) return
        d.active = true
        document.body.classList.add('is-grabbing') // the grabbing hand everywhere, not just over the row
        setDrag({ from: d.from, to: d.from })
        d.frame = requestAnimationFrame(autoScroll)
      }
      e.preventDefault()
      // The lifted chip stays under the pointer exactly where it was grabbed.
      setGhost({ left: e.clientX - d.grabX, top: e.clientY - d.grabY, width: d.width })
      updateTarget()
    },
    up: () => endDrag(true),
    cancel: () => endDrag(false),
  }

  const onChipPointerDown = (e, i) => {
    if (e.button !== 0 || editing !== null) return
    if (e.target.closest('.tag-list__remove')) return
    // On touch screens only the grip drags, so swiping the row still scrolls it.
    if (e.pointerType === 'touch' && !e.target.closest('.tag-list__grip')) return
    const r = e.currentTarget.getBoundingClientRect()
    dragRef.current = { from: i, to: i, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, grabX: e.clientX - r.left, grabY: e.clientY - r.top, width: r.width, active: false, frame: 0 }
    window.addEventListener('pointermove', onPointerMove, { passive: false })
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
  }

  // Stop listening if the component goes away mid-drag.
  useEffect(() => () => endDrag(false), []) // eslint-disable-line react-hooks/exhaustive-deps

  // While dragging, show the order as it would be if dropped now.
  const order = values.map((v, i) => ({ v, i }))
  const shown = drag ? moved(order, drag.from, drag.to) : order

  return (
    <div className={cx('tag-list', wrap && 'tag-list--wrap', drag && 'is-dragging')}>
      <div className={cx('tag-list__scroll', edges.left && 'fade-left', edges.right && 'fade-right')} ref={scrollRef} onScroll={updateEdges}>
        {shown.map(({ v, i }, position) =>
          editing === i ? (
            <input
              key={`edit-${i}`}
              className="tag-list__edit"
              value={editText}
              autoFocus
              size={Math.max(4, editText.length + 1)}
              onChange={(e) => setEditText(e.target.value)}
              onBlur={saveEdit}
              onFocus={(e) => e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  saveEdit()
                } else if (e.key === 'Escape') {
                  e.stopPropagation()
                  setEditing(null)
                }
              }}
              aria-label={`Rename ${v}`}
            />
          ) : (
            <span
              key={`chip-${i}`}
              data-chip-index={i}
              className={cx('tag-list__chip', drag?.from === i && 'is-dragging')}
              onPointerDown={(e) => onChipPointerDown(e, i)}
            >
              <GripVertical size={12} className="tag-list__grip" aria-hidden="true" />
              {numbered && <span className="tag-list__order">{position + 1}</span>}
              <button type="button" className="tag-list__name" onClick={() => startEdit(i)} title={`Rename ${v} (or drag to reorder)`}>
                {v}
              </button>
              <button
                type="button"
                className="tag-list__remove"
                onClick={() => remove(i)}
                disabled={values.length <= min}
                title={values.length <= min ? `Keep at least ${min} ${label}` : `Remove ${v}`}
                aria-label={`Remove ${v}`}
              >
                <X size={12} />
              </button>
            </span>
          ),
        )}
        <span className="tag-list__add">
          <Plus size={13} aria-hidden="true" />
          <input
            ref={addRef}
            value={draft}
            placeholder={placeholder || `Add a ${label}…`}
            size={Math.max(10, draft.length + 1)}
            onChange={(e) => {
              const text = e.target.value
              // A typed (or pasted) comma finishes the name before it.
              if (/[,\n]/.test(text)) add(text)
              else setDraft(text)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || (e.key === 'Tab' && draft.trim())) {
                e.preventDefault()
                add(draft)
              } else if (e.key === 'Backspace' && !draft && values.length > min) {
                remove(values.length - 1)
              }
            }}
            onBlur={() => draft.trim() && add(draft)}
            aria-label={`Add a ${label}`}
          />
        </span>
      </div>

      {/* The chip in your hand: floats under the pointer while the row shows where it will land. */}
      {drag &&
        ghost &&
        createPortal(
          <span className="tag-list__chip tag-list__ghost" style={ghost} aria-hidden="true">
            <GripVertical size={12} className="tag-list__grip" />
            <span className="tag-list__order">{drag.to + 1}</span>
            <span className="tag-list__name">{values[drag.from]}</span>
            <span className="tag-list__remove">
              <X size={12} />
            </span>
          </span>,
          document.body,
        )}
    </div>
  )
}
