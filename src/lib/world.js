/**
 * The world model, shared by the app and the Worker. A world is what several
 * campaigns set in it share: its calendar layout (months, weekdays, year label), seasons
 * (calendar.coldest) and moons (lib/moon.js). Each campaign keeps its own date.
 *
 * Campaigns store only { now } in their calendar section; withWorld() puts the
 * world's calendar back in as campaign.calendar.config, so everything that reads
 * the calendar (pages, lib/campaignOps.js, the MCP tools) works unchanged.
 */
import { DEFAULT_CALENDAR } from './calendar'
import { DEFAULT_MOONS } from './moon'
import { uid } from './util'

export const DEFAULT_WORLD_NAME = 'My World'

/** A new world, with the real-world calendar and seasons. */
export function newWorld(name = DEFAULT_WORLD_NAME) {
  return { id: uid(), name, createdAt: Date.now(), calendar: DEFAULT_CALENDAR, moons: DEFAULT_MOONS }
}

/** Fills in a world's data (as stored: { calendar, moons }) with defaults for missing keys. Worlds from before moons get the real Moon. */
export function migrateWorldData(data = {}) {
  return { ...data, calendar: { ...DEFAULT_CALENDAR, ...data.calendar }, moons: Array.isArray(data.moons) ? data.moons : DEFAULT_MOONS }
}

/** JSON with object keys sorted, so key order doesn't matter when comparing. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/** True if two calendars are the same (missing keys count as the default's). */
export const sameCalendar = (a, b) => canonical({ ...DEFAULT_CALENDAR, ...a }) === canonical({ ...DEFAULT_CALENDAR, ...b })

/** The campaign as the app uses it: its calendar's config comes from its world. */
export function withWorld(campaign, world) {
  if (!campaign) return campaign
  return { ...campaign, calendar: { ...campaign.calendar, config: world?.calendar ?? DEFAULT_CALENDAR } }
}

/** A calendar section as stored: just the campaign's own date. */
export const storedCalendar = (calendar) => ({ now: calendar.now })
