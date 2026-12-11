/**
 * Players' own homebrew in a campaign, reviewed by its DM.
 *
 * A character playing in a campaign may use homebrew from its player's library (a race, class,
 * feat, spell, item…). Anything it uses that isn't the DM's own (the DM's library) is a request:
 * the DM approves it, and the approved copy is shared with everyone in the campaign
 * (library.js sharedHomebrew), or declines it. Both are recorded in the campaign's
 * playerHomebrew section for that version of the entry (hashEntry), so editing it asks again.
 * Nothing stops a player using what was declined (as on paper); the DM just always knows.
 *
 * Requests aren't stored: they're worked out from the characters and libraries each time.
 */
import { entryKey, hashEntry, REVIEW_SECTIONS, unshared } from '../../src/lib/library'
import { loadCampaign, mutateCampaign, roleIn } from './campaigns'
import { forbidden, invalid, NotFoundError } from './errors'
import { readLibrarySections } from './library'

async function requireOwner(db, userId, campaignId) {
  const role = await roleIn(db, userId, campaignId)
  if (!role || role === 'player') throw new NotFoundError()
  if (role !== 'owner') throw forbidden('Only the campaign’s DM can review players’ homebrew')
}

/**
 * Every piece of player homebrew the campaign's characters use:
 * [{ section, key, name, entry, hash, status: 'pending' | 'approved' | 'declined', changed, userId, playerName, characterId, characterName }].
 * changed: approved before, and edited since. onlyUser: just that player's.
 */
async function reviewList(db, campaignId, playerHomebrew, { onlyUser = null } = {}) {
  const { results: characters } = await db
    .prepare(
      `SELECT ch."id", ch."name", ch."ownerId", ch."data", u."name" AS "playerName" FROM "character" ch LEFT JOIN "user" u ON u."id" = ch."ownerId"
        WHERE ch."campaignId" = ? ${onlyUser ? 'AND ch."ownerId" = ?' : ''} ORDER BY ch."createdAt"`,
    )
    .bind(...(onlyUser ? [campaignId, onlyUser] : [campaignId]))
    .all()
  if (!characters.length) return []
  const ownerId = await db.prepare('SELECT "ownerId" FROM "campaign" WHERE "id" = ?').bind(campaignId).first('ownerId')
  const dmLibrary = await readLibrarySections(db, ownerId, REVIEW_SECTIONS)
  const dmKeys = new Set(REVIEW_SECTIONS.flatMap((section) => (dmLibrary[section]?.data || []).map((e) => `${section}:${entryKey(section, e)}`)))
  const approved = new Map((playerHomebrew?.approved || []).map((a) => [`${a.section}:${a.key}`, a]))
  const declined = new Map((playerHomebrew?.declined || []).map((d) => [`${d.userId}:${d.section}:${d.key}`, d]))
  const libraries = new Map()
  const out = []
  for (const ch of characters) {
    if (ch.ownerId === ownerId) continue
    if (!libraries.has(ch.ownerId)) libraries.set(ch.ownerId, await readLibrarySections(db, ch.ownerId, REVIEW_SECTIONS))
    const library = libraries.get(ch.ownerId)
    for (const section of REVIEW_SECTIONS) {
      for (const entry of library[section]?.data || []) {
        const key = entryKey(section, entry)
        // Characters name what they use by index (inventory entries by the item's id).
        if (!key || !ch.data.includes(`"${key}"`) || dmKeys.has(`${section}:${key}`)) continue
        const hash = hashEntry(entry)
        const a = approved.get(`${section}:${key}`)
        const d = declined.get(`${ch.ownerId}:${section}:${key}`)
        const status = a?.hash === hash ? 'approved' : d?.hash === hash ? 'declined' : 'pending'
        out.push({
          section,
          key,
          name: entry.name || entry.className || 'Unnamed',
          entry: unshared(entry),
          hash,
          status,
          changed: status === 'pending' && !!a,
          userId: ch.ownerId,
          playerName: ch.playerName || '',
          characterId: ch.id,
          characterName: ch.name,
        })
      }
    }
  }
  return out
}

/** For the DM: { requests } (see reviewList), plus the approved entries no character uses any more. */
export async function homebrewRequests(db, userId, campaignId) {
  await requireOwner(db, userId, campaignId)
  const { campaign } = await loadCampaign(db, null, campaignId)
  const requests = await reviewList(db, campaignId, campaign.playerHomebrew)
  const used = new Set(requests.map((r) => `${r.section}:${r.key}`))
  const unused = campaign.playerHomebrew.approved
    .filter((a) => !used.has(`${a.section}:${a.key}`))
    .map((a) => ({ section: a.section, key: a.key, name: a.entry?.name || a.entry?.className || 'Unnamed', entry: a.entry, hash: a.hash, status: 'approved', changed: false, userId: a.from?.userId, playerName: a.from?.playerName || '', characterId: null, characterName: a.from?.characterName || '' }))
  return { requests: [...requests, ...unused] }
}

/** For the player: their own characters' homebrew in a campaign and what the DM made of it. */
export async function myHomebrewStatus(db, userId, campaignId, playerHomebrew) {
  const list = await reviewList(db, campaignId, playerHomebrew, { onlyUser: userId })
  return list.map(({ section, key, name, status, changed, characterId }) => ({ section, key, name, status, changed, characterId }))
}

/**
 * The DM approves or declines one entry: { userId (the player), section, key, decision: 'approve' | 'decline' }.
 * Works on the entry as it is now in the player's library. Declining something approved takes
 * the approval back. Returns { status }.
 */
export async function reviewHomebrew(db, userId, campaignId, { userId: playerId, section, key, decision } = {}) {
  await requireOwner(db, userId, campaignId)
  if (!['approve', 'decline'].includes(decision)) throw invalid('decision must be “approve” or “decline”')
  if (!REVIEW_SECTIONS.includes(section) || typeof key !== 'string' || typeof playerId !== 'string') throw invalid('Say which homebrew: userId, section and key')
  const { campaign } = await loadCampaign(db, null, campaignId)
  const request = (await reviewList(db, campaignId, campaign.playerHomebrew, { onlyUser: playerId })).find((r) => r.section === section && r.key === key)
  const approvedNow = campaign.playerHomebrew.approved.find((a) => a.section === section && a.key === key)
  if (!request && !approvedNow) throw invalid('That homebrew isn’t used by a character in this campaign any more')
  const at = Date.now()
  await mutateCampaign(db, userId, campaignId, (c) => {
    const ph = c.playerHomebrew
    const approved = ph.approved.filter((a) => !(a.section === section && a.key === key))
    const declined = ph.declined.filter((d) => !(d.userId === playerId && d.section === section && d.key === key))
    if (decision === 'approve') {
      if (!request) return c // only what a character uses now can be approved
      approved.push({ section, key, hash: request.hash, entry: request.entry, from: { userId: playerId, playerName: request.playerName, characterName: request.characterName }, at })
    } else {
      declined.push({ userId: playerId, section, key, hash: request?.hash ?? approvedNow.hash, at })
    }
    return { ...c, playerHomebrew: { approved, declined } }
  })
  return { status: decision === 'approve' ? 'approved' : 'declined' }
}
