/**
 * Factions: guilds, cults, noble houses, orders and the like, with their subfactions
 * nested inside them. Like the NPC and location generators, write one up or roll it,
 * then edit, lock or re-roll any field; saved factions save as they're edited.
 * Each faction links to its leader and members (roster NPCs), its headquarters and the
 * places it's active in, and its allies and rivals; and tracks its standing with the
 * party and with each character (-100 to 100), every change logged in the journal.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useBlocker, useLocation } from 'react-router-dom'
import { BookmarkPlus, Check, ChevronRight, CopyPlus, Dices, Flag, Lock, LockOpen, PenLine, Plus, RefreshCw, Search, Trash2, UserPlus, UserRound, X } from 'lucide-react'
import { useAsync, useHotkeys } from '../lib/hooks'
import { getFactionTables, getNpcTables } from '../lib/tables'
import { generateNpc } from '../lib/npc'
import { findPlace } from '../lib/location'
import {
  blankFaction,
  childFactions,
  contextForFaction,
  FACTION_FIELDS,
  factionContextIn,
  factionTagline,
  findFaction,
  generateFaction,
  kindOptions,
  leaderOf,
  leaderToNpc,
  reconcileFaction,
  rollFactionField,
  standingChanged,
  standingLabel,
  standingOf,
  STANDING_MAX,
  STANDING_MIN,
  subfactionIds,
} from '../lib/faction'
import { withFactionRelation, withFactionRemoved, withFactionSaved, withStandingChanged } from '../lib/campaignOps'
import { cx, uid } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import Autocomplete from '../components/Autocomplete'
import ComboField from '../components/ComboField'
import { EmptyState, ErrorState, Field, LoadingState, Modal, PageHeader, SearchInput, Segmented } from '../components/ui'
import { useStickyShorter } from '../lib/useStickyPanel'
import '../styles/npcs.css'
import '../styles/locations.css'
import '../styles/factions.css'

const ANY = 'any'

function FieldControls({ label, locked, onToggleLock, onReroll }) {
  return (
    <span className="npc-field__controls">
      <button
        className={cx('icon-toggle', locked && 'is-on')}
        onClick={onToggleLock}
        title={locked ? 'Unlock to edit or re-roll' : 'Lock — no edits or re-rolls, and it stays when you roll again'}
        aria-pressed={locked}
      >
        {locked ? <Lock size={13} /> : <LockOpen size={13} />}
      </button>
      <button className="icon-toggle" onClick={onReroll} disabled={locked} title={locked ? 'Locked' : `Re-roll ${label.toLowerCase()}`}>
        <RefreshCw size={13} />
      </button>
    </span>
  )
}

function AutoTextarea({ value, onChange, label, placeholder, readOnly }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return <textarea ref={ref} rows={1} className="npc-field__input" value={value} placeholder={readOnly ? undefined : placeholder} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} aria-label={label} />
}

/** A standing as a number with a bar from -100 to 100. */
function StandingBar({ value }) {
  const v = Number(value) || 0
  const half = (Math.abs(v) / STANDING_MAX) * 50
  return (
    <span className={cx('fac-bar', v > 0 && 'is-up', v < 0 && 'is-down')} aria-hidden="true">
      <span className="fac-bar__fill" style={v >= 0 ? { left: '50%', width: `${half}%` } : { left: `${50 - half}%`, width: `${half}%` }} />
    </span>
  )
}

/** A link to something else (a place, an NPC, a faction): opens it, with an × to unlink. */
function LinkChip({ label, meta, onOpen, onRemove, tone }) {
  return (
    <span className={cx('fac-chip', tone && `fac-chip--${tone}`)}>
      <button className="fac-chip__open open-target__title" onClick={onOpen} title={`View ${label}`}>
        {label}
        {meta && <span className="fac-chip__meta">{meta}</span>}
      </button>
      <button className="fac-chip__remove" onClick={onRemove} title={`Remove ${label}`} aria-label={`Remove ${label}`}>
        <X size={12} />
      </button>
    </span>
  )
}

/** The roster: factions with their subfactions nested under them. */
function Tree({ campaign, parentId, activeId, onOpen, onRemove, depth = 0, visible }) {
  const kids = childFactions(campaign, parentId).filter((f) => !visible || visible.has(f.id))
  if (!kids.length) return null
  return (
    <ul className={cx('loc-tree', depth > 0 ? 'loc-tree--nested' : 'loc-tree--top')}>
      {kids.map((f) => {
        const party = standingOf(f, 'party', campaign.party)
        return (
          <li key={f.id}>
            <div className={cx('loc-tree__item', activeId === f.id && 'is-active')}>
              <button className="grow" onClick={() => onOpen(f)}>
                <span className="loc-tree__name">{f.name || 'Unnamed faction'}</span>
                <span className="loc-tree__meta">{factionTagline(f)}</span>
              </button>
              <span className={cx('fac-score', party > 0 && 'is-up', party < 0 && 'is-down')} title={`Party standing: ${party} (${standingLabel(party)})`}>
                {party > 0 ? `+${party}` : party}
              </span>
              <button className="btn btn--ghost btn--icon btn--sm" onClick={() => onRemove(f.id)} title="Delete">
                <Trash2 size={14} />
              </button>
            </div>
            <Tree campaign={campaign} parentId={f.id} activeId={activeId} onOpen={onOpen} onRemove={onRemove} depth={depth + 1} visible={visible} />
          </li>
        )
      })}
    </ul>
  )
}

/** Changing a standing: by an amount or to a number, with a reason for the journal. Remounted (keyed) on each opening. */
function StandingModal({ open, faction, who: initialWho, party, onClose, onSave }) {
  const [who, setWho] = useState(initialWho)
  const [mode, setMode] = useState('by')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  if (!faction) return null
  const forParty = who === 'party' && party.length > 0
  const current = standingOf(faction, who, party)
  const n = Number(amount)
  const valid = amount !== '' && Number.isFinite(n)
  const change = mode === 'by' ? { delta: Math.round(n) } : { value: Math.round(n) }
  // What it would be after: for the party, everyone moves and the average follows.
  const next = valid ? { ...faction, standing: standingChanged(faction, who, party, change) } : faction
  const after = standingOf(next, who, party)
  const changes = valid && (after !== current || (forParty && party.some((m) => standingOf(next, m.id) !== standingOf(faction, m.id))))
  const submit = (e) => {
    e?.preventDefault()
    if (!changes) return
    onSave(who, mode === 'by' ? { delta: Math.round(n), reason } : { value: Math.round(n), reason })
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={`Standing with ${faction.name}`}
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={submit} disabled={!changes}>
            Save change
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={submit}>
        <Field label="Whose standing" hint={forParty ? 'The party’s standing is the average of its characters’. A change for the party changes everyone’s.' : undefined}>
          <Autocomplete label="Whose standing" value={who} onChange={setWho} options={[{ value: 'party', label: 'The party', meta: party.length ? 'Everyone' : undefined }, ...party.map((m) => ({ value: m.id, label: m.name, meta: 'Character' }))]} />
        </Field>
        <Segmented
          label="Change"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'by', label: 'Change by' },
            { value: 'to', label: 'Set to' },
          ]}
        />
        <Field label={mode === 'by' ? 'Amount (negative to lower it)' : 'New standing'} hint={`${forParty ? 'Average now' : 'Now'} ${current}${changes ? `, then ${after} (${standingLabel(after)})` : ''}. From ${STANDING_MIN} to ${STANDING_MAX}.`}>
          <input className="input" type="number" min={mode === 'to' ? STANDING_MIN : undefined} max={mode === 'to' ? STANDING_MAX : undefined} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={mode === 'by' ? 'e.g. 10 or -15' : String(current)} autoFocus />
        </Field>
        <Field label="Why (for the journal)">
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Returned the stolen ledger" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

export default function Factions() {
  // The faction tables, plus the NPC tables for leaders' names.
  const { data: tables, error, loading, reload } = useAsync(() => Promise.all([getFactionTables(), getNpcTables()]).then(([factions, npc]) => ({ ...factions, npc })), [])
  const { campaign, update } = useCampaign()
  const { toast, confirm, setLeaveGuard, openDetails } = useUi()

  const [prefs, setPrefs] = useState({ kind: ANY, parentId: '' })
  const [faction, setFaction] = useState(null)
  const [query, setQuery] = useState('')
  const [standingFor, setStandingFor] = useState(null) // who the standing dialog opens on
  const locked = useMemo(() => new Set(faction?.locked || []), [faction?.locked])

  const factions = campaign.factions || []
  const isSaved = !!faction && factions.some((f) => f.id === faction.id)

  /* ---------- unsaved work (same rules as the NPC and Locations pages) ---------- */
  const hasContent = faction && (FACTION_FIELDS.some(([f]) => String(faction[f] ?? '').trim()) || faction.notes?.trim())
  const isDirty = !!faction && !isSaved && !!hasContent
  const factionRef = useRef(faction)
  const dirtyRef = useRef(isDirty)
  factionRef.current = faction
  dirtyRef.current = isDirty
  const [leavePrompt, setLeavePrompt] = useState(null)
  const askToLeave = () => new Promise((resolve) => setLeavePrompt({ resolve }))
  const guard = async (action) => {
    if (!dirtyRef.current || (await askToLeave())) action()
  }
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    askToLeave().then((ok) => (ok ? blocker.proceed() : blocker.reset()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocker.state])
  useEffect(() => {
    setLeaveGuard(() => (dirtyRef.current ? askToLeave() : Promise.resolve(true)))
    return () => setLeaveGuard(null)
  }, [setLeaveGuard])

  // Other pages (details panel, journal) can open a faction here.
  const location = useLocation()
  useEffect(() => {
    const id = location.state?.openFaction
    const found = id && findFaction(campaign, id)
    if (found && found.id !== factionRef.current?.id) guard(() => setFaction(found))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state])

  // Saved factions save as they're edited.
  useEffect(() => {
    if (!faction) return
    update((c) => {
      const current = (c.factions || []).find((f) => f.id === faction.id)
      if (!current || current === faction) return c
      // Relations and standing change elsewhere (both sides, the journal): keep the saved ones.
      return withFactionSaved(c, { ...faction, savedAt: current.savedAt, relations: current.relations, standing: current.standing })
    })
  }, [faction, update])

  // The open card follows changes made elsewhere to what it doesn't own (relations, standing).
  const savedCopy = isSaved ? findFaction(campaign, faction.id) : null
  const shown = savedCopy ? { ...faction, relations: savedCopy.relations, standing: savedCopy.standing } : faction

  /* ---------- generating ---------- */

  const parentOptions = (excludeId) =>
    factions
      .filter((f) => !excludeId || (f.id !== excludeId && !subfactionIds(campaign, excludeId).includes(f.id)))
      .map((f) => ({ value: f.id, label: f.name || 'Unnamed faction', meta: f.kind }))

  const isSavedId = (id) => (campaign.factions || []).some((f) => f.id === id)
  /** Rolls a new faction (locked fields carry over when re-rolling an unsaved one). */
  const generate = (kind = prefs.kind, parentId = prefs.parentId || null) => {
    if (!tables) return
    setFaction((prev) => {
      const same = prev && !isSavedId(prev.id) && (prev.parentId || null) === (parentId || null)
      const carried = same ? new Set(prev.locked || []) : new Set()
      const ctx = contextForFaction(tables, campaign, parentId)
      return { ...generateFaction(tables, { parentId, kind: kind !== ANY ? kind : undefined }, ctx, same ? prev : null, carried), locked: [...carried] }
    })
  }
  const rollFresh = (parentId) => guard(() => generate(ANY, parentId))
  const addManually = (parentId = prefs.parentId || null) => guard(() => setFaction(blankFaction(parentId)))
  useHotkeys({ g: () => generate() })

  const edit = (patch) => setFaction((f) => ({ ...f, ...patch }))
  const ctxOf = (f) => factionContextIn(tables, campaign, f)

  /** Re-rolls one field, then whatever no longer fits it (a new kind brings its own name and leader). */
  const rerollInto = (prev, field) => {
    const isLocked = new Set(prev.locked || [])
    if (isLocked.has(field)) return prev
    let next = { ...prev, ...rollFactionField(field, prev, tables, ctxOf(prev)) }
    next = reconcileFaction(next, tables, ctxOf(next), isLocked, [field])
    return next
  }
  const reroll = (field) => setFaction((prev) => rerollInto(prev, field))
  const setLocks = (list, on) =>
    setFaction((prev) => {
      const next = new Set(prev.locked || [])
      list.forEach((f) => (on ? next.add(f) : next.delete(f)))
      return { ...prev, locked: [...next] }
    })
  const toggleLock = (field) => setLocks([field], !locked.has(field))
  const allFields = FACTION_FIELDS.map(([f]) => f)
  const allLocked = allFields.every((f) => locked.has(f))

  /* ---------- saving, deleting, links ---------- */

  const save = ({ keepOpen = false } = {}) => {
    update((c) => withFactionSaved(c, faction))
    toast(`${faction.name} saved to your factions`, { tone: 'success' })
    if (keepOpen) setFaction({ ...faction, savedAt: Date.now() })
    else setFaction(null)
  }

  /** Makes the leader a roster NPC and a member, linked from here. */
  const makeLeaderNpc = () => {
    const person = leaderOf(faction)
    if (!person || !tables) return
    const npc = leaderToNpc(tables.npc, person, faction, generateNpc)
    update((c) => ({ ...c, npcs: [npc, ...c.npcs] }))
    edit({ people: { ...faction.people, leader: { ...person, npcId: npc.id } }, members: [...new Set([...(faction.members || []), npc.id])] })
    toast(`${npc.name} added to your NPC roster`, { tone: 'success' })
  }

  const setParent = (parentId) => {
    if (parentId && (parentId === faction.id || subfactionIds(campaign, faction.id).includes(parentId))) return
    edit({ parentId: parentId || null })
  }

  const remove = async (id) => {
    const target = findFaction(campaign, id)
    const inside = subfactionIds(campaign, id).length
    const subs = (n) => `${n} subfaction${n > 1 ? 's' : ''}`
    const answer = await confirm({
      title: `Delete ${target?.name || 'this faction'}?`,
      message: inside
        ? `It has ${subs(inside)}, which will be deleted too. To keep them (they move up a level), use the arrow to delete just ${target?.name || 'this faction'}.`
        : 'Your notes and its standing go with it. Journal entries about it stay.',
      confirmLabel: inside ? 'Delete all' : 'Delete',
      altLabel: inside ? `Delete just ${target?.name || 'this'}` : undefined,
      tone: 'danger',
    })
    if (!answer) return
    const gone = new Set([id, ...(answer === true && inside ? subfactionIds(campaign, id) : [])])
    update((c) => withFactionRemoved(c, id, { withContents: answer === true && inside > 0 }))
    if (gone.has(factionRef.current?.id)) setFaction(null)
  }

  /** Opens an unsaved copy of a saved faction (not its subfactions, links to other factions or standing). */
  const duplicate = () => {
    const { savedAt, ...own } = faction
    const people = own.people?.leader ? { leader: { ...own.people.leader, npcId: undefined } } : own.people
    setFaction({ ...own, id: uid(), createdAt: Date.now(), name: `${faction.name} (copy)`, people, relations: [], standing: { party: 0, characters: {} } })
    toast(`Copy of ${faction.name} opened. Save it to keep it.`, { tone: 'success' })
  }

  const setRelation = (otherId, kind) => update((c) => withFactionRelation(c, faction.id, otherId, kind))

  const changeStanding = (who, change) => {
    update((c) => withStandingChanged(c, faction.id, who, change))
    setStandingFor(null)
    const name = who === 'party' ? 'the party' : campaign.party.find((m) => m.id === who)?.name
    toast(`Standing with ${faction.name} changed for ${name} (logged in the journal)`, { tone: 'success' })
  }

  const answerLeave = (choice) => {
    if (choice === 'save') save()
    if (choice === 'discard') setFaction(null)
    leavePrompt?.resolve(choice !== 'cancel')
    setLeavePrompt(null)
  }

  /* ---------- the roster ---------- */

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return null
    const out = new Set()
    for (const f of factions) {
      if (![f.name, f.kind, f.leader, f.goal, f.notes].some((v) => String(v || '').toLowerCase().includes(q))) continue
      let current = f
      const seen = new Set()
      while (current && !seen.has(current.id)) {
        out.add(current.id)
        seen.add(current.id)
        current = current.parentId ? findFaction(campaign, current.parentId) : null
      }
    }
    return out
  }, [query, factions, campaign])

  // Subfactions whose parent is gone show at the top level.
  const orphans = factions.filter((f) => f.parentId && !findFaction(campaign, f.parentId))
  useEffect(() => {
    if (orphans.length) update((c) => ({ ...c, factions: c.factions.map((f) => (f.parentId && !findFaction(c, f.parentId) ? { ...f, parentId: null } : f)) }))
  }, [orphans.length, update])

  const openFaction = (f) => f.id !== faction?.id && guard(() => setFaction(f))
  const parent = faction?.parentId ? findFaction(campaign, faction.parentId) : null
  const subs = faction && isSaved ? childFactions(campaign, faction.id) : []
  const ctx = faction && tables ? ctxOf(faction) : null

  const places = campaign.locations.places
  // Meta: what the place is in (just the nearest level, so it stays short), or its type at the top level.
  const placeOptions = (skip = []) =>
    places.filter((p) => !skip.includes(p.id)).map((p) => {
      const parent = p.parentId ? findPlace(campaign, p.parentId) : null
      return { value: p.id, label: p.name || `Unnamed ${p.type}`, meta: parent ? `${p.type} in ${parent.name}` : p.type }
    })
  const npcOptions = (skip = []) => campaign.npcs.filter((n) => !skip.includes(n.id)).map((n) => ({ value: n.id, label: n.name, meta: n.occupation }))
  const relationOptions = (skip = []) => factions.filter((f) => f.id !== faction?.id && !skip.includes(f.id)).map((f) => ({ value: f.id, label: f.name || 'Unnamed faction', meta: f.kind }))

  const members = (shown?.members || []).map((id) => campaign.npcs.find((n) => n.id === id)).filter(Boolean)
  const activeIn = (shown?.activeIn || []).map((id) => findPlace(campaign, id)).filter(Boolean)
  const headquarters = shown?.headquarters ? findPlace(campaign, shown.headquarters) : null
  const related = (kind) => (shown?.relations || []).filter((r) => r.kind === kind).map((r) => findFaction(campaign, r.id)).filter(Boolean)

  const generatorRef = useRef(null)
  const listRef = useRef(null)
  useStickyShorter([generatorRef, listRef])

  return (
    <div className="factions">
      <div className="npcs__layout">
        <section className="npc-generator" ref={generatorRef}>
          <PageHeader icon={Flag} eyebrow="Your world" title="Factions" subtitle="Guilds, cults, noble houses and orders, with their subfactions. Write them up or roll them, link their people and places, and track where the party and each character stand with them." />

          <div className="npc-options fac-options card card--pad">
            <Field label="Kind">
              <Autocomplete
                label="Kind"
                value={prefs.kind}
                onChange={(kind) => setPrefs((p) => ({ ...p, kind }))}
                options={[{ value: ANY, label: 'Any kind' }, ...(tables?.kinds || []).map((k) => ({ value: k.name, label: k.name }))]}
                disabled={!!prefs.parentId}
              />
            </Field>
            <Field label="Part of">
              <Autocomplete label="Part of" value={prefs.parentId} onChange={(parentId) => setPrefs((p) => ({ ...p, parentId }))} options={[{ value: '', label: 'Nothing (its own faction)' }, ...parentOptions()]} />
            </Field>
            <div className="npc-options__actions">
              <button className="btn btn--subtle btn--lg" onClick={() => addManually()} disabled={!tables}>
                <PenLine size={18} /> Add manually
              </button>
              <button className="btn btn--primary btn--lg" onClick={() => generate()} disabled={!tables}>
                <Dices size={18} /> Roll {prefs.parentId ? 'a subfaction' : 'a faction'} <kbd>G</kbd>
              </button>
            </div>
          </div>

          {error && <ErrorState error={error} onRetry={reload} />}
          {loading && <LoadingState label="Gathering the factions…" />}

          {!faction && tables && (
            <EmptyState
              icon={Flag}
              title="Who holds the power?"
              action={
                <div className="row row--wrap" style={{ justifyContent: 'center' }}>
                  <button className="btn btn--subtle btn--lg" onClick={() => addManually()}>
                    <PenLine size={18} /> Add a faction manually
                  </button>
                  <button className="btn btn--primary btn--lg" onClick={() => generate()}>
                    <Dices size={18} /> Roll a faction
                  </button>
                </div>
              }
            >
              Thieves’ guilds, temple orders, noble houses, mercenary companies: write up the ones in your world, or roll some to get started.
            </EmptyState>
          )}

          {faction && tables && (
            <article className="npc-card loc-card fac-card card" key={faction.id}>
              <header className="npc-card__header">
                <div className="npc-card__corner">
                  <span className="npc-section__controls">
                    <button className={cx('icon-toggle', allLocked && 'is-on')} onClick={() => setLocks(allFields, !allLocked)} title={allLocked ? 'Unlock everything' : 'Lock everything'}>
                      {allLocked ? <Lock size={14} /> : <LockOpen size={14} />}
                    </button>
                    <button className="icon-toggle" onClick={() => setFaction((prev) => allFields.reduce(rerollInto, prev))} disabled={allLocked} title="Re-roll everything that isn’t locked">
                      <RefreshCw size={14} />
                    </button>
                  </span>
                  <button className="btn btn--ghost btn--icon" onClick={() => guard(() => setFaction(null))} title={isSaved ? 'Close' : 'Close (asks to save or discard)'} aria-label="Close">
                    <X size={18} />
                  </button>
                </div>
                <div className="npc-card__crest">
                  <Flag size={30} />
                </div>
                <div className="grow">
                  <span className="badge badge--gold">{faction.parentId ? 'Subfaction' : 'Faction'}</span>
                  <div className={cx('npc-field npc-field--name', locked.has('name') && 'is-locked')}>
                    <input className="npc-name-input" value={faction.name} onChange={(e) => edit({ name: e.target.value })} placeholder="Name this faction" aria-label="Name" readOnly={locked.has('name')} />
                    <FieldControls label="Name" locked={locked.has('name')} onToggleLock={() => toggleLock('name')} onReroll={() => reroll('name')} />
                  </div>
                  <div className="loc-card__parent">
                    <span className="faint small">Part of</span>
                    <span className="loc-card__parent-select">
                      <Autocomplete label="Part of" value={faction.parentId || ''} onChange={setParent} options={[{ value: '', label: 'Nothing (its own faction)' }, ...parentOptions(faction.id)]} />
                    </span>
                    {parent && (
                      <button className="btn btn--ghost btn--sm" onClick={() => openFaction(parent)} title={`Open ${parent.name}`}>
                        Open <ChevronRight size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </header>

              <div className="loc-card__fields">
                {FACTION_FIELDS.filter(([f]) => f !== 'name').map(([field, label, kind]) => (
                  <div key={field} className={cx('npc-field', kind === 'long' && 'loc-field--long', locked.has(field) && 'is-locked')}>
                    <div className="npc-field__head">
                      <span className="npc-field__label">{label}</span>
                      {field === 'leader' &&
                        (() => {
                          const person = leaderOf(faction)
                          if (!person) return null
                          const npc = person.npcId && campaign.npcs.find((n) => n.id === person.npcId)
                          return npc ? (
                            <button className="loc-person-btn" onClick={() => openDetails({ type: 'npc', id: npc.id, name: npc.name })} title={`View ${npc.name}`}>
                              <UserRound size={13} /> View NPC
                            </button>
                          ) : (
                            <button className="loc-person-btn" onClick={makeLeaderNpc} title={`Roll ${person.name} as an NPC (keeping their name, race and role), add them to your roster and to this faction’s members`}>
                              <UserPlus size={13} /> Make NPC
                            </button>
                          )
                        })()}
                      <FieldControls label={label} locked={locked.has(field)} onToggleLock={() => toggleLock(field)} onReroll={() => reroll(field)} />
                    </div>
                    {field === 'kind' ? (
                      <ComboField label="Kind" value={faction.kind || ''} onChange={(value) => edit({ kind: value })} groups={[{ options: kindOptions(tables, ctx) }]} minSize={6} disabled={locked.has('kind')} />
                    ) : (
                      <AutoTextarea value={faction[field] || ''} onChange={(value) => edit({ [field]: value })} label={label} placeholder={`Add ${label.toLowerCase()}…`} readOnly={locked.has(field)} />
                    )}
                  </div>
                ))}
              </div>

              <section className="fac-links">
                <h3 className="eyebrow">People and places</h3>
                <div className="fac-links__grid">
                  <Field label="Headquarters">
                    <div className="fac-links__row">
                      {headquarters ? (
                        <LinkChip label={headquarters.name} meta={headquarters.type} onOpen={() => openDetails({ type: 'location', id: headquarters.id, name: headquarters.name })} onRemove={() => edit({ headquarters: null })} />
                      ) : (
                        <span className="fac-links__add">
                          <Autocomplete label="Headquarters" value="" onChange={(id) => id && edit({ headquarters: id })} options={placeOptions()} placeholder={places.length ? 'Choose a place…' : 'No places yet'} emptyText="No places match" />
                        </span>
                      )}
                    </div>
                  </Field>
                  <Field label="Active in">
                    <div className="fac-links__row">
                      {activeIn.map((p) => (
                        <LinkChip key={p.id} label={p.name} meta={p.type} onOpen={() => openDetails({ type: 'location', id: p.id, name: p.name })} onRemove={() => edit({ activeIn: faction.activeIn.filter((id) => id !== p.id) })} />
                      ))}
                      <span className="fac-links__add">
                        <Autocomplete label="Add a place" value="" onChange={(id) => id && edit({ activeIn: [...new Set([...(faction.activeIn || []), id])] })} options={placeOptions(faction.activeIn || [])} placeholder={places.length ? 'Add a place…' : 'No places yet'} emptyText="No places match" />
                      </span>
                    </div>
                  </Field>
                  <Field label="Members">
                    <div className="fac-links__row">
                      {members.map((n) => (
                        <LinkChip key={n.id} label={n.name} meta={leaderOf(faction)?.npcId === n.id ? 'leader' : n.occupation} onOpen={() => openDetails({ type: 'npc', id: n.id, name: n.name })} onRemove={() => edit({ members: faction.members.filter((id) => id !== n.id) })} />
                      ))}
                      <span className="fac-links__add">
                        <Autocomplete label="Add a member" value="" onChange={(id) => id && edit({ members: [...new Set([...(faction.members || []), id])] })} options={npcOptions(faction.members || [])} placeholder={campaign.npcs.length ? 'Add an NPC…' : 'No NPCs yet'} emptyText="No NPCs match" />
                      </span>
                    </div>
                  </Field>
                </div>
              </section>

              {isSaved && (
                <section className="fac-links">
                  <h3 className="eyebrow">Allies and rivals</h3>
                  <div className="fac-links__grid">
                    {[
                      ['ally', 'Allies'],
                      ['rival', 'Rivals'],
                    ].map(([kind, label]) => (
                      <Field key={kind} label={label}>
                        <div className="fac-links__row">
                          {related(kind).map((f) => (
                            <LinkChip key={f.id} tone={kind} label={f.name} meta={f.kind} onOpen={() => openDetails({ type: 'faction', id: f.id, name: f.name })} onRemove={() => setRelation(f.id, null)} />
                          ))}
                          <span className="fac-links__add">
                            <Autocomplete
                              label={`Add ${kind === 'ally' ? 'an ally' : 'a rival'}`}
                              value=""
                              onChange={(id) => id && setRelation(id, kind)}
                              options={relationOptions((shown.relations || []).filter((r) => r.kind === kind).map((r) => r.id))}
                              placeholder={factions.length > 1 ? `Add ${kind === 'ally' ? 'an ally' : 'a rival'}…` : 'No other factions yet'}
                              emptyText="No factions match"
                            />
                          </span>
                        </div>
                      </Field>
                    ))}
                  </div>
                </section>
              )}

              {isSaved && (
                <section className="fac-standing">
                  <div className="npc-group__head">
                    <h3 className="eyebrow">Standing</h3>
                    <span className="faint small">
                      {STANDING_MIN} to +{STANDING_MAX} · changes are logged in the journal
                    </span>
                  </div>
                  <ul className="fac-standing__list">
                    {[{ id: 'party', name: 'The party' }, ...campaign.party].map((m) => {
                      const value = standingOf(shown, m.id, campaign.party)
                      return (
                        <li key={m.id} className={cx(m.id === 'party' && 'is-party', m.active === false && 'is-away')}>
                          <button className="fac-standing__row" onClick={() => setStandingFor(m.id)} title={`Change ${m.id === 'party' ? 'the party’s' : `${m.name}’s`} standing`}>
                            <span className="fac-standing__who">
                              {m.name}
                              {m.id === 'party' && campaign.party.length > 0 && <span className="faint small"> (average)</span>}
                            </span>
                            <StandingBar value={value} />
                            <span className={cx('fac-score', value > 0 && 'is-up', value < 0 && 'is-down')}>{value > 0 ? `+${value}` : value}</span>
                            <span className="fac-standing__label faint small">{standingLabel(value)}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                  {campaign.party.length === 0 && <p className="faint small">Add characters on the Party page to track their own standing too.</p>}
                </section>
              )}

              <Field label="Your notes" className="npc-card__notes">
                <textarea className="textarea" value={faction.notes || ''} placeholder="What the party knows, deals they’ve made, who owes whom…" onChange={(e) => edit({ notes: e.target.value })} />
              </Field>

              {isSaved && (
                <section className="loc-here">
                  <h3 className="eyebrow">Subfactions</h3>
                  {subs.length > 0 && (
                    <ul className="loc-here__list">
                      {subs.map((f) => (
                        <li key={f.id}>
                          <button className="loc-here__item" onClick={() => openFaction(f)}>
                            <span className="open-target__title">{f.name || 'Unnamed faction'}</span>
                            <span className="open-target__meta">{factionTagline(f)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="row row--wrap">
                    <button className="btn btn--subtle btn--sm" onClick={() => rollFresh(faction.id)}>
                      <Dices size={14} /> Roll a subfaction
                    </button>
                    <button className="btn btn--ghost btn--sm" onClick={() => addManually(faction.id)}>
                      <Plus size={14} /> Add a subfaction
                    </button>
                  </div>
                </section>
              )}

              <footer className="npc-card__footer">
                <div className="row row--wrap">
                  {isSaved && (
                    <button className="btn btn--ghost" onClick={duplicate} title="Open a copy of this faction to edit and save as a new one">
                      <CopyPlus size={16} /> Duplicate
                    </button>
                  )}
                  {isSaved && (
                    <button className="btn btn--ghost" onClick={() => remove(faction.id)}>
                      <Trash2 size={16} /> Delete
                    </button>
                  )}
                </div>
                <div className="row row--wrap">
                  {isSaved ? (
                    <span className="npc-card__saved" title="Changes save automatically">
                      <Check size={16} /> Saved · auto-saved
                    </span>
                  ) : (
                    <button className="btn btn--gold" onClick={() => save({ keepOpen: true })} disabled={!faction.name.trim()} title={faction.name.trim() ? 'Save it (then you can track standing, allies and rivals)' : 'Give it a name first'}>
                      <BookmarkPlus size={16} /> Save
                    </button>
                  )}
                </div>
              </footer>
            </article>
          )}
        </section>

        <aside className="npc-roster loc-atlas" ref={listRef}>
          <div className="npc-roster__header">
            <h2 className="section-title">Factions</h2>
            <span className="badge">{factions.length}</span>
          </div>
          {factions.length > 4 && <SearchInput value={query} onChange={setQuery} placeholder="Search factions…" />}
          {factions.length === 0 ? (
            <EmptyState icon={Flag} title="No factions yet">
              Saved factions appear here, with their subfactions under them and the party’s standing beside each.
            </EmptyState>
          ) : visible && visible.size === 0 ? (
            <p className="faint small">
              <Search size={14} /> No matches.
            </p>
          ) : (
            <div className="loc-atlas__scroll">
              <Tree campaign={campaign} parentId={null} activeId={faction?.id} onOpen={openFaction} onRemove={remove} visible={visible} />
            </div>
          )}
        </aside>
      </div>

      {/* Keyed so each opening starts fresh on the row that was clicked. */}
      <StandingModal key={standingFor || 'closed'} open={!!standingFor && !!shown && isSaved} faction={shown} who={standingFor || 'party'} party={campaign.party} onClose={() => setStandingFor(null)} onSave={changeStanding} />

      <Modal
        open={!!leavePrompt && !!faction}
        onClose={() => answerLeave('cancel')}
        size="sm"
        title="Save this faction?"
        footer={
          <>
            <button className="btn btn--ghost" onClick={() => answerLeave('cancel')}>
              Cancel
            </button>
            <div className="grow" />
            <button className="btn btn--danger" onClick={() => answerLeave('discard')}>
              <Trash2 size={16} /> Discard
            </button>
            <button className="btn btn--gold" disabled={!faction?.name?.trim()} onClick={() => answerLeave('save')}>
              <BookmarkPlus size={16} /> Save
            </button>
          </>
        }
      >
        <p className="muted">
          {faction?.name?.trim() ? <strong>{faction.name}</strong> : 'This faction'} isn’t saved yet. Save it so you can find it again, or discard it.
        </p>
      </Modal>
    </div>
  )
}
