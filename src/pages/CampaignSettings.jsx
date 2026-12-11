/**
 * Campaign settings: options that belong to the current campaign only —
 * its name, the world it's set in, its players (invites), table rules, backup and deletion. The calendar
 * and seasons belong to the world (pages/WorldSettings.jsx).
 */
import { Link, useNavigate } from 'react-router-dom'
import { CalendarDays, Coins, Dices, Download, Globe, ScrollText, Settings as SettingsIcon, SlidersHorizontal, Trash2, TriangleAlert, UserPlus } from 'lucide-react'
import { formatGameDate } from '../lib/calendar'
import { useCampaign } from '../state/CampaignContext'
import { useLibrary } from '../state/LibraryContext'
import { withLibrary } from '../lib/library'
import { useUi } from '../state/UiContext'
import { Field, PageHeader, Segmented, Toggle } from '../components/ui'
import CoinTypes from '../components/CoinTypes'
import CampaignPlayers from '../components/CampaignPlayers'
import Autocomplete from '../components/Autocomplete'
import '../styles/settings.css'

const NEW_WORLD = '__new-world'

export default function CampaignSettings() {
  const { campaign, campaigns, update, deleteCampaign, world, worlds, createWorld, moveToWorld } = useCampaign()
  const isOwner = campaigns.find((c) => c.id === campaign.id)?.role === 'owner'
  const { library } = useLibrary()
  const { toast, confirm, promptText } = useUi()
  const navigate = useNavigate()

  const setSetting = (patch) => update((c) => ({ ...c, settings: { ...c.settings, ...patch } }))

  /** Sets this campaign in another world (or a new one), after asking. */
  const changeWorld = async (worldId) => {
    if (!worldId || worldId === world?.id) return
    let target = worlds.find((w) => w.id === worldId)
    if (worldId === NEW_WORLD) {
      const name = await promptText({
        title: 'New world',
        message: `“${campaign.name}” will be set in it. It starts with the real-world calendar and seasons; change them in World settings.`,
        label: 'World name',
        placeholder: 'e.g. Eberron',
        confirmLabel: 'Create world and move',
      })
      if (!name) return
      target = await createWorld(name)
      if (!target) return
    } else {
      const ok = await confirm({
        title: `Move to “${target.name}”?`,
        message: `“${campaign.name}” will use that world’s calendar and seasons. Its date stays on the same day of the same month where that calendar has one.`,
        confirmLabel: 'Move campaign',
      })
      if (!ok) return
    }
    if (await moveToWorld(target.id)) toast(`“${campaign.name}” is now set in “${target.name}”`, { tone: 'success' })
  }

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
            <Globe size={18} /> World
          </h2>
          <p className="muted small">
            The world sets the calendar and seasons; this campaign keeps its own date. Today in {campaign.name} is{' '}
            <strong>{formatGameDate(campaign.calendar.now, campaign.calendar.config)}</strong>.
          </p>
          {/* key: the dropdown starts again from the campaign's world after a move. */}
          <Field label="Set in world" hint={worlds.length > 1 ? 'Moving keeps the date on the same day of the same month where the other calendar has one.' : undefined}>
            <Autocomplete
              key={world?.id}
              value={world?.id}
              onChange={changeWorld}
              label="World"
              options={[
                ...worlds.map((w) => ({ value: w.id, label: w.name, meta: `${w.campaigns.length} campaign${w.campaigns.length === 1 ? '' : 's'}` })),
                { value: NEW_WORLD, label: 'New world…', meta: 'real-world calendar' },
              ]}
            />
          </Field>
          <div className="row">
            <Link className="btn btn--subtle btn--sm" to="/world-settings">
              <CalendarDays size={14} /> Calendar and seasons
            </Link>
          </div>
        </section>

        {isOwner && (
          <section className="card card--pad settings-section">
            <h2 className="card__title">
              <UserPlus size={18} /> Players
            </h2>
            <CampaignPlayers />
          </section>
        )}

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
