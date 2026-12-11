/**
 * Small presentational building blocks shared by every page.
 */
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Eye, Loader2, RefreshCw, Search, X } from 'lucide-react'
import { formatCR } from '../lib/rules'
import { cx } from '../lib/util'

export function PageHeader({ title, subtitle, icon: Icon, actions, eyebrow }) {
  return (
    <header className="page-header">
      <div className="page-header__text">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="page-title">
          {Icon && <Icon className="page-title__icon" aria-hidden="true" />}
          {title}
        </h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  )
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="empty-state">
      {Icon && (
        <div className="empty-state__icon">
          <Icon aria-hidden="true" />
        </div>
      )}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function LoadingState({ label = 'Loading…' }) {
  return (
    // Icon only on screen; the label is for screen readers.
    <div className="loading-state" role="status" aria-label={label}>
      <Loader2 className="spin" aria-hidden="true" />
    </div>
  )
}

export function ErrorState({ error, onRetry }) {
  return (
    <div className="error-state" role="alert">
      <AlertTriangle aria-hidden="true" />
      <div>
        <strong>Something went wrong.</strong>
        <p>{error?.message || 'The request failed.'} Check your connection and try again.</p>
      </div>
      {onRetry && (
        <button className="btn btn--subtle" onClick={onRetry}>
          <RefreshCw size={16} /> Retry
        </button>
      )}
    </div>
  )
}

const openModals = [] // open dialogs, oldest first

/** Accessible modal dialog rendered in a portal. Closes on Escape or backdrop click. */
// `aside`: an extra floating panel beside the dialog (e.g. the stat block while applying damage).
export function Modal({ open, onClose, title, children, footer, size = 'md', aside = null }) {
  const panelRef = useRef(null)
  // Kept in a ref so a new onClose each render (an inline arrow) doesn't re-run the effect
  // below, which would move focus back to the first field and scroll the dialog to the top.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return undefined
    // Only the topmost dialog closes on Escape (a spell editor opened over the builder, say).
    const me = {}
    openModals.push(me)
    const onKey = (event) => event.key === 'Escape' && openModals[openModals.length - 1] === me && onCloseRef.current()
    window.addEventListener('keydown', onKey)
    // Focus the first field so keyboard users can type right away.
    const first = panelRef.current?.querySelector('input, select, textarea, button:not(.modal__close)')
    first?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      openModals.splice(openModals.indexOf(me), 1)
    }
  }, [open])

  if (!open) return null
  const dialog = (
    <div className={cx('modal', `modal--${size}`)} role="dialog" aria-modal="true" aria-label={title} ref={panelRef}>
      <header className="modal__header">
        <h2>{title}</h2>
        <button className="btn btn--icon btn--ghost modal__close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      <div className="modal__body">{children}</div>
      {footer && <footer className="modal__footer">{footer}</footer>}
    </div>
  )
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {aside ? (
        <div className="modal-stack" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          {dialog}
          {/* Sized by the dialog: the panel matches its height and scrolls inside. */}
          <aside className="modal-aside">
            <div className="modal-aside__scroll">{aside}</div>
          </aside>
        </div>
      ) : (
        dialog
      )}
    </div>,
    document.body,
  )
}

/** Slide-in side panel for details (stat blocks, item text). */
export function Drawer({ open, onClose, title, children, actions, top = false }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      // A top panel sits above dialogs: it takes Escape first (capture phase) and stops it,
      // so the dialog underneath stays open.
      if (top) event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, top)
    return () => window.removeEventListener('keydown', onKey, top)
  }, [open, onClose, top])

  return createPortal(
    <div className={cx('drawer-root', top && 'drawer-root--top', open && 'is-open')} aria-hidden={!open}>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={title}>
        <header className="drawer__header">
          <h2>{title}</h2>
          <div className="drawer__actions">
            {actions}
            <button className="btn btn--icon btn--ghost" onClick={onClose} aria-label="Close panel">
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="drawer__body">{open && children}</div>
      </aside>
    </div>,
    document.body,
  )
}

/** Multi-select chips. `value` is an array of selected option values. */
export function ChipGroup({ options, value, onChange, single = false, size }) {
  const toggle = (option) => {
    if (single) return onChange(value.includes(option) ? [] : [option])
    onChange(value.includes(option) ? value.filter((v) => v !== option) : [...value, option])
  }
  return (
    <div className={cx('chip-group', size && `chip-group--${size}`)}>
      {options.map((option) => {
        const opt = typeof option === 'string' ? { value: option, label: option } : option
        const active = value.includes(opt.value)
        return (
          <button
            key={opt.value}
            type="button"
            className={cx('chip', active && 'is-active')}
            aria-pressed={active}
            onClick={() => toggle(opt.value)}
          >
            {opt.label}
            {opt.count !== undefined && <span className="chip__count">{opt.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Segmented control for a single choice. */
export function Segmented({ options, value, onChange, label, size }) {
  return (
    <div className={cx('segmented', size && `segmented--${size}`)} role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const opt = typeof option === 'string' ? { value: option, label: option } : option
        const Icon = opt.icon
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={value === opt.value}
            className={cx('segmented__option', value === opt.value && 'is-active')}
            onClick={() => onChange(opt.value)}
            title={opt.title}
          >
            {Icon && <Icon size={15} aria-hidden="true" />}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function SearchInput({ value, onChange, placeholder = 'Search…', autoFocus, inputRef }) {
  return (
    <label className="search-input">
      <Search size={17} aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-label={placeholder}
      />
      {value && (
        <button type="button" className="search-input__clear" onClick={() => onChange('')} aria-label="Clear search">
          <X size={15} />
        </button>
      )}
    </label>
  )
}

export function Field({ label, hint, children, className }) {
  return (
    <label className={cx('field', className)}>
      <span className="field__label">{label}</span>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  )
}

const HOLD_DELAY_MS = 400 // pause before repeating starts
const HOLD_START_MS = 140 // first repeat interval
const HOLD_FASTEST_MS = 45 // repeats speed up to this

/**
 * Number stepper with − / + buttons. Click to change by one; press and hold
 * to keep changing, speeding up the longer it's held.
 */
export function Stepper({ value, onChange, min = 0, max = 99, label }) {
  const valueRef = useRef(value)
  const onChangeRef = useRef(onChange)
  const timerRef = useRef(null)
  valueRef.current = value
  onChangeRef.current = onChange

  const stop = () => {
    clearTimeout(timerRef.current)
    timerRef.current = null
  }

  // Stop repeating if the stepper disappears mid-hold (e.g. a creature's count hits 0).
  useEffect(() => stop, [])

  /** Applies one step; returns false once the limit is reached. */
  const step = (delta) => {
    const next = Math.min(max, Math.max(min, valueRef.current + delta))
    if (next === valueRef.current) return false
    valueRef.current = next
    onChangeRef.current(next)
    return next !== min && next !== max
  }

  const startHold = (delta, event) => {
    if (event.button !== undefined && event.button !== 0) return
    event.preventDefault() // keep focus/selection from jumping while held
    stop()
    if (!step(delta)) return
    let interval = HOLD_START_MS
    const repeat = () => {
      if (!step(delta)) return stop()
      interval = Math.max(HOLD_FASTEST_MS, interval * 0.85)
      timerRef.current = setTimeout(repeat, interval)
    }
    timerRef.current = setTimeout(repeat, HOLD_DELAY_MS)
  }

  const buttonProps = (delta) => ({
    type: 'button',
    onPointerDown: (e) => startHold(delta, e),
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onContextMenu: (e) => e.preventDefault(),
    // Keyboard activation (Enter/Space) arrives as a click with detail 0.
    onClick: (e) => e.detail === 0 && step(delta),
  })

  return (
    <div className="stepper" aria-label={label}>
      <button {...buttonProps(-1)} aria-label="Decrease" disabled={value <= min}>
        −
      </button>
      <span>{value}</span>
      <button {...buttonProps(1)} aria-label="Increase" disabled={value >= max}>
        +
      </button>
    </div>
  )
}

/**
 * The standard "click to see details" target: the whole entry (picture, name,
 * meta) is one button. On hover it highlights, the name turns gold and an eye
 * icon fades in. Put an `.open-target__title` element inside for the name.
 */
export function OpenTarget({ onClick, title, children, className }) {
  return (
    <button type="button" className={cx('open-target', className)} onClick={onClick} title={title}>
      {children}
      <Eye size={15} className="open-target__eye" aria-hidden="true" />
    </button>
  )
}

export function CRBadge({ cr }) {
  const tier = cr < 1 ? 'low' : cr < 5 ? 'mid' : cr < 11 ? 'high' : cr < 17 ? 'epic' : 'legend'
  return <span className={cx('cr-badge', `cr-badge--${tier}`)}>CR {formatCR(cr)}</span>
}

export function RarityBadge({ rarity }) {
  if (!rarity) return null
  const key = rarity.toLowerCase().replace(/\s+/g, '-')
  return <span className={cx('rarity', `rarity--${key}`)}>{rarity}</span>
}

export function Toggle({ checked, onChange, label, description }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle__track" aria-hidden="true">
        <span className="toggle__thumb" />
      </span>
      <span className="toggle__text">
        <span>{label}</span>
        {description && <small>{description}</small>}
      </span>
    </label>
  )
}

/** Gold corner ornaments from the original Character Creator, used as accents. */
export function Ornaments() {
  return (
    <div className="ornaments" aria-hidden="true">
      <span className="ornament ornament--tl" />
      <span className="ornament ornament--tr" />
      <span className="ornament ornament--bl" />
      <span className="ornament ornament--br" />
    </div>
  )
}

/**
 * "Homebrew"; "DM homebrew" for an entry a DM shares with the player (lib/library.js withSharedHomebrew);
 * "Approved homebrew" for another player's that the DM approved (worker/domain/homebrewReview.js).
 */
export function HomebrewBadge({ shared }) {
  if (shared?.from)
    return (
      <span className="badge badge--gold" title={`${shared.from}’s homebrew, approved by ${shared.dm || 'your DM'} for “${shared.campaign}”`}>
        Approved homebrew
      </span>
    )
  if (shared)
    return (
      <span className="badge badge--gold" title={`Shared by ${shared.dm || 'your DM'} in “${shared.campaign}”`}>
        DM homebrew
      </span>
    )
  return <span className="badge badge--gold">Homebrew</span>
}
