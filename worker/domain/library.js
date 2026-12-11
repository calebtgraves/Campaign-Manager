/**
 * Homebrew library storage: the one place that reads and writes library_section.
 * Each user has their own library (stat blocks, spells, items) used in all their
 * campaigns. Versioned per section, like campaign sections (see campaigns.js).
 *
 * The first time a user's library is read it's built from the homebrew in the
 * campaigns they own, so nothing made before the library existed is lost.
 */
import { emptyLibrary, homebrewOf, LIBRARY_SECTIONS, mergeIntoLibrary, sharedSections } from '../../src/lib/library'
import { DomainError } from './campaigns'

const MAX_SECTION_BYTES = 1_900_000
const MAX_ATTEMPTS = 8

const invalid = (message) => new DomainError(message, 400)

function serialize(section, data) {
  if (!LIBRARY_SECTIONS.includes(section)) throw invalid(`Unknown library section “${section}”`)
  if (!Array.isArray(data)) throw invalid(`Library section “${section}” must be a list`)
  const json = JSON.stringify(data)
  if (new TextEncoder().encode(json).length > MAX_SECTION_BYTES) throw new DomainError(`Your homebrew ${section} are too large to save (over 1.9 MB)`, 413)
  return json
}

async function readRows(db, userId, sections = LIBRARY_SECTIONS) {
  const { results } = await db
    .prepare(`SELECT "section", "data", "version" FROM "library_section" WHERE "userId" = ? AND "section" IN (${sections.map(() => '?').join(', ')})`)
    .bind(userId, ...sections)
    .all()
  const out = {}
  for (const row of results) out[row.section] = { data: JSON.parse(row.data), version: row.version }
  return out
}

/** Some sections of a user's library, no access check: { [section]: { data, version } } (missing: never saved). */
export const readLibrarySections = (db, userId, sections) => readRows(db, userId, sections)

/** First use: the library starts as the homebrew from every campaign the user owns. */
async function buildLibrary(db, userId) {
  const { results } = await db
    .prepare(
      `SELECT s."section", s."data" FROM "campaign_section" s JOIN "campaign" c ON c."id" = s."campaignId"
       WHERE c."ownerId" = ? AND s."section" IN ('homebrew', 'loot') ORDER BY c."createdAt"`,
    )
    .bind(userId)
    .all()
  let library = emptyLibrary()
  for (const row of results) {
    const data = JSON.parse(row.data)
    library = mergeIntoLibrary(library, homebrewOf(row.section === 'homebrew' ? { homebrew: data } : { loot: data }))
  }
  const now = Date.now()
  // ON CONFLICT DO NOTHING: if two requests build at once, the first one wins.
  await db.batch(
    LIBRARY_SECTIONS.map((section) =>
      db
        .prepare('INSERT INTO "library_section" ("userId", "section", "data", "version", "updatedAt") VALUES (?, ?, ?, 1, ?) ON CONFLICT DO NOTHING')
        .bind(userId, section, serialize(section, library[section]), now),
    ),
  )
}

/** The user's library: { sections: { monsters|spells|items: { data, version } } }. */
export async function getLibrary(db, userId) {
  let rows = await readRows(db, userId)
  if (!Object.keys(rows).length) {
    await buildLibrary(db, userId)
    rows = await readRows(db, userId)
  }
  for (const section of LIBRARY_SECTIONS) rows[section] ??= { data: [], version: 0 }
  return { sections: rows }
}

/**
 * Just the section versions: what the open app polls to notice changes made elsewhere.
 * shared: a fingerprint of the homebrew the user's DMs share with them (see sharedHomebrew).
 */
export async function getLibraryVersions(db, userId) {
  const { results } = await db.prepare('SELECT "section", "version" FROM "library_section" WHERE "userId" = ?').bind(userId).all()
  const versions = {}
  for (const row of results) versions[row.section] = row.version
  return { versions, shared: await sharedHomebrewVersion(db, userId) }
}

/* ---------- homebrew shared by DMs ---------- */

/** The campaigns the user plays in, with their DM and the sections the DM shares. */
async function playedCampaigns(db, userId) {
  const { results } = await db
    .prepare(
      `SELECT c."id", c."name", c."ownerId", u."name" AS "dmName", s."data" AS "settings", s."version" AS "settingsVersion",
              ph."data" AS "playerHomebrew", ph."version" AS "playerHomebrewVersion"
         FROM "campaign_member" m JOIN "campaign" c ON c."id" = m."campaignId" LEFT JOIN "user" u ON u."id" = c."ownerId"
         LEFT JOIN "campaign_section" s ON s."campaignId" = c."id" AND s."section" = 'settings'
         LEFT JOIN "campaign_section" ph ON ph."campaignId" = c."id" AND ph."section" = 'playerHomebrew'
        WHERE m."userId" = ? AND m."role" = 'player' ORDER BY c."createdAt"`,
    )
    .bind(userId)
    .all()
  return results.map((r) => {
    const parse = (json, fallback) => {
      try {
        return JSON.parse(json || 'null') ?? fallback
      } catch {
        return fallback // unreadable: share the defaults
      }
    }
    return {
      id: r.id,
      name: r.name,
      ownerId: r.ownerId,
      dmName: r.dmName || '',
      settingsVersion: `${r.settingsVersion || 0}.${r.playerHomebrewVersion || 0}`,
      sections: sharedSections(parse(r.settings, {})),
      approved: parse(r.playerHomebrew, {}).approved || [], // players' homebrew the DM approved: shared whatever the switches say
    }
  })
}

/** Changes whenever what sharedHomebrew returns could: which campaigns, what they share, and the DMs' libraries. */
async function sharedHomebrewVersion(db, userId) {
  const campaigns = await playedCampaigns(db, userId)
  if (!campaigns.length) return ''
  const owners = [...new Set(campaigns.map((c) => c.ownerId))]
  const { results } = await db
    .prepare(`SELECT "userId", "section", "version" FROM "library_section" WHERE "userId" IN (${owners.map(() => '?').join(', ')})`)
    .bind(...owners)
    .all()
  const versions = new Map(results.map((r) => [`${r.userId}:${r.section}`, r.version]))
  return campaigns.map((c) => `${c.id}@${c.settingsVersion}:${c.sections.map((s) => versions.get(`${c.ownerId}:${s}`) ?? 0).join('.')}`).join('|')
}

/**
 * The homebrew the user's DMs share with them, from every campaign they play in: { sections, version }.
 * sections: { [section]: entries }, each entry tagged shared: { campaignId, campaign, dm }; the first
 * campaign to share an index wins. Read-only: players never write to a DM's library.
 */
export async function sharedHomebrew(db, userId) {
  const campaigns = await playedCampaigns(db, userId)
  const sections = {}
  const seen = new Set()
  for (const c of campaigns) {
    if (c.ownerId === userId) continue
    const rows = c.sections.length ? await readRows(db, c.ownerId, c.sections) : {}
    const shared = { campaignId: c.id, campaign: c.name, dm: c.dmName }
    const add = (section, entry, tag) => {
      const key = `${section}:${section === 'items' ? entry?.id : entry?.index}`
      if (!entry || seen.has(key)) return
      seen.add(key)
      ;(sections[section] ||= []).push({ ...entry, shared: tag })
    }
    for (const section of c.sections) for (const entry of rows[section]?.data || []) add(section, entry, shared)
    for (const a of c.approved) add(a.section, a.entry, { ...shared, from: a.from?.playerName || 'a player' })
  }
  return { sections, version: await sharedHomebrewVersion(db, userId) }
}

/**
 * Saves changed sections: { sections: { [section]: { data, baseVersion } } }.
 * Same rules and result as saveSections in campaigns.js, including { atomic }.
 */
export async function saveLibrary(db, userId, changes, { atomic = false } = {}) {
  const entries = Object.entries(changes?.sections || {})
  if (!entries.length) return { saved: {}, conflicts: {} }
  const now = Date.now()
  const statements = []
  if (atomic) {
    for (const [section, { baseVersion }] of entries) {
      statements.push(
        db
          .prepare(`SELECT CASE WHEN COALESCE((SELECT "version" FROM "library_section" WHERE "userId" = ? AND "section" = ?), 0) = ? THEN 1 ELSE json('') END`)
          .bind(userId, section, baseVersion),
      )
    }
  }
  const start = statements.length
  for (const [section, { data, baseVersion }] of entries) {
    const json = serialize(section, data)
    if (!Number.isInteger(baseVersion) || baseVersion < 0) throw invalid(`Library section “${section}” needs a baseVersion`)
    statements.push(
      baseVersion === 0
        ? db.prepare('INSERT INTO "library_section" ("userId", "section", "data", "version", "updatedAt") VALUES (?, ?, ?, 1, ?) ON CONFLICT DO NOTHING').bind(userId, section, json, now)
        : db
            .prepare('UPDATE "library_section" SET "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "userId" = ? AND "section" = ? AND "version" = ?')
            .bind(json, now, userId, section, baseVersion),
    )
  }
  let results
  try {
    results = await db.batch(statements)
  } catch (error) {
    if (atomic && /malformed JSON/i.test(String(error?.message))) return { saved: {}, conflicts: await readRows(db, userId, entries.map(([s]) => s)) }
    throw error
  }
  const saved = {}
  const lost = []
  entries.forEach(([section, { baseVersion }], i) => {
    if (results[start + i].meta.changes === 1) saved[section] = baseVersion + 1
    else lost.push(section)
  })
  return { saved, conflicts: lost.length ? await readRows(db, userId, lost) : {} }
}

/** The library as plain lists: { monsters, spells, items }. */
export async function loadLibrary(db, userId) {
  const { sections } = await getLibrary(db, userId)
  const library = {}
  const versions = {}
  for (const section of LIBRARY_SECTIONS) {
    library[section] = sections[section].data
    versions[section] = sections[section].version
  }
  return { library, versions }
}

/**
 * Read-modify-write with retries, like mutateCampaign: fn(library) returns the next
 * library, or { library, result }. Returns { library, result }.
 */
export async function mutateLibrary(db, userId, fn) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * (15 + Math.random() * 35)))
    const { library, versions } = await loadLibrary(db, userId)
    const out = await fn(library)
    const wrapped = out && out.library && 'result' in out
    const next = wrapped ? out.library : out
    const result = wrapped ? out.result : undefined
    if (!next || next === library) return { library, result }
    const changes = { sections: {} }
    for (const section of LIBRARY_SECTIONS) if (next[section] !== library[section]) changes.sections[section] = { data: next[section], baseVersion: versions[section] }
    const { conflicts } = await saveLibrary(db, userId, changes, { atomic: true })
    if (!Object.keys(conflicts).length) return { library: next, result }
  }
  throw new DomainError('Your homebrew is being changed too quickly elsewhere. Try again in a moment.', 409)
}

/** Adds a campaign's homebrew (an import or backup) to the user's library. */
export async function importHomebrew(db, userId, campaign) {
  const extra = homebrewOf(campaign)
  if (!extra.monsters.length && !extra.spells.length && !extra.items.length) return
  await mutateLibrary(db, userId, (library) => mergeIntoLibrary(library, extra))
}
