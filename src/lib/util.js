/**
 * Small, dependency-free helpers shared across the app.
 */

/** Creates a short unique id, e.g. "k3f9a2x1". Good enough for local data. */
export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

/** Random integer between min and max (inclusive). */
export function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

/** Picks a random element from an array (undefined for empty arrays). */
export function pick(list) {
  return list[Math.floor(Math.random() * list.length)]
}

/**
 * Picks a key from a { key: weight } object, weighted by value.
 * Keys with a weight of 0 are never chosen.
 */
export function weightedPick(weights) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0)
  const total = entries.reduce((sum, [, w]) => sum + w, 0)
  if (total <= 0) return undefined
  let roll = Math.random() * total
  for (const [key, weight] of entries) {
    roll -= weight
    if (roll < 0) return key
  }
  return entries[entries.length - 1][0]
}

/** Returns a new shuffled copy of an array (Fisher–Yates). */
export function shuffle(list) {
  const copy = [...list]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

/** Ability score -> modifier (10 -> 0, 15 -> +2, 7 -> -2). */
export function abilityMod(score) {
  return Math.floor((Number(score) - 10) / 2)
}

/** Formats a number with an explicit sign: 3 -> "+3", -1 -> "−1". */
export function signed(n) {
  const value = Number(n) || 0
  return value >= 0 ? `+${value}` : `−${Math.abs(value)}`
}

/** "chaotic evil" -> "Chaotic Evil" */
export function titleCase(text = '') {
  return text.replace(/\b\w/g, (c) => c.toUpperCase())
}

/** Formats a real-world timestamp for logs, e.g. "Dec 1, 3:42 PM". */
export function formatRealTime(ms) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms))
}

/** Relative time, e.g. "5 minutes ago". */
export function timeAgo(ms) {
  const seconds = Math.round((ms - Date.now()) / 1000)
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ]
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  }
  return 'just now'
}

/** Joins class names, skipping falsy values. */
export function cx(...names) {
  return names.filter(Boolean).join(' ')
}

/** True when the keyboard event came from a text field (so shortcuts should be ignored). */
export function isTypingTarget(event) {
  const el = event.target
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}
