/**
 * World settings: what every campaign set in the active campaign's world shares, which
 * for now is the calendar's layout and its seasons (lib/world.js). Each campaign keeps
 * its own date; when the months change, the server moves every campaign's date onto the
 * new calendar (worker/domain/worlds.js saveWorld). Also lists the user's other worlds.
 */
import { Link } from 'react-router-dom'
import { CalendarDays, Globe, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { DEFAULT_CALENDAR, formatGameDate } from '../lib/calendar'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import { Field, PageHeader } from '../components/ui'
import TagListEditor from '../components/TagListEditor'
import SeasonStrip from '../components/SeasonStrip'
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
      </div>
    </div>
  )
}
