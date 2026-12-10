/**
 * Campaign dashboard: the in-world date, the state of the party, any combat in
 * progress, recent journal entries, and quick jumps into every tool.
 */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Castle, Coins, Dices, Feather, CalendarDays, Flag, RefreshCw, Shield, Skull, Sparkles, Swords, UserRound, Users, Wand2 } from 'lucide-react'
import { formatClock, formatYear, partOfDay, toGameDate } from '../lib/calendar'
import { healthState } from '../lib/combat'
import { useAsync } from '../lib/hooks'
import { getNpcTables, getTreasureTables } from '../lib/tables'
import { journalTarget } from '../lib/journalLinks'
import { shownEntries } from '../lib/campaignOps'
import { cx, pick, timeAgo } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import { EmptyState, OpenTarget, Ornaments } from '../components/ui'
import '../styles/dashboard.css'

function greeting() {
  const hour = new Date().getHours()
  if (hour < 5) return 'Burning the midnight oil'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

function Inspiration() {
  const { data: npc } = useAsync(getNpcTables, [])
  const { data: treasure } = useAsync(getTreasureTables, [])
  const [seed, setSeed] = useState(0)
  const idea = useMemo(() => {
    if (!npc || !treasure) return null
    return { hook: pick(npc.hooks), trinket: pick(treasure.trinkets) }
    // `seed` forces a new pick when the button is pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [npc, treasure, seed])

  return (
    <section className="card dash-card dash-inspiration">
      <header className="card__header">
        <h2 className="card__title">
          <Wand2 size={18} /> Spark of inspiration
        </h2>
        <button className="btn btn--ghost btn--icon btn--sm" onClick={() => setSeed((s) => s + 1)} title="New idea">
          <RefreshCw size={15} />
        </button>
      </header>
      <div className="card__body">
        {idea ? (
          <>
            <p className="dash-inspiration__hook">{idea.hook}</p>
            <p className="dash-inspiration__trinket">
              <Sparkles size={14} /> <span>Odd trinket: {idea.trinket}</span>
            </p>
          </>
        ) : (
          <p className="muted small">Gathering ideas…</p>
        )}
      </div>
    </section>
  )
}

export default function Dashboard() {
  const { campaign } = useCampaign()
  const { setTrayOpen, openDetails } = useUi()
  const navigate = useNavigate()
  const { calendar, party, combat, journal, encounters, npcs } = campaign
  const date = toGameDate(calendar.now, calendar.config)
  const current = combat.combatants.find((c) => c.id === combat.turnId)
  const activeParty = party.filter((p) => p.active !== false)

  const quick = [
    { label: 'Build an encounter', icon: Castle, to: '/encounters', hint: `${encounters.length} planned` },
    { label: 'Roll an NPC', icon: UserRound, to: '/npcs', hint: `${npcs.length} in roster` },
    { label: 'Generate loot', icon: Coins, to: '/loot', hint: `${campaign.loot.piles.length} piles saved` },
    { label: 'Browse stat blocks', icon: Skull, to: '/stat-blocks', hint: '334 SRD monsters & NPCs' },
    { label: 'Find an item', icon: Shield, to: '/items', hint: 'Gear & magic items' },
  ]

  return (
    <div className="dashboard">
      <section className="dash-hero card theme-dark-island">
        <Ornaments />
        <div className="dash-hero__text">
          <p className="eyebrow">
            {greeting()}, Dungeon Master · {journal.session ? `Session ${journal.session}` : 'No sessions yet'}
          </p>
          <h1 className="dash-hero__title">{campaign.name}</h1>
          <p className="dash-hero__date">
            <CalendarDays size={16} /> {date.weekday}, {date.day} {date.monthName}, {formatYear(date.year, calendar.config)}
            <span className="dash-hero__time">
              {formatClock(date)} · {partOfDay(date.hour)}
            </span>
          </p>
        </div>
        <div className="dash-hero__actions">
          <button className="btn btn--primary btn--lg" onClick={() => navigate('/combat')}>
            <Swords size={18} /> {combat.active ? 'Return to combat' : 'Start combat'}
          </button>
          <button className="btn btn--gold btn--lg" onClick={() => setTrayOpen(true)}>
            <Dices size={18} /> Dice
          </button>
          <button className="btn btn--subtle btn--lg" onClick={() => navigate('/journal')}>
            <Feather size={18} /> Journal
          </button>
        </div>
      </section>

      <div className="dash-grid">
        <section className={cx('card dash-card dash-combat', combat.active && 'is-live')}>
          <header className="card__header">
            <h2 className="card__title">
              <Swords size={18} /> Combat
            </h2>
            {combat.active && <span className="badge badge--red">Round {combat.round || 'setup'}</span>}
          </header>
          <div className="card__body">
            {combat.active ? (
              <>
                <p className="dash-combat__name">{combat.name}</p>
                {current && (
                  <p className="muted small">
                    It’s <strong className="gold">{current.name}</strong>’s turn.
                  </p>
                )}
                <ul className="dash-mini-list">
                  {combat.combatants.slice(0, 6).map((c) => (
                    <li key={c.id} className={cx(c.id === combat.turnId && 'is-turn', c.defeated && 'is-defeated')}>
                      <span className="mono faint">{c.initiative ?? '—'}</span>
                      {c.monsterIndex ? (
                        <OpenTarget onClick={() => openDetails({ type: 'monster', index: c.monsterIndex, name: c.name })} title={`View the ${c.name} stat block`}>
                          <span className="grow open-target__title">{c.name}</span>
                        </OpenTarget>
                      ) : (
                        <span className="grow">{c.name}</span>
                      )}
                      {c.hp !== null && (
                        <span className="dash-mini-hp">
                          <span className={`hp--${healthState(c)}`} style={{ width: `${c.maxHp ? (c.hp / c.maxHp) * 100 : 0}%` }} />
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                <button className="btn btn--subtle btn--block" onClick={() => navigate('/combat')}>
                  Continue the fight <ArrowRight size={16} />
                </button>
              </>
            ) : (
              <div className="dash-empty">
                <p className="muted small">No battle in progress.</p>
                <button className="btn btn--subtle btn--sm" onClick={() => navigate('/encounters')}>
                  Plan an encounter
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="card dash-card">
          <header className="card__header">
            <h2 className="card__title">
              <Users size={18} /> The party
            </h2>
            <button className="btn btn--ghost btn--sm" onClick={() => navigate('/party')}>
              Manage
            </button>
          </header>
          <div className="card__body">
            {activeParty.length === 0 ? (
              <div className="dash-empty">
                <p className="muted small">No adventurers yet.</p>
                <button className="btn btn--subtle btn--sm" onClick={() => navigate('/party')}>
                  Add characters
                </button>
              </div>
            ) : (
              <ul className="dash-party">
                {activeParty.map((m) => (
                  <li key={m.id}>
                    <div className="grow">
                      <strong>{m.name}</strong>
                      <span className="faint small">
                        Lv {m.level} {m.className}
                      </span>
                    </div>
                    {m.tracking === 'app' ? (
                      <div className="dash-party__hp">
                        <span className="small mono">
                          {m.hp}/{m.maxHp}
                        </span>
                        <span className="dash-mini-hp">
                          <span
                            className={`hp--${m.hp === 0 ? 'down' : m.hp / m.maxHp <= 0.25 ? 'critical' : m.hp / m.maxHp <= 0.5 ? 'bloodied' : 'healthy'}`}
                            style={{ width: `${(m.hp / m.maxHp) * 100}%` }}
                          />
                        </span>
                      </div>
                    ) : (
                      <span className="badge">Player-tracked</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <Inspiration />

        <section className="card dash-card dash-journal">
          <header className="card__header">
            <h2 className="card__title">
              <Feather size={18} /> Recent events
            </h2>
            <button className="btn btn--ghost btn--sm" onClick={() => navigate('/journal')}>
              Open journal
            </button>
          </header>
          <div className="card__body">
            {shownEntries(journal).length === 0 ? (
              <EmptyState icon={Flag} title="The story begins">
                Start a session in the journal — combat, loot and NPCs will be logged automatically.
              </EmptyState>
            ) : (
              <ul className="dash-events">
                {shownEntries(journal).slice(0, 6).map((e) => {
                  const target = journalTarget(e, campaign)
                  const text = (
                    <span className="grow">
                      <span className="open-target__title dash-events__title">{e.title}</span>
                      {e.body && <span className="muted small dash-events__body">{e.body}</span>}
                    </span>
                  )
                  return (
                    <li key={e.id}>
                      <span className={cx('dash-events__dot', `is-${e.type}`)} />
                      {target ? (
                        <OpenTarget className="open-target--wrap" onClick={() => openDetails(target)} title={`View ${target.name}`}>
                          {text}
                        </OpenTarget>
                      ) : (
                        <div className="grow dash-events__static">{text}</div>
                      )}
                      <span className="faint small">{timeAgo(e.realTime)}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </section>

        <section className="dash-quick">
          {quick.map(({ label, icon: Icon, to, hint }) => (
            <button key={to} className="quick-tile card card--interactive" onClick={() => navigate(to)}>
              <span className="quick-tile__icon">
                <Icon size={20} />
              </span>
              <span className="quick-tile__label">{label}</span>
              <span className="quick-tile__hint">{hint}</span>
              <ArrowRight size={16} className="quick-tile__arrow" />
            </button>
          ))}
        </section>
      </div>
    </div>
  )
}
