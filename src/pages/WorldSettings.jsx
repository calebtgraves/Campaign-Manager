/**
 * World settings: what every campaign set in the active campaign's world shares: the
 * calendar's layout, its seasons, and its moons (lib/world.js, lib/moon.js). Each campaign keeps
 * its own date; when the months change, the server moves every campaign's date onto the
 * new calendar (worker/domain/worlds.js saveWorld). Also lists the user's other worlds.
 */
import { Link } from 'react-router-dom'
import { CalendarDays, Globe, Moon, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { DEFAULT_CALENDAR, formatGameDate } from '../lib/calendar'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import { Field, PageHeader } from '../components/ui'
import TagListEditor from '../components/TagListEditor'
import SeasonStrip from '../components/SeasonStrip'
import MoonGlyph from '../components/MoonGlyph'
import Autocomplete from '../components/Autocomplete'
import { middleOfPhase, moonOn, newMoon, offsetFor } from '../lib/moon'
import '../styles/settings.css'

export default function WorldSettings() {
  const { campaign, world, worlds, updateWorld, createWorld, deleteWorld } = useCampaign()
  const { toast, confirm, promptText } = useUi()

  if (!world) return null
  const config = world.calendar
  const setCalendar = (patch) =>
    updateWorld((w) => {
      const next = { ...w.calendar, ...patch }
      // A shortened month pulls the coldest day back inside it.
      const month = next.coldest && next.months[next.coldest.month]
      if (next.coldest) next.coldest = month ? { ...next.coldest, day: Math.min(next.coldest.day, Number(month.days)) } : null
      return { calendar: next }
    })
  const setMonth = (index, patch) => setCalendar({ months: config.months.map((m, i) => (i === index ? { ...m, ...patch } : m)) })
  const here = worlds.find((w) => w.id === world.id)?.campaigns || [{ id: campaign.id, name: campaign.name }]
  const others = worlds.filter((w) => w.id !== world.id)

  const addWorld = async () => {
    const name = await promptText({
      title: 'New world',
      message: 'It starts with the real-world calendar and seasons. Set a campaign in it from that campaign’s settings, or when you start a new campaign.',
      label: 'World name',
      placeholder: 'e.g. Eberron',
      confirmLabel: 'Create world',
    })
    if (name && (await createWorld(name))) toast(`Created “${name}”`, { tone: 'success' })
  }

  const removeWorld = async (w) => {
    const ok = await confirm({ title: 'Delete this world?', message: `“${w.name}” has no campaigns set in it. Its calendar and seasons will be deleted.`, confirmLabel: 'Delete world', tone: 'danger' })
    if (ok && (await deleteWorld(w.id))) toast(`Deleted “${w.name}”`)
  }

  return (
    <div className="settings">
      <PageHeader
        icon={Globe}
        eyebrow={world.name}
        title="World settings"
        subtitle={here.length > 1 ? `Shared by the ${here.length} campaigns set in this world.` : 'Shared by every campaign set in this world.'}
        actions={
          <Link className="btn btn--subtle" to="/campaign-settings">
            <SlidersHorizontal size={16} /> Campaign settings
          </Link>
        }
      />

      <div className="settings__grid">
        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <Globe size={18} /> World
          </h2>
          <Field label="World name">
            <input className="input" value={world.name} onChange={(e) => updateWorld({ name: e.target.value })} placeholder="Name your world" />
          </Field>
          <div className="field">
            <span className="field__label">Campaigns set here</span>
            <ul className="world-campaigns">
              {here.map((c) => (
                <li key={c.id}>
                  {c.id === campaign.id ? (
                    <>
                      <strong>{c.name}</strong> <span className="faint small">(open now)</span>
                    </>
                  ) : (
                    c.name
                  )}
                </li>
              ))}
            </ul>
            <span className="field__hint">Move a campaign to another world from its Campaign settings.</span>
          </div>
          <div className="settings-divider" />
          <div className="field">
            <span className="field__label">Your other worlds</span>
            {others.length ? (
              <ul className="world-list">
                {others.map((w) => (
                  <li key={w.id}>
                    <span>{w.name}</span>
                    <span className="faint small">{w.campaigns.length ? w.campaigns.map((c) => c.name).join(', ') : 'No campaigns'}</span>
                    {!w.campaigns.length && (
                      <button className="btn btn--ghost btn--icon btn--sm" onClick={() => removeWorld(w)} title="Delete world" aria-label={`Delete ${w.name}`}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="muted small">None yet.</span>
            )}
          </div>
          <div className="row">
            <button className="btn btn--subtle btn--sm" onClick={addWorld}>
              <Plus size={14} /> New world
            </button>
          </div>
        </section>

        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <CalendarDays size={18} /> Calendar
          </h2>
          <p className="muted small">
            Starts as the real-world calendar. Rename months, change their lengths or add your own to match your world. Each campaign keeps its own date, which stays put
            while you edit: today in {campaign.name} is <strong>{formatGameDate(campaign.calendar.now, config)}</strong>.
          </p>
          <div className="form-grid">
            <Field label="Year label" hint="Optional, e.g. “DR” or “Age of Ash”">
              <input className="input" value={config.yearSuffix} onChange={(e) => setCalendar({ yearSuffix: e.target.value })} placeholder="None" />
            </Field>
          </div>
          {/* A div, not <Field>'s <label>: a label would turn clicks on the chips into clicks on its first button. */}
          <div className="field">
            <span className="field__label">Weekdays ({config.weekdays.length})</span>
            <TagListEditor label="weekday" values={config.weekdays} onChange={(weekdays) => setCalendar({ weekdays })} />
            <span className="field__hint">Click a day to rename it, drag to reorder, × to remove. Enter or a comma adds a new one.</span>
          </div>
          <div className="month-editor">
            {config.months.map((m, i) => (
              <div key={i} className="month-editor__row">
                <span className="faint mono small">{i + 1}</span>
                <input className="input" value={m.name} onChange={(e) => setMonth(i, { name: e.target.value })} aria-label={`Month ${i + 1} name`} />
                <input
                  className="input input--narrow input--number"
                  type="number"
                  min="1"
                  value={m.days}
                  onChange={(e) => setMonth(i, { days: Math.max(1, Number(e.target.value) || 1) })}
                  aria-label={`Days in ${m.name}`}
                  title="Days in this month"
                />
                <button
                  className="btn btn--ghost btn--icon btn--sm"
                  disabled={config.months.length <= 1}
                  onClick={() => {
                    const months = config.months.filter((_, j) => j !== i)
                    // The coldest day can't stay in a month that's gone.
                    const coldest = config.coldest && months[config.coldest.month] && config.coldest.month !== i ? config.coldest : null
                    setCalendar({ months, coldest: coldest && { ...coldest, month: coldest.month > i ? coldest.month - 1 : coldest.month } })
                  }}
                  title="Remove month"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <div className="row">
            <button className="btn btn--subtle btn--sm" onClick={() => setCalendar({ months: [...config.months, { name: `Month ${config.months.length + 1}`, days: 30 }] })}>
              <Plus size={14} /> Add month
            </button>
            <button
              className="btn btn--ghost btn--sm"
              onClick={async () => {
                const ok = await confirm({
                  title: 'Reset calendar?',
                  message: 'Months, weekdays and seasons go back to the real-world calendar (January–December) for every campaign in this world. Their dates are kept.',
                  confirmLabel: 'Reset',
                })
                if (ok) setCalendar(DEFAULT_CALENDAR)
              }}
            >
              Reset to January–December
            </button>
          </div>
          <div className="settings-divider" />
          {/* A div, not <Field>'s <label>: the strip is dragged, and a label would forward clicks. */}
          <div className="field">
            <span className="field__label">Seasons</span>
            <SeasonStrip config={config} onChange={(coldest) => setCalendar({ coldest })} />
            <span className="field__hint">Drag the strip to move the seasons. These are the northern hemisphere's seasons; regions in the southern hemisphere automatically get them flipped.</span>
          </div>
        </section>

        <MoonsCard world={world} campaign={campaign} updateWorld={updateWorld} confirm={confirm} />
      </div>
    </div>
  )
}

/** The world's moons: name, cycle length, phase names, and where each is in its cycle today. */
function MoonsCard({ world, campaign, updateWorld, confirm }) {
  const today = Math.floor(campaign.calendar.now / 1440)
  const moons = world.moons
  const setMoon = (id, patch) => updateWorld((w) => ({ moons: w.moons.map((m) => (m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m)) }))
  const remove = async (moon) => {
    const ok = await confirm({ title: `Remove ${moon.name || 'this moon'}?`, message: 'It disappears from every campaign set in this world.', confirmLabel: 'Remove moon', tone: 'danger' })
    if (ok) updateWorld((w) => ({ moons: w.moons.filter((m) => m.id !== moon.id) }))
  }

  return (
    <section className="card card--pad settings-section">
      <h2 className="card__title">
        <Moon size={18} /> Moons
      </h2>
      <p className="muted small">
        Starts with the real Moon. Give your world as many moons as it has, each with its own cycle and phases. The Journal shows their phases for any day you pick.
      </p>
      {moons.length === 0 && <p className="faint small">This world has no moons.</p>}
      <div className="moon-editor">
        {moons.map((moon) => {
          const now = moonOn(moon, today)
          // Changing the cycle keeps the moon on the same day of its cycle today.
          const setCycle = (value) => {
            const cycle = Math.max(1, Math.min(10000, Number(value) || 1))
            setMoon(moon.id, (m) => ({ cycle, offset: offsetFor({ ...m, cycle }, today, Math.min(now.dayOfCycle, Math.ceil(cycle))) }))
          }
          return (
            <div key={moon.id} className="moon-editor__moon">
              <div className="moon-editor__head">
                <MoonGlyph fraction={now.fraction} size={30} title={`${moon.name}: ${now.phase}`} />
                <Field label="Name" className="grow">
                  <input className="input" value={moon.name} onChange={(e) => setMoon(moon.id, { name: e.target.value })} placeholder="e.g. Selûne" />
                </Field>
                <Field label="Cycle (days)">
                  <input className="input input--narrow input--number" type="number" min="1" step="0.01" defaultValue={moon.cycle} key={moon.cycle} onBlur={(e) => setCycle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} title="Days from one new moon to the next" />
                </Field>
                <button className="btn btn--ghost btn--icon btn--sm moon-editor__remove" onClick={() => remove(moon)} title="Remove moon" aria-label={`Remove ${moon.name}`}>
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="field">
                <span className="field__label">Phases ({moon.phases.length})</span>
                <TagListEditor
                  label="phase"
                  values={moon.phases}
                  onChange={(phases) => setMoon(moon.id, { phases })}
                />
                <span className="field__hint">In order, starting with the new moon; they split the cycle evenly. Click one to rename it, drag to reorder.</span>
              </div>
              <div className="moon-editor__today">
                <span className="muted small">Today in {campaign.name}:</span>
                <span className="moon-editor__phase">
                  <Autocomplete
                    key={`${moon.id}-${now.phaseIndex}-${moon.phases.join('|')}`}
                    label={`${moon.name} today`}
                    value={now.phaseIndex}
                    onChange={(i) => setMoon(moon.id, (m) => ({ offset: offsetFor(m, today, middleOfPhase(m, i)) }))}
                    options={moon.phases.map((p, i) => ({ value: i, label: p || `Phase ${i + 1}` }))}
                  />
                </span>
                <span className="muted small">day</span>
                <input
                  className="input input--narrow input--number"
                  type="number"
                  min="1"
                  max={Math.ceil(moon.cycle)}
                  key={`${moon.id}-${now.dayOfCycle}`}
                  defaultValue={now.dayOfCycle}
                  onBlur={(e) => {
                    const day = Math.max(1, Math.min(Math.ceil(moon.cycle), Math.round(Number(e.target.value) || 1)))
                    if (day !== now.dayOfCycle) setMoon(moon.id, (m) => ({ offset: offsetFor(m, today, day) }))
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  aria-label={`Day of ${moon.name}’s cycle today`}
                />
                <span className="muted small">of {moon.cycle}</span>
              </div>
            </div>
          )
        })}
      </div>
      <div className="row">
        <button className="btn btn--subtle btn--sm" onClick={() => updateWorld((w) => ({ moons: [...w.moons, newMoon(w.moons.length + 1)] }))}>
          <Plus size={14} /> Add moon
        </button>
      </div>
    </section>
  )
}
