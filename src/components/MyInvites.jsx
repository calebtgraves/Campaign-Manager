/**
 * Campaign invites sent to the signed-in user's email address (a DM's Invite by email in
 * InviteControls). There's no email sending yet, so they show here: a pill in the top bar, on
 * both sides, opening a dialog to join (the usual join page, /play/join/<token>) or decline.
 * The Welcome screen lists them in its card instead (MyInvitesList), since someone invited
 * before they had an account lands there. Checked on opening, on page changes, when the tab
 * comes back, and every minute.
 */
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Mail } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { useUi } from '../state/UiContext'
import { Modal } from './ui'

const CHECK_EVERY = 60_000

/** The invites waiting for the signed-in user: { invites, join, decline }. */
export function useMyInvites() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { toast } = useUi()
  const [invites, setInvites] = useState([])

  const load = useCallback(async () => {
    try {
      setInvites((await api.fetchMyInvites()).invites)
    } catch {
      // try again at the next check
    }
  }, [])

  useEffect(() => {
    load()
  }, [load, pathname])

  useEffect(() => {
    const check = () => document.visibilityState === 'visible' && load()
    const timer = setInterval(check, CHECK_EVERY)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [load])

  const join = (invite) => navigate(`/play/join/${invite.token}`)
  const decline = async (invite) => {
    try {
      await api.declineMyInvite(invite.token)
      setInvites((list) => list.filter((i) => i.token !== invite.token))
    } catch (error) {
      toast(error.message, { tone: 'danger' })
    }
  }
  return { invites, join, decline }
}

/** Each invite with Decline and Join. */
export function MyInvitesList({ invites, join, decline }) {
  return (
    <ul className="my-invites">
      {invites.map((i) => (
        <li key={i.token} className="my-invites__item">
          <div className="my-invites__text">
            <strong>{i.campaignName}</strong>
            <span className="muted small">{i.dmName ? `${i.dmName} invites you to play` : 'You’re invited to play'}</span>
          </div>
          <div className="row">
            <button className="btn btn--ghost btn--sm" onClick={() => decline(i)}>
              Decline
            </button>
            <button className="btn btn--primary btn--sm" onClick={() => join(i)}>
              Join
            </button>
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function MyInvitesPill() {
  const { invites, join, decline } = useMyInvites()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!invites.length) setOpen(false)
  }, [invites.length])

  if (!invites.length) return null
  return (
    <>
      <button className="review-pill invites-pill" onClick={() => setOpen(true)} title="A DM invited you to their campaign">
        <Mail size={15} aria-hidden="true" />
        <span className="review-pill__label">{invites.length === 1 ? 'Campaign invite' : 'Campaign invites'}</span>
        <span className="review-pill__count">{invites.length}</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={invites.length === 1 ? 'Campaign invite' : 'Campaign invites'} size="sm">
        <MyInvitesList
          invites={invites}
          join={(i) => {
            setOpen(false)
            join(i)
          }}
          decline={decline}
        />
      </Modal>
    </>
  )
}
