/**
 * Live campaigns (worker/live/room.js): connecting to a campaign's room, and telling rooms when
 * something in their campaign was saved, so open apps look straight away instead of waiting
 * for their next poll (they still poll, slowly, in case a socket drops).
 *
 *   GET /api/live/:campaignId   WebSocket upgrade, for anyone in the campaign (DM, editor, viewer, player)
 *
 * pokeAfterWrites() is API middleware: after a successful write it pokes the rooms of the
 * campaigns that write can have touched. pokeMember() does the same for MCP tools.
 */
import { roleIn } from '../domain/campaigns'

const roomOf = (env, campaignId) => env.CAMPAIGN_ROOM.get(env.CAMPAIGN_ROOM.idFromName(campaignId))

/** Tells the rooms of these campaigns that something changed. Never throws (a missed poke just means the poll finds it). */
export async function poke(env, campaignIds) {
  if (!env.CAMPAIGN_ROOM) return
  await Promise.all(
    [...new Set(campaignIds.filter(Boolean))].map((id) =>
      roomOf(env, id)
        .fetch('https://room/poke', { method: 'POST' })
        .catch((error) => console.error('Room poke failed', id, error)),
    ),
  )
}

/** Every campaign the user is in (runs, edits or plays in). */
async function campaignsOf(db, userId) {
  const { results } = await db.prepare('SELECT "campaignId" FROM "campaign_member" WHERE "userId" = ?').bind(userId).all()
  return results.map((r) => r.campaignId)
}

/** After an MCP write tool: the user's campaigns (an AI's writes are rare, so this keeps it simple). */
export async function pokeMember(env, db, userId) {
  await poke(env, await campaignsOf(db, userId))
}

/** The WebSocket route: checks the user is in the campaign, then hands the socket to its room. */
export async function connectLive(c) {
  if (c.req.header('Upgrade') !== 'websocket') return c.json({ error: 'Expected a WebSocket' }, 426)
  const user = c.get('user')
  const campaignId = c.req.param('campaignId')
  const role = await roleIn(c.env.DB, user.id, campaignId)
  if (!role) return c.json({ error: 'Not found' }, 404)
  const headers = new Headers(c.req.raw.headers)
  headers.set('X-User-Id', user.id)
  headers.set('X-User-Name', encodeURIComponent(String(user.name || '').slice(0, 80)))
  headers.set('X-Role', role)
  return roomOf(c.env, campaignId).fetch(new Request(c.req.raw, { headers }))
}

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * API middleware: after a successful write, poke the rooms it may have touched.
 *   /campaigns/:id/…, /play/campaigns/:id/…  that campaign (a new or deleted campaign has no one to tell)
 *   /play/join                              the campaign joined (from the response)
 *   /characters/…, /worlds/…, /library/…    every campaign the user is in (a character plays in one; a
 *                                           world's calendar or a library reaches several)
 */
export async function pokeAfterWrites(c, next) {
  await next()
  if (!WRITES.has(c.req.method) || c.res.status >= 400 || !c.env.CAMPAIGN_ROOM) return
  const path = new URL(c.req.url).pathname.replace(/^\/api/, '')
  const user = c.get('user')
  const work = (async () => {
    let ids = []
    const one = path.match(/^\/(?:play\/)?campaigns\/([^/]+)/)
    if (one && !(c.req.method === 'DELETE' && /^\/campaigns\/[^/]+$/.test(path))) ids = [decodeURIComponent(one[1])]
    else if (path === '/play/join') ids = [(await c.res.clone().json().catch(() => ({})))?.campaignId]
    else if (/^\/(characters|worlds|library)\b/.test(path) && user) ids = await campaignsOf(c.env.DB, user.id)
    await poke(c.env, ids)
  })()
  try {
    c.executionCtx.waitUntil(work)
  } catch {
    await work // no execution context (shouldn't happen in the Worker)
  }
}
