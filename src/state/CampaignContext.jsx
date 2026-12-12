/**
 * Campaign store, saved to the signed-in user's account (D1, via /api/campaigns).
 *
 * Everything a DM creates (party, encounters, combat, NPCs, loot, journal,
 * calendar) belongs to a campaign. Several campaigns can exist; one is active.
 * Components read the active campaign with useCampaign() and change it with
 * update(fn), where fn receives the current campaign and returns the next one.
 *
 * Saving: the campaign model (src/lib/campaign.js) splits a campaign into
 * sections. Changes are saved shortly after they happen, sending only the
 * sections whose object changed (update() is immutable, so a reference check
 * finds them). Each section carries a version; if it changed somewhere else
 * (another tab, device, or the MCP server), the server's copy wins and is
 * loaded in. Changes made elsewhere are pulled in as soon as the tab is focused,
 * and every few seconds while it's visible (a cheap versions check first).
 *
 * Worlds: every campaign is set in a world (lib/world.js), which holds the calendar's
 * layout and seasons. The campaign stores only its date; the campaign given to pages
 * has the world's calendar put back in (withWorld), so they read campaign.calendar.config
 * as before. The world is edited with updateWorld() and saved the same debounced way.
 *
 * Players: characters playing in the campaign come with it (`characters`, polled like the
 * sections). Their party members are linked (lib/party.js), and the party given to pages has
 * each one's live numbers laid over it (withLinkedParty); they're the player's to change.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { migrate, newCampaign, SECTIONS } from '../lib/campaign'
import * as api from '../lib/campaignApi'
import { withLinkedParty } from '../lib/party'
import { mergeEdits, uid } from '../lib/util'
import { storedCalendar, withWorld } from '../lib/world'
import { useAuth } from './AuthContext'
import { useLibrary } from './LibraryContext'
import { useUi } from './UiContext'
import { LIVE_POLL_DELAY, useCampaignRoom } from './useCampaignRoom'

/** Where campaigns lived before accounts existed. Offered for import once per browser. */
const LEGACY_KEY = 'codex:store:v1'
const SAVE_DELAY = 600
const RETRY_DELAY = 5000

/* ---------- pure helpers ---------- */

/** Builds the app's campaign from the server's shape, plus the record of what the server has. */
function fromServer(server) {
  const raw = { id: server.id, name: server.name, createdAt: server.createdAt }
  for (const [key, section] of Object.entries(server.sections)) raw[key] = section.data
  const campaign = { ...migrate(raw), worldId: server.worldId }
  const synced = { id: campaign.id, name: campaign.name, sections: {}, versions: {} }
  for (const key of SECTIONS) {
    // Track the migrated objects, so upgrading an old save doesn't count as a change.
    synced.sections[key] = campaign[key]
    synced.versions[key] = server.sections[key]?.version ?? 0
  }
  return { campaign, synced }
}

/** The linked characters' { id: version }. */
const versionsOf = (list) => Object.fromEntries((list || []).map((ch) => [ch.id, ch.version]))
const sameVersions = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, v]) => b[id] === v)

const worldDirty = (world, synced) =>
  !!world && !!synced && world.id === synced.id && (world.name !== synced.name || world.calendar !== synced.calendar || world.moons !== synced.moons)

const isDirty = (campaign, synced) =>
  !!campaign && !!synced && campaign.id === synced.id && (campaign.name !== synced.name || SECTIONS.some((key) => campaign[key] !== synced.sections[key]))

const toSummary = (server) => ({
  id: server.id,
  name: server.name,
  worldId: server.worldId,
  createdAt: server.createdAt,
  role: server.role,
  partyCount: server.sections?.party?.data?.length ?? 0,
  journalCount: server.sections?.journal?.data?.entries?.length ?? 0,
})

function readLegacy() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LEGACY_KEY))
    const campaigns = Object.values(parsed?.campaigns || {}).filter((c) => c && typeof c.name === 'string')
    return campaigns.length ? { parsed, campaigns } : null
  } catch {
    return null
  }
}

const CampaignContext = createContext(null)

export function CampaignProvider({ children }) {
  const { user } = useAuth()
  const { toast, confirm } = useUi()
  const { refresh: refreshLibrary } = useLibrary()
  const activeKey = `codex:active-campaign:${user.id}`
  const legacyDismissedKey = `codex:legacy-import-dismissed:${user.id}`

  const [status, setStatus] = useState('loading') // loading | ready | error
  const [loadError, setLoadError] = useState(null)
  const [summaries, setSummaries] = useState([])
  const [campaign, setCampaign] = useState(null)
  const [saveState, setSaveState] = useState('saved') // saved | pending | saving | error
  const [legacyCount, setLegacyCount] = useState(() => readLegacy()?.campaigns.length ?? 0)
  const [world, setWorld] = useState(null) // the active campaign's world
  const [worlds, setWorlds] = useState([]) // all the user's worlds, with their campaigns
  const [worldSaveState, setWorldSaveState] = useState('saved')

  const campaignRef = useRef(null) // latest campaign, for the save loop
  const synced = useRef(null) // what the server has for the active campaign
  const saving = useRef(null) // the running save loop's promise
  const timer = useRef(null)
  const refreshing = useRef(false)
  const worldRef = useRef(null) // latest world, for update() and the save loop
  const worldSynced = useRef(null) // what the server has for it: { id, name, calendar, version }
  const worldSaving = useRef(null)
  const worldTimer = useRef(null)
  const refreshRef = useRef(null)
  const lastCheck = useRef(0) // when we last checked for changes made elsewhere
  const checkAfterSave = useRef(false) // a change was announced while we had unsaved edits
  const [reviewVersion, setReviewVersion] = useState('') // changes when players' homebrew awaiting review might (components/HomebrewReview.jsx)
  const [linked, setLinked] = useState([]) // the players' characters in the active campaign (worker/domain/characters.js toLinked)
  const linkedRef = useRef([])
  const partyCache = useRef({ party: null, linked: null, shown: null })

  /** Takes the server's list of linked characters, keeping the same array when nothing moved. */
  const takeLinked = useCallback((list = []) => {
    if (sameVersions(versionsOf(list), versionsOf(linkedRef.current)) && list.length === linkedRef.current.length) return
    linkedRef.current = list
    setLinked(list)
  }, [])

  /** Takes the server's copy of linked characters it just changed (a DM's condition or rest), without waiting for the poll. */
  const takeLinkedCharacters = useCallback((changed = []) => {
    const byId = new Map(changed.filter(Boolean).map((ch) => [ch.id, ch]))
    if (!byId.size) return
    linkedRef.current = linkedRef.current.map((ch) => (byId.has(ch.id) && byId.get(ch.id).version >= ch.version ? byId.get(ch.id) : ch))
    setLinked(linkedRef.current)
  }, [])

  /** The party as pages see it: linked members with their character's live numbers. Same array for the same inputs. */
  const shownParty = useCallback((party) => {
    const cache = partyCache.current
    if (cache.party === party && cache.linked === linkedRef.current) return cache.shown
    const shown = withLinkedParty(party, linkedRef.current)
    partyCache.current = { party, linked: linkedRef.current, shown }
    return shown
  }, [])

  const takeWorld = useCallback((next) => {
    worldSynced.current = next && { id: next.id, name: next.name, calendar: next.calendar, moons: next.moons, version: next.version }
    worldRef.current = next
    setWorld(next)
    setWorldSaveState('saved')
  }, [])

  const reloadWorlds = useCallback(() => api.listWorlds().then(setWorlds, () => {}), [])

  /** Makes a campaign from the server the active one. */
  const activate = useCallback(
    (server) => {
      const next = fromServer(server)
      synced.current = next.synced
      campaignRef.current = next.campaign
      setCampaign(next.campaign)
      takeLinked(server.characters)
      if (server.world && (server.world.id !== worldSynced.current?.id || !worldDirty(worldRef.current, worldSynced.current))) takeWorld(server.world)
      setSaveState('saved')
      localStorage.setItem(activeKey, server.id)
    },
    [activeKey, takeWorld, takeLinked],
  )

  const deactivate = useCallback(() => {
    synced.current = null
    campaignRef.current = null
    setCampaign(null)
    setSaveState('saved')
  }, [])

  /* ---------- saving ---------- */

  /** Saves pending changes now. Resolves true once everything is saved, false if saving failed. */
  const flush = useCallback(() => {
    clearTimeout(timer.current)
    if (saving.current) return saving.current

    const run = async () => {
      // Loop until nothing is left: edits made while a save is in flight go out next.
      while (isDirty(campaignRef.current, synced.current)) {
        const current = campaignRef.current
        const base = synced.current
        const changes = { sections: {} }
        if (current.name !== base.name) changes.name = current.name
        for (const key of SECTIONS) {
          if (current[key] !== base.sections[key]) changes.sections[key] = { data: current[key], baseVersion: base.versions[key] }
        }

        setSaveState('saving')
        let result
        try {
          result = await api.saveCampaign(current.id, changes)
        } catch (error) {
          setSaveState('error')
          if (error.status === 404 || error.status === 403) {
            toast(`Couldn’t save “${current.name}”: ${error.message}`, { tone: 'danger', duration: 8000 })
            return false
          }
          if (error.status === 400 || error.status === 413) {
            toast(`Couldn’t save: ${error.message}`, { tone: 'danger', duration: 8000 })
            return false
          }
          timer.current = setTimeout(flush, RETRY_DELAY) // offline or server error: keep trying
          return false
        }

        const next = { ...base, sections: { ...base.sections }, versions: { ...base.versions } }
        if ('name' in changes) next.name = changes.name
        for (const [key, version] of Object.entries(result.saved)) {
          next.sections[key] = changes.sections[key].data
          next.versions[key] = version
        }

        // Sections changed elsewhere since we loaded them (a player's initiative or loot move, an AI
        // assistant, another tab): the server's copy becomes our base, with our edits merged over it
        // (lib/util.js mergeEdits); the loop then saves what we added.
        const reloaded = []
        for (const [key, { data, version }] of Object.entries(result.conflicts)) {
          next.versions[key] = version
          if (data === null) continue // the row is missing; the next pass recreates it
          const fixed = migrate({ ...campaignRef.current, [key]: data })[key]
          const merged = mergeEdits(base.sections[key], campaignRef.current[key], fixed)
          next.sections[key] = fixed
          campaignRef.current = { ...campaignRef.current, [key]: merged }
          reloaded.push(key)
        }
        synced.current = next
        if (reloaded.length) {
          setCampaign((prev) => (prev?.id === current.id ? { ...prev, ...Object.fromEntries(reloaded.map((key) => [key, campaignRef.current[key]])) } : prev))
        }
      }
      setSaveState('saved')
      if (checkAfterSave.current) {
        checkAfterSave.current = false
        setTimeout(() => refreshRef.current?.(), 0)
      }
      return true
    }

    saving.current = run().finally(() => {
      saving.current = null
    })
    return saving.current
  }, [toast])

  // Save a moment after each change.
  useEffect(() => {
    campaignRef.current = campaign
    if (!isDirty(campaign, synced.current)) return
    setSaveState((s) => (s === 'saving' || s === 'error' ? s : 'pending'))
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, SAVE_DELAY)
  }, [campaign, flush])

  /* ---------- the world ---------- */

  /** Saves pending world changes now. Resolves true once saved. */
  const flushWorld = useCallback(() => {
    clearTimeout(worldTimer.current)
    if (worldSaving.current) return worldSaving.current
    const run = async () => {
      while (worldDirty(worldRef.current, worldSynced.current)) {
        const current = worldRef.current
        const base = worldSynced.current
        setWorldSaveState('saving')
        let result
        try {
          result = await api.saveWorld(current.id, {
            ...(current.name !== base.name && { name: current.name }),
            ...(current.calendar !== base.calendar && { calendar: current.calendar }),
            ...(current.moons !== base.moons && { moons: current.moons }),
            baseVersion: base.version,
          })
        } catch (error) {
          setWorldSaveState('error')
          if (error.status === 0 || error.status >= 500) worldTimer.current = setTimeout(flushWorld, RETRY_DELAY)
          else toast(`Couldn’t save the world: ${error.message}`, { tone: 'danger', duration: 8000 })
          return false
        }
        if (!result.saved) {
          // Changed somewhere else first: take that copy.
          takeWorld(result.world)
          toast('The world’s settings changed somewhere else, so the latest version was loaded. Your most recent edit there wasn’t kept.', { duration: 8000 })
          return false
        }
        const stillEditing = worldRef.current !== current
        worldSynced.current = { id: current.id, name: current.name, calendar: current.calendar, moons: current.moons, version: result.world.version }
        if (!stillEditing) {
          // The server's copy (cleaned up) becomes ours.
          worldSynced.current = { ...worldSynced.current, name: result.world.name, calendar: result.world.calendar, moons: result.world.moons }
          worldRef.current = result.world
          setWorld(result.world)
        }
        // A calendar change moves every campaign's date onto the new calendar on the server: pull that in.
        if (current.calendar !== base.calendar) refreshRef.current?.()
      }
      setWorldSaveState('saved')
      reloadWorlds()
      return true
    }
    worldSaving.current = run().finally(() => {
      worldSaving.current = null
    })
    return worldSaving.current
  }, [toast, takeWorld, reloadWorlds])

  // Save the world a moment after each change.
  useEffect(() => {
    worldRef.current = world
    if (!worldDirty(world, worldSynced.current)) return
    setWorldSaveState((s) => (s === 'saving' || s === 'error' ? s : 'pending'))
    clearTimeout(worldTimer.current)
    worldTimer.current = setTimeout(flushWorld, SAVE_DELAY)
  }, [world, flushWorld])

  /** Changes the active campaign's world: { name?, calendar?, moons? }, or a function of it. */
  const updateWorld = useCallback((patch) => {
    setWorld((current) => (current ? { ...current, ...(typeof patch === 'function' ? patch(current) : patch) } : current))
  }, [])

  // Leaving the tab saves straight away; closing it with unsaved changes asks first.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && isDirty(campaignRef.current, synced.current)) flush()
      if (document.visibilityState === 'hidden' && worldDirty(worldRef.current, worldSynced.current)) flushWorld()
    }
    const onBeforeUnload = (event) => {
      if (saving.current || isDirty(campaignRef.current, synced.current)) event.preventDefault()
      if (worldSaving.current || worldDirty(worldRef.current, worldSynced.current)) event.preventDefault()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [flush, flushWorld])

  /* ---------- loading ---------- */

  const load = useCallback(async () => {
    setStatus('loading')
    try {
      const list = await api.listCampaigns() // gives campaigns from before worlds a world first
      setSummaries(list)
      reloadWorlds()
      const saved = localStorage.getItem(activeKey)
      const pick = list.find((c) => c.id === saved) || list[0]
      if (pick) activate(await api.fetchCampaign(pick.id))
      else deactivate()
      setStatus('ready')
    } catch (error) {
      setLoadError(error)
      setStatus('error')
    }
  }, [activeKey, activate, deactivate, reloadWorlds])

  useEffect(() => {
    load()
  }, [load])

  /**
   * Pulls in changes made elsewhere (another tab, device, or the MCP server). Checks the
   * section versions first and only fetches the campaign when something changed.
   * withList: also refresh the campaign list (on focus; other campaigns may have changed).
   */
  const refresh = useCallback(async ({ withList = false } = {}) => {
    const current = campaignRef.current
    lastCheck.current = Date.now()
    if (current && (saving.current || isDirty(current, synced.current))) checkAfterSave.current = true // look once our edits are saved
    if (!current || refreshing.current || saving.current || isDirty(current, synced.current)) return
    refreshing.current = true
    try {
      if (withList) {
        api.listCampaigns().then(setSummaries, () => {})
        reloadWorlds()
      }
      const { name, versions, world: worldVersion, characters = {}, review = '' } = await api.fetchCampaignVersions(current.id)
      if (campaignRef.current?.id !== current.id || !synced.current) return
      setReviewVersion(review)
      const worldMoved = !worldVersion || worldVersion.id !== worldSynced.current?.id || worldVersion.version !== worldSynced.current?.version
      const charactersMoved = !sameVersions(characters, versionsOf(linkedRef.current))
      if (!worldMoved && !charactersMoved && name === synced.current.name && SECTIONS.every((key) => (versions[key] ?? 0) === synced.current.versions[key])) return
      const [list, server] = await Promise.all([api.listCampaigns(), api.fetchCampaign(current.id)])
      setSummaries(list)
      // The world (its calendar) changed elsewhere: take it, unless it's being edited here.
      if (worldMoved && server.world && !worldSaving.current && !worldDirty(worldRef.current, worldSynced.current)) {
        takeWorld(server.world)
        if (server.worldId !== campaignRef.current.worldId) setCampaign((prev) => (prev?.id === current.id ? { ...prev, worldId: server.worldId } : prev))
        reloadWorlds()
      }
      // The players' characters are theirs to change, so they're always taken.
      if (campaignRef.current?.id === current.id) takeLinked(server.characters)
      // Skip if anything changed locally while we were fetching.
      if (campaignRef.current?.id !== current.id || saving.current || isDirty(campaignRef.current, synced.current)) return
      const changed = SECTIONS.filter((key) => (server.sections[key]?.version ?? 0) !== synced.current.versions[key])
      if (!changed.length && server.name === synced.current.name) return
      const fresh = fromServer(server)
      // Keep untouched sections as the same objects so open pages don't reset.
      const merged = { ...campaignRef.current, name: fresh.campaign.name }
      const next = { ...synced.current, name: fresh.campaign.name, sections: { ...synced.current.sections }, versions: { ...synced.current.versions } }
      for (const key of changed) {
        merged[key] = fresh.campaign[key]
        next.sections[key] = fresh.campaign[key]
        next.versions[key] = fresh.synced.versions[key]
      }
      synced.current = next
      campaignRef.current = merged
      setCampaign(merged)
    } catch (error) {
      if (error.status === 404) {
        toast(`“${current.name}” was deleted somewhere else.`)
        load()
      }
      // Anything else (offline, etc.): try again next time.
    } finally {
      refreshing.current = false
    }
  }, [load, toast, takeWorld, reloadWorlds, takeLinked])
  refreshRef.current = refresh

  // The campaign's live room (worker/live): who has it open, and a nudge when something was saved.
  const room = useCampaignRoom(campaign?.id, () => refreshRef.current?.())
  const liveRef = useRef(false)
  liveRef.current = room.connected

  // Check straight away when the tab comes back, and every few seconds while it's visible
  // (so changes show up even with the app side by side with an AI chat).
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && refresh({ withList: true })
    const onFocus = () => refresh({ withList: true })
    // While the live room is connected it tells us when to look; poll only now and then.
    const poll = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (liveRef.current && Date.now() - lastCheck.current < LIVE_POLL_DELAY) return
      refresh()
    }, api.POLL_DELAY)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  /* ---------- campaigns saved in this browser before accounts ---------- */

  const importLegacy = useCallback(async () => {
    const legacy = readLegacy()
    if (!legacy) return
    try {
      let last = null
      for (const c of legacy.campaigns) last = await api.createCampaign(c)
      // Keep a copy under another key rather than deleting it outright.
      localStorage.setItem(`${LEGACY_KEY}:imported`, JSON.stringify(legacy.parsed))
      localStorage.removeItem(LEGACY_KEY)
      setLegacyCount(0)
      refreshLibrary({ force: true }) // their homebrew joined the library
      setSummaries(await api.listCampaigns())
      if (!campaignRef.current && last) activate(last)
      const n = legacy.campaigns.length
      toast(`Imported ${n} campaign${n === 1 ? '' : 's'} into your account`, { tone: 'success' })
    } catch (error) {
      toast(`Import failed: ${error.message}`, { tone: 'danger' })
      setSummaries(await api.listCampaigns().catch(() => summaries))
    }
  }, [activate, toast, summaries, refreshLibrary])

  // Offer the import once, after the account's campaigns have loaded.
  const offered = useRef(false)
  useEffect(() => {
    if (status !== 'ready' || offered.current || !legacyCount || localStorage.getItem(legacyDismissedKey)) return
    offered.current = true
    const names = readLegacy()?.campaigns.map((c) => `“${c.name}”`).join(', ')
    confirm({
      title: 'Import campaigns from this browser?',
      message: `This browser has ${legacyCount === 1 ? 'a campaign' : `${legacyCount} campaigns`} saved from before accounts: ${names}. Import ${legacyCount === 1 ? 'it' : 'them'} into your account? You can also do this later from App settings.`,
      confirmLabel: 'Import',
      cancelLabel: 'Not now',
    }).then((ok) => {
      if (ok) importLegacy()
      else localStorage.setItem(legacyDismissedKey, '1')
    })
  }, [status, legacyCount, legacyDismissedKey, confirm, importLegacy])

  /* ---------- editing ---------- */

  /**
   * fn gets the campaign as pages see it (with the world's calendar and linked characters'
   * numbers). Only the date of the calendar it returns is kept: the layout belongs to the
   * world (updateWorld). An untouched party stays the stored one.
   */
  const update = useCallback(
    (fn) => {
      setCampaign((current) => {
        if (!current) return current
        const party = shownParty(current.party)
        const shown = { ...withWorld(current, worldRef.current), party }
        const next = fn(shown)
        if (next === shown) return current
        return { ...next, calendar: next.calendar === shown.calendar ? current.calendar : storedCalendar(next.calendar), party: next.party === party ? current.party : next.party }
      })
    },
    [shownParty],
  )

  /** Adds a journal entry stamped with real and in-game time. */
  const addLog = useCallback(
    (entry) => {
      update((c) => ({
        ...c,
        journal: {
          ...c.journal,
          entries: [
            { id: uid(), realTime: Date.now(), gameTime: c.calendar.now, session: c.journal.session, type: 'note', ...entry },
            ...c.journal.entries,
          ],
        },
      }))
    },
    [update],
  )

  /** Moves the in-game clock forward (or back, with a negative number). */
  const advanceTime = useCallback(
    (minutes) => {
      update((c) => ({ ...c, calendar: { ...c.calendar, now: Math.max(0, c.calendar.now + Math.round(minutes)) } }))
    },
    [update],
  )

  /** Saves what's pending before leaving the active campaign. False (with a toast) if that failed. */
  const settle = useCallback(async () => {
    if ((await flush()) && (await flushWorld())) return true
    toast('Your latest changes haven’t been saved yet. Check your connection and try again.', { tone: 'danger' })
    return false
  }, [flush, flushWorld, toast])

  // The campaign as pages see it: the world's calendar put in, and linked party members' live numbers.
  const shownCampaign = useMemo(() => {
    const withCalendar = withWorld(campaign, world)
    if (!withCalendar) return withCalendar
    const party = shownParty(campaign.party)
    return party === campaign.party ? withCalendar : { ...withCalendar, party }
    // linked: shownParty reads it from its ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaign, world, linked, shownParty])

  // The campaign list, with the active campaign's live name and counts.
  const campaigns = useMemo(
    () =>
      summaries.map((s) =>
        s.id === campaign?.id ? { ...s, name: campaign.name, partyCount: campaign.party.length, journalCount: campaign.journal.entries.length } : s,
      ),
    [summaries, campaign],
  )

  const value = useMemo(
    () => ({
      campaign: shownCampaign,
      characters: linked,
      takeLinkedCharacters,
      /** Who has the campaign open right now: { connected, people: [{ userId, name, role }] } (worker/live). */
      room,
      reviewVersion,
      /** Checks for changes made elsewhere now (e.g. after removing a player). */
      refresh,
      campaigns,
      world,
      worlds,
      updateWorld,
      status,
      loadError,
      saveState: worldSaveState !== 'saved' && saveState !== 'error' ? worldSaveState : saveState,
      reload: load,
      update,
      addLog,
      advanceTime,
      legacyCount,
      importLegacy,
      /**
       * Creates a campaign and switches to it. Resolves true on success.
       * worldId: the world it's set in (needed when there are several); or newWorldName
       * to set it in a new world with the real-world calendar.
       */
      async createCampaign(name, { worldId, newWorldName } = {}) {
        if (!(await settle())) return false
        try {
          const inWorld = newWorldName ? (await api.createWorld({ name: newWorldName })).id : worldId
          const server = await api.createCampaign(newCampaign(name), { worldId: inWorld })
          setSummaries((list) => [...list, toSummary(server)])
          activate(server)
          reloadWorlds()
          return true
        } catch (error) {
          toast(`Couldn’t create the campaign: ${error.message}`, { tone: 'danger' })
          return false
        }
      },
      async switchCampaign(id) {
        if (id === campaignRef.current?.id || !(await settle())) return false
        try {
          activate(await api.fetchCampaign(id))
          return true
        } catch (error) {
          toast(`Couldn’t open that campaign: ${error.message}`, { tone: 'danger' })
          return false
        }
      },
      /** Creates a world (real-world calendar). Resolves it, or null. */
      async createWorld(name) {
        try {
          const created = await api.createWorld({ name })
          await reloadWorlds()
          return created
        } catch (error) {
          toast(`Couldn’t create the world: ${error.message}`, { tone: 'danger' })
          return null
        }
      },
      async deleteWorld(id) {
        try {
          await api.deleteWorld(id)
          await reloadWorlds()
          return true
        } catch (error) {
          toast(`Couldn’t delete the world: ${error.message}`, { tone: 'danger' })
          return false
        }
      },
      /** Sets the active campaign in another world; its date stays on the same day where it can. */
      async moveToWorld(worldId) {
        const current = campaignRef.current
        if (!current || !(await settle())) return false
        try {
          await api.moveCampaign(current.id, worldId)
          activate(await api.fetchCampaign(current.id))
          setSummaries((list) => list.map((s) => (s.id === current.id ? { ...s, worldId } : s)))
          reloadWorlds()
          return true
        } catch (error) {
          toast(`Couldn’t move the campaign: ${error.message}`, { tone: 'danger' })
          return false
        }
      },
      async deleteCampaign(id) {
        try {
          if (id === campaignRef.current?.id) clearTimeout(timer.current)
          await api.deleteCampaign(id)
          const rest = summaries.filter((c) => c.id !== id)
          setSummaries(rest)
          reloadWorlds()
          if (id === campaignRef.current?.id) {
            // Deleting the last campaign returns to the welcome screen.
            if (rest.length) activate(await api.fetchCampaign(rest[0].id))
            else deactivate()
          }
          return true
        } catch (error) {
          toast(`Couldn’t delete the campaign: ${error.message}`, { tone: 'danger' })
          return false
        }
      },
      /** Adds a campaign from an exported backup, or overwrites the one with the same id. */
      async importCampaign(data, { replace = false } = {}) {
        if (!(await settle())) return false
        try {
          const server = await api.createCampaign(data, { replace }) // goes in the world with its calendar (a new one if none matches)
          refreshLibrary({ force: true }) // the backup's homebrew joined the library
          reloadWorlds()
          setSummaries(await api.listCampaigns())
          activate(server)
          return true
        } catch (error) {
          toast(`Import failed: ${error.message}`, { tone: 'danger' })
          return false
        }
      },
    }),
    [shownCampaign, linked, takeLinkedCharacters, room, reviewVersion, refresh, campaigns, world, worlds, updateWorld, worldSaveState, status, loadError, saveState, load, update, addLog, advanceTime, legacyCount, importLegacy, settle, activate, deactivate, summaries, toast, refreshLibrary, reloadWorlds],
  )

  return <CampaignContext.Provider value={value}>{children}</CampaignContext.Provider>
}

export function useCampaign() {
  const context = useContext(CampaignContext)
  if (!context) throw new Error('useCampaign must be used inside <CampaignProvider>')
  return context
}
