/**
 * REST API for the user's homebrew library, mounted at /api/library (signed-in users only).
 * Thin wrapper over worker/domain/library.js.
 *
 *   GET    /    the library: { sections: { monsters|spells|items: { data, version } } }
 *   GET    /versions   just the section versions (polled by the open app), and the shared homebrew's fingerprint
 *   GET    /shared     homebrew the user's DMs share with them: { sections, version }
 *   PATCH  /    save changed sections  { sections: { [s]: { data, baseVersion } } }
 */
import { Hono } from 'hono'
import { DomainError } from '../domain/campaigns'
import { getLibrary, getLibraryVersions, saveLibrary, sharedHomebrew } from '../domain/library'

const library = new Hono()

library.get('/versions', async (c) => c.json(await getLibraryVersions(c.env.DB, c.get('user').id)))

library.get('/shared', async (c) => c.json(await sharedHomebrew(c.env.DB, c.get('user').id)))

library.get('/', async (c) => c.json(await getLibrary(c.env.DB, c.get('user').id)))

library.patch('/', async (c) => c.json(await saveLibrary(c.env.DB, c.get('user').id, await c.req.json())))

library.onError((error, c) => {
  if (error instanceof DomainError) return c.json({ error: error.message }, error.status)
  if (error instanceof SyntaxError) return c.json({ error: 'The request body isn’t valid JSON' }, 400)
  console.error(error)
  return c.json({ error: 'Something went wrong on the server' }, 500)
})

export default library
