/**
 * REST API for campaigns, mounted at /api/campaigns (signed-in users only).
 * Thin wrapper over worker/domain/campaigns.js.
 *
 *   GET    /                list the user's campaigns
 *   POST   /                save a whole campaign  { campaign, replace?, worldId? } (its homebrew joins the library)
 *   GET    /:id             one campaign with all sections and versions
 *   GET    /:id/versions    just its name and section versions (polled by the open app)
 *   PATCH  /:id             save changed sections  { name?, sections: { [s]: { data, baseVersion } } }
 *   PUT    /:id/world       set it in another world  { worldId } (owner only; its date is kept)
 *   DELETE /:id             delete (owner only)
 *   GET    /:id/invite      the invite { code, createdAt } or null (DM only)
 *   POST   /:id/invite      a new invite code (the old one stops working)
 *   DELETE /:id/invite      turn invites off
 *   GET    /:id/email-invites          invites sent to email addresses, still waiting [{ token, email, createdAt }] (DM only)
 *   POST   /:id/email-invites          invite an address { email } -> { invite }
 *   DELETE /:id/email-invites/:token   take one back
 *   GET    /:id/players     its players [{ userId, name, joinedAt, characters }]
 *   DELETE /:id/players/:u  remove a player (DM only)
 *   GET    /:id/homebrew-requests   players' homebrew their characters use, for the DM to review: { requests }
 *   POST   /:id/homebrew-requests   approve or decline one: { userId, section, key, decision: 'approve' | 'decline' }
 *   PUT    /:id/characters/:characterId/inspiration  the DM grants or takes back inspiration { inspiration } -> { character }
 *   PUT    /:id/characters/:characterId/conditions  the DM sets a linked character's conditions { conditions } -> { character }
 *   POST   /:id/rest        a short or long rest for the linked characters at the table { kind } -> { characters }
 *   POST   /:id/party-loot  a DM's party loot move { action: 'award' | 'give' | 'remove', … } -> { partyLoot } (worker/domain/partyLoot.js)
 */
import { Hono } from 'hono'
import { createCampaign, deleteCampaign, DomainError, getCampaign, getCampaignVersions, listCampaigns, saveSections } from '../domain/campaigns'
import { importHomebrew } from '../domain/library'
import { cancelEmailInvite, getInvite, inviteByEmail, listEmailInvites, listPlayers, makeInvite, removePlayer, restLinkedCharacters, setLinkedConditions, setLinkedInspiration, stopInvites } from '../domain/players'
import { homebrewRequests, reviewHomebrew } from '../domain/homebrewReview'
import { moveCampaignToWorld } from '../domain/worlds'
import { dmLootMove } from '../domain/partyLoot'

const campaigns = new Hono()

campaigns.get('/', async (c) => c.json(await listCampaigns(c.env.DB, c.get('user').id)))

campaigns.post('/', async (c) => {
  const body = await c.req.json()
  const created = await createCampaign(c.env.DB, c.get('user').id, body?.campaign, { replace: body?.replace === true, worldId: typeof body?.worldId === 'string' ? body.worldId : undefined })
  // Homebrew in an imported campaign or backup joins the user's library.
  await importHomebrew(c.env.DB, c.get('user').id, body.campaign)
  return c.json(created, 201)
})

campaigns.get('/:id/versions', async (c) => c.json(await getCampaignVersions(c.env.DB, c.get('user').id, c.req.param('id'))))

campaigns.get('/:id', async (c) => c.json(await getCampaign(c.env.DB, c.get('user').id, c.req.param('id'))))

campaigns.patch('/:id', async (c) => c.json(await saveSections(c.env.DB, c.get('user').id, c.req.param('id'), await c.req.json())))

campaigns.put('/:id/world', async (c) => {
  const body = await c.req.json()
  const world = await moveCampaignToWorld(c.env.DB, c.get('user').id, c.req.param('id'), body?.worldId)
  return c.json({ world })
})

campaigns.get('/:id/email-invites', async (c) => c.json({ invites: await listEmailInvites(c.env.DB, c.get('user').id, c.req.param('id')) }))
campaigns.post('/:id/email-invites', async (c) => c.json({ invite: await inviteByEmail(c.env.DB, c.get('user').id, c.req.param('id'), (await c.req.json())?.email) }))
campaigns.delete('/:id/email-invites/:token', async (c) => {
  await cancelEmailInvite(c.env.DB, c.get('user').id, c.req.param('id'), c.req.param('token'))
  return c.body(null, 204)
})
campaigns.get('/:id/invite', async (c) => c.json({ invite: await getInvite(c.env.DB, c.get('user').id, c.req.param('id')) }))
campaigns.post('/:id/invite', async (c) => c.json({ invite: await makeInvite(c.env.DB, c.get('user').id, c.req.param('id')) }))
campaigns.delete('/:id/invite', async (c) => {
  await stopInvites(c.env.DB, c.get('user').id, c.req.param('id'))
  return c.body(null, 204)
})
campaigns.get('/:id/homebrew-requests', async (c) => c.json(await homebrewRequests(c.env.DB, c.get('user').id, c.req.param('id'))))
campaigns.post('/:id/homebrew-requests', async (c) => c.json(await reviewHomebrew(c.env.DB, c.get('user').id, c.req.param('id'), await c.req.json())))
campaigns.put('/:id/characters/:characterId/inspiration', async (c) =>
  c.json({ character: await setLinkedInspiration(c.env.DB, c.get('user').id, c.req.param('id'), c.req.param('characterId'), (await c.req.json())?.inspiration) }),
)
campaigns.put('/:id/characters/:characterId/conditions', async (c) =>
  c.json({ character: await setLinkedConditions(c.env.DB, c.get('user').id, c.req.param('id'), c.req.param('characterId'), (await c.req.json())?.conditions) }),
)
campaigns.post('/:id/rest', async (c) => c.json({ characters: await restLinkedCharacters(c.env.DB, c.get('user').id, c.req.param('id'), (await c.req.json())?.kind) }))
campaigns.post('/:id/party-loot', async (c) => c.json(await dmLootMove(c.env.DB, c.get('user').id, c.req.param('id'), await c.req.json())))
campaigns.get('/:id/players', async (c) => c.json(await listPlayers(c.env.DB, c.get('user').id, c.req.param('id'))))
campaigns.delete('/:id/players/:userId', async (c) => {
  await removePlayer(c.env.DB, c.get('user').id, c.req.param('id'), c.req.param('userId'))
  return c.body(null, 204)
})

campaigns.delete('/:id', async (c) => {
  await deleteCampaign(c.env.DB, c.get('user').id, c.req.param('id'))
  return c.body(null, 204)
})

campaigns.onError((error, c) => {
  if (error instanceof DomainError) return c.json({ error: error.message }, error.status)
  if (error instanceof SyntaxError) return c.json({ error: 'The request body isn’t valid JSON' }, 400)
  console.error(error)
  return c.json({ error: 'Something went wrong on the server' }, 500)
})

export default campaigns
