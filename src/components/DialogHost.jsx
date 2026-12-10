/**
 * In-app replacements for window.confirm / window.prompt. The UI context opens
 * a dialog and resolves a promise with the user's answer; this renders it.
 */
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { Field, Modal } from './ui'
import Autocomplete from './Autocomplete'
import { cx } from '../lib/util'

export default function DialogHost({ dialog, onClose }) {
  const [text, setText] = useState('')
  const [choice, setChoice] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const splitRef = useRef(null)

  useEffect(() => {
    if (dialog?.kind === 'prompt') setText(dialog.defaultValue || '')
    setChoice(dialog?.choice?.value ?? null) // cleared on close too, so the next dialog's dropdown starts fresh
    setMenuOpen(false)
  }, [dialog])

  // The split button's menu closes on a click anywhere else.
  useEffect(() => {
    if (!menuOpen) return
    const away = (event) => !splitRef.current?.contains(event.target) && setMenuOpen(false)
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [menuOpen])

  if (!dialog) return null
  const { kind, title, message, confirmLabel, cancelLabel = 'Cancel', altLabel, tone, label, placeholder } = dialog
  const isPrompt = kind === 'prompt'
  const withChoice = isPrompt && !!dialog.choice
  const canSubmit = !isPrompt || ((dialog.hideText || text.trim().length > 0) && (!withChoice || choice != null))

  const submit = (event) => {
    event?.preventDefault()
    if (!canSubmit) return
    onClose(withChoice ? { text: text.trim(), choice } : isPrompt ? text.trim() : true)
  }

  return (
    <Modal
      open
      size="sm"
      title={title}
      onClose={() => onClose(isPrompt ? null : false)}
      footer={
        <>
          <button className="btn btn--ghost" onClick={() => onClose(isPrompt ? null : false)}>
            {cancelLabel}
          </button>
          <span className={altLabel && !isPrompt ? 'split-btn' : 'contents'} ref={splitRef}>
            <button className={tone === 'danger' ? 'btn btn--danger' : 'btn btn--primary'} onClick={submit} disabled={!canSubmit}>
              {confirmLabel || (isPrompt ? 'Save' : 'Confirm')}
            </button>
            {altLabel && !isPrompt && (
              <>
                <button
                  className={cx(tone === 'danger' ? 'btn btn--danger' : 'btn btn--primary', 'split-btn__toggle')}
                  aria-label="More choices"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  <ChevronDown size={16} />
                </button>
                {menuOpen && (
                  <div className="split-btn__menu" role="menu">
                    <button role="menuitem" className="split-btn__item" onClick={() => onClose('alt')}>
                      {altLabel}
                    </button>
                  </div>
                )}
              </>
            )}
          </span>
        </>
      }
    >
      <form className="dialog" onSubmit={submit}>
        {message && (
          <p className={tone === 'danger' ? 'dialog__message dialog__message--danger' : 'dialog__message'}>
            {tone === 'danger' && <AlertTriangle size={18} aria-hidden="true" />}
            <span>{message}</span>
          </p>
        )}
        {isPrompt && !dialog.hideText && (
          <Field label={label || 'Name'}>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} autoFocus />
          </Field>
        )}
        {/* Mounted once the dialog's starting choice is in, so the dropdown starts from it. */}
        {withChoice && choice != null && (
          <Field label={dialog.choice.label} hint={dialog.choice.hint}>
            <Autocomplete value={choice} onChange={setChoice} options={dialog.choice.options} label={dialog.choice.label} />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
