/**
 * World storage: the one place that reads and writes the `world` table
 * (migrations/0004_worlds.sql). A world belongs to one user and holds what the
 * campaigns set in it share: its calendar layout and seasons (src/lib/world.js).
 * Each campaign keeps its own date in its calendar section.
 *
 * Campaigns made before worlds have no worldId. ensureWorlds() gives them worlds the
 * first time their owner's campaigns are read: one world per distinct calendar,
 * keeping that calendar exactly (no dates change). A user with no campaigns gets
 * one default world. World ids for these are derived from the campaign / user, and
 * inserted with OR IGNORE, so two requests doing this at once agree.
 */
import { convertCalendarTime, DEFAULT_CALENDAR } from '../../src/lib/calendar'
import { uid } from '../../src/lib/util'
import { DEFAULT_WORLD_NAME, migrateWorldData, sameCalendar } from '../../src/lib/world'
import { DomainError, forbidden, invalid, NotFoundError } from './errors'

const MAX_NAME_LENGTH = 80
const MAX_ATTEMPTS = 6

/* ---------- helpers ---------- */

export function cleanWorldName(name) {
  if (typeof name !== 'string' || !name.trim()) throw invalid('A world needs a name')
  return name.trim().slice(0, MAX_NAME_LENGTH)
}

/** Checks a calendar from a client or the MCP and returns it in the stored shape. */
export function cleanCalendar(calendar) {
  if (!calendar || typeof calendar !== 'object') throw invalid('No calendar')
  const { months, weekdays, yearSuffix = '', coldest = null } = calendar
  if (!Array.isArray(months) || !months.length || months.length > 100) throw invalid('A calendar needs 1 to 100 months')
  for (const m of months) {
    if (!m || typeof m.name !== 'string' || !Number.isInteger(Number(m.days)) || Number(m.days) < 1) throw invalid('Each month needs a name and a whole number of days')
  }
  if (!Array.isArray(weekdays) || !weekdays.length || weekdays.some((d) => typeof d !== 'string')) throw invalid('A calendar needs at least one weekday')
  if (typeof yearSuffix !== 'string') throw invalid('The year label must be text')
  if (coldest !== null) {
    const month = months[coldest?.month]
    if (!month || !Number.isInteger(coldest.day) || coldest.day < 1 || coldest.day > Number(month.days)) throw invalid('The coldest day isn’t a day in this calendar')
  }
  return { ...calendar, months: months.map((m) => ({ ...m, days: Number(m.days) })), weekdays, yearSuffix, coldest }
}

/** Checks a world's moons (lib/moon.js) and returns them in the stored shape. */
export function cleanMoons(moons) {
  if (!Array.isArray(moons) || moons.length > 20) throw invalid('A world can have up to 20 moons')
  return moons.map((m, i) => {
    const cycle = Number(m?.cycle)
    if (!m || typeof m.name !== 'string') throw invalid(`Moon ${i + 1} needs a name`)
    if (!Number.isFinite(cycle) || cycle < 1 || cycle > 10000) throw invalid(`${m.name || `Moon ${i + 1}`}’s cycle must be between 1 and 10,000 days`)
    if (!Array.isArray(m.phases) || !m.phases.length || m.phases.length > 32 || m.phases.some((p) => typeof p !== 'string')) throw invalid(`${m.name || `Moon ${i + 1}`} needs 1 to 32 phase names`)
    const offset = Number(m.offset) || 0
    return { id: typeof m.id === 'string' && m.id ? m.id.slice(0, 40) : uid(), name: m.name.slice(0, 60), cycle: Math.round(cycle * 100) / 100, phases: m.phases.map((p) => p.slice(0, 40)), offset: ((offset % cycle) + cycle) % cycle }
  })
}

/** The app's world shape: { id, name, version, createdAt, calendar, moons }. */
function toWorld(row) {
  return { id: row.id, name: row.name, version: row.version, createdAt: row.createdAt, ...migrateWorldData(JSON.parse(row.data)) }
}

const insertWorld = (db, { id, ownerId, name, calendar, now }) =>
  db
    .prepare('INSERT OR IGNORE INTO "world" ("id", "ownerId", "name", "data", "version", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, 1, ?, ?)')
    .bind(id, ownerId, name, JSON.stringify({ calendar }), now, now)

/** The calendar stored with a campaign from before worlds, if any. */
function legacyCalendarOf(sectionJson) {
  try {
    const config = JSON.parse(sectionJson)?.config
    return config && Array.isArray(config.months) ? { ...DEFAULT_CALENDAR, ...config } : null
  } catch {
    return null
  }
}

/**
 * A statement that fails (so rolls back its whole batch) unless the subquery still
 * gives the version we read. json('') is used because it's an error in SQLite.
 */
const versionGuard = (db, subquery, args, version) => db.prepare(`SELECT CASE WHEN (${subquery}) = ? THEN 1 ELSE json('') END`).bind(...args, version)
const CALENDAR_VERSION = `SELECT "version" FROM "campaign_section" WHERE "campaignId" = ? AND "section" = 'calendar'`

async function ownedWorldRow(db, userId, worldId) {
  const row = await db.prepare('SELECT * FROM "world" WHERE "id" = ?').bind(worldId).first()
  if (!row) throw new NotFoundError('World')
  if (row.ownerId !== userId) throw forbidden('Only the world’s owner can change it')
  return row
}

/* ---------- reads ---------- */

/**
 * Gives every campaign the user owns a world (see the top of this file), and the
 * user a default world if they have none. Returns the user's worlds, oldest first.
 */
export async function ensureWorlds(db, userId) {
  const [{ results: rows }, { results: orphans }] = await Promise.all([
    db.prepare('SELECT * FROM "world" WHERE "ownerId" = ? ORDER BY "createdAt", "id"').bind(userId).all(),
    db
      .prepare(
        `SELECT c."id", c."name", s."data" FROM "campaign" c
           LEFT JOIN "campaign_section" s ON s."campaignId" = c."id" AND s."section" = 'calendar'
          WHERE c."ownerId" = ? AND c."worldId" IS NULL ORDER BY c."createdAt"`,
      )
      .bind(userId)
      .all(),
  ])
  const worlds = rows.map(toWorld)
  if (worlds.length && !orphans.length) return worlds

  const now = Date.now()
  const statements = []
  if (!orphans.length) {
    statements.push(insertWorld(db, { id: `w-default-${userId}`, ownerId: userId, name: DEFAULT_WORLD_NAME, calendar: DEFAULT_CALENDAR, now }))
  } else {
    // Campaigns with the same calendar share a world; one already made with it is reused.
    const known = [...worlds]
    for (const c of orphans) {
      const calendar = legacyCalendarOf(c.data) || DEFAULT_CALENDAR
      let world = known.find((w) => sameCalendar(w.calendar, calendar))
      if (!world) {
        world = { id: `w-${c.id}`, name: known.length ? `World of ${c.name}` : DEFAULT_WORLD_NAME, calendar }
        known.push(world)
        statements.push(insertWorld(db, { ...world, ownerId: userId, now }))
      }
      statements.push(db.prepare('UPDATE "campaign" SET "worldId" = ? WHERE "id" = ? AND "worldId" IS NULL').bind(world.id, c.id))
    }
  }
  await db.batch(statements)
  const { results } = await db.prepare('SELECT * FROM "world" WHERE "ownerId" = ? ORDER BY "createdAt", "id"').bind(userId).all()
  return results.map(toWorld)
}

/** The user's worlds, each with the campaigns set in it ({ id, name }). */
export async function listWorlds(db, userId) {
  const worlds = await ensureWorlds(db, userId)
  const { results } = await db.prepare('SELECT "id", "name", "worldId" FROM "campaign" WHERE "ownerId" = ? ORDER BY "createdAt"').bind(userId).all()
  return worlds.map((w) => ({ ...w, campaigns: results.filter((c) => c.worldId === w.id).map(({ id, name }) => ({ id, name })) }))
}

/** The world a campaign is set in (no access check; callers have checked the campaign). */
export async function worldOfCampaign(db, campaignId) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await db
      .prepare('SELECT c."ownerId" AS "campaignOwner", w.* FROM "campaign" c LEFT JOIN "world" w ON w."id" = c."worldId" WHERE c."id" = ?')
      .bind(campaignId)
      .first()
    if (!row) throw new NotFoundError()
    if (row.id) return toWorld(row)
    await ensureWorlds(db, row.campaignOwner) // made before worlds: give it one
  }
  throw new DomainError('Couldn’t find this campaign’s world', 500)
}

/* ---------- writes ---------- */

/** A new world for the user; the calendar defaults to the real-world one. */
export async function createWorld(db, userId, { name, calendar } = {}) {
  const id = uid()
  const now = Date.now()
  await insertWorld(db, { id, ownerId: userId, name: cleanWorldName(name), calendar: calendar ? cleanCalendar(calendar) : DEFAULT_CALENDAR, now }).run()
  return toWorld(await db.prepare('SELECT * FROM "world" WHERE "id" = ?').bind(id).first())
}

/**
 * Renames a world or changes its calendar. When the calendar changes, every campaign
 * set in it keeps its date (lib/calendar.js convertCalendarTime), in the same batch.
 *
 * changes: { name?, calendar?, moons?, baseVersion? }. With baseVersion, nothing is saved if
 * the world changed since; the result then carries the current world and saved: false.
 * Returns { saved, world }.
 */
export async function saveWorld(db, userId, worldId, { name, calendar, moons, baseVersion } = {}) {
  const nextName = name === undefined ? undefined : cleanWorldName(name)
  const nextCalendar = calendar === undefined ? undefined : cleanCalendar(calendar)
  const nextMoons = moons === undefined ? undefined : cleanMoons(moons)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * (15 + Math.random() * 35)))
    const row = await ownedWorldRow(db, userId, worldId)
    const current = toWorld(row)
    if (baseVersion !== undefined && baseVersion !== row.version) return { saved: false, world: current }
    const calendarChanged = nextCalendar && !sameCalendar(current.calendar, nextCalendar)
    const moonsChanged = nextMoons && JSON.stringify(nextMoons) !== JSON.stringify(current.moons)
    if ((nextName === undefined || nextName === current.name) && !calendarChanged && !moonsChanged) return { saved: true, world: current }

    const now = Date.now()
    // Guards first: json('') is an error in SQLite, so a moved version rolls the whole batch back.
    const statements = [versionGuard(db, 'SELECT "version" FROM "world" WHERE "id" = ?', [worldId], row.version)]
    const dates = []
    if (calendarChanged) {
      const { results } = await db
        .prepare(
          `SELECT s."campaignId", s."data", s."version" FROM "campaign_section" s JOIN "campaign" c ON c."id" = s."campaignId"
            WHERE c."worldId" = ? AND s."section" = 'calendar'`,
        )
        .bind(worldId)
        .all()
      for (const s of results) {
        const data = JSON.parse(s.data)
        if (!Number.isFinite(data?.now)) continue
        statements.push(versionGuard(db, CALENDAR_VERSION, [s.campaignId], s.version))
        dates.push([s.campaignId, { now: convertCalendarTime(data.now, current.calendar, nextCalendar) }])
      }
    }
    const data = { ...JSON.parse(row.data), calendar: nextCalendar && calendarChanged ? nextCalendar : current.calendar, moons: moonsChanged ? nextMoons : current.moons }
    statements.push(
      db
        .prepare('UPDATE "world" SET "name" = ?, "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "id" = ?')
        .bind(nextName ?? current.name, JSON.stringify(data), now, worldId),
    )
    for (const [campaignId, section] of dates) {
      statements.push(
        db
          .prepare('UPDATE "campaign_section" SET "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "campaignId" = ? AND "section" = \'calendar\'')
          .bind(JSON.stringify(section), now, campaignId),
      )
    }
    try {
      await db.batch(statements)
    } catch (error) {
      if (/malformed JSON/i.test(String(error?.message))) continue // something moved: read again
      throw error
    }
    return { saved: true, world: toWorld(await db.prepare('SELECT * FROM "world" WHERE "id" = ?').bind(worldId).first()) }
  }
  throw new DomainError('The world is being changed too quickly elsewhere. Try again in a moment.', 409)
}

/** Deletes an empty world. A user always keeps at least one. */
export async function deleteWorld(db, userId, worldId) {
  await ownedWorldRow(db, userId, worldId)
  const used = await db.prepare('SELECT COUNT(*) AS "n" FROM "campaign" WHERE "worldId" = ?').bind(worldId).first('n')
  if (used) throw new DomainError('Move or delete the campaigns set in this world first', 409)
  const count = await db.prepare('SELECT COUNT(*) AS "n" FROM "world" WHERE "ownerId" = ?').bind(userId).first('n')
  if (count <= 1) throw new DomainError('You need at least one world', 409)
  await db.prepare('DELETE FROM "world" WHERE "id" = ?').bind(worldId).run()
}

/**
 * Sets a campaign in another of its owner's worlds. Its date stays the same day
 * of the same month where the new calendar has one (convertCalendarTime).
 */
export async function moveCampaignToWorld(db, userId, campaignId, worldId) {
  const owner = await db.prepare('SELECT "ownerId" FROM "campaign" WHERE "id" = ?').bind(campaignId).first('ownerId')
  if (!owner) throw new NotFoundError()
  if (owner !== userId) throw forbidden('Only the campaign’s owner can move it to another world')
  const target = toWorld(await ownedWorldRow(db, userId, worldId))
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const from = await worldOfCampaign(db, campaignId)
    if (from.id === target.id) return target
    const section = await db.prepare('SELECT "data", "version" FROM "campaign_section" WHERE "campaignId" = ? AND "section" = \'calendar\'').bind(campaignId).first()
    const now = Date.now()
    const statements = [db.prepare('UPDATE "campaign" SET "worldId" = ?, "updatedAt" = ? WHERE "id" = ?').bind(target.id, now, campaignId)]
    const date = section && JSON.parse(section.data)?.now
    if (Number.isFinite(date)) {
      statements.unshift(versionGuard(db, CALENDAR_VERSION, [campaignId], section.version))
      statements.push(
        db
          .prepare('UPDATE "campaign_section" SET "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "campaignId" = ? AND "section" = \'calendar\'')
          .bind(JSON.stringify({ now: convertCalendarTime(date, from.calendar, target.calendar) }), now, campaignId),
      )
    }
    try {
      await db.batch(statements)
      return target
    } catch (error) {
      if (!/malformed JSON/i.test(String(error?.message))) throw error
    }
  }
  throw new DomainError('The campaign is being changed too quickly elsewhere. Try again in a moment.', 409)
}

/**
 * The world a new or imported campaign goes in: the one asked for; else one with
 * the same calendar as the campaign brings (a backup); else a new world with that
 * calendar; else the user's only world. With several worlds and nothing to go on,
 * the caller has to choose.
 */
export async function worldForNewCampaign(db, userId, { worldId, calendar, campaignName }) {
  const worlds = await ensureWorlds(db, userId)
  if (worldId) {
    const world = worlds.find((w) => w.id === worldId)
    if (!world) throw new NotFoundError('World')
    return world
  }
  if (calendar) {
    const match = worlds.find((w) => sameCalendar(w.calendar, { ...DEFAULT_CALENDAR, ...calendar }))
    if (match) return match
    return createWorld(db, userId, { name: `World of ${campaignName}`, calendar: { ...DEFAULT_CALENDAR, ...calendar } })
  }
  if (worlds.length === 1) return worlds[0]
  throw invalid('Choose which world this campaign is set in')
}
