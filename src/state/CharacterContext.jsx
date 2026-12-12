/**
 * The player's characters (lib/character.js), saved to their account (D1, via
 * /api/characters). Mounted on the player side only.
 *
 * Read them with useCharacters() and change one with update(id, fn | patch). Saving works
 * like the campaign store: a changed character goes out shortly after an edit with the
 * version it was based on. If it changed elsewhere first (the DM's rest or conditions, loot
 * from another player, an AI assistant), this tab's edits are merged over the server's copy
 * (lib/util.js mergeEdits) and saved again, so neither side's change is lost. Changes made
 * elsewhere are pulled in on focus and every few seconds while the tab is visible, but never
 * over unsaved edits here.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import * as api from '../lib/campaignApi'
import { mergeEdits } from '../lib/util'
import { useUi } from './UiContext'

const SAVE_DELAY = 600
const RETRY_DELAY = 5000

/** The parts of a character that are its data column (the rest are columns of their own). */
function dataOf(character) {
  const { id, name, version, campaignId, createdAt, updatedAt, ...data } = character
  return data
}

const CharacterContext = createContext(null)

export function CharacterProvider({ children }) {
  const { toast } = useUi()
  const [status, setStatus] = useState('loading') // loading | ready | error
  const [loadError, setLoadError] = useState(null)
  const [characters, setCharacters] = useState([])
  const [saveState, setSaveState] = useState('saved') // saved | pending | saving | error

  const listRef = useRef([])
  const synced = useRef({}) // { [id]: { ref, version } }: the copy the server has
  const saving = useRef(null)
  const timer = useRef(null)
  const refreshing = useRef(false)

  const dirtyOnes = () => listRef.current.filter((c) => synced.current[c.id] && synced.current[c.id].ref !== c)
  const anyDirty = () => dirtyOnes().length > 0

  const take = useCallback((list) => {
    synced.current = Object.fromEntries(list.map((c) => [c.id, { ref: c, version: c.version }]))
    listRef.current = list
    setCharacters(list)
  }, [])

  const load = useCallback(async () => {
    setStatus('loading')
    try {
      take(await api.listCharacters())
      setStatus('ready')
    } catch (error) {
      setLoadError(error)
      setStatus('error')
    }
  }, [take])

  useEffect(() => {
    load()
  }, [load])

  const replace = (id, next) => {
    listRef.current = listRef.current.map((c) => (c.id === id ? next : c))
    setCharacters(listRef.current)
  }

  /* ---------- saving ---------- */

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (saving.current) return saving.current
    const run = async () => {
      for (let current = dirtyOnes()[0]; current; current = dirtyOnes()[0]) {
        const base = synced.current[current.id]
        setSaveState('saving')
        let result
        try {
          result = await api.saveCharacter(current.id, { ...(current.name !== base.ref.name && { name: current.name }), data: dataOf(current), baseVersion: base.version })
        } catch (error) {
          setSaveState('error')
          if (error.status === 404) {
            // Deleted elsewhere: drop it here too.
            delete synced.current[current.id]
            listRef.current = listRef.current.filter((c) => c.id !== current.id)
            setCharacters(listRef.current)
            toast(`${current.name} was deleted somewhere else.`, { duration: 8000 })
            continue
          }
          if (error.status === 400 || error.status === 413) toast(`Couldn’t save ${current.name}: ${error.message}`, { tone: 'danger', duration: 8000 })
          else timer.current = setTimeout(flush, RETRY_DELAY) // offline or server error: keep trying
          return false
        }
        const server = result.character
        if (!result.saved) {
          // Changed elsewhere meanwhile: keep both. Our edits (since base) go over the server's copy,
          // which is now what we're based on, and the loop saves the result.
          const latest = listRef.current.find((c) => c.id === current.id) || current
          const merged = mergeEdits(base.ref, latest, server)
          synced.current[current.id] = { ref: server, version: server.version }
          replace(current.id, merged === server ? server : { ...merged, id: server.id, version: server.version, campaignId: server.campaignId })
          continue
        }
        const latest = listRef.current.find((c) => c.id === current.id)
        if (latest === current) {
          // The server's copy (cleaned up) becomes ours.
          synced.current[current.id] = { ref: server, version: server.version }
          replace(current.id, server)
        } else {
          synced.current[current.id] = { ref: current, version: server.version } // edited again meanwhile: send that next
        }
      }
      setSaveState('saved')
      return true
    }
    saving.current = run().finally(() => {
      saving.current = null
    })
    return saving.current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast])

  useEffect(() => {
    listRef.current = characters
    if (!anyDirty()) return
    setSaveState((s) => (s === 'saving' || s === 'error' ? s : 'pending'))
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, SAVE_DELAY)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characters, flush])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && anyDirty()) flush()
    }
    const onBeforeUnload = (event) => {
      if (saving.current || anyDirty()) event.preventDefault()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flush])

  /* ---------- changes made elsewhere ---------- */

  const refresh = useCallback(async () => {
    if (refreshing.current || saving.current || anyDirty()) return
    refreshing.current = true
    try {
      const versions = await api.fetchCharacterVersions()
      const known = synced.current
      const same = Object.keys(versions).length === Object.keys(known).length && Object.entries(versions).every(([id, v]) => known[id]?.version === v)
      if (same) return
      const list = await api.listCharacters()
      if (saving.current || anyDirty()) return
      // Keep unchanged characters as the same objects so open pages don't reset.
      const kept = list.map((c) => (known[c.id]?.version === c.version ? known[c.id].ref : c))
      synced.current = Object.fromEntries(kept.map((c) => [c.id, { ref: c, version: c.version }]))
      listRef.current = kept
      setCharacters(kept)
    } catch {
      // Offline etc.: try again next time.
    } finally {
      refreshing.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const check = () => document.visibilityState === 'visible' && refresh()
    const poll = setInterval(check, api.POLL_DELAY)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      clearInterval(poll)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [refresh])

  /* ---------- changes ---------- */

  /** Changes one character: a patch, or fn(character) returning the next one. */
  const update = useCallback((id, patch) => {
    setCharacters((list) => {
      const next = list.map((c) => {
        if (c.id !== id) return c
        const changed = typeof patch === 'function' ? patch(c) : { ...c, ...patch }
        return changed === c ? c : { ...changed, id: c.id, version: c.version }
      })
      listRef.current = next
      return next
    })
  }, [])

  /** Makes a character on the server. Resolves it, or null (with a toast) if that failed. */
  const create = useCallback(
    async (character) => {
      try {
        const made = await api.createCharacter(character)
        synced.current[made.id] = { ref: made, version: made.version }
        listRef.current = [made, ...listRef.current]
        setCharacters(listRef.current)
        return made
      } catch (error) {
        toast(`Couldn’t create the character: ${error.message}`, { tone: 'danger' })
        return null
      }
    },
    [toast],
  )

  /** Takes the server's copy of a character (e.g. after joining a campaign changed it), unless it has unsaved edits here. */
  const adopt = useCallback((server) => {
    const local = listRef.current.find((c) => c.id === server.id)
    if (local && synced.current[server.id] && synced.current[server.id].ref !== local) return
    synced.current[server.id] = { ref: server, version: server.version }
    listRef.current = local ? listRef.current.map((c) => (c.id === server.id ? server : c)) : [server, ...listRef.current]
    setCharacters(listRef.current)
  }, [])

  /** Deletes a character. Resolves true once it's gone. */
  const remove = useCallback(
    async (id) => {
      try {
        await api.deleteCharacter(id)
      } catch (error) {
        if (error.status !== 404) {
          toast(`Couldn’t delete the character: ${error.message}`, { tone: 'danger' })
          return false
        }
      }
      delete synced.current[id]
      listRef.current = listRef.current.filter((c) => c.id !== id)
      setCharacters(listRef.current)
      return true
    },
    [toast],
  )

  const value = useMemo(
    () => ({ characters, status, loadError, saveState, reload: load, refresh, update, create, remove, flush, adopt }),
    [characters, status, loadError, saveState, load, refresh, update, create, remove, flush, adopt],
  )
  return <CharacterContext.Provider value={value}>{children}</CharacterContext.Provider>
}

/** The characters' save state, or 'saved' outside the player side (no provider). */
export function useCharacterSaveState() {
  return useContext(CharacterContext)?.saveState ?? 'saved'
}

export function useCharacters() {
  const context = useContext(CharacterContext)
  if (!context) throw new Error('useCharacters must be used inside <CharacterProvider>')
  return context
}
