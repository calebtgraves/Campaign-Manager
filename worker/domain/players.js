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
import { healthWord, sortCombatants } from '../../src/lib/combat'
import { withCombat } from '../../src/lib/campaignOps'
import { findPlace, placePath, regionOf } from '../../src/lib/location'
import { leftMember, linkedMember, withLinkedParty } from '../../src/lib/party'
import { cleanConditions, withCharacterRest } from '../../src/lib/character'
import { weatherOn } from '../../src/lib/weather'
import { CAN_EDIT, loadCampaign, mutateCampaignAsSystem, roleIn } from './campaigns'
import { campaignCharacters, charactersOfIn, getCharacter, linkedCharacter, mutateCharacterAsSystem, ownedCharacterRow, setCharacterCampaign } from './characters'
import { DomainError, forbidden, invalid, NotFoundError } from './errors'

/**
 * The battle-log lines for a linked character's HP change, worded like the combat tracker's
 * ("took 7 damage", "healed 5"). Current HP left blank means full.
 */
export function hpChangeLines(name, before, after, maxHp) {
  const cur = (hp) => (Number.isFinite(hp?.current) ? hp.current : (maxHp ?? null))
  const [oldCur, newCur] = [cur(before), cur(after)]
  if (oldCur === null || newCur === null) return []
  const [oldTemp, newTemp] = [before?.temp || 0, after?.temp || 0]
  const lines = []
  const damage = Math.max(0, oldCur - newCur) + Math.max(0, oldTemp - newTemp)
  if (damage) lines.push(`${name} took ${damage} damage${newCur === 0 && oldCur > 0 ? ' and dropped to 0 HP' : ''}`)
  if (newCur > oldCur) lines.push(`${name} healed ${newCur - oldCur}`)
  if (newTemp > oldTemp) lines.push(`${name} gained ${newTemp - oldTemp} temporary HP`)
  return lines
}

/** Logs a linked character's HP change in its campaign's battle log, if it's in the running combat. */
export async function logLinkedHp(db, campaignId, characterId, before, after) {
  const lines = hpChangeLines(after.name, before.hp, after.hp, after.summary?.maxHp)
  if (!lines.length) return
  try {
    await mutateCampaignAsSystem(db, campaignId, (c) => {
      const member = c.party.find((m) => m.tracking === 'linked' && m.characterId === characterId)
      const inFight = member && c.combat.active && c.combat.combatants.some((x) => x.kind === 'pc' && x.partyId === member.id)
      return inFight ? withCombat(c, (cb) => cb, ...lines) : c
    })
  } catch (error) {
    console.error('Couldn’t log an HP change', error) // the character is saved either way
  }
}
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

/**
 * The invite a code opens: the campaign's own code, or (12 characters) an invite sent to this
 * user's email address. { campaignId, campaignName, ownerId, dmName }
 */
async function inviteByCode(db, code, userId) {
  const clean = normalizeCode(code)
  let row = null
  if (clean.length === EMAIL_TOKEN_LENGTH) {
    const email = await emailOf(db, userId)
    row = email
      ? await db
          .prepare(
            `SELECT i."campaignId", c."name" AS "campaignName", c."ownerId", u."name" AS "dmName"
               FROM "campaign_email_invite" i JOIN "campaign" c ON c."id" = i."campaignId" LEFT JOIN "user" u ON u."id" = c."ownerId"
              WHERE i."token" = ? AND i."email" = ?`,
          )
          .bind(clean, email)
          .first()
      : null
    if (!row) throw new DomainError('That invite isn’t there any more: the DM may have taken it back.', 404)
    return row
  }
  row = clean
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

/* ---------- invites by email ---------- */

const EMAIL_TOKEN_LENGTH = 12
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const cleanEmail = (email) => String(email ?? '').trim().toLowerCase()

async function emailOf(db, userId) {
  const email = await db.prepare('SELECT "email" FROM "user" WHERE "id" = ?').bind(userId).first('email')
  return email ? cleanEmail(email) : null
}

/** The campaign's email invites still waiting: [{ token, email, createdAt }]. DM only. */
export async function listEmailInvites(db, userId, campaignId) {
  await requireDm(db, userId, campaignId)
  const { results } = await db.prepare('SELECT "token", "email", "createdAt" FROM "campaign_email_invite" WHERE "campaignId" = ? ORDER BY "createdAt"').bind(campaignId).all()
  return results
}

/**
 * Invites whoever signs in with this email address (now, or once they make an account). It
 * shows in their top bar. Says nothing about whether the address has an account. DM only.
 * Returns { token, email, createdAt }; inviting the same address again keeps its invite.
 */
export async function inviteByEmail(db, userId, campaignId, email) {
  await requireDm(db, userId, campaignId)
  const clean = cleanEmail(email)
  if (!EMAIL_RE.test(clean) || clean.length > 254) throw invalid('That doesn’t look like an email address')
  if (clean === (await emailOf(db, userId))) throw invalid('That’s your own address: you’re this campaign’s DM.')
  const player = await db
    .prepare('SELECT 1 FROM "campaign_member" m JOIN "user" u ON u."id" = m."userId" WHERE m."campaignId" = ? AND lower(u."email") = ? AND m."role" = \'player\'')
    .bind(campaignId, clean)
    .first()
  if (player) throw invalid('That player is already in this campaign.')
  const existing = await db.prepare('SELECT "token", "email", "createdAt" FROM "campaign_email_invite" WHERE "campaignId" = ? AND "email" = ?').bind(campaignId, clean).first()
  if (existing) return existing
  const bytes = crypto.getRandomValues(new Uint8Array(EMAIL_TOKEN_LENGTH))
  const token = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
  const now = Date.now()
  await db.prepare('INSERT INTO "campaign_email_invite" ("token", "campaignId", "email", "invitedBy", "createdAt") VALUES (?, ?, ?, ?, ?)').bind(token, campaignId, clean, userId, now).run()
  return { token, email: clean, createdAt: now }
}

/** Takes an email invite back. DM only. */
export async function cancelEmailInvite(db, userId, campaignId, token) {
  await requireDm(db, userId, campaignId)
  await db.prepare('DELETE FROM "campaign_email_invite" WHERE "campaignId" = ? AND "token" = ?').bind(campaignId, normalizeCode(token)).run()
}

/**
 * Invites waiting for the signed-in user (sent to their email address), for their top bar:
 * [{ token, campaignId, campaignName, dmName, createdAt }]. Campaigns they already play in
 * (or run) are left out.
 */
export async function myEmailInvites(db, userId) {
  const email = await emailOf(db, userId)
  if (!email) return []
  const { results } = await db
    .prepare(
      `SELECT i."token", i."campaignId", c."name" AS "campaignName", u."name" AS "dmName", i."createdAt"
         FROM "campaign_email_invite" i JOIN "campaign" c ON c."id" = i."campaignId" LEFT JOIN "user" u ON u."id" = c."ownerId"
        WHERE i."email" = ? AND NOT EXISTS (SELECT 1 FROM "campaign_member" m WHERE m."campaignId" = i."campaignId" AND m."userId" = ?)
        ORDER BY i."createdAt"`,
    )
    .bind(email, userId)
    .all()
  return results.map((r) => ({ ...r, dmName: r.dmName || '' }))
}

/** The invited player turns an email invite down. */
export async function declineEmailInvite(db, userId, token) {
  const email = await emailOf(db, userId)
  if (email) await db.prepare('DELETE FROM "campaign_email_invite" WHERE "token" = ? AND "email" = ?').bind(normalizeCode(token), email).run()
}

/**
 * What an invite is for, before joining: { campaignId, campaignName, dmName, role, characterIds }.
 * role: the user's role there already (null, 'player', or 'owner' etc. for the DM's own campaign).
 */
export async function previewInvite(db, userId, code) {
  const invite = await inviteByCode(db, code, userId)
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
  const invite = await inviteByCode(db, code, userId)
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
  // Joined: an invite sent to their address for this campaign is used up
  const email = await emailOf(db, userId)
  if (email) await db.prepare('DELETE FROM "campaign_email_invite" WHERE "campaignId" = ? AND "email" = ?').bind(campaignId, email).run()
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

/* ---------- the DM's changes to characters in their campaign ---------- */

/** The DM (owner or editor) may change characters playing in the campaign; checks the character plays there. */
async function requireDmOf(db, userId, campaignId, characterId) {
  const role = await roleIn(db, userId, campaignId)
  if (!role || role === 'player') throw new NotFoundError()
  if (!CAN_EDIT.includes(role)) throw forbidden('You can’t change this campaign')
  if (characterId) {
    const at = await db.prepare('SELECT "campaignId" FROM "character" WHERE "id" = ?').bind(characterId).first('campaignId')
    if (at !== campaignId) throw new NotFoundError('Character')
  }
}

/**
 * The DM sets a linked character's conditions (the combat tracker; never its hit points, which
 * are the player's). conditions: [{ index, name, rounds }]. Returns the character as the DM sees it.
 */
export async function setLinkedConditions(db, userId, campaignId, characterId, conditions) {
  await requireDmOf(db, userId, campaignId, characterId)
  const clean = cleanConditions(conditions)
  await mutateCharacterAsSystem(db, characterId, (ch) => (JSON.stringify(ch.conditions) === JSON.stringify(clean) ? ch : { ...ch, conditions: clean }))
  return linkedCharacter(db, characterId)
}

/** The DM grants (or takes back) a linked character's inspiration: it's on the player's sheet. */
export async function setLinkedInspiration(db, userId, campaignId, characterId, on) {
  await requireDmOf(db, userId, campaignId, characterId)
  await mutateCharacterAsSystem(db, characterId, (ch) => (ch.inspiration === !!on ? ch : { ...ch, inspiration: !!on }))
  return linkedCharacter(db, characterId)
}

/**
 * The DM's short or long rest reaches the characters playing in the campaign who are at the
 * table (party member active): lib/character.js withCharacterRest. Returns the characters as the DM sees them.
 */
export async function restLinkedCharacters(db, userId, campaignId, kind) {
  if (kind !== 'short' && kind !== 'long') throw invalid('A rest is short or long')
  await requireDmOf(db, userId, campaignId)
  const { campaign } = await loadCampaign(db, null, campaignId)
  const atTable = new Set(campaign.party.filter((m) => m.tracking === 'linked' && m.active !== false).map((m) => m.characterId))
  const linked = await campaignCharacters(db, campaignId)
  for (const ch of linked) if (atTable.has(ch.id)) await mutateCharacterAsSystem(db, ch.id, (c) => withCharacterRest(c, kind))
  return campaignCharacters(db, campaignId)
}

/* ---------- players in combat ---------- */

/**
 * The player calls out their initiative: it goes on their character's combatant (as the DM
 * would type it). Only while it's still missing, or while initiative is being rolled (round 0);
 * after that the DM changes it. A late entry (combat already running) takes its place in the order.
 * Returns { initiative }.
 */
export async function setMyInitiative(db, userId, campaignId, initiative) {
  await requirePlayer(db, userId, campaignId)
  const value = Math.round(Number(initiative))
  if (!Number.isFinite(value) || value < -10 || value > 99) throw invalid('Initiative is a whole number')
  const mine = new Set((await charactersOfIn(db, userId, campaignId)).map((ch) => ch.id))
  await mutateCampaignAsSystem(db, campaignId, (c) => {
    if (!c.combat.active) throw invalid('There’s no combat right now.')
    const partyIds = new Set(c.party.filter((m) => m.tracking === 'linked' && mine.has(m.characterId)).map((m) => m.id))
    const targets = c.combat.combatants.filter((x) => x.kind === 'pc' && partyIds.has(x.partyId))
    if (!targets.length) throw invalid('Your character isn’t in this fight. Ask your DM to add them.')
    const open = targets.filter((x) => x.initiative === null || x.initiative === undefined || c.combat.round === 0)
    if (!open.length) throw invalid('Your initiative is already in. Ask your DM to change it.')
    const ids = new Set(open.map((x) => x.id))
    return withCombat(
      c,
      (cb) => {
        const combatants = cb.combatants.map((x) => (ids.has(x.id) ? { ...x, initiative: value } : x))
        return { ...cb, combatants: cb.round > 0 ? sortCombatants(combatants) : combatants }
      },
      `${open[0].name} rolled ${value} for initiative`,
    )
  })
  return { initiative: value }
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

/**
 * A combatant as players see it: no notes, stat blocks or AC; creatures' HP as the DM's setting
 * says. Only player characters' initiative numbers are shown; creatures just keep their place in the order.
 */
function playerCombatant(c, hpView, myPartyIds, conditionsOf) {
  const pc = c.kind === 'pc'
  const own = pc ? conditionsOf(c.partyId) : null
  const view = {
    id: c.id,
    name: c.name,
    kind: pc ? 'pc' : 'creature',
    initiative: pc ? (c.initiative ?? null) : null,
    defeated: !!c.defeated,
    conditions: (own || c.conditions || []).map((x) => ({ index: x.index, name: x.name })),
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
 *   location: { name, type, path } | null: where the party is (names only: "Thornwick, the Grey Marches, Valoria"),
 *   party: [{ id, name, playerName, race, className, level, mine, characterId, userId (linked members: who can be given things, who's online) }],
 *   dmId: the DM's user id (for presence),
 *   partyLoot: { coins, items, log } (lib/partyLoot.js),
 *   combat: { active, round, turnId, combatants },
 *   homebrew: [{ section, key, name, status, changed, characterId }]: their characters' own homebrew and the DM's review of it }
 */
export async function playerView(db, userId, campaignId) {
  await requirePlayer(db, userId, campaignId)
  const [{ campaign: c, world }, mine, dm, linked] = await Promise.all([
    loadCampaign(db, null, campaignId),
    charactersOfIn(db, userId, campaignId),
    db.prepare('SELECT u."name", c."ownerId" AS "id" FROM "campaign" c LEFT JOIN "user" u ON u."id" = c."ownerId" WHERE c."id" = ?').bind(campaignId).first(),
    campaignCharacters(db, campaignId),
  ])
  // A linked character's conditions live on the character (the DM sets them from the combat tracker).
  const linkedConditions = new Map(c.party.filter((m) => m.tracking === 'linked').map((m) => [m.id, linked.find((ch) => ch.id === m.characterId)?.conditions || null]))
  const conditionsOf = (partyId) => linkedConditions.get(partyId) || null
  const characterIds = new Set(mine.map((ch) => ch.id))
  const homebrew = await myHomebrewStatus(db, userId, campaignId, c.playerHomebrew)
  // Linked members show their character as it is now (name, level, race, class), not as it joined
  const party = withLinkedParty(c.party, linked).filter((m) => m.active !== false)
  const myPartyIds = new Set(c.party.filter((m) => m.tracking === 'linked' && characterIds.has(m.characterId)).map((m) => m.id))
  const hpView = c.settings.playerHpView || 'condition'

  const place = c.locations.partyAt ? findPlace(c, c.locations.partyAt) : null
  const region = place ? regionOf(c, place) : null
  const weather = region ? weatherOn(c, region, Math.floor(c.calendar.now / DAY)) : null

  return {
    id: c.id,
    name: c.name,
    dmName: dm?.name || '',
    dmId: dm?.id || null,
    characterIds: [...characterIds],
    settings: { temperatureUnit: c.settings.temperatureUnit || 'F', playerHpView: hpView },
    calendar: { now: c.calendar.now, config: c.calendar.config },
    moons: world?.moons ?? null,
    weather,
    location: place ? { name: place.name || `Unnamed ${place.type}`, type: place.type, path: placePath(c, place) } : null,
    party: party.map((m) => ({ id: m.id, name: m.name, playerName: m.playerName || '', race: m.race || '', className: m.className || '', level: m.level, mine: myPartyIds.has(m.id), ...(m.tracking === 'linked' && { characterId: m.characterId, userId: m.userId }) })),
    partyLoot: c.partyLoot,
    combat: c.combat.active
      ? { active: true, round: c.combat.round, turnId: c.combat.turnId, combatants: c.combat.combatants.map((x) => playerCombatant(x, hpView, myPartyIds, conditionsOf)) }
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
              (SELECT group_concat(s."section" || ':' || s."version") FROM "campaign_section" s WHERE s."campaignId" = c."id" AND s."section" IN ('settings', 'party', 'combat', 'calendar', 'locations', 'playerHomebrew', 'partyLoot')) AS "sections",
              (SELECT group_concat(ch."id" || ':' || ch."version") FROM "character" ch WHERE ch."campaignId" = c."id") AS "mine",
              (SELECT group_concat(l."section" || ':' || l."version") FROM "library_section" l WHERE l."userId" IN (?1, c."ownerId")) AS "libraries"
         FROM "campaign" c LEFT JOIN "world" w ON w."id" = c."worldId" WHERE c."id" = ?`,
    )
    .bind(userId, campaignId)
    .first()
  return { version: [row.name, row.world, row.sections, row.mine, row.libraries].join('|') }
}
