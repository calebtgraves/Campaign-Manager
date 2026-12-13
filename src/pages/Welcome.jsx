/**
 * First-run screen, shown whenever there are no campaigns: create one by name
 * or import a backup. Nothing is created until the DM asks for it. Its DM / Player
 * switch shows a player's first steps in place instead: create a character, or join a
 * campaign with an invite code (or open the characters they already have).
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Castle, Compass, Feather, Moon, ScrollText, Sun, Swords, Download, UserRound } from 'lucide-react'
import { readBackup } from '../lib/backup'
import * as api from '../lib/campaignApi'
import { PLAYER_HOME } from '../state/useSide'
import { useAuth } from '../state/AuthContext'
import { useCampaign } from '../state/CampaignContext'
import { useNewCampaign } from '../state/useNewCampaign'
import { useUi } from '../state/UiContext'
import SideSwitch from '../components/SideSwitch'
import { MyInvitesList, useMyInvites } from '../components/MyInvites'
import Toasts from '../components/Toasts'
import { Ornaments } from '../components/ui'
import '../styles/welcome.css'

const HIGHLIGHTS = [
  {
    icon: Swords,
    title: 'Run combat',
    text: 'Initiative, HP, conditions and stat blocks in one tracker.',
  },
  {
    icon: Castle,
    title: 'Plan encounters',
    text: 'Balanced against your real party with live difficulty.',
  },
  {
    icon: UserRound,
    title: 'Roll NPCs & loot',
    text: 'Table-driven generators you can edit by hand.',
  },
  {
    icon: Feather,
    title: 'Keep the story',
    text: 'A session journal with an in-world calendar.',
  },
]

const PLAYER_HIGHLIGHTS = [
  {
    icon: UserRound,
    title: 'Build a character',
    text: 'A guided builder that works the whole sheet out for you.',
  },
  {
    icon: Compass,
    title: 'Join your DM’s game',
    text: 'Bring a character to their campaign with an invite.',
  },
  {
    icon: Swords,
    title: 'Play from the sheet',
    text: 'Roll from it, track HP and see the initiative order.',
  },
]

function Highlights({ items }) {
  return (
    <ul className="welcome__highlights">
      {items.map(({ icon: Icon, title, text }) => (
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
  )
}

/** A player's first steps: make a character, or join a campaign with an invite code. */
function PlayerStart() {
  const { user } = useAuth()
  const { toast } = useUi()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(0) // characters already made (then they can just open them)

  useEffect(() => {
    api.listCharacters().then(
      (list) => setCount(list.length),
      () => {},
    )
  }, [])

  const create = async (event) => {
    event.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    try {
      const made = await api.createCharacter({
        name: name.trim(),
        details: { playerName: user?.name || '' },
      })
      navigate(`/play/characters/${made.id}`) // built on their sheet
    } catch (error) {
      toast(`Couldn’t create the character: ${error.message}`, {
        tone: 'danger',
      })
      setBusy(false)
    }
  }

  const join = (event) => {
    event.preventDefault()
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (clean) navigate(`/play/join/${clean}`)
  }

  return (
    <>
      <h2 className="section-title">Start playing</h2>
      <p className="muted">
        Make a character and build them on their sheet, or join your DM’s campaign with the invite code they gave you. Opened their invite link? It brings you straight to the
        campaign.
      </p>

      <form className="welcome__form" onSubmit={create}>
        <label className="field">
          <span className="field__label">Character name</span>
          <input className="input welcome__input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bree Underbough" autoFocus />
        </label>
        <button className="btn btn--primary btn--lg" type="submit" disabled={!name.trim() || busy}>
          Create character
        </button>
      </form>

      <div className="welcome__divider">
        <span>or</span>
      </div>

      <form className="welcome__form" onSubmit={join}>
        <label className="field">
          <span className="field__label">Invite code</span>
          <input className="input welcome__input welcome__code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. ABCD-EFGH" />
        </label>
        <button className="btn btn--subtle btn--block" type="submit" disabled={!code.trim()}>
          <Compass size={16} /> Join a campaign
        </button>
      </form>

      {count > 0 && (
        <button className="btn btn--ghost btn--block" onClick={() => navigate(PLAYER_HOME)}>
          <UserRound size={16} /> Open your {count === 1 ? 'character' : `${count} characters`}
        </button>
      )}

      <Highlights items={PLAYER_HIGHLIGHTS} />
    </>
  )
}

export default function Welcome() {
  const { importCampaign } = useCampaign()
  const startCampaign = useNewCampaign()
  const { toast, theme, setThemePreference } = useUi()
  const [name, setName] = useState('')
  const fileRef = useRef(null)
  const navigate = useNavigate()

  const [busy, setBusy] = useState(false)
  const [side, setSide] = useState('dm')
  const myInvites = useMyInvites() // invites sent to this address, listed at the top of the card

  // Someone with characters but no campaigns of their own is a player: open their characters,
  // unless they chose the DM side themselves (SideSwitch passes { chosen: true }). Switching
  // to Player here then opens them too; with none, the player's first steps show in place.
  const { state } = useLocation()
  const [checking, setChecking] = useState(!state?.chosen)
  const [hasCharacters, setHasCharacters] = useState(false)
  useEffect(() => {
    let live = true
    api
      .listCharacters()
      .then((list) => {
        if (!live) return
        if (list?.length && !state?.chosen) return navigate(PLAYER_HOME, { replace: true })
        setHasCharacters(!!list?.length)
        setChecking(false)
      })
      .catch(() => live && setChecking(false))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const chooseSide = (next) => (next === 'player' && hasCharacters ? navigate(PLAYER_HOME) : setSide(next))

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

  if (checking) return null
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
          <p className="welcome__tag">{side === 'player' ? 'A player’s companion for D&D 5e' : 'A Dungeon Master’s toolkit for D&D 5e'}</p>
        </section>

        <section className="welcome__body">
          {myInvites.invites.length > 0 && (
            <div className="welcome__invites">
              <h2 className="section-title">{myInvites.invites.length === 1 ? 'You’re invited' : 'Your invites'}</h2>
              <MyInvitesList {...myInvites} />
            </div>
          )}
          <SideSwitch side={side} onChange={chooseSide} className="welcome__side" />
          {side === 'player' ? (
            <PlayerStart />
          ) : (
            <>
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
                <Download size={16} /> Import a backup
              </button>
              <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />

              <Highlights items={HIGHLIGHTS} />
            </>
          )}
        </section>
      </main>
      <Toasts />
    </div>
  )
}
