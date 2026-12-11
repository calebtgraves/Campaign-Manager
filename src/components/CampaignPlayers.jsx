/**
 * Campaign settings' Players card, for the DM: the invite (InviteControls), the players who joined
 * with their characters (remove one: their party member stays as a player-tracked snapshot),
 * what players see of creatures' HP in combat, and which of the DM's homebrew they can use
 * (settings.shareHomebrew; served by worker/domain/library.js sharedHomebrew). Players join on the player side
 * (pages/JoinCampaign.jsx); the server side is worker/domain/players.js.
 */
import { useCallback, useEffect, useState } from 'react'
import { FlaskConical, UserMinus, Users } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { SHARE_DEFAULTS, SHARE_GROUPS } from '../lib/library'
import { useCampaign } from '../state/CampaignContext'
import { useLibrary } from '../state/LibraryContext'
import { useUi } from '../state/UiContext'
import { Field, Segmented, Toggle } from './ui'
import InviteControls from './InviteControls'
import { HomebrewReviewButton } from './HomebrewReview'

export default function CampaignPlayers() {
  const { campaign, update, refresh, characters } = useCampaign()
  const { toast, confirm } = useUi()
  const [players, setPlayers] = useState([])
  const [busy, setBusy] = useState(false)
  const { own } = useLibrary()
  const share = { ...SHARE_DEFAULTS, ...campaign.settings.shareHomebrew }
  const setShare = (key, on) => update((c) => ({ ...c, settings: { ...c.settings, shareHomebrew: { ...SHARE_DEFAULTS, ...c.settings.shareHomebrew, [key]: on } } }))

  const load = useCallback(async () => {
    try {
      setPlayers(await api.listPlayers(campaign.id))
    } catch (error) {
      toast(`Couldn’t load the players: ${error.message}`, { tone: 'danger' })
    }
  }, [campaign.id, toast])

  // Again when a character joins or leaves (the campaign's linked characters change).
  const joined = characters.map((ch) => ch.id).join()
  useEffect(() => {
    load()
  }, [load, joined])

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

  const remove = async (player) => {
    const names = player.characters.map((c) => c.name).join(' and ')
    const ok = await confirm({
      title: `Remove ${player.name}?`,
      message: `${player.name} leaves “${campaign.name}”${names ? `, and ${names} stays in your party as a player-tracked character you can delete` : ''}. They can join again with an invite.`,
      confirmLabel: 'Remove player',
      tone: 'danger',
    })
    if (!ok) return
    run(async () => {
      await api.removePlayer(campaign.id, player.userId)
      toast(`${player.name} was removed`)
      await load()
      refresh()
    })
  }

  return (
    <>
      <p className="muted small">Send players the link, or read them the code. They join on the Player side with a character, who then shows up in your party.</p>
      <InviteControls />

      <div className="settings-divider" />
      <h3 className="settings-subtitle">
        <Users size={15} /> Players
      </h3>
      {players.length === 0 ? (
        <p className="faint small">No one has joined yet.</p>
      ) : (
        <ul className="player-list">
          {players.map((p) => (
            <li key={p.userId} className="player-list__item">
              <span className="grow">
                <strong>{p.name}</strong>
                <span className="muted small"> {p.characters.length ? `playing ${p.characters.map((c) => c.name).join(', ')}` : 'no character yet'}</span>
              </span>
              <button className="btn btn--ghost btn--icon btn--sm" onClick={() => remove(p)} disabled={busy} title={`Remove ${p.name}`} aria-label={`Remove ${p.name}`}>
                <UserMinus size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <Field label="Creature HP shown to players" hint="What players see of creatures’ hit points in the initiative order on their side.">
        <Segmented
          value={campaign.settings.playerHpView || 'condition'}
          onChange={(playerHpView) => update((c) => ({ ...c, settings: { ...c.settings, playerHpView } }))}
          label="Creature HP shown to players"
          options={[
            { value: 'hidden', label: 'Hidden' },
            { value: 'condition', label: 'Condition' },
            { value: 'exact', label: 'Exact' },
          ]}
        />
      </Field>

      <div className="settings-divider" />
      <h3 className="settings-subtitle">
        <FlaskConical size={15} /> Homebrew players can use
      </h3>
      <p className="muted small">Your homebrew shows in your players’ character builder and lists, marked “DM homebrew”. They can read and use it, not change it. Turning a kind off takes it away from them, including from characters already built with it.</p>
      <p className="muted small">Homebrew your players write themselves comes to you for approval when their characters use it; approved, everyone in the campaign can use it.</p>
      <HomebrewReviewButton />
      <div className="share-list">
        {SHARE_GROUPS.map((g) => {
          const count = g.sections.reduce((n, section) => n + (own[section]?.length || 0), 0)
          return <Toggle key={g.key} checked={!!share[g.key]} onChange={(on) => setShare(g.key, on)} label={g.label} description={count ? `${count} in your library` : 'None in your library yet'} />
        })}
      </div>
    </>
  )
}
