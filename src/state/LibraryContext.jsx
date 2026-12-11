/**
 * The DM's homebrew library (stat blocks, spells, items), shared by all their
 * campaigns and saved to their account (D1, via /api/library).
 *
 * Read it with useLibrary() and change it with update(fn), where fn receives
 * { monsters, spells, items } and returns the next one. Saving works like the
 * campaign store (CampaignContext): changed sections go out shortly after an
 * edit, each with the version it was based on; if a section changed elsewhere
 * (another tab, device, or the MCP server), the server's copy wins. Changes made
 * elsewhere are pulled in on focus and every few seconds while the tab is visible.
 *
 * On the player side (and unless the player turned it off in Player settings) `library` also has
 * the homebrew their DMs share with them (lib/library.js withSharedHomebrew; each such entry has
 * `shared`). update(fn) only ever sees and saves the user's own library (`own`).
 *
 * Usually reached through useMonsterList / useHomebrewMonsters, useSpellList /
 * useHomebrewSpells and useHomebrewItems rather than directly.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import * as api from '../lib/campaignApi'
import { emptyLibrary, LIBRARY_SECTIONS, withSharedHomebrew } from '../lib/library'
import { useUi } from './UiContext'
import { sideOf } from './useSide'

const SHARED_KEY = 'codex:play:dm-homebrew' // "off" hides DMs' shared homebrew on the player side
const readUseShared = () => {
  try {
    return localStorage.getItem(SHARED_KEY) !== 'off'
  } catch {
    return true
  }
}

const SAVE_DELAY = 600
const RETRY_DELAY = 5000
const LABELS = {
  monsters: 'homebrew stat blocks',
  spells: 'homebrew spells',
  items: 'homebrew items',
  races: 'homebrew races',
  subraces: 'homebrew subraces',
  classes: 'homebrew classes',
  subclasses: 'homebrew subclasses',
  backgrounds: 'homebrew backgrounds',
  feats: 'homebrew feats',
  spellLists: 'spell list additions',
}

function fromServer(server) {
  const library = emptyLibrary()
  const versions = {}
  for (const key of LIBRARY_SECTIONS) {
    library[key] = server.sections[key]?.data || []
    versions[key] = server.sections[key]?.version ?? 0
  }
  return { library, synced: { sections: { ...library }, versions } }
}

const isDirty = (library, synced) => !!library && !!synced && LIBRARY_SECTIONS.some((key) => library[key] !== synced.sections[key])

const LibraryContext = createContext(null)

export function LibraryProvider({ children }) {
  const { toast } = useUi()
  const [status, setStatus] = useState('loading') // loading | ready | error
  const [loadError, setLoadError] = useState(null)
  const [library, setLibrary] = useState(null)
  const [saveState, setSaveState] = useState('saved') // saved | pending | saving | error
  const [shared, setShared] = useState(null) // { sections, version }: homebrew DMs share with this user
  const [useShared, setUseSharedState] = useState(readUseShared)
  const side = sideOf(useLocation().pathname)

  const libraryRef = useRef(null)
  const synced = useRef(null)
  const saving = useRef(null)
  const timer = useRef(null)
  const refreshing = useRef(false)

  const apply = useCallback((server) => {
    const next = fromServer(server)
    synced.current = next.synced
    libraryRef.current = next.library
    setLibrary(next.library)
  }, [])

  const loadShared = useCallback(async () => {
    try {
      setShared(await api.fetchSharedHomebrew())
    } catch {
      // Not essential: the next poll tries again.
    }
  }, [])

  const load = useCallback(async () => {
    setStatus('loading')
    loadShared()
    try {
      apply(await api.fetchLibrary())
      setStatus('ready')
    } catch (error) {
      setLoadError(error)
      setStatus('error')
    }
  }, [apply, loadShared])

  useEffect(() => {
    load()
  }, [load])

  const sharedVersion = useRef(null)
  sharedVersion.current = shared?.version ?? null

  /* ---------- saving ---------- */

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (saving.current) return saving.current
    const run = async () => {
      while (isDirty(libraryRef.current, synced.current)) {
        const current = libraryRef.current
        const base = synced.current
        const changes = { sections: {} }
        for (const key of LIBRARY_SECTIONS) if (current[key] !== base.sections[key]) changes.sections[key] = { data: current[key], baseVersion: base.versions[key] }

        setSaveState('saving')
        let result
        try {
          result = await api.saveLibrary(changes)
        } catch (error) {
          setSaveState('error')
          if (error.status === 400 || error.status === 413) {
            toast(`Couldn’t save your homebrew: ${error.message}`, { tone: 'danger', duration: 8000 })
            return false
          }
          timer.current = setTimeout(flush, RETRY_DELAY) // offline or server error: keep trying
          return false
        }

        const next = { sections: { ...base.sections }, versions: { ...base.versions } }
        for (const [key, version] of Object.entries(result.saved)) {
          next.sections[key] = changes.sections[key].data
          next.versions[key] = version
        }
        const reloaded = []
        for (const [key, { data, version }] of Object.entries(result.conflicts)) {
          next.versions[key] = version
          if (data === null || data === undefined) continue
          next.sections[key] = data
          libraryRef.current = { ...libraryRef.current, [key]: data }
          reloaded.push(key)
        }
        synced.current = next
        if (reloaded.length) {
          setLibrary(libraryRef.current)
          toast(`Your ${reloaded.map((k) => LABELS[k]).join(' and ')} changed somewhere else, so the latest version was loaded. Your most recent edit there wasn’t kept.`, { duration: 8000 })
        }
      }
      setSaveState('saved')
      return true
    }
    saving.current = run().finally(() => {
      saving.current = null
    })
    return saving.current
  }, [toast])

  useEffect(() => {
    libraryRef.current = library
    if (!isDirty(library, synced.current)) return
    setSaveState((s) => (s === 'saving' || s === 'error' ? s : 'pending'))
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, SAVE_DELAY)
  }, [library, flush])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && isDirty(libraryRef.current, synced.current)) flush()
    }
    const onBeforeUnload = (event) => {
      if (saving.current || isDirty(libraryRef.current, synced.current)) event.preventDefault()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [flush])

  /* ---------- changes made elsewhere ---------- */

  /**
   * Pulls in changes made elsewhere: checks the versions, and fetches only when something changed.
   * force: skip the versions check (e.g. right after an import).
   */
  const refresh = useCallback(
    async ({ force = false } = {}) => {
      if (!synced.current || refreshing.current) return
      refreshing.current = true
      try {
        if (!force) {
          const { versions, shared: sharedNow } = await api.fetchLibraryVersions()
          if (sharedNow !== undefined && sharedNow !== sharedVersion.current) await loadShared()
          if (saving.current || isDirty(libraryRef.current, synced.current)) return
          if (LIBRARY_SECTIONS.every((key) => (versions[key] ?? 0) === synced.current.versions[key])) return
        }
        if (force) loadShared()
        if (saving.current || isDirty(libraryRef.current, synced.current)) return
        const server = await api.fetchLibrary()
        if (saving.current || isDirty(libraryRef.current, synced.current)) return
        const changed = LIBRARY_SECTIONS.filter((key) => (server.sections[key]?.version ?? 0) !== synced.current.versions[key])
        if (!changed.length) return
        const fresh = fromServer(server)
        // Keep untouched sections as the same arrays so open pages don't reset.
        const merged = { ...libraryRef.current }
        const next = { sections: { ...synced.current.sections }, versions: { ...synced.current.versions } }
        for (const key of changed) {
          merged[key] = fresh.library[key]
          next.sections[key] = fresh.library[key]
          next.versions[key] = fresh.synced.versions[key]
        }
        synced.current = next
        libraryRef.current = merged
        setLibrary(merged)
      } catch {
        // Offline etc.: try again next time.
      } finally {
        refreshing.current = false
      }
    },
    [loadShared],
  )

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

  const update = useCallback((fn) => {
    setLibrary((current) => {
      if (!current) return current
      const next = fn(current)
      return next === current ? current : next
    })
  }, [])

  const setUseShared = useCallback((on) => {
    setUseSharedState(on)
    try {
      localStorage.setItem(SHARED_KEY, on ? 'on' : 'off')
    } catch {
      // storage unavailable: just for this visit
    }
  }, [])

  const own = library || emptyLibrary()
  const showShared = side === 'player' && useShared && !!shared
  const shown = useMemo(() => (showShared ? withSharedHomebrew(own, shared.sections) : own), [showShared, own, shared])

  const value = useMemo(
    () => ({ library: shown, own, shared, useShared, setUseShared, status, loadError, saveState, reload: load, refresh, update, flush }),
    [shown, own, shared, useShared, setUseShared, status, loadError, saveState, load, refresh, update, flush],
  )
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
}

export function useLibrary() {
  const context = useContext(LibraryContext)
  if (!context) throw new Error('useLibrary must be used inside <LibraryProvider>')
  return context
}

/** Add, update and delete homebrew items (the loot generator's homebrew pool). */
export function useHomebrewItems() {
  const { library, update } = useLibrary()
  const items = library.items
  const save = useCallback(
    (item) => update((l) => ({ ...l, items: l.items.some((x) => x.id === item.id) ? l.items.map((x) => (x.id === item.id ? item : x)) : [item, ...l.items] })),
    [update],
  )
  const remove = useCallback((id) => update((l) => ({ ...l, items: l.items.filter((x) => x.id !== id) })), [update])
  return { items, save, remove, find: (id) => items.find((x) => x.id === id) }
}

/** Add, update and delete homebrew character options of one kind (races, subraces, classes, subclasses, backgrounds, feats), by index. */
export function useHomebrewOptions(section) {
  const { library, update } = useLibrary()
  const list = library[section] || []
  const save = useCallback(
    (entry) => update((l) => ({ ...l, [section]: (l[section] || []).some((x) => x.index === entry.index) ? l[section].map((x) => (x.index === entry.index ? entry : x)) : [...(l[section] || []), entry] })),
    [update, section],
  )
  const remove = useCallback((index) => update((l) => ({ ...l, [section]: (l[section] || []).filter((x) => x.index !== index) })), [update, section])
  return { list, save, remove, find: (index) => list.find((x) => x.index === index) }
}
