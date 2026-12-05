/**
 * Floating dice tray. Build a pool by clicking dice (2d6 + 1d4…), type any
 * notation, roll with advantage/disadvantage, and review timestamped history.
 * Physical-dice DMs can log what they rolled at the table instead.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Dices, Hand, RotateCcw, Trash2, X } from 'lucide-react'
import { useUi } from '../state/UiContext'
import { d20Notation, isValidNotation, naturalResult } from '../lib/dice'
import { cx, formatRealTime } from '../lib/util'
import { Segmented } from './ui'

const DICE = [4, 6, 8, 10, 12, 20, 100]

function poolToNotation(pool, modifier) {
  const dice = DICE.filter((d) => pool[d]).map((d) => `${pool[d]}d${d}`)
  if (modifier) dice.push(modifier > 0 ? `+${modifier}` : `${modifier}`)
  return dice.join('+').replace('+-', '-')
}

export default function DiceTray() {
  const { trayOpen, setTrayOpen, roll, history, clearHistory, recordManualRoll } = useUi()
  const [pool, setPool] = useState({})
  const [modifier, setModifier] = useState(0)
  const [custom, setCustom] = useState('')
  const [advantage, setAdvantage] = useState('normal')
  const [last, setLast] = useState(null)
  const [manual, setManual] = useState({ label: '', total: '' })
  const [logOpen, setLogOpen] = useState(false)
  const inputRef = useRef(null)

  const poolNotation = useMemo(() => poolToNotation(pool, modifier), [pool, modifier])

  // Escape closes the tray (even while typing in it).
  useEffect(() => {
    if (!trayOpen) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape' && !document.querySelector('.modal-backdrop')) {
        setTrayOpen(false)
        inputRef.current?.blur()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [trayOpen, setTrayOpen])

  const addDie = (sides) => setPool((p) => ({ ...p, [sides]: (p[sides] || 0) + 1 }))
  const removeDie = (sides, event) => {
    event.preventDefault()
    setPool((p) => ({ ...p, [sides]: Math.max(0, (p[sides] || 0) - 1) }))
  }

  const doRoll = (notation, label) => {
    let expression = notation
    // Advantage/disadvantage applies to a lone d20 roll.
    if (advantage !== 'normal' && /^1?d20([+-]\d+)?$/.test(notation)) {
      const mod = Number(notation.split(/(?=[+-])/)[1] || 0)
      expression = d20Notation(mod, advantage)
    }
    const result = roll(expression, label, { silent: true })
    if (result) setLast({ ...result, label, key: Date.now() })
  }

  const rollPool = () => {
    if (!poolNotation) return
    doRoll(poolNotation, '')
    setPool({})
    setModifier(0)
  }

  const submitCustom = (event) => {
    event.preventDefault()
    if (!isValidNotation(custom)) return
    doRoll(custom, '')
  }

  const submitManual = (event) => {
    event.preventDefault()
    if (manual.total === '') return
    recordManualRoll(manual.label || 'Table roll', Number(manual.total))
    setManual({ label: '', total: '' })
  }

  const nat = naturalResult(last)

  return (
    <aside className={cx('dice-tray', trayOpen && 'is-open')} aria-hidden={!trayOpen} aria-label="Dice tray">
      <header className="dice-tray__header">
        <h2>
          <Dices size={18} /> Dice tray
        </h2>
        <div className="row">
          <button className={cx('btn btn--ghost btn--sm', logOpen && 'is-active')} onClick={() => setLogOpen((o) => !o)} title="Log a roll made with real dice">
            <Hand size={15} /> Log a roll
          </button>
          <button className="btn btn--icon btn--ghost" onClick={() => setTrayOpen(false)} aria-label="Close dice tray">
            <X size={18} />
          </button>
        </div>
      </header>

      {logOpen && (
        <form className="dice-tray__manual" onSubmit={submitManual}>
          <p>
            <Hand size={15} /> Rolled real dice? Log the result so it shows in history.
          </p>
          <div className="row">
            <input
              className="input"
              placeholder="What was rolled?"
              value={manual.label}
              onChange={(e) => setManual((m) => ({ ...m, label: e.target.value }))}
            />
            <input
              className="input input--narrow"
              type="number"
              placeholder="Total"
              value={manual.total}
              onChange={(e) => setManual((m) => ({ ...m, total: e.target.value }))}
            />
            <button className="btn btn--subtle" type="submit">
              Log
            </button>
          </div>
        </form>
      )}

      <div className={cx('dice-result', nat && `dice-result--${nat}`)} key={last?.key}>
        {last ? (
          <>
            <span className="dice-result__total">{last.total}</span>
            <span className="dice-result__detail">
              {last.expression} → {last.detail}
            </span>
            {nat === 'crit' && <span className="dice-result__flag">Natural 20!</span>}
            {nat === 'fumble' && <span className="dice-result__flag">Natural 1</span>}
          </>
        ) : (
          <span className="dice-result__placeholder">Pick some dice or type a roll</span>
        )}
      </div>

      <div className="dice-grid">
        {DICE.map((sides) => (
          <button
            key={sides}
            className={cx('die-button', pool[sides] && 'has-count')}
            onClick={() => addDie(sides)}
            onContextMenu={(e) => removeDie(sides, e)}
            title={`Add a d${sides} (right-click to remove)`}
          >
            <span className={`die-shape die-shape--d${sides}`} aria-hidden="true" />
            <span className="die-button__label">d{sides}</span>
            {pool[sides] > 0 && <span className="die-button__count">{pool[sides]}</span>}
          </button>
        ))}
        <div className="die-modifier">
          <button onClick={() => setModifier((m) => m - 1)} aria-label="Decrease modifier">
            −
          </button>
          <span>{modifier >= 0 ? `+${modifier}` : modifier}</span>
          <button onClick={() => setModifier((m) => m + 1)} aria-label="Increase modifier">
            +
          </button>
        </div>
      </div>

      <div className="dice-tray__actions">
        <Segmented
          size="sm"
          label="d20 mode"
          value={advantage}
          onChange={setAdvantage}
          options={[
            { value: 'disadvantage', label: 'Dis' },
            { value: 'normal', label: 'Normal' },
            { value: 'advantage', label: 'Adv' },
          ]}
        />
        <button className="btn btn--primary" onClick={rollPool} disabled={!poolNotation}>
          Roll {poolNotation || ''}
        </button>
      </div>

      <form className="dice-tray__custom" onSubmit={submitCustom}>
        <input
          ref={inputRef}
          className={cx('input', custom && !isValidNotation(custom) && 'is-invalid')}
          placeholder="Type a roll, e.g. 2d6+3 or 4d6kh3"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          aria-label="Dice notation"
        />
        <button className="btn btn--subtle" type="submit" disabled={!isValidNotation(custom)}>
          Roll
        </button>
      </form>

      <div className="dice-history">
        <div className="dice-history__header">
          <h3>History</h3>
          {history.length > 0 && (
            <button className="btn btn--ghost btn--sm" onClick={clearHistory}>
              <Trash2 size={14} /> Clear
            </button>
          )}
        </div>
        {history.length === 0 && <p className="muted small">Rolls you make anywhere in the app show up here.</p>}
        <ul>
          {history.map((h) => (
            <li key={h.id} className={cx('dice-history__item', h.manual && 'is-manual')}>
              <div>
                <span className="dice-history__label">{h.label || h.expression}</span>
                <span className="dice-history__detail">
                  {h.manual ? 'rolled at the table' : `${h.expression} → ${h.detail}`} · {formatRealTime(h.at)}
                </span>
              </div>
              <strong>{h.total}</strong>
              {!h.manual && (
                <button className="btn btn--icon btn--ghost btn--sm" onClick={() => doRoll(h.expression, h.label)} title="Roll again">
                  <RotateCcw size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
