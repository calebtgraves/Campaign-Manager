/**
 * Add or edit a homebrew spell: paste one from anywhere (or start from scratch), check
 * every field, and see the finished spell beside the form before saving.
 */
import { useEffect, useMemo, useState } from 'react'
import { ClipboardPaste, PenLine, Save, TriangleAlert, Wand2 } from 'lucide-react'
import { EMPTY_SPELL_FORM, formToSpell, LEVEL_NAMES, parseSpell, SCHOOLS, spellToForm } from '../lib/spellParser'
import { useUi } from '../state/UiContext'
import { useHomebrewSpells } from '../state/useSpells'
import Autocomplete from './Autocomplete'
import { SpellDetail } from './Details'
import { Field, Modal, Toggle } from './ui'

/** `initial`: fields a new spell starts with (the builder passes its class list, `{ classes: 'Wizard' }`). */
export default function HomebrewSpellEditor({ open, onClose, editing = null, onSaved, initial = null }) {
  const { toast } = useUi()
  const { save } = useHomebrewSpells()
  const [step, setStep] = useState('edit')
  const [pasted, setPasted] = useState('')
  const [form, setForm] = useState(EMPTY_SPELL_FORM)
  const [warnings, setWarnings] = useState([])

  useEffect(() => {
    if (!open) return
    setPasted('')
    setWarnings([])
    setForm(editing ? spellToForm(editing) : { ...EMPTY_SPELL_FORM, ...initial })
    setStep('edit') // new or not, start on the form; "Copy & paste" switches to the paste box
    // `initial` is only read when the editor opens (a new object each render would reset the form).
  }, [open, editing])

  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const preview = useMemo(() => formToSpell(form, editing), [form, editing])

  const readPaste = () => {
    const { form: parsed, warnings: found } = parseSpell(pasted)
    // A paste without a class list keeps the one it started with, so the spell shows in that list.
    setForm(!parsed.classes && initial?.classes ? { ...parsed, classes: initial.classes } : parsed)
    setWarnings(found)
    setStep('edit')
  }

  const submit = () => {
    if (!form.name.trim()) return
    const spell = formToSpell(form, editing)
    save(spell)
    toast(editing ? `Updated ${spell.name}` : `${spell.name} added to your spells`, { tone: 'success' })
    onSaved?.(spell)
    onClose()
  }

  const text = (key, label, props = {}) => (
    <Field label={label}>
      <input className="input" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} {...props} />
    </Field>
  )
  const hasMaterial = /\bM\b/i.test(form.components)

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.name}` : 'Add a spell'}
      aside={
        step === 'edit' ? (
          <div className="homebrew-preview">
            <h2 className="homebrew-preview__name">{preview.name}</h2>
            <SpellDetail spell={preview} />
          </div>
        ) : null
      }
      footer={
        step === 'paste' ? (
          <>
            <button className="btn btn--ghost" onClick={() => setStep('edit')}>
              <PenLine size={16} /> Back to the form
            </button>
            <div className="grow" />
            <button className="btn btn--primary" onClick={readPaste} disabled={!pasted.trim()}>
              <Wand2 size={16} /> Read spell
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
              <Save size={16} /> {editing ? 'Save changes' : 'Save spell'}
            </button>
          </>
        )
      }
    >
      {step === 'paste' ? (
        <div className="stack">
          <p className="muted">
            Copy a spell from anywhere (D&amp;D Beyond, Roll20, a wiki, a PDF or your own notes) and paste it here as is; ads, source lines, breadcrumbs and other page clutter are left out automatically. You’ll be able to check and fix every field before saving. 2014
            and 2024 wording both work.
          </p>
          <textarea
            className="textarea homebrew-paste"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={'Fireball\n3rd-level evocation\nCasting Time: 1 action\nRange: 150 feet\nComponents: V, S, M (a tiny ball of bat guano and sulfur)\nDuration: Instantaneous\nA bright streak flashes from your pointing finger…\nAt Higher Levels. When you cast this spell using…'}
            aria-label="Pasted spell"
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
          {text('name', 'Name', { placeholder: 'e.g. Ember Lash', autoFocus: true })}
          <div className="form-grid">
            <Field label="Level">
              <Autocomplete label="Level" value={form.level} onChange={(level) => set({ level })} options={LEVEL_NAMES} />
            </Field>
            <Field label="School">
              <Autocomplete allowCustom label="School" value={form.school} onChange={(school) => set({ school })} options={SCHOOLS} />
            </Field>
          </div>
          <div className="form-grid">
            {text('castingTime', 'Casting time', { placeholder: '1 action' })}
            {text('range', 'Range', { placeholder: '60 feet' })}
          </div>
          <div className="form-grid">
            {text('components', 'Components', { placeholder: 'V, S, M' })}
            {text('duration', 'Duration', { placeholder: 'Up to 1 minute' })}
          </div>
          {hasMaterial && text('material', 'Material component', { placeholder: 'a pinch of sulfur' })}
          <div className="row row--wrap">
            <Toggle checked={form.concentration} onChange={(concentration) => set({ concentration })} label="Concentration" />
            <Toggle checked={form.ritual} onChange={(ritual) => set({ ritual })} label="Ritual" />
          </div>
          {text('classes', 'Classes', { placeholder: 'Sorcerer, Wizard' })}
          <Field label="Description" hint="Blank lines start new paragraphs. Markdown works (lists, bold, tables).">
            <textarea className="textarea homebrew-section homebrew-section--tall" value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="At higher levels (optional)">
            <textarea className="textarea homebrew-section" value={form.higherLevel} onChange={(e) => set({ higherLevel: e.target.value })} />
          </Field>
        </div>
      )}
    </Modal>
  )
}
