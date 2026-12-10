/**
 * App-wide UI services: toasts, confirm/prompt dialogs, theme, and the dice tray (with roll history).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { roll as rollDice } from '../lib/dice'
import { applyTheme, getThemePreference, resolveTheme } from '../lib/theme'
import { uid } from '../lib/util'
import DialogHost from '../components/DialogHost'

const UiContext = createContext(null)
const HISTORY_KEY = 'codex:dice-history:v1'
const MAX_HISTORY = 60

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []
  } catch {
    return []
  }
}

export function UiProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const [trayOpen, setTrayOpen] = useState(false)
  const [themePreference, setThemePreference] = useState(getThemePreference)
  const [systemTick, setSystemTick] = useState(0)

  // Apply the theme, and follow the OS setting live when the preference is "system".
  useEffect(() => {
    applyTheme(themePreference)
    if (themePreference !== 'system') return undefined
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = () => {
      applyTheme('system')
      setSystemTick((n) => n + 1)
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [themePreference])
  const [history, setHistory] = useState(loadHistory)
  const timers = useRef(new Map())

  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history))
  }, [history])

  const dismissToast = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id))
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
  }, [])

  /**
   * Shows a toast. Options: tone ("info" | "success" | "danger" | "roll"),
   * action ({ label, onClick }), duration in ms.
   */
  const toast = useCallback(
    (message, { tone = 'info', action = null, duration = 3800, detail = null } = {}) => {
      const id = uid()
      setToasts((list) => [...list.slice(-3), { id, message, tone, action, detail }])
      timers.current.set(
        id,
        setTimeout(() => dismissToast(id), duration),
      )
      return id
    },
    [dismissToast],
  )

  /**
   * Rolls dice notation, records it in history, and announces the result.
   * Returns the roll result (or null for invalid notation).
   */
  const roll = useCallback(
    (expression, label = '', { silent = false, anchor = null } = {}) => {
      const result = rollDice(expression)
      if (!result) {
        toast(`"${expression}" isn't valid dice notation`, { tone: 'danger' })
        return null
      }
      const entry = { id: uid(), at: Date.now(), label, ...result }
      setHistory((list) => [entry, ...list].slice(0, MAX_HISTORY))
      // Rolled from something on screen (a stat block): show the result right there instead of a toast.
      if (anchor) setRollPopover({ id: entry.id, anchor, label, result })
      else if (!silent) {
        toast(`${label ? `${label}: ` : ''}${result.total}`, { tone: 'roll', detail: `${result.expression} → ${result.detail}` })
      }
      return result
    },
    [toast],
  )

  /* ----- Roll result pinned next to the thing that was clicked (see components/RollPopover.jsx) ----- */
  const [rollPopover, setRollPopover] = useState(null)
  const closeRollPopover = useCallback(() => setRollPopover(null), [])

  /** Records a roll made with physical dice so it still shows up in history. */
  const recordManualRoll = useCallback((label, total) => {
    setHistory((list) =>
      [{ id: uid(), at: Date.now(), label, expression: 'physical', total, detail: 'rolled at the table', manual: true }, ...list].slice(
        0,
        MAX_HISTORY,
      ),
    )
  }, [])

  /* ----- Details panel (see components/Details.jsx for the target shapes) ----- */
  const [details, setDetails] = useState(null)
  const openDetails = useCallback((target) => setDetails(target), [])
  const closeDetails = useCallback(() => setDetails(null), [])

  /* ----- Dialogs (styled replacements for window.confirm / window.prompt) ----- */
  const [dialog, setDialog] = useState(null)

  /**
   * Asks a yes/no question. Resolves true or false.
   * Options: { title, message, confirmLabel, cancelLabel, tone: "danger", altLabel }.
   * Resolves true (confirm), false (cancel) or 'alt' (the optional third button).
   */
  const confirm = useCallback((options) => new Promise((resolve) => setDialog({ kind: 'confirm', ...options, resolve })), [])

  /**
   * Asks for a line of text. Resolves the trimmed text, or null if cancelled.
   * Options: { title, message, label, defaultValue, placeholder, confirmLabel, hideText,
   * choice: { label, options, value, hint } }. With a choice (a dropdown under the text box)
   * it resolves { text, choice } instead; hideText leaves out the text box.
   */
  const promptText = useCallback((options) => new Promise((resolve) => setDialog({ kind: 'prompt', ...options, resolve })), [])

  const closeDialog = useCallback(
    (answer) => {
      dialog?.resolve(answer)
      setDialog(null)
    },
    [dialog],
  )

  /*
   * ----- Leave guard -----
   * A page with unsaved work (the NPC generator) registers a guard; actions that
   * would throw that work away without leaving the page (switching campaigns)
   * call confirmLeave() first. Route changes are blocked by the page itself.
   */
  const leaveGuard = useRef(null)
  const setLeaveGuard = useCallback((guard) => {
    leaveGuard.current = guard
  }, [])
  const confirmLeave = useCallback(() => (leaveGuard.current ? leaveGuard.current() : Promise.resolve(true)), [])

  const value = useMemo(
    () => ({
      confirm,
      promptText,
      setLeaveGuard,
      confirmLeave,
      details,
      openDetails,
      closeDetails,
      toast,
      dismissToast,
      toasts,
      roll,
      rollPopover,
      closeRollPopover,
      recordManualRoll,
      history,
      clearHistory: () => setHistory([]),
      trayOpen,
      setTrayOpen,
      themePreference,
      theme: resolveTheme(themePreference),
      setThemePreference,
    }),
    [confirm, promptText, setLeaveGuard, confirmLeave, details, openDetails, closeDetails, toast, dismissToast, toasts, roll, rollPopover, closeRollPopover, recordManualRoll, history, trayOpen, themePreference, systemTick],
  )

  return (
    <UiContext.Provider value={value}>
      {children}
      <DialogHost dialog={dialog} onClose={closeDialog} />
    </UiContext.Provider>
  )
}

export function useUi() {
  const context = useContext(UiContext)
  if (!context) throw new Error('useUi must be used inside <UiProvider>')
  return context
}
