/**
 * The player's character roster (player side, /play/characters): every character they've
 * made, newest change first. A character belongs to the player, not a campaign.
 */
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Trash2, UserRound } from 'lucide-react'
import { characterTagline } from '../lib/character'
import { timeAgo } from '../lib/util'
import { useAuth } from '../state/AuthContext'
import { useCharacters } from '../state/CharacterContext'
import { useUi } from '../state/UiContext'
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../components/ui'
import '../styles/characters.css'

export default function Characters() {
  const { characters, status, loadError, reload, create, remove } = useCharacters()
  const { promptText, confirm, toast } = useUi()
  const navigate = useNavigate()
  const { user } = useAuth()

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
    const ok = await confirm({ title: 'Delete this character?', message: `“${c.name}” and everything on their sheet will be deleted. This can’t be undone.`, confirmLabel: 'Delete character', tone: 'danger' })
    if (ok && (await remove(c.id))) toast(`Deleted “${c.name}”`)
  }

  const newButton = (
    <button className="btn btn--primary" onClick={add}>
      <Plus size={16} /> New character
    </button>
  )

  return (
    <div className="characters">
      <PageHeader
        icon={UserRound}
        eyebrow="Your table"
        title="Characters"
        subtitle="Build a character, then play them from their sheet. They’re yours, not a campaign’s: make as many as you like, and bring one to any game."
        actions={characters.length > 0 && newButton}
      />

      {status === 'loading' && <LoadingState label="Gathering your characters…" />}
      {status === 'error' && <ErrorState error={loadError} onRetry={reload} />}
      {status === 'ready' && characters.length === 0 && (
        <EmptyState icon={UserRound} title="No characters yet" action={newButton}>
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
