/**
 * The character builder's rules data: the SRD snapshot (public/data/character-srd.json)
 * plus the homebrew races, subraces, classes, subclasses, backgrounds and feats in the
 * user's library, indexed for lib/characterRules.js. Always use this (never the SRD alone),
 * or homebrew disappears from that screen.
 */
import { useMemo } from 'react'
import { useAsync } from '../lib/hooks'
import { getCharacterSrd } from '../lib/tables'
import { indexRules } from '../lib/characterRules'
import { useLibrary } from './LibraryContext'

export function useCharacterRules() {
  const { data, error, loading, reload } = useAsync(getCharacterSrd, [])
  const { library } = useLibrary()
  const { races, subraces, classes, subclasses, backgrounds, feats } = library
  const rules = useMemo(() => (data ? indexRules(data, { races, subraces, classes, subclasses, backgrounds, feats }) : null), [data, races, subraces, classes, subclasses, backgrounds, feats])
  return { rules, error, loading, reload }
}
