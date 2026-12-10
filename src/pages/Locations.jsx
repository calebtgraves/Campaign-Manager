/**
 * Locations: the campaign's countries, regions, cities, towns and suburbs, each inside the one
 * above it. Like the NPC generator, write one up by hand or roll it from the tables,
 * then edit, lock or re-roll any field; saved places save as they're edited.
 * Regions carry the climate the weather comes from; "Party is here" sets where it applies.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useBlocker, useLocation } from 'react-router-dom'
import { BookmarkPlus, Building2, Check, ChevronRight, CopyPlus, Dices, Lock, LockOpen, Map as MapIcon, MapPin, PenLine, Plus, RefreshCw, Search, Trash2, UserPlus, UserRound, X } from 'lucide-react'
import { useAsync, useHotkeys } from '../lib/hooks'
import { getLocationTables, getNpcTables } from '../lib/tables'
import { generateNpc } from '../lib/npc'
import {
  blankLocation,
  canNest,
  CHILD_TYPES,
  childrenOf,
  contextFor,
  findPlace,
  generateLocation,
  generateWithContents,
  LOCATION_FIELDS,
  PERSON_FIELDS,
  personIn,
  personToNpc,
  descendantIds,
  capitalCity,
  placeContext,
  reconcile,
  LOCATION_TYPES,
  PARENT_TYPES,
  placePath,
  placeTagline,
  rollLocationField,
  rollWeatherSettings,
  TYPE_LABELS,
  WEATHER_LOCK,
} from '../lib/location'
import { withLocationRemoved, withLocationSaved, withPartyMoved } from '../lib/campaignOps'
import { CLIMATES, ELEVATIONS, formatTemp, weatherOn, weatherSummary } from '../lib/weather'
import { cx, uid } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import Autocomplete from '../components/Autocomplete'
import ComboField from '../components/ComboField'
import { WeatherIcon, useWeather } from '../components/Weather'
import { EmptyState, ErrorState, Field, LoadingState, Modal, PageHeader, SearchInput, Toggle } from '../components/ui'
import { useStickyShorter } from '../lib/useStickyPanel'
import '../styles/npcs.css'
import '../styles/locations.css'

const DAY = 24 * 60
const typeOptions = LOCATION_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))
const a = (type) => (type === 'region' ? 'a region' : `a ${TYPE_LABELS[type].toLowerCase()}`)
const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1)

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

/** The atlas: places nested under the place they're in. */
function Tree({ campaign, parentId, activeId, partyAt, onOpen, onRemove, depth = 0, visible }) {
  const kids = childrenOf(campaign, parentId).filter((p) => !visible || visible.has(p.id))
  if (!kids.length) return null
  return (
    <ul className={cx('loc-tree', depth > 0 ? 'loc-tree--nested' : 'loc-tree--top')}>
      {kids.map((p) => (
        <li key={p.id}>
          <div className={cx('loc-tree__item', activeId === p.id && 'is-active')}>
            <button className="grow" onClick={() => onOpen(p)}>
              <span className="loc-tree__name">
                {partyAt === p.id && <MapPin size={13} className="gold" aria-label="The party is here" />}
                {p.name || `Unnamed ${p.type}`}
              </span>
              <span className="loc-tree__meta">{placeTagline(p)}</span>
            </button>
            <button className="btn btn--ghost btn--icon btn--sm" onClick={() => onRemove(p.id)} title="Delete">
              <Trash2 size={14} />
            </button>
          </div>
          <Tree campaign={campaign} parentId={p.id} activeId={activeId} partyAt={partyAt} onOpen={onOpen} onRemove={onRemove} depth={depth + 1} visible={visible} />
        </li>
      ))}
    </ul>
  )
}

/** The unsaved places rolled inside a new country or region, nested. */
function DraftTree({ contents, parentId, onOpen }) {
  const kids = contents.filter((p) => p.parentId === parentId)
  if (!kids.length) return null
  return (
    <ul className="loc-tree loc-tree--draft">
      {kids.map((p) => (
        <li key={p.id}>
          <div className="loc-tree__item">
            <button className="grow" onClick={() => onOpen(p)} title={`Save everything and open ${p.name}`}>
              <span className="loc-tree__name">{p.name}</span>
              <span className="loc-tree__meta">{placeTagline(p)}</span>
            </button>
          </div>
          <div className="loc-tree--nested">
            <DraftTree contents={contents} parentId={p.id} onOpen={onOpen} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function Locations() {
  // The location tables, plus the NPC tables for the names of rulers and leaders.
  const { data: tables, error, loading, reload } = useAsync(() => Promise.all([getLocationTables(), getNpcTables()]).then(([locations, npc]) => ({ ...locations, npc })), [])
  const { campaign, update } = useCampaign()
  const { toast, confirm, setLeaveGuard, openDetails } = useUi()
  const party = useWeather()

  const [prefs, setPrefs] = useState({ type: 'country', parentId: '', terrain: 'any', withContents: true })
  const [place, setPlace] = useState(null)
  const [query, setQuery] = useState('')
  const locked = useMemo(() => new Set(place?.locked || []), [place?.locked])

  const places = campaign.locations.places
  const isSaved = !!place && places.some((p) => p.id === place.id)
  const fields = place ? LOCATION_FIELDS[place.type] : []

  /* ---------- unsaved work (same rules as the NPC page) ---------- */
  const hasContent = place && (fields.some(([f]) => String(place[f] ?? '').trim()) || place.notes?.trim())
  const isDirty = !!place && !isSaved && !!hasContent
  const placeRef = useRef(place)
  const dirtyRef = useRef(isDirty)
  placeRef.current = place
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

  // Other pages (details panel, journal) can open a place here.
  const location = useLocation()
  useEffect(() => {
    const id = location.state?.openLocation
    const found = id && findPlace(campaign, id)
    if (found && found.id !== placeRef.current?.id) guard(() => setPlace(found))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state])

  // Saved places save as they're edited.
  useEffect(() => {
    if (!place) return
    update((c) => {
      const current = c.locations.places.find((p) => p.id === place.id)
      if (!current || current === place) return c
      return withLocationSaved(c, { ...place, savedAt: current.savedAt })
    })
  }, [place, update])

  /* ---------- generating ---------- */

  const parentOptions = (type) =>
    places
      .filter((p) => PARENT_TYPES[type].includes(p.type))
      .map((p) => ({ value: p.id, label: p.name || `Unnamed ${p.type}`, meta: TYPE_LABELS[p.type], group: TYPE_LABELS[p.type] }))

  /**
   * Rolls a new place (locked fields carry over when re-rolling the same type). Countries
   * and regions come with what's inside them (unsaved until the place is saved).
   */
  const generate = (type = prefs.type, parentId = type === 'country' ? null : prefs.parentId || null, terrain = prefs.terrain, withContents = prefs.withContents) => {
    if (!tables) return
    setPlace((prev) => {
      const same = prev && prev.type === type && !isSavedId(prev.id)
      const carried = same ? new Set(prev.locked || []) : new Set()
      const ctx = contextFor(tables, campaign, parentId)
      const options = { parentId, terrain: terrain !== 'any' ? terrain : undefined }
      if (withContents && (type === 'country' || type === 'region')) {
        const { place: next, contents } = generateWithContents(tables, type, options, ctx, same ? prev : null, carried)
        return { ...next, locked: [...carried], draftContents: contents }
      }
      return { ...generateLocation(tables, type, options, ctx, same ? prev : null, carried), locked: [...carried] }
    })
  }
  const isSavedId = (id) => campaign.locations.places.some((p) => p.id === id)
  const rollFresh = (type, parentId) => guard(() => generate(type, parentId, 'any', true))
  const addManually = (type = prefs.type, parentId = prefs.parentId || null) => guard(() => setPlace(blankLocation(type, parentId)))
  useHotkeys({ g: () => generate() })

  const edit = (patch) => setPlace((p) => ({ ...p, ...patch }))
  /** What a roll for this place has to fit (its own government or terrain, and what it's in). */
  const ctxOf = (p) => placeContext(tables, campaign, p)

  /** Re-rolls one field, then whatever no longer fits it (a new government brings its own ruler, and so on). */
  const rerollInto = (prev, field) => {
    const isLocked = new Set(prev.locked || [])
    if (isLocked.has(field)) return prev
    if (field === WEATHER_LOCK) return { ...prev, weather: rollWeatherSettings(tables, prev.terrain, ctxOf(prev).band) }
    let next = { ...prev, ...rollLocationField(field, prev, tables, ctxOf(prev)) }
    next = reconcile(next, tables, ctxOf(next), isLocked, [field])
    // Rolled contents follow the country's new government too.
    if (next.draftContents && (field === 'government' || field === 'ruler')) {
      const draft = { locations: { places: [next, ...next.draftContents] } }
      next = { ...next, draftContents: next.draftContents.map((p) => reconcile(p, tables, placeContext(tables, draft, p), new Set())) }
    }
    return next
  }
  const reroll = (field) => setPlace((prev) => rerollInto(prev, field))
  const setLocks = (list, on) =>
    setPlace((prev) => {
      const next = new Set(prev.locked || [])
      list.forEach((f) => (on ? next.add(f) : next.delete(f)))
      return { ...prev, locked: [...next] }
    })
  const toggleLock = (field) => setLocks([field], !locked.has(field))
  const allFields = place ? [...fields.map(([f]) => f), ...(place.type === 'region' ? [WEATHER_LOCK] : [])] : []
  const allLocked = allFields.length > 0 && allFields.every((f) => locked.has(f))

  /* ---------- saving, moving, deleting ---------- */

  /** Saves the place and anything rolled inside it. `open`: a place to open afterwards. */
  const save = ({ keepOpen = false, open = null } = {}) => {
    const { draftContents = [], ...own } = place
    update((c) => [own, ...draftContents].reduce(withLocationSaved, c))
    const extra = draftContents.length ? ` with ${draftContents.length} place${draftContents.length > 1 ? 's' : ''} inside` : ''
    toast(`${place.name} saved to your locations${extra}`, { tone: 'success' })
    if (open) setPlace(open)
    else if (keepOpen) setPlace({ ...own, savedAt: Date.now() })
    else setPlace(null)
  }

  /** New contents for an unsaved country or region; the place itself stays (its capital and exports follow the new contents). */
  const rerollContents = () =>
    setPlace((prev) => {
      const keep = new Set([...LOCATION_FIELDS[prev.type].map(([f]) => f).filter((f) => (f !== 'capital' && f !== 'exports') || (prev.locked || []).includes(f)), WEATHER_LOCK])
      const { place: next, contents } = generateWithContents(tables, prev.type, { parentId: prev.parentId }, contextFor(tables, campaign, prev.parentId), prev, keep)
      return { ...next, id: prev.id, people: prev.people, locked: prev.locked, draftContents: contents.map((p) => (p.parentId === next.id ? { ...p, parentId: prev.id } : p)) }
    })

  /** Makes the person a field names (a ruler or leader) into a roster NPC, linked from here. */
  const makeNpc = (field, label) => {
    const person = personIn(place, field)
    if (!person || !tables) return
    const npc = personToNpc(tables.npc, person, place, label, generateNpc)
    update((c) => ({ ...c, npcs: [npc, ...c.npcs] }))
    edit({ people: { ...place.people, [field]: { ...person, npcId: npc.id } } })
    toast(`${npc.name} added to your NPC roster`, { tone: 'success' })
  }

  const setParent = (parentId) => {
    const parent = parentId ? findPlace(campaign, parentId) : null
    if (!canNest(place.type, parent)) return
    edit({ parentId: parentId || null })
  }

  const remove = async (id) => {
    const target = findPlace(campaign, id)
    const inside = descendantIds(campaign, id).length
    const places = (n) => `${n} place${n > 1 ? 's' : ''}`
    const answer = await confirm({
      title: `Delete ${target?.name || 'this place'}?`,
      message: inside
        ? `It has ${places(inside)} inside, which will be deleted too. To keep them (they move up a level), use the arrow to delete just ${target?.name || 'this place'}.`
        : 'Your notes and any weather you set there go with it.',
      confirmLabel: inside ? 'Delete all' : 'Delete',
      altLabel: inside ? `Delete just ${target?.name || 'this'}` : undefined,
      tone: 'danger',
    })
    if (!answer) return
    const gone = answer === true && inside ? new Set(descendantIds(campaign, id)) : new Set()
    update((c) => withLocationRemoved(c, id, { withContents: answer === true && inside > 0 }))
    if (gone.has(placeRef.current?.id)) setPlace(null)
    if (placeRef.current?.id === id) setPlace(null)
  }

  const moveParty = () => {
    // An unsaved place is saved first, with everything it comes with (as Save does).
    if (!isSaved) {
      const { draftContents = [], ...own } = place
      update((c) => [own, ...draftContents].reduce(withLocationSaved, c))
      setPlace({ ...own, savedAt: Date.now() })
    }
    update((c) => withPartyMoved(c, place.id))
    toast(`The party is now in ${place.name}`, { tone: 'success' })
  }

  /** Opens an unsaved copy of a saved place (just the place, not what's inside it). */
  const duplicate = () => {
    const { draftContents, capital, savedAt, ...own } = place
    const people = Object.fromEntries(Object.entries(place.people || {}).map(([field, person]) => [field, { ...person, npcId: undefined }]))
    setPlace({ ...own, id: uid(), createdAt: Date.now(), name: `${place.name} (copy)`, people })
    toast(`Copy of ${place.name} opened. Save it to keep it.`, { tone: 'success' })
  }

  const answerLeave = (choice) => {
    if (choice === 'save') save()
    if (choice === 'discard') setPlace(null)
    leavePrompt?.resolve(choice !== 'cancel')
    setLeavePrompt(null)
  }

  /* ---------- the atlas ---------- */

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return null
    const shown = new Set()
    for (const p of places) {
      if (![p.name, p.knownFor, p.terrain, p.notes].some((v) => String(v || '').toLowerCase().includes(q))) continue
      // Show matches with the places they're inside, so the tree still makes sense.
      let current = p
      const seen = new Set()
      while (current && !seen.has(current.id)) {
        shown.add(current.id)
        seen.add(current.id)
        current = current.parentId ? findPlace(campaign, current.parentId) : null
      }
    }
    return shown
  }, [query, places, campaign])

  // Places whose parent is gone show at the top level.
  const orphans = places.filter((p) => p.parentId && !findPlace(campaign, p.parentId))
  useEffect(() => {
    if (orphans.length) update((c) => ({ ...c, locations: { ...c.locations, places: c.locations.places.map((p) => (p.parentId && !findPlace(c, p.parentId) ? { ...p, parentId: null } : p)) } }))
  }, [orphans.length, update])

  const openPlace = (p) => p.id !== place?.id && guard(() => setPlace(p))
  const parent = place?.parentId ? findPlace(campaign, place.parentId) : null
  const here = place && isSaved ? childrenOf(campaign, place.id) : []
  const regionWeather = place?.type === 'region' && isSaved ? weatherOn(campaign, place, Math.floor(campaign.calendar.now / DAY)) : null
  const unit = campaign.settings.temperatureUnit || 'F'

  const generatorRef = useRef(null)
  const listRef = useRef(null)
  useStickyShorter([generatorRef, listRef])

  return (
    <div className="locations">
      <div className="npcs__layout">
        <section className="npc-generator" ref={generatorRef}>
          <PageHeader
            icon={MapIcon}
            eyebrow="Your world"
            title="Locations"
            subtitle="Countries, regions, cities, towns and suburbs. Write them up or roll them, nest each inside the next, and mark where the party is: the weather follows that region’s climate."
          />

          <section className="loc-party card card--pad">
            <MapPin size={20} className="gold" />
            {party.place ? (
              <div className="grow">
                <span className="eyebrow">The party is in</span>
                <button className="loc-party__where" onClick={() => openPlace(party.place)}>
                  {placePath(campaign, party.place)}
                </button>
              </div>
            ) : (
              <p className="grow muted">The party isn’t anywhere yet. Open a place and choose “Party is here”.</p>
            )}
            {party.weather && (
              <button className="weather-chip" onClick={() => openDetails({ type: 'weather', name: 'Weather' })}>
                <WeatherIcon weather={party.now} />
                <span className="weather-chip__temp">{formatTemp(party.now.temp, unit)}</span>
                <span className="weather-chip__sky">{weatherSummary(party.now)}</span>
              </button>
            )}
            {party.place && !party.region && <span className="faint small">No weather: it isn’t inside a region.</span>}
          </section>

          <div className="npc-options loc-options card card--pad">
            <Field label="Kind of place">
              <Autocomplete label="Kind of place" value={prefs.type} onChange={(type) => setPrefs((p) => ({ ...p, type, parentId: '' }))} options={typeOptions} />
            </Field>
            {prefs.type !== 'country' && (
              <Field label="Inside">
                <Autocomplete
                  label="Inside"
                  value={prefs.parentId}
                  onChange={(parentId) => setPrefs((p) => ({ ...p, parentId }))}
                  options={[{ value: '', label: 'Nowhere yet (top level)' }, ...parentOptions(prefs.type)]}
                />
              </Field>
            )}
            {prefs.type === 'region' && (
              <Field label="Terrain">
                <Autocomplete
                  label="Terrain"
                  value={prefs.terrain}
                  onChange={(terrain) => setPrefs((p) => ({ ...p, terrain }))}
                  options={[{ value: 'any', label: 'Any terrain' }, ...(tables?.terrains || []).map((t) => ({ value: t, label: cap(t) }))]}
                />
              </Field>
            )}
            {(prefs.type === 'country' || prefs.type === 'region') && (
              <div className="loc-options__toggle">
                <Toggle
                  checked={prefs.withContents}
                  onChange={(withContents) => setPrefs((p) => ({ ...p, withContents }))}
                  label={prefs.type === 'country' ? 'With regions, cities and towns' : 'With cities and towns'}
                />
              </div>
            )}
            <div className="npc-options__actions">
              <button className="btn btn--subtle btn--lg" onClick={() => addManually()} disabled={!tables}>
                <PenLine size={18} /> Add manually
              </button>
              <button className="btn btn--primary btn--lg" onClick={() => generate()} disabled={!tables}>
                <Dices size={18} /> Roll {a(prefs.type)} <kbd>G</kbd>
              </button>
            </div>
          </div>

          {error && <ErrorState error={error} onRetry={reload} />}
          {loading && <LoadingState label="Unrolling the maps…" />}

          {!place && tables && (
            <EmptyState
              icon={MapIcon}
              title="Where are we?"
              action={
                <div className="row row--wrap" style={{ justifyContent: 'center' }}>
                  <button className="btn btn--subtle btn--lg" onClick={() => addManually()}>
                    <PenLine size={18} /> Add {a(prefs.type)} manually
                  </button>
                  <button className="btn btn--primary btn--lg" onClick={() => generate()}>
                    <Dices size={18} /> Roll {a(prefs.type)}
                  </button>
                </div>
              }
            >
              Start wherever suits you: a whole country, or just the town the adventure begins in. Choose what it’s inside to keep your world in order.
            </EmptyState>
          )}

          {place && tables && (
            <article className="npc-card loc-card card" key={place.id}>
              <header className="npc-card__header">
                <div className="npc-card__corner">
                  <span className="npc-section__controls">
                    <button className={cx('icon-toggle', allLocked && 'is-on')} onClick={() => setLocks(allFields, !allLocked)} title={allLocked ? 'Unlock everything' : 'Lock everything'}>
                      {allLocked ? <Lock size={14} /> : <LockOpen size={14} />}
                    </button>
                    <button className="icon-toggle" onClick={() => setPlace((prev) => allFields.reduce(rerollInto, prev))} disabled={allLocked} title="Re-roll everything that isn’t locked">
                      <RefreshCw size={14} />
                    </button>
                  </span>
                  <button className="btn btn--ghost btn--icon" onClick={() => guard(() => setPlace(null))} title={isSaved ? 'Close' : 'Close (asks to save or discard)'} aria-label="Close">
                    <X size={18} />
                  </button>
                </div>
                <div className="npc-card__crest">
                  <MapIcon size={30} />
                </div>
                <div className="grow">
                  <span className="badge badge--gold">{TYPE_LABELS[place.type]}</span>
                  <div className={cx('npc-field npc-field--name', locked.has('name') && 'is-locked')}>
                    <input className="npc-name-input" value={place.name} onChange={(e) => edit({ name: e.target.value })} placeholder={`Name this ${place.type}`} aria-label="Name" readOnly={locked.has('name')} />
                    <FieldControls label="Name" locked={locked.has('name')} onToggleLock={() => toggleLock('name')} onReroll={() => reroll('name')} />
                  </div>
                  {place.type !== 'country' && (
                    <div className="loc-card__parent">
                      <span className="faint small">Inside</span>
                      <span className="loc-card__parent-select">
                        <Autocomplete
                          label="Inside"
                          value={place.parentId || ''}
                          onChange={setParent}
                          options={[{ value: '', label: 'Nowhere yet (top level)' }, ...parentOptions(place.type).filter((o) => o.value !== place.id)]}
                        />
                      </span>
                      {parent && (
                        <button className="btn btn--ghost btn--sm" onClick={() => openPlace(parent)} title={`Open ${parent.name}`}>
                          Open <ChevronRight size={14} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </header>

              <div className="loc-card__fields">
                {fields
                  .filter(([f]) => f !== 'name')
                  .map(([field, label, kind]) => (
                    <div key={field} className={cx('npc-field', kind === 'long' && 'loc-field--long', locked.has(field) && 'is-locked')}>
                      <div className="npc-field__head">
                        <span className="npc-field__label">{label}</span>
                        {PERSON_FIELDS[place.type].includes(field) &&
                          (() => {
                            const person = personIn(place, field)
                            if (!person) return null
                            const npc = person.npcId && campaign.npcs.find((n) => n.id === person.npcId)
                            return npc ? (
                              <button className="loc-person-btn" onClick={() => openDetails({ type: 'npc', id: npc.id, name: npc.name })} title={`View ${npc.name}`}>
                                <UserRound size={13} /> View NPC
                              </button>
                            ) : (
                              <button
                                className="loc-person-btn"
                                onClick={() => makeNpc(field, place.type === 'country' ? 'Rules' : 'Leads')}
                                title={`Roll ${person.name} as an NPC (keeping their name, race and role) and add them to your roster`}
                              >
                                <UserPlus size={13} /> Make NPC
                              </button>
                            )
                          })()}
                        {field === 'capital' &&
                          (() => {
                            const city = capitalCity(place, isSaved ? descendantIds(campaign, place.id).map((id) => findPlace(campaign, id)) : place.draftContents || [])
                            if (!city) return null
                            return isSaved ? (
                              <button className="loc-person-btn" onClick={() => openDetails({ type: 'location', id: city.id, name: city.name })} title={`View ${city.name}`}>
                                <Building2 size={13} /> View city
                              </button>
                            ) : (
                              <button className="loc-person-btn" onClick={() => save({ open: city })} title={`Save this country with its places and open ${city.name}`}>
                                <Building2 size={13} /> View city
                              </button>
                            )
                          })()}
                        <FieldControls label={label} locked={locked.has(field)} onToggleLock={() => toggleLock(field)} onReroll={() => reroll(field)} />
                      </div>
                      {field === 'terrain' ? (
                        <ComboField label="Terrain" value={place.terrain || ''} onChange={(terrain) => edit({ terrain })} groups={[{ options: tables.terrains }]} minSize={6} disabled={locked.has('terrain')} />
                      ) : kind === 'number' ? (
                        <input
                          className="npc-field__input"
                          type="number"
                          min="0"
                          value={place[field] ?? ''}
                          onChange={(e) => edit({ [field]: e.target.value === '' ? '' : Number(e.target.value) })}
                          aria-label={label}
                          readOnly={locked.has(field)}
                        />
                      ) : (
                        <AutoTextarea value={place[field] || ''} onChange={(value) => edit({ [field]: value })} label={label} placeholder={`Add ${label.toLowerCase()}…`} readOnly={locked.has(field)} />
                      )}
                    </div>
                  ))}
              </div>

              {place.type === 'region' && (
                <section className={cx('loc-weather', locked.has(WEATHER_LOCK) && 'is-locked')}>
                  <div className="npc-group__head">
                    <h3 className="eyebrow">Climate (for the weather)</h3>
                    <FieldControls label="Climate" locked={locked.has(WEATHER_LOCK)} onToggleLock={() => toggleLock(WEATHER_LOCK)} onReroll={() => reroll(WEATHER_LOCK)} />
                  </div>
                  <div className="loc-weather__grid">
                    <Field label="Climate">
                      <Autocomplete
                        label="Climate"
                        value={place.weather?.climate || 'temperate'}
                        readOnly={locked.has(WEATHER_LOCK)}
                        onChange={(climate) => edit({ weather: { ...place.weather, climate } })}
                        options={Object.entries(CLIMATES).map(([value, c]) => ({ value, label: c.label }))}
                      />
                    </Field>
                    <Field label="Elevation">
                      <Autocomplete
                        label="Elevation"
                        value={place.weather?.elevation || 'lowland'}
                        readOnly={locked.has(WEATHER_LOCK)}
                        onChange={(elevation) => edit({ weather: { ...place.weather, elevation } })}
                        options={Object.entries(ELEVATIONS).map(([value, e]) => ({ value, label: e.label }))}
                      />
                    </Field>
                    <Field label="Hemisphere" hint="Southern flips the seasons">
                      <Autocomplete
                        label="Hemisphere"
                        value={place.weather?.hemisphere || 'north'}
                        readOnly={locked.has(WEATHER_LOCK)}
                        onChange={(hemisphere) => edit({ weather: { ...place.weather, hemisphere } })}
                        options={[
                          { value: 'north', label: 'Northern' },
                          { value: 'south', label: 'Southern' },
                        ]}
                      />
                    </Field>
                    <Toggle
                      checked={!!place.weather?.coastal}
                      onChange={(coastal) => !locked.has(WEATHER_LOCK) && edit({ weather: { ...place.weather, coastal } })}
                      label="By the sea"
                      description="Milder, foggier and windier"
                    />
                  </div>
                  {regionWeather && (
                    <p className="loc-weather__today">
                      <WeatherIcon weather={regionWeather} /> Today here: {weatherSummary(regionWeather)}
                      {regionWeather.underground ? `, ${formatTemp((regionWeather.high + regionWeather.low) / 2, unit)}` : `, ${formatTemp(regionWeather.high, unit)} / ${formatTemp(regionWeather.low, unit)}`}
                    </p>
                  )}
                </section>
              )}

              <Field label="Your notes" className="npc-card__notes">
                <textarea className="textarea" value={place.notes || ''} placeholder="What happened here, who the party knows…" onChange={(e) => edit({ notes: e.target.value })} />
              </Field>

              {isSaved && CHILD_TYPES[place.type].length > 0 && (
                <section className="loc-here">
                  <h3 className="eyebrow">Places here</h3>
                  {here.length > 0 && (
                    <ul className="loc-here__list">
                      {here.map((p) => (
                        <li key={p.id}>
                          <button className="loc-here__item" onClick={() => openPlace(p)}>
                            <span className="open-target__title">{p.name || `Unnamed ${p.type}`}</span>
                            <span className="open-target__meta">{placeTagline(p)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="row row--wrap">
                    {CHILD_TYPES[place.type].map((type) => (
                      <span key={type} className="row">
                        <button className="btn btn--subtle btn--sm" onClick={() => rollFresh(type, place.id)}>
                          <Dices size={14} /> Roll {a(type)} here
                        </button>
                        <button className="btn btn--ghost btn--sm" onClick={() => addManually(type, place.id)}>
                          <Plus size={14} /> Add {a(type)}
                        </button>
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {!isSaved && place.draftContents?.length > 0 && (
                <section className="loc-here">
                  <div className="npc-group__head">
                    <h3 className="eyebrow">Comes with {place.draftContents.length} places</h3>
                    <span className="row">
                      <button className="btn btn--ghost btn--sm" onClick={rerollContents} title="Roll new regions, cities and towns, keeping this place as it is">
                        <RefreshCw size={14} /> Re-roll these
                      </button>
                      <button className="btn btn--ghost btn--sm" onClick={() => edit({ draftContents: [] })} title="Save just this place">
                        <X size={14} /> Leave them out
                      </button>
                    </span>
                  </div>
                  <DraftTree contents={place.draftContents} parentId={place.id} onOpen={(p) => save({ open: p })} />
                  <p className="faint small">They’re saved with it. Click one to save everything and open it.</p>
                </section>
              )}

              <footer className="npc-card__footer">
                <div className="row row--wrap">
                  {isSaved && (
                    <button className="btn btn--ghost" onClick={duplicate} title="Open a copy of this place to edit and save as somewhere new">
                      <CopyPlus size={16} /> Duplicate
                    </button>
                  )}
                  {isSaved && (
                    <button className="btn btn--ghost" onClick={() => remove(place.id)}>
                      <Trash2 size={16} /> Delete
                    </button>
                  )}
                </div>
                <div className="row row--wrap">
                  {campaign.locations.partyAt === place.id ? (
                    <span className="npc-card__saved">
                      <MapPin size={16} /> The party is here
                    </span>
                  ) : (
                    <button
                      className="btn btn--subtle"
                      onClick={moveParty}
                      disabled={!place.name.trim()}
                      title={!place.name.trim() ? 'Give it a name first' : isSaved ? 'Move the party here (logged in the journal)' : 'Saves it, and moves the party here'}
                    >
                      <MapPin size={16} /> Party is here
                    </button>
                  )}
                  {isSaved ? (
                    <span className="npc-card__saved" title="Changes save automatically">
                      <Check size={16} /> Saved · auto-saved
                    </span>
                  ) : (
                    <button className="btn btn--gold" onClick={() => save()} disabled={!place.name.trim()} title={place.name.trim() ? undefined : 'Give it a name first'}>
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
            <h2 className="section-title">Atlas</h2>
            <span className="badge">{places.length}</span>
          </div>
          {places.length > 4 && <SearchInput value={query} onChange={setQuery} placeholder="Search places…" />}
          {places.length === 0 ? (
            <EmptyState icon={MapIcon} title="Nowhere yet">
              Saved places appear here, each inside the one it belongs to.
            </EmptyState>
          ) : visible && visible.size === 0 ? (
            <p className="faint small">
              <Search size={14} /> No matches.
            </p>
          ) : (
            <div className="loc-atlas__scroll">
              <Tree campaign={campaign} parentId={null} activeId={place?.id} partyAt={campaign.locations.partyAt} onOpen={openPlace} onRemove={remove} visible={visible} />
            </div>
          )}
        </aside>
      </div>

      <Modal
        open={!!leavePrompt && !!place}
        onClose={() => answerLeave('cancel')}
        size="sm"
        title="Save this place?"
        footer={
          <>
            <button className="btn btn--ghost" onClick={() => answerLeave('cancel')}>
              Cancel
            </button>
            <div className="grow" />
            <button className="btn btn--danger" onClick={() => answerLeave('discard')}>
              <Trash2 size={16} /> Discard
            </button>
            <button className="btn btn--gold" disabled={!place?.name?.trim()} onClick={() => answerLeave('save')}>
              <BookmarkPlus size={16} /> Save
            </button>
          </>
        }
      >
        <p className="muted">
          {place?.name?.trim() ? <strong>{place.name}</strong> : 'This place'} isn’t saved yet. Save it so you can find it again, or discard it.
        </p>
      </Modal>
    </div>
  )
}
