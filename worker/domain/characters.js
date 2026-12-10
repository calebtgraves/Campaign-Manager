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
  return { saved: meta.changes === 1, character: await getCharacter(db, userId, id) }
}

export async function deleteCharacter(db, userId, id) {
  await ownedRow(db, userId, id)
  await db.prepare('DELETE FROM "character" WHERE "id" = ? AND "ownerId" = ?').bind(id, userId).run()
}
