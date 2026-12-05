/**
 * The monster list everywhere in the app: the SRD from the API plus the DM's
 * homebrew stat blocks (their library, shared by all campaigns), as summaries.
 * Updates as soon as homebrew is added, edited or deleted. Same
 * { data, loading, error, reload } shape as useAsync.
 */
import { useCallback, useMemo } from 'react'
import { getMonsterList, toMonsterSummary } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { useLibrary } from './LibraryContext'

export const isHomebrewIndex = (index) => String(index || '').startsWith('hb-')

export function useMonsterList() {
  const srd = useAsync(getMonsterList, [])
  const homebrew = useLibrary().library.monsters
  const data = useMemo(() => {
    if (!srd.data) return srd.data
    if (!homebrew.length) return srd.data
    return [...srd.data, ...homebrew.map(toMonsterSummary)].sort((a, b) => a.name.localeCompare(b.name))
  }, [srd.data, homebrew])
  return { ...srd, data }
}

/** Add, update and delete homebrew stat blocks. */
export function useHomebrewMonsters() {
  const { library, update } = useLibrary()
  const monsters = library.monsters
  const save = useCallback(
    (monster) =>
      update((l) => ({
        ...l,
        monsters: l.monsters.some((m) => m.index === monster.index) ? l.monsters.map((m) => (m.index === monster.index ? monster : m)) : [...l.monsters, monster],
      })),
    [update],
  )
  const remove = useCallback((index) => update((l) => ({ ...l, monsters: l.monsters.filter((m) => m.index !== index) })), [update])
  return { monsters, save, remove, find: (index) => monsters.find((m) => m.index === index) }
}
