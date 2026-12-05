import { CheckCircle2, Dices, Info, TriangleAlert, X } from 'lucide-react'
import { useUi } from '../state/UiContext'
import { cx } from '../lib/util'

const ICONS = { info: Info, success: CheckCircle2, danger: TriangleAlert, roll: Dices }

export default function Toasts() {
  const { toasts, dismissToast } = useUi()
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => {
        const Icon = ICONS[t.tone] || Info
        return (
          <div key={t.id} className={cx('toast', `toast--${t.tone}`)}>
            <Icon size={18} aria-hidden="true" className="toast__icon" />
            <div className="toast__body">
              <p>{t.message}</p>
              {t.detail && <small>{t.detail}</small>}
            </div>
            {t.action && (
              <button
                className="toast__action"
                onClick={() => {
                  t.action.onClick()
                  dismissToast(t.id)
                }}
              >
                {t.action.label}
              </button>
            )}
            <button className="toast__close" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
