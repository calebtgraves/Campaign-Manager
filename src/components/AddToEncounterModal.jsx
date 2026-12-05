/**
 * Asks which encounter a creature should join: any existing encounter, or a
 * brand-new one (named here). The encounter open in the builder is preselected.
 */
import { useEffect, useState } from 'react'
import { Castle, Plus } from 'lucide-react'
import { cx, timeAgo } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useActions } from '../state/useActions'
import { Modal, Stepper } from './ui'

const NEW = '__new__'

export default function AddToEncounterModal({ monster, initialCount = 1, onClose }) {
  const { campaign } = useCampaign()
  const { addMonsterToEncounter } = useActions()
  const { encounters } = campaign
  const [choice, setChoice] = useState(NEW)
  const [newName, setNewName] = useState('')
  const [count, setCount] = useState(initialCount)

  // Each time the dialog opens, preselect the encounter open in the builder (if any).
  useEffect(() => {
    if (!monster) return
    const current = encounters.find((e) => e.id === campaign.activeEncounterId)
    setChoice(current ? current.id : encounters[0]?.id || NEW)
    setNewName('')
    setCount(initialCount)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monster])

  if (!monster) return null

  const submit = (event) => {
    event?.preventDefault()
    addMonsterToEncounter(monster, count, choice === NEW ? { newName } : { encounterId: choice })
    onClose()
  }

  return (
    <Modal
      open
      size="sm"
      title={`Add ${monster.name} to…`}
      onClose={onClose}
      footer={
        <>
          <Stepper value={count} onChange={setCount} min={1} max={30} label="How many" />
          <div className="grow" />
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={submit}>
            Add {count > 1 ? `${count} ` : ''}to encounter
          </button>
        </>
      }
    >
      <form className="encounter-choice" onSubmit={submit}>
        <label className={cx('encounter-choice__option', choice === NEW && 'is-selected')}>
          <input type="radio" name="encounter" checked={choice === NEW} onChange={() => setChoice(NEW)} />
          <span className="encounter-choice__icon encounter-choice__icon--new">
            <Plus size={16} />
          </span>
          <span className="grow">
            <strong>New encounter</strong>
            {choice === NEW ? (
              <input
                className="input encounter-choice__name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Name it (optional)"
                autoFocus
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="faint small">Start a fresh encounter with this creature</span>
            )}
          </span>
        </label>

        {encounters.length > 0 && <p className="encounter-choice__heading">Your encounters</p>}
        <div className="encounter-choice__list">
          {encounters.map((e) => {
            const total = e.monsters.reduce((sum, m) => sum + m.count, 0)
            const already = e.monsters.find((m) => m.index === monster.index)
            return (
              <label key={e.id} className={cx('encounter-choice__option', choice === e.id && 'is-selected')}>
                <input type="radio" name="encounter" checked={choice === e.id} onChange={() => setChoice(e.id)} />
                <span className="encounter-choice__icon">
                  <Castle size={16} />
                </span>
                <span className="grow">
                  <strong>{e.name}</strong>
                  <span className="faint small">
                    {total} creature{total === 1 ? '' : 's'}
                    {already ? ` · already has ${already.count}× ${monster.name}` : ''} · edited {timeAgo(e.updatedAt)}
                  </span>
                </span>
                {e.id === campaign.activeEncounterId && <span className="badge badge--gold">Open in builder</span>}
              </label>
            )
          })}
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
