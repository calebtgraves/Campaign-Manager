/**
 * Dice notation parsing and rolling.
 *
 * Supports expressions like "d20", "2d6+3", "1d8 + 2d6 - 1", "4d6kh3" (keep highest 3)
 * and "2d20kl1" (keep lowest 1, i.e. disadvantage).
 */
import { randInt } from './util'

const TERM_PATTERN = /([+-])?\s*(\d*d\d+(?:k[hl]\d+)?|\d+)/gi

export function rollDie(sides) {
  return randInt(1, sides)
}

/**
 * Parses notation into terms. Returns null if the expression is invalid.
 * Each term is { sign, count, sides, keep } for dice or { sign, value } for flat numbers.
 */
export function parseNotation(expression) {
  const cleaned = String(expression).toLowerCase().replace(/\s+/g, '')
  if (!cleaned) return null

  const terms = []
  let consumed = 0
  for (const match of cleaned.matchAll(TERM_PATTERN)) {
    // Every character must belong to a term, otherwise the input is malformed.
    if (match.index !== consumed) return null
    consumed += match[0].length

    const sign = match[1] === '-' ? -1 : 1
    const body = match[2]
    if (body.includes('d')) {
      const [, countText, sidesText, keepType, keepText] = body.match(/(\d*)d(\d+)(?:k([hl])(\d+))?/)
      const count = countText ? Number(countText) : 1
      const sides = Number(sidesText)
      if (count < 1 || count > 100 || sides < 2 || sides > 1000) return null
      const keep = keepType ? { type: keepType, amount: Math.min(Number(keepText), count) } : null
      terms.push({ sign, count, sides, keep })
    } else {
      terms.push({ sign, value: Number(body) })
    }
  }
  if (consumed !== cleaned.length || terms.length === 0) return null
  return terms
}

/** True if the text is valid dice notation. */
export function isValidNotation(expression) {
  return parseNotation(expression) !== null
}

/**
 * Rolls an expression. Returns { expression, total, parts, detail } or null when invalid.
 * `parts` lists each die result so the UI can show which dice were dropped.
 */
export function roll(expression) {
  const terms = parseNotation(expression)
  if (!terms) return null

  let total = 0
  const parts = []
  for (const term of terms) {
    if (term.value !== undefined) {
      total += term.sign * term.value
      parts.push({ type: 'flat', sign: term.sign, value: term.value })
      continue
    }
    const results = Array.from({ length: term.count }, () => rollDie(term.sides))
    let kept = results.map((value) => ({ value, kept: true }))
    if (term.keep) {
      const order = [...kept].sort((a, b) => (term.keep.type === 'h' ? b.value - a.value : a.value - b.value))
      order.forEach((die, i) => (die.kept = i < term.keep.amount))
    }
    const subtotal = kept.filter((d) => d.kept).reduce((sum, d) => sum + d.value, 0)
    total += term.sign * subtotal
    parts.push({ type: 'dice', sign: term.sign, sides: term.sides, dice: kept })
  }

  return { expression: String(expression).replace(/\s+/g, ''), total, parts, detail: describeParts(parts) }
}

/** Human-readable breakdown, e.g. "[4, 2] + 3". */
function describeParts(parts) {
  return parts
    .map((part, i) => {
      const sign = part.sign < 0 ? '− ' : i > 0 ? '+ ' : ''
      if (part.type === 'flat') return `${sign}${part.value}`
      const dice = part.dice.map((d) => (d.kept ? d.value : `~${d.value}~`)).join(', ')
      return `${sign}[${dice}]`
    })
    .join(' ')
}

/** Average result of an expression, e.g. "2d6+3" -> 10 (rounded down like stat blocks). */
export function averageOf(expression) {
  const terms = parseNotation(expression)
  if (!terms) return 0
  const avg = terms.reduce((sum, t) => {
    if (t.value !== undefined) return sum + t.sign * t.value
    return sum + t.sign * t.count * ((t.sides + 1) / 2)
  }, 0)
  return Math.floor(avg)
}

/** Builds d20 notation with an optional modifier and advantage/disadvantage. */
export function d20Notation(modifier = 0, mode = 'normal') {
  const base = mode === 'advantage' ? '2d20kh1' : mode === 'disadvantage' ? '2d20kl1' : '1d20'
  if (!modifier) return base
  return `${base}${modifier > 0 ? '+' : '-'}${Math.abs(modifier)}`
}

/** True if a roll contains a natural 20 / natural 1 on a kept d20. */
export function naturalResult(result) {
  const d20 = result?.parts.find((p) => p.type === 'dice' && p.sides === 20)
  if (!d20) return null
  const kept = d20.dice.find((d) => d.kept)
  if (kept?.value === 20) return 'crit'
  if (kept?.value === 1) return 'fumble'
  return null
}
