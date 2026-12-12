/**
 * Journal: an in-world clock & calendar plus a session log. Entries are stamped
 * with both the real date and the in-game date. Combat, loot, rests and NPCs
 * from other pages write here automatically. Under the month, the world's moons show their
 * phases for the day picked (or today).
 */
import { useMemo, useRef, useState } from 'react'
import { BedDouble, BookMarked, CalendarDays, ChevronLeft, ChevronRight, Coins, Feather, Flag, Moon, Pencil, Search, Sun, Sunrise, Sunset, Swords, Trash2, UserRound, Clock, MapPin } from 'lucide-react'
import { formatClock, formatGameDate, formatYear, fromGameDate, partOfDay, TIME_PRESETS, toGameDate } from '../lib/calendar'
import { cx, formatRealTime } from '../lib/util'
import { shownEntries } from '../lib/campaignOps'
import { useActions } from '../state/useActions'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import { ChipGroup, EmptyState, Field, Modal, OpenTarget, PageHeader, SearchInput } from '../components/ui'
import { journalTarget } from '../lib/journalLinks'
import '../styles/journal.css'
import Autocomplete from '../components/Autocomplete'
import MoonGlyph from '../components/MoonGlyph'
import { moonOn } from '../lib/moon'
import { useStickyPanel } from '../lib/useStickyPanel'

const TYPES = {
  note: { label: 'Notes', icon: Feather },
  session: { label: 'Sessions', icon: BookMarked },
  combat: { label: 'Combat', icon: Swords },
  loot: { label: 'Loot', icon: Coins },
  npc: { label: 'NPCs', icon: UserRound },
  rest: { label: 'Rests', icon: BedDouble },
  travel: { label: 'Travel', icon: MapPin },
  faction: { label: 'Factions', icon: Flag },
}

function SkyIcon({ hour }) {
  if (hour >= 5 && hour < 8) return <Sunrise />
  if (hour >= 8 && hour < 18) return <Sun />
  if (hour >= 18 && hour < 21) return <Sunset />
  return <Moon />
}

const TIME_SHORTCUTS = [
  { label: 'Dawn', hour: 6 },
  { label: 'Noon', hour: 12 },
  { label: 'Dusk', hour: 18 },
  { label: 'Midnight', hour: 0 },
]

/**
 * Picking a date and time on the world's own calendar: its months, weekdays and year
 * label, a month at a time, plus the time of day.
 */
function SetDateModal({ open, onClose, calendar, now, onSave }) {
  const { config } = calendar
  const current = toGameDate(now, config)
  const [form, setForm] = useState({ year: current.year, monthIndex: current.monthIndex, day: current.day, hour: current.hour, minute: current.minute })
  const [view, setView] = useState({ year: current.year, monthIndex: current.monthIndex }) // the month on show
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const months = config.months
  const shownMonth = months[view.monthIndex]
  const weekLength = config.weekdays.length || 7
  const firstDay = Math.floor(fromGameDate({ year: view.year, monthIndex: view.monthIndex, day: 1 }, config) / 1440)
  const cells = [...Array(firstDay % weekLength).fill(null), ...Array.from({ length: Number(shownMonth.days) }, (_, i) => i + 1)]
  const step = (by) =>
    setView((v) => {
      let monthIndex = v.monthIndex + by
      let year = v.year
      if (monthIndex < 0) [monthIndex, year] = [months.length - 1, Math.max(0, year - 1)]
      if (monthIndex >= months.length) [monthIndex, year] = [0, year + 1]
      return { year, monthIndex }
    })
  const picked = { ...form, day: Math.min(form.day, Number(months[form.monthIndex].days)) }
  const next = fromGameDate(picked, config)
  const save = () => {
    onSave(next)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Set the date and time"
      size="sm"
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={save} disabled={next === now}>
            Set date
          </button>
        </>
      }
    >
      <div className="date-picker">
        <div className="date-picker__head">
          <button className="btn btn--ghost btn--icon btn--sm" onClick={() => step(-1)} aria-label="Previous month" disabled={view.year === 0 && view.monthIndex === 0}>
            <ChevronLeft size={16} />
          </button>
          <span className="date-picker__month">
            <Autocomplete key={view.monthIndex} label="Month" value={view.monthIndex} onChange={(monthIndex) => setView((v) => ({ ...v, monthIndex: Number(monthIndex) }))} options={months.map((m, i) => ({ value: i, label: m.name || `Month ${i + 1}` }))} />
          </span>
          <label className="date-picker__year">
            <span className="faint small">{config.yearSuffix?.trim() || 'Year'}</span>
            <input className="input input--number" type="number" min="0" value={view.year} onChange={(e) => setView((v) => ({ ...v, year: Math.max(0, Math.round(Number(e.target.value) || 0)) }))} aria-label="Year" />
          </label>
          <button className="btn btn--ghost btn--icon btn--sm" onClick={() => step(1)} aria-label="Next month">
            <ChevronRight size={16} />
          </button>
        </div>
        <div className="date-picker__grid" style={{ gridTemplateColumns: `repeat(${weekLength}, 1fr)` }}>
          {config.weekdays.map((w, i) => (
            <span key={i} className="month-view__weekday" title={w}>
              {w.slice(0, 2)}
            </span>
          ))}
          {cells.map((day, i) => {
            if (!day) return <span key={`blank-${i}`} />
            const isPicked = form.year === view.year && form.monthIndex === view.monthIndex && form.day === day
            const isToday = current.year === view.year && current.monthIndex === view.monthIndex && current.day === day
            return (
              <button
                key={day}
                type="button"
                className={cx('month-view__day', isPicked && 'is-today', !isPicked && isToday && 'is-selected')}
                onClick={() => set({ year: view.year, monthIndex: view.monthIndex, day })}
                title={isToday ? 'Today' : undefined}
                aria-pressed={isPicked}
              >
                {day}
              </button>
            )
          })}
        </div>
        <div className="date-picker__time">
          <span className="field__label">Time</span>
          <div className="date-picker__time-row">
            <input className="input input--number" type="number" min="0" max="23" value={form.hour} onChange={(e) => set({ hour: Math.max(0, Math.min(23, Math.round(Number(e.target.value) || 0))) })} aria-label="Hour (0 to 23)" />
            <span className="date-picker__colon">:</span>
            <input className="input input--number" type="number" min="0" max="59" value={String(form.minute).padStart(2, '0')} onChange={(e) => set({ minute: Math.max(0, Math.min(59, Math.round(Number(e.target.value) || 0))) })} aria-label="Minute" />
            <span className="muted small">{formatClock(form)}</span>
          </div>
          <div className="date-picker__shortcuts">
            {TIME_SHORTCUTS.map((t) => (
              <button key={t.label} type="button" className={cx('chip', form.hour === t.hour && form.minute === 0 && 'is-active')} onClick={() => set({ hour: t.hour, minute: 0 })}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <p className="date-picker__summary">
          <CalendarDays size={15} /> {formatGameDate(next, config)}
        </p>
      </div>
    </Modal>
  )
}

/** The world's moons on one day. */
function MoonPhases({ moons, day, isToday, config }) {
  if (!moons?.length) return null
  return (
    <div className="month-view__moons">
      <span className="eyebrow">{isToday ? 'Moons today' : `Moons on ${formatGameDate(day * 1440, config, { withTime: false })}`}</span>
      <ul>
        {moons.map((moon) => {
          const p = moonOn(moon, day)
          return (
            <li key={moon.id} className="month-view__moon">
              <MoonGlyph fraction={p.fraction} size={24} title={p.phase} />
              <span className="grow">
                <strong>{moon.name || 'Unnamed moon'}</strong>
                <span className="month-view__moon-phase">{p.phase}</span>
              </span>
              <span className="faint small" title={`Its cycle is ${moon.cycle} days`}>
                day {p.dayOfCycle}/{moon.cycle}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function MonthView({ calendar, now, entries, selectedDay, onSelectDay, moons }) {
  const today = toGameDate(now, calendar.config)
  const [offset, setOffset] = useState(0)

  // Figure out which month to show (relative to today's month).
  const months = calendar.config.months
  let monthIndex = today.monthIndex + offset
  let year = today.year
  while (monthIndex < 0) {
    monthIndex += months.length
    year--
  }
  while (monthIndex >= months.length) {
    monthIndex -= months.length
    year++
  }
  const month = months[monthIndex]
  const firstDayTotal = Math.floor(fromGameDate({ year, monthIndex, day: 1 }, calendar.config) / 1440)
  const weekLength = calendar.config.weekdays.length || 7
  const leading = firstDayTotal % weekLength

  const daysWithEntries = useMemo(() => new Set(entries.map((e) => Math.floor(e.gameTime / 1440))), [entries])

  const cells = []
  for (let i = 0; i < leading; i++) cells.push(null)
  for (let d = 1; d <= month.days; d++) cells.push(d)

  return (
    <div className="month-view">
      <div className="month-view__head">
        <button className="btn btn--ghost btn--icon btn--sm" onClick={() => setOffset((o) => o - 1)} aria-label="Previous month">
          <ChevronLeft size={16} />
        </button>
        <strong>
          {month.name} <span className="faint">{year}</span>
        </strong>
        <button className="btn btn--ghost btn--icon btn--sm" onClick={() => setOffset((o) => o + 1)} aria-label="Next month">
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="month-view__grid" style={{ gridTemplateColumns: `repeat(${weekLength}, 1fr)` }}>
        {calendar.config.weekdays.map((w) => (
          <span key={w} className="month-view__weekday" title={w}>
            {w.slice(0, 2)}
          </span>
        ))}
        {cells.map((day, i) => {
          if (!day) return <span key={`blank-${i}`} />
          const total = firstDayTotal + day - 1
          const isToday = total === today.totalDays
          const hasEntries = daysWithEntries.has(total)
          return (
            <button
              key={day}
              className={cx('month-view__day', isToday && 'is-today', hasEntries && 'has-entries', selectedDay === total && 'is-selected')}
              onClick={() => onSelectDay(selectedDay === total ? null : total)}
              title={hasEntries ? 'Show entries and moons for this day' : moons?.length ? 'Show the moons on this day' : undefined}
            >
              {day}
            </button>
          )
        })}
      </div>
      <MoonPhases moons={moons} day={selectedDay ?? today.totalDays} isToday={(selectedDay ?? today.totalDays) === today.totalDays} config={calendar.config} />
    </div>
  )
}

export default function Journal() {
  const { campaign, world, update, addLog, advanceTime } = useCampaign()
  const sideRef = useRef(null)
  useStickyPanel(sideRef)
  const { toast, openDetails } = useUi()
  const [draft, setDraft] = useState({ title: '', body: '' })
  const [types, setTypes] = useState([])
  const [query, setQuery] = useState('')
  const [dayFilter, setDayFilter] = useState(null)
  const [custom, setCustom] = useState({ amount: 30, unit: 'minutes' })
  const [setDateOpen, setSetDateOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)

  const { calendar, journal } = campaign
  const date = toGameDate(calendar.now, calendar.config)

  // Plain time jumps aren't logged (every entry carries its in-game time); rests are, as on the Party page.
  const { rest: takeRest } = useActions()
  const advance = (minutes, rest) => (rest ? takeRest(rest) : advanceTime(minutes))

  const startSession = () => {
    const number = journal.session + 1
    update((c) => ({ ...c, journal: { ...c.journal, session: number } }))
    addLog({ type: 'session', title: `Session ${number} begins`, session: number, body: formatGameDate(calendar.now, calendar.config) })
    toast(`Session ${number} started`, { tone: 'success' })
  }

  const submit = (e) => {
    e?.preventDefault()
    if (!draft.body.trim() && !draft.title.trim()) return
    if (editingId) {
      update((c) => ({
        ...c,
        journal: { ...c.journal, entries: c.journal.entries.map((en) => (en.id === editingId ? { ...en, title: draft.title.trim(), body: draft.body.trim() } : en)) },
      }))
      setEditingId(null)
    } else {
      addLog({ type: 'note', title: draft.title.trim() || 'Note', body: draft.body.trim() })
    }
    setDraft({ title: '', body: '' })
  }

  const remove = (id) => update((c) => ({ ...c, journal: { ...c.journal, entries: c.journal.entries.filter((e) => e.id !== id) } }))

  const shown = shownEntries(journal)
  const entries = shown.filter((entry) => {
    if (types.length && !types.includes(entry.type)) return false
    if (dayFilter !== null && Math.floor(entry.gameTime / 1440) !== dayFilter) return false
    if (query && !`${entry.title} ${entry.body || ''}`.toLowerCase().includes(query.toLowerCase())) return false
    return true
  })

  // Group consecutive entries by session for the feed.
  const grouped = []
  for (const entry of entries) {
    const last = grouped[grouped.length - 1]
    if (last && last.session === entry.session) last.entries.push(entry)
    else grouped.push({ session: entry.session, entries: [entry] })
  }

  const typeCounts = shown.reduce((acc, e) => ({ ...acc, [e.type]: (acc[e.type] || 0) + 1 }), {})

  return (
    <div className="journal">
      <PageHeader
        icon={Feather}
        eyebrow="Your world"
        title="Journal"
        subtitle="Keep time in your world and a running record of every session."
        actions={
          <button className="btn btn--primary" onClick={startSession}>
            <Flag size={16} /> Start session {journal.session + 1}
          </button>
        }
      />

      <div className="journal__layout">
        <aside className="journal__side" ref={sideRef}>
          <div className={cx('clock card', `clock--${partOfDay(date.hour).toLowerCase().replace(' ', '-')}`)}>
            {/* The sky beside the time, rather than above it, keeps the column short. */}
            <div className="clock__head">
              <div className="clock__sky" aria-hidden="true">
                <SkyIcon hour={date.hour} />
              </div>
              <div className="clock__now">
                <span className="eyebrow">{partOfDay(date.hour)}</span>
                <div className="clock__time">{formatClock(date)}</div>
              </div>
            </div>
            <div className="clock__date">
              {date.weekday}, {date.day} {date.monthName} <span className="clock__year">· {formatYear(date.year, calendar.config)}</span>
            </div>
            <div className="clock__presets">
              {TIME_PRESETS.map((p) => (
                <button key={p.label} className="btn btn--subtle btn--sm" onClick={() => advance(p.minutes, p.rest)}>
                  {p.rest ? <BedDouble size={14} /> : <Clock size={14} />} {p.label}
                </button>
              ))}
            </div>
            <form
              className="clock__custom"
              onSubmit={(e) => {
                e.preventDefault()
                const factor = { minutes: 1, hours: 60, days: 1440 }[custom.unit]
                if (custom.amount) advance(Number(custom.amount) * factor)
              }}
            >
              <input className="input input--number" type="number" min="1" value={custom.amount} onChange={(e) => setCustom((c) => ({ ...c, amount: e.target.value }))} aria-label="Amount of time" />
              <span className="journal__unit">
                <Autocomplete label="Unit" value={custom.unit} onChange={(unit) => setCustom((c) => ({ ...c, unit }))} options={['minutes', 'hours', 'days']} />
              </span>
              <button className="btn btn--gold" type="submit">
                Advance
              </button>
            </form>
            <button className="btn btn--subtle clock__set-date" onClick={() => setSetDateOpen(true)}>
              <CalendarDays size={16} /> Set exact date
            </button>
          </div>

          <div className="card card--pad">
            <MonthView calendar={calendar} now={calendar.now} entries={shown} selectedDay={dayFilter} onSelectDay={setDayFilter} moons={world?.moons} />
          </div>
        </aside>

        <section className="journal__feed">
          <form className="composer card" onSubmit={submit}>
            <input className="composer__title" placeholder="Title (optional)" value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
            <textarea
              className="composer__body"
              placeholder="What happened? Rumors heard, deals struck, plans made…"
              value={draft.body}
              onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(e)
              }}
            />
            <div className="composer__footer">
              <span className="faint small">
                Stamped {formatGameDate(calendar.now, calendar.config)}
                <span className="kbd-hint">
                  {' '}
                  · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to save
                </span>
              </span>
              <div className="row">
                {editingId && (
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => {
                      setEditingId(null)
                      setDraft({ title: '', body: '' })
                    }}
                  >
                    Cancel
                  </button>
                )}
                <button className="btn btn--primary" type="submit">
                  <Pencil size={15} /> {editingId ? 'Save edit' : 'Add entry'}
                </button>
              </div>
            </div>
          </form>

          <div className="journal__filters">
            <ChipGroup
              size="sm"
              options={Object.entries(TYPES)
                .filter(([key]) => typeCounts[key])
                .map(([value, t]) => ({ value, label: t.label, count: typeCounts[value] }))}
              value={types}
              onChange={setTypes}
            />
            <div className="grow" />
            {dayFilter !== null && (
              <button className="chip is-active" onClick={() => setDayFilter(null)}>
                Day filter ✕
              </button>
            )}
            <div style={{ width: 240 }}>
              <SearchInput value={query} onChange={setQuery} placeholder="Search the journal…" />
            </div>
          </div>

          {shown.length === 0 ? (
            <EmptyState icon={Feather} title="A blank page">
              Start a session, write a note, or just play — combat, loot, rests and new NPCs are recorded here automatically.
            </EmptyState>
          ) : entries.length === 0 ? (
            <EmptyState icon={Search} title="Nothing matches">
              Try clearing the filters.
            </EmptyState>
          ) : (
            grouped.map((group, gi) => (
              <div key={gi} className="session-group">
                <h2 className="session-group__title">{group.session ? `Session ${group.session}` : 'Before the first session'}</h2>
                <ol className="timeline">
                  {group.entries.map((entry) => {
                    const Icon = TYPES[entry.type]?.icon || Feather
                    return (
                      <li key={entry.id} className={cx('timeline__item', `timeline__item--${entry.type}`)}>
                        <span className="timeline__icon">
                          <Icon size={15} />
                        </span>
                        <div className="timeline__content">
                          {(() => {
                            const target = journalTarget(entry, campaign)
                            const text = (
                              <span className="grow">
                                <span className="open-target__title timeline__title">{entry.title}</span>
                                {entry.body && <span className="timeline__body">{entry.body}</span>}
                                <span className="timeline__meta">
                                  <CalendarDays size={12} /> {formatGameDate(entry.gameTime, calendar.config)}
                                  <span>·</span>
                                  {formatRealTime(entry.realTime)}
                                </span>
                              </span>
                            )
                            return target ? (
                              <OpenTarget className="open-target--wrap" onClick={() => openDetails(target)} title={`View ${target.name}`}>
                                {text}
                              </OpenTarget>
                            ) : (
                              <div className="timeline__static">{text}</div>
                            )
                          })()}
                          <div className="timeline__head">
                            <div className="timeline__actions">
                              {entry.type === 'note' && (
                                <button
                                  className="icon-toggle"
                                  onClick={() => {
                                    setEditingId(entry.id)
                                    setDraft({ title: entry.title === 'Note' ? '' : entry.title, body: entry.body || '' })
                                    window.scrollTo({ top: 0, behavior: 'smooth' })
                                  }}
                                  title="Edit"
                                >
                                  <Pencil size={13} />
                                </button>
                              )}
                              <button className="icon-toggle" onClick={() => remove(entry.id)} title="Delete">
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </div>
            ))
          )}
        </section>
      </div>

      {setDateOpen && (
        <SetDateModal
          open
          onClose={() => setSetDateOpen(false)}
          calendar={calendar}
          now={calendar.now}
          onSave={(now) => update((c) => ({ ...c, calendar: { ...c.calendar, now } }))}
        />
      )}
    </div>
  )
}
