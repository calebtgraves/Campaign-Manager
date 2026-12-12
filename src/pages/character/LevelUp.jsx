/**
 * Level up: a dialog that walks a character through one new level. The change is made to
 * the character as it goes (so the build steps show the new level's choices), and Cancel
 * puts the character back exactly as it was.
 *
 *   1. New level: the level is taken in the class they have most levels in (switch to another
 *      of their classes, or Multiclass to pick a new one); what it brings, and its hit points
 *      (the average, or a typed roll).
 *   2. Choices: each build step the new level left something to choose in (subclass,
 *      features, Ability Score Improvement, spells), one after another.
 *   3. Done: a summary. Current hit points go up by what the maximum went up.
 */
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Dices, Eye, Sparkles, Split } from 'lucide-react'
import { averageHp, MAX_LEVEL } from '../../lib/characterRules'
import { classDetails } from '../../lib/characterOptions'
import { cx } from '../../lib/util'
import { useUi } from '../../state/UiContext'
import { Modal, Segmented } from '../../components/ui'
import { BuildStep, STEPS, stepDone } from './Builder'
import { withLevelRemoved } from '../../lib/characterBuild'

// The steps a new level can leave choices in, in the order they're asked.
const CHOICE_STEPS = ['class', 'abilities', 'spells']
const stepLabel = (id) => (id === 'class' ? 'Class choices' : STEPS.find((s) => s.id === id)?.label || id)

export const canLevelUp = (sheet) => sheet.classes.length > 0 && sheet.level < MAX_LEVEL

export default function LevelUp({ open, onClose, character, sheet, rules, update }) {
  const { openDetails, confirm, roll } = useUi()
  const [phase, setPhase] = useState('level') // 'level' | 'multiclass' | a choice step id | 'done'
  const [picked, setPicked] = useState(null) // { index, level } of the level being taken
  const [choiceSteps, setChoiceSteps] = useState([])
  const [asiOnly, setAsiOnly] = useState(false) // the ability scores step only has improvements to make
  const start = useRef(null) // { character, maxHp, level } before the level

  /** Takes the new level in class k (undoing a level taken in another class first). */
  const takeLevel = (k) => {
    const before = start.current.character
    const had = before.classes.find((c) => c.index === k.index)
    const level = had ? had.level + 1 : 1
    update(() => ({
      ...before,
      classes: had ? before.classes.map((x) => (x.index === k.index ? { ...x, level } : x)) : [...before.classes, { index: k.index, name: k.name, level, subclass: null }],
    }))
    setPicked({ index: k.index, level, name: k.name })
    setPhase('level')
  }

  useEffect(() => {
    if (!open) return
    start.current = { character, maxHp: sheet.maxHp, level: sheet.level }
    setChoiceSteps([])
    // Most likely the class they have most levels in (the starting class on a tie).
    const main = sheet.classes.reduce((best, k) => (k.level > best.level ? k : best), sheet.classes[0])
    if (main) takeLevel(main.def)
    // Only when the dialog opens: the character changes as the level is taken.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const undo = () => start.current && update(() => start.current.character)
  const cancel = async () => {
    if (phase !== 'done' && !(await confirm({ title: 'Stop levelling up?', message: `${character.name} goes back to level ${start.current.level}, as before.`, confirmLabel: 'Stop and undo', tone: 'danger' }))) return
    if (phase !== 'done') undo()
    onClose()
  }

  const meetsMulticlass = (k) => {
    const mc = k.multiclass
    if (!mc) return ''
    const meets = (p) => (sheet.abilities[p.ability].score ?? 0) >= p.minimum
    if (mc.prerequisites.every(meets) && (!mc.prerequisiteAny.length || mc.prerequisiteAny.some(meets))) return ''
    const parts = [...mc.prerequisites.map((p) => `${p.ability.toUpperCase()} ${p.minimum}`), ...(mc.prerequisiteAny.length ? [mc.prerequisiteAny.map((p) => `${p.ability.toUpperCase()} ${p.minimum}`).join(' or ')] : [])]
    return `Needs ${parts.join(' and ')} to multiclass`
  }

  /* ----- 1. the new level ----- */
  const entry = picked && sheet.classes.find((k) => k.index === picked.index)
  const die = entry?.def.hitDie
  const rollKey = picked && `${picked.index}:${picked.level}`
  const rolled = rollKey ? character.hp.rolls[rollKey] : undefined
  const setRolled = (value) =>
    update((c) => {
      const rolls = { ...c.hp.rolls }
      if (value === '' || value === null || value === undefined) delete rolls[rollKey]
      else rolls[rollKey] = Math.max(1, Math.min(die, Number(value) || 1))
      return { ...c, hp: { ...c.hp, rolls } }
    })
  const newFeatures = entry ? (entry.def.levels[picked.level - 1]?.features || []).map((i) => rules.features[i]).filter(Boolean) : []
  const toChoices = () => {
    const steps = CHOICE_STEPS.filter((s) => !stepDone(s, character, sheet))
    setAsiOnly(sheet.progress.abilities === false && sheet.todo.some((t) => t.step === 'abilities') && sheet.todo.filter((t) => t.step === 'abilities').every((t) => t.kind === 'asi' || t.asiId) && Object.values(sheet.abilities).every((a) => a.base !== null))
    setChoiceSteps(steps)
    setPhase(steps[0] || 'done')
  }

  /* ----- 2. choices, 3. done ----- */
  const stepAt = choiceSteps.indexOf(phase)
  const nextChoice = () => setPhase(choiceSteps[stepAt + 1] || 'done')
  const prevChoice = () => setPhase(stepAt > 0 ? choiceSteps[stepAt - 1] : 'level')
  const finish = () => {
    const gained = sheet.maxHp - start.current.maxHp
    if (gained) update((c) => (c.hp.current === null || c.hp.current === undefined ? c : { ...c, hp: { ...c.hp, current: Math.max(0, c.hp.current + gained) } }))
    onClose()
  }

  const phases = ['level', ...choiceSteps, 'done']
  const phaseLabel = (p) => (p === 'level' || p === 'multiclass' ? 'New level' : p === 'done' ? 'Done' : p === 'abilities' && asiOnly ? 'Ability Score Improvement' : stepLabel(p))
  const current = phase === 'multiclass' ? 'level' : phase
  const title = phase === 'done' ? `${character.name} is level ${sheet.level}` : phase === 'multiclass' ? 'Multiclass' : `Level up to ${sheet.level}`

  let body = null
  let footer = null
  if (phase === 'multiclass') {
    const have = new Set((start.current?.character.classes || []).map((k) => k.index))
    body = (
      <div className="build-step">
        <p className="muted">Take level {sheet.level} in a new class. Multiclassing usually needs 13 or more in the new class’s main ability scores.</p>
        <div className="build-options build-options--compact">
          {rules.list.classes
            .filter((k) => !have.has(k.index))
            .map((k) => {
              const note = meetsMulticlass(k)
              return <LevelOption key={k.index} title={k.name} meta={note || `d${k.hitDie} · ${k.savingThrows.map((a) => a.toUpperCase()).join(' & ')} saves`} warn={!!note} onSelect={() => takeLevel(k)} onDetails={() => openDetails(classDetails(k, rules))} />
            })}
        </div>
      </div>
    )
    footer = (
      <button type="button" className="btn btn--ghost" onClick={() => setPhase('level')}>
        <ArrowLeft size={16} /> Back
      </button>
    )
  } else if (phase === 'level' && entry) {
    const con = sheet.abilities.con.mod
    const gain = Math.max(1, (rolled ?? averageHp(die)) + con)
    const others = (start.current?.character.classes || []).filter((k) => k.index !== picked.index)
    body = (
      <div className="build-step">
        <div className="levelup-class">
          <button type="button" className="open-target grow" onClick={() => openDetails(classDetails(entry.def, rules))}>
            <span className="grow">
              <span className="open-target__title">
                {entry.def.name} {picked.level}
              </span>
              <span className="open-target__meta">{picked.level === 1 ? 'A new class' : `Level ${picked.level - 1} → ${picked.level}`}</span>
            </span>
            <Eye size={15} className="open-target__eye" aria-hidden="true" />
          </button>
          {others.map((k) => (
            <button key={k.index} type="button" className="btn btn--ghost btn--sm" onClick={() => takeLevel(sheet.classes.find((x) => x.index === k.index).def)} title={`Take this level in ${k.name} instead`}>
              {k.name} instead
            </button>
          ))}
        </div>
        <div className="levelup-gains">
          <span className="build-choice__label">New at {entry.def.name} {picked.level}</span>
          {newFeatures.length ? (
            <ul className="levelup-features">
              {newFeatures.map((f) => (
                <li key={f.index || f.name}>
                  <button type="button" className="open-target" onClick={() => openDetails({ type: 'text', name: f.name, subtitle: `${entry.def.name} ${picked.level}`, desc: f.desc })}>
                    <span className="open-target__title grow">{f.name}</span>
                    <Eye size={15} className="open-target__eye" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No new class features at this level.</p>
          )}
        </div>
        <div className="levelup-hp">
          <span className="build-choice__label">Hit points</span>
          <Segmented
            label="Hit points for this level"
            value={rolled === undefined ? 'average' : 'rolled'}
            onChange={(v) => setRolled(v === 'average' ? '' : averageHp(die))}
            options={[
              { value: 'average', label: `Average (${averageHp(die)})` },
              { value: 'rolled', label: `Rolled a d${die}` },
            ]}
          />
          {rolled !== undefined && (
            <div className="levelup-hp__roll">
              <input className="input" inputMode="numeric" aria-label={`d${die} rolled`} value={rolled} onChange={(e) => setRolled(e.target.value.replace(/\D/g, '') || 1)} />
              <button type="button" className="btn btn--subtle btn--sm" onClick={() => setRolled(roll(`1d${die}`, `${character.name}: level ${sheet.level} hit points`)?.total)}>
                <Dices size={15} /> Roll for me
              </button>
            </div>
          )}
          <p className="levelup-hp__total">
            <strong>+{gain}</strong> hit points ({rolled ?? averageHp(die)} {con >= 0 ? '+' : '−'} {Math.abs(con)} Constitution) · maximum <strong>{sheet.maxHp}</strong>
          </p>
        </div>
      </div>
    )
    footer = (
      <>
        <button type="button" className="btn btn--subtle btn--sm levelup-footer__left" onClick={() => setPhase('multiclass')} title="Take this level in a new class">
          <Split size={14} /> Multiclass
        </button>
        <button type="button" className="btn btn--ghost" onClick={cancel}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={toChoices}>
          Next <ArrowRight size={16} />
        </button>
      </>
    )
  } else if (CHOICE_STEPS.includes(phase)) {
    const done = stepDone(phase, character, sheet)
    body = (
      <>
        <p className={cx('levelup-step-note', done && 'is-done')}>
          {done ? <Check size={15} /> : <Sparkles size={15} />} {done ? 'All chosen.' : `Level ${sheet.level} gives you something to choose here.`}
        </p>
        {/* Ability scores: only the improvements, not how the scores were set. */}
        <BuildStep step={phase === 'abilities' && asiOnly ? 'asi' : phase} character={character} sheet={sheet} rules={rules} update={update} />
      </>
    )
    footer = (
      <>
        <button type="button" className="btn btn--ghost" onClick={prevChoice}>
          <ArrowLeft size={16} /> Back
        </button>
        <button type="button" className="btn btn--primary" onClick={nextChoice}>
          {stepAt < choiceSteps.length - 1 ? `Next: ${stepLabel(choiceSteps[stepAt + 1])}` : 'Next'} <ArrowRight size={16} />
        </button>
      </>
    )
  } else if (phase === 'done') {
    const left = sheet.todo.length
    const gained = sheet.maxHp - (start.current?.maxHp ?? sheet.maxHp)
    body = (
      <div className="build-step">
        <p>
          {character.name} is now level {sheet.level}: {sheet.classes.map((k) => `${k.def.name} ${k.level}`).join(' / ')}. Their hit point maximum is {sheet.maxHp} ({gained >= 0 ? '+' : ''}
          {gained}), and their current hit points go up by the same.
        </p>
        {left > 0 && <p className="muted">{left === 1 ? 'One choice is' : `${left} choices are`} still open. They’re outlined in gold on the sheet.</p>}
      </div>
    )
    footer = (
      <button type="button" className="btn btn--primary" onClick={finish}>
        <Check size={16} /> Done
      </button>
    )
  }

  return (
    <Modal open={open} onClose={phase === 'done' ? finish : cancel} title={title} size="lg" footer={<div className="levelup-footer">{footer}</div>}>
      <ol className="levelup-progress" aria-label="Level up steps">
        {phases.map((p) => (
          <li key={p} className={cx(p === current && 'is-current', phases.indexOf(p) < phases.indexOf(current) && 'is-done')}>
            {phaseLabel(p)}
          </li>
        ))}
      </ol>
      {body}
    </Modal>
  )
}

function LevelOption({ title, meta, warn, onSelect, onDetails }) {
  return (
    <div className={cx('build-option', warn && 'is-warn')}>
      <button type="button" className="build-option__pick" onClick={onSelect}>
        <span className="build-option__title">{title}</span>
        {meta && <span className="build-option__meta">{meta}</span>}
      </button>
      <button type="button" className="btn btn--ghost btn--icon btn--sm build-option__eye" title={`Read about ${title}`} aria-label={`Read about ${title}`} onClick={onDetails}>
        <Eye size={15} />
      </button>
    </div>
  )
}

export const canLevelDown = (sheet) => sheet.level > 1

/**
 * Removes a level (an undo for a level up, or a mistake): asks which class when there are
 * several, then confirms. What goes is worked out by withLevelRemoved.
 */
export function LevelDown({ open, onClose, character, sheet, rules, update }) {
  const { confirm } = useUi()
  const remove = async (k) => {
    onClose()
    const last = k.level === 1
    const ok = await confirm({
      title: `Remove ${k.def.name} ${k.level}?`,
      message: `${character.name} goes back to level ${sheet.level - 1}${last ? `, without ${k.def.name}` : ''}. The level’s hit points and the choices only it gave (subclass, Ability Score Improvement or feat, features) go too. Spells picked for it stay, marked over the count.`,
      confirmLabel: 'Remove level',
      tone: 'danger',
    })
    if (ok) update((c) => withLevelRemoved(c, rules, k.index))
  }
  useEffect(() => {
    if (open && sheet.classes.length === 1) remove(sheet.classes[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  return (
    <Modal open={open && sheet.classes.length > 1} onClose={onClose} title="Remove a level" size="sm">
      <p className="muted">Which class loses its last level?</p>
      <div className="levelup-down">
        {sheet.classes.map((k) => (
          <button key={k.index} type="button" className="btn btn--subtle" onClick={() => remove(k)}>
            {k.def.name} {k.level} → {k.level - 1 || 'removed'}
          </button>
        ))}
      </div>
    </Modal>
  )
}
