/**
 * REST API for the player's characters, mounted at /api/characters (signed-in users only).
 * Thin wrapper over worker/domain/characters.js.
 *
 *   GET    /           the roster: [character]
 *   GET    /versions   { [id]: version } (polled by the open app)
 *   POST   /           a new character  { name, ...data }
 *   GET    /:id        one character
 *   PATCH  /:id        save it  { name?, data?, baseVersion } -> { saved, character }
 *   DELETE /:id        delete it (it leaves its campaign first)
 */
import { Hono } from 'hono'
import { DomainError } from '../domain/errors'
import { beforeCharacterDeleted } from '../domain/players'
import { createCharacter, deleteCharacter, getCharacter, getCharacterVersions, listCharacters, saveCharacter } from '../domain/characters'

const characters = new Hono()

characters.get('/', async (c) => c.json(await listCharacters(c.env.DB, c.get('user').id)))

characters.get('/versions', async (c) => c.json(await getCharacterVersions(c.env.DB, c.get('user').id)))

characters.post('/', async (c) => c.json(await createCharacter(c.env.DB, c.get('user').id, await c.req.json()), 201))

characters.get('/:id', async (c) => c.json(await getCharacter(c.env.DB, c.get('user').id, c.req.param('id'))))

characters.patch('/:id', async (c) => c.json(await saveCharacter(c.env.DB, c.get('user').id, c.req.param('id'), await c.req.json())))

characters.delete('/:id', async (c) => {
  await beforeCharacterDeleted(c.env.DB, c.get('user').id, c.req.param('id'))
  await deleteCharacter(c.env.DB, c.get('user').id, c.req.param('id'))
  return c.body(null, 204)
})

characters.onError((error, c) => {
  if (error instanceof DomainError) return c.json({ error: error.message }, error.status)
  if (error instanceof SyntaxError) return c.json({ error: 'The request body isn’t valid JSON' }, 400)
  console.error(error)
  return c.json({ error: 'Something went wrong on the server' }, 500)
})

export default characters
