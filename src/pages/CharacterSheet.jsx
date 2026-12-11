/**
 * One character (player side, /play/characters/:id): the sheet, which is also the builder.
 * Each part opens its build step in a dialog, and parts still to choose are outlined.
 * The numbers come from lib/characterRules.js (derive), worked out on every change.
 */
import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, UserRound } from 'lucide-react'
import { derive } from '../lib/characterRules'
import { useCharacters } from '../state/CharacterContext'
import { useCharacterRules } from '../state/useCharacterRules'
import { EmptyState, ErrorState, LoadingState } from '../components/ui'
import SheetView from './character/SheetView'
import '../styles/characters.css'

function CharacterPage({ character, rules, update }) {
  const sheet = useMemo(() => derive(character, rules), [character, rules])

  return (
    <div className="character-sheet">
      <Link className="btn btn--ghost btn--sm character-sheet__back" to="/play/characters">
        <ArrowLeft size={15} /> Characters
      </Link>
      <SheetView character={character} sheet={sheet} rules={rules} update={update} />
    </div>
  )
}

export default function CharacterSheet() {
  const { id } = useParams()
  const { characters, status, loadError, reload, update } = useCharacters()
  const rules = useCharacterRules()
  const character = characters.find((c) => c.id === id)
  const updateThis = useMemo(() => (patch) => update(id, patch), [update, id])

  if (status === 'loading' || rules.loading) return <LoadingState label="Opening the sheet…" />
  if (status === 'error') return <ErrorState error={loadError} onRetry={reload} />
  if (rules.error) return <ErrorState error={rules.error} onRetry={rules.reload} />
  if (!character) {
    return (
      <EmptyState
        icon={UserRound}
        title="Character not found"
        action={
          <Link className="btn btn--primary" to="/play/characters">
            Back to your characters
          </Link>
        }
      >
        They may have been deleted.
      </EmptyState>
    )
  }
  return <CharacterPage key={character.id} character={character} rules={rules.rules} update={updateThis} />
}
