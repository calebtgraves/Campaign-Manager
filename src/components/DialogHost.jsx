/**
 * In-app replacements for window.confirm / window.prompt. The UI context opens
 * a dialog and resolves a promise with the user's answer; this renders it.
 */
import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Field, Modal } from './ui'

export default function DialogHost({ dialog, onClose }) {
  const [text, setText] = useState('')

  useEffect(() => {
    if (dialog?.kind === 'prompt') setText(dialog.defaultValue || '')
  }, [dialog])

  if (!dialog) return null
  const { kind, title, message, confirmLabel, cancelLabel = 'Cancel', tone, label, placeholder } = dialog
  const isPrompt = kind === 'prompt'
  const canSubmit = !isPrompt || text.trim().length > 0

  const submit = (event) => {
    event?.preventDefault()
    if (!canSubmit) return
    onClose(isPrompt ? text.trim() : true)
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
          <button className={tone === 'danger' ? 'btn btn--danger' : 'btn btn--primary'} onClick={submit} disabled={!canSubmit}>
            {confirmLabel || (isPrompt ? 'Save' : 'Confirm')}
          </button>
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
        {isPrompt && (
          <Field label={label || 'Name'}>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} autoFocus />
          </Field>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
