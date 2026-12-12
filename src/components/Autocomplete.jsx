/**
 * The app's dropdown: a text box that filters a list as you type.
 *
 * - `allowCustom`: the list is only suggestions; whatever is typed is the value
 *   (used where the old dropdowns had a "Custom…" option).
 * - Otherwise only listed options can be chosen. Typing filters; Enter or a click
 *   picks; Tab picks the highlighted match; clicking away keeps an exact match
 *   or goes back to the previous value.
 *
 * Clicking the box (or its arrow) shows the whole list with the current choice
 * highlighted. ↑/↓ move, Enter picks, Escape cancels. The list floats above
 * everything (cards, dialogs), so nothing can clip it.
 *
 * `options`: strings, or { value, label, group?, meta? } (a `group` adds headings).
 * `variant`: "field" (a full-width form control) or "pill" (inline, sized to its text).
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { cx } from '../lib/util'

const normalize = (o) => (typeof o === 'object' && o !== null ? { ...o, label: o.label ?? String(o.value) } : { value: o, label: String(o) })
const same = (a, b) => String(a ?? '') === String(b ?? '')

export default function Autocomplete({
  value,
  onChange,
  options,
  allowCustom = false,
  label,
  placeholder,
  disabled = false,
  readOnly = false,
  variant = 'field',
  className,
  minSize = 4,
  emptyText = 'No matches',
}) {
  const list = useMemo(() => (options || []).map(normalize), [options])
  const current = list.find((o) => same(o.value, value))
  const display = allowCustom ? String(value ?? '') : current?.label ?? ''

  const rootRef = useRef(null)
  const inputRef = useRef(null)
  const listRef = useRef(null)
  const startValue = useRef(value)
  const [editing, setEditing] = useState(false)
  const [query, setQuery] = useState('')
  const [typed, setTyped] = useState(false) // has the user typed since focusing? (otherwise show everything)
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const [pos, setPos] = useState(null)
  const listId = useId()
  const inactive = disabled || readOnly

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!typed || !q) return list
    const starts = []
    const contains = []
    for (const o of list) {
      const l = o.label.toLowerCase()
      if (l.startsWith(q)) starts.push(o)
      else if (l.includes(q) || String(o.meta || '').toLowerCase().includes(q)) contains.push(o)
    }
    return [...starts, ...contains]
  }, [list, query, typed])

  // Show the current choice highlighted when the full list opens; the first match while typing.
  useEffect(() => {
    if (!open) return
    const i = typed ? 0 : results.findIndex((o) => same(o.value, value))
    setHighlight(Math.max(0, i))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, typed, query])

  // Keep the highlighted option in view, scrolling only the list (scrollIntoView would also
  // scroll the page, moving the list under a still mouse and changing the highlight).
  useEffect(() => {
    if (!open) return
    const listEl = listRef.current
    const el = listEl?.querySelector(`[data-index="${highlight}"]`)
    if (!listEl || !el) return
    const top = el.offsetTop
    const bottom = top + el.offsetHeight
    if (top < listEl.scrollTop) listEl.scrollTop = top - 28 // room for a sticky group heading
    else if (bottom > listEl.scrollTop + listEl.clientHeight) listEl.scrollTop = bottom - listEl.clientHeight + 4
    // Only when the highlight moves or the list appears: never while the user scrolls the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, open, !!pos])

  // Float the list under (or over) the box, and follow it while the page scrolls.
  useLayoutEffect(() => {
    if (!open) return undefined
    const place = (e) => {
      // Scrolling the list itself doesn't move the box.
      // (A resize event's target is the window, which isn't a node.)
      if (e?.target instanceof Node && listRef.current && (e.target === listRef.current || listRef.current.contains(e.target))) return
      const r = rootRef.current?.getBoundingClientRect()
      if (!r) return
      // The box scrolled out of view: hide the list until it's back.
      if (r.bottom < 0 || r.top > window.innerHeight) return setPos(null)
      const below = window.innerHeight - r.bottom - 8
      const above = r.top - 8
      const up = below < 220 && above > below
      const maxHeight = Math.min(300, Math.max(120, up ? above : below))
      // Never narrower than a readable list, even under a narrow box (but within the window)
      const width = Math.min(Math.max(r.width, variant === 'pill' ? 220 : 340), window.innerWidth - 16)
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      const next = { left, width, maxHeight, ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) }
      setPos((prev) => (prev && Object.keys(next).length === Object.keys(prev).length && Object.keys(next).every((k) => prev[k] === next[k]) ? prev : next))
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, variant])

  // A press anywhere outside the box and its list closes it. Leaving the box (blur) usually does
  // this, but some pages cancel mousedown (so focus never moves) and phones don't blur on a tap
  // on plain content, which left the list stuck open until something was picked.
  const commitRef = useRef(null)
  useEffect(() => {
    if (!open && !editing) return undefined
    const onPointerDown = (e) => {
      const inside = rootRef.current?.contains(e.target) || listRef.current?.contains(e.target)
      if (inside) return
      commitRef.current?.()
      if (document.activeElement === inputRef.current) inputRef.current.blur()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open, editing])

  const openList = () => {
    if (inactive) return
    setOpen(true)
  }

  const finish = () => {
    setEditing(false)
    setOpen(false)
    setTyped(false)
  }

  const choose = (option) => {
    onChange(option.value)
    finish()
  }

  /** Leaving the box: custom text stays; a strict box keeps an exact match or goes back. */
  const commit = ({ pickHighlighted = false } = {}) => {
    if (!editing) return
    if (!allowCustom) {
      const q = query.trim().toLowerCase()
      const exact = list.find((o) => o.label.toLowerCase() === q)
      if (exact) return choose(exact)
      if (pickHighlighted && typed && q && results[highlight]) return choose(results[highlight])
    }
    finish()
  }

  commitRef.current = () => (editing ? commit() : finish())

  const cancel = () => {
    if (allowCustom && !same(startValue.current, value)) onChange(startValue.current ?? '')
    finish()
  }

  const onKeyDown = (e) => {
    if (inactive) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return openList()
      setHighlight((h) => (e.key === 'ArrowDown' ? Math.min(results.length - 1, h + 1) : Math.max(0, h - 1)))
    } else if (e.key === 'Enter') {
      if (open && results[highlight]) {
        e.preventDefault() // pick, don't submit the form
        choose(results[highlight])
      } else if (open) {
        e.preventDefault()
        commit()
      }
    } else if (e.key === 'Escape') {
      if (open || editing) {
        e.preventDefault()
        e.stopPropagation() // don't also close a surrounding dialog
        cancel()
        inputRef.current?.blur()
      }
    } else if (e.key === 'Tab') {
      commit({ pickHighlighted: true })
    }
  }

  const size = variant === 'pill' ? Math.max(minSize, (editing ? query : display || placeholder || '').length + 1) : undefined

  return (
    <span
      ref={rootRef}
      className={cx('autocomplete', `autocomplete--${variant}`, open && 'is-open', inactive && 'is-inactive', className)}
    >
      <input
        ref={inputRef}
        className={variant === 'pill' ? 'npc-pill__input autocomplete__input' : 'input autocomplete__input'}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[highlight] ? `${listId}-${highlight}` : undefined}
        value={editing ? query : display}
        placeholder={placeholder}
        size={size}
        disabled={disabled}
        readOnly={readOnly}
        autoComplete="off"
        spellCheck={false}
        onFocus={(e) => {
          if (inactive) return
          startValue.current = value
          setQuery(display)
          setTyped(false)
          setEditing(true)
          openList()
          const el = e.target
          requestAnimationFrame(() => el.select())
        }}
        onMouseDown={(e) => {
          if (inactive || document.activeElement !== inputRef.current) return // focusing does the rest
          // Clicking a box that's already focused (list closed) opens the list again.
          if (!open) openList()
          // In a pick-from-the-list box, a click selects the text so typing replaces it
          // (stop the browser from dropping a caret instead). Free-text boxes keep normal caret placement.
          if (!allowCustom) {
            e.preventDefault()
            e.currentTarget.select()
          }
        }}
        onChange={(e) => {
          setQuery(e.target.value)
          setTyped(true)
          setEditing(true)
          openList()
          if (allowCustom) onChange(e.target.value)
        }}
        onBlur={() => commit()}
        onKeyDown={onKeyDown}
      />
      {!inactive && (
        <button
          type="button"
          className="autocomplete__toggle"
          tabIndex={-1}
          aria-label={open ? `Close ${label || ''} list` : `Show ${label || ''} list`}
          onMouseDown={(e) => {
            e.preventDefault() // keep focus in the box
            if (open) return commit()
            if (document.activeElement === inputRef.current) openList()
            else inputRef.current?.focus()
          }}
        >
          <ChevronDown size={variant === 'pill' ? 13 : 16} />
        </button>
      )}

      {open &&
        pos &&
        createPortal(
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            className={cx('autocomplete__list', variant === 'pill' && 'autocomplete__list--compact')}
            style={pos}
            onMouseDown={(e) => e.preventDefault() /* clicking the list mustn't blur the box */}
          >
            {results.length === 0 &&
              (allowCustom && query.trim() ? (
                // The typed text is already the value; clicking just closes the list, like Enter.
                <button type="button" className="autocomplete__option is-highlighted" onClick={() => commit()}>
                  <span className="autocomplete__option-label">Use “{query.trim()}”</span>
                </button>
              ) : (
                <p className="autocomplete__empty">{emptyText}</p>
              ))}
            {results.map((o, i) => {
              const header = o.group && o.group !== results[i - 1]?.group
              return (
                <div key={`${o.group || ''}:${o.value}:${i}`}>
                  {header && <p className="autocomplete__group">{o.group}</p>}
                  <button
                    type="button"
                    id={`${listId}-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={same(o.value, value)}
                    className={cx('autocomplete__option', i === highlight && 'is-highlighted', same(o.value, value) && 'is-selected')}
                    // Only a real mouse movement moves the highlight (not the list opening under a still cursor).
                    onMouseMove={() => highlight !== i && setHighlight(i)}
                    onClick={() => choose(o)}
                  >
                    <span className="autocomplete__option-label">{o.label}</span>
                    {o.meta && <span className="autocomplete__option-meta">{o.meta}</span>}
                  </button>
                </div>
              )
            })}
          </div>,
          document.body,
        )}
    </span>
  )
}
