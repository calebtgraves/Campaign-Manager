/**
 * Click-to-roll helpers. Numbers in stat blocks become buttons that roll and show the
 * result right beside them (and in the dice tray history); DMs using real dice can ignore them.
 */
import { Dices } from 'lucide-react'
import { Fragment } from 'react'
import { useUi } from '../state/UiContext'
import { SpellLink } from './SpellLink'

/** A single inline roll button, e.g. "+5" (d20+5) or "2d6 + 3". */
export function RollChip({ notation, label, children, title }) {
  const { roll } = useUi()
  return (
    <button
      type="button"
      className="roll-chip"
      title={title || `Roll ${notation}`}
      onClick={(event) => {
        event.stopPropagation()
        // The result appears right next to this button.
        roll(notation, label, { anchor: event.currentTarget })
      }}
    >
      {children}
    </button>
  )
}

/** Patterns turned into roll buttons inside stat block text. */
const ROLL_PATTERN = /([+-]\d+) to hit|\((\d+d\d+(?:\s*[+−-]\s*\d+)?)\)|\b(DC \d+)\b/g

/** Text with attack bonuses and damage dice turned into roll buttons. */
function rollPieces(text, label, keyBase = 0) {
  const pieces = []
  let last = 0
  for (const match of text.matchAll(ROLL_PATTERN)) {
    if (match.index > last) pieces.push(text.slice(last, match.index))
    const [whole, toHit, damage, dc] = match
    const key = keyBase + match.index
    if (toHit) {
      pieces.push(
        <Fragment key={key}>
          <RollChip notation={`1d20${toHit}`} label={`${label} — to hit`}>
            {toHit}
          </RollChip>{' '}
          to hit
        </Fragment>,
      )
    } else if (damage) {
      const notation = damage.replace(/−/g, '-').replace(/\s+/g, '')
      pieces.push(
        <Fragment key={key}>
          (
          <RollChip notation={notation} label={`${label} — damage`}>
            {damage}
          </RollChip>
          )
        </Fragment>,
      )
    } else if (dc) {
      pieces.push(
        <strong key={key} className="dc-text">
          {whole}
        </strong>,
      )
    }
    last = match.index + whole.length
  }
  if (last < text.length) pieces.push(text.slice(last))
  return pieces
}

/**
 * Renders stat block text with attack bonuses and damage dice clickable.
 * `label` is a prefix for the roll toast, e.g. "Goblin · Scimitar".
 * `spells`: a matcher from useSpellMatcher(); the spells it finds open their card.
 */
export function RollableText({ text, label, spells = null }) {
  if (!text) return null
  if (!spells) return <>{rollPieces(text, label)}</>
  const pieces = []
  let last = 0
  for (const { start, end, spell } of spells(text)) {
    if (start > last) pieces.push(...rollPieces(text.slice(last, start), label, last))
    pieces.push(
      <SpellLink key={`spell-${start}`} spell={spell}>
        {text.slice(start, end)}
      </SpellLink>,
    )
    last = end
  }
  if (last < text.length) pieces.push(...rollPieces(text.slice(last), label, last))
  return <>{pieces}</>
}

/** Small "roll" icon button used next to inputs (initiative, HP, etc.). */
export function RollIconButton({ onRoll, title = 'Roll' }) {
  return (
    <button type="button" className="btn btn--icon btn--ghost btn--sm" onClick={onRoll} title={title} aria-label={title}>
      <Dices size={16} />
    </button>
  )
}
