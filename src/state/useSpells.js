/**
 * The spell list everywhere in the app: the SRD from the API plus this campaign's
 * homebrew spells, as summaries. Updates as soon as homebrew changes. Same
 * { data, loading, error, reload } shape as useAsync.
 */
import { useCallback, useMemo } from 'react'
import { getSpellList, toSpellSummary } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { useCampaign } from './CampaignContext'

export function useSpellList() {
  const srd = useAsync(getSpellList, [])
  const { campaign } = useCampaign()
  const homebrew = campaign?.homebrew?.spells
  const data = useMemo(() => {
    if (!srd.data || !homebrew?.length) return srd.data
    return [...srd.data, ...homebrew.map(toSpellSummary)].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
  }, [srd.data, homebrew])
  return { ...srd, data }
}

/** Add, update and delete this campaign's homebrew spells. */
export function useHomebrewSpells() {
  const { campaign, update } = useCampaign()
  const spells = campaign?.homebrew?.spells || []
  const save = useCallback(
    (spell) =>
      update((c) => {
        const list = c.homebrew?.spells || []
        const exists = list.some((s) => s.index === spell.index)
        return { ...c, homebrew: { ...c.homebrew, spells: exists ? list.map((s) => (s.index === spell.index ? spell : s)) : [...list, spell] } }
      }),
    [update],
  )
  const remove = useCallback(
    (index) => update((c) => ({ ...c, homebrew: { ...c.homebrew, spells: (c.homebrew?.spells || []).filter((s) => s.index !== index) } })),
    [update],
  )
  return { spells, save, remove, find: (index) => spells.find((s) => s.index === index) }
}
