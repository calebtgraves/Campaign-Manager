/**
 * Campaign storage: the one place that reads and writes campaigns in D1.
 * The REST API (worker/routes/campaigns.js) and the MCP server both go through
 * these functions, so access checks and versioning are enforced in one place.
 *
 * Every function takes the D1 binding and the acting user's id. A campaign the
 * user can't see behaves as if it doesn't exist (NotFoundError).
 */
import { migrate, SECTIONS, splitCampaign } from '../../src/lib/campaign'
import { convertCalendarTime, DEFAULT_CALENDAR } from '../../src/lib/calendar'
import { uid } from '../../src/lib/util'
import { storedCalendar, withWorld } from '../../src/lib/world'
import { DomainError, forbidden, invalid, NotFoundError } from './errors'
import { ensureWorlds, worldForNewCampaign, worldOfCampaign } from './worlds'
import { campaignCharacters, campaignCharacterVersions } from './characters'

export { DomainError, NotFoundError }

/** D1 rejects rows over 2 MB; stay comfortably under. */
const MAX_SECTION_BYTES = 1_900_000
const MAX_NAME_LENGTH = 120

export const CAN_EDIT = ['owner', 'editor']


/* ---------- helpers ---------- */

function cleanName(name) {
  if (typeof name !== 'string' || !name.trim()) throw invalid('A campaign needs a name')
  return name.trim().slice(0, MAX_NAME_LENGTH)
}

/**
 * The calendar section as sent: just the campaign's date. The layout is the world's (sent as
 * `world`, put back in by lib/world.js withWorld); rows from before worlds may still hold an old copy.
 */
const calendarForClient = (data) => (data ? storedCalendar(data) : data)

function serializeSection(section, data) {
  if (!SECTIONS.includes(section)) throw invalid(`Unknown section “${section}”`)
  if (data === undefined) throw invalid(`Section “${section}” has no data`)
  const json = JSON.stringify(data)
  if (new TextEncoder().encode(json).length > MAX_SECTION_BYTES) {
    throw new DomainError(`The campaign’s ${section} is too large to save (over 1.9 MB)`, 413)
  }
  return json
}

/** The user's role in a campaign, or null if they can't see it. */
export async function roleIn(db, userId, campaignId) {
  return db.prepare('SELECT "role" FROM "campaign_member" WHERE "campaignId" = ? AND "userId" = ?').bind(campaignId, userId).first('role')
}

async function requireRole(db, userId, campaignId, allowed) {
  const role = await roleIn(db, userId, campaignId)
  if (!role || role === 'player') throw new NotFoundError()
  if (allowed && !allowed.includes(role)) throw forbidden('You can’t change this campaign')
  return role
}

/* ---------- reads ---------- */

/** The campaigns the user can open, with a few counts for lists, and the world each is set in. Oldest first. */
export async function listCampaigns(db, userId) {
  await ensureWorlds(db, userId) // campaigns from before worlds get one here
  const { results } = await db
    .prepare(
      `SELECT c."id", c."name", c."createdAt", c."updatedAt", c."worldId", m."role",
              (SELECT json_array_length(s."data") FROM "campaign_section" s WHERE s."campaignId" = c."id" AND s."section" = 'party') AS "partyCount",
              (SELECT json_array_length(s."data", '$.entries') FROM "campaign_section" s WHERE s."campaignId" = c."id" AND s."section" = 'journal') AS "journalCount"
         FROM "campaign" c JOIN "campaign_member" m ON m."campaignId" = c."id"
        WHERE m."userId" = ? AND m."role" != 'player'
        ORDER BY c."createdAt"`,
    )
    .bind(userId)
    .all()
  return results.map((row) => ({ ...row, partyCount: row.partyCount ?? 0, journalCount: row.journalCount ?? 0 }))
}

/**
 * One campaign with every section, and the world it's set in: { id, name, createdAt,
 * updatedAt, role, worldId, world: { id, name, version, calendar },
 * sections: { [section]: { data, version } }, characters: [linked character] }.
 * characters: the players' characters playing in it (worker/domain/characters.js campaignCharacters).
 */
export async function getCampaign(db, userId, campaignId) {
  const row = await db
    .prepare(
      `SELECT c."id", c."name", c."createdAt", c."updatedAt", m."role"
         FROM "campaign" c JOIN "campaign_member" m ON m."campaignId" = c."id"
        WHERE c."id" = ? AND m."userId" = ? AND m."role" != 'player'`,
    )
    .bind(campaignId, userId)
    .first()
  if (!row) throw new NotFoundError()
  const [campaign, characters] = await Promise.all([readCampaign(db, campaignId), campaignCharacters(db, campaignId)])
  return { ...campaign, ...row, characters }
}

/** A campaign's sections and world, with no access check (callers have done it). */
async function readCampaign(db, campaignId) {
  const row = await db.prepare('SELECT "id", "name", "createdAt", "updatedAt" FROM "campaign" WHERE "id" = ?').bind(campaignId).first()
  if (!row) throw new NotFoundError()
  const { results } = await db.prepare('SELECT "section", "data", "version" FROM "campaign_section" WHERE "campaignId" = ?').bind(campaignId).all()
  const sections = {}
  for (const s of results) sections[s.section] = { data: JSON.parse(s.data), version: s.version }
  const world = await worldOfCampaign(db, campaignId)
  if (sections.calendar) sections.calendar.data = calendarForClient(sections.calendar.data)
  return { ...row, worldId: world.id, world, sections }
}

/**
 * Just the name, section versions and world of a campaign, in one small query: what
 * the open app polls to notice changes made elsewhere.
 * { name, versions: { [section]: n }, world: { id, version } | null, characters: { [id]: version }, review }
 * review: changes when the players' homebrew awaiting the DM's review might (their characters, their libraries and the DM's).
 */
export async function getCampaignVersions(db, userId, campaignId) {
  const { results } = await db
    .prepare(
      `SELECT c."name", s."section", s."version", w."id" AS "worldId", w."version" AS "worldVersion"
         FROM "campaign" c JOIN "campaign_member" m ON m."campaignId" = c."id"
         LEFT JOIN "campaign_section" s ON s."campaignId" = c."id"
         LEFT JOIN "world" w ON w."id" = c."worldId"
        WHERE c."id" = ? AND m."userId" = ? AND m."role" != 'player'`,
    )
    .bind(campaignId, userId)
    .all()
  if (!results.length) throw new NotFoundError()
  const versions = {}
  for (const row of results) if (row.section) versions[row.section] = row.version
  const { worldId, worldVersion } = results[0]
  const [characters, review] = await Promise.all([
    campaignCharacterVersions(db, campaignId),
    db
      .prepare(
        `SELECT COALESCE((SELECT group_concat(ch."id" || ':' || ch."version") FROM "character" ch WHERE ch."campaignId" = ?1), '') || '|' || COALESCE((SELECT group_concat(l."userId" || ':' || l."section" || ':' || l."version") FROM "library_section" l
          WHERE l."userId" IN (SELECT "ownerId" FROM "character" WHERE "campaignId" = ?1 UNION SELECT "ownerId" FROM "campaign" WHERE "id" = ?1)), '') AS "v"`,
      )
      .bind(campaignId)
      .first('v'),
  ])
  return { name: results[0].name, versions, world: worldId ? { id: worldId, version: worldVersion } : null, characters, review: review || '' }
}

/** Current data and version for some sections of a campaign (no access check; callers have done it). */
async function readSections(db, campaignId, names) {
  if (!names.length) return {}
  const { results } = await db
    .prepare(`SELECT "section", "data", "version" FROM "campaign_section" WHERE "campaignId" = ? AND "section" IN (${names.map(() => '?').join(', ')})`)
    .bind(campaignId, ...names)
    .all()
  const out = {}
  for (const s of results) out[s.section] = { data: JSON.parse(s.data), version: s.version }
  // A section that has no row at all can be created with baseVersion 0.
  for (const name of names) out[name] ??= { data: null, version: 0 }
  if (out.calendar?.data) out.calendar.data = calendarForClient(out.calendar.data)
  return out
}

/**
 * One section for server operations that change it together with other tables in one batch
 * (worker/domain/partyLoot.js): { data, version } (version 0, data null: no row yet). No access check.
 */
export async function readSection(db, campaignId, section) {
  return (await readSections(db, campaignId, [section]))[section]
}

/**
 * Statements that save one section only if it's still at baseVersion, for a caller's db.batch():
 * a guard (fails the whole batch, as an error mentioning malformed JSON, if the version moved) and the write.
 */
export function sectionStatements(db, campaignId, section, data, baseVersion) {
  const json = serializeSection(section, data)
  const now = Date.now()
  return [
    db
      .prepare(`SELECT CASE WHEN COALESCE((SELECT "version" FROM "campaign_section" WHERE "campaignId" = ? AND "section" = ?), 0) = ? THEN 1 ELSE json('') END`)
      .bind(campaignId, section, baseVersion),
    baseVersion === 0
      ? db.prepare('INSERT INTO "campaign_section" ("campaignId", "section", "data", "version", "updatedAt") VALUES (?, ?, ?, 1, ?)').bind(campaignId, section, json, now)
      : db
          .prepare('UPDATE "campaign_section" SET "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "campaignId" = ? AND "section" = ? AND "version" = ?')
          .bind(json, now, campaignId, section, baseVersion),
  ]
}

/* ---------- writes ---------- */

/**
 * Saves a whole campaign (a new one, an imported backup, or one carried over
 * from browser storage), upgraded through migrate().
 *
 * If the id is already taken: with `replace` and ownership, the existing
 * campaign is overwritten; otherwise the campaign gets a fresh id.
 */
export async function createCampaign(db, userId, input, { replace = false, worldId } = {}) {
  if (!input || typeof input !== 'object') throw invalid('No campaign to save')
  // A backup (or a campaign from before worlds) brings its calendar; migrate() drops it.
  const broughtCalendar = input.calendar?.config && Array.isArray(input.calendar.config.months) ? input.calendar.config : null
  const campaign = migrate({ ...input, name: cleanName(input.name) })
  const { sections } = splitCampaign(campaign)
  const now = Date.now()
  const createdAt = Number.isFinite(campaign.createdAt) ? campaign.createdAt : now
  const serialized = SECTIONS.map((section) => [section, serializeSection(section, sections[section])])

  let id = typeof input.id === 'string' && input.id ? input.id.slice(0, 64) : uid()
  const existing = await db.prepare('SELECT "ownerId" FROM "campaign" WHERE "id" = ?').bind(id).first('ownerId')

  if (existing && replace && existing === userId) {
    // Overwriting a campaign keeps it in its world unless another is asked for.
    if (worldId) await worldForNewCampaign(db, userId, { worldId })
    await db.batch([
      worldId
        ? db.prepare('UPDATE "campaign" SET "name" = ?, "updatedAt" = ?, "worldId" = ? WHERE "id" = ?').bind(campaign.name, now, worldId, id)
        : db.prepare('UPDATE "campaign" SET "name" = ?, "updatedAt" = ? WHERE "id" = ?').bind(campaign.name, now, id),
      ...serialized.map(([section, json]) =>
        db
          .prepare(
            `INSERT INTO "campaign_section" ("campaignId", "section", "data", "version", "updatedAt") VALUES (?, ?, ?, 1, ?)
             ON CONFLICT ("campaignId", "section") DO UPDATE SET "data" = excluded."data", "version" = "version" + 1, "updatedAt" = excluded."updatedAt"`,
          )
          .bind(id, section, json, now),
      ),
    ])
    return getCampaign(db, userId, id)
  }

  if (existing) id = uid()
  const world = await worldForNewCampaign(db, userId, { worldId, calendar: broughtCalendar, campaignName: campaign.name })
  // The date was counted on the calendar it came with (a new campaign: the real-world one, so
  // 1 January, Year 1). Put it on the same day of the world's calendar (the first day, for a new one).
  const date = convertCalendarTime(campaign.calendar.now, broughtCalendar ? { ...DEFAULT_CALENDAR, ...broughtCalendar } : DEFAULT_CALENDAR, world.calendar)
  if (date !== campaign.calendar.now) {
    const i = serialized.findIndex(([section]) => section === 'calendar')
    serialized[i] = ['calendar', serializeSection('calendar', { now: date })]
  }
  await db.batch([
    db
      .prepare('INSERT INTO "campaign" ("id", "ownerId", "name", "createdAt", "updatedAt", "worldId") VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, userId, campaign.name, createdAt, now, world.id),
    db.prepare('INSERT INTO "campaign_member" ("campaignId", "userId", "role", "createdAt") VALUES (?, ?, \'owner\', ?)').bind(id, userId, now),
    ...serialized.map(([section, json]) =>
      db.prepare('INSERT INTO "campaign_section" ("campaignId", "section", "data", "version", "updatedAt") VALUES (?, ?, ?, 1, ?)').bind(id, section, json, now),
    ),
  ])
  return getCampaign(db, userId, id)
}

/**
 * Saves changed sections (and optionally the name) of a campaign.
 *
 * changes: { name?, sections?: { [section]: { data, baseVersion } } }
 * baseVersion is the version the caller last saw (0 if the section didn't exist).
 * Each section saves only if nobody else has changed it since; sections are
 * independent, so some can save while others conflict.
 *
 * With { atomic: true } it's all or nothing: if any section conflicts, nothing
 * is saved and every section comes back as a conflict.
 *
 * With { system: true } (server code acting for no one in particular, e.g. a player joining
 * adds their party member) there's no access check; userId is ignored.
 *
 * Returns { saved: { [section]: newVersion }, conflicts: { [section]: { data, version } } }.
 */
export async function saveSections(db, userId, campaignId, changes, { atomic = false, system = false } = {}) {
  if (!system) await requireRole(db, userId, campaignId, CAN_EDIT)
  const now = Date.now()
  const entries = Object.entries(changes?.sections || {}).map(([section, change]) =>
    section === 'calendar' && change?.data ? [section, { ...change, data: storedCalendar(change.data) }] : [section, change],
  )
  const statements = []

  // Guards first: each fails the statement (and so rolls back the whole batch) if a
  // section's version has moved. json('') is used because it's an error in SQLite.
  if (atomic) {
    for (const [section, { baseVersion }] of entries) {
      statements.push(
        db
          .prepare(
            `SELECT CASE WHEN COALESCE((SELECT "version" FROM "campaign_section" WHERE "campaignId" = ? AND "section" = ?), 0) = ? THEN 1 ELSE json('') END`,
          )
          .bind(campaignId, section, baseVersion),
      )
    }
  }

  if (changes?.name !== undefined) {
    statements.push(db.prepare('UPDATE "campaign" SET "name" = ?, "updatedAt" = ? WHERE "id" = ?').bind(cleanName(changes.name), now, campaignId))
  } else if (entries.length) {
    statements.push(db.prepare('UPDATE "campaign" SET "updatedAt" = ? WHERE "id" = ?').bind(now, campaignId))
  }

  const sectionStart = statements.length
  for (const [section, { data, baseVersion }] of entries) {
    const json = serializeSection(section, data)
    if (!Number.isInteger(baseVersion) || baseVersion < 0) throw invalid(`Section “${section}” needs a baseVersion`)
    statements.push(
      baseVersion === 0
        ? db
            .prepare('INSERT INTO "campaign_section" ("campaignId", "section", "data", "version", "updatedAt") VALUES (?, ?, ?, 1, ?) ON CONFLICT DO NOTHING')
            .bind(campaignId, section, json, now)
        : db
            .prepare('UPDATE "campaign_section" SET "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "campaignId" = ? AND "section" = ? AND "version" = ?')
            .bind(json, now, campaignId, section, baseVersion),
    )
  }
  if (!statements.length) return { saved: {}, conflicts: {} }

  let results
  try {
    results = await db.batch(statements)
  } catch (error) {
    if (atomic && /malformed JSON/i.test(String(error?.message))) {
      return { saved: {}, conflicts: await readSections(db, campaignId, entries.map(([section]) => section)) }
    }
    throw error
  }
  const saved = {}
  const lost = []
  entries.forEach(([section, { baseVersion }], i) => {
    if (results[sectionStart + i].meta.changes === 1) saved[section] = baseVersion + 1
    else lost.push(section)
  })
  return { saved, conflicts: await readSections(db, campaignId, lost) }
}

/** Deletes a campaign and everything in it. Owner only. */
export async function deleteCampaign(db, userId, campaignId) {
  await requireRole(db, userId, campaignId, ['owner'])
  await db.prepare('DELETE FROM "campaign" WHERE "id" = ?').bind(campaignId).run()
}

/* ---------- read-modify-write, for the MCP tools ---------- */

/**
 * A campaign as the app sees it (migrated, with its world's calendar), plus the role, section versions and world.
 * userId null: no access check (server code acting on its own; role is then 'system').
 */
export async function loadCampaign(db, userId, campaignId) {
  const server = userId === null ? { ...(await readCampaign(db, campaignId)), role: 'system' } : await getCampaign(db, userId, campaignId)
  const raw = { id: server.id, name: server.name, createdAt: server.createdAt }
  for (const [key, section] of Object.entries(server.sections)) raw[key] = section.data
  const versions = {}
  for (const key of SECTIONS) versions[key] = server.sections[key]?.version ?? 0
  return { campaign: withWorld({ ...migrate(raw), worldId: server.worldId }, server.world), role: server.role, versions, world: server.world, characters: server.characters || [] }
}

/**
 * The server-side twin of the app's update(fn): loads the campaign, applies
 * fn (which returns the next campaign, immutably, like update() in the app),
 * and saves the sections that changed. If someone else changed one of those
 * sections in the meantime, it waits a moment and runs fn again on fresh data
 * (up to MAX_ATTEMPTS times), so fn must be safe to repeat. This lets an AI
 * assistant make several changes at once without losing any.
 *
 * fn may also return { campaign, result } to pass a value back to the caller.
 * Returns { campaign, result }.
 */
const MAX_ATTEMPTS = 8

export async function mutateCampaign(db, userId, campaignId, fn) {
  return mutate(db, userId, campaignId, fn)
}

/**
 * mutateCampaign for server code acting on its own rather than for a DM (a player joining or
 * leaving changes the party). No access check: the caller must have checked what's allowed.
 */
export async function mutateCampaignAsSystem(db, campaignId, fn) {
  return mutate(db, null, campaignId, fn)
}

async function mutate(db, userId, campaignId, fn) {
  const system = userId === null
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // Back off a little more each time, with jitter so parallel callers spread out.
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * (15 + Math.random() * 35)))
    const { campaign, role, versions } = await loadCampaign(db, userId, campaignId)
    if (!system && !CAN_EDIT.includes(role)) throw forbidden('You can’t change this campaign')
    const out = await fn(campaign)
    const next = out && out.campaign && 'result' in out ? out.campaign : out
    const result = out && out.campaign && 'result' in out ? out.result : undefined
    if (!next || next === campaign) return { campaign, result }

    const changes = { sections: {} }
    if (next.name !== campaign.name) changes.name = next.name
    for (const key of SECTIONS) {
      // The calendar's layout belongs to the world (worker/domain/worlds.js saveWorld); only the date is the campaign's.
      if (next[key] !== campaign[key]) changes.sections[key] = { data: key === 'calendar' ? storedCalendar(next[key]) : next[key], baseVersion: versions[key] }
    }
    const { conflicts } = await saveSections(db, userId, campaignId, changes, { atomic: true, system })
    if (!Object.keys(conflicts).length) return { campaign: next, result }
    // Another write landed first. Nothing was saved (atomic), so fn runs again on fresh data.
  }
  throw new DomainError('The campaign is being changed too quickly elsewhere. Try again in a moment.', 409)
}
