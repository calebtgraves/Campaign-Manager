/**
 * What a player sees of their campaign (state/usePlay.js usePlayerView): its name and DM, the
 * in-game date and time, the weather where the party is, and, while combat is on, the
 * initiative order (creatures' health as the DM's "Creature HP shown to players" setting says),
 * and the party loot (taking from it needs a PartyLootProvider above). With the campaign's live room
 * (room, from usePlayerView) it shows who's online; in combat, a card asks for the player's
 * initiative while their character has none (it comes from the data, so it's back after a reconnect).
 * Shown beside a character's sheet and on the player's Campaigns page.
 */
import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Crown, Dices, MapPin, Send, Swords, Users } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { useCharacters } from '../state/CharacterContext'
import { OnlineDot } from './LivePresence'
import { formatClock, toGameDate } from '../lib/calendar'
import { formatTemp, weatherAt, weatherSummary } from '../lib/weather'
import { cx, signed } from '../lib/util'
import { useUi } from '../state/UiContext'
import { WeatherIcon } from './Weather'
import { PlayerPartyLoot } from './PartyLoot'
import '../styles/play.css'

const DAY = 24 * 60

const HEALTH_TONE = { Unhurt: 'healthy', Wounded: 'healthy', Bloodied: 'bloodied', 'Near death': 'critical', Down: 'down' }

/**
 * Asks for the player's initiative while their character has none: typed in (physical dice
 * first), or rolled here with the sheet's initiative bonus. Sent to the DM's tracker at once.
 */
function InitiativeCard({ view, reload }) {
  const { roll, toast, history } = useUi()
  const { characters } = useCharacters()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const character = characters.find((c) => view.characterIds.includes(c.id))
  const bonus = Number(character?.summary?.initiative) || 0
  const label = `${character?.name ? `${character.name}’s` : 'Your'} initiative`
  // The result pops up beside the Roll button (with the d20 and the bonus); its "Roll again" fills the box too.
  const lastRoll = useRef(null)
  useEffect(() => {
    const latest = history[0]
    if (lastRoll.current && latest && latest.id !== lastRoll.current && latest.label === label) {
      lastRoll.current = latest.id
      setValue(String(latest.total))
    }
  }, [history, label])
  const send = async (event) => {
    event.preventDefault()
    if (value === '' || busy) return
    setBusy(true)
    try {
      await api.setMyInitiative(view.id, Number(value))
      setValue('')
      await reload?.()
    } catch (error) {
      toast(error.message, { tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="play-init-card" onSubmit={send}>
      <h3 className="play-init-card__title">
        <Swords size={17} aria-hidden="true" /> Roll for initiative
      </h3>
      <span className="muted small">Roll a d20{bonus ? ` and add ${signed(bonus)}` : ''}, then send the total to your DM.</span>
      <div className="play-init-card__row">
        <input className="input play-init-card__input" inputMode="numeric" aria-label="Your initiative" placeholder="–" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d-]/g, '').slice(0, 3))} autoFocus />
        <button type="button" className="btn btn--ghost btn--sm" onClick={(event) => {
          const result = roll(`1d20${bonus ? signed(bonus) : ''}`, label, { anchor: event.currentTarget })
          if (result) {
            lastRoll.current = history[0]?.id ?? 'rolled' // later rolls with this label (Roll again) fill the box
            setValue(String(result.total))
          }
        }} title={`Roll d20${bonus ? signed(bonus) : ''} here`}>
          <Dices size={15} /> Roll
        </button>
        <button type="submit" className="btn btn--gold btn--sm" disabled={value === '' || value === '-' || busy}>
          <Send size={14} /> {busy ? 'Sending…' : 'Send'}
        </button>
      </div>
    </form>
  )
}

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
            {/* Players see their party's initiative, not the creatures' (the server doesn't send it), so creature names start at the left. */}
            {c.kind === 'pc' && (
              <span className="play-init__score" title="Initiative">
                {c.initiative ?? '–'}
              </span>
            )}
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
    </div>
  )
}

/** actions: buttons beside the title (e.g. the sheet's close button). room: the live room (who's online); reload: refetches the view. */
export default function PlayCampaignPanel({ view, room = null, reload = null, title = true, actions = null, loot = true }) {
  const online = new Set((room?.people || []).map((p) => p.userId))
  const askInitiative = view.combat.active && view.combat.combatants.some((c) => c.mine && (c.initiative === null || c.initiative === undefined))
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
              <Crown size={13} aria-hidden="true" /> DM: {view.dmName} {room?.connected && view.dmId && <OnlineDot online={online.has(view.dmId)} name={view.dmName} />}
            </span>
          )}
        </header>
      )}

      <div className="play-panel__facts">
        <span className="play-panel__fact" title="In-game date and time">
          <CalendarDays size={15} aria-hidden="true" />
          {date.day} {date.monthName}, {formatClock(date)}
        </span>
        {view.location && (
          <span className="play-panel__fact" title={`The party is in ${view.location.path}`}>
            <MapPin size={15} aria-hidden="true" />
            <span className="play-panel__place">
              <span>{view.location.name}</span>
              {view.location.path !== view.location.name && <span className="play-panel__place-rest">{view.location.path.slice(view.location.name.length)}</span>}
            </span>
          </span>
        )}
        {now && (
          <span className="play-panel__fact" title="The weather where the party is">
            <WeatherIcon weather={now} size={15} />
            {formatTemp(now.temp ?? (now.high + now.low) / 2, unit)} · {weatherSummary(now)}
          </span>
        )}
      </div>

      {askInitiative && <InitiativeCard view={view} reload={reload} />}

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
                  <strong>
                    {m.name} {room?.connected && m.userId && <OnlineDot online={online.has(m.userId)} name={m.name} />}
                  </strong>
                  <span className="faint small">{[m.level && `Level ${m.level}`, m.race, m.className].filter(Boolean).join(' ')}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      )}

      {loot && <PlayerPartyLoot view={view} />}
    </div>
  )
}
