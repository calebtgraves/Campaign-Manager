/**
 * NPC generator (table-driven, no AI) and the campaign's saved NPC roster.
 * Every field can be edited by hand, locked, or re-rolled individually (before or
 * after saving; roster NPCs save automatically). NPCs link to an SRD
 * stat block so they can join combat instantly.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useBlocker, useLocation } from 'react-router-dom'
import { BookmarkPlus, Check, CopyPlus, Dices, Eye, Feather, Lock, LockOpen, HeartPulse, PenLine, RefreshCw, Search, Swords, Tombstone, Trash2, UserRound, Wand2, X } from 'lucide-react'
import { getCharacterOptions } from '../lib/api'
import { useAsync, useHotkeys } from '../lib/hooks'
import { blankNpc, generateNpc, NPC_FIELDS, npcTagline, rollField } from '../lib/npc'
import { getNpcTables } from '../lib/tables'
import { formatCR } from '../lib/rules'
import { formatGameDate } from '../lib/calendar'
import { cx, timeAgo, uid } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useMonsterList } from '../state/useMonsters'
import { useUi } from '../state/UiContext'
import { useActions } from '../state/useActions'
import StatBlock from '../components/StatBlock'
import ComboField from '../components/ComboField'
import { Drawer, EmptyState, ErrorState, Field, LoadingState, Modal, PageHeader, SearchInput } from '../components/ui'
import '../styles/npcs.css'
import Autocomplete from '../components/Autocomplete'

const TRAIT_GROUPS = [
  { title: 'At first glance', fields: ['appearance', 'voice', 'mannerism', 'trait'] },
  { title: 'What drives them', fields: ['ideal', 'bond', 'flaw', 'motivation'] },
  { title: 'Hidden depths', fields: ['talent', 'secret'] },
]
const IDENTITY_FIELDS = ['race', 'gender', 'name', 'age', 'occupation', 'alignment']
const LABELS = Object.fromEntries(NPC_FIELDS)

/** Lock-all / re-roll-unlocked buttons for a whole section of the card. */
function SectionControls({ title, fields, locked, onToggle, onReroll }) {
  const lockedCount = fields.filter((f) => locked.has(f)).length
  const allLocked = lockedCount === fields.length
  return (
    <span className="npc-section__controls">
      <button
        className={cx('icon-toggle', allLocked && 'is-on', lockedCount > 0 && !allLocked && 'is-partial')}
        onClick={onToggle}
        title={allLocked ? `Unlock everything in ${title}` : `Lock everything in ${title}`}
        aria-label={allLocked ? `Unlock ${title}` : `Lock ${title}`}
        aria-pressed={allLocked}
      >
        {allLocked ? <Lock size={14} /> : <LockOpen size={14} />}
      </button>
      <button
        className="icon-toggle"
        onClick={onReroll}
        disabled={allLocked}
        title={allLocked ? 'Everything here is locked' : lockedCount ? `Re-roll the unlocked fields in ${title}` : `Re-roll ${title}`}
        aria-label={`Re-roll ${title}`}
      >
        <RefreshCw size={14} />
      </button>
    </span>
  )
}

function npcToText(npc) {
  return [
    `${npc.name} — ${npc.age}-year-old ${npc.race} ${npc.occupation?.toLowerCase()} (${npc.alignment})${npc.dead ? ", deceased" : ""}`,
    `Appearance: ${npc.appearance}`,
    `Voice: ${npc.voice}. Mannerism: ${npc.mannerism}. Disposition: ${npc.trait}.`,
    `Talent: ${npc.talent}`,
    `Ideal: ${npc.ideal}`,
    `Bond: ${npc.bond}`,
    `Flaw: ${npc.flaw}`,
    `Wants: ${npc.motivation}`,
    `Secret: ${npc.secret}`,
  ].join('\n')
}

function FieldControls({ field, locked, onToggleLock, onReroll }) {
  return (
    <span className="npc-field__controls">
      <button
        className={cx('icon-toggle', locked && 'is-on')}
        onClick={onToggleLock}
        title={locked ? 'Unlock to edit or re-roll' : 'Lock — no edits or re-rolls, and it stays when you roll a new NPC'}
        aria-pressed={locked}
      >
        {locked ? <Lock size={13} /> : <LockOpen size={13} />}
      </button>
      <button className="icon-toggle" onClick={onReroll} disabled={locked} title={locked ? 'Locked' : `Re-roll ${LABELS[field]?.toLowerCase()}`}>
        <RefreshCw size={13} />
      </button>
    </span>
  )
}

/** A headline "pill" wrapping one editable field plus its lock / re-roll buttons. */
// A <label>, so clicking anywhere on the pill (e.g. the "years" text) focuses its field.
// The field must come first inside it; the lock / re-roll buttons still work normally.
function Pill({ field, locked, onToggleLock, onReroll, children }) {
  return (
    <label className={cx('npc-pill', locked.has(field) && 'is-locked')}>
      {children}
      <FieldControls field={field} locked={locked.has(field)} onToggleLock={() => onToggleLock(field)} onReroll={() => onReroll(field)} />
    </label>
  )
}

/** Textarea that grows to fit its content, so editable traits read like plain text. */
function AutoTextarea({ value, onChange, label, className, placeholder, readOnly = false }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return <textarea ref={ref} rows={1} className={className} value={value} placeholder={readOnly ? undefined : placeholder} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} aria-label={label} />
}

export default function Npcs() {
  const { data: tables, error, loading, reload } = useAsync(getNpcTables, [])
  const { data: options } = useAsync(getCharacterOptions, [])
  const { data: monsters } = useMonsterList()
  const { campaign, update, addLog } = useCampaign()
  const { toast, confirm, setLeaveGuard } = useUi()
  const { addNpcToCombat } = useActions()

  const [prefs, setPrefs] = useState({ race: 'any', gender: 'any', group: 'any' })
  const [npc, setNpc] = useState(null)
  // Locks are stored on the NPC, so a roster NPC keeps them between visits.
  const locked = useMemo(() => new Set(npc?.locked || []), [npc?.locked])
  const [viewStats, setViewStats] = useState(null)
  const [query, setQuery] = useState('')

  const raceNames = useMemo(() => Object.fromEntries((options?.races || []).map((r) => [r.index, r.name])), [options])
  const genOptions = { ...prefs, raceNames }
  const savedIds = new Set(campaign.npcs.map((n) => n.id))
  const isSaved = npc && savedIds.has(npc.id)

  /*
   * Unsaved work: an NPC that isn't in the roster and has something filled in.
   * Closing it, opening another NPC, starting a blank one, leaving the page or
   * switching campaigns first asks whether to save or discard it.
   * (Rolling replaces it without asking: re-rolling until one fits is the point.)
   */
  const hasContent = npc && (NPC_FIELDS.some(([field]) => String(npc[field] ?? '').trim()) || npc.notes?.trim())
  const isDirty = !!npc && !isSaved && !!hasContent
  const npcRef = useRef(npc)
  const dirtyRef = useRef(isDirty)
  npcRef.current = npc
  dirtyRef.current = isDirty

  // The open save/discard prompt; resolves true once the NPC was saved or discarded, false on cancel.
  const [leavePrompt, setLeavePrompt] = useState(null)
  const askToLeave = () => new Promise((resolve) => setLeavePrompt({ resolve }))
  /** Runs `action` now, or after the DM saves or discards the unsaved NPC. */
  const guard = async (action) => {
    if (!dirtyRef.current || (await askToLeave())) action()
  }

  // Leaving the page...
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirtyRef.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    askToLeave().then((ok) => (ok ? blocker.proceed() : blocker.reset()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocker.state])
  // ...and switching campaigns from the sidebar.
  useEffect(() => {
    setLeaveGuard(() => (dirtyRef.current ? askToLeave() : Promise.resolve(true)))
    return () => setLeaveGuard(null)
  }, [setLeaveGuard])

  // Generating always starts a new, unsaved NPC (locked fields carry over),
  // so a roster NPC is never overwritten by accident.
  const generate = () => {
    if (!tables) return
    setNpc((prev) => {
      const carried = new Set(prev?.locked || [])
      return { ...generateNpc(tables, genOptions, prev, carried), locked: [...carried] }
    })
  }

  /** Starts a blank NPC to fill in by hand. */
  const addManually = () => guard(() => setNpc(blankNpc()))

  // Other pages (e.g. the journal) can link straight to a roster NPC.
  const location = useLocation()
  useEffect(() => {
    const id = location.state?.openNpc
    const found = id && campaign.npcs.find((n) => n.id === id)
    if (found && found.id !== npcRef.current?.id) guard(() => setNpc(found))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state])

  // NPCs already in the roster save automatically as they're edited or re-rolled.
  useEffect(() => {
    if (!npc) return
    update((c) => {
      const index = c.npcs.findIndex((n) => n.id === npc.id)
      if (index === -1 || c.npcs[index] === npc) return c
      const npcs = [...c.npcs]
      npcs[index] = { ...npc, savedAt: c.npcs[index].savedAt }
      return { ...c, npcs }
    })
  }, [npc, update])

  /** Manual edit of one or more fields. */
  const edit = (patch) => setNpc((n) => ({ ...n, ...patch }))

  /** Race is free text; when it matches a known race, names and ages follow that race. */
  const editRace = (value) => {
    const key = Object.keys(tables.races).find((k) => (raceNames[k] || k).toLowerCase() === value.trim().toLowerCase())
    edit(key ? { race: value, raceKey: key } : { race: value })
  }

  /** Occupation is free text; picking a known one also suggests its stat block. */
  const editOccupation = (value) => {
    const job = tables.occupations.find((o) => o.name.toLowerCase() === value.trim().toLowerCase())
    edit(job ? { occupation: value, statBlock: job.statBlock, occupationGroup: job.group } : { occupation: value })
  }

  useHotkeys({ g: generate })

  /** Re-rolls one field of `prev` (plus the fields that depend on it), skipping anything locked. */
  const rerollInto = (prev, field) => {
    const isLocked = new Set(prev.locked || [])
    if (isLocked.has(field)) return prev
    // A new occupation re-rolls an unlocked alignment to fit it; a locked one steers the job.
    const base = field === 'occupation' && !isLocked.has('alignment') ? { ...prev, alignment: '' } : prev
    let next = { ...prev, ...rollField(field, base, tables, genOptions) }
    if (field === 'occupation' && !isLocked.has('alignment')) next = { ...next, ...rollField('alignment', next, tables, genOptions) }
    // Changing race or gender should refresh a name that isn't locked.
    if ((field === 'race' || field === 'gender') && !isLocked.has('name')) next = { ...next, ...rollField('name', next, tables, genOptions) }
    if (field === 'race' && !isLocked.has('age')) next = { ...next, ...rollField('age', next, tables, genOptions) }
    return next
  }

  const reroll = (field) => setNpc((prev) => rerollInto(prev, field))

  /** Re-rolls every unlocked field in a section. */
  const rerollSection = (fields) => setNpc((prev) => fields.reduce(rerollInto, prev))

  const setLocks = (fields, on) =>
    setNpc((prev) => {
      const next = new Set(prev.locked || [])
      fields.forEach((f) => (on ? next.add(f) : next.delete(f)))
      return { ...prev, locked: [...next] }
    })

  const toggleLock = (field) => setLocks([field], !locked.has(field))

  /** Locks the whole section, or unlocks it if everything in it is already locked. */
  const toggleSectionLock = (fields) => setLocks(fields, !fields.every((f) => locked.has(f)))

  /** Saves the NPC to the roster. Normally closes the card; `keepOpen` leaves it open as a roster NPC. */
  const saveNpc = ({ keepOpen = false, quiet = false } = {}) => {
    const saved = { ...npc, savedAt: Date.now(), notes: npc.notes || '' }
    update((c) => ({ ...c, npcs: [saved, ...c.npcs] }))
    if (keepOpen) setNpc(saved)
    else closeCard()
    addLog({ type: 'npc', title: `Met ${npc.name}`, body: npcTagline(npc), npcId: npc.id })
    if (!quiet) toast(`${npc.name} saved to your roster`, { tone: 'success' })
  }

  /** Anyone who joins a fight goes into the roster too, so they can be found (and tracked) later. */
  const addToCombat = () => {
    if (!isSaved) saveNpc({ keepOpen: true, quiet: true })
    addNpcToCombat(npc, statSummary, { savedToRoster: !isSaved })
  }

  const closeCard = () => setNpc(null)

  /** Marks the NPC dead (or alive again). Roster NPCs get a journal entry for the death. */
  const setDead = (dead) => {
    setNpc((prev) => ({ ...prev, dead, diedAt: dead ? campaign.calendar.now : null }))
    if (!isSaved) return
    if (dead) {
      addLog({ type: 'npc', title: `${npc.name} died`, body: npcTagline(npc), npcId: npc.id, death: true })
    } else {
      update((c) => ({ ...c, journal: { ...c.journal, entries: c.journal.entries.filter((e) => !(e.npcId === npc.id && e.death)) } }))
    }
  }

  const answerLeave = (choice) => {
    if (choice === 'save') saveNpc()
    if (choice === 'discard') closeCard()
    leavePrompt?.resolve(choice !== 'cancel')
    setLeavePrompt(null)
  }
  const requestClose = () => guard(closeCard)

  const removeNpc = async (id) => {
    const target = campaign.npcs.find((n) => n.id === id)
    const ok = await confirm({
      title: 'Remove from roster?',
      message: `${target?.name}, your notes about them and their journal entries will be deleted.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    })
    if (!ok) return
    // Older entries have no npcId, so they're matched by their "Met …" title.
    const isTheirs = (e) => e.type === 'npc' && (e.npcId === id || (!e.npcId && target && e.title === `Met ${target.name}`))
    update((c) => ({
      ...c,
      npcs: c.npcs.filter((n) => n.id !== id),
      journal: { ...c.journal, entries: c.journal.entries.filter((e) => !isTheirs(e)) },
    }))
    if (npcRef.current?.id === id) closeCard()
  }

  /** Opens an unsaved copy of a saved NPC, to edit and save as someone new. */
  const duplicate = () => {
    const copy = { ...npc, id: uid(), createdAt: Date.now(), name: `${npc.name} (copy)`, dead: false, diedAt: null }
    setNpc(copy)
    toast(`Copy of ${npc.name} opened. Save it to keep it.`, { tone: 'success' })
  }

  const statSummary = npc && monsters?.find((m) => m.index === npc.statBlock)
  // Their stat block's AC and HP come from the monster list; wait for it before they join a fight.
  const statsLoading = !!npc?.statBlock && !monsters
  // SRD stat blocks used by the occupation table, offered first in the dropdown.
  const suggestedStats = useMemo(() => {
    if (!tables || !monsters) return []
    const indexes = new Set(tables.occupations.map((o) => o.statBlock))
    return monsters.filter((m) => indexes.has(m.index)).sort((a, b) => a.cr - b.cr)
  }, [tables, monsters])
  const groups = useMemo(() => [...new Set((tables?.occupations || []).map((o) => o.group))].sort(), [tables])
  // Occupations grouped by walk of life for the dropdown.
  const occupationGroups = useMemo(
    () => groups.map((g) => ({ label: g, options: tables.occupations.filter((o) => o.group === g).map((o) => o.name) })),
    [groups, tables],
  )
  const roster = campaign.npcs.filter((n) => !query || `${n.name} ${n.occupation} ${n.race}`.toLowerCase().includes(query.toLowerCase()))

  return (
    <div className="npcs">
      <div className="npcs__layout">
        <section className="npc-generator">
          <PageHeader
            icon={UserRound}
            eyebrow="Your world"
            title="NPCs"
            subtitle="Write up an NPC by hand or roll one from the tables. Edit anything, lock what you like, re-roll the rest, and save them to your roster."
          />

          <div className="npc-options card card--pad">
            <Field label="Race">
              <Autocomplete
                label="Race"
                value={prefs.race}
                onChange={(race) => setPrefs((p) => ({ ...p, race }))}
                options={[{ value: 'any', label: 'Any race' }, ...Object.keys(tables?.races || {}).map((key) => ({ value: key, label: raceNames[key] || key }))]}
              />
            </Field>
            <Field label="Gender">
              <Autocomplete
                label="Gender"
                value={prefs.gender}
                onChange={(gender) => setPrefs((p) => ({ ...p, gender }))}
                options={[
                  { value: 'any', label: 'Any' },
                  { value: 'male', label: 'Male' },
                  { value: 'female', label: 'Female' },
                ]}
              />
            </Field>
            <Field label="Walk of life">
              <Autocomplete label="Walk of life" value={prefs.group} onChange={(group) => setPrefs((p) => ({ ...p, group }))} options={[{ value: 'any', label: 'Any' }, ...groups]} />
            </Field>
            <div className="npc-options__actions">
              <button className="btn btn--subtle btn--lg" onClick={addManually} disabled={!tables}>
                <PenLine size={18} /> Add manually
              </button>
              <button className="btn btn--primary btn--lg" onClick={generate} disabled={!tables}>
                <Dices size={18} /> Roll an NPC <kbd>G</kbd>
              </button>
            </div>
          </div>

          {error && <ErrorState error={error} onRetry={reload} />}
          {loading && <LoadingState label="Consulting the tables…" />}

          {!npc && tables && (
            <EmptyState
              icon={UserRound}
              title="Who are they?"
              action={
                <div className="row row--wrap" style={{ justifyContent: 'center' }}>
                  <button className="btn btn--subtle btn--lg" onClick={addManually}>
                    <PenLine size={18} /> Add an NPC manually
                  </button>
                  <button className="btn btn--primary btn--lg" onClick={generate}>
                    <Dices size={18} /> Roll an NPC
                  </button>
                </div>
              }
            >
              Write up an NPC you already have in mind, or roll one from the tables — race, gender and walk of life above narrow the roll. Saved NPCs appear in your roster.
            </EmptyState>
          )}

          {npc && tables && (
            <article className={cx('npc-card card', npc.dead && 'is-dead')} key={npc.id}>
              <header className="npc-card__header">
                <div className="npc-card__corner">
                  <SectionControls title="Identity" fields={IDENTITY_FIELDS} locked={locked} onToggle={() => toggleSectionLock(IDENTITY_FIELDS)} onReroll={() => rerollSection(IDENTITY_FIELDS)} />
                  <button className="btn btn--ghost btn--icon" onClick={requestClose} title={isSaved ? 'Close' : 'Close (asks to save or discard)'} aria-label="Close NPC">
                    <X size={18} />
                  </button>
                </div>
                <div className="npc-card__crest">{npc.dead ? <Tombstone size={34} aria-label="Dead" /> : npc.name?.trim()?.[0] || '?'}</div>
                <div className="grow">
                  <div className={cx('npc-field npc-field--name', locked.has('name') && 'is-locked')}>
                    <input className="npc-name-input" value={npc.name} onChange={(e) => edit({ name: e.target.value })} placeholder="Name your NPC" aria-label="Name" readOnly={locked.has('name')} />
                    <FieldControls field="name" locked={locked.has('name')} onToggleLock={() => toggleLock('name')} onReroll={() => reroll('name')} />
                  </div>
                  <div className="npc-card__headline">
                    <Pill field="race" locked={locked} onToggleLock={toggleLock} onReroll={reroll}>
                      <ComboField
                        label="Race"
                        value={npc.race}
                        onChange={editRace}
                        groups={[{ options: Object.keys(tables.races).map((key) => raceNames[key] || key) }]}
                        minSize={4}
                        disabled={locked.has('race')}
                      />
                    </Pill>
                    <Pill field="gender" locked={locked} onToggleLock={toggleLock} onReroll={reroll}>
                      <Autocomplete
                        variant="pill"
                        label="Gender"
                        value={npc.gender}
                        onChange={(gender) => edit({ gender })}
                        placeholder="Gender…"
                        readOnly={locked.has('gender')}
                        options={[
                          { value: 'male', label: 'Male' },
                          { value: 'female', label: 'Female' },
                        ]}
                      />
                    </Pill>
                    <Pill field="age" locked={locked} onToggleLock={toggleLock} onReroll={reroll}>
                      <input
                        className="npc-pill__input npc-pill__input--number"
                        type="number"
                        min="0"
                        value={npc.age}
                        size={Math.max(2, String(npc.age).length)}
                        onChange={(e) => edit({ age: e.target.value === '' ? '' : Number(e.target.value) })}
                        placeholder="Age"
                        aria-label="Age"
                        readOnly={locked.has('age')}
                      />
                      <span className="npc-pill__suffix">years</span>
                    </Pill>
                    <Pill field="occupation" locked={locked} onToggleLock={toggleLock} onReroll={reroll}>
                      <ComboField label="Occupation" value={npc.occupation} onChange={editOccupation} groups={occupationGroups} minSize={6} disabled={locked.has('occupation')} />
                    </Pill>
                    <Pill field="alignment" locked={locked} onToggleLock={toggleLock} onReroll={reroll}>
                      <Autocomplete
                        variant="pill"
                        label="Alignment"
                        value={npc.alignment}
                        onChange={(alignment) => edit({ alignment })}
                        placeholder="Alignment…"
                        readOnly={locked.has('alignment')}
                        minSize={8}
                        options={[...new Set([...tables.alignments, 'unaligned', npc.alignment].filter(Boolean))].map((a) => ({ value: a, label: a.replace(/\b\w/g, (ch) => ch.toUpperCase()) }))}
                      />
                    </Pill>
                    {npc.dead && (
                      <span className="npc-dead-badge">
                        <Tombstone size={14} /> Dead
                        {npc.diedAt != null && <span className="npc-dead-badge__when">· died {formatGameDate(npc.diedAt, campaign.calendar.config, { withTime: false })}</span>}
                      </span>
                    )}
                  </div>
                </div>
              </header>

              <div className="npc-card__groups">
                {TRAIT_GROUPS.map((group) => (
                  <section key={group.title} className="npc-group">
                    <div className="npc-group__head">
                      <h3 className="eyebrow">{group.title}</h3>
                      <SectionControls title={group.title} fields={group.fields} locked={locked} onToggle={() => toggleSectionLock(group.fields)} onReroll={() => rerollSection(group.fields)} />
                    </div>
                    {group.fields.map((field) => (
                      <div key={field} className={cx('npc-field', locked.has(field) && 'is-locked')}>
                        <div className="npc-field__head">
                          <span className="npc-field__label">{LABELS[field]}</span>
                          <FieldControls field={field} locked={locked.has(field)} onToggleLock={() => toggleLock(field)} onReroll={() => reroll(field)} />
                        </div>
                        <AutoTextarea className="npc-field__input" value={npc[field] || ''} onChange={(value) => edit({ [field]: value })} label={LABELS[field]} placeholder={`Add ${LABELS[field].toLowerCase()}…`} readOnly={locked.has(field)} />
                      </div>
                    ))}
                  </section>
                ))}
              </div>

              <Field label="Your notes" className="npc-card__notes">
                <textarea
                  className="textarea"
                  value={npc.notes || ''}
                  placeholder="Where the party met them, what they promised…"
                  onChange={(e) => edit({ notes: e.target.value })}
                />
              </Field>

              <footer className="npc-card__footer">
                <label className="npc-card__stat">
                  <Swords size={15} />
                  <span>Stat block</span>
                  <span className="npc-card__stat-select">
                    <Autocomplete
                      label="Stat block"
                      value={npc.statBlock || ''}
                      onChange={(statBlock) => edit({ statBlock: statBlock || null })}
                      placeholder={monsters ? 'Choose a stat block…' : 'Loading stat blocks…'}
                      options={[
                        { value: '', label: 'None (untracked HP)' },
                        ...suggestedStats.map((m) => ({ value: m.index, label: m.name, meta: `CR ${formatCR(m.cr)}`, group: 'Suggested for NPCs' })),
                        ...(monsters || []).map((m) => ({ value: m.index, label: m.name, meta: `CR ${formatCR(m.cr)}`, group: 'All stat blocks' })),
                      ]}
                    />
                  </span>
                  {statSummary && (
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setViewStats(statSummary)}>
                      <Eye size={14} /> View
                    </button>
                  )}
                </label>
                <div className="row row--wrap">
                  {isSaved && (
                    <button className="btn btn--ghost" onClick={duplicate} title="Open a copy of this NPC to edit and save as someone new">
                      <CopyPlus size={16} /> Duplicate
                    </button>
                  )}
                  {npc.dead ? (
                    <button className="btn btn--ghost" onClick={() => setDead(false)} title="Undo: they're alive after all">
                      <HeartPulse size={16} /> Mark alive
                    </button>
                  ) : (
                    <button className="btn btn--ghost" onClick={() => setDead(true)} title="Mark them as dead (logged in the journal for roster NPCs)">
                      <Tombstone size={16} /> Mark dead
                    </button>
                  )}
                  <button
                    className="btn btn--subtle"
                    onClick={addToCombat}
                    disabled={npc.dead || (!isSaved && !npc.name.trim()) || statsLoading}
                    title={
                      npc.dead
                        ? 'Dead NPCs can’t join combat. Mark them alive first'
                        : !npc.name.trim()
                          ? 'Give them a name first'
                          : statsLoading
                            ? 'Loading stat blocks…'
                            : isSaved
                              ? undefined
                              : 'Adds them to combat and saves them to your roster'
                    }
                  >
                    <Swords size={16} /> {statsLoading ? 'Loading…' : 'Add to combat'}
                  </button>
                  {isSaved ? (
                    <span className="npc-card__saved" title="Changes to roster NPCs save automatically">
                      <Check size={16} /> In roster · auto-saved
                    </span>
                  ) : (
                    <button className="btn btn--gold" onClick={() => saveNpc()} disabled={!npc.name.trim()} title={npc.name.trim() ? undefined : 'Give them a name first'}>
                      <BookmarkPlus size={16} /> Save to roster
                    </button>
                  )}
                </div>
              </footer>
            </article>
          )}

          {tables && (
            <div className="hook-card card card--pad">
              <Wand2 size={18} className="gold" />
              <div className="grow">
                <span className="eyebrow">Need a reason to meet them?</span>
                <HookLine hooks={tables.hooks} />
              </div>
            </div>
          )}
        </section>

        <aside className="npc-roster">
          <div className="npc-roster__header">
            <h2 className="section-title">Roster</h2>
            <span className="badge">{campaign.npcs.length}</span>
          </div>
          {campaign.npcs.length > 3 && <SearchInput value={query} onChange={setQuery} placeholder="Search NPCs…" />}
          {campaign.npcs.length === 0 ? (
            <EmptyState icon={Feather} title="No one yet">
              Saved NPCs appear here so you can find them again next session.
            </EmptyState>
          ) : (
            <ul className="npc-roster__list">
              {roster.map((n) => (
                <li key={n.id} className={cx('npc-roster__item', npc?.id === n.id && 'is-active', n.dead && 'is-dead')}>
                  <button className="grow" onClick={() => n.id !== npc?.id && guard(() => setNpc(n))}>
                    <span className="npc-roster__name">
                      {n.dead && <Tombstone size={13} aria-label="Dead" />}
                      {n.name}
                    </span>
                    <span className="npc-roster__meta">{npcTagline(n)}</span>
                    <span className="npc-roster__time">Saved {timeAgo(n.savedAt || n.createdAt)}</span>
                  </button>
                  <button className="btn btn--ghost btn--icon btn--sm" onClick={() => removeNpc(n.id)} title="Remove">
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
              {roster.length === 0 && (
                <li className="faint small">
                  <Search size={14} /> No matches.
                </li>
              )}
            </ul>
          )}
        </aside>
      </div>

      <Modal
        open={!!leavePrompt && !!npc}
        onClose={() => answerLeave('cancel')}
        size="sm"
        title="Save this NPC?"
        footer={
          <>
            <button className="btn btn--ghost" onClick={() => answerLeave('cancel')}>
              Cancel
            </button>
            <div className="grow" />
            <button className="btn btn--danger" onClick={() => answerLeave('discard')}>
              <Trash2 size={16} /> Discard
            </button>
            <button
              className="btn btn--gold"
              disabled={!npc?.name?.trim()}
              title={npc?.name?.trim() ? undefined : 'Give them a name first'}
              onClick={() => answerLeave('save')}
            >
              <BookmarkPlus size={16} /> Save to roster
            </button>
          </>
        }
      >
        <p className="muted">
          {npc?.name?.trim() ? <strong>{npc.name}</strong> : 'This NPC'} isn’t in your roster yet. Save them so you can find them again, or discard them.
          {!npc?.name?.trim() && ' (Give them a name to save them.)'}
        </p>
      </Modal>

      <Drawer open={!!viewStats} onClose={() => setViewStats(null)} title={viewStats?.name || ''}>
        {viewStats && <StatBlock index={viewStats.index} />}
      </Drawer>
    </div>
  )
}

/** A random plot hook with its own re-roll button. */
function HookLine({ hooks }) {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * hooks.length))
  return (
    <div className="hook-line">
      <p>{hooks[index]}</p>
      <button
        className="btn btn--ghost btn--icon btn--sm"
        onClick={() => setIndex((i) => (i + 1 + Math.floor(Math.random() * (hooks.length - 1))) % hooks.length)}
        title="Another hook"
      >
        <RefreshCw size={14} />
      </button>
    </div>
  )
}
