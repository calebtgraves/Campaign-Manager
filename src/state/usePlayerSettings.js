/**
 * Player settings kept per browser (localStorage), set on the Player settings page.
 * bigNumber: which ability number the sheet shows big, 'score' (default) or 'mod'.
 * featureSort: how Features & traits are sorted (useFeatureSort).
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

const FEATURE_SORT_KEY = 'codex:sheet:feature-sort'
export const FEATURE_SORTS = [
  { value: 'gained', label: 'When gained' },
  { value: 'name', label: 'A–Z' },
  { value: 'source', label: 'Source' },
]

/** How the sheet's Features & traits are sorted: 'gained' (default: oldest first), 'name' or 'source'. */
export function useFeatureSort() {
  const [sort, setSort] = useState(() => localStorage.getItem(FEATURE_SORT_KEY) || 'gained')
  const set = (v) => {
    setSort(v)
    localStorage.setItem(FEATURE_SORT_KEY, v)
  }
  return [sort, set]
}
