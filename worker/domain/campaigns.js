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

/**
 * Just the name and section versions of a campaign, in one small query: what the
 * open app polls to notice changes made elsewhere. { name, versions: { [section]: n } }
 */
export async function getCampaignVersions(db, userId, campaignId) {
  const { results } = await db
    .prepare(
      `SELECT c."name", s."section", s."version"
         FROM "campaign" c JOIN "campaign_member" m ON m."campaignId" = c."id"
         LEFT JOIN "campaign_section" s ON s."campaignId" = c."id"
        WHERE c."id" = ? AND m."userId" = ?`,
    )
    .bind(campaignId, userId)
    .all()
  if (!results.length) throw new NotFoundError()
  const versions = {}
  for (const row of results) if (row.section) versions[row.section] = row.version
  return { name: results[0].name, versions }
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
 * With { atomic: true } it's all or nothing: if any section conflicts, nothing
 * is saved and every section comes back as a conflict.
 *
 * Returns { saved: { [section]: newVersion }, conflicts: { [section]: { data, version } } }.
 */
export async function saveSections(db, userId, campaignId, changes, { atomic = false } = {}) {
  await requireRole(db, userId, campaignId, CAN_EDIT)
  const now = Date.now()
  const entries = Object.entries(changes?.sections || {})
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

/** A campaign as the app sees it (migrated), plus the role and section versions. */
export async function loadCampaign(db, userId, campaignId) {
  const server = await getCampaign(db, userId, campaignId)
  const raw = { id: server.id, name: server.name, createdAt: server.createdAt }
  for (const [key, section] of Object.entries(server.sections)) raw[key] = section.data
  const versions = {}
  for (const key of SECTIONS) versions[key] = server.sections[key]?.version ?? 0
  return { campaign: migrate(raw), role: server.role, versions }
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
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // Back off a little more each time, with jitter so parallel callers spread out.
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * (15 + Math.random() * 35)))
    const { campaign, role, versions } = await loadCampaign(db, userId, campaignId)
    if (!CAN_EDIT.includes(role)) throw forbidden('You can’t change this campaign')
    const out = await fn(campaign)
    const next = out && out.campaign && 'result' in out ? out.campaign : out
    const result = out && out.campaign && 'result' in out ? out.result : undefined
    if (!next || next === campaign) return { campaign, result }

    const changes = { sections: {} }
    if (next.name !== campaign.name) changes.name = next.name
    for (const key of SECTIONS) if (next[key] !== campaign[key]) changes.sections[key] = { data: next[key], baseVersion: versions[key] }
    const { conflicts } = await saveSections(db, userId, campaignId, changes, { atomic: true })
    if (!Object.keys(conflicts).length) return { campaign: next, result }
    // Another write landed first. Nothing was saved (atomic), so fn runs again on fresh data.
  }
  throw new DomainError('The campaign is being changed too quickly elsewhere. Try again in a moment.', 409)
}
