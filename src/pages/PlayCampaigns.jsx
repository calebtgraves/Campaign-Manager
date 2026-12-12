/**
 * The campaigns a player plays in (player side, /play/campaigns): each with what the table
 * knows (date, weather, the party or initiative order) and the character they bring, plus
 * joining another with a DM's invite code, and leaving.
 */
import { Link, useNavigate } from 'react-router-dom'
import { Compass, LogOut, Plus } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { useCharacters } from '../state/CharacterContext'
import { usePlayerCampaigns, usePlayerView } from '../state/usePlay'
import { useUi } from '../state/UiContext'
import { EmptyState, ErrorState, LoadingState, PageHeader } from '../components/ui'
import PlayCampaignPanel from '../components/PlayCampaignPanel'
import { PartyLootProvider } from '../components/PartyLoot'
import '../styles/play.css'

function CampaignCard({ campaign, onLeave }) {
  const { view, status, reload, room } = usePlayerView(campaign.id)
  const { characters } = useCharacters()
  const mine = characters.filter((c) => campaign.characterIds.includes(c.id))
  return (
    <article className="play-campaign card card--pad">
      {view ? (
        <PartyLootProvider view={view} reload={reload}>
          <PlayCampaignPanel view={view} room={room} reload={reload} />
        </PartyLootProvider>
      ) : (
        <h2 className="play-panel__title">{campaign.name}</h2>
      )}
      {status === 'error' && <p className="faint small">Couldn’t load the campaign just now.</p>}
      <div className="play-campaign__character">
        <span className="small">
          {mine.length ? (
            <>
              Playing <Link to={`/play/characters/${mine[0].id}`}>{mine[0].name}</Link>
            </>
          ) : (
            <span className="faint">No character here</span>
          )}
        </span>
        <button className="btn btn--ghost btn--sm" onClick={() => onLeave(campaign)}>
          <LogOut size={14} /> Leave
        </button>
      </div>
    </article>
  )
}

export default function PlayCampaigns() {
  const { campaigns, status, error, reload } = usePlayerCampaigns()
  const { refresh } = useCharacters()
  const { promptText, confirm, toast } = useUi()
  const navigate = useNavigate()

  const join = async () => {
    const code = await promptText({
      title: 'Join a campaign',
      message: 'Type the invite code your DM gave you. (An invite link opens this for you.)',
      label: 'Invite code',
      placeholder: 'e.g. ABCD-EFGH',
      confirmLabel: 'Continue',
    })
    const clean = code?.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (clean) navigate(`/play/join/${clean}`)
  }

  const leave = async (campaign) => {
    const ok = await confirm({
      title: `Leave “${campaign.name}”?`,
      message: 'Your character stays yours, with everything on their sheet; they just stop playing in this campaign. You can join again with an invite.',
      confirmLabel: 'Leave campaign',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await api.leaveCampaign(campaign.id)
      toast(`You left “${campaign.name}”`)
      reload()
      refresh()
    } catch (e) {
      toast(`Couldn’t leave: ${e.message}`, { tone: 'danger' })
    }
  }

  const joinButton = (
    <button className="btn btn--primary" onClick={join}>
      <Plus size={16} /> Join a campaign
    </button>
  )

  return (
    <div className="characters">
      <PageHeader
        icon={Compass}
        eyebrow="Your table"
        title="Campaigns"
        subtitle="The games you play in. Your DM sends an invite link or code; you join with one of your characters."
        actions={campaigns.length > 0 && joinButton}
      />
      {status === 'loading' && <LoadingState label="Finding your campaigns…" />}
      {status === 'error' && <ErrorState error={error} onRetry={reload} />}
      {status === 'ready' && campaigns.length === 0 && (
        <EmptyState icon={Compass} title="Not in a campaign yet" action={joinButton}>
          Ask your DM for an invite. Open their link, or type the code here, then choose the character you’re bringing.
        </EmptyState>
      )}
      {status === 'ready' && campaigns.length > 0 && (
        <div className="play-campaigns">
          {campaigns.map((c) => (
            <CampaignCard key={c.id} campaign={c} onLeave={leave} />
          ))}
        </div>
      )}
    </div>
  )
}
