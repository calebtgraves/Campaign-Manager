/**
 * The character sheet, laid out like the 2014 paper sheet (in the app's own look):
 *   page 1: header, abilities with saves and skills, AC / initiative / speed, hit points,
 *           hit dice and death saves, attacks and spellcasting, equipment and coins,
 *           personality, ideals, bonds, flaws, features and traits;
 *   page 2: looks, appearance, allies and organizations, backstory, additional features, treasure;
 *   page 3: spellcasting (only for casters): each spell level with its slots and spells.
 *
 * Every number comes from lib/characterRules.js. Click a number (or a save's or skill's name)
 * to roll it: digital rolls are optional, physical dice come first. Each section has one pencil
 * that turns its numbers into inputs; a typed value is kept in character.overrides (marked gold,
 * with a reset). Text boxes are written straight on the sheet.
 *
 * The sheet is also the builder: each part opens its build step in a dialog (race, class,
 * ability scores…), and parts with a choice still to make are outlined in gold.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownUp, ArrowRight, ArrowDownCircle, ArrowUpCircle, Ban, Check, Upload, Eye, Hammer, HandCoins, Pencil, Plus, RotateCcw, Send, Sparkles, Trash2, Download, X } from 'lucide-react'
import { ABILITIES, ABILITY_NAMES, characterFile, inventoryDetails, inventoryItem, MAX_CHARACTER_NAME, readCharacterFile, withImportedCharacter } from '../../lib/character'
import { CASTER_TYPE, signed } from '../../lib/characterRules'
import { useSpellList } from '../../state/useSpells'
import { COINS } from '../../lib/loot'
import { cx, uid } from '../../lib/util'
import { useAuth } from '../../state/AuthContext'
import { useUi } from '../../state/UiContext'
import { RollChip } from '../../components/Rollable'
import { ItemPicker } from '../../components/Pickers'
import Autocomplete from '../../components/Autocomplete'
import { getConditions, getItemList } from '../../lib/api'
import { baseFields, baseOptions, refreshEntry } from '../../lib/itemEffects'
import { useAsync } from '../../lib/hooks'
import { Field, Modal, Segmented } from '../../components/ui'
import HpDialog from '../../components/HpDialog'
import LevelUp, { canLevelDown, canLevelUp, LevelDown } from './LevelUp'
import { useLibrary } from '../../state/LibraryContext'
import { FEATURE_SORTS, useBigNumber, useFeatureSort } from '../../state/usePlayerSettings'
import { spellOutside, withHpChange, withOtherList } from '../../lib/characterBuild'
import { featureUses } from '../../lib/featureUses'
import { BuildStep, nextOpenStep, STEPS, stepDone, stepNeed } from './Builder'
import { mergeIntoLibrary, SECTION_NOUNS } from '../../lib/library'

import { DeclinedContext, DeclinedMark, useDeclined } from './declined'
import { LootMoveDialog, sendBody, sendDestinations, usePartyLoot } from '../../components/PartyLoot'

const ABBR = { str: 'Str', dex: 'Dex', con: 'Con', int: 'Int', wis: 'Wis', cha: 'Cha' }
const d20 = (n) => `1d20${n >= 0 ? '+' : ''}${n}`

/** Click to roll (the optional digital roll: physical dice come first). Wraps a number or a name. */
function RollButton({ notation, label, className, title, children }) {
  const { roll } = useUi()
  return (
    <button type="button" className={cx('ps-roll', className)} title={title || `Roll ${label.replace(/^.*?: /, '')} (${notation})`} onClick={(e) => roll(notation, label, { anchor: e.currentTarget })}>
      {children}
    </button>
  )
}

/** The input a number becomes while its section is being edited. Saves on blur or Enter. */
function NumInput({ value, overrideKey, sheet, update, label, size, format }) {
  const [text, setText] = useState(value === null || value === undefined ? '' : String(value))
  const overridden = overrideKey in (sheet.computed || {})
  const commit = () => {
    const t = text.trim().replace(/^\+/, '').replace('−', '-')
    update((c) => {
      const overrides = { ...c.overrides }
      if (t === '' || Number(t) === sheet.computed[overrideKey]) delete overrides[overrideKey]
      else if (Number.isFinite(Number(t))) overrides[overrideKey] = Number(t)
      else return c
      return { ...c, overrides }
    })
  }
  const reset = () => {
    update((c) => {
      const overrides = { ...c.overrides }
      delete overrides[overrideKey]
      return { ...c, overrides }
    })
    setText(String(sheet.computed[overrideKey] ?? ''))
  }
  return (
    <span className={cx('sheet-num sheet-num--editing', overridden && 'is-overridden', size && `sheet-num--${size}`)}>
      <input
        className={cx('input sheet-num__input', size && `sheet-num__input--${size}`)}
        aria-label={label}
        inputMode="numeric"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      {overridden && (
        <button type="button" className="sheet-num__reset" title={`Back to the worked-out value (${format(sheet.computed[overrideKey])})`} aria-label={`Reset ${label}`} onMouseDown={(e) => e.preventDefault()} onClick={reset}>
          <RotateCcw size={11} />
        </button>
      )}
    </span>
  )
}

/**
 * A worked-out number. Click it to roll (when it has `roll`); while its section is being
 * edited (the section's pencil) it's an input, and a typed value is kept as an override.
 */
function Num({ value, format = (v) => v, overrideKey, sheet, update, edit, section, label, size, roll, rollLabel }) {
  if (edit?.is(section)) return <NumInput value={value} overrideKey={overrideKey} sheet={sheet} update={update} label={label} size={size} format={format} />
  const overridden = overrideKey in (sheet.computed || {})
  const empty = value === null || value === undefined
  const className = cx('sheet-num', overridden && 'is-overridden', size && `sheet-num--${size}`)
  const shown = <span className="sheet-num__value">{empty ? '—' : format(value)}</span>
  const setBy = overridden ? ` You set this; worked out: ${format(sheet.computed[overrideKey])}.` : ''
  if (roll && !empty) {
    return (
      <RollButton notation={roll} label={rollLabel || label} className={className} title={`Roll ${label} (${roll}).${setBy}`}>
        {shown}
      </RollButton>
    )
  }
  return (
    <span className={className} title={setBy.trim() || undefined}>
      {shown}
    </span>
  )
}

/** Boxes to tick off uses (spell slots, rages, death saves…). */
function Uses({ max, used, onChange, label, round = false }) {
  if (!Number.isFinite(max)) return <span className="muted">Unlimited</span>
  return (
    <span className="sheet-uses" role="group" aria-label={label}>
      {Array.from({ length: max }, (_, i) => (
        <button key={i} type="button" className={cx('sheet-uses__box', round && 'sheet-uses__box--round', i < used && 'is-used')} aria-pressed={i < used} aria-label={`${label} ${i + 1}: ${i < used ? 'used' : 'available'}`} onClick={() => onChange(i < used ? i : i + 1)} />
      ))}
    </span>
  )
}

/** A box label that opens a build step: "Skills 🔨", or "Skills · ✦ Choose skills" while a choice is open. */
function EditLabel({ label, todo, onEdit, icon: Icon = Hammer, title }) {
  return (
    <button type="button" className={cx('ps-box__edit', todo && 'is-todo')} onClick={onEdit} title={todo ? `${label}: ${todo}` : title || `Change your build: ${label}`}>
      {label}
      {todo ? (
        <span className="ps-box__todo">
          <Sparkles size={11} aria-hidden="true" /> {todo}
        </span>
      ) : (
        <Icon size={10} aria-hidden="true" />
      )}
    </button>
  )
}

/**
 * A bordered box with its label along the bottom, like the paper sheet's. With onEdit the
 * label opens a build step; with todo the box is outlined and its label says what's left.
 * `tools` (the section's edit pencil) sits on the top edge.
 */
function Box({ label, className, children, onEdit, todo, tools, editIcon, editTitle }) {
  return (
    <section className={cx('ps-box', className, todo && 'is-todo')}>
      {tools}
      <div className="ps-box__body">{children}</div>
      {onEdit ? (
        <h3 className="ps-box__label">
          <EditLabel label={label} todo={todo} onEdit={onEdit} icon={editIcon} title={editTitle} />
        </h3>
      ) : (
        <h3 className="ps-box__label">{label}</h3>
      )}
    </section>
  )
}

const boxSizeKey = (characterId, field) => `codex:sheet:box:${characterId}:${field}`

/**
 * A text box written straight on the sheet (a details field). It grows with its text; a height
 * the player drags it to is kept for that character in this browser (screens differ), until
 * they double-click the resize handle.
 */
function Write({ character, update, field, label, placeholder, rows = 4 }) {
  const ref = useRef(null)
  const key = boxSizeKey(character.id, field)
  useLayoutEffect(() => {
    try {
      const h = Number(localStorage.getItem(key))
      if (h > 0 && ref.current) Object.assign(ref.current.style, { height: `${h}px`, flex: 'none' })
    } catch {
      // storage unavailable: the box just sizes itself
    }
  }, [key])
  // A drag on the resize handle starts on the box and may end anywhere: keep the height if it changed.
  const onPointerDown = () => {
    const start = ref.current?.offsetHeight || 0
    window.addEventListener(
      'pointerup',
      () => {
        const h = ref.current?.offsetHeight
        if (!h || h === start) return
        try {
          localStorage.setItem(key, String(h))
          ref.current.style.flex = 'none' // the dragged height, not the card's
        } catch {
          // ignore
        }
      },
      { once: true },
    )
  }
  // Double-clicking the resize handle (the bottom-right corner) forgets the dragged height: the
  // box goes back to its own size, which fits all its text (field-sizing: content).
  const onDoubleClick = (e) => {
    const el = ref.current
    const r = el.getBoundingClientRect()
    if (r.right - e.clientX > 18 || r.bottom - e.clientY > 18) return
    try {
      localStorage.removeItem(key)
    } catch {
      // ignore
    }
    el.style.height = ''
    el.style.flex = ''
    if (el.scrollHeight > el.clientHeight + 1) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px` // without field-sizing
  }
  return (
    <textarea
      ref={ref}
      className="ps-write"
      aria-label={label}
      rows={rows}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      placeholder={placeholder}
      value={character.details[field] || ''}
      onChange={(e) => update((c) => ({ ...c, details: { ...c.details, [field]: e.target.value } }))}
    />
  )
}

/* ---------- page 1 ---------- */

/** The character name box (editable), shared by the sheet's first two pages. */
function NameBox({ character, update }) {
  return (
    <label className="ps-header__name">
      <input
        className="ps-header__name-input"
        aria-label="Character name"
        value={character.name}
        maxLength={MAX_CHARACTER_NAME}
        onChange={(e) => update({ name: e.target.value })}
        onBlur={(e) => !e.target.value.trim() && update({ name: 'Unnamed character' })}
      />
      <span className="ps-header__label">Character name</span>
    </label>
  )
}

function Header({ character, sheet, update, build }) {
  const classLevel = sheet.classes.map((k) => `${k.def.name}${k.subclass ? ` (${k.subclass.name})` : ''} ${k.level}`).join(' / ')
  /** A header field filled in by a build step: click it to open that step. */
  const declined = useDeclined()
  const field = (label, value, step, empty, isDeclined = false) => {
    const todo = build.todo(step)
    return (
      <div className="ps-header__field">
        <button type="button" className={cx('ps-header__value ps-header__pick', todo && 'is-todo', isDeclined && 'is-declined')} onClick={() => build.open(step)} title={isDeclined ? `Homebrew ${declined.dm || 'your DM'} didn’t approve` : `Choose your ${label.toLowerCase()}`}>
          {value || (todo ? <span className="ps-header__empty"><Sparkles size={12} /> {empty}</span> : ' ')}
          {value && todo && <Sparkles size={12} className="ps-header__flag" aria-label="Something left to choose" />}
          {isDeclined && <DeclinedMark />}
        </button>
        <span className="ps-header__label">{label}</span>
      </div>
    )
  }
  const { user } = useAuth() // an empty player name shows the account's name
  return (
    <header className="ps-header">
      <NameBox character={character} update={update} />
      <div className="ps-header__box">
        {field('Class & level', classLevel, 'class', 'Choose a class', sheet.classes.some((k) => declined.is(`classes:${k.index}`) || (k.subclass && declined.is(`subclasses:${k.subclass.index}`))))}
        {field('Background', sheet.background?.name || (sheet.background ? 'Custom background' : ''), 'background', 'Choose a background', !!sheet.background && declined.is(`backgrounds:${sheet.background.index}`))}
        <div className="ps-header__field">
          <input className="ps-header__input" aria-label="Player name" value={character.details.playerName || user?.name || ''} onChange={(e) => update((c) => ({ ...c, details: { ...c.details, playerName: e.target.value } }))} />
          <span className="ps-header__label">Player name</span>
        </div>
        {field('Race', sheet.subrace?.name || sheet.race?.name, 'race', 'Choose a race', (!!sheet.race && declined.is(`races:${sheet.race.index}`)) || (!!sheet.subrace && declined.is(`subraces:${sheet.subrace.index}`)))}
        {field('Alignment', character.details.alignment, 'details', 'Choose an alignment')}
        <div className="ps-header__field">
          <input className="ps-header__input" inputMode="numeric" aria-label="Experience points" value={character.xp || ''} placeholder="0" onChange={(e) => update((c) => ({ ...c, xp: Number(e.target.value.replace(/\D/g, '')) || 0 }))} />
          <span className="ps-header__label">Experience points</span>
        </div>
      </div>
    </header>
  )
}

function AbilityColumn({ character, sheet, numProps, build, bigScore }) {
  const { edit } = numProps
  const todo = build.todo('abilities')
  const editing = edit.is('abilities')
  return (
    <div className={cx('ps-abilities', todo && 'is-todo', bigScore && 'ps-abilities--score')}>
      {ABILITIES.map((a) => {
        const ab = sheet.abilities[a]
        const check = ab.score === null ? null : d20(ab.mod)
        const checkLabel = `${character.name}: ${ABILITY_NAMES[a]} check`
        // The modifier can be typed over too (a house rule): Edit numbers turns it into an input like the score.
        const modOverridden = `mod.${a}` in (sheet.computed || {})
        const modShown = (
          <span className="ps-ability__mod">
            <Num {...numProps} section="abilities" size={bigScore ? undefined : 'big'} label={`${ABILITY_NAMES[a]} modifier`} value={ab.score === null && !modOverridden ? null : ab.mod} format={signed} overrideKey={`mod.${a}`} roll={check} rollLabel={checkLabel} />
          </span>
        )
        const score = <Num {...numProps} section="abilities" size={bigScore ? 'big' : undefined} label={`${ABILITY_NAMES[a]} score`} value={ab.score} overrideKey={`score.${a}`} roll={check} rollLabel={checkLabel} />
        return (
          <div key={a} className="ps-ability">
            {check && !editing ? (
              <RollButton notation={check} label={checkLabel} className="ps-ability__name">
                {ABILITY_NAMES[a]}
              </RollButton>
            ) : (
              <span className="ps-ability__name">{ABILITY_NAMES[a]}</span>
            )}
            {bigScore ? (
              <>
                <span className="ps-ability__big">{score}</span>
                <span className="ps-ability__score">{modShown}</span>
              </>
            ) : (
              <>
                <span className="ps-ability__big">{modShown}</span>
                <span className="ps-ability__score">{score}</span>
              </>
            )}
          </div>
        )
      })}
      <span className="ps-abilities__edit">
        <EditLabel label="Ability scores" todo={todo && stepNeed('abilities', character, sheet)} onEdit={() => build.open('abilities')} />
      </span>
    </div>
  )
}

const STATE_WORDS = { none: 'not proficient', proficient: 'proficient', expert: 'expertise' }

/**
 * A circle filled in by hand, like pencil on a paper sheet: each click moves to the next state
 * (skills: none, proficient, expertise; saves: none, proficient). A mark that lands back on what
 * the rules give is dropped. Returns the character's next proficiencyMarks.
 */
function nextMarks(marks, key, current, rulesState, states) {
  const next = states[(states.indexOf(current) + 1) % states.length]
  const out = { ...(marks || {}) }
  if (next === rulesState) delete out[key]
  else out[key] = next
  return out
}

/** A save or skill: click the number or the name to roll it; click the circle to mark it by hand. */
function ProficiencyRow({ proficient, expert, marked, rulesState, value, name, roll, rollLabel, editing, onMark, label }) {
  const state = expert ? 'expert' : proficient ? 'proficient' : 'none'
  const title = `${label}: ${STATE_WORDS[state]}${marked ? ` (marked by hand; the rules give ${STATE_WORDS[rulesState]})` : ''}. Click to change.`
  return (
    <li className={cx('ps-row', proficient && 'is-proficient', expert && 'is-expert', marked && 'is-marked')}>
      <button type="button" className="ps-row__dot ps-row__dot--button" aria-label={title} title={title} onClick={onMark} />
      <span className="ps-row__value">{value}</span>
      {editing ? (
        <span className="ps-row__name">{name}</span>
      ) : (
        <RollButton notation={roll} label={rollLabel} className="ps-row__name">
          {name}
        </RollButton>
      )}
    </li>
  )
}

function SavesAndSkills({ character, sheet, update, numProps, build }) {
  const { edit } = numProps
  const skillTodo = sheet.todo.find((ch) => ch.kind === 'expertise' || (ch.kind === 'proficiency' && ch.from.some((o) => o.index.startsWith('skill-'))))
  return (
    <div className="ps-saves-skills">
      <div className="ps-pill">
        <button type="button" className={cx('ps-pill__mark', character.inspiration && 'is-on')} aria-pressed={character.inspiration} aria-label="Inspiration" title={character.inspiration ? 'You have inspiration (click to spend it)' : 'No inspiration (click when your DM gives you some)'} onClick={() => update((c) => ({ ...c, inspiration: !c.inspiration }))} />
        <span className="ps-pill__label">Inspiration</span>
      </div>
      <div className="ps-pill">
        <span className="ps-pill__mark ps-pill__mark--value">
          <Num {...numProps} section="prof" label="Proficiency bonus" value={sheet.profBonus} format={signed} overrideKey="profBonus" />
        </span>
        <span className="ps-pill__label grow">Proficiency bonus</span>
      </div>
      <Box label="Saving throws">
        <ul className="ps-rows">
          {ABILITIES.map((a) => {
            const save = sheet.saves[a]
            const rollLabel = `${character.name}: ${ABILITY_NAMES[a]} save`
            return (
              <ProficiencyRow
                key={a}
                proficient={save.proficient}
                marked={save.marked}
                rulesState={save.rules}
                label={`${ABILITY_NAMES[a]} saving throw`}
                onMark={() => update((c) => ({ ...c, proficiencyMarks: nextMarks(c.proficiencyMarks, `save.${a}`, save.proficient ? 'proficient' : 'none', save.rules, ['none', 'proficient']) }))}
                editing={edit.is('saves')}
                roll={d20(save.value)}
                rollLabel={rollLabel}
                name={ABILITY_NAMES[a]}
                value={<Num {...numProps} section="saves" label={`${ABILITY_NAMES[a]} saving throw`} value={save.value} format={signed} overrideKey={`save.${a}`} roll={d20(save.value)} rollLabel={rollLabel} />}
              />
            )
          })}
        </ul>
      </Box>
      <Box label="Skills" onEdit={() => build.open(skillTodo?.step || 'class')} todo={skillTodo?.label}>
        <ul className="ps-rows">
          {sheet.skills.map((s) => {
            const rollLabel = `${character.name}: ${s.name}`
            return (
              <ProficiencyRow
                key={s.index}
                proficient={s.proficient}
                expert={s.expert}
                marked={s.marked}
                rulesState={s.rules}
                label={s.name}
                onMark={() => update((c) => ({ ...c, proficiencyMarks: nextMarks(c.proficiencyMarks, `skill.${s.index}`, s.expert ? 'expert' : s.proficient ? 'proficient' : 'none', s.rules, ['none', 'proficient', 'expert']) }))}
                editing={edit.is('skills')}
                roll={d20(s.value)}
                rollLabel={rollLabel}
                name={
                  <>
                    {s.name} <span className="ps-row__ability">({ABBR[s.ability]})</span>
                  </>
                }
                value={<Num {...numProps} section="skills" label={s.name} value={s.value} format={signed} overrideKey={`skill.${s.index}`} roll={d20(s.value)} rollLabel={rollLabel} />}
              />
            )
          })}
        </ul>
      </Box>
    </div>
  )
}

function Combat({ character, sheet, update, numProps }) {
  const { edit } = numProps
  const c = character
  const current = c.hp.current ?? sheet.maxHp
  const setHp = (patch) => update((x) => ({ ...x, hp: { ...x.hp, ...patch } }))
  const [hpOpen, setHpOpen] = useState(false)
  const typing = edit.is('combat') // Edit numbers: the hit points are plain inputs, to set them outright
  const initLabel = `${c.name}: initiative`
  return (
    <div className="ps-combat">
      <div className="ps-trio">
        <Box label="Armor class" className="ps-stat ps-stat--shield">
          <Num {...numProps} section="combat" size="big" label="Armor class" value={sheet.ac} overrideKey="ac" />
        </Box>
        <Box label="Initiative" className="ps-stat">
          <Num {...numProps} section="combat" size="big" label="Initiative" value={sheet.initiative} format={signed} overrideKey="initiative" roll={d20(sheet.initiative)} rollLabel={initLabel} />
        </Box>
        <Box label="Speed" className="ps-stat">
          <span className="ps-stat__row">
            <Num {...numProps} section="combat" size="big" label="Speed" value={sheet.speed} overrideKey="speed" />
            <span className="ps-stat__unit">ft</span>
          </span>
        </Box>
      </div>
      <Box label="Current hit points" className="ps-hp">
        <div className="ps-hp__max">
          Hit point maximum <Num {...numProps} section="combat" label="Hit point maximum" value={sheet.maxHp} overrideKey="maxHp" />
        </div>
        {typing ? (
          <input className="ps-hp__current" inputMode="numeric" aria-label="Current hit points" value={current} onChange={(e) => setHp({ current: Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
        ) : (
          <button type="button" className="ps-hp__current ps-hp__open" aria-label="Current hit points: damage or heal" title="Damage, heal or set temp HP" onClick={() => setHpOpen(true)}>
            {current}
          </button>
        )}
      </Box>
      <Box label="Temporary hit points" className="ps-hp ps-hp--temp">
        {typing ? (
          <input className="ps-hp__current" inputMode="numeric" aria-label="Temporary hit points" placeholder="0" value={c.hp.temp || ''} onChange={(e) => setHp({ temp: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
        ) : (
          <button type="button" className={cx('ps-hp__current ps-hp__open', !c.hp.temp && 'is-zero')} aria-label="Temporary hit points: damage or heal" title="Damage, heal or set temp HP" onClick={() => setHpOpen(true)}>
            {c.hp.temp || 0}
          </button>
        )}
      </Box>
      <HpDialog open={hpOpen} onClose={() => setHpOpen(false)} title={`Hit points · ${c.name}`} onApply={(mode, value) => update((x) => withHpChange(x, sheet.maxHp, mode, value))} />
      <div className="ps-pair">
        <Box label="Hit dice" className="ps-small ps-hitdice">
          <div className="ps-hp__max">Total {sheet.hitDice.map((h) => `${h.count}d${h.die}`).join(' + ') || '—'}</div>
          <div className="ps-hitdice__rows">
            {sheet.hitDice.map(({ die, count }) => {
              // One kind of die: no label, so up to 12 boxes fit, in two even rows past 6.
              // With a label beside them (multiclass), 6. More become "left / total".
              const alone = sheet.hitDice.length === 1
              return (
                <div key={die} className={cx('ps-tracker', alone && 'ps-tracker--alone')} style={{ '--cols': count > 6 ? Math.ceil(count / 2) : count }}>
                  {!alone && <span>d{die}</span>}
                  <Tracker
                    r={{ label: `d${die} hit dice`, max: count, pool: count > (alone ? 12 : 6) }}
                    used={Number(c.hitDiceUsed[die]) || 0}
                    setUsed={(n) => update((x) => ({ ...x, hitDiceUsed: { ...x.hitDiceUsed, [die]: n } }))}
                  />
                </div>
              )
            })}
          </div>
        </Box>
        <Box label="Death saves" className="ps-small">
          {['successes', 'failures'].map((k) => (
            <div key={k} className="ps-tracker">
              <span className="ps-tracker__label">{k}</span>
              <Uses round max={3} used={c.deathSaves[k]} label={`Death save ${k}`} onChange={(n) => update((x) => ({ ...x, deathSaves: { ...x.deathSaves, [k]: n } }))} />
            </div>
          ))}
        </Box>
      </div>
      <Conditions character={c} update={update} />
    </div>
  )
}

/**
 * The character's conditions. In a campaign the DM sets them from the combat tracker (with a
 * duration in rounds, ticking down on the character's turn); the player can add or clear them too.
 */
function Conditions({ character, update }) {
  const { openDetails } = useUi()
  const { data: all } = useAsync(getConditions, [])
  const list = character.conditions || []
  const options = (all || []).filter((x) => !list.some((y) => y.index === x.index)).map((x) => ({ value: x.index, label: x.name }))
  return (
    <Box label="Conditions" className="ps-conditions">
      <div className="ps-conditions__list">
        {list.map((cond) => (
          <span key={cond.index} className="ps-condition">
            <button type="button" className="ps-condition__name" title={`What does ${cond.name.toLowerCase()} do?`} onClick={() => openDetails({ type: 'condition', index: cond.index, name: cond.name })}>
              {cond.name}
              {cond.rounds ? <span className="ps-condition__rounds" title={`${cond.rounds} round${cond.rounds === 1 ? '' : 's'} left`}>{cond.rounds}</span> : null}
            </button>
            <button type="button" className="ps-condition__remove" aria-label={`Remove ${cond.name}`} title={`No longer ${cond.name.toLowerCase()}`} onClick={() => update((x) => ({ ...x, conditions: x.conditions.filter((y) => y.index !== cond.index) }))}>
              <X size={11} />
            </button>
          </span>
        ))}
        <span className="ps-conditions__add">
          <Autocomplete
            label="Add a condition"
            value=""
            placeholder={all ? (list.length ? 'Add…' : 'None. Add one…') : 'Loading…'}
            disabled={!all}
            options={options}
            onChange={(index) => {
              const cond = all.find((x) => x.index === index)
              if (cond) update((x) => ({ ...x, conditions: [...(x.conditions || []), { index: cond.index, name: cond.name, rounds: null }] }))
            }}
          />
        </span>
      </div>
    </Box>
  )
}

// The ammunition a weapon fires, by the weapon's name, and how to spot it in the inventory.
const AMMO_KINDS = [
  { weapon: /crossbow/i, item: /\bbolts?\b/i },
  { weapon: /bow/i, item: /\barrows?\b/i },
  { weapon: /sling/i, item: /\bbullets?\b/i },
  { weapon: /blowgun/i, item: /\bneedles?\b/i },
]
const AMMO_ANY = /\b(arrows?|bolts?|bullets?|needles?|ammunition)\b/i

/** The inventory entry holding a weapon's ammunition, if there is one. */
function ammoItemFor(weapon, inventory) {
  const kind = AMMO_KINDS.find((k) => k.weapon.test(weapon.name))
  const test = kind ? kind.item : AMMO_ANY
  return inventory.find((it) => it.id !== weapon.id && !it.damage && test.test(it.name)) || null
}

/** Ammunition left for a weapon: the matching inventory entry's count, or a count kept for the weapon itself. */
function AmmoCounter({ weapon, character, update }) {
  const item = ammoItemFor(weapon, character.inventory)
  const left = item ? Number(item.count) || 0 : Number(character.ammo?.[weapon.id]) || 0
  const set = (n) => {
    const v = Math.max(0, n)
    update((c) =>
      item
        ? { ...c, inventory: c.inventory.map((it) => (it.id === item.id ? { ...it, count: v } : it)) }
        : { ...c, ammo: { ...(c.ammo || {}), [weapon.id]: v } },
    )
  }
  return (
    <span className="ps-ammo" title={item ? `${item.name} in your equipment` : 'Ammunition left'}>
      <span className="ps-ammo__label">{item ? item.name : 'Ammo'}</span>
      <input className="ps-ammo__input" inputMode="numeric" aria-label={`${weapon.name} ammunition`} value={left} onChange={(e) => set(Number(e.target.value.replace(/\D/g, '')) || 0)} />
      <button type="button" className="ps-ammo__use" disabled={!left} onClick={() => set(left - 1)} aria-label={`Use one ${item ? item.name : 'ammunition'}`}>
        −1
      </button>
    </span>
  )
}

function Attacks({ character, sheet, update }) {
  const declined = useDeclined()
  const declinedItem = (id) => {
    const it = character.inventory.find((x) => x.id === id)
    return !!it && declined.is(`items:${it.index}`)
  }
  return (
    <Box label="Attacks & spellcasting" className="ps-attacks">
      <table className="ps-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Atk bonus</th>
            <th>Damage/type</th>
          </tr>
        </thead>
        <tbody>
          {sheet.attacks.map((at) => (
            <tr key={at.id} className={cx(declinedItem(at.id) && 'is-declined')}>
              <td>
                {at.name}
                {declinedItem(at.id) && <DeclinedMark />}
                {at.properties.some((p) => /ammunition/i.test(p)) && <AmmoCounter weapon={character.inventory.find((it) => it.id === at.id) || at} character={character} update={update} />}
              </td>
              <td>
                <RollChip notation={d20(at.toHit)} label={`${at.name} attack`}>
                  {signed(at.toHit)}
                </RollChip>
              </td>
              <td>
                <RollChip notation={at.damage} label={`${at.name} damage`}>
                  {at.damage}
                </RollChip>{' '}
                {at.damageType.toLowerCase()}
              </td>
            </tr>
          ))}
          {sheet.casting.map((e) => (
            <tr key={e.classIndex}>
              <td>{e.className} spells</td>
              <td>
                <RollChip notation={d20(e.attack)} label={`${e.className} spell attack`}>
                  {signed(e.attack)}
                </RollChip>
              </td>
              <td>Save DC {e.dc}</td>
            </tr>
          ))}
          {!sheet.attacks.length && !sheet.casting.length && (
            <tr>
              <td colSpan={3} className="muted">
                Equip a weapon to see its attack here.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <Write character={character} update={update} field="attackNotes" label="Attack and spellcasting notes" placeholder="Notes: thrown ranges, sneak attack dice, cantrip damage…" rows={3} />
    </Box>
  )
}

function Equipment({ character, sheet, update, build }) {
  const { openDetails } = useUi()
  const declined = useDeclined()
  const { library } = useLibrary() // homebrew items, the player's own and their DMs' shared ones
  const c = character
  const setItem = (id, patch) => update((x) => ({ ...x, inventory: x.inventory.map((it) => (it.id === id ? { ...it, ...patch } : it)) }))
  // In a campaign: things go to the party loot or another player (components/PartyLoot.jsx).
  const loot = usePartyLoot()
  const [sending, setSending] = useState(null) // { item } | { coins: true }
  const [basing, setBasing] = useState(null) // a generic magic armor or weapon whose base is being picked
  // Entries saved before items had effects (or added by the AI) get them from the item list once it loads.
  const { data: itemList } = useAsync(getItemList, [])
  useEffect(() => {
    if (!itemList) return
    const stale = c.inventory.some((it) => refreshEntry(it, itemList, library.items) !== it)
    if (stale) update((x) => ({ ...x, inventory: x.inventory.map((it) => refreshEntry(it, itemList, library.items)) }))
  }, [itemList, library.items, c.inventory, update])
  const equip = (it) => {
    // "Armor (light, medium, or heavy)", "Weapon (any)": which armor or weapon it is, the first time.
    if (!it.equipped && it.effects?.choose && !it.armor && !it.damage) setBasing(it)
    else setItem(it.id, { equipped: !it.equipped })
  }
  return (
    <Box label="Equipment" className="ps-equipment" onEdit={() => build.open('equipment')} todo={build.todo('equipment') && 'Starting equipment'}>
      <div className="ps-equipment__grid">
        <div className="ps-coins">
          {COINS.map((coin) => (
            <label key={coin} className="ps-coin">
              <span className="ps-coin__name">{coin.toUpperCase()}</span>
              <input className="ps-coin__input" inputMode="numeric" aria-label={coin.toUpperCase()} value={c.coins[coin] || ''} placeholder="0" onChange={(e) => update((x) => ({ ...x, coins: { ...x.coins, [coin]: Number(e.target.value.replace(/\D/g, '')) || 0 } }))} />
            </label>
          ))}
          {loot && (
            <button type="button" className="btn btn--ghost btn--sm ps-coins__send" onClick={() => setSending({ coins: true })} title="Give coins to the party loot or another player">
              <HandCoins size={14} /> Give
            </button>
          )}
        </div>
        <div className="ps-items">
          <ul className="ps-item-list">
            {c.inventory.map((it) => (
              <li key={it.id} className={cx('ps-item', declined.is(`items:${it.index}`) && 'is-declined')}>
                <input className="ps-item__count" inputMode="numeric" aria-label={`How many ${it.name}`} value={it.count} onChange={(e) => setItem(it.id, { count: Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
                <button type="button" className="ps-item__name" title={`View ${it.name}`} onClick={() => openDetails(inventoryDetails(it))}>
                  {it.name}
                  {it.baseName && <span className="faint"> ({it.baseName})</span>}
                  {declined.is(`items:${it.index}`) && <DeclinedMark />}
                  <Eye size={13} className="ps-item__eye" aria-hidden="true" />
                </button>
                {(it.armor || it.damage || it.effects) && (
                  <button type="button" className={cx('ps-item__equip', it.equipped && 'is-on')} aria-pressed={!!it.equipped} title={it.equipped ? 'Equipped (click to take off)' : 'Not equipped (click to equip)'} onClick={() => equip(it)}>
                    {it.equipped ? 'Equipped' : 'Equip'}
                  </button>
                )}
                {loot && (
                  <button type="button" className="ps-item__send" aria-label={`Give ${it.name}`} title="Give to the party loot or another player" onClick={() => setSending({ item: it })}>
                    <Send size={13} />
                  </button>
                )}
                <button type="button" className="ps-item__remove" aria-label={`Remove ${it.name}`} title="Remove" onClick={() => update((x) => ({ ...x, inventory: x.inventory.filter((i) => i.id !== it.id) }))}>
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
          </ul>
          <ItemPicker allowOwn customItems={library.items} onSelect={(item) => update((x) => ({ ...x, inventory: [...x.inventory, inventoryItem(item, 1, uid())] }))} placeholder="Add an item…" />
        </div>
      </div>
      {basing && (
        <BaseItemDialog
          item={basing}
          options={baseOptions(basing.effects, (itemList || []).filter((x) => x.source === 'mundane'))}
          onClose={() => setBasing(null)}
          onPick={(base) => {
            setItem(basing.id, { ...baseFields(base), baseName: base.name, equipped: true })
            setBasing(null)
          }}
        />
      )}
      {sending && loot && (
        <LootMoveDialog
          open
          title={sending.item ? `Give ${sending.item.name}` : 'Give coins'}
          item={sending.item || null}
          coins={sending.coins ? c.coins : null}
          destinations={sendDestinations(loot.view)}
          confirmLabel="Give"
          onClose={() => setSending(null)}
          onSubmit={({ count, coins, to }) => loot.run(sendBody({ itemId: sending.item?.id, count, coins, to }))}
        />
      )}
    </Box>
  )
}

/** Which armor or weapon a generic magic one is ("Armor, +1" as plate), asked the first time it's equipped. */
function BaseItemDialog({ item, options, onClose, onPick }) {
  const [pick, setPick] = useState(null)
  const armor = item.effects.kind === 'armor'
  const chosen = options.find((o) => o.index === pick)
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Equip ${item.name}`}
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--gold" disabled={!chosen} onClick={() => onPick(chosen)}>
            Equip
          </button>
        </>
      }
    >
      <Field label={armor ? 'Which armor is it?' : 'Which weapon is it?'}>
        <Autocomplete
          value={pick}
          onChange={setPick}
          options={options.map((o) => ({ value: o.index, label: o.name, meta: o.armorClass ? `AC ${o.armorClass}` : o.damage || '' }))}
          placeholder={options.length ? 'Choose…' : 'Loading…'}
        />
      </Field>
    </Modal>
  )
}

/** A limited-use tracker: bubbles for a few uses, or a number for a pool of points (or many uses). */
function Tracker({ r, used, setUsed }) {
  if (r.pool || r.max > 12) return <PoolInput r={r} used={used} setUsed={setUsed} />
  return <Uses max={r.max} used={used} label={r.label} onChange={setUsed} />
}

/**
 * "N left / max" for pools and big counts. What's typed is kept as typed until the box is left
 * (or Enter), then clamped to 0..max: clamping each keystroke made it impossible to type over.
 */
function PoolInput({ r, used, setUsed }) {
  const left = Math.max(0, r.max - used)
  const [draft, setDraft] = useState(null)
  const commit = () => {
    if (draft === null) return
    const n = Number(draft.replace(/\D/g, ''))
    if (draft.trim() !== '' && Number.isFinite(n)) setUsed(r.max - Math.min(r.max, Math.max(0, n)))
    setDraft(null)
  }
  return (
    <span className="ps-pool">
      <input
        className="ps-pool__input"
        inputMode="numeric"
        aria-label={`${r.label} left`}
        value={draft ?? left}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setDraft(null)
            requestAnimationFrame(() => e.target.blur())
          }
        }}
      />
      <span className="muted">/ {r.max}</span>
    </span>
  )
}

/** Shown beside a "Uses" box: the number the text gives, if any (as on the homebrew editor). */
const USES_HINT_CTX = { mod: () => 0, profBonus: 2, level: 1, classLevel: () => 1 }

/**
 * A feature the player writes on the sheet themselves, as on paper: a name, its text, and
 * optionally how many uses it has (blank: read from the text) and when they come back.
 */
function CustomFeatureDialog({ editing, onClose, onSave, onRemove }) {
  const [draft, setDraft] = useState(null)
  const open = !!editing
  const f = draft || { name: editing?.name || '', desc: editing?.desc || '', usesMax: editing?.uses ? String(editing.uses.max) : '', usesReset: editing?.uses?.reset || 'long' }
  const set = (patch) => setDraft({ ...f, ...patch })
  const close = () => {
    setDraft(null)
    onClose()
  }
  const fromText = featureUses(f.desc, USES_HINT_CTX)
  const save = () => {
    if (!f.name.trim()) return
    const uses = f.usesMax.trim() !== '' ? { max: Math.max(0, Number(f.usesMax) || 0), reset: f.usesReset } : null
    onSave({ id: editing.id || uid(), name: f.name.trim(), desc: f.desc.trim(), ...(uses && { uses }) })
    close()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title={editing?.id ? `Edit ${editing.name}` : 'Add your own feature'}
      footer={
        <>
          {editing?.id && (
            <button type="button" className="btn btn--ghost ps-custom__remove" onClick={() => { onRemove(editing); close() }}>
              <Trash2 size={15} /> Remove
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" disabled={!f.name.trim()} onClick={save}>
            <Check size={15} /> {editing?.id ? 'Save' : 'Add feature'}
          </button>
        </>
      }
    >
      <div className="ps-custom">
        <p className="muted">Anything you'd write on a paper sheet: a DM's boon, a house rule, a feature from another book. The app shows it with your features; it doesn't change other numbers (type those over with Edit numbers).</p>
        <Field label="Name">
          <input className="input" value={f.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Lucky charm" />
        </Field>
        <Field label="What it does">
          <textarea className="textarea" rows={5} value={f.desc} onChange={(e) => set({ desc: e.target.value })} placeholder="Markdown works." />
        </Field>
        <div className="ps-custom__uses">
          <Field label="Uses" hint={f.usesMax.trim() !== '' ? 'Set by hand. 0 means no tracker.' : fromText ? `From the text: ${fromText.max}. Type a number to change it.` : 'Leave empty for none, or type how many.'}>
            <input className="input" inputMode="numeric" value={f.usesMax} placeholder={fromText ? String(fromText.max) : 'None'} onChange={(e) => set({ usesMax: e.target.value.replace(/[^0-9]/g, '') })} />
          </Field>
          <Field label="Comes back after a">
            <Segmented value={f.usesReset} onChange={(usesReset) => set({ usesReset })} label="Comes back after a" options={[{ value: 'short', label: 'Short rest' }, { value: 'long', label: 'Long rest' }]} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

function Features({ sheet, character, update, build }) {
  const declined = useDeclined()
  const { openDetails, confirm } = useUi()
  const [customEditing, setCustomEditing] = useState(null) // a custom feature being added ({}) or edited
  const saveCustom = (f) => update((c) => ({ ...c, customFeatures: (c.customFeatures || []).some((x) => x.id === f.id) ? c.customFeatures.map((x) => (x.id === f.id ? f : x)) : [...(c.customFeatures || []), f] }))
  const removeCustom = async (f) => {
    if (!(await confirm({ title: `Remove ${f.name}?`, message: 'It comes off your sheet, with its tracker.', confirmLabel: 'Remove', tone: 'danger' }))) return
    update((c) => {
      const resources = { ...c.resources }
      delete resources[`uses:custom:custom:${f.id}`] // its tracker
      return { ...c, customFeatures: (c.customFeatures || []).filter((x) => x.id !== f.id), resources }
    })
  }
  // Taking a feat off: one given outside an improvement just goes; one taken at an Ability Score
  // Improvement leaves that improvement open again (the sheet then asks for scores or another feat).
  const removeFeat = async (f) => {
    const extra = f.featHost.startsWith('extra-feat:')
    const ok = await confirm({
      title: `Remove ${f.name}?`,
      message: extra
        ? 'Its effects come off your sheet.'
        : `Its effects come off your sheet, and your ${f.asiLabel || 'Ability Score Improvement'} is open again: choose ability scores or another feat.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    })
    if (!ok) return
    update((c) =>
      extra
        ? { ...c, extraFeats: (c.extraFeats || []).filter((x) => `extra-feat:${x.id}` !== f.featHost) }
        : { ...c, choices: Object.fromEntries(Object.entries(c.choices).filter(([id]) => id !== f.featHost)) },
    )
  }
  const featureTodo = sheet.todo.find((ch) => ['feature', 'trait', 'spell'].includes(ch.kind) || ch.step === 'feats') || (!sheet.progress.class && sheet.classes.length > 0 && !sheet.todo.some((ch) => ch.step === 'class') ? { step: 'class' } : null)
  const used = (key) => Number(character.resources?.[key]) || 0
  const setUsed = (key, n) => update((x) => ({ ...x, resources: { ...x.resources, [key]: n } }))
  const byFeature = new Map(sheet.resources.filter((r) => r.feature).map((r) => [r.feature, r]))
  const shown = new Set(sheet.features.map((f) => `${f.kind}:${f.index}`))
  // derive lists them in the order they were gained; the player can sort by name or by source instead
  const [sort, setSort] = useFeatureSort()
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const matches = (f) => !q || [f.name, f.source, f.desc, f.picked].some((t) => String(t || '').toLowerCase().includes(q))
  const KIND_ORDER = { trait: 0, feature: 1, background: 2, feat: 3, custom: 4 }
  const sorted =
    sort === 'name'
      ? [...sheet.features].sort((a, b) => a.name.localeCompare(b.name))
      : sort === 'source'
        ? [...sheet.features].sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.source.localeCompare(b.source, undefined, { numeric: true }) || a.name.localeCompare(b.name))
        : sheet.features
  const loose = sheet.resources.filter((r) => !r.feature || !shown.has(r.feature))
  return (
    <Box label="Features & traits" className="ps-features" onEdit={() => build.open(featureTodo?.step || 'class')} todo={featureTodo && (featureTodo.label || stepNeed('class', character, sheet))}>
      {/* Trackers without a feature of their own to sit beside */}
      {loose.length > 0 && (
        <div className="ps-resources">
          {loose.map((r) => (
            <div key={r.id} className="ps-tracker">
              <span>
                {r.label} <span className="muted">({r.reset} rest)</span>
              </span>
              <Tracker r={r} used={used(r.id)} setUsed={(n) => setUsed(r.id, n)} />
            </div>
          ))}
        </div>
      )}
      {sheet.features.length > 1 && (
        <div className="ps-features__sort">
          <input className="input ps-features__search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search features…" aria-label="Search features" />
          <FeatureSort sort={sort} setSort={setSort} />
        </div>
      )}
      {q && !sorted.some(matches) && <p className="muted small">No features match “{query.trim()}”.</p>}
      <ul className="ps-feature-list">
        {sorted.filter(matches).map((f) => {
          const r = byFeature.get(`${f.kind}:${f.index}`)
          return (
            <li key={`${f.kind}:${f.index}`} className={cx((r || f.featHost || f.customId) && 'has-uses', declined.is(f.from) && 'is-declined')}>
              <button type="button" className="ps-feature" onClick={() => openDetails({ type: 'text', name: f.name, subtitle: f.source, desc: f.desc, ...(f.homebrewFeat && { homebrew: { kind: 'feats', index: f.homebrewFeat } }) })}>
                <span className="ps-feature__name">
                  {f.name}
                  {f.picked && <span className="ps-feature__picked">: {f.picked.join(', ')}</span>}
                  {declined.is(f.from) && <DeclinedMark />}
                </span>
                <span className="ps-feature__source">{f.source}</span>
                <Eye size={13} className="ps-feature__eye" aria-hidden="true" />
              </button>
              {r && (
                <span className="ps-feature__uses" title={`${r.pool ? 'Points' : 'Uses'} left; back after a ${r.reset} rest`}>
                  <Tracker r={r} used={used(r.id)} setUsed={(n) => setUsed(r.id, n)} />
                </span>
              )}
              {f.featHost && (
                <button type="button" className="ps-feature__remove" title={`Remove ${f.name}`} aria-label={`Remove ${f.name}`} onClick={() => removeFeat(f)}>
                  <Trash2 size={13} />
                </button>
              )}
              {f.customId && (
                <button type="button" className="ps-feature__remove" title={`Edit ${f.name}`} aria-label={`Edit ${f.name}`} onClick={() => setCustomEditing((character.customFeatures || []).find((x) => x.id === f.customId) || null)}>
                  <Pencil size={13} />
                </button>
              )}
            </li>
          )
        })}
        {!sheet.features.length && <li className="muted">Your race, class and background features appear here.</li>}
      </ul>
      {/* A feat from a variant race or the DM: added at the foot of the Ability scores step. */}
      <button
        type="button"
        className="btn btn--ghost btn--sm ps-features__add"
        onClick={build.addFeat}
      >
        <Plus size={14} /> Add a feat
      </button>
      {/* New features of the player's own are homebrew feats now; the dialog still edits ones written before. */}
      <CustomFeatureDialog editing={customEditing} onClose={() => setCustomEditing(null)} onSave={saveCustom} onRemove={removeCustom} />
    </Box>
  )
}

const ARMOR = /armor|shield/i
const WEAPON = /weapon|sword|bow|axe|hammer|dagger|dart|sling|staff|crossbow|club|mace|spear|javelin|sickle|scimitar|rapier|whip|flail|lance|maul|pike|trident|morningstar|glaive|halberd|net/i

function OtherProficiencies({ character, sheet, update, build }) {
  const [open, setOpen] = useState(false)
  const profTodo = sheet.todo.find((ch) => ch.kind === 'language' || (ch.kind === 'proficiency' && !ch.from.some((o) => o.index.startsWith('skill-'))))
  const armor = sheet.proficiencies.filter((p) => ARMOR.test(p.name))
  const weapons = sheet.proficiencies.filter((p) => !ARMOR.test(p.name) && WEAPON.test(p.name))
  const other = sheet.proficiencies.filter((p) => !ARMOR.test(p.name) && !WEAPON.test(p.name))
  const groups = [
    ['Armor', armor],
    ['Weapons', weapons],
    ['Tools and other', other],
  ]
  return (
    <Box
      label="Other proficiencies & languages"
      className="ps-other"
      onEdit={() => setOpen(true)}
      todo={profTodo?.label}
      editIcon={Pencil}
      editTitle="Edit your proficiencies and languages"
    >
      {groups.map(([label, ps]) =>
        ps.length ? (
          <p key={label} className="ps-other__group">
            <strong>{label}.</strong> {ps.map((p) => p.name + (p.expert ? ' (expertise)' : '')).join(', ')}
          </p>
        ) : null,
      )}
      <p className="ps-other__group">
        <strong>Languages.</strong> {sheet.languages.join(', ') || '—'}
      </p>
      <OtherProficienciesDialog open={open} onClose={() => setOpen(false)} sheet={sheet} update={update} todo={profTodo} build={build} />
    </Box>
  )
}

/**
 * Edit the list as written, like a paper sheet: anything can be added, and anything taken off, even
 * what the rules give (withOtherList keeps track of both). An open rules choice is offered too.
 */
// Quick picks in the Proficiencies & languages dialog, spelled as the SRD spells them (so a pick
// matches a proficiency the rules give rather than sitting beside it). Anything else can be typed.
const COMMON_PROFICIENCIES = [
  'Light Armor', 'Medium Armor', 'Heavy Armor', 'Shields', 'Simple Weapons', 'Martial Weapons',
  "Thieves' Tools", 'Herbalism Kit', 'Disguise Kit', 'Forgery Kit', "Navigator's Tools", "Poisoner's Kit",
  "Smith's Tools", "Tinker's Tools", "Alchemist's Supplies", "Brewer's Supplies", "Cook's Utensils",
  "Carpenter's Tools", "Mason's Tools", "Leatherworker's Tools", "Calligrapher's Supplies", "Cartographer's Tools",
  'Dice Set', 'Playing Card Set', 'Musical instrument', 'Vehicles (Land)', 'Vehicles (Water)',
]
const COMMON_LANGUAGES = ['Common', 'Dwarvish', 'Elvish', 'Giant', 'Gnomish', 'Goblin', 'Halfling', 'Orc', 'Abyssal', 'Celestial', 'Deep Speech', 'Draconic', 'Infernal', 'Primordial', 'Sylvan', 'Undercommon']

/**
 * Multi-select chips: the ones you have come first (selected), then the common picks and any
 * the rules gave that you took off; a click toggles one. The box at the end adds a chip of
 * your own, selected. `have` and `onChange` work in names (the whole list as it should read).
 */
function ChipPicker({ label, have, options, onChange }) {
  const [draft, setDraft] = useState('')
  const lower = new Set(have.map((n) => n.toLowerCase()))
  const seen = new Set(lower)
  const others = options.filter((o) => {
    const k = o.toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const toggle = (name) => onChange(lower.has(name.toLowerCase()) ? have.filter((n) => n.toLowerCase() !== name.toLowerCase()) : [...have, name])
  const add = () => {
    const names = draft.split(',').map((t) => t.trim()).filter((t) => t && !lower.has(t.toLowerCase()))
    if (names.length) onChange([...have, ...names])
    setDraft('')
  }
  return (
    <div className="ps-chips" role="group" aria-label={label}>
      {[...have.map((n) => [n, true]), ...others.map((n) => [n, false])].map(([name, on]) => (
        <button key={name} type="button" className={cx('chip ps-chips__chip', on && 'is-active')} aria-pressed={on} onClick={() => toggle(name)}>
          {on && <Check size={12} aria-hidden="true" />} {name}
        </button>
      ))}
      <input
        className="ps-chips__add"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add()
          }
        }}
        onBlur={add}
        placeholder="+ Add…"
        aria-label={`Add a ${label.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '')}`}
      />
    </div>
  )
}

function OtherProficienciesDialog({ open, onClose, sheet, update, todo, build }) {
  const set = (kind) => (names) => update((x) => withOtherList(x, sheet, kind, names))
  const profNames = sheet.proficiencies.map((p) => p.name)
  const langNames = sheet.languageList.map((l) => l.name)
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="Proficiencies & languages"
      footer={
        <button type="button" className="btn btn--primary" onClick={onClose}>
          <Check size={16} /> Done
        </button>
      }
    >
      <div className="ps-other-edit">
        <p className="muted small">
          Tap to add or take off; yours are at the top. Add anything else at the end. A skill or saving throw typed here (“Stealth”) marks that circle instead.
        </p>
        {todo && (
          <div className="ps-other-edit__todo">
            <Sparkles size={15} aria-hidden="true" />
            <span className="grow">
              Still to choose: <strong>{todo.label}</strong>
            </span>
            <button
              type="button"
              className="btn btn--gold btn--sm"
              onClick={() => {
                onClose()
                build.open(todo.step)
              }}
            >
              Choose <ArrowRight size={14} />
            </button>
          </div>
        )}
        {/* A div, not Field: a <label> passes clicks on its blank space to its first button (a chip) */}
        <div className="field">
          <span className="field__label">Proficiencies</span>
          <ChipPicker label="Proficiencies" have={profNames} options={[...sheet.proficienciesRemoved.map((r) => r.name), ...COMMON_PROFICIENCIES]} onChange={set('proficiencies')} />
        </div>
        <div className="field">
          <span className="field__label">Languages</span>
          <ChipPicker label="Languages" have={langNames} options={[...sheet.languagesRemoved.map((r) => r.name), ...COMMON_LANGUAGES]} onChange={set('languages')} />
        </div>
      </div>
    </Modal>
  )
}

/** The sort icon in Features & traits: a click floats the sort switch beside it. */
function FeatureSort({ sort, setSort }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  const current = FEATURE_SORTS.find((o) => o.value === sort)?.label
  return (
    <span className="ps-features__sort-wrap" ref={ref}>
      <button type="button" className={cx('btn btn--ghost btn--icon btn--sm', open && 'is-active')} onClick={() => setOpen((o) => !o)} title={`Sort: ${current}`} aria-label={`Sort features (now ${current})`} aria-expanded={open}>
        <ArrowDownUp size={15} />
      </button>
      {open && (
        <div className="menu ps-features__sort-menu">
          <Segmented
            size="sm"
            label="Sort features"
            value={sort}
            onChange={(v) => {
              setSort(v)
              setOpen(false)
            }}
            options={FEATURE_SORTS}
          />
        </div>
      )}
    </span>
  )
}

/* ---------- page 3: spellcasting ---------- */

/** Spells a race gives by choice (High Elf Cantrip): always known, marked with where they're from. */
function raceSpellsOf(sheet) {
  return sheet.choices.race
    .filter((ch) => ch.kind === 'spell')
    .flatMap((ch) =>
      ch.picks.map((index) => {
        const o = ch.from.find((x) => x.index === index)
        return { index, name: o?.name || index, level: o?.level ?? 0, class: 'race', always: true, from: ch.label }
      }),
    )
    .concat((sheet.featSpells || []).map((sp) => ({ ...sp, class: 'feat', always: true, from: sp.feat })))
}

function SpellPage({ character, sheet, update, numProps, build }) {
  const declined = useDeclined()
  const { openDetails } = useUi()
  const c = character
  const list = c.spells.list || []
  const slotUsed = (lv) => Number(c.spells.slotsUsed?.[lv]) || 0
  const setSlot = (lv, n) => update((x) => ({ ...x, spells: { ...x.spells, slotsUsed: { ...x.spells.slotsUsed, [lv]: n } } }))
  const pactUsed = Number(c.resources?.pact) || 0
  // A subclass's bonus spells are listed by the class level that grants them; the spell's own
  // level comes from the spell list (or, for a spell it doesn't know, from the class's pace).
  const allSpells = useSpellList().data || []
  const spellLevels = new Map(allSpells.flatMap((s) => [[s.index, s.level], [s.name.toLowerCase(), s.level]]))
  const spellNames = new Map(allSpells.map((s) => [s.index, s.name]))
  const spellLevelOf = (s, k) => {
    const found = spellLevels.get(s.spell.index) ?? spellLevels.get(s.spell.name.toLowerCase())
    if (found !== undefined) return found
    const type = k.def.casterType || CASTER_TYPE[k.index] || 'full'
    return Math.min(9, type === 'half' ? Math.ceil(s.level / 4) : Math.ceil(s.level / 2))
  }
  const domain = sheet.classes.flatMap((k) => (k.subclass?.spells || []).filter((s) => !s.level || s.level <= k.level).map((s) => ({ index: s.spell.index, name: s.spell.name, level: spellLevelOf(s, k), class: k.index, always: true })))
  // A feature's spell of any level (Magical Secrets) takes its level from the spell list.
  const race = raceSpellsOf(sheet).map((s) => ({ ...s, name: spellNames.get(s.index) || s.name, level: s.level ?? spellLevels.get(s.index) ?? 0 }))
  const marks = sheet.spellMarks || {}
  // A class spell from outside its list or level (allowed, as on paper) gets a note.
  const outside = (s) => {
    if (s.always || s.from || !allSpells.length) return null
    const e = sheet.casting.find((x) => x.classIndex === s.class)
    return e ? spellOutside(e, s, allSpells) : null
  }
  const preparesFor = (classIndex) => (sheet.casting.find((e) => e.classIndex === classIndex)?.prepared ?? null) !== null
  const togglePrepared = (s) => update((x) => ({ ...x, spells: { ...x.spells, list: x.spells.list.map((y) => (y.index === s.index && y.class === s.class ? { ...y, prepared: !y.prepared } : y)) } }))
  const classLabel = sheet.casting.map((e) => e.className).join(' / ')

  const level = (lv) => {
    // A race's spell (High Elf Cantrip) comes first and wins; a class pick of the same spell isn't shown twice.
    const fromRace = race.filter((s) => s.level === lv)
    const spells = [...fromRace, ...list.filter((s) => s.level === lv && !fromRace.some((x) => x.index === s.index)), ...domain.filter((s) => s.level === lv && !list.some((x) => x.index === s.index) && !fromRace.some((x) => x.index === s.index))]
    const slots = lv === 0 ? null : sheet.slots[lv - 1]
    const pact = sheet.pact && sheet.pact.level === lv ? sheet.pact : null
    if (lv > 0 && !slots && !pact && !spells.length) return null
    return (
      <section key={lv} className="ps-spell-level">
        <header className="ps-spell-level__head">
          <span className="ps-spell-level__number">{lv}</span>
          {lv === 0 ? (
            <span className="ps-spell-level__title">Cantrips</span>
          ) : (
            <span className="ps-spell-level__slots">
              <span className="ps-spell-level__total">
                <Num {...numProps} section="spells" label={`Level ${lv} slots`} value={slots} overrideKey={`slots.${lv}`} />
                <span className="ps-spell-level__label">Slots total</span>
              </span>
              <span className="ps-spell-level__used">
                {slots > 0 && <Uses max={slots} used={slotUsed(lv)} label={`Level ${lv} slots expended`} onChange={(n) => setSlot(lv, n)} />}
                {pact && <Uses max={pact.count} used={pactUsed} label="Pact magic slots expended" onChange={(n) => update((x) => ({ ...x, resources: { ...x.resources, pact: n } }))} />}
                <span className="ps-spell-level__label">{pact ? 'Pact slots expended' : 'Slots expended'}</span>
              </span>
            </span>
          )}
        </header>
        <ul className="ps-spell-lines">
          {spells.map((s) => {
            const prepares = lv > 0 && !s.always && preparesFor(s.class)
            return (
              <li key={`${s.class}:${s.index}`} className={cx('ps-spell-line', declined.spell(s) && 'is-declined')}>
                {lv > 0 &&
                  (prepares ? (
                    <button type="button" className={cx('ps-row__dot ps-row__dot--button', s.prepared && 'is-on')} aria-pressed={!!s.prepared} aria-label={`${s.name}: ${s.prepared ? 'prepared' : 'not prepared'}`} title={s.prepared ? 'Prepared' : 'Not prepared (click to prepare)'} onClick={() => togglePrepared(s)} />
                  ) : (
                    <span className="ps-row__dot is-on" title={s.always ? 'Always prepared' : 'Known'} />
                  ))}
                <button type="button" className="ps-spell-line__name" onClick={() => openDetails({ type: 'spell', index: s.index, name: s.name })}>
                  {s.name}
                  {declined.spell(s) && <DeclinedMark />}
                  {s.from ? <span className="ps-spell-line__note"> {s.from}</span> : s.always && <span className="ps-spell-line__note"> always prepared</span>}
                  {marks[s.index] && <span className="ps-spell-line__note"> · {marks[s.index]}</span>}
                  {outside(s) && <span className="ps-spell-line__note ps-spell-line__note--outside" title="Allowed by your DM? It’s outside what your class offers."> · {outside(s)}</span>}
                  <Eye size={13} className="ps-item__eye" aria-hidden="true" />
                </button>
              </li>
            )
          })}
          {!spells.length && <li className="ps-spell-line ps-spell-line--empty" />}
        </ul>
      </section>
    )
  }

  return (
    <div className="ps-page ps-page--spells">
      <header className="ps-header">
        <button type="button" className={cx('ps-header__name ps-header__name--button', build.todo('spells') && 'is-todo')} onClick={() => build.open('spells')}>
          <span className="ps-header__value ps-header__value--name">{classLabel || ' '}</span>
          <span className="ps-header__label">
            Spellcasting class · <span className="ps-header__action">{build.todo('spells') ? <><Sparkles size={11} /> Choose spells</> : <>Change spells <Hammer size={10} /></>}</span>
          </span>
        </button>
        <div className="ps-header__box ps-header__box--spells">
          {sheet.casting.map((e) => (
            <div key={e.classIndex} className="ps-spell-stats">
              {sheet.casting.length > 1 && <span className="ps-spell-stats__class">{e.className}</span>}
              <div className="ps-spell-stat">
                <span className="ps-spell-stat__value">{ABILITY_NAMES[e.ability]}</span>
                <span className="ps-header__label">Spellcasting ability</span>
              </div>
              <div className="ps-spell-stat">
                <Num {...numProps} section="spells" size="mid" label={`${e.className} spell save DC`} value={e.dc} overrideKey={`spellDc.${e.classIndex}`} />
                <span className="ps-header__label">Spell save DC</span>
              </div>
              <div className="ps-spell-stat">
                <Num {...numProps} section="spells" size="mid" label={`${e.className} spell attack bonus`} value={e.attack} format={signed} overrideKey={`spellAttack.${e.classIndex}`} roll={d20(e.attack)} rollLabel={`${character.name}: ${e.className} spell attack`} />
                <span className="ps-header__label">Spell attack bonus</span>
              </div>
              {e.prepared !== null && (
                <div className="ps-spell-stat">
                  <span className="ps-spell-stat__value">
                    {list.filter((s) => s.class === e.classIndex && s.level > 0 && s.prepared).length} of {e.prepared}
                  </span>
                  <span className="ps-header__label">Prepared</span>
                </div>
              )}
            </div>
          ))}
        </div>
      </header>
      <div className="ps-spell-columns">{[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(level).filter(Boolean)}</div>
    </div>
  )
}

/* ---------- the sheet ---------- */

const jump = (id) => (e) => {
  e.preventDefault()
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/**
 * How many columns page 1 has room for (3, 2 or 1), from the sheet's own width. The same widths
 * as the `sheet` container queries in styles/characters.css (1020px, 640px): with two
 * columns the boxes are arranged differently (see SheetView), which CSS alone can't do without
 * leaving gaps.
 */
function useSheetColumns(ref) {
  const [columns, setColumns] = useState(3)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const measure = () => {
      const width = el.getBoundingClientRect().width
      setColumns(width > 1020 ? 3 : width > 640 ? 2 : 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return columns
}

export default function SheetView({ character, sheet, rules, update, declined: declinedList = [], dmName = '' }) {
  const rootRef = useRef(null)
  const columns = useSheetColumns(rootRef)
  const [editing, setEditing] = useState(null) // the build step open in the dialog
  const [big] = useBigNumber() // set on the Player settings page
  const [levelling, setLevelling] = useState(false)
  const [unlevelling, setUnlevelling] = useState(false)
  const { library, update: updateLibrary } = useLibrary()
  const { toast, confirm } = useUi()
  const importRef = useRef(null)
  const declined = useMemo(() => {
    const keys = new Set(declinedList.map((h) => `${h.section}:${h.key}`))
    // Spells added to a class's list by a declined spell list addition: by class, then index or name.
    const listed = new Map()
    for (const h of declinedList) {
      if (h.section !== 'spellLists') continue
      const list = (library.spellLists || []).find((l) => l.index === h.key)
      if (list) listed.set(list.class, new Set((list.spells || []).flatMap((x) => [x.index, String(x.name || '').toLowerCase()])))
    }
    return {
      dm: dmName,
      list: declinedList,
      is: (key) => !!key && keys.has(key),
      spell: (sp) => keys.has(`spells:${sp.index}`) || !!listed.get(sp.class)?.has(sp.index) || !!listed.get(sp.class)?.has(String(sp.name || '').toLowerCase()),
    }
  }, [declinedList, library.spellLists, dmName])
  // The character as a JSON file (with the homebrew it uses), for the Import button on Characters.
  const exportCharacter = () => {
    const blob = new Blob([JSON.stringify(characterFile(character, library), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${(character.name || 'character').replace(/[^\w-]+/g, '-').toLowerCase()}-codex-character.json`
    link.click()
    URL.revokeObjectURL(url)
    toast('Character downloaded', { tone: 'success' })
  }
  // Import over this character: a character file replaces everything on the sheet (after a
  // clear warning). Its homebrew joins the library, as with Import on Characters.
  const importOver = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const { character: imported, homebrew } = await readCharacterFile(file)
      const ok = await confirm({
        title: `Replace ${character.name || 'this character'} with “${imported.name}”?`,
        message: `Everything in the file overwrites this sheet: name, race, class and levels, ability scores, hit points, spells, inventory, coins, notes and every other detail. What’s on the sheet now is lost and can’t be brought back${character.campaignId ? '. The character stays in its campaign, keeping any conditions the DM set' : ''}. Export this character first if you might want it again.`,
        confirmLabel: 'Overwrite this character',
        tone: 'danger',
      })
      if (!ok) return
      if (Object.values(homebrew).some((list) => Array.isArray(list) && list.length)) updateLibrary((l) => mergeIntoLibrary(l, homebrew))
      update((c) => withImportedCharacter(c, imported))
      toast(`Imported “${imported.name}” over this character`, { tone: 'success' })
    } catch (error) {
      toast(error.message, { tone: 'danger' })
    }
  }
  const [addingFeat, setAddingFeat] = useState(false)
  const build = { open: (step) => (step === 'feats' ? setAddingFeat(true) : setEditing(step)), addFeat: () => setAddingFeat(true), todo: (step) => !stepDone(step, character, sheet) }
  const [editingNumbers, setEditingNumbers] = useState(false) // every number on the sheet is an input
  const edit = { is: () => editingNumbers }
  const numProps = { sheet, update, edit }
  const props = { character, sheet, update, numProps, build }
  const next = nextOpenStep(character, sheet)
  const nextAfter = editing && nextOpenStep(character, sheet, editing)
  const editingStep = STEPS.find((s) => s.id === editing)

  const hasSpells = sheet.casting.length > 0 || (character.spells.list || []).length > 0 || raceSpellsOf(sheet).length > 0 || (sheet.featSpells || []).length > 0

  return (
    <DeclinedContext.Provider value={declined}>
    <div className="ps" ref={rootRef}>
      <div className="ps-toolbar">
        <nav className="ps-toolbar__pages" aria-label="Sheet pages">
          <a href="#sheet-main" onClick={jump('sheet-main')}>
            Character
          </a>
          <a href="#sheet-details" onClick={jump('sheet-details')}>
            Details
          </a>
          {hasSpells && (
            <a href="#sheet-spells" onClick={jump('sheet-spells')}>
              Spellcasting
            </a>
          )}
        </nav>
        {canLevelUp(sheet) && (
          <button type="button" className="btn btn--sm btn--gold" onClick={() => setLevelling(true)} title="Take a new level, step by step">
            <ArrowUpCircle size={15} /> Level up
          </button>
        )}
        {canLevelDown(sheet) && (
          <button type="button" className="btn btn--sm btn--subtle btn--icon" onClick={() => setUnlevelling(true)} title="Remove a level (undo a level up)" aria-label="Remove a level">
            <ArrowDownCircle size={15} />
          </button>
        )}
        <button type="button" className="btn btn--sm btn--subtle" onClick={exportCharacter} title="Download this character as a file">
          <Upload size={15} /> Export
        </button>
        <button type="button" className="btn btn--sm btn--subtle" onClick={() => importRef.current?.click()} title="Replace this character with one from a character file (everything on the sheet is overwritten)">
          <Download size={15} /> Import
        </button>
        <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={importOver} />
        <button type="button" className={cx('btn btn--sm', editingNumbers ? 'btn--primary' : 'btn--subtle')} aria-pressed={editingNumbers} title="Type over any worked-out number. Your numbers are kept and marked." onClick={() => setEditingNumbers((v) => !v)}>
          {editingNumbers ? <Check size={15} /> : <Pencil size={15} />} {editingNumbers ? 'Done editing' : 'Edit numbers'}
        </button>
      </div>

      {declinedList.length > 0 && (
        <div className="ps-declined" role="status">
          <Ban size={18} className="ps-declined__icon" aria-hidden="true" />
          <p className="grow">
            <strong>{dmName || 'Your DM'} didn’t approve some of your homebrew:</strong> {declinedList.map((h) => `${h.name} (${SECTION_NOUNS[h.section]?.[0] || 'homebrew'})`).join(', ')}. Everything on the sheet that comes
            from it is marked in red. Change it and it goes back to them to look at again.
          </p>
        </div>
      )}

      {next && (
        <div className="ps-guide">
          <Sparkles size={18} className="ps-guide__icon" />
          <p className="grow">
            <strong>Build on the sheet.</strong> Parts outlined in gold still need a choice. Click one to make it, or any part to change it.
          </p>
          <button type="button" className="btn btn--primary btn--sm" onClick={() => setEditing(next.id)}>
            Next: {next.label}
            {stepNeed(next.id, character, sheet) && <span className="ps-guide__need"> · {stepNeed(next.id, character, sheet)}</span>}
            <ArrowRight size={15} />
          </button>
        </div>
      )}

      {/* Page 1 */}
      <div className="ps-page" id="sheet-main">
        <Header {...props} />
        {(() => {
          const left = (
            <>
              <div className="ps-left-top">
                <AbilityColumn {...props} bigScore={big === 'score'} />
                <SavesAndSkills {...props} />
              </div>
              <div className="ps-pill ps-pill--wide">
                <span className="ps-pill__mark ps-pill__mark--value">
                  <Num {...numProps} section="passive" label="Passive Wisdom (Perception)" value={sheet.passive.perception} overrideKey="passive.perception" />
                </span>
                <span className="ps-pill__label grow">Passive Wisdom (Perception)</span>
              </div>
              <OtherProficiencies {...props} />
            </>
          )
          const middle = (
            <>
              <Combat {...props} />
              <Attacks {...props} />
              <Equipment {...props} />
            </>
          )
          const personality = (
            <div className="ps-personality">
              <Box label="Personality traits">
                <Write {...props} field="personality" label="Personality traits" rows={3} />
              </Box>
              <Box label="Ideals">
                <Write {...props} field="ideals" label="Ideals" rows={2} />
              </Box>
              <Box label="Bonds">
                <Write {...props} field="bonds" label="Bonds" rows={2} />
              </Box>
              <Box label="Flaws">
                <Write {...props} field="flaws" label="Flaws" rows={2} />
              </Box>
            </div>
          )
          // Two columns: personality goes under the left column, features under the middle one,
          // so each side fills down on its own. Otherwise the paper sheet's three columns (one
          // column stacks them).
          return columns === 2 ? (
            <div className="ps-main">
              <div className="ps-col ps-col--left">
                {left}
                {personality}
              </div>
              <div className="ps-col ps-col--middle">
                {middle}
                <Features {...props} />
              </div>
            </div>
          ) : (
            <div className="ps-main">
              <div className="ps-col ps-col--left">{left}</div>
              <div className="ps-col ps-col--middle">{middle}</div>
              <div className="ps-col ps-col--right">
                {personality}
                <Features {...props} />
              </div>
            </div>
          )
        })()}
      </div>

      {/* Page 2 */}
      <div className="ps-page" id="sheet-details">
        <header className="ps-header">
          <NameBox character={character} update={update} />
          <div className="ps-header__box">
            {['age', 'height', 'weight', 'eyes', 'skin', 'hair'].map((f) => (
              <div key={f} className="ps-header__field">
                <input className="ps-header__input" aria-label={f} value={character.details[f] || ''} onChange={(e) => update((c) => ({ ...c, details: { ...c.details, [f]: e.target.value } }))} />
                <span className="ps-header__label">{f}</span>
              </div>
            ))}
          </div>
        </header>
        <div className="ps-details">
          <Box label="Character appearance" className="ps-details__appearance">
            <Write {...props} field="appearance" label="Character appearance" rows={10} />
          </Box>
          <Box label="Allies & organizations" className="ps-details__allies">
            <div className="ps-allies">
              <Write {...props} field="allies" label="Allies and organizations" rows={10} />
              <div className="ps-symbol">
                <span className="ps-header__label">Name</span>
                <input className="ps-line" aria-label="Symbol name" value={character.details.symbol || ''} onChange={(e) => update((c) => ({ ...c, details: { ...c.details, symbol: e.target.value } }))} />
                <span className="ps-symbol__label">Symbol</span>
              </div>
            </div>
          </Box>
          <Box label="Character backstory" className="ps-details__backstory">
            <Write {...props} field="backstory" label="Character backstory" rows={18} />
          </Box>
          <Box label="Additional features & traits" className="ps-details__more">
            <Write {...props} field="additionalFeatures" label="Additional features and traits" rows={8} />
          </Box>
          <Box label="Treasure" className="ps-details__treasure">
            <Write {...props} field="treasure" label="Treasure" rows={8} />
          </Box>
        </div>
      </div>

      {/* Page 3 */}
      {hasSpells && (
        <div id="sheet-spells">
          <SpellPage {...props} />
        </div>
      )}

      <Modal
        open={addingFeat}
        onClose={() => setAddingFeat(false)}
        title="Add a feat"
        size="lg"
        footer={
          <button type="button" className="btn btn--primary" onClick={() => setAddingFeat(false)}>
            <Check size={15} /> Done
          </button>
        }
      >
        {addingFeat && (
          <div className="ps-build">
            <BuildStep step="feats" character={character} sheet={sheet} rules={rules} update={update} />
          </div>
        )}
      </Modal>

      <Modal
        open={!!editingStep}
        onClose={() => setEditing(null)}
        title={editingStep?.label || ''}
        size="lg"
        footer={
          <>
            {nextAfter && (
              <button type="button" className="btn btn--ghost" onClick={() => setEditing(nextAfter.id)}>
                Next: {nextAfter.label}
                {stepNeed(nextAfter.id, character, sheet) && <span className="ps-guide__need"> · {stepNeed(nextAfter.id, character, sheet)}</span>}
                <ArrowRight size={15} />
              </button>
            )}
            <button type="button" className="btn btn--primary" onClick={() => setEditing(null)}>
              <Check size={15} /> Done
            </button>
          </>
        }
      >
        {editingStep && (
          <div className="ps-build">
            <BuildStep step={editingStep.id} character={character} sheet={sheet} rules={rules} update={update} />
          </div>
        )}
      </Modal>
      <LevelUp open={levelling} onClose={() => setLevelling(false)} character={character} sheet={sheet} rules={rules} update={update} />
      <LevelDown open={unlevelling} onClose={() => setUnlevelling(false)} character={character} sheet={sheet} rules={rules} update={update} />
    </div>
    </DeclinedContext.Provider>
  )
}
