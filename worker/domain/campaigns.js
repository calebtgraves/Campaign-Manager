/**
 * Campaign storage: the one place that reads and writes campaigns in D1.
 * The REST API (worker/routes/campaigns.js) and the MCP server both go through
 * these functions, so access checks and versioning are enforced in one place.
 *
 * Every function takes the D1 binding and the acting user's id. A campaign the
 * user can't see behaves as if it doesn't exist (NotFoundError).
 */
import { migrate, SECTIONS, splitCampaign } from '../../src/lib/campaign'
import { uid } from '../../src/lib/util'

/** D1 rejects rows over 2 MB; stay comfortably under. */
const MAX_SECTION_BYTES = 1_900_000
const MAX_NAME_LENGTH = 120

const CAN_EDIT = ['owner', 'editor']

export class DomainError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}
export class NotFoundError extends DomainError {
  constructor() {
    super('Campaign not found', 404)
  }
}
const forbidden = (message) => new DomainError(message, 403)
const invalid = (message) => new DomainError(message, 400)

/* ---------- helpers ---------- */

function cleanName(name) {
  if (typeof name !== 'string' || !name.trim()) throw invalid('A campaign needs a name')
  return name.trim().slice(0, MAX_NAME_LENGTH)
}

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
async function roleIn(db, userId, campaignId) {
  return db.prepare('SELECT "role" FROM "campaign_member" WHERE "campaignId" = ? AND "userId" = ?').bind(campaignId, userId).first('role')
}

async function requireRole(db, userId, campaignId, allowed) {
  const role = await roleIn(db, userId, campaignId)
  if (!role) throw new NotFoundError()
  if (allowed && !allowed.includes(role)) throw forbidden('You can’t change this campaign')
  return role
}

/* ---------- reads ---------- */

/** The campaigns the user can open, with a few counts for lists. Oldest first. */
export async function listCampaigns(db, userId) {
  const { results } = await db
    .prepare(
      `SELECT c."id", c."name", c."createdAt", c."updatedAt", m."role",
              (SELECT json_array_length(s."data") FROM "campaign_section" s WHERE s."campaignId" = c."id" AND s."section" = 'party') AS "partyCount",
              (SELECT json_array_length(s."data", '$.entries') FROM "campaign_section" s WHERE s."campaignId" = c."id" AND s."section" = 'journal') AS "journalCount"
         FROM "campaign" c JOIN "campaign_member" m ON m."campaignId" = c."id"
        WHERE m."userId" = ?
        ORDER BY c."createdAt"`,
    )
    .bind(userId)
    .all()
  return results.map((row) => ({ ...row, partyCount: row.partyCount ?? 0, journalCount: row.journalCount ?? 0 }))
}

/**
 * One campaign with every section: { id, name, createdAt, updatedAt, role,
 * sections: { [section]: { data, version } } }.
 */
export async function getCampaign(db, userId, campaignId) {
  const row = await db
    .prepare(
      `SELECT c."id", c."name", c."createdAt", c."updatedAt", m."role"
         FROM "campaign" c JOIN "campaign_member" m ON m."campaignId" = c."id"
        WHERE c."id" = ? AND m."userId" = ?`,
    )
    .bind(campaignId, userId)
    .first()
  if (!row) throw new NotFoundError()
  const { results } = await db.prepare('SELECT "section", "data", "version" FROM "campaign_section" WHERE "campaignId" = ?').bind(campaignId).all()
  const sections = {}
  for (const s of results) sections[s.section] = { data: JSON.parse(s.data), version: s.version }
  return { ...row, sections }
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
  return out
}

/* ---------- writes ---------- */

/**
 * Saves a whole campaign (a new one, an imported backup, or one carried over
 * from browser storage), upgraded through migrate().
 *
 * If the id is already taken: with `replace` and ownership, the existing
 * campaign is overwritten; otherwise the campaign gets a fresh id.
 */
export async function createCampaign(db, userId, input, { replace = false } = {}) {
  if (!input || typeof input !== 'object') throw invalid('No campaign to save')
  const campaign = migrate({ ...input, name: cleanName(input.name) })
  const { sections } = splitCampaign(campaign)
  const now = Date.now()
  const createdAt = Number.isFinite(campaign.createdAt) ? campaign.createdAt : now
  const serialized = SECTIONS.map((section) => [section, serializeSection(section, sections[section])])

  let id = typeof input.id === 'string' && input.id ? input.id.slice(0, 64) : uid()
  const existing = await db.prepare('SELECT "ownerId" FROM "campaign" WHERE "id" = ?').bind(id).first('ownerId')

  if (existing && replace && existing === userId) {
    await db.batch([
      db.prepare('UPDATE "campaign" SET "name" = ?, "updatedAt" = ? WHERE "id" = ?').bind(campaign.name, now, id),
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
  await db.batch([
    db.prepare('INSERT INTO "campaign" ("id", "ownerId", "name", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?)').bind(id, userId, campaign.name, createdAt, now),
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
 * Returns { saved: { [section]: newVersion }, conflicts: { [section]: { data, version } } }.
 */
export async function saveSections(db, userId, campaignId, changes) {
  await requireRole(db, userId, campaignId, CAN_EDIT)
  const now = Date.now()
  const entries = Object.entries(changes?.sections || {})
  const statements = []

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

  const results = await db.batch(statements)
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
