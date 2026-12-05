/**
 * The campaign model, shared by the app (src/state/CampaignContext.jsx) and the
 * Worker (worker/domain/campaigns.js), so both build and upgrade campaigns the same way.
 *
 * A campaign is { id, name, createdAt, ...sections }. On the server each section
 * is its own versioned row (see migrations/0002_campaigns.sql); SECTIONS lists them.
 * Any new campaign field must be added to newCampaign() and migrate(), and if it's
 * a new top-level key, to SECTIONS.
 */
import { convertCalendarTime, DEFAULT_CALENDAR, defaultStartMinutes, isLegacyDefaultCalendar } from './calendar'
import { emptyCombat } from './combat'
import { defaultLootConfig } from './loot'
import { uid } from './util'

/** The parts of a campaign saved separately on the server. */
export const SECTIONS = ['settings', 'party', 'encounters', 'combat', 'npcs', 'loot', 'journal', 'calendar', 'homebrew']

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
export function migrate(campaign) {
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

/** Splits a campaign into its top-level fields and its sections. */
export function splitCampaign(campaign) {
  const sections = {}
  for (const key of SECTIONS) sections[key] = campaign[key]
  return { meta: { id: campaign.id, name: campaign.name, createdAt: campaign.createdAt }, sections }
}
