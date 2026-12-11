/**
 * A campaign's invite, for its DM: the code to read out at the table and the link to send,
 * with copy buttons; a new code replaces the old, or invites can be turned off. Shown in
 * Campaign settings' Players card and on the Party page. Players join on the player side
 * (pages/JoinCampaign.jsx); the server side is worker/domain/players.js.
 */
import { useCallback, useEffect, useState } from 'react'
import { Copy, Link2, RefreshCw } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { cx } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'

/** inline: one row (the Party page); otherwise stacked (Campaign settings). */
export default function InviteControls({ inline = false }) {
  const { campaign } = useCampaign()
  const { toast, confirm } = useUi()
  const [invite, setInvite] = useState(undefined) // undefined: loading; null: invites off
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setInvite((await api.fetchInvite(campaign.id)).invite)
    } catch (error) {
      toast(`Couldn’t load the invite: ${error.message}`, { tone: 'danger' })
    }
  }, [campaign.id, toast])

  useEffect(() => {
    load()
  }, [load])

  const run = async (fn) => {
    setBusy(true)
    try {
      await fn()
    } catch (error) {
      toast(error.message, { tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const newCode = async () => {
    if (invite) {
      const ok = await confirm({ title: 'Make a new invite code?', message: 'The current link and code will stop working. Players who already joined stay in the campaign.', confirmLabel: 'New code' })
      if (!ok) return
    }
    run(async () => setInvite((await api.makeInvite(campaign.id)).invite))
  }

  const turnOff = async () => {
    const ok = await confirm({ title: 'Turn invites off?', message: 'The link and code stop working. Players who already joined stay. You can make a new code any time.', confirmLabel: 'Turn off' })
    if (ok) run(async () => (await api.stopInvites(campaign.id), setInvite(null)))
  }

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(`${what} copied`, { tone: 'success' })
    } catch {
      toast('Couldn’t copy. Select it and copy it yourself.', { tone: 'danger' })
    }
  }

  if (invite === undefined) return <p className="faint small">Loading the invite…</p>
  if (!invite) {
    return (
      <div className="row">
        <button className={inline ? 'btn btn--subtle btn--sm' : 'btn btn--gold'} onClick={newCode} disabled={busy}>
          <Link2 size={inline ? 14 : 16} /> Make an invite
        </button>
      </div>
    )
  }

  const code = api.formatInviteCode(invite.code)
  const link = api.inviteLink(invite.code)
  return (
    <div className={cx('invite', inline && 'invite--inline')}>
      <div className="invite__row">
        <span className="invite__label">Code</span>
        <code className="invite__code">{code}</code>
        <button className="btn btn--ghost btn--icon btn--sm" onClick={() => copy(code, 'Code')} title="Copy the code" aria-label="Copy the code">
          <Copy size={14} />
        </button>
      </div>
      <div className="invite__row invite__row--link">
        <span className="invite__label">Link</span>
        <span className="invite__link" title={link}>
          {link}
        </span>
        <button className="btn btn--ghost btn--icon btn--sm" onClick={() => copy(link, 'Link')} title="Copy the link" aria-label="Copy the link">
          <Copy size={14} />
        </button>
      </div>
      <div className="row">
        <button className="btn btn--subtle btn--sm" onClick={newCode} disabled={busy}>
          <RefreshCw size={14} /> New code
        </button>
        {!inline && (
          <button className="btn btn--ghost btn--sm" onClick={turnOff} disabled={busy}>
            Turn invites off
          </button>
        )}
      </div>
    </div>
  )
}
