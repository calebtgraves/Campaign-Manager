/**
 * The campaign model, shared by the app (src/state/CampaignContext.jsx) and the
 * Worker (worker/domain/campaigns.js), so both build and upgrade campaigns the same way.
 *
 * A campaign is { id, name, createdAt, worldId, ...sections }. Its calendar section holds only
 * its date ({ now }); the months and seasons belong to its world (lib/world.js withWorld). On the server each section
 * is its own versioned row (see migrations/0002_campaigns.sql); SECTIONS lists them.
 * Any new campaign field must be added to newCampaign() and migrate(), and if it's
 * a new top-level key, to SECTIONS.
 */
import { defaultStartMinutes } from './calendar'
import { emptyCombat } from './combat'
import { SHARE_DEFAULTS } from './library'
import { defaultLootConfig } from './loot'
import { emptyPartyLoot, migratePartyLoot } from './partyLoot'
import { uid } from './util'

/** The parts of a campaign saved separately on the server. */
export const SECTIONS = ['settings', 'party', 'encounters', 'combat', 'npcs', 'loot', 'journal', 'calendar', 'homebrew', 'locations', 'factions', 'playerHomebrew', 'partyLoot']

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
      temperatureUnit: 'F', // weather temperatures: "F" | "C"
      playerHpView: 'condition', // what players see of creatures' HP in combat: "hidden" | "condition" | "exact"
      shareHomebrew: { ...SHARE_DEFAULTS }, // which of the DM's homebrew players can use (lib/library.js SHARE_GROUPS)
    },
    party: [],
    encounters: [],
    combat: emptyCombat(),
    npcs: [],
    loot: { piles: [], customItems: [], config: defaultLootConfig(0), draft: null },
    journal: { entries: [], session: 0 },
    calendar: { now: defaultStartMinutes() }, // the date; the calendar's layout comes from the world (lib/world.js)
    locations: { places: [], partyAt: null, weather: {} }, // countries, regions, cities, towns; where the party is; the DM's weather changes (lib/location.js, lib/weather.js)
    factions: [], // guilds, cults, houses and their subfactions, with the party's standing (lib/faction.js)
    homebrew: { monsters: [], spells: [] }, // stat blocks and spells pasted in or written by the DM (same shapes as the SRD API)
    // Players' own homebrew their characters use, as the DM reviewed it (worker/domain/homebrewReview.js):
    // approved: [{ section, key, hash, entry, from: { userId, playerName, characterName }, at }], shared with everyone in the campaign;
    // declined: [{ userId, section, key, hash, at }]. Either one is for that version (hash) of the entry.
    playerHomebrew: { approved: [], declined: [] },
    // The pile every player can see and take from (lib/partyLoot.js). Changed only by server operations
    // (worker/domain/partyLoot.js), never by the app's section saves, since players change it too.
    partyLoot: emptyPartyLoot(),
  }
}

/** The old digital/physical dice switch became a single auto-roll setting. */
function migrateSettings(defaults, saved = {}) {
  const { diceMode, ...rest } = saved
  const settings = { ...defaults, ...rest }
  settings.shareHomebrew = { ...defaults.shareHomebrew, ...(rest.shareHomebrew && typeof rest.shareHomebrew === 'object' ? rest.shareHomebrew : {}) }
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
    // Before worlds the calendar's layout was stored here too; worlds were made from it (worker/domain/worlds.js).
    calendar: { now: Number.isFinite(campaign.calendar?.now) ? campaign.calendar.now : base.calendar.now },
    npcs: (campaign.npcs || []).map(migrateNpc),
    homebrew: { ...base.homebrew, ...campaign.homebrew },
    locations: migrateLocations({ ...base.locations, ...campaign.locations }),
    factions: campaign.factions || [],
    playerHomebrew: { ...base.playerHomebrew, ...campaign.playerHomebrew },
    partyLoot: migratePartyLoot(campaign.partyLoot),
  }
}

/** Towns inside cities used to be allowed; those are now suburbs. */
function migrateLocations(locations) {
  const cities = new Set(locations.places.filter((p) => p.type === 'city').map((p) => p.id))
  if (!locations.places.some((p) => p.type === 'town' && cities.has(p.parentId))) return locations
  return { ...locations, places: locations.places.map((p) => (p.type === 'town' && cities.has(p.parentId) ? { ...p, type: 'suburb' } : p)) }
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
