/**
 * Player settings kept per browser (localStorage), set on the Player settings page.
 * bigNumber: which ability number the sheet shows big, 'score' (default) or 'mod'.
 */
import { useState } from 'react'

const BIG_KEY = 'codex:sheet:big-number'

export function useBigNumber() {
  const [big, setBig] = useState(() => localStorage.getItem(BIG_KEY) || 'score')
  const set = (v) => {
    setBig(v)
    localStorage.setItem(BIG_KEY, v)
  }
  return [big, set]
}
