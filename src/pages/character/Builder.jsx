/**
 * The character builder: race, class, ability scores, background, equipment, spells and
 * details, one step at a time (any step can be opened in any order). It stores only the
 * player's choices; lib/characterRules.js works out the numbers, and the sheet lets the
 * player type over any of them.
 */
import { useMemo, useState } from 'react'
import { Check, Dices, Eye, Info, Minus, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { ABILITIES, ABILITY_NAMES, inventoryItem } from '../../lib/character'
import {
  asiDone,
  averageHp,
  CUSTOM_BACKGROUND,
  MAX_LEVEL,
  needsSubrace,
  POINT_BUY_BUDGET,
  POINT_BUY_COST,
  signed,
  skillProficiency,
  STANDARD_ARRAY,
} from '../../lib/characterRules'
import { getItemDetail, getItemList } from '../../lib/api'
import { backgroundDetails, bonusText, classDetails, featDetails, raceDetails as raceText, shortName, subclassDetails, subraceDetails } from '../../lib/characterOptions'
import { featEffects } from '../../lib/featEffects'
import { useAsync } from '../../lib/hooks'
import { cx, uid } from '../../lib/util'
import { useSpellList } from '../../state/useSpells'
import { useUi } from '../../state/UiContext'
import Autocomplete from '../../components/Autocomplete'
import { ItemPicker } from '../../components/Pickers'
import HomebrewSpellEditor from '../../components/HomebrewSpellEditor'
import HomebrewOptionEditor from '../../components/HomebrewOptionEditor'
import { SpellListAdditions } from '../../components/SpellListEditor'
import { useHomebrewOptions, useLibrary } from '../../state/LibraryContext'
import { DeclinedMark, useDeclined } from './declined'
import { useCharacterRules } from '../../state/useCharacterRules'
import { Field, LoadingState, SearchInput, Segmented, Stepper } from '../../components/ui'

export const STEPS = [
  { id: 'race', label: 'Race' },
  { id: 'class', label: 'Class' },
  { id: 'abilities', label: 'Ability scores' },
  { id: 'background', label: 'Background' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'spells', label: 'Spells' },
  { id: 'details', label: 'Details' },
]

const ALIGNMENTS = ['Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'Neutral', 'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil', 'Unaligned']

/** Whether a step is done, for the step list. */
export function stepDone(step, character, sheet) {
  if (step in sheet.progress) return sheet.progress[step]
  if (step === 'equipment') return character.inventory.length > 0
  if (step === 'spells') return sheet.classes.length > 0 && (sheet.casting.length === 0 || spellCounts(character, sheet).every((x) => x.cantrips.have >= x.cantrips.need && (x.spells.need === null || x.spells.have >= x.spells.need)))
  if (step === 'details') return !!character.details.alignment
  return false
}

/* ---------- small shared pieces ---------- */

/**
 * "Add a background" (race, class…): opens the homebrew editor for that kind, and the new
 * entry is chosen at once (onSaved). Not on the list? Make it here, as with feats.
 * defaults: what the editor starts with (a subrace's race, a subclass's class).
 */
function AddHomebrewOption({ kind, label, title, defaults = null, onSaved }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn btn--gold btn--sm build-add-homebrew" onClick={() => setOpen(true)} title={title}>
        <Plus size={14} /> {label}
      </button>
      <HomebrewOptionEditor kind={kind} open={open} defaults={defaults} onClose={() => setOpen(false)} onSaved={onSaved} />
    </>
  )
}

function OptionCard({ title, meta, selected, onSelect, onDetails, declined = false }) {
  const { dm } = useDeclined()
  return (
    <div className={cx('build-option', selected && 'is-selected', declined && 'is-declined')}>
      <button type="button" className="build-option__pick" onClick={onSelect} aria-pressed={selected}>
        <span className="build-option__title">
          {title}
          {declined && <DeclinedMark />}
        </span>
        {meta && <span className="build-option__meta">{meta}</span>}
        {declined && <span className="build-option__declined">{dm || 'Your DM'} didn’t approve this homebrew</span>}
        {selected && <Check size={16} className="build-option__check" aria-hidden="true" />}
      </button>
      {onDetails && (
        <button type="button" className="btn btn--ghost btn--icon btn--sm build-option__eye" title={`Read about ${title}`} aria-label={`Read about ${title}`} onClick={onDetails}>
          <Eye size={15} />
        </button>
      )}
    </div>
  )
}

/** A choice from the rules ("choose 2 skills"): pills, at most `choose` picked. */
function ChoiceList({ choice, onChange, detailsOf, taken = new Set() }) {
  const { openDetails } = useUi()
  // taken: what the step knows you have; choice.taken: what the rules engine found elsewhere.
  const isTaken = (index) => taken.has(index) || !!choice.taken?.includes(index)
  const need = Math.min(choice.choose, choice.from.length)
  const toggle = (index) => {
    const picks = choice.picks
    if (picks.includes(index)) return onChange(picks.filter((p) => p !== index))
    if (need === 1) return onChange([index])
    if (picks.length >= need) return
    onChange([...picks, index])
  }
  return (
    <div className="build-choice">
      <div className="build-choice__head">
        <span className="build-choice__label">{choice.label}</span>
        {choice.source && choice.source !== choice.label && <span className="build-choice__source">{choice.source}</span>}
        <span className={cx('build-choice__count', choice.picks.length >= need && 'is-done')}>
          {choice.picks.length} of {need}
        </span>
      </div>
      {choice.desc && <p className="build-choice__desc">{choice.desc}</p>}
      {choice.overlaps?.map((o) => (
        <p key={o.index} className="build-choice__overlap">
          <Sparkles size={13} aria-hidden="true" /> {choice.kind === 'language' ? `You already speak ${o.name} (from ${o.source})` : choice.kind === 'spell' ? `You already know ${o.name} from ${o.source}` : `You already have ${o.name} from ${o.source}`}, so choose another from this list.
        </p>
      ))}
      <div className="build-choice__options">
        {choice.from.map((o) => {
          const active = choice.picks.includes(o.index)
          const details = detailsOf?.(o)
          return (
            <span key={o.index} className={cx('build-pill', active && 'is-active', !active && isTaken(o.index) && 'is-taken')}>
              <button type="button" className="build-pill__pick" aria-pressed={active} disabled={!active && isTaken(o.index)} onClick={() => toggle(o.index)} title={!active && isTaken(o.index) ? (choice.kind === 'language' ? 'You already speak this' : choice.kind === 'spell' ? 'You already know this spell' : 'You already have this from elsewhere') : undefined}>
                {shortName(o.name)}
              </button>
              {details && (
                <button type="button" className="build-pill__eye" title={`Read about ${shortName(o.name)}`} aria-label={`Read about ${shortName(o.name)}`} onClick={() => openDetails(details)}>
                  <Eye size={13} />
                </button>
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Lists from other steps that this step's choices overlap (Acolyte gives Insight, which the
 * rogue's list had picked): shown here too, so the player re-picks right where it happened.
 */
/**
 * Picks to store for a list: the new picks plus the overlapping ones still waiting for a
 * replacement. Derive drops overlaps from the list's picks; storing them keeps the overlap known
 * (and its list reopened) until every one has been replaced, not just the first.
 */
const withOverlaps = (ch, picks) => [...picks, ...(ch.overlaps || []).slice(0, Math.max(0, ch.choose - picks.length)).map((o) => o.index)]

function OverlapChoices({ step, sheet, setChoice }) {
  const reopened = Object.values(sheet.choices)
    .flat()
    .filter((ch) => ch.step !== step && ch.overlaps?.some((o) => o.step === step))
  if (!reopened.length) return null
  const languagesOnly = reopened.every((ch) => ch.kind === 'language')
  const taken = new Set(sheet.proficiencies.map((p) => p.index).concat(sheet.skills.filter((s) => s.proficient).map((s) => skillProficiency(s.index)), sheet.languageIndexes))
  return (
    <div className="build-overlaps">
      <h3 className="build-subtitle">{languagesOnly ? 'Overlapping languages' : 'Overlapping proficiencies'}</h3>
      <p className="muted">This gives you {languagesOnly ? 'a language' : 'a proficiency'} you'd already chosen elsewhere. Choose a replacement from the list you picked it from.</p>
      {reopened.map((ch) => (
        <ChoiceList key={ch.id} choice={ch} onChange={(picks) => setChoice(ch.id, withOverlaps(ch, picks))} taken={taken} />
      ))}
    </div>
  )
}

/* ---------- steps ---------- */

function RaceStep({ character, sheet, rules, update, setChoice }) {
  const declined = useDeclined() // homebrew the campaign's DM didn't approve (declined.jsx)
  const { openDetails } = useUi()
  const race = sheet.race
  const raceDetails = (r) => raceText(r, rules)
  const pick = (r) =>
    update((c) => ({
      ...c,
      race: { index: r.index, name: r.name, subrace: r.subraces?.length === 1 && needsSubrace(r) ? { index: r.subraces[0].index, name: r.subraces[0].name } : null },
    }))
  const detailsOf = (o) => {
    const t = rules.traits[o.index]
    return t ? { type: 'text', name: t.name, subtitle: 'Trait', desc: t.desc } : null
  }
  return (
    <div className="build-step">
      <p className="muted">Your race sets your speed, size and languages, and some of your ability scores and proficiencies.</p>
      <div className="build-options">
        {rules.list.races.map((r) => (
          <OptionCard
            key={r.index}
            title={r.name}
            meta={`${bonusText(r.abilityBonuses) || 'Choose your bonuses'} · ${r.speed} ft`}
            selected={race?.index === r.index}
            declined={declined.is(`races:${r.index}`)}
            onSelect={() => pick(r)}
            onDetails={() => openDetails(raceDetails(r))}
          />
        ))}
      </div>
      <AddHomebrewOption kind="races" label="Add a race" title="Make a race in your homebrew and choose it" onSaved={(entry) => pick(entry)} />
      {race && race.subraces.length > 0 && (
        <>
          <h3 className="build-subtitle">Subrace</h3>
          <div className="build-options">
            {!needsSubrace(race) && (
              <OptionCard title={`Plain ${race.name}`} meta="No subrace" selected={!sheet.subrace} onSelect={() => update((c) => ({ ...c, race: { ...c.race, subrace: null } }))} />
            )}
            {race.subraces.map((s) => (
              <OptionCard
                key={s.index}
                title={s.name}
                meta={bonusText(s.abilityBonuses)}
                selected={sheet.subrace?.index === s.index}
                declined={declined.is(`subraces:${s.index}`)}
                onSelect={() => update((c) => ({ ...c, race: { ...c.race, subrace: { index: s.index, name: s.name } } }))}
                onDetails={() =>
                  openDetails(subraceDetails(s, race, rules))
                }
              />
            ))}
          </div>
          <AddHomebrewOption
            kind="subraces"
            label="Add a subrace"
            title={`Make a ${race.name} subrace in your homebrew and choose it`}
            defaults={{ race: race.index }}
            onSaved={(entry) => update((c) => ({ ...c, race: { ...c.race, subrace: { index: entry.index, name: entry.name } } }))}
          />
        </>
      )}
      {sheet.choices.race.length > 0 && <h3 className="build-subtitle">Choices</h3>}
      {sheet.choices.race.map((ch) => (
        <ChoiceList
          key={ch.id}
          choice={ch}
          onChange={(picks) => setChoice(ch.id, withOverlaps(ch, picks))}
          detailsOf={ch.kind === 'spell' ? (o) => ({ type: 'spell', index: o.index, name: o.name }) : ch.kind === 'trait' ? detailsOf : null}
          taken={ch.kind === 'spell' ? new Set((character.spells.list || []).map((s) => s.index)) : new Set(sheet.proficiencies.map((p) => p.index).concat(sheet.skills.filter((s) => s.proficient).map((s) => skillProficiency(s.index)), sheet.languageIndexes))}
        />
      ))}
      <OverlapChoices step="race" sheet={sheet} setChoice={setChoice} />
      {race && (
        <>
          <h3 className="build-subtitle">Traits</h3>
          <ul className="build-traits">
            {sheet.features
              .filter((f) => f.kind === 'trait')
              .map((t) => (
                <li key={t.index}>
                  <button type="button" className="open-target" onClick={() => openDetails({ type: 'text', name: t.name, subtitle: t.source, desc: t.desc })}>
                    <span className="grow">
                      <span className="open-target__title">{t.name}</span>
                      <span className="open-target__meta">{t.source}</span>
                    </span>
                    <Eye size={15} className="open-target__eye" aria-hidden="true" />
                  </button>
                </li>
              ))}
          </ul>
        </>
      )}
      {character.race && !race && <p className="muted">“{character.race.name}” isn’t in the rules any more. Pick a race above.</p>}
    </div>
  )
}

function HitPointRolls({ character, entry, update, first }) {
  const { roll } = useUi()
  const die = entry.def.hitDie
  const levels = Array.from({ length: entry.level }, (_, i) => i + 1).filter((lv) => !(first && lv === 1))
  if (!levels.length) return null
  const setRoll = (lv, value) =>
    update((c) => {
      const rolls = { ...c.hp.rolls }
      if (value === '' || value === null) delete rolls[`${entry.index}:${lv}`]
      else rolls[`${entry.index}:${lv}`] = Math.max(1, Math.min(die, Number(value) || 1))
      return { ...c, hp: { ...c.hp, rolls } }
    })
  return (
    <div className="build-hp">
      <span className="build-choice__label">Hit points gained</span>
      <span className="muted build-hp__hint">
        Blank uses the average ({averageHp(die)}). Rolled a d{die}? Type it in.
      </span>
      <div className="build-hp__levels">
        {levels.map((lv) => (
          <label key={lv} className="build-hp__level">
            <span>Lv {lv}</span>
            <input
              className="input"
              inputMode="numeric"
              placeholder={String(averageHp(die))}
              value={character.hp.rolls[`${entry.index}:${lv}`] ?? ''}
              onChange={(e) => setRoll(lv, e.target.value.replace(/\D/g, ''))}
            />
            <button type="button" className="btn btn--ghost btn--icon btn--sm" title={`Roll a d${die}`} aria-label={`Roll a d${die} for level ${lv}`} onClick={() => setRoll(lv, roll(`1d${die}`, `${entry.def.name} ${lv} hit points`)?.total ?? '')}>
              <Dices size={14} />
            </button>
          </label>
        ))}
      </div>
    </div>
  )
}

function ClassStep({ character, sheet, rules, update, setChoice }) {
  const declined = useDeclined() // homebrew the campaign's DM didn't approve (declined.jsx)
  const { openDetails, confirm } = useUi()
  const [adding, setAdding] = useState(character.classes.length === 0)
  const setClass = (i, patch) => update((c) => ({ ...c, classes: c.classes.map((k, j) => (j === i ? { ...k, ...patch } : k)) }))
  const addClass = (k) => {
    update((c) => ({ ...c, classes: [...c.classes, { index: k.index, name: k.name, level: 1, subclass: null }] }))
    setAdding(false)
  }
  const removeClass = async (i) => {
    const k = character.classes[i]
    if (!(await confirm({ title: `Remove ${k.name}?`, message: 'Its levels, subclass and the choices you made for it are taken off this character.', confirmLabel: 'Remove class', tone: 'danger' }))) return
    update((c) => ({ ...c, classes: c.classes.filter((_, j) => j !== i) }))
  }
  const totalLevel = sheet.level
  const used = new Set(character.classes.map((k) => k.index))
  const prereqNote = (k) => {
    const mc = k.multiclass
    if (!character.classes.length || !mc) return ''
    const meets = (p) => (sheet.abilities[p.ability].score ?? 0) >= p.minimum
    const all = mc.prerequisites.every(meets)
    const any = !mc.prerequisiteAny.length || mc.prerequisiteAny.some(meets)
    if (all && any) return ''
    const parts = [...mc.prerequisites.map((p) => `${p.ability.toUpperCase()} ${p.minimum}`), ...(mc.prerequisiteAny.length ? [mc.prerequisiteAny.map((p) => `${p.ability.toUpperCase()} ${p.minimum}`).join(' or ')] : [])]
    return `Needs ${parts.join(' and ')} to multiclass`
  }
  const taken = new Set(sheet.proficiencies.map((p) => p.index).concat(sheet.skills.filter((s) => s.proficient).map((s) => skillProficiency(s.index))))

  return (
    <div className="build-step">
      <p className="muted">Your class decides your hit points, saving throws, skills and most of what you can do. Add a second class to multiclass.</p>
      <OverlapChoices step="class" sheet={sheet} setChoice={setChoice} />
      {sheet.classes.map((entry, i) => {
        const k = entry.def
        const reached = k.subclassLevel && entry.level >= k.subclassLevel
        const sub = reached && k.subclasses.length > 0
        const chosenSub = sheet.classes[i]?.subclass
        return (
          <section key={entry.index} className="build-class card card--pad">
            <header className="build-class__head">
              <button type="button" className="open-target build-class__name" onClick={() => openDetails(classDetails(k, rules))}>
                <span className="grow">
                  <span className="open-target__title">{k.name}</span>
                  <span className="open-target__meta">
                    d{k.hitDie} hit die{i === 0 ? ' · starting class' : ''}
                  </span>
                </span>
                <Eye size={15} className="open-target__eye" aria-hidden="true" />
              </button>
              <Field label="Level">
                <Stepper value={entry.level} min={1} max={MAX_LEVEL - (totalLevel - entry.level)} onChange={(level) => setClass(i, { level })} label={`${k.name} level`} />
              </Field>
              <button type="button" className="btn btn--ghost btn--icon" title={`Remove ${k.name}`} aria-label={`Remove ${k.name}`} onClick={() => removeClass(i)}>
                <Trash2 size={16} />
              </button>
            </header>
            {sub && (
              <div className="build-choice build-class__sub">
                <div className="build-choice__head">
                  <span className="build-choice__label">{k.subclassFlavor}</span>
                  <span className={cx('build-choice__count', chosenSub && 'is-done')}>{chosenSub ? 1 : 0} of 1</span>
                </div>
                <p className="build-choice__desc">
                  At level {k.subclassLevel}, a {k.name.toLowerCase()} chooses a {k.subclassFlavor.toLowerCase()}, which grants features at later levels too.{sheet.classes[i]?.subclassAuto && ' There is only one to choose from, so it is chosen for you.'}
                </p>
                <div className="build-options build-options--compact">
                  {k.subclasses.map((s) => (
                    <OptionCard
                      key={s.index}
                      title={s.name}
                      selected={chosenSub?.index === s.index}
                      declined={declined.is(`subclasses:${s.index}`)}
                      onSelect={() => setClass(i, { subclass: { index: s.index, name: s.name } })}
                      onDetails={() => openDetails(subclassDetails(s, k, rules))}
                    />
                  ))}
                </div>
                <AddHomebrewOption
                  kind="subclasses"
                  label={`Add a ${k.subclassFlavor.toLowerCase()}`}
                  title={`Make a ${k.name} ${k.subclassFlavor.toLowerCase()} in your homebrew and choose it`}
                  defaults={{ class: k.index }}
                  onSaved={(entry) => setClass(i, { subclass: { index: entry.index, name: entry.name } })}
                />
              </div>
            )}
            {!reached && k.subclassLevel && <p className="muted">You choose your {k.subclassFlavor.toLowerCase()} at level {k.subclassLevel}.</p>}
            {reached && !sub && (
              <div className="build-choice build-class__sub">
                <p className="muted">{k.name} has no {k.subclassFlavor.toLowerCase()} to choose yet.</p>
                <AddHomebrewOption
                  kind="subclasses"
                  label={`Add a ${k.subclassFlavor.toLowerCase()}`}
                  title={`Make a ${k.name} ${k.subclassFlavor.toLowerCase()} in your homebrew and choose it`}
                  defaults={{ class: k.index }}
                  onSaved={(entry) => setClass(i, { subclass: { index: entry.index, name: entry.name } })}
                />
              </div>
            )}
            {sheet.choices.class
              .filter((ch) => ch.owner === entry.index)
              .map((ch) => (
                <ChoiceList
                  key={ch.id}
                  choice={ch}
                  onChange={(picks) => setChoice(ch.id, withOverlaps(ch, picks))}
                  taken={ch.kind === 'expertise' ? new Set() : taken}
                  detailsOf={ch.kind === 'feature' ? (o) => (rules.features[o.index] ? { type: 'text', name: rules.features[o.index].name, subtitle: k.name, desc: rules.features[o.index].desc } : null) : null}
                />
              ))}
            <HitPointRolls character={character} entry={entry} update={update} first={i === 0} />
          </section>
        )
      })}

      {!adding && character.classes.length > 0 && totalLevel < MAX_LEVEL && (
        <button type="button" className="btn btn--subtle" onClick={() => setAdding(true)}>
          <Plus size={16} /> Add another class (multiclass)
        </button>
      )}
      {adding && (
        <>
          {character.classes.length > 0 && <h3 className="build-subtitle">Add a class</h3>}
          <div className="build-options">
            {rules.list.classes
              .filter((k) => !used.has(k.index))
              .map((k) => (
                <OptionCard
                  key={k.index}
                  title={k.name}
                  meta={prereqNote(k) || `d${k.hitDie} · ${k.savingThrows.map((a) => a.toUpperCase()).join(' & ')} saves${k.spellcasting ? ' · spells' : ''}`}
                  selected={false}
                  declined={declined.is(`classes:${k.index}`)}
                  onSelect={() => addClass(k)}
                  onDetails={() => openDetails(classDetails(k, rules))}
                />
              ))}
          </div>
          <AddHomebrewOption kind="classes" label="Add a class" title="Make a class in your homebrew and take it" onSaved={(entry) => addClass(entry)} />
          {character.classes.length > 0 && (
            <button type="button" className="btn btn--ghost" onClick={() => setAdding(false)}>
              Cancel
            </button>
          )}
        </>
      )}
    </div>
  )
}

function AbilitiesStep({ character, sheet, rules, update, setChoice }) {
  const { roll } = useUi()
  const method = character.abilities.method
  const base = character.abilities.base
  const setBase = (a, value) => update((c) => ({ ...c, abilities: { ...c.abilities, base: { ...c.abilities.base, [a]: value } } }))
  const setMethod = (m) =>
    update((c) => ({
      ...c,
      abilities: {
        method: m,
        // Point buy starts everything at 8; switching keeps typed or rolled numbers.
        base: m === 'pointbuy' ? Object.fromEntries(ABILITIES.map((a) => [a, POINT_BUY_COST[c.abilities.base[a]] !== undefined ? c.abilities.base[a] : 8])) : m === 'standard' ? Object.fromEntries(ABILITIES.map((a) => [a, STANDARD_ARRAY.includes(c.abilities.base[a]) ? c.abilities.base[a] : null])) : c.abilities.base,
      },
    }))
  const spent = ABILITIES.reduce((sum, a) => sum + (POINT_BUY_COST[base[a]] ?? 0), 0)
  const usedStandard = (a) => ABILITIES.filter((b) => b !== a).map((b) => base[b])
  const rollAll = () => {
    const next = {}
    for (const a of ABILITIES) next[a] = roll('4d6kh3', ABILITY_NAMES[a], { silent: true })?.total ?? null
    update((c) => ({ ...c, abilities: { ...c.abilities, base: next } }))
  }

  return (
    <div className="build-step">
      <Segmented
        label="How you set ability scores"
        value={method}
        onChange={setMethod}
        options={[
          { value: 'standard', label: 'Standard array' },
          { value: 'pointbuy', label: 'Point buy' },
          { value: 'rolled', label: 'Rolled' },
          { value: 'manual', label: 'Type them in' },
        ]}
      />
      <p className="muted">
        {method === 'standard' && 'Give each ability one of 15, 14, 13, 12, 10 and 8.'}
        {method === 'pointbuy' && `Spend ${POINT_BUY_BUDGET} points: every score starts at 8 and can go up to 15.`}
        {method === 'rolled' && 'Roll 4d6 for each ability and add up the highest three. Type in what you rolled, or let the app roll.'}
        {method === 'manual' && 'Type in any scores, for example ones your DM gave you.'}
      </p>
      {method === 'pointbuy' && (
        <p className={cx('build-points', spent > POINT_BUY_BUDGET && 'is-over')}>
          {POINT_BUY_BUDGET - spent} of {POINT_BUY_BUDGET} points left
        </p>
      )}
      {method === 'rolled' && (
        <button type="button" className="btn btn--subtle build-roll" onClick={rollAll}>
          <Dices size={16} /> Roll 4d6 (drop the lowest) for each
        </button>
      )}
      <div className="ability-table" role="table" aria-label="Ability scores">
        <div className="ability-table__row ability-table__row--head" role="row">
          <span role="columnheader">Ability</span>
          <span role="columnheader">Base</span>
          <span role="columnheader">Race</span>
          <span role="columnheader">Improvements</span>
          <span role="columnheader">Score</span>
        </div>
        {ABILITIES.map((a) => {
          const ab = sheet.abilities[a]
          return (
            <div key={a} className="ability-table__row" role="row">
              <span className="ability-table__name" role="cell">
                {ABILITY_NAMES[a]}
              </span>
              <span role="cell">
                {method === 'standard' && (
                  <Autocomplete
                    label={`${ABILITY_NAMES[a]} score`}
                    value={base[a] ?? ''}
                    placeholder="—"
                    options={STANDARD_ARRAY.filter((n) => !usedStandard(a).includes(n) || n === base[a]).map((n) => ({ value: n, label: String(n) }))}
                    onChange={(v) => setBase(a, v === '' ? null : Number(v))}
                  />
                )}
                {method === 'pointbuy' && (
                  <span className="ability-table__buy">
                    <button type="button" className="btn btn--subtle btn--icon btn--sm" aria-label={`Lower ${ABILITY_NAMES[a]}`} disabled={(base[a] ?? 8) <= 8} onClick={() => setBase(a, (base[a] ?? 8) - 1)}>
                      <Minus size={14} />
                    </button>
                    <strong>{base[a] ?? 8}</strong>
                    <button
                      type="button"
                      className="btn btn--subtle btn--icon btn--sm"
                      aria-label={`Raise ${ABILITY_NAMES[a]}`}
                      disabled={(base[a] ?? 8) >= 15 || spent - POINT_BUY_COST[base[a] ?? 8] + POINT_BUY_COST[(base[a] ?? 8) + 1] > POINT_BUY_BUDGET}
                      onClick={() => setBase(a, (base[a] ?? 8) + 1)}
                    >
                      <Plus size={14} />
                    </button>
                  </span>
                )}
                {(method === 'rolled' || method === 'manual') && (
                  <input
                    className="input ability-table__input"
                    inputMode="numeric"
                    aria-label={`${ABILITY_NAMES[a]} score`}
                    value={base[a] ?? ''}
                    placeholder="—"
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, '').slice(0, 2)
                      setBase(a, v === '' ? null : Math.min(method === 'rolled' ? 18 : 30, Number(v)))
                    }}
                  />
                )}
              </span>
              <span role="cell" className="ability-table__bonus">
                {ab.racial ? signed(ab.racial) : '—'}
              </span>
              <span role="cell" className="ability-table__bonus">
                {ab.improvement ? signed(ab.improvement) : '—'}
              </span>
              <span role="cell" className="ability-table__score">
                {ab.score ?? '—'}
                {ab.score !== null && <span className="ability-table__mod">{signed(ab.mod)}</span>}
              </span>
            </div>
          )
        })}
      </div>

      {sheet.choices.abilities
        .filter((ch) => ch.kind === 'ability' && !ch.asiId)
        .map((ch) => (
          <ChoiceList key={ch.id} choice={ch} onChange={(picks) => setChoice(ch.id, withOverlaps(ch, picks))} />
        ))}
      {sheet.choices.abilities
        .filter((ch) => ch.kind === 'asi')
        .map((ch) => (
          <AsiChoice key={ch.id} choice={ch} rules={rules} sheet={sheet} onChange={(v) => setChoice(ch.id, v)} setChoice={setChoice} />
        ))}
    </div>
  )
}

/**
 * Feats from somewhere other than an Ability Score Improvement: a variant human's feat, one
 * the DM hands out. Each works like a feat taken at an improvement (its effects apply, and
 * the choices it needs are asked under it).
 */
function ExtraFeats({ character, sheet, rules, update, setChoice, standalone = false }) {
  const declined = useDeclined() // homebrew the campaign's DM didn't approve (declined.jsx)
  const { openDetails } = useUi()
  const [newFeat, setNewFeat] = useState(false)
  const list = character.extraFeats || []
  const setList = (fn) => update((c) => ({ ...c, extraFeats: fn(c.extraFeats || []) }))
  const add = (feat) => feat && setList((l) => [...l, { id: uid(), index: feat.index, name: feat.name, source: '' }])
  const taken = new Set([...sheet.choices.abilities.filter((ch) => ch.kind === 'asi' && ch.value?.feat).map((ch) => ch.value.feat), ...list.map((f) => f.index)])
  return (
    <section className="build-extra-feats">
      {standalone ? (
        <div className="build-dm-note">
          <Info size={16} aria-hidden="true" />
          <span>Check with your DM before adding a feat that doesn’t come from levelling up. Feats from an Ability Score Improvement are chosen when you level up.</span>
        </div>
      ) : (
        <h3 className="build-subtitle">Other feats</h3>
      )}
      <p className="muted">Feats from somewhere other than an Ability Score Improvement: a variant human’s feat, or one your DM gives you.</p>
      {list.map((f) => {
        const def = rules.feats[f.index]
        return (
          <div key={f.id} className="build-choice">
            <div className="build-extra-feat__head">
              <button type="button" className="open-target grow" onClick={() => def && openDetails(featDetails(def))} disabled={!def}>
                <span className="grow">
                  <span className="open-target__title">{def?.name || f.name}</span>
                  <span className="open-target__meta">{def ? (def.homebrew ? 'Homebrew feat' : 'Feat') : 'This feat is no longer in your rules'}</span>
                </span>
                {def && <Eye size={15} className="open-target__eye" aria-hidden="true" />}
              </button>
              <input className="input build-extra-feat__source" value={f.source || ''} placeholder="Where from? e.g. Variant human" aria-label={`Where ${f.name} came from`} onChange={(e) => setList((l) => l.map((x) => (x.id === f.id ? { ...x, source: e.target.value } : x)))} />
              <button type="button" className="btn btn--ghost btn--icon" title={`Remove ${f.name}`} aria-label={`Remove ${f.name}`} onClick={() => setList((l) => l.filter((x) => x.id !== f.id))}>
                <Trash2 size={16} />
              </button>
            </div>
            {def && <FeatEffects feat={def} choice={{ id: `extra-feat:${f.id}` }} sheet={sheet} setChoice={setChoice} />}
          </div>
        )
      })}
      <div className="build-asi">
        <Field label="Add a feat">
          <Autocomplete label="Add a feat" value="" placeholder="Choose a feat" options={rules.list.feats.filter((f) => !taken.has(f.index)).map((f) => ({ value: f.index, label: f.name, ...(declined.is(`feats:${f.index}`) && { meta: `Not approved by ${declined.dm || 'your DM'}` }) }))} onChange={(index) => add(rules.feats[index])} />
        </Field>
        <button type="button" className="btn btn--gold btn--sm" onClick={() => setNewFeat(true)} title="Add a feat to your homebrew and give it to this character">
          <Plus size={14} /> Add a new feat
        </button>
      </div>
      <HomebrewOptionEditor kind="feats" open={newFeat} onClose={() => setNewFeat(false)} onSaved={(entry) => add(entry)} />
    </section>
  )
}

/** Only the Ability Score Improvements (level up asks these without the scores' method and table). */
function AsiStep({ sheet, rules, setChoice }) {
  const list = sheet.choices.abilities.filter((ch) => ch.kind === 'asi')
  // The open ones first (the one this level brought), then the ones already made.
  const sorted = [...list.filter((ch) => !asiDone(ch.value)), ...list.filter((ch) => asiDone(ch.value))]
  return (
    <div className="build-step">
      {sorted.map((ch) => (
        <AsiChoice key={ch.id} choice={ch} rules={rules} sheet={sheet} onChange={(v) => setChoice(ch.id, v)} setChoice={setChoice} />
      ))}
    </div>
  )
}

/** One Ability Score Improvement: +2 to one score, +1 to two, or a feat. */
function AsiChoice({ choice, rules, sheet, onChange, setChoice }) {
  const declined = useDeclined() // homebrew the campaign's DM didn't approve (declined.jsx)
  const { openDetails } = useUi()
  const v = choice.value || {}
  // Nothing chosen yet: ask first (raise scores or take a feat). Raising scores with nothing
  // picked yet stores nothing, so that choice is kept here until a score is picked.
  const [asked, setAsked] = useState(null)
  const [newFeat, setNewFeat] = useState(false) // the homebrew feat editor, opened from here
  const mode = v.feat !== undefined ? 'feat' : v.scores ? 'scores' : asked
  // Pick one score for +2, or two for +1 each; never above 20 (a 19 picked alone gets +1,
  // and the improvement stays open until a second score is picked).
  const picked = Object.keys(v.scores || {})
  const before = (a) => (sheet.abilities[a].score ?? 0) - (Number(v.scores?.[a]) || 0)
  const setPicked = (list) => {
    if (!list.length) return onChange(null)
    const each = list.length === 1 ? 2 : 1
    onChange({ scores: Object.fromEntries(list.map((a) => [a, Math.max(0, Math.min(each, 20 - before(a)))])) })
  }
  const togglePick = (a) => setPicked(picked.includes(a) ? picked.filter((x) => x !== a) : picked.length >= 2 ? [picked[1], a] : [...picked, a])
  // A feat can only be taken once: hide ones taken at another Ability Score Improvement.
  const featsElsewhere = new Set([...sheet.choices.abilities.filter((ch) => ch.kind === 'asi' && ch.id !== choice.id && ch.value?.feat).map((ch) => ch.value.feat), ...sheet.featsTaken.filter((t) => t.at.startsWith('extra-feat:')).map((t) => t.index)])
  return (
    <div className="build-choice">
      <div className="build-choice__head">
        <span className="build-choice__label">{choice.label}</span>
        <span className={cx('build-choice__count', asiDone(choice.value) && 'is-done')}>{asiDone(choice.value) ? 'Done' : 'To do'}</span>
      </div>
      {choice.overlaps?.map((o) => (
        <p key={o.index} className="build-choice__overlap">
          <Sparkles size={13} aria-hidden="true" /> You already took {o.name} at {o.source}, so choose something else here.
        </p>
      ))}
      {!mode && (
        <>
          <p className="build-choice__desc">Do you want to increase your ability scores, or gain a feat instead?</p>
          <div className="build-options build-options--compact">
            <OptionCard title="Increase ability scores" meta="+2 to one score, or +1 to two (up to 20)" selected={false} onSelect={() => setAsked('scores')} />
            <OptionCard title="Gain a feat" meta={`${rules.list.feats.length} to choose from`} selected={false} onSelect={() => { setAsked('feat'); onChange({ feat: '' }) }} />
          </div>
        </>
      )}
      {mode && (
        <Segmented
          size="sm"
          label={choice.label}
          value={mode}
          onChange={(m) => {
            setAsked(m)
            onChange(m === 'feat' ? { feat: '' } : null)
          }}
          options={[
            { value: 'scores', label: 'Increase ability scores' },
            { value: 'feat', label: 'Gain a feat' },
          ]}
        />
      )}
      {!mode ? null : mode === 'scores' ? (
        <>
          <p className="build-choice__desc">Pick one score to raise it by 2, or two scores to raise each by 1. A score can’t go above 20.</p>
          <div className="build-asi-scores">
            {ABILITIES.map((a) => {
              const on = picked.includes(a)
              const was = before(a)
              const up = Number(v.scores?.[a]) || 0
              const full = !on && was >= 20
              return (
                <button key={a} type="button" className={cx('build-asi-score', on && 'is-active')} aria-pressed={on} disabled={full} title={full ? `${ABILITY_NAMES[a]} is already 20` : undefined} onClick={() => togglePick(a)}>
                  <span className="build-asi-score__name">{ABILITY_NAMES[a]}</span>
                  <span className="build-asi-score__value">
                    {was}
                    {on && up > 0 && (
                      <>
                        {' '}→ <strong>{was + up}</strong> <span className="build-asi-score__up">+{up}</span>
                      </>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
          {picked.length === 1 && !asiDone(choice.value) && <p className="build-choice__desc">{ABILITY_NAMES[picked[0]]} can only go up by 1 more, so pick a second score for the other +1.</p>}
        </>
      ) : (
        <div className="build-asi">
          <Field label="Feat">
            <Autocomplete label="Feat" value={v.feat || ''} placeholder="Choose a feat" options={rules.list.feats.filter((f) => f.index === v.feat || !featsElsewhere.has(f.index)).map((f) => ({ value: f.index, label: f.name, ...(declined.is(`feats:${f.index}`) && { meta: `Not approved by ${declined.dm || 'your DM'}` }) }))} onChange={(feat) => onChange({ feat })} />
          </Field>
          {v.feat && rules.feats[v.feat] && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => openDetails(featDetails(rules.feats[v.feat]))}>
              <Eye size={14} /> Read it
            </button>
          )}
          {/* Not on the list? Make it here: it joins your homebrew feats and is taken at once. */}
          <button type="button" className="btn btn--gold btn--sm" onClick={() => setNewFeat(true)} title="Add a feat to your homebrew and take it here">
            <Plus size={14} /> Add a new feat
          </button>
        </div>
      )}
      {mode === 'feat' && v.feat && rules.feats[v.feat] && <FeatEffects feat={rules.feats[v.feat]} choice={choice} sheet={sheet} setChoice={setChoice} />}
      <HomebrewOptionEditor kind="feats" open={newFeat} onClose={() => setNewFeat(false)} onSaved={(entry) => onChange({ feat: entry.index })} />
    </div>
  )
}

/** What a taken feat does (read from its text), and the choices it asks for (an ability, skills, languages). */
function FeatEffects({ feat, choice, sheet, setChoice }) {
  const fx = featEffects(feat)
  const spells = useSpellList().data || []
  // A spell choice names its class list and level; the options come from the spell list here.
  const scoreLabel = (o, picked) => {
    const score = sheet.abilities[o.index]?.score
    if (score === null || score === undefined) return o.name
    return picked ? `${o.name} (${score - (o.bonus || 1)} → ${score})` : `${o.name} (${score})`
  }
  const asks = sheet.choices.abilities
    .filter((ch) => ch.asiId === choice.id)
    // Ability options show the current score ("Strength 14", or "Strength 14 → 15" once picked: the score already includes it)
    .map((ch) => (ch.kind === 'ability' ? { ...ch, from: ch.from.map((o) => ({ ...o, name: scoreLabel(o, ch.picks.includes(o.index)) })) } : ch))
    .map((ch) => (ch.spellFrom ? { ...ch, from: spells.filter((sp) => sp.level === ch.spellFrom.level && (sp.classes || []).includes(ch.spellFrom.class)).map((sp) => ({ index: sp.index, name: sp.name, level: sp.level })) } : ch))
  const taken = new Set(sheet.proficiencies.map((p) => p.index).concat(sheet.skills.filter((s) => s.proficient).map((s) => skillProficiency(s.index)), sheet.languageIndexes))
  return (
    <div className="build-feat-fx">
      <p className="build-feat-fx__summary">
        <Sparkles size={13} aria-hidden="true" />
        {fx.summary.length ? (
          <span>
            <strong>Applied to your sheet:</strong> {fx.summary.join(' · ')}
          </span>
        ) : (
          <span>Nothing on this feat changes your sheet’s numbers. Its text is listed with your features.</span>
        )}
      </p>
      {asks.map((ch) => (
        <ChoiceList key={ch.id} choice={ch} onChange={(picks) => setChoice(ch.id, ch.kind === 'ability' ? picks : withOverlaps(ch, picks))} taken={ch.kind === 'ability' ? new Set() : ch.kind === 'expertise' ? new Set(sheet.skills.filter((s) => s.expert).map((s) => skillProficiency(s.index))) : ch.kind === 'spell' ? new Set(sheet.knownSpells || []) : taken} />
      ))}
    </div>
  )
}

function BackgroundStep({ character, sheet, rules, update, setChoice }) {
  const declined = useDeclined() // homebrew the campaign's DM didn't approve (declined.jsx)
  const { openDetails } = useUi()
  const bg = character.background
  const choose = (b) => update((c) => ({ ...c, background: { index: b.index, name: b.name } }))
  const setCustom = (patch) => update((c) => ({ ...c, background: { ...c.background, ...patch } }))
  return (
    <div className="build-step">
      <p className="muted">Your background is where you came from: it gives skills, languages or tools, some equipment and a feature. The rules let you make your own, too.</p>
      <div className="build-options">
        {rules.list.backgrounds.map((b) => (
          <OptionCard
            key={b.index}
            title={b.name}
            meta={b.proficiencies.map((p) => shortName(p.name)).join(', ')}
            selected={bg?.index === b.index}
            declined={declined.is(`backgrounds:${b.index}`)}
            onSelect={() => choose(b)}
            onDetails={() => openDetails(backgroundDetails(b))}
          />
        ))}
        <OptionCard title="Your own background" meta="Any two skills and two languages" selected={bg?.index === CUSTOM_BACKGROUND} onSelect={() => update((c) => ({ ...c, background: { index: CUSTOM_BACKGROUND, name: '', feature: '', featureDesc: '' } }))} />
      </div>
      <AddHomebrewOption kind="backgrounds" label="Add a background" title="Make a background in your homebrew and choose it" onSaved={(entry) => choose(entry)} />
      {bg?.index === CUSTOM_BACKGROUND && (
        <div className="build-grid">
          <Field label="Background name">
            <input className="input" value={bg.name || ''} placeholder="e.g. Shipwright" onChange={(e) => setCustom({ name: e.target.value })} />
          </Field>
          <Field label="Feature name" hint="Pick one from another background, or agree one with your DM">
            <input className="input" value={bg.feature || ''} placeholder="e.g. Ship’s Passage" onChange={(e) => setCustom({ feature: e.target.value })} />
          </Field>
          <Field label="What the feature does" className="build-grid__wide">
            <textarea className="input textarea" rows={3} value={bg.featureDesc || ''} onChange={(e) => setCustom({ featureDesc: e.target.value })} />
          </Field>
        </div>
      )}
      {sheet.choices.background.map((ch) => (
        <ChoiceList key={ch.id} choice={ch} onChange={(picks) => setChoice(ch.id, withOverlaps(ch, picks))} taken={new Set(sheet.skills.filter((s) => s.proficient).map((s) => skillProficiency(s.index)).concat(sheet.languageIndexes))} />
      ))}
      <OverlapChoices step="background" sheet={sheet} setChoice={setChoice} />
      <p className="muted">Personality traits, ideals, bonds and flaws are in Details.</p>
    </div>
  )
}

/* ---------- equipment ---------- */

/** Every starting-equipment choice from the class (first class only) and background. */
function equipmentChoicesOf(sheet) {
  const first = sheet.classes[0]
  const bg = sheet.background && !sheet.background.custom ? sheet.background : null
  // Each entry and choice says where it comes from: "Wizard" or "Acolyte background".
  const classFrom = first ? first.def.name : ''
  const bgFrom = bg ? `${bg.name} background` : ''
  const fixed = [...(first?.def.equipment || []).map((e) => ({ ...e, from: classFrom })), ...(bg?.equipment || []).map((e) => ({ ...e, from: bgFrom }))]
  const choices = [...(first?.def.equipmentChoices || []).map((c) => ({ ...c, from: classFrom })), ...(bg?.equipmentChoices || []).map((c) => ({ ...c, from: bgFrom }))]
  return { fixed, choices }
}

/** The items a set of equipment picks adds up to: [{ index, name, count }]. */
function kitOf(character, sheet) {
  const { fixed, choices } = equipmentChoicesOf(sheet)
  const items = [...fixed]
  for (const ch of choices) {
    const pick = character.choices[`equip:${ch.id}`] || {}
    const option = ch.options[pick.option ?? 0]
    if (!option) continue
    option.forEach((entry, j) => {
      if (entry.pick) {
        for (const index of pick.picks?.[j] || []) {
          const o = entry.pick.from.find((x) => x.index === index)
          if (o) items.push({ index: o.index, name: o.name, count: 1 })
        }
      } else items.push(entry)
    })
  }
  return items
}

/**
 * Starting wealth by class (Player's Handbook, chapter 5): [d4s to roll, multiplier] in gp.
 * Buying gear with it replaces both the class and the background equipment. Classes not listed
 * (homebrew) just type in their gold.
 */
const STARTING_WEALTH = {
  barbarian: [2, 10], bard: [5, 10], cleric: [5, 10], druid: [2, 10], fighter: [5, 10], monk: [5, 1],
  paladin: [5, 10], ranger: [5, 10], rogue: [4, 10], sorcerer: [3, 10], warlock: [4, 10], wizard: [4, 10],
}
const wealthText = ([n, times]) => `${n}d4${times > 1 ? ` × ${times}` : ''} gp`
const gpText = (gp) => `${Math.round(gp * 100) / 100} gp`
/** Gold as coins: 12.37 gp -> { gp: 12, sp: 3, cp: 7 }. */
const gpToCoins = (gp) => {
  const cp = Math.max(0, Math.round(gp * 100))
  return { gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 }
}

/** An equipment pack (Explorer's Pack…): its contents are shown with it. */
const isPack = (entry) => !entry.pick && /-pack$/.test(entry.index || '')

/** "Includes: backpack, bedroll, 10 × torch…", with the pack's name opening its details. */
function PackContents({ entry, named = true }) {
  const { openDetails } = useUi()
  const { data, loading } = useAsync(() => getItemDetail({ source: 'mundane', index: entry.index }), [entry.index])
  const contents = data?.contents || []
  return (
    <span className="build-pack">
      <button
        type="button"
        className={cx('build-pack__name', !named && 'build-pack__name--icon')}
        aria-label={named ? undefined : `Read about ${entry.name}`}
        title={`Read about ${entry.name}`}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          openDetails({ type: 'item', source: 'mundane', index: entry.index, name: entry.name })
        }}
      >
        {named && entry.name} <Eye size={12} aria-hidden="true" />
      </button>
      <span className="build-pack__contents">
        {loading ? 'Loading what’s inside…' : contents.length ? `Includes ${contents.map((c) => `${c.quantity > 1 ? `${c.quantity} × ` : ''}${c.item.name}`).join(', ')}.` : ''}
      </span>
    </span>
  )
}

const optionLabel = (option) => option.map((e) => (e.pick ? e.pick.label : `${e.count > 1 ? `${e.count} × ` : ''}${e.name}`)).join(', ')

function EquipmentStep({ character, sheet, update, setChoice }) {
  const { confirm, toast, openDetails, roll } = useUi()
  const { library } = useLibrary() // homebrew items, the player's own and their DMs' shared ones
  const items = useAsync(getItemList, [])
  const mode = character.choices['equip:mode'] === 'custom' ? 'custom' : 'class'
  const gold = character.choices['equip:gold'] ?? null
  const wealth = STARTING_WEALTH[sheet.classes[0]?.index]
  const spent = character.inventory.reduce((sum, it) => sum + (it.costGp || 0) * (it.count || 0), 0)
  const left = gold === null ? null : gold - spent
  const unpriced = character.inventory.filter((it) => it.costGp == null).length

  const setMode = async (next) => {
    if (next === mode) return
    if (next === 'custom' && character.inventory.length && !(await confirm({ title: 'Buy your own gear?', message: 'Instead of the class and background equipment, you get gold to buy gear with. Your inventory is emptied so you can start shopping.', confirmLabel: 'Empty and switch' }))) return
    update((c) => ({ ...c, inventory: next === 'custom' ? [] : c.inventory, choices: { ...c.choices, 'equip:mode': next } }))
  }
  const setGold = (value) => setChoice('equip:gold', value)
  const rollGold = (anchor) => {
    const r = roll(`${wealth[0]}d4`, 'Starting gold', { anchor })
    if (r) setGold(r.total * wealth[1])
  }
  const putInPurse = () => {
    update((c) => ({ ...c, coins: { ...c.coins, ...gpToCoins(left) } }))
    toast(`${gpText(left)} put in your purse`, { tone: 'success' })
  }
  const { choices, fixed } = equipmentChoicesOf(sheet)
  const byIndex = useMemo(() => new Map((items.data || []).filter((i) => i.source !== 'magic').map((i) => [i.index, i])), [items.data])

  const applyKit = async () => {
    if (character.inventory.length && !(await confirm({ title: 'Replace your inventory?', message: 'Your inventory is swapped for this starting kit. Coins are kept.', confirmLabel: 'Use the kit' }))) return
    const next = kitOf(character, sheet).map((e) => {
      const summary = byIndex.get(e.index) || { index: e.index, name: e.name, source: 'mundane' }
      const entry = inventoryItem(summary, e.count, uid())
      return { ...entry, equipped: !!(entry.armor || entry.damage) }
    })
    update((c) => ({ ...c, inventory: next }))
    toast('Starting equipment added to your inventory', { tone: 'success' })
  }
  const addItem = (item) => update((c) => ({ ...c, inventory: [...c.inventory, inventoryItem(item, 1, uid())] }))
  const setItem = (id, patch) => update((c) => ({ ...c, inventory: c.inventory.map((it) => (it.id === id ? { ...it, ...patch } : it)) }))
  const removeItem = (id) => update((c) => ({ ...c, inventory: c.inventory.filter((it) => it.id !== id) }))

  if (!sheet.classes.length) return <p className="muted">Choose a class first: your starting equipment comes from your class and background.</p>
  return (
    <div className="build-step">
      <Segmented
        label="Starting gear"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'class', label: 'From class', title: 'The equipment your class and background give' },
          { value: 'custom', label: 'Custom', title: 'Buy your own gear with starting gold' },
        ]}
      />
      {mode === 'custom' ? (
        <div className="build-choice build-gold">
          <span className="build-choice__label">Starting gold</span>
          <p className="build-choice__desc">
            Instead of the equipment from your class and background, you start with gold and buy your gear.
            {wealth ? ` As ${/^[aeiou]/i.test(sheet.classes[0].def.name) ? 'an' : 'a'} ${sheet.classes[0].def.name.toLowerCase()}, you roll ${wealthText(wealth)}.` : ' Your class has no starting wealth listed: ask your DM how much you get.'}
          </p>
          <div className="build-gold__row">
            <label className="build-gold__field">
              <input className="input" inputMode="numeric" aria-label="Starting gold in gp" placeholder="0" value={gold ?? ''} onChange={(e) => setGold(e.target.value.trim() === '' ? null : Number(e.target.value.replace(/\D/g, '')) || 0)} />
              <span>gp</span>
            </label>
            {wealth && (
              <button type="button" className="btn btn--subtle" onClick={(e) => rollGold(e.currentTarget)}>
                <Dices size={15} aria-hidden="true" /> Roll {wealthText(wealth)}
              </button>
            )}
          </div>
          {gold !== null && (
            <p className={cx('build-gold__budget', left < 0 && 'is-over')}>
              Spent {gpText(spent)} · <strong>{left < 0 ? `${gpText(-left)} over` : `${gpText(left)} left`}</strong>
              {unpriced > 0 && <span className="muted"> · {unpriced === 1 ? '1 item has' : `${unpriced} items have`} no listed price</span>}
            </p>
          )}
          {gold !== null && (
            <button type="button" className="btn btn--primary" onClick={putInPurse} disabled={left < 0}>
              Put what’s left in my purse
            </button>
          )}
          <p className="muted build-gold__hint">Add what you buy below: each item’s price comes off your gold.</p>
          <p className="build-gold__dm">
            <Sparkles size={14} aria-hidden="true" /> Check with your DM that your custom starting gear is okay before you play.
          </p>
        </div>
      ) : (
        <>
      <p className="muted">Pick your starting gear, put it in your inventory, then add or remove anything.</p>
      {[...new Set(fixed.map((e) => e.from))].map((from) => (
        <p key={from} className="build-equip__fixed">
          <span className="build-choice__label">You get</span> {fixed.filter((e) => e.from === from).map((e) => `${e.count > 1 ? `${e.count} × ` : ''}${e.name}`).join(', ')}
          <span className="build-choice__source"> · from {from === sheet.classes[0]?.def.name ? `your ${from.toLowerCase()} class` : `your ${from}`}</span>
        </p>
      ))}
      {fixed.filter(isPack).map((e) => (
        <PackContents key={e.index} entry={e} />
      ))}
      {choices.map((ch) => {
        const value = character.choices[`equip:${ch.id}`] || { option: 0, picks: {} }
        const option = ch.options[value.option] || ch.options[0]
        return (
          <div key={ch.id} className="build-choice">
            <div className="build-choice__head">
              <span className="build-choice__label">{ch.label || 'Choose one'}</span>
              <span className="build-choice__source">From your {ch.from === sheet.classes[0]?.def.name ? `${ch.from.toLowerCase()} class` : ch.from}</span>
            </div>
            <div className="build-equip__options">
              {ch.options.map((o, i) => (
                <label key={i} className={cx('build-equip__option', (value.option ?? 0) === i && 'is-active')}>
                  <input type="radio" name={ch.id} checked={(value.option ?? 0) === i} onChange={() => setChoice(`equip:${ch.id}`, { option: i, picks: {} })} />
                  <span className="build-equip__text">
                    {optionLabel(o)}
                    {o.filter(isPack).map((e) => (
                      <PackContents key={e.index} entry={e} named={o.length > 1} />
                    ))}
                  </span>
                </label>
              ))}
            </div>
            {option.map((entry, j) =>
              entry.pick ? (
                <div key={j} className="build-equip__picks">
                  {Array.from({ length: entry.pick.choose }, (_, n) => (
                    <Autocomplete
                      key={n}
                      label={entry.pick.label}
                      placeholder={entry.pick.label}
                      value={value.picks?.[j]?.[n] || ''}
                      options={entry.pick.from.map((o) => ({ value: o.index, label: o.name }))}
                      onChange={(index) => {
                        const list = [...(value.picks?.[j] || [])]
                        list[n] = index
                        setChoice(`equip:${ch.id}`, { ...value, option: value.option ?? 0, picks: { ...value.picks, [j]: list } })
                      }}
                    />
                  ))}
                </div>
              ) : null,
            )}
          </div>
        )
      })}
      <button type="button" className="btn btn--primary" onClick={applyKit} disabled={items.loading}>
        {items.loading ? 'Loading items…' : 'Put this kit in my inventory'}
      </button>
        </>
      )}

      <h3 className="build-subtitle">Inventory</h3>
      {character.inventory.length === 0 && <p className="muted">Nothing yet.</p>}
      <ul className="build-inventory">
        {character.inventory.map((it) => (
          <li key={it.id} className="build-inventory__item">
            <button type="button" className="open-target" onClick={() => openDetails({ type: 'item', source: it.source === 'magic' ? 'magic' : 'mundane', index: it.index, name: it.name })}>
              <span className="grow">
                <span className="open-target__title">{it.name}</span>
                <span className="open-target__meta">{[mode === 'custom' && it.costGp != null && gpText(it.costGp * (it.count || 0)), it.damage, it.armor && (it.armorCategory === 'Shield' ? '+2 AC' : `AC ${it.armor.base}${it.armor.dex ? ' + Dex' : ''}`)].filter(Boolean).join(' · ')}</span>
              </span>
              <Eye size={15} className="open-target__eye" aria-hidden="true" />
            </button>
            <input className="input build-inventory__count" inputMode="numeric" aria-label={`How many ${it.name}`} value={it.count} onChange={(e) => setItem(it.id, { count: Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
            {(it.armor || it.damage) && (
              <label className="build-inventory__equip">
                <input type="checkbox" checked={!!it.equipped} onChange={(e) => setItem(it.id, { equipped: e.target.checked })} /> Equipped
              </label>
            )}
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Remove ${it.name}`} title="Remove" onClick={() => removeItem(it.id)}>
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
      <ItemPicker onSelect={addItem} customItems={library.items} placeholder={mode === 'custom' ? 'Buy an item…' : 'Add an item…'} />
    </div>
  )
}

/* ---------- spells ---------- */

/** For each spellcasting class: how many cantrips and spells it needs and has. */
/**
 * Spells a class already has from elsewhere, index -> where from: a race's cantrip (High Elf
 * Cantrip) and the class's subclass spells, which are always prepared. Picking one again in the
 * class's list would waste a pick, so they're greyed out there, and a duplicate doesn't count.
 */
export function spellsKnownElsewhere(sheet, classIndex) {
  const known = new Map()
  for (const ch of sheet.choices.race) if (ch.kind === 'spell') for (const pick of ch.picks) known.set(pick, ch.label)
  const k = sheet.classes.find((x) => x.index === classIndex)
  for (const s of k?.subclass?.spells || []) if (!s.level || s.level <= k.level) known.set(s.spell.index, `your ${k.subclass.name} (always prepared)`)
  return known
}

export function spellCounts(character, sheet) {
  return sheet.casting.map((e) => {
    const elsewhere = spellsKnownElsewhere(sheet, e.classIndex)
    const mine = character.spells.list?.filter((s) => s.class === e.classIndex && !elsewhere.has(s.index)) || []
    const cantrips = mine.filter((s) => s.level === 0).length
    const leveled = mine.filter((s) => s.level > 0).length
    const level = sheet.classes.find((k) => k.index === e.classIndex)?.level || 1
    const need = e.spellbook ? 6 + 2 * (level - 1) : e.known ?? e.prepared
    return { entry: e, cantrips: { have: cantrips, need: e.cantrips }, spells: { have: leveled, need, label: e.spellbook ? 'In your spellbook' : e.known !== null ? 'Spells known' : 'Prepared each day' } }
  })
}

function SpellsStep({ character, sheet, update }) {
  const declined = useDeclined() // homebrew the campaign's DM didn't approve (declined.jsx)
  const { openDetails } = useUi()
  const spells = useSpellList()
  const counts = spellCounts(character, sheet)
  const [adding, setAdding] = useState(null) // { entry, cantrip }: the list a new homebrew spell is for
  const homebrewClasses = useHomebrewOptions('classes')
  const [listFor, setListFor] = useState(null) // the homebrew class whose spell list is being added
  const [expandFor, setExpandFor] = useState(null) // the class whose expanded spells are being edited
  const [query, setQuery] = useState('') // filters every list by spell name
  const { rules } = useCharacterRules()
  const list = character.spells.list || []
  // Clerics, druids and paladins pick their prepared spells here; a wizard's spellbook spells start unprepared.
  const spellbookOf = (classIndex) => sheet.casting.find((e) => e.classIndex === classIndex)?.spellbook
  const toggle = (spell, classIndex, limit, have) => {
    const has = list.some((s) => s.index === spell.index && s.class === classIndex)
    if (!has && have >= limit) return
    const elsewhere = spellsKnownElsewhere(sheet, classIndex)
    update((c) => {
      // A replacement pick also drops the duplicate it replaces (same level, known elsewhere).
      const current = (c.spells.list || []).filter((s) => has || !(s.class === classIndex && elsewhere.has(s.index) && (s.level === 0) === (spell.level === 0)))
      const next = has ? current.filter((s) => !(s.index === spell.index && s.class === classIndex)) : [...current, { index: spell.index, name: spell.name, level: spell.level, class: classIndex, prepared: spell.level > 0 && !spellbookOf(classIndex) }]
      return { ...c, spells: { ...c.spells, list: next } }
    })
  }
  // A new spell is picked straight away when it fits the list and there's room for it.
  const addedSpell = (spell) => {
    const row = counts.find((x) => x.entry.classIndex === adding.entry.classIndex)
    if (!row) return
    const listName = (row.entry.listName || row.entry.className).toLowerCase()
    const onList = (spell.classes || []).some((c) => String(c.name || c).toLowerCase() === listName) || row.entry.spellList?.includes(spell.name.toLowerCase())
    const fits = !onList ? false : spell.level === 0 ? row.cantrips.need > 0 && row.cantrips.have < row.cantrips.need : row.spells.need !== null && spell.level <= row.entry.maxLevel && row.spells.have < row.spells.need
    if (fits) toggle(spell, row.entry.classIndex, Infinity, 0)
  }
  if (!sheet.casting.length) return <p className="muted">Your class doesn’t cast spells{sheet.classes.some((k) => k.def.spellcasting || k.subclass?.spellcasting) ? ' yet at this level' : ''}. Spells from your race are chosen in the Race step.</p>
  if (spells.loading) return <LoadingState label="Loading spells…" />
  return (
    <div className="build-step">
      <SearchInput value={query} onChange={setQuery} placeholder="Search spells…" />
      {counts.map(({ entry, cantrips, spells: leveled }) => {
        const k = sheet.classes.find((x) => x.index === entry.classIndex)
        const q = query.trim().toLowerCase()
        const fullPool = (spells.data || []).filter((s) => s.classes.includes(entry.listName || entry.className) || entry.spellList?.includes(s.name.toLowerCase()))
        const pool = q ? fullPool.filter((s) => s.name.toLowerCase().includes(q)) : fullPool
        const domain = (k.subclass?.spells || []).filter((s) => !s.level || s.level <= k.level).map((s) => s.spell.name)
        const elsewhere = spellsKnownElsewhere(sheet, entry.classIndex)
        const section = (title, items, count, limit, cantrip = false) => {
          const duplicates = list.filter((x) => x.class === entry.classIndex && elsewhere.has(x.index) && items.some((s) => s.index === x.index))
          // Spells you have here that this list doesn't offer (a deleted homebrew spell, one from
          // another class's list, or one above your level now): shown so they can be removed.
          // (Checked against the whole list, not the search's.)
          const stray = list.filter((x) => x.class === entry.classIndex && (cantrip ? x.level === 0 : x.level > 0) && !fullPool.some((s) => s.index === x.index && (cantrip ? s.level === 0 : s.level > 0 && s.level <= entry.maxLevel)))
          return (
          <div className="build-choice">
            <div className="build-choice__head">
              <span className="build-choice__label">{title}</span>
              <span className={cx('build-choice__count', count >= limit && 'is-done')}>
                {count} of {limit}
              </span>
            </div>
            {duplicates.map((x) => (
              <p key={x.index} className="build-choice__overlap">
                <Sparkles size={13} aria-hidden="true" /> You already know {x.name} from {elsewhere.get(x.index)}, so choose another from this list.
              </p>
            ))}
            {(() => {
              // Expanded spells (added to the list, not official) get their own group, in teal.
              const listName = entry.listName || entry.className
              const isExpanded = (s) => s.expanded?.includes(listName)
              const pill = (s) => {
                const active = list.some((x) => x.index === s.index && x.class === entry.classIndex) && !elsewhere.has(s.index)
                const known = elsewhere.has(s.index)
                const expandedSpell = isExpanded(s)
                const refused = declined.spell({ index: s.index, name: s.name, class: entry.classIndex })
                const tip = refused ? `Homebrew ${declined.dm || 'your DM'} didn’t approve` : known ? `You already know this from ${elsewhere.get(s.index)}` : expandedSpell ? `${s.name}: an expanded ${listName} spell, not on the SRD list. Check with your DM.` : undefined
                return (
                  <span key={s.index} className={cx('build-pill', active && 'is-active', known && 'is-taken', expandedSpell && 'is-expanded', refused && 'is-declined')}>
                    <button type="button" className="build-pill__pick" aria-pressed={active} disabled={known} title={tip} onClick={() => toggle(s, entry.classIndex, limit, count)}>
                      {s.name}
                      {refused && <DeclinedMark />}
                      {s.level > 0 && <span className="build-pill__level">{s.level}</span>}
                    </button>
                    <button type="button" className="build-pill__eye" title={`Read ${s.name}`} aria-label={`Read ${s.name}`} onClick={() => openDetails({ type: 'spell', index: s.index, name: s.name })}>
                      <Eye size={13} />
                    </button>
                  </span>
                )
              }
              const official = items.filter((s) => !isExpanded(s))
              const extra = items.filter(isExpanded)
              return (
                <>
                  <div className="build-choice__options">
                    {official.map(pill)}
                    <button type="button" className="build-pill build-pill--new" onClick={() => setAdding({ entry, cantrip })}>
                      <Plus size={13} aria-hidden="true" /> New {cantrip ? 'cantrip' : 'spell'}
                    </button>
                  </div>
                  {extra.length > 0 && (
                    <div className="build-expanded">
                      <span className="build-expanded__label">
                        <Sparkles size={12} aria-hidden="true" /> Expanded {cantrip ? 'cantrips' : 'spells'}
                        <span className="build-expanded__note">added to the {listName} list, not in the SRD: check with your DM</span>
                      </span>
                      <div className="build-choice__options">{extra.map(pill)}</div>
                    </div>
                  )}
                </>
              )
            })()}
            {stray.length > 0 && (
              <div className="build-stray">
                <p className="build-choice__overlap">
                  <Sparkles size={13} aria-hidden="true" /> {stray.length === 1 ? 'This spell isn’t' : 'These spells aren’t'} on your {entry.listName || entry.className} list (deleted, from another list, or above your level). Remove {stray.length === 1 ? 'it' : 'them'} to free the slot.
                </p>
                <div className="build-choice__options">
                  {stray.map((x) => (
                    <span key={x.index} className="build-pill is-active is-stray">
                      <span className="build-pill__pick">
                        {x.name}
                        {x.level > 0 && <span className="build-pill__level">{x.level}</span>}
                      </span>
                      <button type="button" className="build-pill__eye" title={`Remove ${x.name}`} aria-label={`Remove ${x.name}`} onClick={() => toggle(x, entry.classIndex, limit, count)}>
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
          )
        }
        return (
          <section key={entry.classIndex} className="build-class card card--pad">
            <header className="build-class__head">
              <h3 className="build-subtitle">{entry.className} spells</h3>
              <span className="muted">
                Save DC {entry.dc} · attack {signed(entry.attack)} · {ABILITY_NAMES[entry.ability]}
              </span>
              <button type="button" className="btn btn--subtle btn--sm build-class__add" title={`Spells added to the ${entry.listName || entry.className} list, like Tasha’s expanded spells`} onClick={() => setExpandFor(rules?.classes[entry.listIndex] || null)}>
                <Sparkles size={14} /> Expanded spells
              </button>
              <button type="button" className="btn btn--gold btn--sm" onClick={() => setAdding({ entry, cantrip: false })}>
                <Plus size={14} /> Add a spell
              </button>
            </header>
            {(() => {
              // A homebrew class with no pasted spell list only offers spells that name it.
              const own = homebrewClasses.find(entry.listIndex)
              if (!own || own.shared || own.spellList?.length) return null
              return (
                <div className="build-nolist">
                  <p>
                    You haven’t added a spell list for {own.name}, so only spells that name {own.name} in their class list are offered.
                  </p>
                  <button type="button" className="btn btn--gold btn--sm" onClick={() => setListFor(own)}>
                    <Plus size={14} /> Add spell list
                  </button>
                </div>
              )
            })()}
            {cantrips.need > 0 && section('Cantrips', pool.filter((s) => s.level === 0), cantrips.have, cantrips.need, true)}
            {leveled.need !== null && section(`${leveled.label} (up to level ${entry.maxLevel})`, pool.filter((s) => s.level > 0 && s.level <= entry.maxLevel), leveled.have, leveled.need)}
            {domain.length > 0 && <p className="muted">Always prepared from your {k.def.subclassFlavor.toLowerCase()}: {domain.join(', ')}.</p>}
          </section>
        )
      })}
      <HomebrewOptionEditor kind="classes" open={!!listFor} editing={listFor} focus="spellList" onClose={() => setListFor(null)} />
      <SpellListAdditions classDef={expandFor} open={!!expandFor} onClose={() => setExpandFor(null)} />
      <HomebrewSpellEditor open={!!adding} onClose={() => setAdding(null)} initial={adding ? { classes: adding.entry.listName || adding.entry.className, ...(adding.cantrip ? { level: 'Cantrip' } : {}) } : null} onSaved={addedSpell} />
    </div>
  )
}

/* ---------- details ---------- */

function DetailsStep({ character, sheet, update }) {
  const d = character.details
  const set = (field, value) => update((c) => ({ ...c, details: { ...c.details, [field]: value } }))
  const bg = sheet.background && !sheet.background.custom ? sheet.background : null
  const suggestions = {
    personality: bg?.personality?.options || [],
    ideals: (bg?.ideals?.options || []).map((o) => o.desc),
    bonds: bg?.bonds?.options || [],
    flaws: bg?.flaws?.options || [],
  }
  const text = (field, label, rows = 3) => (
    <Field label={label} className="build-grid__wide">
      <textarea className="input textarea" rows={rows} value={d[field] || ''} onChange={(e) => set(field, e.target.value)} />
      {suggestions[field]?.length > 0 && (
        <details className="build-suggest">
          <summary>Ideas from {bg.name} (roll a d{suggestions[field].length} or pick one)</summary>
          <ol>
            {suggestions[field].map((s) => (
              <li key={s}>
                <button type="button" className="build-suggest__use" onClick={() => set(field, d[field] ? `${d[field]}\n${s}` : s)}>
                  {s}
                </button>
              </li>
            ))}
          </ol>
        </details>
      )}
    </Field>
  )
  return (
    <div className="build-step">
      <div className="build-grid">
        <Field label="Alignment">
          <Autocomplete label="Alignment" value={d.alignment} placeholder="Choose" options={ALIGNMENTS} onChange={(v) => set('alignment', v)} />
        </Field>
        {['age', 'height', 'weight', 'eyes', 'hair', 'skin'].map((f) => (
          <Field key={f} label={f[0].toUpperCase() + f.slice(1)}>
            <input className="input" value={d[f] || ''} onChange={(e) => set(f, e.target.value)} />
          </Field>
        ))}
        {text('personality', 'Personality traits')}
        {text('ideals', 'Ideals')}
        {text('bonds', 'Bonds')}
        {text('flaws', 'Flaws')}
        {text('appearance', 'Appearance')}
        {text('backstory', 'Backstory', 6)}
        {text('allies', 'Allies and organizations')}
      </div>
    </div>
  )
}

/* ---------- the builder ---------- */

/** One step on its own (the sheet opens these in a dialog). */
export function BuildStep({ step, character, sheet, rules, update }) {
  const setChoice = (id, value) => update((c) => ({ ...c, choices: { ...c.choices, [id]: value } }))
  const props = { character, sheet, rules, update, setChoice }
  return (
    <>
      {step === 'race' && <RaceStep {...props} />}
      {step === 'class' && <ClassStep {...props} />}
      {step === 'abilities' && <AbilitiesStep {...props} />}
      {step === 'asi' && <AsiStep {...props} />}
      {step === 'feats' && <ExtraFeats {...props} standalone />}
      {step === 'background' && <BackgroundStep {...props} />}
      {step === 'equipment' && <EquipmentStep {...props} />}
      {step === 'spells' && <SpellsStep {...props} />}
      {step === 'details' && <DetailsStep {...props} />}
    </>
  )
}

/** What a step still needs, in a few words ("Roguish Archetype", "Skill proficiencies"), or '' when the step is untouched. */
export function stepNeed(step, character, sheet) {
  if (step === 'race' && !sheet.race) return ''
  if (step === 'race' && needsSubrace(sheet.race) && !sheet.subrace) return 'Subrace'
  if (step === 'class') {
    if (!sheet.classes.length) return ''
    const k = sheet.classes.find((x) => x.def.subclassLevel && x.def.subclasses?.length && x.level >= x.def.subclassLevel && !x.subclass)
    if (k) return k.def.subclassFlavor
  }
  if (step === 'abilities' && ABILITIES.some((a) => sheet.abilities[a].base === null)) return 'Set scores'
  if (step === 'background' && !sheet.background) return ''
  if (step === 'equipment') return 'Starting equipment'
  if (step === 'details') return 'Alignment'
  const open = sheet.todo.find((t) => t.step === step)
  if (open) return open.label
  return step === 'spells' ? 'Choose spells' : ''
}

/** The first step with something still to choose, after `from` (wrapping), or null. */
export function nextOpenStep(character, sheet, from = null) {
  const start = from ? STEPS.findIndex((s) => s.id === from) + 1 : 0
  for (let n = 0; n < STEPS.length; n++) {
    const s = STEPS[(start + n) % STEPS.length]
    if (s.id !== from && !stepDone(s.id, character, sheet)) return s
  }
  return null
}

