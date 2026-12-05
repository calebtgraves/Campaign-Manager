/**
 * App settings: things that apply to the whole app —
 * appearance, the list of campaigns, importing backups, and the SRD cache.
 * Per-campaign options live in Campaign settings.
 */
import { useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, Database, HardDriveUpload, Monitor, Moon, Palette, Plus, RefreshCw, ScrollText, Settings as SettingsIcon, SlidersHorizontal, Sun, Trash2, Upload } from 'lucide-react'
import { clearApiCache } from '../lib/api'
import { readBackup } from '../lib/backup'
import { timeAgo } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import { Field, PageHeader, Segmented } from '../components/ui'
import '../styles/settings.css'

export default function SettingsPage() {
  const { campaign, campaigns, createCampaign, switchCampaign, deleteCampaign, importCampaign, legacyCount, importLegacy } = useCampaign()
  const { toast, confirm, promptText, themePreference, setThemePreference } = useUi()
  const fileRef = useRef(null)
  const navigate = useNavigate()

  const newCampaign = async () => {
    const name = await promptText({
      title: 'New campaign',
      message: 'Each campaign keeps its own party, encounters, NPCs, loot, journal and calendar.',
      label: 'Campaign name',
      placeholder: 'e.g. The Sunken Crown',
      confirmLabel: 'Create campaign',
    })
    if (!name || !(await createCampaign(name))) return
    toast(`Started “${name}”`, { tone: 'success' })
    navigate('/campaign-settings') // a new campaign starts on its settings
  }

  const removeCampaign = async (c) => {
    const ok = await confirm({
      title: 'Delete campaign?',
      message: `“${c.name}” and everything in it — party, encounters, NPCs, loot and journal — will be deleted. Export a backup from its Campaign settings first if you might want it back.`,
      confirmLabel: 'Delete campaign',
      tone: 'danger',
    })
    if (ok) await deleteCampaign(c.id)
  }

  const onImport = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const data = await readBackup(file)
      const exists = campaigns.some((c) => c.id === data.id)
      if (
        exists &&
        !(await confirm({
          title: 'Replace existing campaign?',
          message: `“${data.name}” is already in your account. Importing the backup will overwrite it.`,
          confirmLabel: 'Replace',
          tone: 'danger',
        }))
      )
        return
      if (await importCampaign(data, { replace: exists })) toast(`Imported “${data.name}”`, { tone: 'success' })
    } catch (error) {
      toast(`Import failed: ${error.message}`, { tone: 'danger' })
    }
  }

  return (
    <div className="settings">
      <PageHeader
        icon={SettingsIcon}
        title="App settings"
        subtitle="Settings for the whole app. Options for a single campaign — its name, table rules and calendar — are in Campaign settings."
        actions={
          <Link className="btn btn--subtle" to="/campaign-settings">
            <SlidersHorizontal size={16} /> Campaign settings
          </Link>
        }
      />

      <div className="settings__grid">
        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <ScrollText size={18} /> Campaigns
          </h2>
          <ul className="campaign-list">
            {campaigns.map((c) => (
              <li key={c.id} className={c.id === campaign.id ? 'is-active' : ''}>
                <button className="grow" onClick={() => switchCampaign(c.id)} title={c.id === campaign.id ? 'Current campaign' : 'Switch to this campaign'}>
                  <strong>{c.name}</strong>
                  <span className="faint small">
                    {c.partyCount} characters · {c.journalCount} journal entries · started {timeAgo(c.createdAt)}
                  </span>
                </button>
                {c.id === campaign.id && (
                  <span className="badge badge--gold">
                    <Check size={12} /> Active
                  </span>
                )}
                <button className="btn btn--ghost btn--icon btn--sm" title="Delete campaign" onClick={() => removeCampaign(c)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="btn btn--subtle" onClick={newCampaign}>
              <Plus size={16} /> New campaign
            </button>
          </div>
        </section>

        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <Palette size={18} /> Appearance
          </h2>
          <Field label="Theme" hint="Saved for this browser. “System” follows your device’s light/dark setting.">
            <Segmented
              value={themePreference}
              onChange={setThemePreference}
              label="Theme"
              options={[
                { value: 'light', label: 'Light', icon: Sun },
                { value: 'dark', label: 'Dark', icon: Moon },
                { value: 'system', label: 'System', icon: Monitor },
              ]}
            />
          </Field>
        </section>

        <section className="card card--pad settings-section">
          <h2 className="card__title">
            <Database size={18} /> Data
          </h2>
          <p className="muted small">
            Campaigns are saved to your account as you work, so they’re there on any device you sign in from. Export a backup from Campaign settings whenever you want a copy of your own.
          </p>
          <div className="row row--wrap">
            <button className="btn btn--subtle" onClick={() => fileRef.current?.click()}>
              <Upload size={16} /> Import a campaign backup
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />
            {legacyCount > 0 && (
              <button className="btn btn--subtle" onClick={importLegacy}>
                <HardDriveUpload size={16} /> Import {legacyCount === 1 ? 'the campaign' : `${legacyCount} campaigns`} saved in this browser
              </button>
            )}
          </div>
          <div className="settings-divider" />
          <p className="muted small">SRD data from dnd5eapi.co is cached for a week to keep things fast.</p>
          <div className="row">
            <button
              className="btn btn--ghost btn--sm"
              onClick={() => {
                clearApiCache()
                toast('SRD cache cleared — fresh data will load on demand', { tone: 'success' })
              }}
            >
              <RefreshCw size={14} /> Refresh SRD data
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
