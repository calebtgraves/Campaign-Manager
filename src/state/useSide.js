/**
 * The app has two sides: the DM's (everything outside /play) and the player's (/play/…).
 * The side is read from the URL; the last one used is remembered per user, and opening
 * the app (at its start page) goes back to it.
 */
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './AuthContext'

export const PLAYER_HOME = '/play/characters'

export const sideOf = (pathname) => (pathname === '/play' || pathname.startsWith('/play/') ? 'player' : 'dm')

const key = (userId) => `codex:side:${userId}`

/** The current side; remembers it, and on opening the app at its start page goes to the side used last. */
export function useSide() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const side = sideOf(pathname)
  const opened = useRef(false)

  useEffect(() => {
    if (!opened.current) {
      opened.current = true
      let last = null
      try {
        last = localStorage.getItem(key(user.id))
      } catch {
        // storage unavailable: just open where the URL says
      }
      if (last === 'player' && pathname === '/') {
        navigate(PLAYER_HOME, { replace: true })
        return
      }
    }
    try {
      localStorage.setItem(key(user.id), side)
    } catch {
      // ignore
    }
  }, [side, pathname, navigate, user.id])

  return side
}
