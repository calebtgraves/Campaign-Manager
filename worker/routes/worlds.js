/**
 * REST API for worlds, mounted at /api/worlds (signed-in users only).
 * Thin wrapper over worker/domain/worlds.js.
 *
 *   GET    /       the user's worlds, each with its campaigns ({ id, name })
 *   POST   /       a new world  { name, calendar? }  (the real-world calendar by default)
 *   PATCH  /:id    rename it or change its calendar or moons  { name?, calendar?, moons?, baseVersion? } -> { saved, world }
 *   DELETE /:id    delete an empty world (a user keeps at least one)
 */
import { Hono } from 'hono'
import { DomainError } from '../domain/errors'
import { createWorld, deleteWorld, listWorlds, saveWorld } from '../domain/worlds'

const worlds = new Hono()

worlds.get('/', async (c) => c.json(await listWorlds(c.env.DB, c.get('user').id)))

worlds.post('/', async (c) => c.json(await createWorld(c.env.DB, c.get('user').id, await c.req.json()), 201))

worlds.patch('/:id', async (c) => c.json(await saveWorld(c.env.DB, c.get('user').id, c.req.param('id'), await c.req.json())))

worlds.delete('/:id', async (c) => {
  await deleteWorld(c.env.DB, c.get('user').id, c.req.param('id'))
  return c.body(null, 204)
})

worlds.onError((error, c) => {
  if (error instanceof DomainError) return c.json({ error: error.message }, error.status)
  if (error instanceof SyntaxError) return c.json({ error: 'The request body isn’t valid JSON' }, 400)
  console.error(error)
  return c.json({ error: 'Something went wrong on the server' }, 500)
})

export default worlds
