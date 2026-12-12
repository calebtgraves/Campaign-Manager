/**
 * Combat tracker: initiative, turns and rounds, HP and temp HP, conditions
 * (with optional durations), concentration reminders, death saves, a combat
 * log and keyboard shortcuts. Every number can be rolled in the app or typed in.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BookOpen,
  Brain,
  ChevronLeft,
  ChevronRight,
  Coins,
  Crown,
  Dices,
  Eye,
  Flag,
  Keyboard,
  Play,
  Plus,
  Shield,
  Skull,
  Swords,
  Tombstone,
  Trash2,
  UserPlus,
  UserRound,
  Users,
  X,
  Sparkles,
} from 'lucide-react'
import { getConditions } from '../lib/api'
import {
  customCombatant,
  DAMAGE_TYPES,
  damageText,
  DEFENSES,
  defeatedXp,
  defenseAgainst,
  hpChanges,
  PHYSICAL_TYPES,
  emptyCombat,
  healthState,
  monsterCombatants,
  nextTurn,
  npcCombatant,
  numberDuplicates,
  partyCombatant,
  previousTurn,
  rollInitiative,
  sortCombatants,
} from '../lib/combat'
import { useAsync, useHotkeys } from '../lib/hooks'
import { treasureTier } from '../lib/rules'
import { cx, signed, uid } from '../lib/util'
import { npcTagline } from '../lib/npc'
import { useCampaign } from '../state/CampaignContext'
import { setLinkedConditions } from '../lib/campaignApi'
import { useMonsterList } from '../state/useMonsters'
import { useUi } from '../state/UiContext'
import { useActions } from '../state/useActions'
import { MonsterPicker } from '../components/Pickers'
import StatBlock from '../components/StatBlock'
import HpDialog from '../components/HpDialog'
import { EmptyState, Field, Modal, OpenTarget, PageHeader, SearchInput, Segmented, Toggle } from '../components/ui'
import '../styles/combat.css'

const KIND_LABEL = { pc: 'PC', monster: 'Creature', npc: 'NPC', lair: 'Lair' }

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function HpBar({ c }) {
  if (c.hp === null) return null
  const pct = c.maxHp ? Math.max(0, Math.min(100, (c.hp / c.maxHp) * 100)) : 0
  const tempPct = c.maxHp ? Math.min(100, ((c.tempHp || 0) / c.maxHp) * 100) : 0
  return (
    <div className="hp-bar" aria-hidden="true">
      <div className={cx('hp-bar__fill', `hp--${healthState(c)}`)} style={{ width: `${pct}%` }} />
      {tempPct > 0 && <div className="hp-bar__temp" style={{ width: `${tempPct}%` }} />}
    </div>
  )
}

function InitiativeInput({ value, onCommit, autoFocus }) {
  const [draft, setDraft] = useState(value ?? '')
  useEffect(() => setDraft(value ?? ''), [value])
  const commit = () => onCommit(draft === '' ? null : Number(draft))
  return (
    <input
      className="init-input"
      type="number"
      value={draft}
      placeholder="—"
      autoFocus={autoFocus}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      aria-label="Initiative"
    />
  )
}

function ConditionPicker({ conditions, onAdd, onClose }) {
  const [rounds, setRounds] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    // The wrapper holds the "+ Condition" button too: pressing it again toggles the picker shut
    // (closing here as well would close, then reopen it on the click).
    const close = (e) => !ref.current?.parentElement?.contains(e.target) && onClose()
    const onKey = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('pointerdown', close, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  return (
    <div className="condition-picker menu" ref={ref}>
      <div className="condition-picker__rounds">
        <label>
          Lasts
          <input className="input input--number" type="number" min="1" placeholder="∞" value={rounds} onChange={(e) => setRounds(e.target.value)} />
          rounds
        </label>
      </div>
      <div className="condition-picker__grid">
        {(conditions || []).map((cond) => (
          <button
            key={cond.index}
            className="chip"
            title={cond.desc?.join(' ').replace(/- /g, '')}
            onClick={() => onAdd({ index: cond.index, name: cond.name, rounds: rounds ? Number(rounds) : null })}
          >
            {cond.name}
          </button>
        ))}
        <button className="chip" onClick={() => onAdd({ index: 'concentrating', name: 'Concentrating', rounds: rounds ? Number(rounds) : null })}>
          Concentrating
        </button>
      </div>
    </div>
  )
}

function CombatantRow({ c, isTurn, setup, conditions, onChange, onRemove, onHp, onView }) {
  const { openDetails } = useUi()
  const [picking, setPicking] = useState(false)
  const rowRef = useRef(null)

  useEffect(() => {
    if (isTurn) rowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [isTurn])

  const dying = c.kind === 'pc' && c.tracked && c.hp === 0

  // Clicking anywhere on a card with a stat block shows it, except on the card's own controls.
  const viewable = !!c.monsterIndex
  const onCardClick = (e) => {
    if (!viewable || e.target.closest('button, input, select, textarea, label, a, .condition-picker, .modal')) return
    onView()
  }

  return (
    <li
      ref={rowRef}
      className={cx('combatant', `combatant--${c.kind}`, isTurn && 'is-turn', c.defeated && 'is-defeated', viewable && 'is-viewable')}
      onClick={onCardClick}
      title={viewable ? 'Show stat block' : undefined}
    >
      <div className="combatant__init">
        <InitiativeInput value={c.initiative} onCommit={(initiative) => onChange({ initiative }, true)} />
        {/* Players roll their own initiative; everyone else can be rolled here. */}
        {c.kind !== 'pc' && (
          <button className="combatant__roll" onClick={() => onChange({ initiative: rollInitiative(c) }, true)} title={`Roll initiative (d20${signed(c.initBonus)})`}>
            <Dices size={13} />
          </button>
        )}
      </div>

      <div className="combatant__main">
        <div className="combatant__title">
          <button className="combatant__name" onClick={onView} disabled={!viewable} title={viewable ? 'Show stat block' : undefined}>
            {c.name}
          </button>
          {viewable && <Eye size={15} className="combatant__eye" aria-hidden="true" />}
          <span className={cx('kind-badge', `kind-badge--${c.kind}`)}>{KIND_LABEL[c.kind] || c.kind}</span>
          {c.kind === 'pc' && c.playerName && <span className="faint small">{c.playerName}</span>}
        </div>

        <div className="combatant__conditions">
          {c.concentrating && (
            <span className="condition condition--conc">
              <button className="condition__name" onClick={() => openDetails({ type: 'condition', index: 'concentrating', name: 'Concentration' })} title="How concentration works">
                <Brain size={12} /> Concentrating
              </button>
              <button className="condition__remove" onClick={() => onChange({ concentrating: false })} title="End concentration" aria-label="End concentration">
                <X size={11} />
              </button>
            </span>
          )}
          {c.conditions.map((cond) => (
            <span key={cond.index} className="condition">
              <button className="condition__name" onClick={() => openDetails({ type: 'condition', index: cond.index, name: cond.name })} title={`What does ${cond.name.toLowerCase()} do?`}>
                {cond.name}
                {cond.rounds ? <span className="condition__rounds">{cond.rounds}</span> : null}
              </button>
              <button
                className="condition__remove"
                onClick={() => onChange({ conditions: c.conditions.filter((x) => x.index !== cond.index) }, false, `${c.name} is no longer ${cond.name.toLowerCase()}`)}
                title={`Remove ${cond.name.toLowerCase()}`}
                aria-label={`Remove ${cond.name}`}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          <div className="condition-add">
            <button className="condition condition--add" onClick={() => setPicking((p) => !p)}>
              <Plus size={12} /> Condition
            </button>
            {picking && (
              <ConditionPicker
                conditions={conditions}
                onClose={() => setPicking(false)}
                onAdd={(cond) => {
                  setPicking(false)
                  if (cond.index === 'concentrating') return onChange({ concentrating: true }, false, `${c.name} is concentrating`)
                  if (c.conditions.some((x) => x.index === cond.index)) return
                  onChange({ conditions: [...c.conditions, cond] }, false, `${c.name} is ${cond.name.toLowerCase()}${cond.rounds ? ` (${cond.rounds} rounds)` : ''}`)
                }}
              />
            )}
          </div>
        </div>

        {dying && (
          <div className="death-saves">
            <span>Death saves</span>
            {['success', 'fail'].map((kind) => (
              <div key={kind} className={cx('death-saves__track', `is-${kind}`)}>
                {[0, 1, 2].map((i) => (
                  <button
                    key={i}
                    className={cx('death-saves__pip', i < c.deathSaves[kind] && 'is-filled')}
                    onClick={() => onChange({ deathSaves: { ...c.deathSaves, [kind]: i < c.deathSaves[kind] ? i : i + 1 } })}
                    aria-label={`${kind} ${i + 1}`}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="combatant__ac" title={c.linked ? 'Armor Class, from the player’s sheet' : 'Armor Class'}>
        <Shield size={15} />
        {c.linked ? (
          <span className="ac-input ac-input--readonly">{c.ac ?? '—'}</span>
        ) : (
        <input
          className="ac-input"
          type="number"
          value={c.ac ?? ''}
          placeholder="—"
          onChange={(e) => onChange({ ac: e.target.value === '' ? null : Number(e.target.value) })}
          aria-label="Armor class"
        />
        )}
      </div>

      <div className="combatant__hp">
        {c.hp === null && c.sheetHp ? (
          // A linked player's hit points: shown from their sheet, changed only by the player.
          <div className="hp-button hp-button--readonly" title="From the player’s sheet: the player keeps track of these">
            <span className="hp-button__numbers">
              <strong>{c.sheetHp.hp}</strong>
              <span>/ {c.sheetHp.maxHp}</span>
              {c.sheetHp.tempHp > 0 && <span className="hp-button__temp">+{c.sheetHp.tempHp}</span>}
            </span>
            <HpBar c={c.sheetHp} />
          </div>
        ) : c.hp === null ? (
          c.kind === 'pc' ? (
            <span className="combatant__external" title="This player tracks their own sheet">
              Player-tracked
            </span>
          ) : (
            <span className="combatant__external" title="No hit points tracked (no stat block or max HP)">
              Untracked
            </span>
          )
        ) : (
          <button className="hp-button" onClick={onHp} title="Damage or heal (D / H on the active turn)">
            <span className="hp-button__numbers">
              <strong>{c.hp}</strong>
              <span>/ {c.maxHp}</span>
              {c.tempHp > 0 && <span className="hp-button__temp">+{c.tempHp}</span>}
            </span>
            <HpBar c={c} />
          </button>
        )}
      </div>

      <div className="combatant__actions">
        <button
          className={cx('btn btn--ghost btn--icon btn--sm', c.defeated && 'is-on')}
          onClick={() => onChange({ defeated: !c.defeated }, false, c.defeated ? `${c.name} is back in the fight` : `${c.name} is defeated`)}
          title={c.defeated ? 'Mark as active' : 'Mark as defeated'}
        >
          <Skull size={15} />
        </button>
        <button className="btn btn--ghost btn--icon btn--sm" onClick={onRemove} title="Remove from combat">
          <Trash2 size={15} />
        </button>
      </div>
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* Modals                                                              */
/* ------------------------------------------------------------------ */

const DEFENSE_CHIP = {
  normal: { label: '—', short: '—', title: 'No resistance or immunity' },
  resist: { label: 'Resist ½', short: '½', title: 'Resistant: takes half' },
  immune: { label: 'Immune', short: '0', title: 'Immune: takes none' },
  vuln: { label: 'Vuln ×2', short: '×2', title: 'Vulnerable: takes double' },
}
const typeName = (t) => t || 'untyped'

/**
 * The combat tracker's hit point dialog: the shared HpDialog plus a damage type (each target's
 * resistances, immunities and vulnerabilities come from its stat block, and can be clicked to
 * change) and area-effect targets, each with Saved (½) and a preview of its HP after the hit.
 */
function HpModal({ open, onClose, target, combatants, monsters, onApply }) {
  const [targets, setTargets] = useState([])
  const [saved, setSaved] = useState([])
  // Damage types picked (none = untyped). With two or more, each gets its own amount and the wheel shows the total.
  const [picked, setPicked] = useState([])
  const [split, setSplit] = useState({})
  const [amount, setAmount] = useState('')
  const [magical, setMagical] = useState(false)
  const [overrides, setOverrides] = useState({})
  // Just the clicked combatant until the DM asks for area damage.
  const [area, setArea] = useState(false)

  useEffect(() => {
    if (open && target) {
      setArea(false)
      setTargets([target.id])
      setSaved([])
      setPicked([])
      setSplit({})
      setAmount('')
      setMagical(false)
      setOverrides({})
    }
  }, [open, target])

  if (!target) return null
  // Who can be hit: anyone whose HP the app tracks, or who's concentrating (for the save).
  const others = combatants.filter((c) => c.hp !== null || c.concentrating)
  const statOf = (c) => (c.monsterIndex ? monsters?.find((m) => m.index === c.monsterIndex) : null)
  const multi = picked.length > 1
  const num = (v) => Math.max(0, Math.floor(Number(v) || 0))
  const total = multi ? picked.reduce((sum, t) => sum + num(split[t]), 0) : num(amount)
  const types = picked.length ? picked : [null]
  const togglePicked = (t) => setPicked((list) => (list.includes(t) ? list.filter((x) => x !== t) : [...list, t]))
  // Defences are per target and per type: from the stat block, or set by the DM (overrides["id|type"]).
  const key = (c, t) => `${c.id}|${t || ''}`
  const autoDefense = (c, t) => defenseAgainst(statOf(c), t, magical)
  const defenseOf = (c, t) => overrides[key(c, t)] || autoDefense(c, t)
  const defenses = Object.fromEntries(others.map((c) => [c.id, Object.fromEntries(types.map((t) => [t || '', defenseOf(c, t)]))]))
  const toggle = (setter, id) => setter((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))
  const cycleDefense = (c, t) => {
    const next = DEFENSES[(DEFENSES.indexOf(defenseOf(c, t)) + 1) % DEFENSES.length]
    setOverrides((o) => ({ ...o, [key(c, t)]: next === autoDefense(c, t) ? undefined : next }))
  }
  const parts = (value) => (multi ? picked.map((t) => ({ amount: num(split[t]), type: t })) : [{ amount: value, type: picked[0] || null }])
  const label = picked.length ? `${picked.join(' + ')} damage` : 'Damage'
  const pick = (ids) => setTargets(ids)
  const creatures = others.filter((c) => c.kind !== 'pc').map((c) => c.id)
  const canArea = others.length > 1
  const single = () => {
    setArea(false)
    setTargets([target.id])
  }

  return (
    <HpDialog
      open={open}
      onClose={onClose}
      title={area && targets.length > 1 ? `Hit points · ${targets.length} targets` : `Hit points · ${target.name}`}
      size={area ? 'md' : 'sm'}
      amount={multi ? String(total || '') : amount}
      onAmountChange={multi ? () => {} : setAmount}
      // Their stat block floats alongside, with damage vulnerabilities / resistances / immunities called out.
      aside={target.monsterIndex ? <StatBlock index={target.monsterIndex} compact highlightDefenses /> : null}
      onApply={(mode, value) => onApply(mode, value, { targetIds: targets, saved, defenses, parts: parts(value) })}
    >
      {(amount) => (
        <>
          <div className="hp-type">
            <p className="field__label">Damage type</p>
            <div className="hp-type__chips" role="group" aria-label="Damage types">
              <button type="button" aria-pressed={!picked.length} className={cx('chip', !picked.length && 'is-active')} onClick={() => setPicked([])}>
                Untyped
              </button>
              {DAMAGE_TYPES.map((t) => (
                <button key={t} type="button" aria-pressed={picked.includes(t)} className={cx('chip', picked.includes(t) && 'is-active')} onClick={() => togglePicked(t)}>
                  {t}
                </button>
              ))}
            </div>
            {multi && (
              <div className="hp-split">
                {picked.map((t) => (
                  <label key={t} className="hp-split__part">
                    <span>{t}</span>
                    <input className="input" inputMode="numeric" placeholder="0" value={split[t] ?? ''} aria-label={`${t} damage`} onChange={(e) => setSplit((v) => ({ ...v, [t]: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />
                  </label>
                ))}
              </div>
            )}
            {types.some((t) => PHYSICAL_TYPES.includes(t)) && (
              <label className="hp-type__magic">
                <input type="checkbox" className="checkbox" checked={magical} onChange={(e) => setMagical(e.target.checked)} />
                Magical, silvered or adamantine (gets past “nonmagical” resistances)
              </label>
            )}
          </div>

          <div className="hp-targets">
            <div className="hp-targets__head">
              <p className="field__label">{area ? 'Targets' : 'Target'}</p>
              {canArea && !area && (
                <button type="button" className="btn btn--subtle btn--sm" onClick={() => setArea(true)}>
                  <Users size={14} /> Area damage
                </button>
              )}
              {area && (
                <div className="hp-targets__quick">
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => pick(others.map((c) => c.id))}>
                    All
                  </button>
                  {creatures.length > 0 && creatures.length < others.length && (
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => pick(creatures)}>
                      Creatures
                    </button>
                  )}
                  <button type="button" className="btn btn--ghost btn--sm" onClick={single}>
                    Just {target.name}
                  </button>
                </div>
              )}
            </div>
            <ul className="hp-targets__list">
              {(area ? others : [target]).map((c) => {
                const on = targets.includes(c.id)
                const taken = damageText(parts(amount), { saved: saved.includes(c.id), defenses: defenses[c.id] }).total
                const after = c.hp === null ? null : Math.max(0, c.hp - Math.max(0, taken - (c.tempHp || 0)))
                return (
                  <li key={c.id} className={cx('hp-target', on && 'is-on')}>
                    {area && <input type="checkbox" className="checkbox" checked={on} onChange={() => toggle(setTargets, c.id)} aria-label={`Hit ${c.name}`} />}
                    <span className="hp-target__name" onClick={() => area && toggle(setTargets, c.id)}>
                      {c.name}
                    </span>
                    {on && (
                      <>
                        <button type="button" className={cx('chip', saved.includes(c.id) && 'is-active')} onClick={() => toggle(setSaved, c.id)} title="Made their save: takes half">
                          ½
                        </button>
                      </>
                    )}
                    <span className="hp-target__hp mono small">
                      {c.hp === null ? (
                        <span className="faint">untracked</span>
                      ) : on && amount ? (
                        <>
                          <span className="hp-target__taken">−{taken}</span> {c.hp} → <strong className={cx(after === 0 && 'is-down')}>{after}</strong>
                          <span className="faint">/{c.maxHp}</span>
                        </>
                      ) : (
                        <span className="faint">
                          {c.hp}/{c.maxHp}
                        </span>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        </>
      )}
    </HpDialog>
  )
}

function AddCombatantModal({ open, onClose, onAdd }) {
  const [form, setForm] = useState({ name: '', initBonus: 0, ac: '', hp: '', kind: 'npc' })
  useEffect(() => {
    if (open) setForm({ name: '', initBonus: 0, ac: '', hp: '', kind: 'npc' })
  }, [open])
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const submit = (e) => {
    e.preventDefault()
    if (!form.name.trim()) return
    onAdd({ ...form, name: form.name.trim(), initBonus: form.kind === 'pc' ? 0 : form.initBonus })
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a combatant"
      size="sm"
      footer={
        <button className="btn btn--primary" onClick={submit}>
          Add
        </button>
      }
    >
      <form className="stack" onSubmit={submit}>
        <Field label="Name">
          <input className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Captain Vex, Lair action…" />
        </Field>
        <Field label="Kind">
          <Segmented
            value={form.kind}
            onChange={(kind) => set({ kind, ...(kind === 'lair' ? { name: form.name || 'Lair action', initBonus: 0 } : {}) })}
            options={[
              { value: 'npc', label: 'NPC' },
              { value: 'monster', label: 'Creature' },
              { value: 'pc', label: 'PC' },
              { value: 'lair', label: 'Lair' },
            ]}
            label="Kind"
          />
        </Field>
        <div className="form-grid">
          {/* Players roll their own initiative, so a PC has no bonus to enter. */}
          {form.kind !== 'pc' && (
            <Field label="Init bonus">
              <input className="input" type="number" value={form.initBonus} onChange={(e) => set({ initBonus: e.target.value })} />
            </Field>
          )}
          <Field label="AC">
            <input className="input" type="number" value={form.ac} onChange={(e) => set({ ac: e.target.value })} placeholder="—" />
          </Field>
          <Field label="Max HP">
            <input className="input" type="number" value={form.hp} onChange={(e) => set({ hp: e.target.value })} placeholder="untracked" />
          </Field>
        </div>
        {form.kind === 'lair' && <p className="small faint">Lair actions happen on initiative count 20 — set its initiative to 20 after adding.</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/** Picks NPCs from the campaign roster to join the fight. Stays open so several can join. */
function NpcPickerModal({ open, onClose, npcs, monsters, inFight, onAdd, onManage }) {
  const { openDetails } = useUi()
  const [query, setQuery] = useState('')
  useEffect(() => {
    if (open) setQuery('')
  }, [open])
  const shown = npcs.filter((n) => !query || `${n.name} ${n.occupation} ${n.race}`.toLowerCase().includes(query.toLowerCase()))
  const statName = (index) => monsters?.find((m) => m.index === index)?.name || index.replace(/-/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add an NPC"
      footer={
        <>
          <button className="btn btn--ghost" onClick={onManage}>
            <UserRound size={16} /> Open NPCs page
          </button>
          <div className="grow" />
          <button className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {npcs.length === 0 ? (
        <EmptyState icon={UserRound} title="Your roster is empty">
          NPCs you save on the NPCs page can join fights from here.
        </EmptyState>
      ) : (
        <div className="stack">
          {npcs.length > 5 && <SearchInput value={query} onChange={setQuery} placeholder="Search your NPCs…" autoFocus />}
          <ul className="npc-pick-list">
            {shown.map((n) => {
              const present = inFight.has(n.id)
              const stats = n.statBlock && statName(n.statBlock)
              // Their stat block's AC and HP come from the monster list, so wait for it.
              const waiting = !!n.statBlock && !monsters
              return (
                <li key={n.id} className={cx(n.dead && 'is-dead')}>
                  <OpenTarget onClick={() => openDetails({ type: 'npc', id: n.id, name: n.name })} title={`View ${n.name}`}>
                    <span className="grow">
                      <span className="open-target__title">
                        {n.dead && <Tombstone size={13} aria-label="Dead" />} {n.name}
                      </span>
                      <span className="open-target__meta npc-pick-list__meta">
                        {npcTagline(n)}
                        {stats ? ` · ${stats} stat block` : ' · no stat block'}
                      </span>
                    </span>
                  </OpenTarget>
                  {present ? (
                    <span className="badge">In the fight</span>
                  ) : (
                    <button
                      className="btn btn--subtle btn--sm"
                      onClick={() => onAdd(n)}
                      disabled={n.dead || waiting}
                      title={
                        n.dead
                          ? 'Dead NPCs can’t join combat. Mark them alive on the NPCs page'
                          : waiting
                            ? 'Loading stat blocks…'
                            : `Add ${n.name} to the fight`
                      }
                    >
                      <Plus size={14} /> {waiting ? 'Loading…' : 'Add'}
                    </button>
                  )}
                </li>
              )
            })}
            {shown.length === 0 && <li className="faint small">No matches.</li>}
          </ul>
        </div>
      )}
    </Modal>
  )
}

function EndCombatModal({ open, onClose, combat, party, npcs, settings, onConfirm }) {
  const [logIt, setLogIt] = useState(true)
  const [advance, setAdvance] = useState(settings.advanceClockAfterCombat)
  const useXp = settings.useXp !== false
  /*
   * NPCs who went down (0 HP or marked defeated). Each can:
   *  - die (roster NPCs): by the rules they do, unless the attacker chose to knock them
   *    out, so this starts ticked and the DM unticks the spared;
   *  - award XP (when XP is on): ticked, since a downed NPC was usually an enemy;
   *    untick allies.
   */
  const downed = useMemo(() => {
    const seen = new Set()
    return combat.combatants
      .filter((c) => c.kind === 'npc' && (c.defeated || c.hp === 0))
      .map((c) => {
        const npc = c.npcId && npcs.find((n) => n.id === c.npcId)
        const canDie = !!npc && !npc.dead && !seen.has(c.npcId)
        if (canDie) seen.add(c.npcId)
        return { c, canDie, earnsXp: useXp && c.xp > 0 }
      })
      .filter((row) => row.canDie || row.earnsXp)
  }, [combat.combatants, npcs, useXp])
  const [deaths, setDeaths] = useState(() => downed.filter((r) => r.canDie).map((r) => r.c.id))
  const [awards, setAwards] = useState(() => downed.filter((r) => r.earnsXp).map((r) => r.c.id))
  const toggle = (set) => (id) => set((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))
  const confirm = (loot) =>
    onConfirm({
      logIt,
      advance,
      loot,
      deaths: downed.filter((r) => r.canDie && deaths.includes(r.c.id)).map((r) => r.c.npcId),
      awards: useXp ? awards : [],
    })
  const xp = defeatedXp(combat, awards)
  const pcs = combat.combatants.filter((c) => c.kind === 'pc').length || party.length || 1
  const defeated = combat.combatants.filter((c) => c.kind !== 'pc' && (c.defeated || c.hp === 0))
  const seconds = Math.max(1, combat.round) * 6
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="End combat"
      size="sm"
      footer={
        <>
          <button className="btn btn--subtle" onClick={() => confirm(true)}>
            <Coins size={16} /> End &amp; roll loot
          </button>
          <button className="btn btn--primary" onClick={() => confirm(false)}>
            <Flag size={16} /> End combat
          </button>
        </>
      }
    >
      <div className="stack">
        <dl className="end-summary">
          <div>
            <dt>Rounds</dt>
            <dd>{combat.round}</dd>
          </div>
          <div>
            <dt>Game time</dt>
            <dd>{seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)} min`}</dd>
          </div>
          <div>
            <dt>Defeated</dt>
            <dd>{defeated.length}</dd>
          </div>
          {useXp && (
            <div>
              <dt>XP each</dt>
              <dd>{Math.floor(xp / pcs).toLocaleString()}</dd>
            </div>
          )}
        </dl>
        {downed.length > 0 && (
          <div className="hp-targets">
            <p className="field__label">Defeated NPCs</p>
            <p className="small faint">
              {downed.some((r) => r.canDie) && 'Dead NPCs are marked dead in your roster; untick anyone who was knocked out instead. '}
              {downed.some((r) => r.earnsXp) && 'Untick XP for allies.'}
            </p>
            {downed.map(({ c, canDie, earnsXp }) => (
              <div key={c.id} className="hp-target end-npc">
                <span className="grow">{c.name}</span>
                {canDie && (
                  <label className={cx('end-npc__check', deaths.includes(c.id) && 'is-on')}>
                    <input type="checkbox" className="checkbox" checked={deaths.includes(c.id)} onChange={() => toggle(setDeaths)(c.id)} aria-label={`Mark ${c.name} dead`} />
                    Dead
                  </label>
                )}
                {earnsXp && (
                  <label className={cx('end-npc__check', awards.includes(c.id) && 'is-on')}>
                    <input type="checkbox" className="checkbox" checked={awards.includes(c.id)} onChange={() => toggle(setAwards)(c.id)} aria-label={`Award XP for ${c.name}`} />
                    {c.xp.toLocaleString()} XP
                  </label>
                )}
              </div>
            ))}
          </div>
        )}
        <Toggle checked={logIt} onChange={setLogIt} label="Write a summary to the journal" />
        <Toggle checked={advance} onChange={setAdvance} label="Advance the in-game clock" description={`Adds ${Math.max(1, Math.ceil(seconds / 60))} minute(s)`} />
      </div>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function Combat() {
  const { campaign, update, addLog, advanceTime, takeLinkedCharacters } = useCampaign()
  const { toast, confirm } = useUi()
  const { runEncounter } = useActions()
  const navigate = useNavigate()
  const { data: conditions } = useAsync(getConditions, [])
  const { data: monsters } = useMonsterList()

  const [hpTarget, setHpTarget] = useState(null)
  const [addOpen, setAddOpen] = useState(false)
  const [npcOpen, setNpcOpen] = useState(false)
  const [endOpen, setEndOpen] = useState(false)
  const [viewId, setViewId] = useState(null)
  const [showKeys, setShowKeys] = useState(false)

  const { combat, settings, party } = campaign
  const setup = combat.active && combat.round === 0
  const current = combat.combatants.find((c) => c.id === combat.turnId)
  const viewed = combat.combatants.find((c) => c.id === viewId) || (current?.monsterIndex ? current : null)
  // A pinned stat block lasts until the turn moves on, then the side follows turns again.
  useEffect(() => setViewId(null), [combat.turnId])

  /** Applies a change to the combat state and optionally appends log lines. */
  const setCombat = (fn, ...logLines) =>
    update((c) => {
      const next = fn(c.combat)
      const lines = logLines.filter(Boolean).map((text) => ({ id: uid(), at: Date.now(), round: next.round, text }))
      return { ...c, combat: lines.length ? { ...next, log: [...lines, ...next.log].slice(0, 200) } : next }
    })

  /**
   * A player's linked character keeps its conditions on the character itself, so they show on the
   * player's sheet (and the player can clear them): the tracker reads and writes those, not the combatant's.
   * Its hit points stay the player's.
   */
  const linkedMemberOf = (c) => (c.kind === 'pc' ? party.find((m) => m.id === c.partyId && m.tracking === 'linked' && m.characterId) : null)
  const withLinkedConditions = (c) => {
    const member = linkedMemberOf(c)
    if (!member) return c
    // Its hit points and AC come from the sheet too, for the DM to see (the tracker never changes them).
    const sheetHp = member.maxHp ? { hp: member.hp ?? member.maxHp, maxHp: member.maxHp, tempHp: member.tempHp || 0 } : null
    return { ...c, conditions: member.conditions || [], sheetHp, linked: true, ac: member.ac ?? c.ac }
  }
  const setCharacterConditions = async (member, conditions, logText) => {
    try {
      const { character } = await setLinkedConditions(campaign.id, member.characterId, conditions)
      takeLinkedCharacters([character])
      if (logText) setCombat((cb) => cb, logText)
    } catch (error) {
      toast(`Couldn’t change ${member.name}’s conditions: ${error.message}`, { tone: 'danger' })
    }
  }

  const changeCombatant = (id, patch, resort = false, logText = null) => {
    const member = 'conditions' in patch && linkedMemberOf(combat.combatants.find((x) => x.id === id) || {})
    if (member) {
      const { conditions, ...rest } = patch
      setCharacterConditions(member, conditions, logText)
      if (!Object.keys(rest).length) return
      patch = rest
      logText = null
    }
    changeCombatantHere(id, patch, resort, logText)
  }

  const changeCombatantHere = (id, patch, resort = false, logText = null) =>
    setCombat((cb) => {
      let combatants = cb.combatants.map((x) => (x.id === id ? { ...x, ...patch } : x))
      if (resort && cb.round > 0) combatants = sortCombatants(combatants)
      return { ...cb, combatants }
    }, logText)

  const removeCombatant = (id) => {
    const target = combat.combatants.find((c) => c.id === id)
    setCombat((cb) => {
      let turnId = cb.turnId
      if (turnId === id) turnId = nextTurn(cb).turnId
      return { ...cb, turnId: turnId === id ? null : turnId, combatants: cb.combatants.filter((c) => c.id !== id) }
    }, `${target?.name} left the battle`)
  }

  /* ----- starting ----- */

  const startEmpty = () =>
    update((c) => ({ ...c, combat: { ...emptyCombat(), active: true, startedAt: Date.now(), name: 'Skirmish' } }))

  const addParty = () => {
    const present = new Set(combat.combatants.map((c) => c.partyId).filter(Boolean))
    const toAdd = party.filter((p) => p.active !== false && !present.has(p.id)).map(partyCombatant)
    if (!toAdd.length) return toast(party.length ? 'The whole party is already here' : 'Add characters on the Party page first', { tone: 'info' })
    setCombat((cb) => ({ ...(cb.active ? cb : { ...emptyCombat(), active: true, startedAt: Date.now(), name: 'Skirmish' }), combatants: [...cb.combatants, ...toAdd] }))
  }

  const addNpc = (npc) => {
    const summary = npc.statBlock && monsters?.find((m) => m.index === npc.statBlock)
    const created = npcCombatant(npc, summary, settings.monsterHp)
    const withInit = settings.autoRollInitiative ? { ...created, initiative: rollInitiative(created) } : created
    setCombat((cb) => {
      const combatants = [...cb.combatants, withInit]
      return { ...cb, combatants: cb.round > 0 ? sortCombatants(combatants) : combatants }
    }, !setup && `${npc.name} joined the battle`)
  }

  const rollMonsters = () =>
    setCombat((cb) => ({
      ...cb,
      combatants: cb.combatants.map((c) => (c.kind === 'pc' || c.initiative !== null ? c : { ...c, initiative: rollInitiative(c) })),
    }))

  const begin = async () => {
    const missing = combat.combatants.filter((c) => c.initiative === null)
    if (
      missing.length &&
      !(await confirm({
        title: 'Some initiative is missing',
        message: `${missing.map((m) => m.name).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no initiative yet. They’ll go last. Begin anyway?`,
        confirmLabel: 'Begin combat',
        cancelLabel: 'Go back',
      }))
    )
      return
    setCombat((cb) => {
      const combatants = sortCombatants(cb.combatants)
      const first = combatants.find((c) => !c.defeated)
      return { ...cb, combatants, round: 1, turnId: first?.id || null }
    }, 'Round 1 — roll for initiative is done, combat begins!')
  }

  /* ----- turns ----- */

  const advance = () => {
    if (!combat.active || setup) return
    const { turnId, round, newRound } = nextTurn(combat)
    const incoming = combat.combatants.find((c) => c.id === turnId)
    const incomingMember = incoming && linkedMemberOf(incoming)
    // Condition durations tick down at the start of the creature's own turn.
    const expired = []
    const remaining = []
    for (const cond of (incoming && withLinkedConditions(incoming).conditions) || []) {
      if (!cond.rounds) remaining.push(cond)
      else if (cond.rounds > 1) remaining.push({ ...cond, rounds: cond.rounds - 1 })
      else expired.push(cond.name)
    }
    setCombat(
      (cb) => ({
        ...cb,
        turnId,
        round,
        combatants: incomingMember ? cb.combatants : cb.combatants.map((c) => (c.id === turnId ? { ...c, conditions: remaining } : c)),
      }),
      newRound && `Round ${round} begins`,
      expired.length && `${incoming.name}: ${expired.join(', ')} wore off`,
    )
    // Anything with a duration changed (ticked down or wore off): save it on the character.
    if (incomingMember && withLinkedConditions(incoming).conditions.some((x) => x.rounds)) setCharacterConditions(incomingMember, remaining)
    if (expired.length) toast(`${incoming.name}: ${expired.join(', ')} wore off`, { tone: 'info' })
  }

  const goBack = () => {
    if (!combat.active || setup) return
    const { turnId, round } = previousTurn(combat)
    setCombat((cb) => ({ ...cb, turnId, round }))
  }

  /* ----- HP ----- */

  const applyHp = (mode, amount, choice) => {
    const { updated, messages, concentration } = hpChanges(combat.combatants, { mode, amount, ...choice })
    setCombat((cb) => ({ ...cb, combatants: cb.combatants.map((c) => updated.get(c.id) || c) }), ...messages)
    concentration.forEach((text) => toast(text, { tone: 'danger', duration: 6000 }))
  }

  /* ----- ending ----- */

  const endCombat = ({ logIt, advance: advanceClock, loot, deaths = [], awards = [] }) => {
    const useXp = settings.useXp !== false
    const defeated = combat.combatants.filter((c) => c.kind !== 'pc' && (c.defeated || c.hp === 0))
    const xp = defeatedXp(combat, awards)
    const pcs = combat.combatants.filter((c) => c.kind === 'pc').length || 1
    if (logIt) {
      const xpText = useXp ? ` ${xp.toLocaleString()} XP total (${Math.floor(xp / pcs).toLocaleString()} each).` : ''
      addLog({
        type: 'combat',
        title: `${combat.name || 'Combat'} ended after ${combat.round} round${combat.round === 1 ? '' : 's'}`,
        body: defeated.length ? `Defeated: ${defeated.map((d) => d.name).join(', ')}.${xpText}` : 'No one was defeated.',
        encounterId: combat.encounterId,
        rounds: combat.round,
        ...(useXp ? { xp } : {}),
        defeated: defeated.map((d) => ({ name: d.name, index: d.monsterIndex || null, kind: d.kind })),
      })
    }
    if (advanceClock) advanceTime(Math.max(1, Math.ceil((combat.round * 6) / 60)))
    // NPCs the DM confirmed dead: mark them in the roster and log each death (linked to the NPC).
    const died = campaign.npcs.filter((n) => deaths.includes(n.id))
    if (died.length) {
      update((c) => ({ ...c, npcs: c.npcs.map((n) => (deaths.includes(n.id) ? { ...n, dead: true, diedAt: c.calendar.now } : n)) }))
      died.forEach((n) => addLog({ type: 'npc', title: `${n.name} died`, body: `Fell in ${combat.name || 'combat'}.`, npcId: n.id, death: true }))
    }
    const maxCr = Math.max(0, ...defeated.map((d) => d.cr || 0))
    update((c) => ({ ...c, combat: emptyCombat() }))
    setEndOpen(false)
    if (loot) navigate('/loot', { state: { fromCombat: { tier: treasureTier(maxCr), creatures: Math.max(1, defeated.length), name: combat.name } } })
    else toast('Combat ended', { tone: 'success' })
  }

  /* ----- keyboard ----- */

  useHotkeys(
    {
      n: advance,
      space: advance,
      p: goBack,
      'shift+space': goBack,
      d: () => current && current.hp !== null && setHpTarget(current),
      h: () => current && current.hp !== null && setHpTarget(current),
      '?': () => setShowKeys((s) => !s),
    },
    combat.active,
  )

  const living = useMemo(() => combat.combatants.filter((c) => !c.defeated), [combat.combatants])
  // Everyone in the fight who's still up (lair actions aren't combatants). Sides aren't tracked, so no "enemies".
  const fighters = combat.combatants.filter((c) => c.kind !== 'lair')
  const standing = fighters.filter((c) => !c.defeated).length

  /* ----- empty state ----- */

  if (!combat.active) {
    return (
      <div className="combat">
        <PageHeader icon={Swords} eyebrow="At the table" title="Combat" subtitle="Initiative, hit points, conditions and turns — all in one place." />
        <div className="combat-start">
          <div className="card card--pad combat-start__hero">
            <Swords size={40} className="gold" />
            <h2 className="section-title">Roll for initiative</h2>
            <p className="muted">Start from a planned encounter, or begin a blank fight and add combatants as they arrive.</p>
            <div className="row row--wrap" style={{ justifyContent: 'center' }}>
              <button className="btn btn--primary btn--lg" onClick={startEmpty}>
                <Play size={18} /> Start a blank combat
              </button>
              <button className="btn btn--subtle btn--lg" onClick={addParty}>
                <Users size={18} /> Start with the party
              </button>
            </div>
          </div>
          <div className="card">
            <div className="card__header">
              <h2 className="card__title">
                <Crown size={18} /> Planned encounters
              </h2>
              <button className="btn btn--ghost btn--sm" onClick={() => navigate('/encounters')}>
                Open builder
              </button>
            </div>
            <div className="card__body">
              {campaign.encounters.length === 0 ? (
                <p className="muted small">No encounters planned yet. Build one in the encounter builder.</p>
              ) : (
                <ul className="combat-start__list">
                  {campaign.encounters.slice(0, 8).map((e) => (
                    <li key={e.id}>
                      <div className="grow">
                        <strong>{e.name}</strong>
                        <span className="faint small">{e.monsters.map((m) => `${m.count}× ${m.name}`).join(', ') || 'No creatures'}</span>
                      </div>
                      <button className="btn btn--gold btn--sm" disabled={!e.monsters.length} onClick={() => runEncounter(e)}>
                        <Play size={14} /> Run
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  /* ----- running combat ----- */

  return (
    <div className="combat">
      <div className="combat-header card">
        <div className="combat-header__round">
          <span className="eyebrow">{setup ? 'Setup' : 'Round'}</span>
          <strong>{setup ? '—' : combat.round}</strong>
        </div>
        <div className="combat-header__info">
          <input
            className="combat-header__name"
            value={combat.name}
            onChange={(e) => setCombat((cb) => ({ ...cb, name: e.target.value }))}
            aria-label="Combat name"
          />
          <p className="muted small">
            {setup
              ? settings.autoRollInitiative
                ? 'Creatures rolled their own initiative — type over any you rolled at the table. Enter your players’ rolls, then begin.'
                : 'Enter everyone’s initiative as it’s called out, then begin.'
              : current
                ? `${current.name}'s turn · ${standing} of ${fighters.length} still standing`
                : 'No active turn'}
          </p>
        </div>
        <div className="combat-header__controls">
          {setup ? (
            <>
              <button className="btn btn--subtle" onClick={rollMonsters} title="Roll initiative for creatures and NPCs that don't have one yet">
                <Dices size={16} /> Roll for creatures
              </button>
              <button className="btn btn--primary btn--lg" onClick={begin}>
                <Play size={18} /> Begin combat
              </button>
            </>
          ) : (
            <>
              <button className="btn btn--subtle btn--icon btn--lg" onClick={goBack} title="Previous turn (P)">
                <ChevronLeft size={20} />
              </button>
              <button className="btn btn--primary btn--lg" onClick={advance} title="Next turn (N or Space)">
                Next turn <ChevronRight size={18} />
              </button>
            </>
          )}
          <button className="btn btn--ghost btn--icon kbd-hint" onClick={() => setShowKeys((s) => !s)} title="Keyboard shortcuts (?)">
            <Keyboard size={18} />
          </button>
          <button className="btn btn--danger" onClick={() => setEndOpen(true)}>
            <Flag size={16} /> End
          </button>
        </div>
      </div>

      {showKeys && (
        <div className="keys-hint">
          <span>
            <kbd>N</kbd>/<kbd>Space</kbd> next turn
          </span>
          <span>
            <kbd>P</kbd> previous
          </span>
          <span>
            <kbd>D</kbd>/<kbd>H</kbd> damage / heal active creature
          </span>
          <span>
            <kbd>R</kbd> dice tray
          </span>
          <span>
            <kbd>?</kbd> toggle this help
          </span>
        </div>
      )}

      <div className="combat__layout">
        <section className="combat__order">
          <div className="combat__toolbar">
            <div className="grow">
              <MonsterPicker
                placeholder="Add a creature to the fight…"
                onSelect={(m) =>
                  setCombat((cb) => {
                    const created = monsterCombatantsWithInit(m, cb, settings)
                    const combatants = numberDuplicates([...cb.combatants, ...created])
                    return { ...cb, combatants: cb.round > 0 ? sortCombatants(combatants) : combatants }
                  }, !setup && `${m.name} joined the battle`)
                }
              />
            </div>
            <button className="btn btn--subtle" onClick={addParty} title="Add party members who aren't in combat yet">
              <UserPlus size={16} /> Party
            </button>
            <button className="btn btn--subtle" onClick={() => setNpcOpen(true)} title="Add NPCs from your roster">
              <UserRound size={16} /> NPC
            </button>
            <button className="btn btn--subtle" onClick={() => setAddOpen(true)}>
              <Plus size={16} /> Custom
            </button>
          </div>

          {combat.combatants.length === 0 ? (
            <EmptyState icon={Swords} title="The field is empty">
              Add the party, creatures from the stat blocks, NPCs from your roster, or a custom combatant.
            </EmptyState>
          ) : (
            <>
            {/* Column labels, on the same grid as the rows below */}
            <div className="initiative-head" aria-hidden="true">
              <span>Initiative</span>
              <span>Name</span>
              <span>Armor Class</span>
              <span>Hit Points</span>
              <span />
            </div>
            <ol className="initiative-list">
              {combat.combatants.map((c) => (
                <CombatantRow
                  key={c.id}
                  c={withLinkedConditions(c)}
                  isTurn={c.id === combat.turnId}
                  setup={setup}
                  conditions={conditions}
                  onChange={(patch, resort, logText) => changeCombatant(c.id, patch, resort, logText)}
                  onRemove={() => removeCombatant(c.id)}
                  onHp={() => setHpTarget(c)}
                  onView={() => setViewId(c.id)}
                />
              ))}
            </ol>
            </>
          )}
        </section>

        <aside className="combat__side">
          {viewed?.monsterIndex ? (
            <div className="combat__statblock">
              <div className="row row--between">
                <span className="eyebrow">
                  <BookOpen size={12} style={{ display: 'inline', verticalAlign: '-1px' }} /> {viewed.id === current?.id ? 'Active creature' : 'Viewing'}
                </span>
                {viewId && (
                  <button className="btn btn--ghost btn--sm" onClick={() => setViewId(null)}>
                    Follow turn
                  </button>
                )}
              </div>
              <StatBlock index={viewed.monsterIndex} compact />
            </div>
          ) : (
            <div className="card card--pad combat__placeholder">
              <Sparkles size={22} className="gold" />
              <p className="muted small">When a creature’s turn comes up, its stat block appears here. Click any creature’s name to pin it.</p>
            </div>
          )}

          <div className="card combat-log">
            <div className="card__header">
              <h2 className="card__title">Battle log</h2>
            </div>
            <ul>
              {combat.log.length === 0 && <li className="faint small">Damage, healing and conditions are recorded here.</li>}
              {combat.log.map((entry) => (
                <li key={entry.id}>
                  <span className="combat-log__round">R{entry.round}</span>
                  {entry.text}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      <HpModal open={!!hpTarget} target={hpTarget} combatants={combat.combatants} monsters={monsters} onClose={() => setHpTarget(null)} onApply={applyHp} />
      <NpcPickerModal
        open={npcOpen}
        onClose={() => setNpcOpen(false)}
        npcs={campaign.npcs}
        monsters={monsters}
        inFight={new Set(combat.combatants.map((c) => c.npcId).filter(Boolean))}
        onAdd={addNpc}
        onManage={() => navigate('/npcs')}
      />
      <AddCombatantModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdd={(form) => {
          const created = customCombatant(form)
          const withInit = form.kind === 'lair' ? { ...created, initiative: 20 } : created
          setCombat((cb) => ({ ...cb, combatants: cb.round > 0 && withInit.initiative !== null ? sortCombatants([...cb.combatants, withInit]) : [...cb.combatants, withInit] }), !setup && `${form.name} joined the battle`)
        }}
      />
      {endOpen && <EndCombatModal open={endOpen} onClose={() => setEndOpen(false)} combat={combat} party={party} npcs={campaign.npcs} settings={settings} onConfirm={endCombat} />}
    </div>
  )
}

/** Monsters added mid-fight roll initiative immediately when auto-roll is on. */
function monsterCombatantsWithInit(monster, combat, settings) {
  const created = monsterCombatants(monster, 1, settings.monsterHp, combat.combatants)
  return settings.autoRollInitiative ? created.map((c) => ({ ...c, initiative: rollInitiative(c) })) : created
}
