/**
 * Campaign Codex Worker.
 *
 * Static files (the React build) are served by Cloudflare's asset layer before
 * this code runs. Only the paths listed in `run_worker_first` in
 * wrangler.jsonc (/api/*, later /mcp) reach this handler.
 */
import { Hono } from 'hono'
import { getAuth, loadSession, requireUser } from './auth'
import campaigns from './routes/campaigns'

const app = new Hono()
const api = new Hono()

// Better Auth handles everything under /api/auth (sign-up, sign-in, Google callback, sign-out, session).
api.on(['GET', 'POST'], '/auth/*', (c) => getAuth(c.env, c.req.raw).handler(c.req.raw))

api.get('/health', async (c) => {
  let db = false
  try {
    db = (await c.env.DB.prepare('SELECT 1 AS ok').first('ok')) === 1
  } catch (error) {
    console.error('D1 health check failed', error)
  }
  return c.json({ ok: true, db, time: new Date().toISOString() })
})

// Everything below needs a signed-in user.
api.use('*', loadSession, requireUser)

api.get('/me', (c) => {
  const { id, name, email, image } = c.get('user')
  return c.json({ id, name, email, image })
})

api.route('/campaigns', campaigns)

api.all('*', (c) => c.json({ error: 'Not found' }, 404))

app.route('/api', api)

export default app
