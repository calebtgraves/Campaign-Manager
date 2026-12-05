/**
 * The monster list everywhere in the app: the SRD from the API plus this campaign's
 * homebrew stat blocks, as summaries. Updates as soon as homebrew is added, edited
 * or deleted. Same { data, loading, error, reload } shape as useAsync.
 */
import { useCallback, useMemo } from 'react'
import { getMonsterList, toMonsterSummary } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { useCampaign } from './CampaignContext'

export const isHomebrewIndex = (index) => String(index || '').startsWith('hb-')

export function useMonsterList() {
  const srd = useAsync(getMonsterList, [])
  const { campaign } = useCampaign()
  const homebrew = campaign?.homebrew?.monsters
  const data = useMemo(() => {
    if (!srd.data) return srd.data
    if (!homebrew?.length) return srd.data
    return [...srd.data, ...homebrew.map(toMonsterSummary)].sort((a, b) => a.name.localeCompare(b.name))
  }, [srd.data, homebrew])
  return { ...srd, data }
}

/** Add, update and delete this campaign's homebrew stat blocks. */
export function useHomebrewMonsters() {
  const { campaign, update } = useCampaign()
  const monsters = campaign?.homebrew?.monsters || []
  const save = useCallback(
    (monster) =>
      update((c) => {
        const list = c.homebrew?.monsters || []
        const exists = list.some((m) => m.index === monster.index)
        return { ...c, homebrew: { ...c.homebrew, monsters: exists ? list.map((m) => (m.index === monster.index ? monster : m)) : [...list, monster] } }
      }),
    [update],
  )
  const remove = useCallback(
    (index) => update((c) => ({ ...c, homebrew: { ...c.homebrew, monsters: (c.homebrew?.monsters || []).filter((m) => m.index !== index) } })),
    [update],
  )
  return { monsters, save, remove, find: (index) => monsters.find((m) => m.index === index) }
}
