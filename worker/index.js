/**
 * Campaign Codex Worker.
 *
 * Static files (the React build) are served by Cloudflare's asset layer before
 * this code runs. Only the paths listed in `run_worker_first` in
 * wrangler.jsonc reach it:
 *
 *   /api/*          the app's API (Hono): auth, campaigns, worlds, homebrew library, characters, playing in campaigns,
 *                   and /api/live/:campaignId, the WebSocket to a campaign's live room (worker/live)
 *   /mcp            the MCP server for AI assistants (OAuth bearer token required)
 *   /authorize      the consent page MCP clients send the DM to
 *   /oauth/*        OAuth token and client registration endpoints
 *   /.well-known/*  OAuth discovery metadata
 *
 * OAuthProvider wraps everything: it serves the OAuth endpoints, checks tokens
 * on /mcp, and passes all other requests to the Hono app.
 */
import { OAuthProvider } from '@cloudflare/workers-oauth-provider'
import { createMcpHandler } from 'agents/mcp/server'
import { Hono } from 'hono'
import { APP_ORIGINS, getAuth, loadSession, requireUser } from './auth'
import { buildMcpServer, SCOPES } from './mcp/server'
import { getAuthorize, postAuthorize } from './oauth/authorize'
import campaigns from './routes/campaigns'
import characters from './routes/characters'
import library from './routes/library'
import play from './routes/play'
import worlds from './routes/worlds'
import { connectLive, pokeAfterWrites } from './live'

// The Durable Object class each campaign's live room runs (wrangler.jsonc durable_objects).
export { CampaignRoom } from './live/room'

/* ---------- the app's API ---------- */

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
// After a write, open apps on the campaign it touched are told to look (worker/live).
api.use('*', pokeAfterWrites)

api.get('/me', (c) => {
  const { id, name, email, image } = c.get('user')
  return c.json({ id, name, email, image })
})

api.get('/live/:campaignId', connectLive)
api.route('/campaigns', campaigns)
api.route('/library', library)
api.route('/worlds', worlds)
api.route('/characters', characters)
api.route('/play', play)

api.all('*', (c) => c.json({ error: 'Not found' }, 404))

app.route('/api', api)
app.get('/authorize', getAuthorize)
app.post('/authorize', postAuthorize)

/* ---------- MCP ---------- */

// Reached only with a valid token: ctx.props is what the consent page stored, ctx.auth the token's scopes.
const mcpApi = {
  fetch(request, env, ctx) {
    const userId = ctx.props?.userId
    if (!userId) return new Response('Unauthorized', { status: 401 })
    const scopes = ctx.auth?.scope ?? []
    const origin = new URL(request.url).origin
    const handler = createMcpHandler(() => buildMcpServer({ env, origin, userId, scopes }), { route: '/mcp' })
    return handler(request, env, ctx)
  },
}

/* ---------- OAuth around it all ---------- */

// The resource URL differs between localhost and production, so build one provider per origin.
const providers = new Map()

function providerFor(origin) {
  if (!providers.has(origin)) {
    providers.set(
      origin,
      new OAuthProvider({
        apiRoute: '/mcp',
        apiHandler: mcpApi,
        defaultHandler: app,
        authorizeEndpoint: '/authorize',
        tokenEndpoint: '/oauth/token',
        clientRegistrationEndpoint: '/oauth/register',
        scopesSupported: [SCOPES.read, SCOPES.write, 'offline_access'],
        resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
        accessTokenTTL: 60 * 60, // an hour; clients refresh with their refresh token
      }),
    )
  }
  return providers.get(origin)
}

export default {
  fetch(request, env, ctx) {
    const requestOrigin = new URL(request.url).origin
    const origin = APP_ORIGINS.includes(requestOrigin) ? requestOrigin : APP_ORIGINS[0]
    return providerFor(origin).fetch(request, env, ctx)
  },
}
