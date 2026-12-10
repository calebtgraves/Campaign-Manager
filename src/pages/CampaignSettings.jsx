/**
 * Campaign settings: options that belong to the current campaign only —
 * its name, table rules, world calendar, backup and deletion.
 */
import { Link, useNavigate } from 'react-router-dom'
import { CalendarDays, Coins, Dices, Download, Plus, ScrollText, Settings as SettingsIcon, SlidersHorizontal, Trash2, TriangleAlert } from 'lucide-react'
import { convertCalendarTime, DEFAULT_CALENDAR, formatGameDate } from '../lib/calendar'
import { useCampaign } from '../state/CampaignContext'
import { useLibrary } from '../state/LibraryContext'
import { withLibrary } from '../lib/library'
import { useUi } from '../state/UiContext'
import { Field, PageHeader, Segmented, Toggle } from '../components/ui'
import CoinTypes from '../components/CoinTypes'
import TagListEditor from '../components/TagListEditor'
import SeasonStrip from '../components/SeasonStrip'
import '../styles/settings.css'

export default function CampaignSettings() {
  const { campaign, update, deleteCampaign } = useCampaign()
  const { library } = useLibrary()
  const { toast, confirm } = useUi()
  const navigate = useNavigate()
  const { config } = campaign.calendar

  const setSetting = (patch) => update((c) => ({ ...c, settings: { ...c.settings, ...patch } }))

  /** Changes the calendar while keeping today's in-game date where it is. */
  const setCalendar = (patch) =>
    update((c) => {
      const nextConfig = { ...c.calendar.config, ...patch }
      return { ...c, calendar: { config: nextConfig, now: convertCalendarTime(c.calendar.now, c.calendar.config, nextConfig) } }
    })

  const setMonth = (index, patch) => setCalendar({ months: config.months.map((m, i) => (i === index ? { ...m, ...patch } : m)) })

  const exportCampaign = () => {
    // Backups include the homebrew library, so importing one anywhere brings its stat blocks, spells and items along.
    const blob = new Blob([JSON.stringify(withLibrary(campaign, library), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${campaign.name.replace(/[^\w-]+/g, '-').toLowerCase()}-codex-backup.json`
    link.click()
    URL.revokeObjectURL(url)
    toast('Backup downloaded', { tone: 'success' })
  }

  const removeCampaign = async () => {
    const ok = await confirm({
      title: 'Delete this campaign?',
      message: `“${campaign.name}” and everything in it — party, encounters, NPCs, loot and journal — will be deleted. Export a backup first if you might want it back.`,
      confirmLabel: 'Delete campaign',
      tone: 'danger',
    })
    if (!ok) return
    if (await deleteCampaign(campaign.id)) navigate('/')
  }

  return (
    <div className="settings">
      <PageHeader
        icon={SlidersHorizontal}
        eyebrow={campaign.name}
        title="Campaign settings"
        subtitle="These options apply to this campaign only."
        actions={
          <Link className="btn btn--subtle" to="/settings">
            <SettingsIcon size={16} /> App settings
          </Link>
        }
      />

      <div className="settings__grid">
        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <ScrollText size={18} /> Campaign
          </h2>
          <Field label="Campaign name">
            <input className="input" value={campaign.name} onChange={(e) => update((c) => ({ ...c, name: e.target.value }))} placeholder="Name your campaign" />
          </Field>
        </section>

        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <CalendarDays size={18} /> World calendar
          </h2>
          <p className="muted small">
            Starts as the real-world calendar. Rename months, change their lengths or add your own to match your world. Today in your world is{' '}
            <strong>{formatGameDate(campaign.calendar.now, config)}</strong>, and it stays put while you edit.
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
                  onClick={() => setCalendar({ months: config.months.filter((_, j) => j !== i) })}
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
                  message: 'Months and weekdays go back to the real-world calendar (January–December). Today’s date is kept.',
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

        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <Dices size={18} /> At the table
          </h2>
          <Toggle
            checked={campaign.settings.autoRollInitiative}
            onChange={(autoRollInitiative) => setSetting({ autoRollInitiative })}
            label="Auto-roll creature initiative"
            description="Turn off if you roll initiative for creatures and NPCs with real dice — the boxes stay blank for you to fill in."
          />
          <Field label="Creature hit points">
            <Segmented
              value={campaign.settings.monsterHp}
              onChange={(monsterHp) => setSetting({ monsterHp })}
              label="Creature HP"
              options={[
                { value: 'average', label: 'Use average' },
                { value: 'roll', label: 'Roll hit dice' },
              ]}
            />
          </Field>
          <Toggle
            checked={campaign.settings.advanceClockAfterCombat}
            onChange={(advanceClockAfterCombat) => setSetting({ advanceClockAfterCombat })}
            label="Advance the clock after combat"
            description="Each round is 6 seconds of game time."
          />
          <Toggle
            checked={campaign.settings.useXp !== false}
            onChange={(useXp) => setSetting({ useXp })}
            label="Use XP"
            description="Turn off for milestone levelling. Hides XP totals and awards in combat and the encounter builder; encounter difficulty still works."
          />
          <Field label="Weather temperatures">
            <Segmented
              value={campaign.settings.temperatureUnit || 'F'}
              onChange={(temperatureUnit) => setSetting({ temperatureUnit })}
              label="Temperature unit"
              options={[
                { value: 'F', label: '°F' },
                { value: 'C', label: '°C' },
              ]}
            />
          </Field>
        </section>

        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <Coins size={18} /> Currency
          </h2>
          <p className="muted small">Choose the coins your world uses. Loot only rolls these; anything else is converted into them, so treasure keeps its value.</p>
          <CoinTypes />
        </section>

        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <Download size={18} /> Backup
          </h2>
          <p className="muted small">Download this campaign as a file. Import it later from App settings, in this or any browser.</p>
          <div className="row">
            <button className="btn btn--gold" onClick={exportCampaign}>
              <Download size={16} /> Export campaign
            </button>
          </div>
          <div className="settings-divider" />
          <h3 className="settings-danger">
            <TriangleAlert size={16} /> Danger zone
          </h3>
          <div className="row">
            <button className="btn btn--danger" onClick={removeCampaign}>
              <Trash2 size={16} /> Delete this campaign
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
