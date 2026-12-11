/**
 * What a player sees of their campaign (state/usePlay.js usePlayerView): its name and DM, the
 * in-game date and time, the weather where the party is, and, while combat is on, the
 * initiative order (creatures' health as the DM's "Creature HP shown to players" setting says).
 * Shown beside a character's sheet and on the player's Campaigns page.
 */
import { CalendarDays, Crown, Swords, Users } from 'lucide-react'
import { formatClock, toGameDate } from '../lib/calendar'
import { formatTemp, weatherAt, weatherSummary } from '../lib/weather'
import { cx } from '../lib/util'
import { useUi } from '../state/UiContext'
import { WeatherIcon } from './Weather'
import '../styles/play.css'

const DAY = 24 * 60

const HEALTH_TONE = { Unhurt: 'healthy', Wounded: 'healthy', Bloodied: 'bloodied', 'Near death': 'critical', Down: 'down' }

function Initiative({ combat, hpView }) {
  const { openDetails } = useUi()
  return (
    <div className="play-panel__combat">
      <h3 className="play-panel__heading">
        <Swords size={15} aria-hidden="true" /> {combat.round > 0 ? `Combat · round ${combat.round}` : 'Rolling initiative'}
      </h3>
      <ol className="play-init">
        {combat.combatants.map((c) => (
          <li key={c.id} className={cx('play-init__row', c.id === combat.turnId && 'is-turn', c.mine && 'is-mine', c.defeated && 'is-down')}>
            <span className="play-init__score" title="Initiative">
              {c.initiative ?? '–'}
            </span>
            <span className="play-init__main">
              <span className="play-init__name">
                {c.name}
                {c.mine && <span className="play-init__you">you</span>}
              </span>
              {(c.conditions.length > 0 || c.concentrating) && (
                <span className="play-init__conditions">
                  {c.concentrating && (
                    <button type="button" className="chip chip--sm" onClick={() => openDetails({ type: 'condition', index: 'concentrating', name: 'Concentration' })}>
                      Concentrating
                    </button>
                  )}
                  {c.conditions.map((x) => (
                    <button type="button" key={x.index} className="chip chip--sm" onClick={() => openDetails({ type: 'condition', index: x.index, name: x.name })}>
                      {x.name}
                    </button>
                  ))}
                </span>
              )}
            </span>
            {c.kind === 'creature' && hpView === 'condition' && c.health && <span className={cx('play-init__health', `is-${HEALTH_TONE[c.health]}`)}>{c.health}</span>}
            {c.kind === 'creature' && hpView === 'exact' && c.hp !== undefined && (
              <span className="play-init__health">
                {c.hp}/{c.maxHp}
                {c.tempHp > 0 && <small> +{c.tempHp}</small>}
              </span>
            )}
          </li>
        ))}
      </ol>
      {combat.combatants.some((c) => c.mine && c.initiative === null) && <p className="faint small">Roll initiative and tell your DM.</p>}
    </div>
  )
}

/** actions: buttons beside the title (e.g. the sheet's close button). */
export default function PlayCampaignPanel({ view, title = true, actions = null }) {
  const date = toGameDate(view.calendar.now, view.calendar.config)
  const hour = Math.floor((view.calendar.now % DAY) / 60)
  const now = view.weather ? weatherAt(view.weather, hour) : null
  const unit = view.settings.temperatureUnit

  return (
    <div className="play-panel">
      {title && (
        <header className="play-panel__header">
          <div className="play-panel__title-row">
            <h2 className="play-panel__title">{view.name}</h2>
            {actions}
          </div>
          {view.dmName && (
            <span className="muted small">
              <Crown size={13} aria-hidden="true" /> DM: {view.dmName}
            </span>
          )}
        </header>
      )}

      <div className="play-panel__facts">
        <span className="play-panel__fact" title="In-game date and time">
          <CalendarDays size={15} aria-hidden="true" />
          {date.day} {date.monthName}, {formatClock(date)}
        </span>
        {now && (
          <span className="play-panel__fact" title="The weather where the party is">
            <WeatherIcon weather={now} size={15} />
            {formatTemp(now.temp ?? (now.high + now.low) / 2, unit)} · {weatherSummary(now)}
          </span>
        )}
      </div>

      {view.combat.active ? (
        <Initiative combat={view.combat} hpView={view.settings.playerHpView} />
      ) : (
        view.party.length > 0 && (
          <div>
            <h3 className="play-panel__heading">
              <Users size={15} aria-hidden="true" /> The party
            </h3>
            <ul className="play-party">
              {view.party.map((m) => (
                <li key={m.id} className={cx(m.mine && 'is-mine')}>
                  <strong>{m.name}</strong>
                  <span className="faint small">{[m.level && `Level ${m.level}`, m.race, m.className].filter(Boolean).join(' ')}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      )}
    </div>
  )
}
