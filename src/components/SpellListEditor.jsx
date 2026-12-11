/**
 * Class spell lists in the homebrew library:
 * - SpellListEditor: a list of spell names as chips by level, each removable, with a box to paste
 *   more into (a copied table, a list of names, or several levels' tables one after another).
 *   "Add spells to list" reads the paste, adds what's new (spells the class already has are
 *   skipped) and closes the box. Spells not in the SRD or the homebrew library are highlighted with
 *   a button to add them, filled in from the paste. Used for a homebrew class's own list
 *   (HomebrewOptionEditor) and for additions to any class's list.
 * - SpellListAdditions: the dialog for a class's expanded spells (Tasha's expanded lists, a DM's
 *   own), saved in library.spellLists. They join the class's list everywhere (useSpellList), marked
 *   as expanded.
 */
import { useEffect, useState } from 'react'
import { Plus, Save, Sparkles, X } from 'lucide-react'
import { spellLevelsFor, spellRowsIn } from '../lib/characterOptionForms'
import { LEVEL_NAMES, SCHOOLS } from '../lib/spellParser'
import { cx } from '../lib/util'
import { useHomebrewOptions } from '../state/LibraryContext'
import { useSpellList } from '../state/useSpells'
import { useUi } from '../state/UiContext'
import HomebrewSpellEditor from './HomebrewSpellEditor'
import { Modal } from './ui'

/**
 * A new spell's starting fields from a pasted spell list row: level (a number, or null), and the
 * table's school, casting time, range, duration (concentration split off) and components.
 */
export function spellPrefill(row, level) {
  const out = {}
  if (level !== null && level !== undefined) out.level = LEVEL_NAMES[level]
  const school = SCHOOLS.find((s) => s.toLowerCase() === String(row.school || '').toLowerCase())
  if (school) out.school = school
  if (row.castingTime) out.castingTime = row.castingTime.replace(/^(\d+) (\w)/, (_, n, c) => `${n} ${c.toLowerCase()}`)
  if (row.range) out.range = row.range
  if (row.duration) {
    out.concentration = /concentration/i.test(row.duration)
    out.duration = row.duration.replace(/^concentration,?\s*/i, '').replace(/^\w/, (c) => c.toUpperCase())
  }
  if (row.components) out.components = row.components.replace(/\s*\(.*\)$/, '')
  return out
}

const levelLabel = (lv) => (lv === -1 ? 'Level not known' : lv === 0 ? 'Cantrips' : `${LEVEL_NAMES[lv]} level`)

/** Spell names grouped by level: Map(level or -1 -> [{ name, index, missing }]), lowest first. */
function byLevel(names, byName, info = {}) {
  const groups = new Map()
  for (const n of names) {
    const spell = byName.get(n.toLowerCase())
    const lv = spell ? spell.level : info[n.toLowerCase()]?.level ? LEVEL_NAMES.indexOf(info[n.toLowerCase()].level) : -1
    groups.set(lv, [...(groups.get(lv) || []), { name: spell?.name || n, index: spell?.index, missing: !spell }])
  }
  return [...groups].sort(([a], [b]) => (a === -1) - (b === -1) || a - b)
}

/**
 * names: the list (spell names); onChange(names). className: the class, filled in on new spells.
 * label: the field's label. expanded: chips are marked as expanded spells (additions to a list).
 * The class's own spells (those naming it, before any list) are shown folded away, and a paste
 * skips them.
 */
export function SpellListEditor({ names, onChange, className = '', label = 'Spell list', expanded = false, focusKey = 'spellList' }) {
  const { openDetails } = useUi()
  const spells = useSpellList({ raw: true })
  const [paste, setPaste] = useState('')
  const [pasting, setPasting] = useState(!names.length)
  const [adding, setAdding] = useState(null) // a missing spell's name, being added as homebrew
  const [info, setInfo] = useState({}) // lowercase name -> new spell fields, from the pastes
  const [skipped, setSkipped] = useState(null) // how many pasted spells the class already had
  const byName = new Map((spells.data || []).map((s) => [s.name.toLowerCase(), s]))
  // Spells that name the class themselves. For expanded spells, homebrew ones are expanded spells
  // too (shown with the additions, changed by editing the spell); the rest are the class's own.
  const naming = className ? (spells.data || []).filter((s) => s.classes.includes(className) && !names.some((n) => n.toLowerCase() === s.name.toLowerCase())) : []
  const fromSpells = expanded ? naming.filter((s) => s.homebrew) : []
  const base = naming.filter((s) => !fromSpells.includes(s))

  const addPasted = () => {
    const rows = spellRowsIn(paste)
    if (!rows.length) return
    const levels = spellLevelsFor(rows, (n) => byName.get(n.toLowerCase())?.level)
    const have = new Set([...names, ...naming.map((s) => s.name)].map((n) => n.toLowerCase()))
    const fresh = rows.filter((r) => !have.has(r.name.toLowerCase())).map((r) => r.name)
    onChange([...names, ...fresh])
    setInfo((i) => ({ ...i, ...Object.fromEntries(rows.map((r) => [r.name.toLowerCase(), spellPrefill(r, levels.get(r.name.toLowerCase()))])) }))
    setSkipped(rows.length - fresh.length)
    setPaste('')
    setPasting(false)
  }
  const remove = (name) => onChange(names.filter((n) => n !== name))
  const missingCount = spells.data ? names.filter((n) => !byName.has(n.toLowerCase())).length : 0

  const chip = (s, removable) => (
    <span key={s.name} className={cx('ho-spell-chip', s.missing && 'is-missing', removable && expanded && !s.missing && 'is-expanded')}>
      {s.missing ? (
        <button type="button" className="ho-spell-chip__name" title={`Add ${s.name} as a homebrew spell`} onClick={() => setAdding(s.name)}>
          <Plus size={12} aria-hidden="true" /> {s.name}
        </button>
      ) : (
        <button type="button" className="ho-spell-chip__name" title={`Read ${s.name}`} onClick={() => openDetails({ type: 'spell', index: s.index, name: s.name })}>
          {removable && expanded && <Sparkles size={11} aria-hidden="true" />} {s.name}
        </button>
      )}
      {removable && (
        <button type="button" className="ho-spell-chip__remove" aria-label={`Remove ${s.name} from the list`} title="Remove from the list" onClick={() => remove(s.name)}>
          <X size={12} />
        </button>
      )}
    </span>
  )

  return (
    <div className="field ho-spell-list">
      <span className="field__label">{label}</span>
      {names.length > 0 ? (
        <>
          <p className="field__hint">
            {names.length} spell{names.length === 1 ? '' : 's'}
            {expanded ? ' added' : ''}
            {missingCount > 0 && <> · {missingCount} not in the SRD or your homebrew yet: click one to add it</>}
            {skipped ? <> · {skipped} pasted spell{skipped === 1 ? ' was' : 's were'} already on the list</> : null}.
          </p>
          {byLevel(names, byName, info).map(([lv, list]) => (
            <div key={lv} className="ho-spell-group">
              <span className="ho-spell-group__label">{levelLabel(lv)}</span>
              <div className="ho-missing__list">{list.map((s) => chip(s, true))}</div>
            </div>
          ))}
        </>
      ) : (
        !pasting && <p className="field__hint">{skipped ? `All ${skipped} pasted spells were already on the list.` : 'No spells yet.'}</p>
      )}
      {fromSpells.length > 0 && (
        <div className="ho-spell-group">
          <span className="ho-spell-group__label">Your homebrew spells that name {className}</span>
          <div className="ho-missing__list">
            {fromSpells.map((s) => (
              <span key={s.index} className="ho-spell-chip is-expanded" title="On the list because the spell names this class: edit the spell to change that">
                <button type="button" className="ho-spell-chip__name" onClick={() => openDetails({ type: 'spell', index: s.index, name: s.name })}>
                  <Sparkles size={11} aria-hidden="true" /> {s.name}
                  {s.level > 0 && <span className="ho-missing__level">{LEVEL_NAMES[s.level]}</span>}
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
      {pasting ? (
        <div className="ho-spell-paste">
          <textarea
            data-focus={focusKey}
            className="textarea homebrew-section"
            value={paste}
            placeholder={'Paste spells: a whole spell list or a copied table (one level’s tab at a time, or several one after another), or names one per line or comma-separated, under headings like “1st Level”. Spells already on the list are skipped.'}
            onChange={(e) => setPaste(e.target.value)}
          />
          <div className="ho-spell-paste__actions">
            {/* Needs the spell list loaded, to know which pasted spells the class already has. */}
            <button type="button" className="btn btn--gold btn--sm" disabled={!paste.trim() || !spells.data} onClick={addPasted}>
              <Plus size={14} /> {spells.data ? 'Add spells to list' : 'Loading spells…'}
            </button>
            {names.length > 0 && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPasting(false)}>
                Cancel
              </button>
            )}
          </div>
        </div>
      ) : (
        <button type="button" className="btn btn--subtle btn--sm ho-spell-more" data-focus={focusKey} onClick={() => setPasting(true)}>
          <Plus size={14} /> Add more spells
        </button>
      )}
      {base.length > 0 && (
        <details className="ho-spell-base">
          <summary>
            {className}’s own spells ({base.length}){expanded ? ': already on the list' : ', from spells that name it'}
          </summary>
          {byLevel(
            base.map((s) => s.name),
            byName,
          ).map(([lv, list]) => (
            <div key={lv} className="ho-spell-group">
              <span className="ho-spell-group__label">{levelLabel(lv)}</span>
              <div className="ho-missing__list">{list.map((s) => chip(s, false))}</div>
            </div>
          ))}
        </details>
      )}
      <HomebrewSpellEditor
        open={!!adding}
        onClose={() => setAdding(null)}
        initial={adding ? { name: adding, ...(className ? { classes: className } : {}), ...(info[adding.toLowerCase()] || {}) } : null}
      />
    </div>
  )
}

/** The dialog for a class's expanded spells: spells added to its list, saved in library.spellLists. */
export function SpellListAdditions({ classDef, open, onClose }) {
  const { toast } = useUi()
  const store = useHomebrewOptions('spellLists')
  const entry = classDef ? store.list.find((l) => l.class === classDef.index && !l.shared) : null // the player's own; a DM's shared list still applies
  const [names, setNames] = useState([])
  const spells = useSpellList({ raw: true })

  useEffect(() => {
    if (open) setNames((entry?.spells || []).map((s) => s.name))
    // Read when the dialog opens; later library changes don't reset what's being edited.
  }, [open])

  if (!classDef) return null
  const save = () => {
    const byName = new Map((spells.data || []).map((s) => [s.name.toLowerCase(), s]))
    const list = names.map((n) => {
      const s = byName.get(n.toLowerCase())
      return { index: s?.index || n.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name: s?.name || n }
    })
    if (list.length) store.save({ index: `list-${classDef.index}`, class: classDef.index, className: classDef.name, spells: list, homebrew: true })
    else if (entry) store.remove(entry.index)
    toast(list.length ? `${classDef.name}’s expanded spells saved (${list.length})` : `${classDef.name}’s expanded spells removed`, { tone: 'success' })
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={`${classDef.name}: expanded spells`}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={save}>
            <Save size={16} /> Save expanded spells
          </button>
        </>
      }
    >
      <div className="homebrew-form">
        <p className="ho-expanded-note">
          <Sparkles size={14} aria-hidden="true" />
          <span>
            Spells added here join the {classDef.name} spell list for all your characters, marked as <strong>expanded</strong> (like the expanded spell lists in Tasha’s Cauldron of Everything). Your homebrew spells that name {classDef.name} count too. Check with your DM which ones your table allows.
          </span>
        </p>
        <SpellListEditor names={names} onChange={setNames} className={classDef.name} label="Expanded spells" expanded focusKey="expandedSpells" />
      </div>
    </Modal>
  )
}
