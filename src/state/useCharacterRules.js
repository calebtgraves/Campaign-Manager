/**
 * The character builder's rules data: the SRD snapshot (public/data/character-srd.json),
 * indexed for lib/characterRules.js. Homebrew races, classes, backgrounds and feats from
 * the user's library will be merged in here, the way useMonsterList merges stat blocks.
 */
import { useMemo } from 'react'
import { useAsync } from '../lib/hooks'
import { getCharacterSrd } from '../lib/tables'
import { indexRules } from '../lib/characterRules'

export function useCharacterRules() {
  const { data, error, loading, reload } = useAsync(getCharacterSrd, [])
  const rules = useMemo(() => (data ? indexRules(data) : null), [data])
  return { rules, error, loading, reload }
}
