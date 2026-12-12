/**
 * Typeahead pickers for monsters and items. Arrow keys move the highlight,
 * Enter selects, Escape closes. The results float above the page (like the
 * Autocomplete dropdowns), so a card's edge can't cut them off; they open
 * upward when there isn't room below. Results come in pages: scrolling near the
 * bottom (or arrowing past the last one) loads the next batch.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Package, PenLine, Shield, Skull, Sword } from 'lucide-react'
import { getItemList, imageUrl } from '../lib/api'
import { enrichItem } from '../lib/itemEffects'
import { useAsync } from '../lib/hooks'
import { cx } from '../lib/util'
import { CRBadge, RarityBadge, SearchInput } from './ui'
import { useMonsterList } from '../state/useMonsters'

/** freeText(query): an extra last result for what was typed (an item of the player's own), or null. */
function Typeahead({ items, loading, placeholder, filter, renderOption, onSelect, pageSize = 30, keepOpen = false, freeText = null }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const rootRef = useRef(null)
  const listRef = useRef(null)
  const [pos, setPos] = useState(null)

  const results = useMemo(() => {
    if (!items) return []
    const q = query.trim().toLowerCase()
    const list = items.filter((item) => filter(item, q))
    const extra = freeText && query.trim() ? freeText(query.trim()) : null
    return extra ? [...list, extra] : list
  }, [items, query, filter, freeText])

  // How many results are shown; more load as the list is scrolled to the bottom.
  const [visible, setVisible] = useState(pageSize)
  const shown = results.slice(0, visible)
  const more = results.length - shown.length
  // A new search starts over: first batch, scrolled to the top (an old scroll position
  // would otherwise look like "reached the bottom" and load more straight away).
  useEffect(() => {
    setVisible(pageSize)
    if (listRef.current) listRef.current.scrollTop = 0
  }, [query, open, pageSize])
  const loadMoreIfNearBottom = () => {
    const list = listRef.current
    if (list && more > 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 60) setVisible((v) => v + pageSize)
  }

  useEffect(() => setHighlight(0), [query])

  useEffect(() => {
    // Clicks in the box or in its floating results don't close it.
    const close = (e) => !rootRef.current?.contains(e.target) && !listRef.current?.contains(e.target) && setOpen(false)
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [])

  // Keep the highlighted result in view (scrolling only the list, never the page).
  useEffect(() => {
    const list = listRef.current
    const el = list?.querySelector(`[data-index="${highlight}"]`)
    if (!list || !el) return
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop - 4
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight + 4
  }, [highlight, !!pos]) // eslint-disable-line react-hooks/exhaustive-deps

  // Float the results under the box (or above it when the screen runs out), following it as the page scrolls.
  useLayoutEffect(() => {
    if (!open) return undefined
    const place = (e) => {
      // (A resize event's target is the window, which isn't a node.)
      if (e?.target instanceof Node && listRef.current && (e.target === listRef.current || listRef.current.contains(e.target))) return
      const r = rootRef.current?.getBoundingClientRect()
      if (!r) return
      if (r.bottom < 0 || r.top > window.innerHeight) return setPos(null)
      const below = window.innerHeight - r.bottom - 10
      const above = r.top - 10
      const up = below < 260 && above > below
      const maxHeight = Math.min(340, Math.max(140, up ? above : below))
      // At least wide enough to read the names, even under a narrow box (but within the window)
      const width = Math.min(Math.max(r.width, 460), window.innerWidth - 16)
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      const next = { left, width, maxHeight, ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) }
      setPos((prev) => (prev && Object.keys(next).length === Object.keys(prev).length && Object.keys(next).every((k) => prev[k] === next[k]) ? prev : next))
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  const choose = (item) => {
    onSelect(item)
    if (!keepOpen) {
      setQuery('')
      setOpen(false)
    }
  }

  const onKeyDown = (event) => {
    if (!open && (event.key === 'ArrowDown' || event.key === 'Enter')) setOpen(true)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = Math.min(results.length - 1, highlight + 1)
      // Arrowing onto the last loaded result loads the next batch.
      if (next >= visible - 1 && more > 0) setVisible((v) => v + pageSize)
      setHighlight(next)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlight((h) => Math.max(0, h - 1))
    } else if (event.key === 'Enter' && shown[highlight]) {
      event.preventDefault()
      choose(shown[highlight])
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="picker" ref={rootRef} onKeyDown={onKeyDown} onFocus={() => setOpen(true)}>
      <SearchInput
        value={query}
        onChange={(v) => {
          setQuery(v)
          setOpen(true)
        }}
        placeholder={loading ? 'Loading…' : placeholder}
      />
      {open &&
        pos &&
        createPortal(
        <div
          className="picker__results"
          role="listbox"
          ref={listRef}
          style={pos}
          onScroll={loadMoreIfNearBottom}
          onMouseDown={(e) => e.preventDefault() /* keep focus (and arrow keys) in the search box */}
        >
          {loading && <p className="picker__empty">Loading the compendium…</p>}
          {!loading && results.length === 0 && <p className="picker__empty">No matches for “{query}”.</p>}
          {shown.map((item, i) => (
            <button
              key={item.id || item.index}
              type="button"
              role="option"
              aria-selected={i === highlight}
              data-index={i}
              className={cx('picker__option', i === highlight && 'is-highlighted')}
              // Only a real mouse movement moves the highlight (not results appearing under a still cursor).
              onMouseMove={() => highlight !== i && setHighlight(i)}
              onClick={() => choose(item)}
            >
              {renderOption(item)}
            </button>
          ))}
          {more > 0 && (
            <button type="button" className="picker__more" onClick={() => setVisible((v) => v + pageSize)}>
              {more} more — scroll or click to load
            </button>
          )}
        </div>,
          document.body,
        )}
    </div>
  )
}

export function MonsterThumb({ monster }) {
  const [failed, setFailed] = useState(false)
  if (!monster.image || failed) {
    return (
      <span className="thumb thumb--fallback">
        <Skull size={16} />
      </span>
    )
  }
  return <img className="thumb" src={imageUrl(monster.image)} alt="" loading="lazy" onError={() => setFailed(true)} />
}

/** Search all SRD monsters; `maxCr` optionally limits the list. */
export function MonsterPicker({ onSelect, placeholder = 'Add a monster…', maxCr }) {
  const { data, loading } = useMonsterList()
  const items = useMemo(() => (data && maxCr !== undefined ? data.filter((m) => m.cr <= maxCr) : data), [data, maxCr])
  const filter = useMemo(() => (m, q) => !q || m.name.toLowerCase().includes(q) || m.type.includes(q), [])
  return (
    <Typeahead
      items={items}
      loading={loading}
      placeholder={placeholder}
      filter={filter}
      onSelect={onSelect}
      renderOption={(m) => (
        <>
          <MonsterThumb monster={m} />
          <span className="picker__option-name">{m.name}</span>
          <span className="picker__option-meta">{m.type}</span>
          <CRBadge cr={m.cr} />
        </>
      )}
    />
  )
}

/** Search SRD items plus the campaign's custom items. */
/**
 * allowOwn: what's typed can also be added as an item of the player's own (a paper sheet's
 * "grandfather's locket"): selected as { own: true, name }.
 */
const ownItem = (q) => ({ id: '__own', own: true, name: q })

export function ItemPicker({ onSelect, customItems = [], placeholder = 'Add an item…', magicOnly = false, allowOwn = false }) {
  const { data, loading } = useAsync(getItemList, [])
  const items = useMemo(() => {
    const custom = customItems.map((c) => enrichItem({ ...c, custom: true, source: 'custom' }, data || []))
    const all = [...custom, ...(data || [])]
    return magicOnly ? all.filter((i) => i.source === 'magic' || i.kind === 'magic') : all
  }, [data, customItems, magicOnly])
  const filter = useMemo(() => (item, q) => !q || item.name.toLowerCase().includes(q), [])
  return (
    <Typeahead
      items={items}
      loading={loading}
      placeholder={placeholder}
      filter={filter}
      onSelect={onSelect}
      freeText={allowOwn ? ownItem : null}
      renderOption={(item) =>
        item.own ? (
          <>
            <span className="thumb thumb--fallback">
              <PenLine size={16} />
            </span>
            <span className="picker__option-name">Add “{item.name}”</span>
            <span className="picker__option-meta">Your own item</span>
          </>
        ) : (
        <>
          <span className="thumb thumb--fallback">
            {item.damage || /weapon/i.test(item.category || '') ? <Sword size={16} /> : item.armor || /armou?r|shield/i.test(item.category || '') ? <Shield size={16} /> : <Package size={16} />}
          </span>
          <span className="picker__option-name">{item.name}</span>
          <span className="picker__option-meta">{item.custom ? 'Homebrew' : item.category}</span>
          {item.rarity ? <RarityBadge rarity={item.rarity} /> : item.cost && <span className="badge">{item.cost}</span>}
        </>
        )
      }
    />
  )
}
