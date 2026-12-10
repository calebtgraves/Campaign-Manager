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
 */
import { Hono } from 'hono'
import { createCampaign, deleteCampaign, DomainError, getCampaign, getCampaignVersions, listCampaigns, saveSections } from '../domain/campaigns'
import { importHomebrew } from '../domain/library'
import { moveCampaignToWorld } from '../domain/worlds'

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
