/**
 * The year's seasons as a strip under the calendar's months: blue at the coldest day,
 * orange at the warmest half a year later. Drag the strip (or either marker) sideways to
 * move the seasons; arrow keys on a marker move them a day at a time (Page Up / Down: a
 * month's worth). Sets calendar.config.coldest ({ month, day }, month 0-based), which
 * lib/weather.js reads. Northern hemisphere; the southern is the other way round.
 */
import { useRef, useState } from 'react'
import { RotateCcw, Snowflake, Sun } from 'lucide-react'
import { daysPerYear } from '../lib/calendar'
import { coldestFraction } from '../lib/weather'

const COLD = [74, 143, 214]
const HOT = [232, 135, 58]
const mix = (s) => `rgb(${COLD.map((c, i) => Math.round(c + (HOT[i] - c) * s)).join(' ')})`
const wrap = (f) => ((f % 1) + 1) % 1

/** The month and day (month 0-based) a 0-based day of the year falls on. */
function monthDayOf(config, dayIndex) {
  let left = dayIndex
  for (let m = 0; m < config.months.length; m++) {
    const days = Number(config.months[m].days) || 1
    if (left < days) return { month: m, day: left + 1 }
    left -= days
  }
  return { month: 0, day: 1 }
}

/** "January" → "Jan"; a numbered default name ("Month 13") → "13". */
function shortName(name, i) {
  const numbered = /^month\s*(\d+)$/i.exec((name || '').trim())
  if (!name?.trim() || numbered) return String(numbered ? numbered[1] : i + 1)
  return name.trim().slice(0, 3)
}

export default function SeasonStrip({ config, onChange }) {
  const year = daysPerYear(config)
  // Past twelve months the labels would crowd each other, so only every few get one.
  const labelEvery = Math.max(1, Math.ceil(config.months.length / 12))
  const trackRef = useRef(null)
  const dragRef = useRef(null)
  const [drag, setDrag] = useState(null) // the fraction while dragging, before it's saved
  // Snapped to whole days, so what you see is what's saved.
  const fraction = drag ?? coldestFraction(config)
  const coldDay = Math.round(wrap(fraction) * year) % year
  const warmDay = (coldDay + Math.round(year / 2)) % year
  const coldAt = coldDay / year
  const warmAt = warmDay / year

  const label = (day) => {
    const { month, day: d } = monthDayOf(config, day)
    return `${d} ${config.months[month].name || `Month ${month + 1}`}`
  }
  const commit = (day) => onChange(monthDayOf(config, ((day % year) + year) % year))

  // Colours along the strip: how far into summer each point of the year is.
  const stops = Array.from({ length: 49 }, (_, i) => {
    const s = (1 - Math.cos(2 * Math.PI * wrap(i / 48 - coldAt))) / 2
    return `${mix(s)} ${((i / 48) * 100).toFixed(2)}%`
  })

  const onPointerDown = (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    trackRef.current.setPointerCapture(e.pointerId)
    dragRef.current = { x: e.clientX, from: fraction, width: trackRef.current.getBoundingClientRect().width }
    setDrag(fraction)
  }
  const onPointerMove = (e) => {
    const d = dragRef.current
    if (!d) return
    setDrag(wrap(d.from + (e.clientX - d.x) / d.width))
  }
  // Worked out from where the pointer is let go, not the last render, which can lag a move behind.
  const onPointerUp = (e) => {
    const d = dragRef.current
    if (!d) return
    dragRef.current = null
    commit(Math.round(wrap(d.from + (e.clientX - d.x) / d.width) * year) % year)
    setDrag(null)
  }

  // Either marker moves the whole cycle.
  const onKeyDown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -Math.round(year / 12), PageUp: Math.round(year / 12) }[e.key]
    if (!step) return
    e.preventDefault()
    commit(coldDay + step)
  }

  const marker = (kind, at, day) => {
    const Icon = kind === 'cold' ? Snowflake : Sun
    return (
      <span
        className={`season-strip__marker season-strip__marker--${kind}`}
        style={{ left: `${at * 100}%` }}
        role="slider"
        tabIndex={0}
        aria-label={kind === 'cold' ? 'Coldest day of the year' : 'Warmest day of the year'}
        aria-valuemin={1}
        aria-valuemax={year}
        aria-valuenow={day + 1}
        aria-valuetext={label(day)}
        title={`${kind === 'cold' ? 'Coldest' : 'Warmest'}: ${label(day)}. Drag, or use the arrow keys.`}
        onKeyDown={onKeyDown}
      >
        <Icon size={14} />
      </span>
    )
  }

  return (
    <div className="season-strip">
      <div className="season-strip__months" aria-hidden="true">
        {config.months.map((m, i) => (
          <span key={i} style={{ flexGrow: Number(m.days) || 1 }} title={m.name || `Month ${i + 1}`}>
            {i % labelEvery === 0 ? shortName(m.name, i) : ''}
          </span>
        ))}
      </div>
      <div
        ref={trackRef}
        className={`season-strip__track${drag !== null ? ' is-dragging' : ''}`}
        style={{ background: `linear-gradient(to right, ${stops.join(', ')})` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {config.months.slice(1).map((_, i) => {
          const at = config.months.slice(0, i + 1).reduce((sum, m) => sum + (Number(m.days) || 0), 0) / year
          return <span key={i} className="season-strip__tick" style={{ left: `${at * 100}%` }} />
        })}
        {marker('cold', coldAt, coldDay)}
        {marker('warm', warmAt, warmDay)}
      </div>
      <div className="season-strip__readout">
        <span>
          <Snowflake size={13} className="season-strip__cold-text" /> Coldest <strong>{label(coldDay)}</strong>
        </span>
        <span>
          <Sun size={13} className="season-strip__warm-text" /> Warmest <strong>{label(warmDay)}</strong>
        </span>
        {config.coldest ? (
          <button className="btn btn--ghost btn--sm" onClick={() => onChange(null)} title="About three weeks into the year, as with January">
            <RotateCcw size={13} /> Default
          </button>
        ) : (
          <span className="faint small">Default</span>
        )}
      </div>
    </div>
  )
}
