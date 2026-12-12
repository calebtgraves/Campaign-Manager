/**
 * The live room of a campaign (worker/live): who has it open, and a nudge whenever something in
 * it was saved, so the app checks for changes now instead of at its next poll.
 *
 * useCampaignRoom(campaignId, onChanged) → { connected, people: [{ userId, name, role }] }.
 * It reconnects by itself (backing off while the server is unreachable, at once when the tab
 * comes back), and pings every 30 s so the connection stays open. Polling carries on, slower,
 * while connected (see LIVE_POLL_DELAY), in case a nudge is ever missed.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { liveUrl } from '../lib/campaignApi'

/** How often apps still poll while their room is connected. */
export const LIVE_POLL_DELAY = 30_000

const BACKOFF = [1000, 2000, 5000, 10_000, 30_000]
const PING_EVERY = 30_000

export function useCampaignRoom(campaignId, onChanged) {
  const [connected, setConnected] = useState(false)
  const [people, setPeople] = useState([])
  const changed = useRef(onChanged)
  changed.current = onChanged

  useEffect(() => {
    if (!campaignId || typeof WebSocket === 'undefined') return undefined
    let ws = null
    let closed = false
    let attempt = 0
    let retry = null
    let ping = null

    const connect = () => {
      clearTimeout(retry)
      if (closed || (ws && ws.readyState <= 1)) return
      if (document.visibilityState === 'hidden' && attempt > 0) return // back when the tab is
      ws = new WebSocket(liveUrl(campaignId))
      ws.onopen = () => {
        attempt = 0
        setConnected(true)
        changed.current?.() // anything missed while away
        clearInterval(ping)
        ping = setInterval(() => ws?.readyState === 1 && ws.send('ping'), PING_EVERY)
      }
      ws.onmessage = (event) => {
        if (event.data === 'pong') return
        let message
        try {
          message = JSON.parse(event.data)
        } catch {
          return
        }
        if (message.type === 'presence') setPeople(message.people || [])
        else if (message.type === 'changed') changed.current?.()
      }
      ws.onclose = () => {
        clearInterval(ping)
        setConnected(false)
        setPeople([])
        if (closed) return
        retry = setTimeout(connect, BACKOFF[Math.min(attempt++, BACKOFF.length - 1)])
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        attempt = 0
        connect()
      }
    }
    // Leaving the page: say goodbye properly (a dropped socket isn't always noticed at once).
    const onLeave = () => ws?.close(1000)
    connect()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    window.addEventListener('pagehide', onLeave)
    window.addEventListener('pageshow', onVisible) // back from the back/forward cache
    return () => {
      closed = true
      clearTimeout(retry)
      clearInterval(ping)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
      window.removeEventListener('pagehide', onLeave)
      window.removeEventListener('pageshow', onVisible)
      ws?.close(1000)
    }
  }, [campaignId])

  return useMemo(() => ({ connected, people }), [connected, people])
}
