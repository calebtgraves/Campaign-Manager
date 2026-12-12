/**
 * CampaignRoom: one Durable Object per campaign (named by its id), holding the WebSockets of
 * everyone who has it open: the DM's app and the players' sheets.
 *
 * It keeps no campaign data. D1 stays the source of truth; the room only says when to look:
 *   - presence:  { type: 'presence', people: [{ userId, name, role }] } whenever someone comes or goes
 *   - changed:   { type: 'changed' } after the Worker saved something in the campaign (worker/live/index.js poke);
 *                each app then runs its usual cheap version check and fetches what moved.
 * Initiative prompts need nothing here: they come from the data (a linked combatant with no
 * initiative), so a reconnecting sheet simply shows the prompt again.
 *
 * Hibernating WebSockets: the object sleeps between messages; who each socket is lives in its
 * attachment, and pings are answered without waking it.
 */
import { DurableObject } from 'cloudflare:workers'

const STALE_AFTER = 75_000

export class CampaignRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/poke') {
      this.broadcast({ type: 'changed' })
      return new Response(null, { status: 204 })
    }
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 })
    const who = { userId: request.headers.get('X-User-Id'), name: decodeURIComponent(request.headers.get('X-User-Name') || '') || 'Someone', role: request.headers.get('X-Role') || 'player' }
    if (!who.userId) return new Response('Unauthorized', { status: 401 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ ...who, at: Date.now() })
    this.sendPresence()
    return new Response(null, { status: 101, webSocket: client })
  }

  /**
   * Everyone connected, once each (a DM with two tabs counts once). Apps ping every 30 s, so a
   * socket with no ping for 75 s belongs to a device that went away without closing it: left out.
   */
  people(leaving = null) {
    const seen = new Map()
    const now = Date.now()
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === leaving) continue
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)
      const who0 = ws.deserializeAttachment()
      if (now - Math.max(lastPing?.getTime() || 0, who0?.at || 0) > STALE_AFTER) continue
      const who = ws.deserializeAttachment()
      if (who?.userId && !seen.has(who.userId)) seen.set(who.userId, who)
    }
    return [...seen.values()]
  }

  broadcast(message, leaving = null) {
    const text = JSON.stringify(message)
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === leaving) continue
      try {
        ws.send(text)
      } catch {
        // closing: its close handler updates presence
      }
    }
  }

  sendPresence(leaving = null) {
    this.broadcast({ type: 'presence', people: this.people(leaving) }, leaving)
  }

  async webSocketMessage(ws, message) {
    // Apps only ping (answered automatically). Anything else asks for presence again.
    if (message === 'presence') ws.send(JSON.stringify({ type: 'presence', people: this.people() }))
  }

  async webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'Bye')
    } catch {
      // already closed
    }
    this.sendPresence(ws)
  }

  async webSocketError(ws) {
    this.sendPresence(ws)
  }
}
