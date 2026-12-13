/**
 * The player's character roster (player side, /play/characters): every character they've
 * made, newest change first. A character belongs to the player, not a campaign.
 */
import { useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Compass, Plus, Trash2, Download, UserRound } from 'lucide-react'
import { characterTagline, readCharacterFile } from '../lib/character'
import { mergeIntoLibrary } from '../lib/library'
import { useLibrary } from '../state/LibraryContext'
import { timeAgo } from '../lib/util'
import { useAuth } from '../state/AuthContext'
import { useCharacters } from '../state/CharacterContext'
import { usePlayerCampaigns } from '../state/usePlay'
import { useUi } from '../state/UiContext'
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../components/ui'
import '../styles/characters.css'
import '../styles/play.css'

export default function Characters() {
  const { characters, status, loadError, reload, create, remove } = useCharacters()
  const { promptText, confirm, toast } = useUi()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { update: updateLibrary } = useLibrary()
  const fileRef = useRef(null)
  const { campaigns } = usePlayerCampaigns()
  const campaignName = (id) => campaigns.find((c) => c.id === id)?.name

  // A character file exported from a sheet: becomes a new character (never replaces one), and
  // the homebrew it uses joins your library (entries you already have win).
  const onImport = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const { character, homebrew } = await readCharacterFile(file)
      if (Object.values(homebrew).some((list) => Array.isArray(list) && list.length)) updateLibrary((l) => mergeIntoLibrary(l, homebrew))
      const made = await create(character)
      if (made) {
        toast(`Imported “${character.name}”`, { tone: 'success' })
        navigate(`/play/characters/${made.id}`)
      }
    } catch (error) {
      toast(error.message, { tone: 'danger' })
    }
  }

  const add = async () => {
    const name = await promptText({
      title: 'New character',
      message: 'Give them a name to start. You’ll choose their race, class and everything else next, and you can rename them any time.',
      label: 'Character name',
      placeholder: 'e.g. Bree Underbough',
      confirmLabel: 'Create character',
    })
    if (!name?.trim()) return
    const made = await create({ name: name.trim(), details: { playerName: user?.name || '' } }) // the player is the account's owner
    if (made) navigate(`/play/characters/${made.id}`)
  }

  const del = async (c) => {
    const playing = c.campaignId && campaignName(c.campaignId)
    const ok = await confirm({ title: 'Delete this character?', message: `“${c.name}” and everything on their sheet will be deleted${playing ? `, and they’ll leave “${playing}”` : ''}. This can’t be undone.`, confirmLabel: 'Delete character', tone: 'danger' })
    if (ok && (await remove(c.id))) toast(`Deleted “${c.name}”`)
  }

  const newButton = (
    <button className="btn btn--primary" onClick={add}>
      <Plus size={16} /> New character
    </button>
  )
  const importButton = (
    <button className="btn btn--subtle" onClick={() => fileRef.current?.click()} title="Import a character file exported from a sheet">
      <Download size={16} /> Import
    </button>
  )

  return (
    <div className="characters">
      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />
      <PageHeader
        icon={UserRound}
        eyebrow="Your table"
        title="Characters"
        subtitle="Build a character, then play them from their sheet. They’re yours, not a campaign’s: make as many as you like, and bring one to any game."
        actions={
          characters.length > 0 && (
            <>
              {importButton}
              {newButton}
            </>
          )
        }
      />

      {status === 'loading' && <LoadingState label="Gathering your characters…" />}
      {status === 'error' && <ErrorState error={loadError} onRetry={reload} />}
      {status === 'ready' && characters.length === 0 && (
        <EmptyState
          icon={UserRound}
          title="No characters yet"
          action={
            <div className="row">
              {newButton}
              {importButton}
            </div>
          }
        >
          Make your first one: pick a race, class and background, set ability scores, and the sheet works out the rest.
        </EmptyState>
      )}

      {status === 'ready' && characters.length > 0 && (
        <ul className="character-list">
          {characters.map((c) => (
            <li key={c.id} className="character-card card">
              <Link className="character-card__open" to={`/play/characters/${c.id}`}>
                <span className="character-card__avatar" aria-hidden="true">
                  {c.name.trim()[0]?.toUpperCase() || '?'}
                </span>
                <span className="character-card__text">
                  <span className="character-card__name">{c.name}</span>
                  <span className="character-card__meta">{characterTagline(c) || 'Not built yet'}</span>
                  {c.campaignId && campaignName(c.campaignId) && (
                    <span className="character-card__campaign">
                      <Compass size={12} aria-hidden="true" /> {campaignName(c.campaignId)}
                    </span>
                  )}
                  <span className="character-card__time">Changed {timeAgo(c.updatedAt)}</span>
                </span>
              </Link>
              <button className="btn btn--ghost btn--icon" title={`Delete ${c.name}`} aria-label={`Delete ${c.name}`} onClick={() => del(c)}>
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
