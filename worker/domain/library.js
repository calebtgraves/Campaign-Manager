/**
 * Homebrew library storage: the one place that reads and writes library_section.
 * Each user has their own library (stat blocks, spells, items) used in all their
 * campaigns. Versioned per section, like campaign sections (see campaigns.js).
 *
 * The first time a user's library is read it's built from the homebrew in the
 * campaigns they own, so nothing made before the library existed is lost.
 */
import { emptyLibrary, homebrewOf, LIBRARY_SECTIONS, mergeIntoLibrary } from '../../src/lib/library'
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

/** Just the section versions: what the open app polls to notice changes made elsewhere. */
export async function getLibraryVersions(db, userId) {
  const { results } = await db.prepare('SELECT "section", "version" FROM "library_section" WHERE "userId" = ?').bind(userId).all()
  const versions = {}
  for (const row of results) versions[row.section] = row.version
  return { versions }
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
