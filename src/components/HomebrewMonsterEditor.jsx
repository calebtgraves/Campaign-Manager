/**
 * Add or edit a homebrew stat block.
 *
 * New: paste a stat block from anywhere (D&D Beyond, Roll20, a wiki, a PDF, your notes)
 * and the parser fills in the form; or start from scratch. Either way every field can
 * be fixed before saving, with a live preview of the finished stat block beside it.
 */
import { useEffect, useMemo, useState } from 'react'
import { ClipboardPaste, PenLine, Save, TriangleAlert, Wand2 } from 'lucide-react'
import { EMPTY_FORM, formToMonster, monsterToForm, parseStatBlock } from '../lib/statblockParser'
import { CR_VALUES, formatCR } from '../lib/rules'
import { useUi } from '../state/UiContext'
import { useHomebrewMonsters } from '../state/useMonsters'
import Autocomplete from './Autocomplete'
import StatBlock from './StatBlock'
import { Field, Modal } from './ui'

const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan']
const TYPES = ['aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey', 'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead']
const ABILITIES = [
  ['strength', 'STR'],
  ['dexterity', 'DEX'],
  ['constitution', 'CON'],
  ['intelligence', 'INT'],
  ['wisdom', 'WIS'],
  ['charisma', 'CHA'],
]
const SECTIONS = [
  ['traits', 'Traits'],
  ['actions', 'Actions'],
  ['bonusActions', 'Bonus actions'],
  ['reactions', 'Reactions'],
  ['legendary', 'Legendary actions'],
]

export default function HomebrewMonsterEditor({ open, onClose, editing = null, onSaved }) {
  const { toast } = useUi()
  const { save } = useHomebrewMonsters()
  const [step, setStep] = useState('edit') // "paste" | "edit"
  const [pasted, setPasted] = useState('')
  const [form, setForm] = useState(EMPTY_FORM)
  const [warnings, setWarnings] = useState([])

  useEffect(() => {
    if (!open) return
    setPasted('')
    setWarnings([])
    if (editing) {
      setForm(monsterToForm(editing))
      setStep('edit')
    } else {
      setForm(EMPTY_FORM)
      setStep('edit')
    }
  }, [open, editing])

  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const preview = useMemo(() => formToMonster(form, editing), [form, editing])

  const readPaste = () => {
    const { form: parsed, warnings: found } = parseStatBlock(pasted)
    setForm(parsed)
    setWarnings(found)
    setStep('edit')
  }

  const submit = () => {
    if (!form.name.trim()) return
    const monster = formToMonster(form, editing)
    save(monster)
    toast(editing ? `Updated ${monster.name}` : `${monster.name} added to your stat blocks`, { tone: 'success' })
    onSaved?.(monster)
    onClose()
  }

  const text = (key, label, props = {}) => (
    <Field label={label}>
      <input className="input" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} {...props} />
    </Field>
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.name}` : 'Add a stat block'}
      aside={step === 'edit' ? <StatBlock monster={preview} compact /> : null}
      footer={
        step === 'paste' ? (
          <>
            <button className="btn btn--ghost" onClick={() => setStep('edit')}>
              <PenLine size={16} /> Back to the form
            </button>
            <div className="grow" />
            <button className="btn btn--primary" onClick={readPaste} disabled={!pasted.trim()}>
              <Wand2 size={16} /> Read stat block
            </button>
          </>
        ) : (
          <>
            {!editing && (
              <button className="btn btn--ghost" onClick={() => setStep('paste')}>
                <ClipboardPaste size={16} /> Copy &amp; paste
              </button>
            )}
            <div className="grow" />
            <button className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={submit} disabled={!form.name.trim()} title={form.name.trim() ? undefined : 'Give it a name first'}>
              <Save size={16} /> {editing ? 'Save changes' : 'Save stat block'}
            </button>
          </>
        )
      }
    >
      {step === 'paste' ? (
        <div className="stack">
          <p className="muted">
            Copy a stat block from anywhere (D&amp;D Beyond, Roll20, a wiki, a PDF or your own notes) and paste it here as is; ads, source lines, breadcrumbs and other page clutter are left out automatically. You’ll be able to check and fix every field before
            saving. 2014 and 2024 layouts both work.
          </p>
          <textarea
            className="textarea homebrew-paste"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={'Owlbear\nLarge monstrosity, unaligned\nArmor Class 13 (natural armor)\nHit Points 59 (7d10 + 21)\nSpeed 40 ft.\nSTR DEX CON INT WIS CHA\n20 (+5) 12 (+1) 17 (+3) 3 (−4) 12 (+1) 7 (−2)\n…'}
            aria-label="Pasted stat block"
            autoFocus
          />
        </div>
      ) : (
        <div className="stack homebrew-form">
          {warnings.length > 0 && (
            <div className="homebrew-warnings">
              <TriangleAlert size={16} aria-hidden="true" />
              <div>
                <strong>Check these:</strong>
                <ul>
                  {warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <div className="form-grid">
            {text('name', 'Name', { placeholder: 'e.g. Ashen Wyrmling', autoFocus: true })}
            <Field label="Challenge rating">
              <Autocomplete label="Challenge rating" value={form.cr} onChange={(cr) => set({ cr })} options={CR_VALUES.map((cr) => formatCR(cr))} />
            </Field>
          </div>
          <div className="form-grid homebrew-form__row3">
            <Field label="Size">
              <Autocomplete label="Size" value={form.size} onChange={(size) => set({ size })} options={SIZES} />
            </Field>
            <Field label="Type">
              <Autocomplete allowCustom label="Type" value={form.type} onChange={(type) => set({ type })} options={TYPES} placeholder="e.g. dragon" />
            </Field>
            {text('subtype', 'Subtype (optional)', { placeholder: 'e.g. goblinoid' })}
          </div>
          <div className="form-grid">
            {text('alignment', 'Alignment', { placeholder: 'e.g. chaotic evil' })}
            {text('speed', 'Speed', { placeholder: '30 ft., fly 60 ft.' })}
          </div>
          <div className="form-grid homebrew-form__row4">
            {text('ac', 'Armor class', { type: 'number', min: 0 })}
            {text('acNote', 'AC note', { placeholder: 'natural armor' })}
            {text('hp', 'Hit points', { type: 'number', min: 1 })}
            {text('hpRoll', 'Hit dice', { placeholder: '7d10+21' })}
          </div>

          <div className="homebrew-abilities">
            {ABILITIES.map(([key, short]) => (
              <label key={key} className="homebrew-ability">
                <span>{short}</span>
                <input className="input input--number" type="number" min="1" max="30" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} aria-label={short} />
              </label>
            ))}
          </div>

          <div className="form-grid">
            {text('saves', 'Saving throws', { placeholder: 'Dex +5, Wis +3' })}
            {text('skills', 'Skills', { placeholder: 'Perception +4, Stealth +6' })}
          </div>
          <div className="form-grid homebrew-form__row3">
            {text('vulnerabilities', 'Vulnerabilities', { placeholder: 'e.g. bludgeoning' })}
            {text('resistances', 'Resistances', { placeholder: 'cold; fire' })}
            {text('immunities', 'Immunities', { placeholder: 'poison' })}
          </div>
          <div className="form-grid">
            {text('conditionImmunities', 'Condition immunities', { placeholder: 'charmed, poisoned' })}
            {text('senses', 'Senses', { placeholder: 'darkvision 60 ft., passive Perception 12' })}
          </div>
          {text('languages', 'Languages', { placeholder: 'Common, Draconic' })}

          <p className="small faint">
            For the sections below, write one entry per paragraph as <em>Name. Description</em>, e.g. “Bite. Melee Weapon Attack: +5 to hit…”. Attack bonuses and damage dice become
            clickable rolls.
          </p>
          {SECTIONS.map(([key, label]) => (
            <Field key={key} label={label}>
              <textarea className="textarea homebrew-section" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} placeholder={`${label}: Name. Description`} />
            </Field>
          ))}
          <Field label="Notes / lore (optional)">
            <textarea className="textarea homebrew-section" value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
        </div>
      )}
    </Modal>
  )
}
