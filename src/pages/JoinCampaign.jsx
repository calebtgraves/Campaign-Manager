/**
 * Joining a campaign (player side, /play/join/:code): opened from a DM's invite link, or from
 * a code typed in on the Campaigns page. Shows which campaign it is, then the player picks the
 * character to bring (one in another campaign moves here) or makes a new one and builds it on
 * its sheet. The DM's campaign is joined on the server (worker/domain/players.js joinCampaign).
 */
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Compass, Crown, Plus, Download, UserRound } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { characterTagline, readCharacterFile } from '../lib/character'
import { mergeIntoLibrary } from '../lib/library'
import { useLibrary } from '../state/LibraryContext'
import { useAsync } from '../lib/hooks'
import { useAuth } from '../state/AuthContext'
import { useCharacters } from '../state/CharacterContext'
import { usePlayerCampaigns } from '../state/usePlay'
import { useUi } from '../state/UiContext'
import { EmptyState, LoadingState, PageHeader } from '../components/ui'
import '../styles/characters.css'
import '../styles/play.css'

export default function JoinCampaign() {
  const { code } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { toast, confirm, promptText } = useUi()
  const { characters, status, create, flush, adopt } = useCharacters()
  const { campaigns } = usePlayerCampaigns()
  const preview = useAsync(() => api.previewInvite(code), [code])
  const [busy, setBusy] = useState(false)
  const { update: updateLibrary } = useLibrary()
  const fileRef = useRef(null)

  if (preview.loading || status === 'loading') return <LoadingState label="Reading the invite…" />
  if (preview.error) {
    return (
      <EmptyState
        icon={Compass}
        title="That invite doesn’t work"
        action={
          <Link className="btn btn--primary" to="/play/campaigns">
            Your campaigns
          </Link>
        }
      >
        {preview.error.message}
      </EmptyState>
    )
  }
  const invite = preview.data
  if (invite.role && invite.role !== 'player') {
    return (
      <EmptyState
        icon={Crown}
        title={`You run “${invite.campaignName}”`}
        action={
          <Link className="btn btn--primary" to="/campaign-settings">
            Open it on the DM side
          </Link>
        }
      >
        This is your own campaign. Send the invite to your players; they join it with a character.
      </EmptyState>
    )
  }

  const campaignName = (id) => campaigns.find((c) => c.id === id)?.name || 'another campaign'
  const current = characters.find((c) => invite.characterIds.includes(c.id))

  const join = async (character) => {
    if (character.campaignId && character.campaignId !== invite.campaignId) {
      const ok = await confirm({
        title: `Move ${character.name}?`,
        message: `${character.name} is playing in “${campaignName(character.campaignId)}”. A character plays in one campaign at a time, so they’ll leave it to join “${invite.campaignName}”.`,
        confirmLabel: 'Move and join',
      })
      if (!ok) return
    }
    if (current && current.id !== character.id) {
      const ok = await confirm({
        title: `Switch to ${character.name}?`,
        message: `You’re playing ${current.name} in “${invite.campaignName}”. ${current.name} will leave the campaign, and ${character.name} joins instead.`,
        confirmLabel: 'Switch character',
      })
      if (!ok) return
    }
    setBusy(true)
    try {
      await flush() // the server changes the character: send pending edits first
      const { character: joined } = await api.joinCampaign(code, character.id)
      adopt(joined)
      toast(`${character.name} joined “${invite.campaignName}”`, { tone: 'success' })
      navigate(`/play/characters/${character.id}`)
    } catch (error) {
      toast(`Couldn’t join: ${error.message}`, { tone: 'danger' })
      setBusy(false)
    }
  }

  const buildNew = async () => {
    const name = await promptText({
      title: 'New character',
      message: `They’ll join “${invite.campaignName}” straight away. Build them on their sheet next.`,
      label: 'Character name',
      placeholder: 'e.g. Bree Underbough',
      confirmLabel: 'Create and join',
    })
    if (!name?.trim()) return
    setBusy(true)
    const made = await create({ name: name.trim(), details: { playerName: user?.name || '' } })
    if (!made) return setBusy(false)
    await join(made)
  }

  // Bring a character from a file (Export on a sheet): it's made as a new character, its
  // homebrew joins the library (as with Import on Characters), and it joins at once.
  const importAndJoin = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const { character, homebrew } = await readCharacterFile(file)
      setBusy(true)
      if (Object.values(homebrew).some((list) => Array.isArray(list) && list.length)) updateLibrary((l) => mergeIntoLibrary(l, homebrew))
      const made = await create(character)
      if (!made) return setBusy(false)
      await join(made)
    } catch (error) {
      toast(error.message, { tone: 'danger' })
      setBusy(false)
    }
  }

  return (
    <div className="join">
      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={importAndJoin} />
      <PageHeader
        icon={Compass}
        eyebrow="Join a campaign"
        title={invite.campaignName}
        subtitle={invite.dmName ? `Run by ${invite.dmName}. Choose the character you’re bringing.` : 'Choose the character you’re bringing.'}
      />

      {current && (
        <div className="card card--pad">
          You’re playing <strong>{current.name}</strong> in this campaign.{' '}
          <Link to={`/play/characters/${current.id}`}>Open their sheet</Link>, or choose another character below to switch.
        </div>
      )}

      <ul className="join__pick">
        {characters.map((c) => {
          const here = c.campaignId === invite.campaignId
          return (
            <li key={c.id}>
              <button type="button" className="join__option" disabled={busy || here} onClick={() => join(c)}>
                <span className="character-card__avatar" aria-hidden="true">
                  {c.name.trim()[0]?.toUpperCase() || '?'}
                </span>
                <span className="join__option-text">
                  <span className="join__option-name">{c.name}</span>
                  <span className="muted small">{characterTagline(c) || 'Not built yet'}</span>
                  {c.campaignId && !here && <span className="faint small">Playing in “{campaignName(c.campaignId)}”: joining moves them here</span>}
                  {here && <span className="faint small">Already playing here</span>}
                </span>
              </button>
            </li>
          )
        })}
        <li>
          <button type="button" className="join__option" disabled={busy} onClick={buildNew}>
            <span className="character-card__avatar" aria-hidden="true">
              <Plus size={18} />
            </span>
            <span className="join__option-text">
              <span className="join__option-name">Build a new character</span>
              <span className="muted small">Make one now and build them on their sheet</span>
            </span>
          </button>
        </li>
        <li>
          <button type="button" className="join__option" disabled={busy} onClick={() => fileRef.current?.click()}>
            <span className="character-card__avatar" aria-hidden="true">
              <Download size={18} />
            </span>
            <span className="join__option-text">
              <span className="join__option-name">Import a character</span>
              <span className="muted small">From a character file (Export on a sheet). It’s added to your characters and joins</span>
            </span>
          </button>
        </li>
      </ul>
      {characters.length === 0 && (
        <p className="faint small">
          <UserRound size={13} /> You have no characters yet, so build or import one.
        </p>
      )}
    </div>
  )
}

