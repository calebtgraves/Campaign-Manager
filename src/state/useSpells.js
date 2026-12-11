/**
 * The spell list everywhere in the app: the SRD from the API plus the DM's
 * homebrew spells (their library, shared by all campaigns), as summaries.
 * Updates as soon as homebrew changes. Same { data, loading, error, reload }
 * shape as useAsync.
 */
import { useCallback, useMemo } from 'react'
import { getSpellList, toSpellSummary } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { withListedClasses } from '../lib/library'
import { useLibrary } from './LibraryContext'

/**
 * Each spell's `classes` also has the classes the library's spell lists add (a homebrew class's
 * own list, additions such as Tasha's), and `expanded` names those it was added to. `raw`: without them.
 */
export function useSpellList({ raw = false } = {}) {
  const srd = useAsync(getSpellList, [])
  const { library } = useLibrary()
  const homebrew = library.spells
  const merged = useMemo(() => {
    if (!srd.data || !homebrew.length) return srd.data
    return [...srd.data, ...homebrew.map(toSpellSummary)].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
  }, [srd.data, homebrew])
  const listed = useMemo(() => (raw ? merged : withListedClasses(merged, library)), [raw, merged, library])
  return { ...srd, data: listed }
}

/** Add, update and delete homebrew spells. */
export function useHomebrewSpells() {
  const { library, update } = useLibrary()
  const spells = library.spells
  const save = useCallback(
    (spell) =>
      update((l) => ({ ...l, spells: l.spells.some((s) => s.index === spell.index) ? l.spells.map((s) => (s.index === spell.index ? spell : s)) : [...l.spells, spell] })),
    [update],
  )
  const remove = useCallback((index) => update((l) => ({ ...l, spells: l.spells.filter((s) => s.index !== index) })), [update])
  return { spells, save, remove, find: (index) => spells.find((s) => s.index === index) }
}
