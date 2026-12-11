/**
 * The player side's campaigns (worker/domain/players.js): the ones the user plays in, and the
 * player view of one (what the table may know: party names, date and time, weather,
 * initiative order). The view is polled like the DM's campaign: a cheap version check every
 * few seconds while the tab is visible, fetching the view only when it moved.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as api from '../lib/campaignApi'

/** Runs fn now, on focus / tab visible, and (with every) on an interval while visible. */
function useWhenVisible(fn, every) {
  useEffect(() => {
    const check = () => document.visibilityState === 'visible' && fn()
    const poll = every ? setInterval(check, every) : null
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      if (poll) clearInterval(poll)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [fn, every])
}

/** The campaigns the user plays in: { campaigns: [{ id, name, dmName, characterIds }], status, error, reload }. */
export function usePlayerCampaigns() {
  const [campaigns, setCampaigns] = useState([])
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState(null)

  const reload = useCallback(async () => {
    try {
      setCampaigns(await api.listPlayerCampaigns())
      setStatus('ready')
    } catch (e) {
      setError(e)
      setStatus((s) => (s === 'ready' ? s : 'error'))
    }
  }, [])

  useEffect(() => {
    reload()
  }, [reload])
  useWhenVisible(reload, 0)

  return { campaigns, status, error, reload }
}

/**
 * The player view of a campaign (null id: none). { view, status, error, reload }.
 * status 'gone' when the player isn't in it any more (they left, or the DM removed them).
 */
export function usePlayerView(campaignId) {
  const [view, setView] = useState(null)
  const [status, setStatus] = useState(campaignId ? 'loading' : 'idle')
  const [error, setError] = useState(null)
  const version = useRef(null)
  const busy = useRef(false)

  const load = useCallback(async () => {
    if (!campaignId) return
    try {
      const [{ version: v }, next] = await Promise.all([api.fetchPlayerViewVersion(campaignId), api.fetchPlayerView(campaignId)])
      version.current = v
      setView(next)
      setStatus('ready')
    } catch (e) {
      setError(e)
      setStatus(e.status === 404 ? 'gone' : 'error')
    }
  }, [campaignId])

  useEffect(() => {
    version.current = null
    setView(null)
    setStatus(campaignId ? 'loading' : 'idle')
    load()
  }, [campaignId, load])

  const check = useCallback(async () => {
    if (!campaignId || busy.current) return
    busy.current = true
    try {
      const { version: v } = await api.fetchPlayerViewVersion(campaignId)
      if (v !== version.current) await load()
    } catch (e) {
      if (e.status === 404) setStatus('gone')
      // offline etc.: try again next time
    } finally {
      busy.current = false
    }
  }, [campaignId, load])
  useWhenVisible(check, api.POLL_DELAY)

  return { view, status, error, reload: load }
}
