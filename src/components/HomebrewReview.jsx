/**
 * The DM's review of their players' own homebrew (worker/domain/homebrewReview.js).
 *
 * When a character in the campaign uses homebrew that isn't the DM's (a feat its player wrote,
 * say), a gold "Homebrew to review" pill shows in the DM's top bar, with a toast when a new one
 * comes in. It opens a dialog where the DM reads each entry and approves it (shared with everyone
 * in the campaign) or declines it. Campaign settings › Players opens the same dialog.
 * The list is fetched when the campaign's review fingerprint moves (CampaignContext polls it).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, FlaskConical, X } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { CHARACTER_OPTION_SECTIONS, SECTION_NOUNS } from '../lib/library'
import { homebrewEntryDetails } from '../lib/characterOptions'
import { indexRules } from '../lib/characterRules'
import { getCharacterSrd } from '../lib/tables'
import { useAsync } from '../lib/hooks'
import { useCampaign } from '../state/CampaignContext'
import { useLibrary } from '../state/LibraryContext'
import { useUi } from '../state/UiContext'
import { EmptyState, Modal, OpenTarget } from './ui'

const keyOf = (r) => `${r.userId}:${r.section}:${r.key}`

/** The requests for the active campaign ([] unless the user is its DM), refetched when they might have changed. */
export function useHomebrewRequests() {
  const { campaign, campaigns, reviewVersion } = useCampaign()
  const isOwner = campaigns.find((c) => c.id === campaign?.id)?.role === 'owner'
  const [requests, setRequests] = useState([])
  const id = campaign?.id
  const reload = useCallback(async () => {
    if (!id || !isOwner) return setRequests([])
    try {
      const { requests: list } = await api.fetchHomebrewRequests(id)
      setRequests(list)
    } catch {
      // offline etc.: the next change tries again
    }
  }, [id, isOwner])
  useEffect(() => {
    reload()
  }, [reload, reviewVersion])
  return { requests, reload, isOwner }
}

/** Top-bar pill for the DM, shown while something waits for review. */
export function HomebrewReviewPill() {
  const { requests, reload } = useHomebrewRequests()
  const { toast } = useUi()
  const [open, setOpen] = useState(false)
  const pending = requests.filter((r) => r.status === 'pending')
  // A toast for each new request, not for the ones there when the campaign opened.
  const seen = useRef(null)
  useEffect(() => {
    const keys = pending.map(keyOf)
    if (seen.current) {
      for (const r of pending) if (!seen.current.has(keyOf(r))) toast(`${r.playerName || 'A player'} would like their homebrew ${SECTION_NOUNS[r.section][0]} “${r.name}” approved${r.changed ? ' (changed since you approved it)' : ''}`, { duration: 7000 })
    }
    seen.current = new Set(keys)
  }, [pending, toast])

  if (!pending.length && !open) return null
  return (
    <>
      {pending.length > 0 && (
        <button className="review-pill" onClick={() => setOpen(true)} title="Your players’ homebrew, waiting for your approval">
          <FlaskConical size={15} aria-hidden="true" />
          <span className="review-pill__label">Homebrew to review</span>
          <span className="review-pill__count">{pending.length}</span>
        </button>
      )}
      <HomebrewReviewDialog open={open} onClose={() => setOpen(false)} requests={requests} reload={reload} />
    </>
  )
}

export function HomebrewReviewDialog({ open, onClose, requests, reload }) {
  const { campaign, refresh } = useCampaign()
  const { library } = useLibrary()
  const { openDetails, toast } = useUi()
  const [busy, setBusy] = useState(null) // key of the request being decided, or 'all'
  const srd = useAsync(getCharacterSrd, [])
  // The rules with the requests' entries in them, so a homebrew subrace finds its homebrew race.
  const rules = useMemo(() => {
    if (!srd.data) return null
    const homebrew = Object.fromEntries(
      CHARACTER_OPTION_SECTIONS.map((section) => [section, [...(library[section] || []), ...requests.filter((r) => r.section === section).map((r) => r.entry)]]),
    )
    return indexRules(srd.data, homebrew)
  }, [srd.data, library, requests])

  const decide = async (list, decision) => {
    setBusy(list.length > 1 ? 'all' : keyOf(list[0]))
    try {
      for (const r of list) await api.reviewHomebrew(campaign.id, { userId: r.userId, section: r.section, key: r.key, decision })
      if (list.length === 1) toast(`${decision === 'approve' ? 'Approved' : 'Declined'} “${list[0].name}”`, { tone: decision === 'approve' ? 'success' : undefined })
      else toast(`Approved ${list.length} homebrew entries`, { tone: 'success' })
    } catch (error) {
      toast(error.message, { tone: 'danger' })
    } finally {
      setBusy(null)
      await reload()
      refresh()
    }
  }

  const groups = [
    { status: 'pending', title: 'Waiting for you', empty: 'Nothing is waiting for your approval.' },
    { status: 'approved', title: 'Approved', hint: 'Everyone in the campaign can use these.' },
    { status: 'declined', title: 'Declined', hint: 'Their characters still use these, as on a paper sheet: you just know about it.' },
  ]
  const pending = requests.filter((r) => r.status === 'pending')

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Players’ homebrew"
      footer={
        <>
          {pending.length > 1 && (
            <button className="btn btn--subtle" onClick={() => decide(pending, 'approve')} disabled={!!busy}>
              <Check size={16} /> Approve all {pending.length}
            </button>
          )}
          <button className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="muted small">
        Homebrew your players wrote themselves and use on their characters. Read it, then approve it to share it with everyone in “{campaign.name}”, or decline it. If they change it later, it
        comes back here.
      </p>
      {!requests.length && <EmptyState icon={FlaskConical} title="No player homebrew">
          When a character in this campaign uses homebrew of their player’s own, it shows up here.
        </EmptyState>}
      {requests.length > 0 &&
        groups.map((g) => {
          const list = requests.filter((r) => r.status === g.status)
          if (!list.length && g.status !== 'pending') return null
          return (
            <section key={g.status} className="review-group">
              <h3 className="settings-subtitle">
                {g.title} {list.length > 0 && <span className="faint">({list.length})</span>}
              </h3>
              {g.hint && list.length > 0 && <p className="faint small">{g.hint}</p>}
              {!list.length && <p className="faint small">{g.empty}</p>}
              <ul className="review-list">
                {list.map((r) => (
                  <li key={keyOf(r)} className="review-list__item">
                    <OpenTarget className="review-list__main" onClick={() => openDetails(homebrewEntryDetails(r.section, r.entry, rules))} title={`Read ${r.name}`}>
                      <span className="grow">
                        <span className="open-target__title">{r.name}</span>
                        <span className="open-target__meta">
                          Homebrew {SECTION_NOUNS[r.section][0]} · {r.playerName || 'A player'}
                          {r.characterName ? ` (${r.characterName})` : ''}
                          {!r.characterId && r.status === 'approved' ? ' · no character uses it now' : ''}
                        </span>
                        {r.changed && <span className="review-list__changed">Changed since you approved it</span>}
                      </span>
                    </OpenTarget>
                    <span className="review-list__actions">
                      {r.status !== 'approved' && (
                        <button className="btn btn--primary btn--sm" onClick={() => decide([r], 'approve')} disabled={!!busy || (!r.characterId && r.status !== 'pending')}>
                          <Check size={14} /> Approve
                        </button>
                      )}
                      {r.status !== 'declined' && (
                        <button className="btn btn--ghost btn--sm" onClick={() => decide([r], 'decline')} disabled={!!busy} title={r.status === 'approved' ? 'Take the approval back: it stops being shared with the campaign' : undefined}>
                          <X size={14} /> {r.status === 'approved' ? 'Take back' : 'Decline'}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
    </Modal>
  )
}

/** Campaign settings › Players: what's been reviewed, and a way in to the dialog. */
export function HomebrewReviewButton() {
  const { requests, reload } = useHomebrewRequests()
  const [open, setOpen] = useState(false)
  const pending = requests.filter((r) => r.status === 'pending').length
  const approved = requests.filter((r) => r.status === 'approved').length
  return (
    <>
      <div className="row">
        <button className="btn btn--subtle btn--sm" onClick={() => setOpen(true)}>
          <FlaskConical size={14} /> Players’ homebrew
        </button>
        <span className="muted small">{requests.length ? [pending && `${pending} waiting for you`, approved && `${approved} approved`].filter(Boolean).join(', ') || 'All reviewed' : 'None yet'}</span>
      </div>
      <HomebrewReviewDialog open={open} onClose={() => setOpen(false)} requests={requests} reload={reload} />
    </>
  )
}
