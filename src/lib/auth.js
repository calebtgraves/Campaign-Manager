/**
 * Better Auth client. The server side lives in worker/auth.js; everything goes
 * through /api/auth on the same origin, so the session cookie just works.
 */
import { createAuthClient } from 'better-auth/react'

export const authClient = createAuthClient({
  baseURL: window.location.origin,
  basePath: '/api/auth',
})

/**
 * Where to go after signing in, from ?next=. Only the MCP consent page
 * (/authorize) is allowed, so the parameter can't send anyone off-site.
 */
export function signInNext() {
  const next = new URLSearchParams(window.location.search).get('next')
  return next && next.startsWith('/authorize?') ? next : null
}
