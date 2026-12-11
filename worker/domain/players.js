/**
 * Players in campaigns: invites, joining with a character, leaving, and the player view.
 *
 * A player is a campaign_member with role 'player' (migrations/0008_players.sql) who has a
 * character playing there (character.campaignId). They never load the campaign itself
 * (worker/domain/campaigns.js refuses them); they get playerView(), which holds only what the
 * table may know: the party's names, the date and time, the weather, and initiative order.
 *
 * Membership follows the character: joining adds the player and a linked party member
 * (lib/party.js); when a player's last character there leaves (they leave, the DM removes
 * them, the character joins another campaign or is deleted), the membership goes too, and the
 * party member stays behind as a player-tracked snapshot the DM can delete.
 */
import { healthWord } from '../../src/lib/combat'
import { findPlace, regionOf } from '../../src/lib/location'
import { leftMember, linkedMember } from '../../src/lib/party'
import { weatherOn } from '../../src/lib/weather'
import { loadCampaign, mutateCampaignAsSystem, roleIn } from './campaigns'
import { charactersOfIn, getCharacter, linkedCharacter, ownedCharacterRow, setCharacterCampaign } from './characters'
import { DomainError, forbidden, invalid, NotFoundError } from './errors'
import { myHomebrewStatus } from './homebrewReview'

const DAY = 24 * 60

/* ---------- invites ---------- */

// No 0/O, 1/I/L: codes get read out at the table.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 8

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH))
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

/** A code as typed ("abcd-efgh", with spaces…) in its stored form. */
export const normalizeCode = (code) =>
  String(code ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')

/** Only the campaign's owner (its DM) manages its players. */
async function requireDm(db, userId, campaignId) {
  const role = await roleIn(db, userId, campaignId)
  if (!role || role === 'player') throw new NotFoundError()
  if (role !== 'owner') throw forbidden('Only the campaign’s DM can manage its players')
}

/** The campaign's invite { code, createdAt }, or null when invites are off. DM only. */
export async function getInvite(db, userId, campaignId) {
  await requireDm(db, userId, campaignId)
  return (await db.prepare('SELECT "code", "createdAt" FROM "campaign_invite" WHERE "campaignId" = ?').bind(campaignId).first()) || null
}

/** Makes a new invite code (the old one stops working). DM only. Returns { code, createdAt }. */
export async function makeInvite(db, userId, campaignId) {
  await requireDm(db, userId, campaignId)
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode()
    const now = Date.now()
    try {
      await db
        .prepare('INSERT INTO "campaign_invite" ("campaignId", "code", "createdAt") VALUES (?, ?, ?) ON CONFLICT ("campaignId") DO UPDATE SET "code" = excluded."code", "createdAt" = excluded."createdAt"')
        .bind(campaignId, code, now)
        .run()
      return { code, createdAt: now }
    } catch (error) {
      if (!/UNIQUE/i.test(String(error?.message))) throw error // another campaign has this code: roll again
    }
  }
  throw new DomainError('Couldn’t make an invite code. Try again.', 500)
}

/** Turns invites off: the current code stops working. DM only. */
export async function stopInvites(db, userId, campaignId) {
  await requireDm(db, userId, campaignId)
  await db.prepare('DELETE FROM "campaign_invite" WHERE "campaignId" = ?').bind(campaignId).run()
}

async function inviteByCode(db, code) {
  const clean = normalizeCode(code)
  const row = clean
    ? await db
        .prepare(
          `SELECT i."campaignId", c."name" AS "campaignName", c."ownerId", u."name" AS "dmName"
             FROM "campaign_invite" i JOIN "campaign" c ON c."id" = i."campaignId" LEFT JOIN "user" u ON u."id" = c."ownerId"
            WHERE i."code" = ?`,
        )
        .bind(clean)
        .first()
    : null
  if (!row) throw new DomainError('That invite code doesn’t work. Check it with your DM: they may have made a new one.', 404)
  return row
}

/**
 * What an invite is for, before joining: { campaignId, campaignName, dmName, role, characterIds }.
 * role: the user's role there already (null, 'player', or 'owner' etc. for the DM's own campaign).
 */
export async function previewInvite(db, userId, code) {
  const invite = await inviteByCode(db, code)
  const role = await roleIn(db, userId, invite.campaignId)
  const mine = role === 'player' ? await charactersOfIn(db, userId, invite.campaignId) : []
  return { campaignId: invite.campaignId, campaignName: invite.campaignName, dmName: invite.dmName || '', role: role || null, characterIds: mine.map((c) => c.id) }
}

/* ---------- joining and leaving ---------- */

/**
 * The character stops playing in its campaign: its party member becomes a snapshot, and if
 * it was the player's last character there, the player leaves the campaign.
 */
async function detach(db, characterId) {
  const ch = await linkedCharacter(db, characterId)
  const campaignId = ch && (await db.prepare('SELECT "campaignId" FROM "character" WHERE "id" = ?').bind(characterId).first('campaignId'))
  if (!campaignId) return
  await mutateCampaignAsSystem(db, campaignId, (c) => {
    if (!c.party.some((m) => m.tracking === 'linked' && m.characterId === characterId)) return c
    return { ...c, party: c.party.map((m) => (m.tracking === 'linked' && m.characterId === characterId ? leftMember(m, ch) : m)) }
  })
  await setCharacterCampaign(db, characterId, null)
  const left = await db.prepare('SELECT COUNT(*) AS "n" FROM "character" WHERE "ownerId" = ? AND "campaignId" = ?').bind(ch.userId, campaignId).first('n')
  if (!left) await db.prepare('DELETE FROM "campaign_member" WHERE "campaignId" = ? AND "userId" = ? AND "role" = \'player\'').bind(campaignId, ch.userId).run()
}

/**
 * Joins the campaign an invite code is for, with one of the player's characters. A character
 * plays in one campaign at a time, and a player brings one character to a campaign: either
 * already elsewhere leaves there first. Returns { campaignId, character }.
 */
export async function joinCampaign(db, userId, { code, characterId } = {}) {
  if (typeof characterId !== 'string' || !characterId) throw invalid('Choose a character to join with')
  const invite = await inviteByCode(db, code)
  const role = await roleIn(db, userId, invite.campaignId)
  if (role && role !== 'player') throw invalid('You’re the DM of this campaign. Players join it with the invite; you run it from the DM side.')
  const row = await ownedCharacterRow(db, userId, characterId)
  const campaignId = invite.campaignId

  if (row.campaignId !== campaignId) {
    if (row.campaignId) await detach(db, characterId)
    for (const other of await charactersOfIn(db, userId, campaignId)) await detach(db, other.id)
    await db
      .prepare('INSERT INTO "campaign_member" ("campaignId", "userId", "role", "createdAt") VALUES (?, ?, \'player\', ?) ON CONFLICT DO NOTHING')
      .bind(campaignId, userId, Date.now())
      .run()
    await setCharacterCampaign(db, characterId, campaignId)
    const ch = await linkedCharacter(db, characterId)
    await mutateCampaignAsSystem(db, campaignId, (c) => ({ ...c, party: [...c.party.filter((m) => !(m.tracking === 'linked' && m.characterId === characterId)), linkedMember(ch)] }))
  }
  return { campaignId, character: await getCharacter(db, userId, characterId) }
}

/** The player leaves a campaign (with every character of theirs playing there). */
export async function leaveCampaign(db, userId, campaignId) {
  const role = await roleIn(db, userId, campaignId)
  if (role !== 'player') throw new NotFoundError()
  for (const ch of await charactersOfIn(db, userId, campaignId)) await detach(db, ch.id)
  await db.prepare('DELETE FROM "campaign_member" WHERE "campaignId" = ? AND "userId" = ? AND "role" = \'player\'').bind(campaignId, userId).run()
}

/** The DM removes a player (and their characters) from the campaign. */
export async function removePlayer(db, userId, campaignId, playerId) {
  await requireDm(db, userId, campaignId)
  if ((await roleIn(db, playerId, campaignId)) !== 'player') throw new NotFoundError('Player')
  await leaveCampaign(db, playerId, campaignId)
}

/** Before a character is deleted: it leaves its campaign. */
export async function beforeCharacterDeleted(db, userId, characterId) {
  const row = await ownedCharacterRow(db, userId, characterId)
  if (row.campaignId) await detach(db, characterId)
}

/** The campaign's players, for its DM: [{ userId, name, joinedAt, characters: [{ id, name }] }]. */
export async function listPlayers(db, userId, campaignId) {
  const role = await roleIn(db, userId, campaignId)
  if (!role || role === 'player') throw new NotFoundError()
  const { results } = await db
    .prepare(
      `SELECT m."userId", m."createdAt" AS "joinedAt", u."name", ch."id" AS "characterId", ch."name" AS "characterName"
         FROM "campaign_member" m LEFT JOIN "user" u ON u."id" = m."userId"
         LEFT JOIN "character" ch ON ch."ownerId" = m."userId" AND ch."campaignId" = m."campaignId"
        WHERE m."campaignId" = ? AND m."role" = 'player'
        ORDER BY m."createdAt"`,
    )
    .bind(campaignId)
    .all()
  const players = new Map()
  for (const r of results) {
    if (!players.has(r.userId)) players.set(r.userId, { userId: r.userId, name: r.name || 'A player', joinedAt: r.joinedAt, characters: [] })
    if (r.characterId) players.get(r.userId).characters.push({ id: r.characterId, name: r.characterName })
  }
  return [...players.values()]
}

/* ---------- the player view ---------- */

/** The campaigns the user plays in: [{ id, name, dmName, characterIds }]. */
export async function listPlayerCampaigns(db, userId) {
  const { results } = await db
    .prepare(
      `SELECT c."id", c."name", u."name" AS "dmName", ch."id" AS "characterId"
         FROM "campaign_member" m JOIN "campaign" c ON c."id" = m."campaignId" LEFT JOIN "user" u ON u."id" = c."ownerId"
         LEFT JOIN "character" ch ON ch."ownerId" = m."userId" AND ch."campaignId" = c."id"
        WHERE m."userId" = ? AND m."role" = 'player'
        ORDER BY m."createdAt"`,
    )
    .bind(userId)
    .all()
  const out = new Map()
  for (const r of results) {
    if (!out.has(r.id)) out.set(r.id, { id: r.id, name: r.name, dmName: r.dmName || '', characterIds: [] })
    if (r.characterId) out.get(r.id).characterIds.push(r.characterId)
  }
  return [...out.values()]
}

async function requirePlayer(db, userId, campaignId) {
  if ((await roleIn(db, userId, campaignId)) !== 'player') throw new NotFoundError()
}

/** A combatant as players see it: no notes, stat blocks or AC; creatures' HP as the DM's setting says. */
function playerCombatant(c, hpView, myPartyIds) {
  const pc = c.kind === 'pc'
  const view = {
    id: c.id,
    name: c.name,
    kind: pc ? 'pc' : 'creature',
    initiative: c.initiative ?? null,
    defeated: !!c.defeated,
    conditions: (c.conditions || []).map((x) => ({ index: x.index, name: x.name })),
    concentrating: !!c.concentrating,
    mine: pc && myPartyIds.has(c.partyId),
  }
  if (!pc && hpView === 'condition') view.health = healthWord(c)
  if (!pc && hpView === 'exact' && c.hp !== null && c.hp !== undefined) Object.assign(view, { hp: c.hp, maxHp: c.maxHp, tempHp: c.tempHp || 0 })
  return view
}

/**
 * What a player may see of a campaign:
 * { id, name, dmName, characterIds, settings: { temperatureUnit, playerHpView },
 *   calendar: { now, config }, moons, weather (today's, with its hours) | null,
 *   party: [{ id, name, playerName, race, className, level, mine }],
 *   combat: { active, round, turnId, combatants },
 *   homebrew: [{ section, key, name, status, changed, characterId }]: their characters' own homebrew and the DM's review of it }
 */
export async function playerView(db, userId, campaignId) {
  await requirePlayer(db, userId, campaignId)
  const [{ campaign: c, world }, mine, dm] = await Promise.all([
    loadCampaign(db, null, campaignId),
    charactersOfIn(db, userId, campaignId),
    db.prepare('SELECT u."name" FROM "campaign" c LEFT JOIN "user" u ON u."id" = c."ownerId" WHERE c."id" = ?').bind(campaignId).first('name'),
  ])
  const characterIds = new Set(mine.map((ch) => ch.id))
  const homebrew = await myHomebrewStatus(db, userId, campaignId, c.playerHomebrew)
  const party = c.party.filter((m) => m.active !== false)
  const myPartyIds = new Set(c.party.filter((m) => m.tracking === 'linked' && characterIds.has(m.characterId)).map((m) => m.id))
  const hpView = c.settings.playerHpView || 'condition'

  const place = c.locations.partyAt ? findPlace(c, c.locations.partyAt) : null
  const region = place ? regionOf(c, place) : null
  const weather = region ? weatherOn(c, region, Math.floor(c.calendar.now / DAY)) : null

  return {
    id: c.id,
    name: c.name,
    dmName: dm || '',
    characterIds: [...characterIds],
    settings: { temperatureUnit: c.settings.temperatureUnit || 'F', playerHpView: hpView },
    calendar: { now: c.calendar.now, config: c.calendar.config },
    moons: world?.moons ?? null,
    weather,
    party: party.map((m) => ({ id: m.id, name: m.name, playerName: m.playerName || '', race: m.race || '', className: m.className || '', level: m.level, mine: myPartyIds.has(m.id) })),
    combat: c.combat.active
      ? { active: true, round: c.combat.round, turnId: c.combat.turnId, combatants: c.combat.combatants.map((x) => playerCombatant(x, hpView, myPartyIds)) }
      : { active: false },
    homebrew,
  }
}

/** A small fingerprint of the player view, polled by the player's open app: it changes whenever the view might. */
export async function playerViewVersion(db, userId, campaignId) {
  await requirePlayer(db, userId, campaignId)
  const row = await db
    .prepare(
      `SELECT c."name", w."version" AS "world",
              (SELECT group_concat(s."section" || ':' || s."version") FROM "campaign_section" s WHERE s."campaignId" = c."id" AND s."section" IN ('settings', 'party', 'combat', 'calendar', 'locations', 'playerHomebrew')) AS "sections",
              (SELECT group_concat(ch."id" || ':' || ch."version") FROM "character" ch WHERE ch."ownerId" = ?1 AND ch."campaignId" = c."id") AS "mine",
              (SELECT group_concat(l."section" || ':' || l."version") FROM "library_section" l WHERE l."userId" IN (?1, c."ownerId")) AS "libraries"
         FROM "campaign" c LEFT JOIN "world" w ON w."id" = c."worldId" WHERE c."id" = ?`,
    )
    .bind(userId, campaignId)
    .first()
  return { version: [row.name, row.world, row.sections, row.mine, row.libraries].join('|') }
}
