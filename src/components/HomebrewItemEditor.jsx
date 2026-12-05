/**
 * Add or edit a homebrew item (the campaign's homebrew item pool, which the loot
 * generator can roll and the Items page lists): paste one from anywhere or start
 * from scratch, check every field, and see the finished item before saving.
 */
import { useEffect, useMemo, useState } from 'react'
import { ClipboardPaste, PenLine, Save, TriangleAlert, Wand2 } from 'lucide-react'
import { EMPTY_ITEM_FORM, formToItem, ITEM_CATEGORIES, ITEM_RARITIES, itemToForm, parseItem } from '../lib/itemParser'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import Autocomplete from './Autocomplete'
import { ItemDetail } from './Details'
import { Field, Modal, RarityBadge, Segmented, Toggle } from './ui'

export default function HomebrewItemEditor({ open, onClose, editing = null, onSaved }) {
  const { update } = useCampaign()
  const { toast } = useUi()
  const [step, setStep] = useState('edit')
  const [pasted, setPasted] = useState('')
  const [form, setForm] = useState(EMPTY_ITEM_FORM)
  const [warnings, setWarnings] = useState([])

  useEffect(() => {
    if (!open) return
    setPasted('')
    setWarnings([])
    setForm(editing ? itemToForm(editing) : EMPTY_ITEM_FORM)
    setStep('edit') // new or not, start on the form; "Copy & paste" switches to the paste box
  }, [open, editing])

  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const preview = useMemo(() => formToItem(form, editing), [form, editing])
  const magic = form.kind === 'magic'

  const readPaste = () => {
    const { form: parsed, warnings: found } = parseItem(pasted)
    setForm(parsed)
    setWarnings(found)
    setStep('edit')
  }

  const submit = () => {
    if (!form.name.trim()) return
    const item = formToItem(form, editing)
    update((c) => {
      const list = c.loot.customItems
      const exists = list.some((x) => x.id === item.id)
      return { ...c, loot: { ...c.loot, customItems: exists ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list] } }
    })
    toast(editing ? `Updated ${item.name}` : `${item.name} added to your homebrew items`, { tone: 'success' })
    onSaved?.(item)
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
      title={editing ? `Edit ${editing.name}` : 'Add a homebrew item'}
      aside={
        step === 'edit' ? (
          <div className="homebrew-preview">
            <div className="row row--between">
              <h2 className="homebrew-preview__name">{preview.name}</h2>
              {preview.rarity && <RarityBadge rarity={preview.rarity} />}
            </div>
            <ItemDetail item={{ ...preview, id: `preview:${preview.id}`, source: 'custom', custom: true }} />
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
              <Wand2 size={16} /> Read item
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
              <Save size={16} /> {editing ? 'Save changes' : 'Save item'}
            </button>
          </>
        )
      }
    >
      {step === 'paste' ? (
        <div className="stack">
          <p className="muted">
            Copy an item from anywhere (D&amp;D Beyond, Roll20, a wiki, a PDF or your own notes) and paste it here as is; ads, source lines, breadcrumbs and other page clutter are left out automatically. You’ll be able to check and fix every field before saving.
          </p>
          <textarea
            className="textarea homebrew-paste"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={'Flame Tongue\nWeapon (any sword), rare (requires attunement)\nYou can use a bonus action to speak this magic sword’s command word…'}
            aria-label="Pasted item"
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
          {text('name', 'Name', { placeholder: 'e.g. Lantern of the Drowned King', autoFocus: true })}
          <Field label="Kind">
            <Segmented
              value={form.kind}
              onChange={(kind) => set({ kind })}
              label="Kind"
              options={[
                { value: 'magic', label: 'Magic item' },
                { value: 'gear', label: 'Mundane' },
                { value: 'trinket', label: 'Trinket' },
              ]}
            />
          </Field>
          {magic && (
            <div className="form-grid">
              <Field label="Category">
                <Autocomplete label="Category" value={form.category} onChange={(category) => set({ category })} options={ITEM_CATEGORIES} />
              </Field>
              <Field label="Rarity">
                <Autocomplete label="Rarity" value={form.rarity} onChange={(rarity) => set({ rarity })} options={ITEM_RARITIES} />
              </Field>
            </div>
          )}
          <div className="form-grid">
            {text('type', 'Type line', { placeholder: magic ? 'e.g. Weapon (any sword)' : 'e.g. Adventuring gear' })}
            {text('valueGp', 'Value (gp)', { type: 'number', min: 0, placeholder: 'optional' })}
          </div>
          {magic && (
            <div className="form-grid">
              <Toggle checked={form.attunement} onChange={(attunement) => set({ attunement })} label="Requires attunement" />
              {form.attunement && text('attunementNote', 'Attunement by (optional)', { placeholder: 'by a wizard' })}
            </div>
          )}
          <Field label="Description" hint="Blank lines start new paragraphs. Markdown works (lists, bold, tables).">
            <textarea className="textarea homebrew-section homebrew-section--tall" value={form.desc} onChange={(e) => set({ desc: e.target.value })} />
          </Field>
        </div>
      )}
    </Modal>
  )
}
