/**
 * Player character storage: the one place that reads and writes the `character` table
 * (migrations/0005_characters.sql). A character belongs to the player who made it
 * (src/lib/character.js); each is one versioned JSON row, saved only if the client's
 * baseVersion still matches, like worlds and campaign sections.
 */
import { MAX_CHARACTER_NAME, migrateCharacterData } from '../../src/lib/character'
import { uid } from '../../src/lib/util'
import { DomainError, invalid, NotFoundError } from './errors'

const MAX_BYTES = 1_900_000
const MAX_CHARACTERS = 200

export function cleanCharacterName(name) {
  if (typeof name !== 'string' || !name.trim()) throw invalid('A character needs a name')
  return name.trim().slice(0, MAX_CHARACTER_NAME)
}

function serialize(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('A character’s data must be an object')
  const { id, name, version, campaignId, createdAt, updatedAt, ...rest } = data // those are columns, not data
  const json = JSON.stringify(migrateCharacterData(rest))
  if (new TextEncoder().encode(json).length > MAX_BYTES) throw new DomainError('This character is too large to save (over 1.9 MB)', 413)
  return json
}

/** The app's character shape: { id, name, version, campaignId, createdAt, updatedAt, ...data }. */
function toCharacter(row) {
  return {
    ...migrateCharacterData(JSON.parse(row.data)),
    id: row.id,
    name: row.name,
    version: row.version,
    campaignId: row.campaignId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function ownedRow(db, userId, id) {
  const row = await db.prepare('SELECT * FROM "character" WHERE "id" = ? AND "ownerId" = ?').bind(id, userId).first()
  if (!row) throw new NotFoundError('Character')
  return row
}

/** The player's roster, most recently changed first. */
export async function listCharacters(db, userId) {
  const { results } = await db.prepare('SELECT * FROM "character" WHERE "ownerId" = ? ORDER BY "updatedAt" DESC').bind(userId).all()
  return results.map(toCharacter)
}

/** Just { [id]: version }: what the open app polls to notice changes made elsewhere. */
export async function getCharacterVersions(db, userId) {
  const { results } = await db.prepare('SELECT "id", "version" FROM "character" WHERE "ownerId" = ?').bind(userId).all()
  return Object.fromEntries(results.map((r) => [r.id, r.version]))
}

export async function getCharacter(db, userId, id) {
  return toCharacter(await ownedRow(db, userId, id))
}

/** A new character: { name, ...data } (anything left out starts blank). */
export async function createCharacter(db, userId, character = {}) {
  const count = await db.prepare('SELECT COUNT(*) AS "n" FROM "character" WHERE "ownerId" = ?').bind(userId).first('n')
  if (count >= MAX_CHARACTERS) throw new DomainError(`You can keep up to ${MAX_CHARACTERS} characters`, 409)
  const id = uid()
  const now = Date.now()
  await db
    .prepare('INSERT INTO "character" ("id", "ownerId", "name", "data", "version", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, 1, ?, ?)')
    .bind(id, userId, cleanCharacterName(character.name), serialize(character), now, now)
    .run()
  return getCharacter(db, userId, id)
}

/**
 * Saves a character: { name?, data?, baseVersion }. Nothing is saved if it changed since
 * baseVersion; the result then carries the current copy and saved: false.
 * Returns { saved, character }.
 */
export async function saveCharacter(db, userId, id, { name, data, baseVersion } = {}) {
  if (!Number.isInteger(baseVersion) || baseVersion < 1) throw invalid('A character save needs a baseVersion')
  const row = await ownedRow(db, userId, id)
  if (row.version !== baseVersion) return { saved: false, character: toCharacter(row) }
  const nextName = name === undefined ? row.name : cleanCharacterName(name)
  const nextData = data === undefined ? row.data : serialize(data)
  const { meta } = await db
    .prepare('UPDATE "character" SET "name" = ?, "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "id" = ? AND "ownerId" = ? AND "version" = ?')
    .bind(nextName, nextData, Date.now(), id, userId, baseVersion)
    .run()
  const saved = meta.changes === 1
  const character = await getCharacter(db, userId, id)
  // A player's HP change during their campaign's combat goes in the battle log (players.js; imported
  // here on demand, as players.js imports this file).
  if (saved && data !== undefined && row.campaignId) {
    const { logLinkedHp } = await import('./players')
    await logLinkedHp(db, row.campaignId, id, JSON.parse(row.data), character)
  }
  return { saved, character }
}

/**
 * Read-modify-write with retries, like mutateCampaign (for the MCP tools): fn(character) returns
 * the next character ({ name, ...data }), or { character, result }. fn may run more than once if
 * the player's open sheet saves at the same moment; only the last run is saved and its result
 * returned. Returns { character, result }.
 */
export async function mutateCharacter(db, userId, id, fn) {
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * (15 + Math.random() * 35)))
    const current = await getCharacter(db, userId, id)
    const out = await fn(current)
    const wrapped = out && out.character && 'result' in out
    const next = wrapped ? out.character : out
    const result = wrapped ? out.result : undefined
    if (!next || next === current) return { character: current, result }
    const { saved, character } = await saveCharacter(db, userId, id, { name: next.name, data: next, baseVersion: current.version })
    if (saved) return { character, result }
  }
  throw new DomainError('This character is being changed too quickly elsewhere. Try again in a moment.', 409)
}

export async function deleteCharacter(db, userId, id) {
  await ownedRow(db, userId, id)
  await db.prepare('DELETE FROM "character" WHERE "id" = ? AND "ownerId" = ?').bind(id, userId).run()
}

/* ---------- characters playing in a campaign (see worker/domain/players.js) ---------- */

/**
 * What a campaign's DM sees of a character playing in it: enough for the party and combat
 * (lib/party.js), not the whole sheet. playerName is the player's account name.
 */
function toLinked(row) {
  const d = migrateCharacterData(JSON.parse(row.data))
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    userId: row.ownerId,
    playerName: row.playerName || '',
    race: d.race,
    classes: d.classes,
    summary: d.summary,
    hp: d.hp,
    conditions: d.conditions,
    deathSaves: d.deathSaves,
    inspiration: d.inspiration,
  }
}

const LINKED_SELECT = 'SELECT ch.*, u."name" AS "playerName" FROM "character" ch LEFT JOIN "user" u ON u."id" = ch."ownerId"'

/** The characters playing in a campaign, as its DM sees them. No access check (callers have done it). */
export async function campaignCharacters(db, campaignId) {
  const { results } = await db.prepare(`${LINKED_SELECT} WHERE ch."campaignId" = ? ORDER BY ch."createdAt"`).bind(campaignId).all()
  return results.map(toLinked)
}

/** One character as a DM sees it, whoever owns it (no access check). */
export async function linkedCharacter(db, id) {
  const row = await db.prepare(`${LINKED_SELECT} WHERE ch."id" = ?`).bind(id).first()
  return row ? toLinked(row) : null
}

/** { [id]: version } of the characters playing in a campaign: polled by the DM's open app. */
export async function campaignCharacterVersions(db, campaignId) {
  const { results } = await db.prepare('SELECT "id", "version" FROM "character" WHERE "campaignId" = ?').bind(campaignId).all()
  return Object.fromEntries(results.map((r) => [r.id, r.version]))
}

/** The player's characters in a campaign (normally one). */
export async function charactersOfIn(db, userId, campaignId) {
  const { results } = await db.prepare('SELECT * FROM "character" WHERE "ownerId" = ? AND "campaignId" = ?').bind(userId, campaignId).all()
  return results.map(toCharacter)
}

/**
 * Sets the campaign a character plays in (null: none). Bumps its version, so open apps on
 * both sides notice. Only worker/domain/players.js calls this; it checks what's allowed.
 */
export async function setCharacterCampaign(db, id, campaignId) {
  await db.prepare('UPDATE "character" SET "campaignId" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "id" = ?').bind(campaignId, Date.now(), id).run()
}

/** Characters by id, whoever owns them, as the app's shape (no access check: callers check campaignId / ownerId). */
export async function charactersByIds(db, ids) {
  if (!ids.length) return []
  const { results } = await db.prepare(`SELECT * FROM "character" WHERE "id" IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all()
  return results.map((row) => ({ ...toCharacter(row), ownerId: row.ownerId }))
}

/**
 * Statements that save a character's data only if it's still at baseVersion, for a caller's
 * db.batch() (worker/domain/partyLoot.js): a guard that fails the whole batch if it moved, and the write.
 */
export function characterStatements(db, id, data, baseVersion) {
  return [
    db.prepare(`SELECT CASE WHEN (SELECT "version" FROM "character" WHERE "id" = ?) = ? THEN 1 ELSE json('') END`).bind(id, baseVersion),
    db.prepare('UPDATE "character" SET "data" = ?, "version" = "version" + 1, "updatedAt" = ? WHERE "id" = ? AND "version" = ?').bind(serialize(data), Date.now(), id, baseVersion),
  ]
}

/**
 * mutateCharacter for server code acting for someone other than the owner (a DM's rest or
 * condition on a character in their campaign): no access check, the caller has done it.
 * fn(character) returns the next character, or the same one for no change. Returns the character as saved.
 */
export async function mutateCharacterAsSystem(db, id, fn) {
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * (15 + Math.random() * 35)))
    const row = await db.prepare('SELECT * FROM "character" WHERE "id" = ?').bind(id).first()
    if (!row) throw new NotFoundError('Character')
    const current = toCharacter(row)
    const next = fn(current)
    if (!next || next === current) return current
    try {
      await db.batch(characterStatements(db, id, next, current.version))
    } catch (error) {
      if (/malformed JSON/i.test(String(error?.message))) continue // the player's sheet saved first
      throw error
    }
    return toCharacter(await db.prepare('SELECT * FROM "character" WHERE "id" = ?').bind(id).first())
  }
  throw new DomainError('This character is being changed too quickly elsewhere. Try again in a moment.', 409)
}

export { ownedRow as ownedCharacterRow, toCharacter }
