/**
 * Better Auth client. The server side lives in worker/auth.js; everything goes
 * through /api/auth on the same origin, so the session cookie just works.
 */
import { createAuthClient } from 'better-auth/react'

export const authClient = createAuthClient({
  baseURL: window.location.origin,
  basePath: '/api/auth',
})
