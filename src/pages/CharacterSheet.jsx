/**
 * One character (player side, /play/characters/:id): the builder and the sheet, switched
 * with Build / Sheet. It opens on the sheet, which is a builder too: each part opens its
 * build step, and parts still to choose are outlined. Build is the step-by-step way.
 * The numbers come from lib/characterRules.js (derive), worked out on every change.
 */
import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Hammer, ScrollText, UserRound } from 'lucide-react'
import { characterTagline, MAX_CHARACTER_NAME } from '../lib/character'
import { derive } from '../lib/characterRules'
import { useCharacters } from '../state/CharacterContext'
import { useCharacterRules } from '../state/useCharacterRules'
import { EmptyState, ErrorState, LoadingState, Segmented } from '../components/ui'
import Builder, { STEPS } from './character/Builder'
import SheetView from './character/SheetView'
import '../styles/characters.css'

function CharacterPage({ character, rules, update }) {
  const sheet = useMemo(() => derive(character, rules), [character, rules])
  const [view, setView] = useState('sheet')
  const [step, setStep] = useState(() => STEPS.find((s) => s.id in sheet.progress && !sheet.progress[s.id])?.id || 'race')
  const tagline = characterTagline(character)

  return (
    <div className="character-sheet">
      <Link className="btn btn--ghost btn--sm character-sheet__back" to="/play/characters">
        <ArrowLeft size={15} /> Characters
      </Link>
      <header className="character-sheet__header">
        <div className="grow" hidden={view === 'sheet'}>
          <input
            className="character-sheet__name"
            aria-label="Character name"
            value={character.name}
            maxLength={MAX_CHARACTER_NAME}
            onChange={(e) => update({ name: e.target.value })}
            onBlur={(e) => !e.target.value.trim() && update({ name: 'Unnamed character' })}
          />
          <p className="muted">
            {tagline || 'Not built yet'}
            {sheet.background && ` · ${sheet.background.name || 'Custom background'}`}
            {character.details.alignment && ` · ${character.details.alignment}`}
          </p>
        </div>
        {view === 'sheet' && <div className="grow" />}
        <Segmented
          label="Build or play"
          value={view}
          onChange={setView}
          options={[
            { value: 'build', label: 'Build', icon: Hammer },
            { value: 'sheet', label: 'Sheet', icon: ScrollText },
          ]}
        />
      </header>
      {view === 'build' ? (
        <Builder character={character} sheet={sheet} rules={rules} update={update} step={step} setStep={setStep} onDone={() => setView('sheet')} />
      ) : (
        <SheetView character={character} sheet={sheet} rules={rules} update={update} />
      )}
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
