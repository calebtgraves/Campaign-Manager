/**
 * The spell list everywhere in the app: the SRD from the API plus the DM's
 * homebrew spells (their library, shared by all campaigns), as summaries.
 * Updates as soon as homebrew changes. Same { data, loading, error, reload }
 * shape as useAsync.
 */
import { useCallback, useMemo } from 'react'
import { getSpellList, toSpellSummary } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { useLibrary } from './LibraryContext'

export function useSpellList() {
  const srd = useAsync(getSpellList, [])
  const homebrew = useLibrary().library.spells
  const data = useMemo(() => {
    if (!srd.data || !homebrew.length) return srd.data
    return [...srd.data, ...homebrew.map(toSpellSummary)].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
  }, [srd.data, homebrew])
  return { ...srd, data }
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
