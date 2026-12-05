/**
 * REST API for campaigns, mounted at /api/campaigns (signed-in users only).
 * Thin wrapper over worker/domain/campaigns.js.
 *
 *   GET    /                list the user's campaigns
 *   POST   /                save a whole campaign  { campaign, replace? }
 *   GET    /:id             one campaign with all sections and versions
 *   PATCH  /:id             save changed sections  { name?, sections: { [s]: { data, baseVersion } } }
 *   DELETE /:id             delete (owner only)
 */
import { Hono } from 'hono'
import { createCampaign, deleteCampaign, DomainError, getCampaign, listCampaigns, saveSections } from '../domain/campaigns'

const campaigns = new Hono()

campaigns.get('/', async (c) => c.json(await listCampaigns(c.env.DB, c.get('user').id)))

campaigns.post('/', async (c) => {
  const body = await c.req.json()
  return c.json(await createCampaign(c.env.DB, c.get('user').id, body?.campaign, { replace: body?.replace === true }), 201)
})

campaigns.get('/:id', async (c) => c.json(await getCampaign(c.env.DB, c.get('user').id, c.req.param('id'))))

campaigns.patch('/:id', async (c) => c.json(await saveSections(c.env.DB, c.get('user').id, c.req.param('id'), await c.req.json())))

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
