/**
 * Campaign store, persisted to localStorage.
 *
 * Everything a DM creates (party, encounters, combat, NPCs, loot, journal,
 * calendar) belongs to a campaign. Several campaigns can exist; one is active.
 * Components read the active campaign with useCampaign() and change it with
 * update(fn), where fn receives the current campaign and returns the next one.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { convertCalendarTime, DEFAULT_CALENDAR, defaultStartMinutes, isLegacyDefaultCalendar } from '../lib/calendar'
import { emptyCombat } from '../lib/combat'
import { defaultLootConfig } from '../lib/loot'
import { uid } from '../lib/util'

const STORAGE_KEY = 'codex:store:v1'

export function newCampaign(name = 'My Campaign') {
  return {
    id: uid(),
    name,
    createdAt: Date.now(),
    settings: {
      autoRollInitiative: true,
      coins: ['cp', 'sp', 'ep', 'gp', 'pp'], // coin types this campaign uses
      monsterHp: 'average', // "average" | "roll"
      advanceClockAfterCombat: true,
      useXp: true, // off for milestone levelling: hides XP totals and awards
    },
    party: [],
    encounters: [],
    combat: emptyCombat(),
    npcs: [],
    loot: { piles: [], customItems: [], config: defaultLootConfig(0), draft: null },
    journal: { entries: [], session: 0 },
    calendar: { config: DEFAULT_CALENDAR, now: defaultStartMinutes() },
    homebrew: { monsters: [], spells: [] }, // stat blocks and spells pasted in or written by the DM (same shapes as the SRD API)
  }
}

/** The old digital/physical dice switch became a single auto-roll setting. */
function migrateSettings(defaults, saved = {}) {
  const { diceMode, ...rest } = saved
  const settings = { ...defaults, ...rest }
  if (diceMode && saved.autoRollInitiative === undefined) settings.autoRollInitiative = diceMode !== 'physical'
  return settings
}

/** Fills in any keys added in newer versions so old saves keep working. */
function migrate(campaign) {
  const base = newCampaign(campaign.name)
  return {
    ...base,
    ...campaign,
    settings: migrateSettings(base.settings, campaign.settings),
    combat: { ...base.combat, ...campaign.combat },
    loot: { ...base.loot, ...campaign.loot, config: { ...base.loot.config, ...campaign.loot?.config } },
    journal: { ...base.journal, ...campaign.journal },
    calendar: migrateCalendar({ ...base.calendar, ...campaign.calendar }),
    npcs: (campaign.npcs || []).map(migrateNpc),
    homebrew: { ...base.homebrew, ...campaign.homebrew },
  }
}

/**
 * Campaigns still on the old fantasy default calendar move to the real-world
 * months, keeping the same year, month number, day and time.
 */
function migrateCalendar(calendar) {
  if (!isLegacyDefaultCalendar(calendar.config)) return calendar
  return { config: DEFAULT_CALENDAR, now: convertCalendarTime(calendar.now, calendar.config, DEFAULT_CALENDAR) }
}

/** NPC gender used to be masculine / feminine / neutral; it's now male / female. */
function migrateNpc(npc) {
  const legacy = { masculine: 'male', feminine: 'female' }
  if (legacy[npc.gender]) return { ...npc, gender: legacy[npc.gender] }
  if (npc.gender === 'neutral') return { ...npc, gender: Math.random() < 0.5 ? 'male' : 'female' }
  return npc
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      const campaigns = {}
      for (const [id, campaign] of Object.entries(parsed.campaigns || {})) campaigns[id] = migrate(campaign)
      const activeId = campaigns[parsed.activeId] ? parsed.activeId : Object.keys(campaigns)[0] || null
      return { activeId, campaigns }
    }
  } catch (error) {
    console.warn('Could not read saved campaigns; starting fresh.', error)
  }
  // First visit: no campaigns yet. The app shows a welcome screen until one is created.
  return { activeId: null, campaigns: {} }
}

const CampaignContext = createContext(null)

export function CampaignProvider({ children }) {
  const [store, setStore] = useState(loadStore)

  // Persist on every change. The data is small, so a full write is fine.
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
    } catch (error) {
      console.error('Saving failed — localStorage may be full.', error)
    }
  }, [store])

  // Keep multiple open tabs in sync.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY && event.newValue) setStore(loadStore())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const campaign = store.campaigns[store.activeId] || null

  const update = useCallback((fn) => {
    setStore((prev) => {
      const current = prev.campaigns[prev.activeId]
      if (!current) return prev
      const next = fn(current)
      if (next === current) return prev
      return { ...prev, campaigns: { ...prev.campaigns, [prev.activeId]: next } }
    })
  }, [])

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

  const value = useMemo(
    () => ({
      campaign,
      update,
      addLog,
      advanceTime,
      campaigns: Object.values(store.campaigns).sort((a, b) => a.createdAt - b.createdAt),
      createCampaign(name) {
        const created = newCampaign(name)
        setStore((prev) => ({ activeId: created.id, campaigns: { ...prev.campaigns, [created.id]: created } }))
      },
      switchCampaign(id) {
        setStore((prev) => (prev.campaigns[id] ? { ...prev, activeId: id } : prev))
      },
      deleteCampaign(id) {
        setStore((prev) => {
          const campaigns = { ...prev.campaigns }
          delete campaigns[id]
          // Deleting the last campaign returns to the welcome screen.
          const activeId = campaigns[prev.activeId] ? prev.activeId : Object.keys(campaigns)[0] || null
          return { activeId, campaigns }
        })
      },
      /** Replaces or adds a campaign from an exported backup file. */
      importCampaign(data) {
        const imported = migrate({ ...data, id: data.id || uid() })
        setStore((prev) => ({ activeId: imported.id, campaigns: { ...prev.campaigns, [imported.id]: imported } }))
      },
    }),
    [campaign, update, addLog, advanceTime, store.campaigns],
  )

  return <CampaignContext.Provider value={value}>{children}</CampaignContext.Provider>
}

export function useCampaign() {
  const context = useContext(CampaignContext)
  if (!context) throw new Error('useCampaign must be used inside <CampaignProvider>')
  return context
}
