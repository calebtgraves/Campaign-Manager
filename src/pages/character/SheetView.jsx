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
import { useState } from 'react'
import { ArrowRight, BedDouble, Check, Coffee, Eye, Hammer, Pencil, RotateCcw, Sparkles, Trash2 } from 'lucide-react'
import { ABILITIES, ABILITY_NAMES, inventoryItem, MAX_CHARACTER_NAME } from '../../lib/character'
import { signed } from '../../lib/characterRules'
import { COINS } from '../../lib/loot'
import { cx, uid } from '../../lib/util'
import { useUi } from '../../state/UiContext'
import { RollChip } from '../../components/Rollable'
import { ItemPicker } from '../../components/Pickers'
import { Modal, Segmented } from '../../components/ui'
import { BuildStep, nextOpenStep, STEPS, stepDone, stepNeed } from './Builder'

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

/** The pencil that turns a whole section's numbers into inputs (a check while editing). */
function EditToggle({ edit, section, label, className }) {
  const on = edit.is(section)
  return (
    <button type="button" className={cx('ps-edit-toggle', on && 'is-on', className)} aria-pressed={on} aria-label={on ? `Done editing ${label}` : `Edit ${label}`} title={on ? 'Done' : `Edit ${label}`} onClick={() => edit.toggle(section)}>
      {on ? <Check size={13} /> : <Pencil size={11} />}
    </button>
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
function EditLabel({ label, todo, onEdit }) {
  return (
    <button type="button" className={cx('ps-box__edit', todo && 'is-todo')} onClick={onEdit} title={todo ? `${label}: ${todo}` : `Change your build: ${label}`}>
      {label}
      {todo ? (
        <span className="ps-box__todo">
          <Sparkles size={11} aria-hidden="true" /> {todo}
        </span>
      ) : (
        <Hammer size={10} aria-hidden="true" />
      )}
    </button>
  )
}

/**
 * A bordered box with its label along the bottom, like the paper sheet's. With onEdit the
 * label opens a build step; with todo the box is outlined and its label says what's left.
 * `tools` (the section's edit pencil) sits on the top edge.
 */
function Box({ label, className, children, onEdit, todo, tools }) {
  return (
    <section className={cx('ps-box', className, todo && 'is-todo')}>
      {tools}
      <div className="ps-box__body">{children}</div>
      {onEdit ? (
        <h3 className="ps-box__label">
          <EditLabel label={label} todo={todo} onEdit={onEdit} />
        </h3>
      ) : (
        <h3 className="ps-box__label">{label}</h3>
      )}
    </section>
  )
}

/** A text box written straight on the sheet (a details field). */
function Write({ character, update, field, label, placeholder, rows = 4 }) {
  return (
    <textarea
      className="ps-write"
      aria-label={label}
      rows={rows}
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
  const field = (label, value, step, empty) => {
    const todo = build.todo(step)
    return (
      <div className="ps-header__field">
        <button type="button" className={cx('ps-header__value ps-header__pick', todo && 'is-todo')} onClick={() => build.open(step)} title={`Choose your ${label.toLowerCase()}`}>
          {value || (todo ? <span className="ps-header__empty"><Sparkles size={12} /> {empty}</span> : ' ')}
          {value && todo && <Sparkles size={12} className="ps-header__flag" aria-label="Something left to choose" />}
        </button>
        <span className="ps-header__label">{label}</span>
      </div>
    )
  }
  return (
    <header className="ps-header">
      <NameBox character={character} update={update} />
      <div className="ps-header__box">
        {field('Class & level', classLevel, 'class', 'Choose a class')}
        {field('Background', sheet.background?.name || (sheet.background ? 'Custom background' : ''), 'background', 'Choose a background')}
        <div className="ps-header__field">
          <input className="ps-header__input" aria-label="Player name" value={character.details.playerName || ''} onChange={(e) => update((c) => ({ ...c, details: { ...c.details, playerName: e.target.value } }))} />
          <span className="ps-header__label">Player name</span>
        </div>
        {field('Race', sheet.subrace?.name || sheet.race?.name, 'race', 'Choose a race')}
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
      <EditToggle edit={edit} section="abilities" label="ability scores" className="ps-edit-toggle--corner" />
      {ABILITIES.map((a) => {
        const ab = sheet.abilities[a]
        const check = ab.score === null ? null : d20(ab.mod)
        const checkLabel = `${character.name}: ${ABILITY_NAMES[a]} check`
        const mod = <span className="ps-ability__mod">{ab.score === null ? '—' : signed(ab.mod)}</span>
        const modShown = check && !editing ? <RollButton notation={check} label={checkLabel}>{mod}</RollButton> : mod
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

/** A save or skill: click the number or the name to roll it. */
function ProficiencyRow({ proficient, expert, dotTitle, value, name, roll, rollLabel, editing }) {
  return (
    <li className={cx('ps-row', proficient && 'is-proficient', expert && 'is-expert')}>
      <span className="ps-row__dot" title={dotTitle} />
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
        <EditToggle edit={edit} section="prof" label="proficiency bonus" />
      </div>
      <Box label="Saving throws" tools={<EditToggle edit={edit} section="saves" label="saving throws" className="ps-edit-toggle--corner" />}>
        <ul className="ps-rows">
          {ABILITIES.map((a) => {
            const save = sheet.saves[a]
            const rollLabel = `${character.name}: ${ABILITY_NAMES[a]} save`
            return (
              <ProficiencyRow
                key={a}
                proficient={save.proficient}
                dotTitle={save.proficient ? 'Proficient' : undefined}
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
      <Box label="Skills" onEdit={() => build.open(skillTodo?.step || 'class')} todo={skillTodo?.label} tools={<EditToggle edit={edit} section="skills" label="skills" className="ps-edit-toggle--corner" />}>
        <ul className="ps-rows">
          {sheet.skills.map((s) => {
            const rollLabel = `${character.name}: ${s.name}`
            return (
              <ProficiencyRow
                key={s.index}
                proficient={s.proficient}
                expert={s.expert}
                dotTitle={s.expert ? 'Expertise' : s.proficient ? 'Proficient' : undefined}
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
  const initLabel = `${c.name}: initiative`
  return (
    <div className="ps-combat">
      <EditToggle edit={edit} section="combat" label="armor class, initiative, speed and hit point maximum" className="ps-edit-toggle--corner" />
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
        <input className="ps-hp__current" inputMode="numeric" aria-label="Current hit points" value={current} onChange={(e) => setHp({ current: Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
      </Box>
      <Box label="Temporary hit points" className="ps-hp ps-hp--temp">
        <input className="ps-hp__current" inputMode="numeric" aria-label="Temporary hit points" placeholder="0" value={c.hp.temp || ''} onChange={(e) => setHp({ temp: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
      </Box>
      <div className="ps-pair">
        <Box label="Hit dice" className="ps-small">
          <div className="ps-hp__max">Total {sheet.hitDice.map((h) => `${h.count}d${h.die}`).join(' + ') || '—'}</div>
          {sheet.hitDice.map(({ die, count }) => (
            <div key={die} className="ps-tracker">
              <span>d{die}</span>
              <Uses max={count} used={Number(c.hitDiceUsed[die]) || 0} label={`d${die} hit dice spent`} onChange={(n) => update((x) => ({ ...x, hitDiceUsed: { ...x.hitDiceUsed, [die]: n } }))} />
            </div>
          ))}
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
    </div>
  )
}

function Attacks({ character, sheet, update }) {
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
            <tr key={at.id}>
              <td>{at.name}</td>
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
  const c = character
  const setItem = (id, patch) => update((x) => ({ ...x, inventory: x.inventory.map((it) => (it.id === id ? { ...it, ...patch } : it)) }))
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
        </div>
        <div className="ps-items">
          <ul className="ps-item-list">
            {c.inventory.map((it) => (
              <li key={it.id} className="ps-item">
                <input className="ps-item__count" inputMode="numeric" aria-label={`How many ${it.name}`} value={it.count} onChange={(e) => setItem(it.id, { count: Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0) })} />
                <button type="button" className="ps-item__name" title={`View ${it.name}`} onClick={() => openDetails({ type: 'item', source: it.source === 'magic' ? 'magic' : 'mundane', index: it.index, name: it.name })}>
                  {it.name}
                  <Eye size={13} className="ps-item__eye" aria-hidden="true" />
                </button>
                {(it.armor || it.damage) && (
                  <button type="button" className={cx('ps-item__equip', it.equipped && 'is-on')} aria-pressed={!!it.equipped} title={it.equipped ? 'Equipped (click to take off)' : 'Not equipped (click to equip)'} onClick={() => setItem(it.id, { equipped: !it.equipped })}>
                    {it.equipped ? 'Equipped' : 'Equip'}
                  </button>
                )}
                <button type="button" className="ps-item__remove" aria-label={`Remove ${it.name}`} title="Remove" onClick={() => update((x) => ({ ...x, inventory: x.inventory.filter((i) => i.id !== it.id) }))}>
                  <Trash2 size={13} />
                </button>
              </li>
            ))}
          </ul>
          <ItemPicker onSelect={(item) => update((x) => ({ ...x, inventory: [...x.inventory, inventoryItem(item, 1, uid())] }))} placeholder="Add an item…" />
        </div>
      </div>
    </Box>
  )
}

function Features({ sheet, character, update, build }) {
  const { openDetails } = useUi()
  const featureTodo = sheet.todo.find((ch) => ['feature', 'trait', 'spell'].includes(ch.kind)) || (!sheet.progress.class && sheet.classes.length > 0 && !sheet.todo.some((ch) => ch.step === 'class') ? { step: 'class' } : null)
  const used = (key) => Number(character.resources?.[key]) || 0
  const setUsed = (key, n) => update((x) => ({ ...x, resources: { ...x.resources, [key]: n } }))
  return (
    <Box label="Features & traits" className="ps-features" onEdit={() => build.open(featureTodo?.step || 'class')} todo={featureTodo && (featureTodo.label || stepNeed('class', character, sheet))}>
      {sheet.resources.length > 0 && (
        <div className="ps-resources">
          {sheet.resources.map((r) => (
            <div key={r.id} className="ps-tracker">
              <span>
                {r.label} <span className="muted">({r.reset} rest)</span>
              </span>
              {r.max > 12 ? (
                <span className="ps-pool">
                  <input className="ps-pool__input" inputMode="numeric" aria-label={`${r.label} left`} value={r.max - used(r.id)} onChange={(e) => setUsed(r.id, Math.max(0, r.max - (Number(e.target.value.replace(/\D/g, '')) || 0)))} />
                  <span className="muted">of {r.max}</span>
                </span>
              ) : (
                <Uses max={r.max} used={used(r.id)} label={r.label} onChange={(n) => setUsed(r.id, n)} />
              )}
            </div>
          ))}
        </div>
      )}
      <ul className="ps-feature-list">
        {sheet.features.map((f) => (
          <li key={`${f.kind}:${f.index}`}>
            <button type="button" className="ps-feature" onClick={() => openDetails({ type: 'text', name: f.name, subtitle: f.source, desc: f.desc })}>
              <span className="ps-feature__name">{f.name}</span>
              <span className="ps-feature__source">{f.source}</span>
              <Eye size={13} className="ps-feature__eye" aria-hidden="true" />
            </button>
          </li>
        ))}
        {!sheet.features.length && <li className="muted">Your race, class and background features appear here.</li>}
      </ul>
    </Box>
  )
}

const ARMOR = /armor|shield/i
const WEAPON = /weapon|sword|bow|axe|hammer|dagger|dart|sling|staff|crossbow|club|mace|spear|javelin|sickle|scimitar|rapier|whip|flail|lance|maul|pike|trident|morningstar|glaive|halberd|net/i

function OtherProficiencies({ character, sheet, update, build }) {
  const profTodo = sheet.todo.find((ch) => ch.kind === 'language' || (ch.kind === 'proficiency' && !ch.from.some((o) => o.index.startsWith('skill-'))))
  const list = (field) => ({
    value: (character[field] || []).join(', '),
    onChange: (e) => update((x) => ({ ...x, [field]: e.target.value.split(',').map((t) => t.trimStart()) })),
    onBlur: () => update((x) => ({ ...x, [field]: x[field].map((t) => t.trim()).filter(Boolean) })),
  })
  const armor = sheet.proficiencies.filter((p) => ARMOR.test(p.name))
  const weapons = sheet.proficiencies.filter((p) => !ARMOR.test(p.name) && WEAPON.test(p.name))
  const other = sheet.proficiencies.filter((p) => !ARMOR.test(p.name) && !WEAPON.test(p.name))
  const groups = [
    ['Armor', armor],
    ['Weapons', weapons],
    ['Tools and other', other],
  ]
  return (
    <Box label="Other proficiencies & languages" className="ps-other" onEdit={() => build.open(profTodo?.step || 'background')} todo={profTodo?.label}>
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
      <label className="ps-other__more">
        <span>More proficiencies</span>
        <input className="ps-line" placeholder="Separate with commas" aria-label="More proficiencies" {...list('extraProficiencies')} />
      </label>
      <label className="ps-other__more">
        <span>More languages</span>
        <input className="ps-line" placeholder="Separate with commas" aria-label="More languages" {...list('extraLanguages')} />
      </label>
    </Box>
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
}

function SpellPage({ character, sheet, update, numProps, build }) {
  const { openDetails } = useUi()
  const c = character
  const list = c.spells.list || []
  const slotUsed = (lv) => Number(c.spells.slotsUsed?.[lv]) || 0
  const setSlot = (lv, n) => update((x) => ({ ...x, spells: { ...x.spells, slotsUsed: { ...x.spells.slotsUsed, [lv]: n } } }))
  const pactUsed = Number(c.resources?.pact) || 0
  const domain = sheet.classes.flatMap((k) => (k.subclass?.spells || []).filter((s) => !s.level || s.level <= k.level).map((s) => ({ index: s.spell.index, name: s.spell.name, level: s.level, class: k.index, always: true })))
  const race = raceSpellsOf(sheet)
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
              <li key={`${s.class}:${s.index}`} className="ps-spell-line">
                {lv > 0 &&
                  (prepares ? (
                    <button type="button" className={cx('ps-row__dot ps-row__dot--button', s.prepared && 'is-on')} aria-pressed={!!s.prepared} aria-label={`${s.name}: ${s.prepared ? 'prepared' : 'not prepared'}`} title={s.prepared ? 'Prepared' : 'Not prepared (click to prepare)'} onClick={() => togglePrepared(s)} />
                  ) : (
                    <span className="ps-row__dot is-on" title={s.always ? 'Always prepared' : 'Known'} />
                  ))}
                <button type="button" className="ps-spell-line__name" onClick={() => openDetails({ type: 'spell', index: s.index, name: s.name })}>
                  {s.name}
                  {s.from ? <span className="ps-spell-line__note"> {s.from}</span> : s.always && <span className="ps-spell-line__note"> always prepared</span>}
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
          <EditToggle edit={numProps.edit} section="spells" label="spell save DC, attack bonus and slots" className="ps-edit-toggle--corner" />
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

const BIG_KEY = 'codex:sheet:big-number'

export default function SheetView({ character, sheet, rules, update }) {
  const { confirm, toast } = useUi()
  const [editing, setEditing] = useState(null) // the build step open in the dialog
  const [big, setBigState] = useState(() => localStorage.getItem(BIG_KEY) || 'score')
  const setBig = (v) => {
    setBigState(v)
    localStorage.setItem(BIG_KEY, v)
  }
  const build = { open: setEditing, todo: (step) => !stepDone(step, character, sheet) }
  const [editingSection, setEditingSection] = useState(null) // the section whose numbers are inputs
  const edit = { is: (id) => editingSection === id, toggle: (id) => setEditingSection((cur) => (cur === id ? null : id)) }
  const numProps = { sheet, update, edit }
  const props = { character, sheet, update, numProps, build }
  const next = nextOpenStep(character, sheet)
  const nextAfter = editing && nextOpenStep(character, sheet, editing)
  const editingStep = STEPS.find((s) => s.id === editing)

  const rest = async (kind) => {
    const long = kind === 'long'
    if (!(await confirm({ title: long ? 'Take a long rest?' : 'Take a short rest?', message: long ? 'You get all your hit points back, your spell slots and your long-rest abilities, and up to half your hit dice.' : 'Your short-rest abilities and pact magic slots come back. Spend hit dice from the tracker to heal.', confirmLabel: long ? 'Long rest' : 'Short rest' }))) return
    update((x) => {
      const resources = { ...x.resources }
      for (const r of sheet.resources) if (long || r.reset === 'short') delete resources[r.id]
      if (sheet.pact) delete resources.pact
      const next = { ...x, resources }
      if (long) {
        next.hp = { ...x.hp, current: sheet.maxHp, temp: 0 }
        next.spells = { ...x.spells, slotsUsed: {} }
        next.deathSaves = { successes: 0, failures: 0 }
        // Half your hit dice back (at least one), largest first.
        let back = Math.max(1, Math.floor(sheet.level / 2))
        const hitDiceUsed = { ...x.hitDiceUsed }
        for (const { die } of sheet.hitDice) {
          const take = Math.min(back, Number(hitDiceUsed[die]) || 0)
          hitDiceUsed[die] = (Number(hitDiceUsed[die]) || 0) - take
          back -= take
        }
        next.hitDiceUsed = hitDiceUsed
      }
      return next
    })
    toast(long ? 'Long rest taken' : 'Short rest taken', { tone: 'success' })
  }

  const hasSpells = sheet.casting.length > 0 || (character.spells.list || []).length > 0 || raceSpellsOf(sheet).length > 0

  return (
    <div className="ps">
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
        <Segmented
          label="Big number on ability scores"
          value={big}
          onChange={setBig}
          options={[
            { value: 'score', label: 'Big score' },
            { value: 'mod', label: 'Big modifier' },
          ]}
        />
        <button type="button" className="btn btn--subtle btn--sm" onClick={() => rest('short')}>
          <Coffee size={15} /> Short rest
        </button>
        <button type="button" className="btn btn--subtle btn--sm" onClick={() => rest('long')}>
          <BedDouble size={15} /> Long rest
        </button>
      </div>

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
        <div className="ps-main">
          <div className="ps-col ps-col--left">
            <div className="ps-left-top">
              <AbilityColumn {...props} bigScore={big === 'score'} />
              <SavesAndSkills {...props} />
            </div>
            <div className="ps-pill ps-pill--wide">
              <span className="ps-pill__mark ps-pill__mark--value">
                <Num {...numProps} section="passive" label="Passive Wisdom (Perception)" value={sheet.passive.perception} overrideKey="passive.perception" />
              </span>
              <span className="ps-pill__label grow">Passive Wisdom (Perception)</span>
              <EditToggle edit={numProps.edit} section="passive" label="passive Perception" />
            </div>
            <OtherProficiencies {...props} />
          </div>
          <div className="ps-col ps-col--middle">
            <Combat {...props} />
            <Attacks {...props} />
            <Equipment {...props} />
          </div>
          <div className="ps-col ps-col--right">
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
            <Features {...props} />
          </div>
        </div>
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
    </div>
  )
}
