/**
 * Spell names in a stat block's Spellcasting text, made clickable: each opens a
 * small card with the spell's full text, pinned beside the name, so the stat block
 * (often already in the details panel) stays where it is.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cx } from '../lib/util'
import { useSpellList } from '../state/useSpells'
import { useAnchoredPosition } from './AnchoredPopover'
import { SpellDetail } from './Details'

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const key = (name) => name.toLowerCase().replace(/[’`]/g, "'")

/**
 * Finds known spells (SRD and homebrew) in spellcasting text. Only the part of each
 * line after its first colon is searched ("At will: …", "- 1st level (4 slots): …"),
 * so words like "light" or "command" in the intro sentence aren't mistaken for spells.
 * Returns a function: text → [{ start, end, spell }], or null while the list loads.
 */
export function useSpellMatcher() {
  const { data } = useSpellList()
  return useMemo(() => {
    if (!data?.length) return null
    const byName = new Map()
    for (const spell of data) if (!byName.has(key(spell.name))) byName.set(key(spell.name), spell)
    const names = [...byName.keys()].sort((a, b) => b.length - a.length) // "shield of faith" before "shield"
    const pattern = new RegExp(`(?<![\\w'])(${names.map((n) => escape(n).replace(/'/g, "['’]")).join('|')})(?![\\w'])`, 'gi')
    return (text) => {
      const found = []
      let offset = 0
      for (const line of text.split('\n')) {
        const colon = line.indexOf(':')
        if (colon !== -1) {
          const tail = line.slice(colon + 1)
          for (const match of tail.matchAll(pattern)) {
            const start = offset + colon + 1 + match.index
            found.push({ start, end: start + match[0].length, spell: byName.get(key(match[0])) })
          }
        }
        offset += line.length + 1
      }
      return found
    }
  }, [data])
}

const levelLine = (spell) => (spell.level === 0 ? `${spell.school} cantrip` : `Level ${spell.level} ${String(spell.school || '').toLowerCase()}`)

/** A spell name that opens the spell's card. */
export function SpellLink({ spell, children }) {
  const [anchor, setAnchor] = useState(null)
  return (
    <>
      <button
        type="button"
        className={cx('spell-link', anchor && 'is-open')}
        title={`Show ${spell.name}`}
        onClick={(event) => {
          event.stopPropagation()
          const target = event.currentTarget
          setAnchor((current) => (current ? null : target))
        }}
      >
        {children}
      </button>
      {anchor && <SpellCard spell={spell} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function SpellCard({ spell, anchor, onClose }) {
  const ref = useRef(null)
  const close = useCallback(() => onClose(), [onClose])
  const pos = useAnchoredPosition(anchor, ref, close, spell.index)

  // A click anywhere else, or Escape, closes it (Escape doesn't also close the panel behind it).
  useEffect(() => {
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || anchor.contains(e.target)) return
      close()
    }
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      close()
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [anchor, close])

  return createPortal(
    <div
      ref={ref}
      className={cx('spell-card', pos?.above === false && 'is-below')}
      style={pos ? { top: pos.top, left: pos.left, '--arrow': `${pos.arrow}px` } : { visibility: 'hidden', top: 0, left: 0 }}
      role="dialog"
      aria-label={spell.name}
    >
      <header className="spell-card__head">
        <span className="grow">
          <span className="spell-card__name">{spell.name}</span>
          <span className="spell-card__meta">{levelLine(spell)}</span>
        </span>
        <button className="roll-popover__icon" title="Close" aria-label="Close" onClick={close}>
          <X size={14} />
        </button>
      </header>
      <div className="spell-card__body">
        <SpellDetail index={spell.index} />
      </div>
    </div>,
    document.body,
  )
}
