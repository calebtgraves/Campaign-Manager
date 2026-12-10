/**
 * First-run screen, shown whenever there are no campaigns: create one by name
 * or import a backup. Nothing is created until the DM asks for it. Its DM / Player
 * switch takes players to their side (their characters) instead.
 */
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Castle, Feather, Moon, ScrollText, Sun, Swords, Upload, UserRound } from 'lucide-react'
import { readBackup } from '../lib/backup'
import { useCampaign } from '../state/CampaignContext'
import { useNewCampaign } from '../state/useNewCampaign'
import { useUi } from '../state/UiContext'
import SideSwitch from '../components/SideSwitch'
import Toasts from '../components/Toasts'
import { Ornaments } from '../components/ui'
import '../styles/welcome.css'

const HIGHLIGHTS = [
  { icon: Swords, title: 'Run combat', text: 'Initiative, HP, conditions and stat blocks in one tracker.' },
  { icon: Castle, title: 'Plan encounters', text: 'Balanced against your real party with live difficulty.' },
  { icon: UserRound, title: 'Roll NPCs & loot', text: 'Table-driven generators you can edit by hand.' },
  { icon: Feather, title: 'Keep the story', text: 'A session journal with an in-world calendar.' },
]

export default function Welcome() {
  const { importCampaign } = useCampaign()
  const startCampaign = useNewCampaign()
  const { toast, theme, setThemePreference } = useUi()
  const [name, setName] = useState('')
  const fileRef = useRef(null)
  const navigate = useNavigate()

  const [busy, setBusy] = useState(false)

  const create = async (event) => {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    // A new campaign starts on its settings (name, table rules, calendar, coins).
    if (await startCampaign(name.trim())) navigate('/campaign-settings')
    else setBusy(false)
  }

  const onImport = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const data = await readBackup(file)
      if (await importCampaign(data)) navigate('/')
    } catch (error) {
      toast(`Import failed: ${error.message}`, { tone: 'danger' })
    }
  }

  return (
    <div className="welcome">
      <button
        className="btn btn--subtle btn--icon welcome__theme"
        onClick={() => setThemePreference(theme === 'dark' ? 'light' : 'dark')}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      </button>

      <main className="welcome__card card">
        <section className="welcome__cover theme-dark-island">
          <Ornaments />
          <div className="welcome__mark" aria-hidden="true">
            <ScrollText size={28} />
          </div>
          <h1 className="welcome__title">Campaign Codex</h1>
          <p className="welcome__tag">A Dungeon Master’s toolkit for D&amp;D 5e</p>
        </section>

        <section className="welcome__body">
          <SideSwitch side="dm" className="welcome__side" />
          <h2 className="section-title">Begin your first campaign</h2>
          <p className="muted">Everything you create — party, encounters, NPCs, loot and journal — lives inside a campaign. You can run as many as you like.</p>

          <form className="welcome__form" onSubmit={create}>
            <label className="field">
              <span className="field__label">Campaign name</span>
              <input className="input welcome__input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. The Sunken Crown" autoFocus />
            </label>
            <button className="btn btn--primary btn--lg" type="submit" disabled={!name.trim() || busy}>
              Create campaign
            </button>
          </form>

          <div className="welcome__divider">
            <span>or</span>
          </div>

          <button className="btn btn--subtle btn--block" onClick={() => fileRef.current?.click()}>
            <Upload size={16} /> Import a backup
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />

          <ul className="welcome__highlights">
            {HIGHLIGHTS.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <span className="welcome__highlight-icon">
                  <Icon size={16} />
                </span>
                <div>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </main>
      <Toasts />
    </div>
  )
}
