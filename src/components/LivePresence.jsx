/**
 * Who has a campaign open right now (its live room, worker/live): a green dot beside a name,
 * and the DM's top-bar pill counting the players at the table.
 */
import { useNavigate } from 'react-router-dom'
import { cx } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'

/** A small dot: green when online. */
export function OnlineDot({ online, name }) {
  return <span className={cx('online-dot', online && 'is-online')} title={`${name || 'They'} ${online ? 'has the campaign open' : 'isn’t online'}`} aria-label={online ? 'Online' : 'Offline'} role="img" />
}

/** The DM's top bar: how many of the players who joined have the campaign open. Hidden with no linked players. */
export function PlayersOnlinePill() {
  const { campaign, room } = useCampaign()
  const navigate = useNavigate()
  const linked = campaign.party.filter((m) => m.tracking === 'linked' && m.active !== false)
  if (!linked.length) return null
  const online = new Set(room.people.map((p) => p.userId))
  const here = linked.filter((m) => online.has(m.userId))
  const names = here.map((m) => m.name)
  return (
    <button
      type="button"
      className={cx('online-pill', here.length > 0 && 'is-online', !room.connected && 'is-offline')}
      onClick={() => navigate('/party')}
      title={room.connected ? (names.length ? `Online: ${names.join(', ')}` : 'No players have the campaign open') : 'Live updates are reconnecting'}
    >
      <span className="online-dot is-online" aria-hidden="true" />
      {here.length}/{linked.length}
      <span className="online-pill__word">online</span>
    </button>
  )
}
