/**
 * The OAuth consent page for MCP clients (GET/POST /authorize).
 *
 * An AI client (Claude, etc.) sends the DM here to approve access. If they
 * aren't signed in, they're sent to the app's sign-in screen and come back.
 * Reading is always granted; changing campaigns is a checkbox, ticked by default.
 *
 * The library (@cloudflare/workers-oauth-provider) validates the request and
 * binds the form to this browser; see its docs/consent-page.md.
 */
import { AuthorizationError, CimdFetchError } from '@cloudflare/workers-oauth-provider'
import { getAuth } from '../auth'
import { SCOPES } from '../mcp/server'

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

async function currentUser(env, request) {
  const session = await getAuth(env, request).api.getSession({ headers: request.headers })
  return session?.user ?? null
}

/** Renders our own page for errors we must not redirect (see the library's error table). */
function errorPage(message, status = 400) {
  return html(page('Couldn’t connect', `<p>${escape(message)}</p><p class="muted">Go back to the app that sent you here and try connecting again.</p>`), { status })
}

function handleError(error) {
  if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302)
  if (error instanceof AuthorizationError) return errorPage(error.description || 'This request isn’t valid.')
  if (error instanceof CimdFetchError) return errorPage('This app couldn’t be verified.')
  throw error
}

export async function getAuthorize(c) {
  const oauth = c.env.OAUTH_PROVIDER
  try {
    const authRequest = await oauth.parseAuthRequest(c.req.raw)
    const user = await currentUser(c.env, c.req.raw)
    if (!user) {
      // Sign in on the app's own screen, then come straight back here.
      const url = new URL(c.req.url)
      return c.redirect(`/?next=${encodeURIComponent(url.pathname + url.search)}`, 302)
    }
    const details = await oauth.describeConsent(authRequest) // first: a failed lookup leaves nothing in KV
    const consent = await oauth.beginConsent(authRequest)
    consent.headers.set('Content-Type', 'text/html; charset=utf-8')
    return new Response(consentPage(details, consent.handle, user), { headers: consent.headers })
  } catch (error) {
    return handleError(error)
  }
}

export async function postAuthorize(c) {
  const oauth = c.env.OAUTH_PROVIDER
  try {
    const user = await currentUser(c.env, c.req.raw)
    if (!user) return errorPage('You were signed out. Go back to the app that sent you here and connect again.', 401)
    const form = await c.req.formData()
    const handle = String(form.get('handle') || '')

    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(c.req.raw, handle)
      return new Response(null, { status: 302, headers: denied.headers })
    }

    const scope = [SCOPES.read]
    if (form.get('write') === 'on') scope.push(SCOPES.write)
    if (form.get('offline') === 'on') scope.push('offline_access')
    const approved = await oauth.approveConsent(c.req.raw, handle, { scope })
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request, // from storage, not from the form
      userId: user.id,
      metadata: { email: user.email },
      scope: approved.request.scope,
      props: { userId: user.id },
    })
    approved.headers.set('Location', redirectTo)
    return new Response(null, { status: 302, headers: approved.headers })
  } catch (error) {
    return handleError(error)
  }
}

/* ---------- the page ---------- */

function consentPage(details, handle, user) {
  const name = escape(details.clientName || 'An app')
  const origin = details.clientDomain
    ? `Published by <strong>${escape(details.clientDomain)}</strong>.`
    : 'This app registered itself, so its name isn’t verified.'
  const loopback = details.redirectIsLoopback
    ? '<p class="warn">This sends access to an app <strong>on your computer</strong>. Continue only if you just started connecting from it.</p>'
    : ''
  const offline = details.scope?.includes('offline_access') ? '<input type="hidden" name="offline" value="on">' : ''

  return page(
    `Allow ${name}?`,
    `<p><strong>${name}</strong> wants to use your Campaign Codex account (${escape(user.email)}).</p>
    <p class="muted">${origin} Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
    ${loopback}
    <form method="post">
      <input type="hidden" name="handle" value="${escape(handle)}">
      ${offline}
      <ul class="grants">
        <li><span class="tick">✓</span> Read your campaigns, characters and homebrew</li>
        <li><label><input type="checkbox" name="write" checked> Make changes: roll and edit NPCs, write in the journal, move the clock, change HP, build characters and homebrew</label></li>
      </ul>
      <div class="actions">
        <button class="btn" name="decision" value="deny">Deny</button>
        <button class="btn btn--primary" name="decision" value="approve">Allow</button>
      </div>
    </form>
    <p class="muted small">You can disconnect it later from the app that’s connecting.</p>`,
  )
}

function html(body, init = {}) {
  return new Response(body, { ...init, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', ...init.headers } })
}

/** A standalone page in the app's look (parchment / oxblood / gold), in the DM's chosen light/dark theme. */
function page(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Campaign Codex</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Grenze+Gotisch:wght@600&family=Grenze:wght@500;600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root { color-scheme: light; --bg: #f3ede3; --card: #faf6ef; --text: #2a1d1a; --muted: #6f6158; --border: rgba(90, 60, 40, 0.18); --gold: #9a6b12; --primary: #9e2a2f; --warn-bg: rgba(194, 52, 60, 0.1); --warn: #b3262e; }
  :root[data-theme='dark'] { --bg: #0e0a0a; --card: #1c1514; --text: #f1e7da; --muted: #b3a597; --border: rgba(242, 207, 114, 0.14); --gold: #f2cf72; --primary: #b8343b; --warn-bg: rgba(226, 82, 90, 0.14); --warn: #ff9aa0; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 2rem 1rem; background: var(--bg); color: var(--text); font: 15px/1.55 Inter, system-ui, sans-serif; }
  main { width: min(520px, 100%); background: var(--card); border: 1px solid var(--border); border-radius: 18px; padding: 2rem 2rem 1.5rem; box-shadow: 0 20px 50px -30px rgba(0,0,0,0.5); }
  .brand { font-family: 'Grenze Gotisch', serif; color: var(--gold); font-size: 1.6rem; margin: 0 0 0.75rem; }
  h1 { font-family: Grenze, serif; font-weight: 600; font-size: 1.9rem; line-height: 1.15; margin: 0 0 1rem; }
  p { margin: 0 0 0.85rem; }
  .muted { color: var(--muted); }
  .small { font-size: 0.85rem; margin-top: 1rem; }
  .warn { background: var(--warn-bg); color: var(--warn); padding: 0.6rem 0.8rem; border-radius: 8px; }
  .grants { list-style: none; padding: 0.9rem 1rem; margin: 1rem 0; border: 1px solid var(--border); border-radius: 12px; display: grid; gap: 0.6rem; }
  .grants label { display: flex; gap: 0.55rem; align-items: flex-start; cursor: pointer; }
  .grants input { margin-top: 0.3rem; accent-color: var(--primary); }
  .tick { color: var(--gold); font-weight: 700; margin-right: 0.45rem; }
  .actions { display: flex; justify-content: flex-end; gap: 0.6rem; }
  .btn { font: 600 0.95rem Inter, system-ui, sans-serif; padding: 0.6rem 1.2rem; border-radius: 10px; border: 1px solid var(--border); background: transparent; color: var(--text); cursor: pointer; }
  .btn--primary { background: var(--primary); border-color: transparent; color: #fff; }
  :root[data-theme='dark'] { color-scheme: dark; }
</style>
<script>
  // Same theme as the app (src/lib/theme.js): the saved choice, else the system's.
  var saved = localStorage.getItem('codex:theme')
  var light = saved ? saved === 'light' : matchMedia('(prefers-color-scheme: light)').matches
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
</script>
</head>
<body>
<main>
  <p class="brand">Campaign Codex</p>
  <h1>${title}</h1>
  ${body}
</main>
</body>
</html>`
}
