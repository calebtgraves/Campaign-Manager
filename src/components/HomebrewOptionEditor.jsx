/**
 * Add or edit a homebrew character option: a race, subrace, class, subclass, background or
 * feat. Paste one from anywhere, start from a copy of an existing one, or fill in the form
 * from nothing; the finished rules text shows beside the form, as the details panel will
 * show it. Saved to the user's homebrew library (useHomebrewOptions), where the character
 * builder and the Character Options page pick it up.
 */
import { useEffect, useMemo, useState } from 'react'
import { ClipboardPaste, Copy, PenLine, Plus, Save, Trash2, TriangleAlert, Wand2, X } from 'lucide-react'
import { ABILITIES, ABILITY_NAMES } from '../lib/character'
import {
  abilityOptions,
  backgroundFromForm,
  backgroundToForm,
  CASTER_TYPES,
  classFromForm,
  classToForm,
  emptyBackgroundForm,
  emptyClassForm,
  emptyFeatForm,
  emptyRaceForm,
  emptySubclassForm,
  featFromForm,
  featToForm,
  HIT_DICE,
  OPTION_KINDS,
  PREPARE_TYPES,
  raceFromForm,
  raceToForm,
  SIZES,
  spellNamesIn,
  thirdCasterRows,
  subclassFromForm,
  subclassToForm,
  USES_PREVIEW,
  similarOption,
} from '../lib/characterOptionForms'
import { parseOption } from '../lib/characterOptionParser'
import { featureUses } from '../lib/featureUses'
import { featEffects } from '../lib/featEffects'
import { backgroundDetails, classDetails, featDetails, raceDetails, subclassDetails, subraceDetails } from '../lib/characterOptions'
import { useUi } from '../state/UiContext'
import { useHomebrewOptions } from '../state/LibraryContext'
import { useCharacterRules } from '../state/useCharacterRules'
import { useSpellList } from '../state/useSpells'
import HomebrewSpellEditor from './HomebrewSpellEditor'
import { SpellListEditor } from './SpellListEditor'
import Autocomplete from './Autocomplete'
import { TextDetail } from './Details'
import { ChipGroup, Field, LoadingState, Modal, Segmented, Toggle } from './ui'

/** Per kind: the empty form, entry <-> form, and the rules text for the preview. */
const KIND = {
  feats: { empty: emptyFeatForm, toForm: (e) => featToForm(e), fromForm: (f, rules, existing) => featFromForm(f, existing), details: (e) => featDetails(e) },
  backgrounds: { empty: emptyBackgroundForm, toForm: (e) => backgroundToForm(e), fromForm: (f, rules, existing) => backgroundFromForm(f, rules, existing), details: (e) => backgroundDetails(e) },
  races: { empty: emptyRaceForm, toForm: (e, rules, o) => raceToForm(e, rules, o), fromForm: (f, rules, existing) => raceFromForm(f, rules, existing), details: (e, rules) => raceDetails(e, rules) },
  subraces: {
    empty: emptyRaceForm,
    toForm: (e, rules, o) => raceToForm(e, rules, o),
    fromForm: (f, rules, existing) => raceFromForm(f, rules, existing, { subrace: true }),
    details: (e, rules) => subraceDetails(e, rules.races[e.race] || { name: 'a race' }, rules),
  },
  classes: { empty: emptyClassForm, toForm: (e, rules, o) => classToForm(e, rules, o), fromForm: (f, rules, existing, spellIndex) => classFromForm(f, rules, existing, spellIndex), details: (e, rules) => classDetails(e, rules) },
  subclasses: {
    empty: emptySubclassForm,
    toForm: (e, rules, o) => subclassToForm(e, rules, o),
    fromForm: (f, rules, existing, spellIndex) => subclassFromForm(f, rules, existing, spellIndex),
    details: (e, rules) => subclassDetails(e, rules.classes[e.class] || { name: 'a class', subclassFlavor: 'Subclass' }, rules),
  },
}

const PASTE_HINT = {
  feats: 'Grappler\nPrerequisite: Strength 13 or higher\nYou’ve developed the skills necessary to hold your own in close-quarters grappling…',
  backgrounds: 'Sage\nSkill Proficiencies: Arcana, History\nLanguages: Two of your choice\nEquipment: A bottle of black ink, a quill…\nFeature: Researcher\nWhen you attempt to learn or recall a piece of lore…\nd8 Personality Trait\n1 I use polysyllabic words…',
  races: 'Goliath\nAbility Score Increase. Your Strength score increases by 2, and your Constitution score increases by 1.\nSize. … Your size is Medium.\nSpeed. Your base walking speed is 30 feet.\nStone’s Endurance. You can focus yourself…\nLanguages. You can speak, read, and write Common and Giant.',
  subraces: 'Mountain Dwarf\nAs a mountain dwarf, you’re strong and hardy…\nAbility Score Increase. Your Strength score increases by 2.\nDwarven Armor Training. You have proficiency with light and medium armor.',
  classes: 'Witch\nHit Dice: 1d8 per witch level\nArmor: Light armor\nSaving Throws: Wisdom, Charisma\nSkills: Choose two from Arcana, Insight, Medicine…\nLevel Proficiency Bonus Features Cantrips Known Spells Known 1st 2nd …\n1st +2 Spellcasting, Hex Brew 3 2 2 — …\nHex Brew\nAt 1st level, you can…',
  subclasses: 'Storm Domain\nClerics who heed the storm…\nDomain Spells\n1st fog cloud, thunderwave\nWrath of the Storm\nAt 1st level, you can thunderously rebuke…\nThunderbolt Strike\nAt 6th level, when you deal lightning damage…',
}

/* ---------- small form pieces ---------- */

/** A labelled group that isn't a <label> (chip groups and lists inside a label would toggle on a click on the label). */
function Group({ label, hint, children }) {
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </div>
  )
}

function NumberInput({ value, onChange, min = 0, max = 99, label, className }) {
  return <input className={`input input--number ${className || ''}`} type="number" min={min} max={max} value={value ?? ''} aria-label={label} onChange={(e) => onChange(e.target.value === '' ? '' : Math.max(min, Math.min(max, Number(e.target.value))))} />
}

function AbilityBonuses({ value, onChange }) {
  return (
    <div className="homebrew-abilities">
      {ABILITIES.map((a) => (
        <label key={a} className="homebrew-ability">
          <span>{a.toUpperCase()}</span>
          <NumberInput value={value[a] || 0} min={-2} max={4} label={`${a.toUpperCase()} bonus`} onChange={(n) => onChange({ ...value, [a]: n })} />
        </label>
      ))}
    </div>
  )
}

/** Ability score minimums: [{ ability, minimum }]. */
function Prerequisites({ value, onChange, addLabel = 'Add an ability minimum' }) {
  const set = (i, patch) => onChange(value.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  return (
    <div className="ho-rows">
      {value.map((p, i) => (
        <div key={i} className="ho-row">
          <span className="ho-row__grow">
            <Autocomplete label="Ability" value={p.ability} onChange={(ability) => set(i, { ability })} options={abilityOptions} />
          </span>
          <NumberInput value={p.minimum} min={1} max={30} label="Minimum score" className="ho-row__num" onChange={(minimum) => set(i, { minimum })} />
          <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Remove" title="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn--subtle btn--sm ho-add" onClick={() => onChange([...value, { ability: 'str', minimum: 13 }])}>
        <Plus size={14} /> {addLabel}
      </button>
    </div>
  )
}

/** Traits or features: [{ name, level?, desc }]. */
function Entries({ value, onChange, noun, withLevel = false }) {
  const set = (i, patch) => onChange(value.map((e, j) => (j === i ? { ...e, ...patch } : e)))
  return (
    <div className="ho-entries">
      {value.map((e, i) => (
        <div key={i} className="ho-entry">
          <div className="ho-row">
            <input className="input ho-row__grow" value={e.name} placeholder={`${noun[0].toUpperCase()}${noun.slice(1)} name`} aria-label={`${noun} name`} onChange={(ev) => set(i, { name: ev.target.value })} />
            {withLevel && (
              <label className="ho-level">
                <span>Level</span>
                <NumberInput value={e.level} min={1} max={20} label="Level" className="ho-row__num" onChange={(level) => set(i, { level })} />
              </label>
            )}
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Remove ${e.name || noun}`} title="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <Trash2 size={15} />
            </button>
          </div>
          <textarea className="textarea homebrew-section" value={e.desc} placeholder="What it does. Markdown works." aria-label={`${e.name || noun} text`} onChange={(ev) => set(i, { desc: ev.target.value })} />
          {/* Limited uses, as for feats: read from the text unless a number is typed */}
          <FeatUses form={e} set={(patch) => set(i, patch)} />
        </div>
      ))}
      <button type="button" className="btn btn--subtle btn--sm ho-add" onClick={() => onChange([...value, { name: '', ...(withLevel && { level: value[value.length - 1]?.level || 1 }), desc: '' }])}>
        <Plus size={14} /> Add a {noun}
      </button>
    </div>
  )
}

/* ---------- the form for each kind ---------- */

function FeatForm({ form, set, rules }) {
  return (
    <>
      <Group label="Ability score prerequisites">
        <Prerequisites value={form.prerequisites} onChange={(prerequisites) => set({ prerequisites })} />
      </Group>
      <Field label="Other prerequisite (optional)">
        <input className="input" value={form.prerequisiteText} placeholder="Proficiency with heavy armor" onChange={(e) => set({ prerequisiteText: e.target.value })} />
      </Field>
      <Field label="What it does" hint="Blank lines start new paragraphs. Markdown works (lists, bold, tables).">
        <textarea className="textarea homebrew-section homebrew-section--tall" value={form.desc} onChange={(e) => set({ desc: e.target.value })} />
      </Field>
      <FeatUses form={form} set={set} />
      <Group label="Ability score increase (optional)" hint="Pick one ability, or several for the player to choose one of. Leave empty to read it from the text.">
        <ChipGroup size="sm" options={ABILITIES.map((a) => ({ value: a, label: ABILITY_NAMES[a] }))} value={form.abilityFrom || []} onChange={(abilityFrom) => set({ abilityFrom })} />
        {(form.abilityFrom || []).length > 0 && (
          <Segmented value={Number(form.abilityAmount) || 1} onChange={(abilityAmount) => set({ abilityAmount })} label="Increase by" options={[{ value: 1, label: '+1' }, { value: 2, label: '+2' }]} />
        )}
      </Group>
      <div className="ho-uses">
        <Field label="Skill proficiencies of your choice" hint="Leave empty to read it from the text.">
          <input className="input ho-uses__input" inputMode="numeric" value={form.skillCount ?? ''} placeholder={String(featEffects({ desc: form.desc }).skills || 0)} onChange={(e) => set({ skillCount: e.target.value.replace(/[^0-9]/g, '') })} />
        </Field>
        <Field label="Expertise of your choice" hint="Doubles proficiency in skills they already have.">
          <input className="input ho-uses__input" inputMode="numeric" value={form.expertiseCount ?? ''} placeholder={String(featEffects({ desc: form.desc }).expertise || 0)} onChange={(e) => set({ expertiseCount: e.target.value.replace(/[^0-9]/g, '') })} />
        </Field>
      </div>
      <Group label="Spells">
        <Segmented
          value={form.spellsMode || (form.spells?.length ? 'fixed' : 'none')}
          onChange={(spellsMode) => set({ spellsMode })}
          label="Spells"
          options={[{ value: 'none', label: 'None' }, { value: 'fixed', label: 'Specific spells' }, { value: 'choose', label: 'Chosen from a list' }]}
        />
      </Group>
      {(form.spellsMode || (form.spells?.length ? 'fixed' : 'none')) === 'fixed' && <FeatSpells form={form} set={set} />}
      {form.spellsMode === 'choose' && <FeatSpellChoice form={form} set={set} rules={rules} />}
    </>
  )
}

const SPELL_LEVEL_OPTIONS = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'].map((label, value) => ({ value, label }))

/** Spells the player picks from a class's list (Magic Initiate): which lists, then how many of each level. */
function FeatSpellChoice({ form, set, rules }) {
  const picks = form.spellPicks || []
  const setPick = (i, patch) => set({ spellPicks: picks.map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  return (
    <>
      <Group label="From which class lists" hint="With more than one, the player chooses one list.">
        <ChipGroup size="sm" options={(rules?.list.classes || []).map((k) => ({ value: k.index, label: k.name }))} value={form.spellLists || []} onChange={(spellLists) => set({ spellLists })} />
      </Group>
      <Group label="Spells to choose">
        {picks.map((p, i) => (
          <div key={i} className="row">
            <input className="input ho-uses__input" inputMode="numeric" aria-label="How many" value={p.count} onChange={(e) => setPick(i, { count: e.target.value.replace(/[^0-9]/g, '') })} />
            <Autocomplete label="Spell level" value={Number(p.level) || 0} options={SPELL_LEVEL_OPTIONS} onChange={(level) => setPick(i, { level: Number(level) })} />
            <button type="button" className="btn btn--ghost btn--icon" aria-label="Remove" onClick={() => set({ spellPicks: picks.filter((_, j) => j !== i) })}>
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        <button type="button" className="btn btn--subtle btn--sm" onClick={() => set({ spellPicks: [...picks, { level: 1, count: 1 }] })}>
          <Plus size={14} /> Add spells to choose
        </button>
      </Group>
    </>
  )
}

/** Spells the feat gives the character (always known; shown on the spell page). */
function FeatSpells({ form, set }) {
  const { openDetails } = useUi()
  const all = useSpellList().data || []
  const list = form.spells || []
  const options = all.filter((sp) => !list.some((x) => x.index === sp.index)).map((sp) => ({ value: sp.index, label: sp.name, meta: sp.level ? `Level ${sp.level}` : 'Cantrip' }))
  return (
    <Group label="Spells it gives (optional)">
      {list.length > 0 && (
        <div className="chip-group">
          {list.map((sp) => (
            <span key={sp.index} className="ho-spell-chip">
              <button type="button" className="ho-spell-chip__name" title={`Read ${sp.name}`} onClick={() => openDetails({ type: 'spell', index: sp.index, name: sp.name })}>
                {sp.name}
              </button>
              <button type="button" className="ho-spell-chip__remove" aria-label={`Remove ${sp.name}`} onClick={() => set({ spells: list.filter((x) => x.index !== sp.index) })}>
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <Autocomplete
        label="Add a spell"
        value=""
        placeholder="Add a spell"
        options={options}
        onChange={(index) => {
          const sp = all.find((x) => x.index === index)
          if (sp) set({ spells: [...list, { index: sp.index, name: sp.name, level: sp.level ?? 0 }] })
        }}
      />
    </Group>
  )
}

const RESETS = [
  { value: 'short', label: 'Short rest' },
  { value: 'long', label: 'Long rest' },
]

/**
 * How many times the feat can be used before a rest (a tracker beside it on the sheet).
 * Until a number is typed it shows what the text gives, and the sheet keeps reading the text.
 */
function FeatUses({ form, set }) {
  const [draft, setDraft] = useState(null) // what's typed, kept while the box has focus (an emptied box would show the text's number again)
  const usesMax = String(form.usesMax ?? '')
  const fromText = featureUses(form.desc, USES_PREVIEW)
  // Uses that change with the character (a modifier, proficiency bonus, level) can't be shown as one number
  const varies = fromText && featureUses(form.desc, { mod: () => 3, profBonus: 4, level: 9, classLevel: () => 9 })?.max !== fromText.max
  const byHand = usesMax.trim() !== ''
  const shown = byHand ? usesMax : fromText && !varies ? String(fromText.max) : ''
  const reset = form.usesReset || fromText?.reset || 'long'
  const hint = byHand
    ? 'Set by hand. 0 means no tracker.'
    : !fromText
      ? 'The text doesn’t say. Type a number to give it a tracker.'
      : varies
        ? 'From the text: it changes with the character (a modifier or level). Type a number to fix it.'
        : 'From the text. Type a number to change it.'
  return (
    <div className="ho-uses">
      <Field label="Uses" hint={hint}>
        <input className="input ho-uses__input" inputMode="numeric" value={draft ?? shown} placeholder={varies ? 'Varies' : 'None'} aria-label="Uses" onBlur={() => setDraft(null)} onChange={(e) => { const v = e.target.value.replace(/[^0-9]/g, ''); setDraft(v); set({ usesMax: v }) }} />
      </Field>
      <Field label="Comes back after a">
        <Segmented value={reset} onChange={(v) => set({ usesReset: v, usesMax: byHand ? usesMax : fromText && !varies ? String(fromText.max) : usesMax })} label="Comes back after a" options={RESETS} />
      </Field>
      {byHand && (
        <button type="button" className="link-button ho-uses__reset" onClick={() => set({ usesMax: '', usesReset: '' })}>
          Use the text instead
        </button>
      )}
    </div>
  )
}

function KeptChoices({ form, set }) {
  if (!form.equipmentChoices?.length) return null
  return (
    <p className="ho-kept">
      Also kept: {form.equipmentChoices.length} starting equipment {form.equipmentChoices.length === 1 ? 'choice' : 'choices'} ({form.equipmentChoices.map((c) => c.label).join('; ')}).{' '}
      <button type="button" className="link-button" onClick={() => set({ equipmentChoices: [] })}>
        Remove {form.equipmentChoices.length === 1 ? 'it' : 'them'}
      </button>
    </p>
  )
}

function BackgroundForm({ form, set, rules }) {
  const skills = rules.skills.map((s) => ({ value: s.index, label: s.name }))
  return (
    <>
      <Field label="Description (optional)">
        <textarea className="textarea homebrew-section" value={form.desc} onChange={(e) => set({ desc: e.target.value })} />
      </Field>
      <Group label="Skill proficiencies" hint="Usually two.">
        <ChipGroup size="sm" options={skills} value={form.skills} onChange={(v) => set({ skills: v })} />
      </Group>
      <div className="form-grid">
        <Field label="Tool proficiencies" hint="Separate with commas.">
          <input className="input" value={form.tools} placeholder="Thieves’ tools, one gaming set" onChange={(e) => set({ tools: e.target.value })} />
        </Field>
        <Field label="Languages of your choice">
          <NumberInput value={form.languages} max={4} label="Languages of your choice" onChange={(languages) => set({ languages })} />
        </Field>
      </div>
      <Field label="Equipment" hint="Separate with commas; “2 × Torch” for more than one.">
        <textarea className="textarea homebrew-section" value={form.equipment} onChange={(e) => set({ equipment: e.target.value })} />
      </Field>
      <KeptChoices form={form} set={set} />
      <Field label="Feature">
        <input className="input" value={form.featureName} placeholder="Researcher" onChange={(e) => set({ featureName: e.target.value })} />
      </Field>
      <Field label="What the feature does">
        <textarea className="textarea homebrew-section" value={form.featureDesc} onChange={(e) => set({ featureDesc: e.target.value })} />
      </Field>
      <div className="form-grid">
        {[
          ['personality', 'Personality traits'],
          ['ideals', 'Ideals', 'Add the alignment in brackets: (Lawful)'],
          ['bonds', 'Bonds'],
          ['flaws', 'Flaws'],
        ].map(([key, label, hint]) => (
          <Field key={key} label={label} hint={hint || 'One per line.'}>
            <textarea className="textarea homebrew-section" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
          </Field>
        ))}
      </div>
    </>
  )
}

function RaceForm({ form, set, rules, subrace }) {
  const skills = rules.skills.map((s) => ({ value: s.index, label: s.name }))
  const languages = rules.languages.map((l) => ({ value: l.index, label: l.name }))
  return (
    <>
      {subrace && (
        <Field label="Subrace of">
          <Autocomplete label="Race" value={form.race} onChange={(race) => set({ race })} options={rules.list.races.map((r) => ({ value: r.index, label: r.name }))} placeholder="Pick a race" />
        </Field>
      )}
      <Field label="Description (optional)">
        <textarea className="textarea homebrew-section" value={form.desc} onChange={(e) => set({ desc: e.target.value })} />
      </Field>
      {!subrace && (
        <div className="form-grid">
          <Field label="Speed (feet)">
            <NumberInput value={form.speed} max={120} label="Speed" onChange={(speed) => set({ speed })} />
          </Field>
          <Group label="Size">
            <Segmented value={form.size} onChange={(size) => set({ size })} label="Size" options={SIZES} />
          </Group>
        </div>
      )}
      <Group label="Ability score increases">
        <AbilityBonuses value={form.bonuses} onChange={(bonuses) => set({ bonuses })} />
      </Group>
      <Field label="+1 to this many other scores of the player’s choice" hint="Half-elves pick two.">
        <NumberInput value={form.freeBonuses} max={6} label="Free ability increases" onChange={(freeBonuses) => set({ freeBonuses })} />
      </Field>
      <Group label="Languages">
        <ChipGroup size="sm" options={languages} value={form.languages} onChange={(v) => set({ languages: v })} />
      </Group>
      <Field label="Extra languages of the player’s choice">
        <NumberInput value={form.extraLanguages} max={4} label="Extra languages" onChange={(extraLanguages) => set({ extraLanguages })} />
      </Field>
      <Group label="Skill proficiencies (optional)">
        <ChipGroup size="sm" options={skills} value={form.skills} onChange={(v) => set({ skills: v })} />
      </Group>
      <Field label="Skills of the player’s choice">
        <NumberInput value={form.extraSkills} max={4} label="Skills of the player’s choice" onChange={(extraSkills) => set({ extraSkills })} />
      </Field>
      {!subrace && (
        <div className="form-grid">
          {[
            ['age', 'Age'],
            ['alignment', 'Alignment'],
            ['sizeDesc', 'Size (text)'],
            ['languageDesc', 'Languages (text)'],
          ].map(([key, label]) => (
            <Field key={key} label={label}>
              <textarea className="textarea homebrew-section" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
            </Field>
          ))}
        </div>
      )}
      <Group label="Traits">
        <Entries value={form.traits} onChange={(traits) => set({ traits })} noun="trait" />
      </Group>
    </>
  )
}

/** Subclasses to add with the class: each is saved as its own homebrew subclass, to fill in later. */
function SubclassNames({ form, set }) {
  const [name, setName] = useState('')
  const names = form.subclassNames || []
  const add = () => {
    const n = name.trim()
    if (n && !names.some((x) => x.toLowerCase() === n.toLowerCase())) set({ subclassNames: [...names, n] })
    setName('')
  }
  return (
    <Group label={`${form.subclassFlavor || 'Subclass'} options to add`} hint="Each is saved as a homebrew subclass of this class when you save it; fill in their features afterwards.">
      {names.length > 0 && (
        <div className="chip-group chip-group--sm">
          {names.map((n) => (
            <span key={n} className="chip ho-name-chip">
              {n}
              <button type="button" aria-label={`Don’t add ${n}`} title={`Don’t add ${n}`} onClick={() => set({ subclassNames: names.filter((x) => x !== n) })}>
                <Trash2 size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="ho-row">
        <input className="input ho-row__grow" value={name} placeholder="Name another one" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
        <button type="button" className="btn btn--subtle btn--sm" onClick={add} disabled={!name.trim()}>
          <Plus size={14} /> Add
        </button>
      </div>
    </Group>
  )
}

function ClassForm({ form, set, rules }) {
  const skills = rules.skills.map((s) => ({ value: s.index, label: s.name }))
  const levels = Array.from({ length: 20 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))
  const casts = form.casterType !== 'none'
  const setAt = (key, i, n) => set({ [key]: form[key].map((x, j) => (j === i ? n : x)) })
  return (
    <>
      <Field label="Description (optional)">
        <textarea className="textarea homebrew-section" value={form.desc} onChange={(e) => set({ desc: e.target.value })} />
      </Field>
      <div className="form-grid">
        <Group label="Hit die">
          <Segmented value={form.hitDie} onChange={(hitDie) => set({ hitDie })} label="Hit die" options={HIT_DICE.map((d) => ({ value: d, label: `d${d}` }))} />
        </Group>
        <Group label="Saving throws" hint="Pick two.">
          <ChipGroup size="sm" options={abilityOptions} value={form.saves} onChange={(v) => set({ saves: v.slice(-2) })} />
        </Group>
      </div>
      <div className="homebrew-form__row3 form-grid">
        {[
          ['armor', 'Armor', 'Light armor, shields'],
          ['weapons', 'Weapons', 'Simple weapons'],
          ['tools', 'Tools', 'Herbalism kit'],
        ].map(([key, label, placeholder]) => (
          <Field key={key} label={label} hint="Separate with commas.">
            <input className="input" value={form[key]} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} />
          </Field>
        ))}
      </div>
      <Field label="Skills the player picks">
        <NumberInput value={form.skillCount} max={6} label="Skills the player picks" onChange={(skillCount) => set({ skillCount })} />
      </Field>
      <Group label="…from these skills" hint="None picked means any skill.">
        <ChipGroup size="sm" options={skills} value={form.skillOptions} onChange={(v) => set({ skillOptions: v })} />
      </Group>
      <Field label="Starting equipment" hint="Separate with commas; “2 × Dagger” for more than one.">
        <textarea className="textarea homebrew-section" value={form.equipment} onChange={(e) => set({ equipment: e.target.value })} />
      </Field>
      <KeptChoices form={form} set={set} />
      <div className="form-grid">
        <Field label="Subclass name" hint="What the class calls it: Arcane Tradition, Bard College…">
          <input className="input" value={form.subclassFlavor} placeholder="Subclass" onChange={(e) => set({ subclassFlavor: e.target.value })} />
        </Field>
        <Field label="Chosen at level">
          <NumberInput value={form.subclassLevel} min={1} max={20} label="Subclass level" onChange={(subclassLevel) => set({ subclassLevel })} />
        </Field>
      </div>
      <SubclassNames form={form} set={set} />
      <Group label="Ability Score Improvement levels">
        <ChipGroup size="sm" options={levels} value={form.asiLevels} onChange={(v) => set({ asiLevels: [...v].sort((a, b) => a - b) })} />
      </Group>
      <Group label="Multiclassing prerequisites">
        <Prerequisites value={form.multiclass} onChange={(multiclass) => set({ multiclass })} />
        {form.multiclass.length > 1 && <Toggle checked={!!form.multiclassAny} onChange={(multiclassAny) => set({ multiclassAny })} label="Any one of these is enough" />}
      </Group>

      <h3 className="ho-subtitle">Spellcasting</h3>
      <Field label="Spell slots">
        <Autocomplete label="Spell slots" value={form.casterType} onChange={(casterType) => set({ casterType, slots: null, castLevel: casterType === 'half' ? 2 : form.castLevel })} options={CASTER_TYPES} />
      </Field>
      {casts && (
        <>
          <div className="homebrew-form__row3 form-grid">
            <Field label="Spellcasting ability">
              <Autocomplete label="Spellcasting ability" value={form.castAbility} onChange={(castAbility) => set({ castAbility })} options={abilityOptions} />
            </Field>
            <Field label="Casts from level">
              <NumberInput value={form.castLevel} min={1} max={20} label="Casts from level" onChange={(castLevel) => set({ castLevel })} />
            </Field>
            <Field label="Spells">
              <Autocomplete label="Spells" value={form.prepares} onChange={(prepares) => set({ prepares })} options={PREPARE_TYPES} />
            </Field>
          </div>
          <Toggle checked={!!form.spellbook} onChange={(spellbook) => set({ spellbook })} label="Keeps a spellbook (like a wizard)" />
          <details className="ho-table">
            <summary>Cantrips and spells known by level</summary>
            <p className="field__hint">{form.slots ? 'Slots come from the pasted table.' : `Slots follow the ${form.casterType === 'full' ? 'wizard' : form.casterType === 'half' ? 'paladin' : 'warlock'}’s table.`} Leave “Known” at 0 for a class that prepares its spells.</p>
            <table className="table ho-level-table">
              <thead>
                <tr>
                  <th>Level</th>
                  <th>Cantrips</th>
                  <th>Known</th>
                </tr>
              </thead>
              <tbody>
                {form.cantrips.map((_, i) => (
                  <tr key={i} className={i + 1 < form.castLevel ? 'is-muted' : ''}>
                    <td>{i + 1}</td>
                    <td>
                      <NumberInput value={form.cantrips[i]} max={10} label={`Cantrips at level ${i + 1}`} onChange={(n) => setAt('cantrips', i, n)} />
                    </td>
                    <td>
                      <NumberInput value={form.known[i]} max={30} label={`Spells known at level ${i + 1}`} onChange={(n) => setAt('known', i, n)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <ClassSpellList form={form} set={set} />
        </>
      )}

      <h3 className="ho-subtitle">Features</h3>
      <p className="field__hint">Ability Score Improvements are added for you at the levels above. Subclass features go on the subclass.</p>
      <Entries value={form.features} onChange={(features) => set({ features })} noun="feature" withLevel />
    </>
  )
}

/** A homebrew class's spell list (kept as text, one name per line, which classFromForm reads). */
function ClassSpellList({ form, set }) {
  return <SpellListEditor names={spellNamesIn(form.spellList)} onChange={(names) => set({ spellList: names.join('\n') })} className={form.name.trim()} />
}

/** Spell names in a subclass's bonus spells ("3: Bless, Cure Wounds", one line per class level). */
const bonusSpellNames = (text) =>
  spellNamesIn(
    String(text || '')
      .split('\n')
      .map((l) => l.replace(/^\s*\d+(?:st|nd|rd|th)?\s*(?:level)?\s*[:|-]?\s*/i, ''))
      .join('\n'),
  )

/**
 * Spell names that aren't in the SRD or the homebrew library, highlighted, each with a button to
 * add it as a homebrew spell (name, class list and, when known, level filled in).
 */
function MissingSpells({ names, className = '', prefill = null, who }) {
  const spells = useSpellList()
  const [adding, setAdding] = useState(null)
  const known = new Set((spells.data || []).map((s) => s.name.toLowerCase()))
  const missing = spells.data ? names.filter((n) => !known.has(n.toLowerCase())) : []
  if (!names.length) return null
  const from = (n) => prefill?.get(n.toLowerCase()) || {}
  return (
    <>
      {missing.length ? (
        <div className="ho-missing">
          <p className="ho-missing__note">
            <TriangleAlert size={14} aria-hidden="true" /> {missing.length === 1 ? 'This spell isn’t' : `These ${missing.length} spells aren’t`} in the SRD or your homebrew. Add {missing.length === 1 ? 'it' : 'them'} so {who} can use {missing.length === 1 ? 'it' : 'them'}:
          </p>
          <div className="ho-missing__list">
            {missing.map((n) => (
              <button key={n} type="button" className="ho-missing__chip" title={`Add ${n} as a homebrew spell`} onClick={() => setAdding(n)}>
                <Plus size={13} aria-hidden="true" /> {n}
                {from(n).level && <span className="ho-missing__level">{from(n).level}</span>}
              </button>
            ))}
          </div>
        </div>
      ) : (
        spells.data && <p className="field__hint">All {names.length} spells found.</p>
      )}
      <HomebrewSpellEditor
        open={!!adding}
        onClose={() => setAdding(null)}
        initial={adding ? { name: adding.replace(/\b\w/g, (c) => c.toUpperCase()), ...(className ? { classes: className } : {}), ...from(adding) } : null}
      />
    </>
  )
}

function SubclassForm({ form, set, rules }) {
  const k = rules.classes[form.class]
  return (
    <>
      <div className="form-grid">
        <Field label="Subclass of">
          <Autocomplete label="Class" value={form.class} onChange={(cls) => set({ class: cls })} options={rules.list.classes.map((x) => ({ value: x.index, label: x.name }))} placeholder="Pick a class" />
        </Field>
        <Field label="Kind" hint={k ? `Leave empty for “${k.subclassFlavor}”.` : undefined}>
          <input className="input" value={form.flavor} placeholder={k?.subclassFlavor || 'Divine Domain'} onChange={(e) => set({ flavor: e.target.value })} />
        </Field>
      </div>
      <Field label="Description (optional)">
        <textarea className="textarea homebrew-section" value={form.desc} onChange={(e) => set({ desc: e.target.value })} />
      </Field>
      <Field label="Bonus spells (optional)" hint="Always prepared. One line per class level: “1: Bless, Cure Wounds”.">
        <textarea className="textarea homebrew-section" value={form.spells} onChange={(e) => set({ spells: e.target.value })} />
      </Field>
      <MissingSpells names={bonusSpellNames(form.spells)} className={k?.name || ''} who="the subclass" />
      <SubclassCasting form={form} set={set} rules={rules} />
      <h3 className="ho-subtitle">Features</h3>
      <Entries value={form.features} onChange={(features) => set({ features })} noun="feature" withLevel />
    </>
  )
}

/** A subclass that casts spells of its own (Arcane Trickster, Eldritch Knight): only for classes that don't. */
function SubclassCasting({ form, set, rules }) {
  const k = rules.classes[form.class]
  if (k?.spellcasting && !form.casts) return null
  const rows = form.castRows || thirdCasterRows()
  const slotCols = Math.max(1, ...rows.map((r) => r.slots.reduce((m, n, i) => (n ? i + 1 : m), 0)))
  const setRow = (i, patch) => set({ castRows: rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  const setSlot = (i, s, n) => setRow(i, { slots: rows[i].slots.map((x, j) => (j === s ? n : x)) })
  return (
    <>
      <h3 className="ho-subtitle">Spellcasting</h3>
      <Toggle checked={!!form.casts} onChange={(casts) => set({ casts })} label="This subclass casts spells (like the Arcane Trickster)" />
      {form.casts && (
        <>
          <div className="homebrew-form__row3 form-grid">
            <Field label="Spellcasting ability">
              <Autocomplete label="Spellcasting ability" value={form.castAbility} onChange={(castAbility) => set({ castAbility })} options={abilityOptions} />
            </Field>
            <Field label="Spell list">
              <Autocomplete label="Spell list" value={form.castList} onChange={(castList) => set({ castList })} options={rules.list.classes.filter((x) => x.spellcasting).map((x) => ({ value: x.index, label: `${x.name} spells` }))} placeholder="Pick a class" />
            </Field>
            <Field label="Casts from level">
              <NumberInput value={form.castLevel} min={1} max={20} label="Casts from level" onChange={(castLevel) => set({ castLevel })} />
            </Field>
          </div>
          <details className="ho-table">
            <summary>Cantrips, spells known and slots by level</summary>
            <p className="field__hint">Starts from the usual one-third caster table; a pasted table replaces it.</p>
            <table className="table ho-level-table">
              <thead>
                <tr>
                  <th>Level</th>
                  <th>Cantrips</th>
                  <th>Known</th>
                  {Array.from({ length: Math.min(9, slotCols + 1) }, (_, s) => (
                    <th key={s}>{ordinal(s + 1)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={i + 1 < form.castLevel ? 'is-muted' : ''}>
                    <td>{i + 1}</td>
                    <td>
                      <NumberInput value={r.cantrips} max={10} label={`Cantrips at level ${i + 1}`} onChange={(n) => setRow(i, { cantrips: n })} />
                    </td>
                    <td>
                      <NumberInput value={r.known} max={30} label={`Spells known at level ${i + 1}`} onChange={(n) => setRow(i, { known: n })} />
                    </td>
                    {Array.from({ length: Math.min(9, slotCols + 1) }, (_, s) => (
                      <td key={s}>
                        <NumberInput value={r.slots[s]} max={9} label={`${ordinal(s + 1)}-level slots at level ${i + 1}`} onChange={(n) => setSlot(i, s, n)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </>
  )
}

const ordinal = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`

/* ---------- the editor ---------- */

/** All entries of a kind, for "start from a copy". Subraces and subclasses come from inside their races and classes. */
function copySources(kind, rules) {
  if (kind === 'subraces') return rules.list.races.flatMap((r) => (r.subraces || []).map((s) => ({ entry: { ...s, race: s.race || r.index }, label: `${s.name} (${r.name})` })))
  if (kind === 'subclasses') return rules.list.classes.flatMap((k) => (k.subclasses || []).map((s) => ({ entry: { ...s, class: s.class || k.index }, label: `${s.name} (${k.name})` })))
  return (rules.list[kind] || []).map((entry) => ({ entry, label: entry.name }))
}

/** Rules with the entry being edited added, so its own traits and features show in the preview. */
function withPreview(rules, kind, entry) {
  const traits = { ...rules.traits }
  for (const t of entry.traitDefs || []) traits[t.index] = t
  const features = { ...rules.features }
  for (const f of entry.featureDefs || []) features[f.index] = f
  return { ...rules, traits, features }
}

/** `focus`: a field to scroll to and focus when it opens ("spellList": a class's spell list, from the builder). */
export default function HomebrewOptionEditor({ kind, open, onClose, editing = null, defaults = null, onSaved, focus = null }) {
  const { toast } = useUi()
  useEffect(() => {
    if (!open || !focus) return undefined
    const t = setTimeout(() => {
      const el = document.querySelector(`.modal [data-focus="${focus}"]`)
      el?.scrollIntoView({ block: 'center' })
      el?.focus()
    }, 150)
    return () => clearTimeout(t)
  }, [open, focus])
  const { rules } = useCharacterRules()
  const { save, list: ownList } = useHomebrewOptions(kind)
  const subclassStore = useHomebrewOptions('subclasses')
  const spells = useSpellList()
  const def = KIND[kind]
  const noun = OPTION_KINDS[kind]
  const [step, setStep] = useState('edit')
  const [pasted, setPasted] = useState('')
  const [form, setForm] = useState(() => def.empty())
  const [warnings, setWarnings] = useState([])
  const [copyFrom, setCopyFrom] = useState('')

  useEffect(() => {
    if (!open || !rules) return
    setPasted('')
    setWarnings([])
    setCopyFrom('')
    setForm(editing ? def.toForm(editing, rules) : { ...def.empty(), ...defaults })
    setStep('edit')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opened
  }, [open, editing, kind, !!rules])

  const spellIndex = useMemo(() => {
    const byName = new Map((spells.data || []).map((s) => [s.name.toLowerCase(), s.index]))
    return (name) => byName.get(String(name).trim().toLowerCase()) || null
  }, [spells.data])
  const sources = useMemo(() => (rules ? copySources(kind, rules) : []), [rules, kind])

  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const entry = useMemo(() => (rules ? def.fromForm(form, rules, editing, spellIndex) : null), [form, rules, editing, def, spellIndex])
  const preview = useMemo(() => (entry ? def.details(entry, withPreview(rules, kind, entry)) : null), [entry, def, rules, kind])
  const parentMissing = (kind === 'subraces' && !form.race) || (kind === 'subclasses' && !form.class)
  const canSave = !!form.name.trim() && !parentMissing
  // A new one that looks like one already in the library (same parent): say so before saving.
  const similar = useMemo(() => (!editing && entry ? similarOption(kind, (ownList || []).filter((x) => !x.shared), entry) : null), [editing, entry, kind, ownList])

  const readPaste = () => {
    const { form: parsed, warnings: found } = parseOption(kind, pasted, rules)
    // Pasting over an entry being edited (a subclass added by name from its class) keeps what the
    // paste doesn't say: its race or class, and its name if none was read.
    setForm((current) => ({
      ...parsed,
      name: parsed.name || current.name,
      ...(kind === 'subraces' && (editing || !parsed.race) ? { race: editing ? current.race : defaults?.race || parsed.race } : {}),
      ...(kind === 'subclasses' && (editing || !parsed.class) ? { class: editing ? current.class : defaults?.class || parsed.class } : {}),
      ...(kind === 'subclasses' && editing && !parsed.flavor ? { flavor: current.flavor } : {}),
      ...(kind === 'classes' && !parsed.spellList && current.spellList ? { spellList: current.spellList } : {}),
    }))
    setWarnings(found)
    setStep('edit')
  }
  const startCopy = (label) => {
    const source = sources.find((s) => s.label === label)
    setCopyFrom(label)
    if (!source) return
    const copied = def.toForm(source.entry, rules, { copy: true })
    setForm({ ...copied, name: `${copied.name} (copy)` })
    setWarnings([])
  }
  const submit = () => {
    if (!canSave) return
    save(entry)
    // A class's listed subclasses become homebrew subclasses of it (skipping names it already has).
    const have = new Set(subclassStore.list.filter((x) => x.class === entry.index).map((x) => x.name.toLowerCase()))
    const subs = kind === 'classes' ? (form.subclassNames || []).filter((n) => !have.has(n.toLowerCase())) : []
    for (const n of subs) subclassStore.save(subclassFromForm({ ...emptySubclassForm(), name: n, class: entry.index, flavor: entry.subclassFlavor }, rules))
    toast(`${editing ? `Updated ${entry.name}` : `${entry.name} added to your homebrew ${noun.many}`}${subs.length ? `, with ${subs.length} ${subs.length === 1 ? 'subclass' : 'subclasses'} to fill in` : ''}`, { tone: 'success' })
    onSaved?.(entry)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? `Edit ${editing.name}` : `Add a ${noun.one}`}
      aside={
        step === 'edit' && preview ? (
          <div className="homebrew-preview">
            <h2 className="homebrew-preview__name">{preview.name || `Your ${noun.one}`}</h2>
            <TextDetail target={preview} />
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
              <Wand2 size={16} /> Read {noun.one}
            </button>
          </>
        ) : (
          <>
            {(
              <button className="btn btn--ghost" onClick={() => setStep('paste')} title={editing ? 'Paste the full text to fill in this one; what you paste replaces the form' : undefined}>
                <ClipboardPaste size={16} /> Copy &amp; paste
              </button>
            )}
            <div className="grow" />
            <button className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={submit} disabled={!canSave} title={canSave ? undefined : form.name.trim() ? `Pick the ${kind === 'subraces' ? 'race' : 'class'} first` : 'Give it a name first'}>
              <Save size={16} /> {editing ? 'Save changes' : `Save ${noun.one}`}
            </button>
          </>
        )
      }
    >
      {!rules ? (
        <LoadingState label="Loading the rules…" />
      ) : step === 'paste' ? (
        <div className="stack">
          <p className="muted">
            Copy a {noun.one} from anywhere (a PDF, a wiki, a homebrew document or your own notes) and paste it here as is. You’ll be able to check and fix every field before saving.
          </p>
          <textarea className="textarea homebrew-paste" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={PASTE_HINT[kind]} aria-label={`Pasted ${noun.one}`} autoFocus />
        </div>
      ) : (
        <div className="stack homebrew-form">
          {!editing && sources.length > 0 && (
            <div className="ho-copy">
              <Copy size={15} aria-hidden="true" />
              <span>Start from a copy of</span>
              <span className="ho-row__grow">
                <Autocomplete label={`Copy a ${noun.one}`} value={copyFrom} onChange={startCopy} options={sources.map((s) => s.label)} placeholder={`Any ${noun.one}…`} />
              </span>
            </div>
          )}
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
          <Field label="Name">
            <input className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={`Name your ${noun.one}`} autoFocus />
          </Field>
          {similar && (
            <div className="homebrew-warnings">
              <TriangleAlert size={16} aria-hidden="true" />
              <div>
                You already have a {noun.one} called <strong>{similar.entry.name}</strong>
                {similar.empty ? ', still empty (added with its class)' : ''}. Saving this adds a second one; to fill in or change that one, edit it instead.
              </div>
            </div>
          )}
          {kind === 'feats' && <FeatForm form={form} set={set} rules={rules} />}
          {kind === 'backgrounds' && <BackgroundForm form={form} set={set} rules={rules} />}
          {(kind === 'races' || kind === 'subraces') && <RaceForm form={form} set={set} rules={rules} subrace={kind === 'subraces'} />}
          {kind === 'classes' && <ClassForm form={form} set={set} rules={rules} />}
          {kind === 'subclasses' && <SubclassForm form={form} set={set} rules={rules} />}
        </div>
      )}
    </Modal>
  )
}
