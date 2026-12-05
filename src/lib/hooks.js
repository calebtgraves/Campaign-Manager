import { useCallback, useEffect, useRef, useState } from 'react'
import { isTypingTarget } from './util'

/**
 * Runs an async loader and tracks its state.
 * Returns { data, error, loading, reload }.
 */
export function useAsync(loader, deps = []) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState((s) => ({ ...s, loading: true, error: null }))
    Promise.resolve()
      .then(loader)
      .then((data) => !cancelled && setState({ data, error: null, loading: false }))
      .catch((error) => !cancelled && setState({ data: undefined, error, loading: false }))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...state, reload }
}

/**
 * Global keyboard shortcuts. `bindings` maps a key (event.key, case-insensitive,
 * with optional "shift+" prefix) to a handler. Shortcuts are ignored while typing.
 */
export function useHotkeys(bindings, enabled = true) {
  const ref = useRef(bindings)
  ref.current = bindings

  useEffect(() => {
    if (!enabled) return undefined
    const onKeyDown = (event) => {
      if (isTypingTarget(event) || event.metaKey || event.ctrlKey || event.altKey) return
      if (document.querySelector('.modal-backdrop')) return
      const key = event.key === ' ' ? 'space' : event.key.toLowerCase()
      const combo = event.shiftKey ? `shift+${key}` : key
      const handler = ref.current[combo] || (!event.shiftKey ? null : ref.current[key])
      if (handler) {
        event.preventDefault()
        handler(event)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}

/**
 * useState that survives navigating away and back (per browser tab),
 * used to remember filter selections on the browse pages.
 */
export function useSessionState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const raw = sessionStorage.getItem(`codex:${key}`)
      return raw ? { ...initial, ...JSON.parse(raw) } : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    sessionStorage.setItem(`codex:${key}`, JSON.stringify(value))
  }, [key, value])
  return [value, setValue]
}

/** Debounces a fast-changing value (e.g. search text). */
export function useDebounced(value, delay = 200) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

/**
 * Renders a list in growing pages as the user scrolls a sentinel into view.
 * Returns [visibleCount, sentinelRef].
 */
export function useInfiniteCount(total, pageSize = 48, resetKey = '') {
  const [count, setCount] = useState(pageSize)
  const sentinelRef = useRef(null)

  useEffect(() => setCount(pageSize), [resetKey, pageSize])

  useEffect(() => {
    const node = sentinelRef.current
    if (!node) return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) setCount((c) => Math.min(total, c + pageSize))
      },
      { rootMargin: '600px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [total, pageSize, count])

  return [Math.min(count, total), sentinelRef]
}
