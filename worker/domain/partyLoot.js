/**
 * Party loot moves (lib/partyLoot.js): the DM awarding, giving and removing loot, and players
 * taking from the pile, putting things in and giving things to each other. Each move changes the
 * campaign's `partyLoot` section and the characters involved in one guarded D1 batch, so an item
 * is never lost or doubled when two people move things at once: if anything changed meanwhile,
 * nothing is saved and the move runs again on fresh data.
 */
import { awardLoot, cleanCoins, giveToCharacter, LootError, migratePartyLoot, putInPartyLoot, removeFromPartyLoot, takeFromPartyLoot } from '../../src/lib/partyLoot'
import { CAN_EDIT, readSection, roleIn, sectionStatements } from './campaigns'
import { characterStatements, charactersByIds, toCharacter } from './characters'
import { DomainError, forbidden, invalid, NotFoundError } from './errors'

const MAX_ATTEMPTS = 8

/**
 * Loads the pile and the characters, applies fn(partyLoot, { [id]: character }) → { partyLoot,
 * characters: { [id]: changed } }, and saves it all or nothing. Every character must play in the campaign.
 * Returns { partyLoot, characters } (the changed characters, as saved).
 */
async function moveLoot(db, campaignId, characterIds, fn) {
  const ids = [...new Set(characterIds.filter(Boolean))]
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * (15 + Math.random() * 35)))
    const [section, list] = await Promise.all([readSection(db, campaignId, 'partyLoot'), charactersByIds(db, ids)])
    const characters = Object.fromEntries(list.filter((ch) => ch.campaignId === campaignId).map((ch) => [ch.id, ch]))
    if (Object.keys(characters).length !== ids.length) throw invalid('That character isn’t playing in this campaign any more.')

    let out
    try {
      out = fn(migratePartyLoot(section.data), characters)
    } catch (error) {
      if (error instanceof LootError) throw invalid(error.message)
      throw error
    }
    const changed = Object.values(out.characters || {})
    const statements = [...sectionStatements(db, campaignId, 'partyLoot', out.partyLoot, section.version)]
    for (const ch of changed) {
      // eslint-disable-next-line no-unused-vars
      const { ownerId, ...data } = ch
      statements.push(...characterStatements(db, ch.id, data, characters[ch.id].version))
    }
    try {
      await db.batch(statements)
    } catch (error) {
      if (/malformed JSON/i.test(String(error?.message))) continue // someone else moved something first
      throw error
    }
    const saved = await charactersByIds(db, changed.map((ch) => ch.id))
    return { partyLoot: out.partyLoot, characters: saved }
  }
  throw new DomainError('The party loot is being changed too quickly. Try again in a moment.', 409)
}

const amountOf = (body) => ({
  itemId: typeof body?.itemId === 'string' && body.itemId ? body.itemId : undefined,
  count: body?.count === undefined || body?.count === null ? undefined : Number(body.count),
  coins: body?.coins ? cleanCoins(body.coins) : undefined,
})

/* ---------- the DM ---------- */

async function requireDmEditor(db, userId, campaignId) {
  const role = await roleIn(db, userId, campaignId)
  if (!role || role === 'player') throw new NotFoundError()
  if (!CAN_EDIT.includes(role)) throw forbidden('You can’t change this campaign')
}

/**
 * A DM's move. body.action:
 *   'award':  { name, pile: { coins, items: [entry] }, shares: [{ characterId, coins, items: [entry] }] }
 *   'give':   { characterId, itemId?, count?, coins? }  from party loot to a character
 *   'remove': { itemId?, count?, coins? }               out of party loot
 * Returns { partyLoot }.
 */
export async function dmLootMove(db, userId, campaignId, body = {}) {
  await requireDmEditor(db, userId, campaignId)
  if (body.action === 'award') {
    const shares = Array.isArray(body.shares) ? body.shares.filter((s) => s && typeof s.characterId === 'string') : []
    const pile = { coins: cleanCoins(body.pile?.coins), items: Array.isArray(body.pile?.items) ? body.pile.items : [] }
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : 'Treasure'
    const cleanShares = shares.map((s) => ({ characterId: s.characterId, coins: cleanCoins(s.coins), items: Array.isArray(s.items) ? s.items : [] }))
    const { partyLoot } = await moveLoot(db, campaignId, cleanShares.map((s) => s.characterId), (loot, chars) => awardLoot(loot, chars, { name, pile, shares: cleanShares }))
    return { partyLoot }
  }
  if (body.action === 'give') {
    if (typeof body.characterId !== 'string') throw invalid('Choose who to give it to')
    const { partyLoot } = await moveLoot(db, campaignId, [body.characterId], (loot, chars) => takeFromPartyLoot(loot, chars[body.characterId], amountOf(body), 'dm'))
    return { partyLoot }
  }
  if (body.action === 'remove') {
    const { partyLoot } = await moveLoot(db, campaignId, [], (loot) => removeFromPartyLoot(loot, amountOf(body)))
    return { partyLoot }
  }
  throw invalid('Unknown party loot action')
}

/* ---------- players ---------- */

/** The player's character in the campaign (they bring one). */
async function myCharacterIn(db, userId, campaignId) {
  if ((await roleIn(db, userId, campaignId)) !== 'player') throw new NotFoundError()
  const row = await db.prepare('SELECT * FROM "character" WHERE "ownerId" = ? AND "campaignId" = ? ORDER BY "createdAt" LIMIT 1').bind(userId, campaignId).first()
  if (!row) throw new NotFoundError('Character')
  return toCharacter(row)
}

/**
 * A player's move, with their character in the campaign. body.action:
 *   'take': { itemId?, count?, coins? }               from party loot onto their sheet
 *   'put':  { itemId?, count?, coins? }               from their sheet into party loot
 *   'give': { characterId, itemId?, count?, coins? }  from their sheet to another character in the campaign
 * Returns { partyLoot, character } (their character as saved, for the open sheet to take).
 */
export async function playerLootMove(db, userId, campaignId, body = {}) {
  const me = await myCharacterIn(db, userId, campaignId)
  const amount = amountOf(body)
  let out
  if (body.action === 'take') out = await moveLoot(db, campaignId, [me.id], (loot, chars) => takeFromPartyLoot(loot, chars[me.id], amount))
  else if (body.action === 'put') out = await moveLoot(db, campaignId, [me.id], (loot, chars) => putInPartyLoot(loot, chars[me.id], amount))
  else if (body.action === 'give') {
    if (typeof body.characterId !== 'string') throw invalid('Choose who to give it to')
    out = await moveLoot(db, campaignId, [me.id, body.characterId], (loot, chars) => giveToCharacter(loot, chars[me.id], chars[body.characterId], amount))
  } else throw invalid('Unknown party loot action')
  const mine = out.characters.find((ch) => ch.id === me.id)
  // eslint-disable-next-line no-unused-vars
  const { ownerId, ...character } = mine || me
  return { partyLoot: out.partyLoot, character }
}
