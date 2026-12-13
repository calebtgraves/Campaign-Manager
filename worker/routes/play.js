/**
 * REST API for playing in campaigns, mounted at /api/play (signed-in users only).
 * Thin wrapper over worker/domain/players.js.
 *
 *   GET    /campaigns              the campaigns the user plays in  [{ id, name, dmName, characterIds }]
 *   GET    /email-invites          invites sent to the user's email address [{ token, campaignId, campaignName, dmName, createdAt }]
 *   DELETE /email-invites/:token   decline one
 *   GET    /invites/:code          what an invite is for  { campaignId, campaignName, dmName, role, characterIds }
 *   POST   /join                   join with a character  { code, characterId } -> { campaignId, character }
 *   GET    /campaigns/:id          the player view of a campaign
 *   GET    /campaigns/:id/version  { version }: changes whenever the player view might (polled)
 *   DELETE /campaigns/:id          leave the campaign
 *   POST   /campaigns/:id/initiative  call out initiative { initiative } -> { initiative }
 *   POST   /campaigns/:id/party-loot  move party loot { action: 'take' | 'put' | 'give', … } -> { partyLoot, character }
 */
import { Hono } from 'hono'
import { DomainError } from '../domain/errors'
import { playerLootMove } from '../domain/partyLoot'
import { setMyInitiative } from '../domain/players'
import { declineEmailInvite, joinCampaign, leaveCampaign, myEmailInvites, listPlayerCampaigns, playerView, playerViewVersion, previewInvite } from '../domain/players'

const play = new Hono()

play.get('/campaigns', async (c) => c.json(await listPlayerCampaigns(c.env.DB, c.get('user').id)))

play.get('/email-invites', async (c) => c.json({ invites: await myEmailInvites(c.env.DB, c.get('user').id) }))

play.delete('/email-invites/:token', async (c) => {
  await declineEmailInvite(c.env.DB, c.get('user').id, c.req.param('token'))
  return c.body(null, 204)
})

play.get('/invites/:code', async (c) => c.json(await previewInvite(c.env.DB, c.get('user').id, c.req.param('code'))))

play.post('/join', async (c) => c.json(await joinCampaign(c.env.DB, c.get('user').id, await c.req.json())))

play.get('/campaigns/:id/version', async (c) => c.json(await playerViewVersion(c.env.DB, c.get('user').id, c.req.param('id'))))

play.get('/campaigns/:id', async (c) => c.json(await playerView(c.env.DB, c.get('user').id, c.req.param('id'))))

play.post('/campaigns/:id/initiative', async (c) => c.json(await setMyInitiative(c.env.DB, c.get('user').id, c.req.param('id'), (await c.req.json())?.initiative)))

play.post('/campaigns/:id/party-loot', async (c) => c.json(await playerLootMove(c.env.DB, c.get('user').id, c.req.param('id'), await c.req.json())))

play.delete('/campaigns/:id', async (c) => {
  await leaveCampaign(c.env.DB, c.get('user').id, c.req.param('id'))
  return c.body(null, 204)
})

play.onError((error, c) => {
  if (error instanceof DomainError) return c.json({ error: error.message }, error.status)
  if (error instanceof SyntaxError) return c.json({ error: 'The request body isn’t valid JSON' }, 400)
  console.error(error)
  return c.json({ error: 'Something went wrong on the server' }, 500)
})

export default play
