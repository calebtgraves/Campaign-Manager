/**
 * Authentication (Better Auth) on D1.
 *
 * Email/password plus Google sign-in. Sessions are cookie-based; the client
 * talks to /api/auth/* through better-auth's React client (src/lib/auth.js).
 *
 * Secrets (from .dev.vars locally, `wrangler secret put` in production):
 *   BETTER_AUTH_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
 */
import { betterAuth } from 'better-auth'

/** Origins the app is served from. The first is the production URL. */
export const APP_ORIGINS = [
  'https://campaign-manager.calebtgraves.workers.dev',
  'http://localhost:5173', // npm run dev
  'http://localhost:4173', // npm run preview
]

// The auth config depends on the request's origin (dev vs production), so
// build one instance per origin and reuse it for the life of the isolate.
const instances = new Map()

/** The Better Auth instance for this request. */
export function getAuth(env, request) {
  const requestOrigin = new URL(request.url).origin
  const origin = APP_ORIGINS.includes(requestOrigin) ? requestOrigin : APP_ORIGINS[0]
  if (!instances.has(origin)) instances.set(origin, createAuth(env, origin))
  return instances.get(origin)
}

function createAuth(env, origin) {
  const socialProviders = {}
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      // Always show Google's account chooser, so switching accounts is possible.
      prompt: 'select_account',
    }
  }

  return betterAuth({
    appName: 'Campaign Manager',
    baseURL: origin,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    trustedOrigins: APP_ORIGINS,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      // No email sending yet, so addresses aren't verified and there's no password reset.
      requireEmailVerification: false,
    },
    socialProviders,
    account: {
      // Signing in with Google using the same address as an email/password
      // account links the two, since Google has verified that address.
      accountLinking: { enabled: true, trustedProviders: ['google'] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // refreshed at most once a day
    },
  })
}

/** Hono middleware: puts the signed-in user (or null) on the context. */
export async function loadSession(c, next) {
  const session = await getAuth(c.env, c.req.raw).api.getSession({ headers: c.req.raw.headers })
  c.set('user', session?.user ?? null)
  c.set('session', session?.session ?? null)
  await next()
}

/** Hono middleware: rejects requests without a signed-in user. Use after loadSession. */
export async function requireUser(c, next) {
  if (!c.get('user')) return c.json({ error: 'Not signed in' }, 401)
  await next()
}
