/**
 * Party panel. Each character chooses how they're tracked:
 *  - "app": the DM tracks AC, HP, passives, etc. here (and in combat), or
 *  - "player": the player uses a physical sheet or another app, so the Codex
 *    only keeps what the DM needs (name, level). Players always roll their own initiative.
 *  - "linked": the player joined the campaign with a character from the Player side; its
 *    name, level and numbers come from their sheet (lib/party.js) and only the player changes
 *    them. Removing one removes the player from the campaign. A member whose character left
 *    becomes "player" with `left: true`.
 */
import { useMemo, useState } from 'react'
import { BedDouble, Coffee, Eye, Footprints, Heart, Link2, Minus, Pencil, Plus, Search, Shield, Star, Trash2, Users, Brain, NotebookPen, UserCheck, UserPlus } from 'lucide-react'
import { getCharacterOptions } from '../lib/api'
import { removePlayer, setLinkedInspiration } from '../lib/campaignApi'
import { useAsync } from '../lib/hooks'
import { clamp, cx, uid } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import { useActions } from '../state/useActions'
import { OnlineDot } from '../components/LivePresence'
import ComboField from '../components/ComboField'
import InviteControls from '../components/InviteControls'
import { EmptyState, Field, Modal, PageHeader, Segmented, Toggle } from '../components/ui'
import '../styles/party.css'

const CLASS_COLORS = {
  Barbarian: '#e2525a',
  Bard: '#d77fd0',
  Cleric: '#f2cf72',
  Druid: '#6fbf73',
  Fighter: '#c98a4b',
  Monk: '#6fc3c9',
  Paladin: '#f5e0a0',
  Ranger: '#7fae5c',
  Rogue: '#9a9aa8',
  Sorcerer: '#e8875a',
  Warlock: '#a77ae8',
  Wizard: '#6fa8e6',
}

function blankMember() {
  return {
    id: uid(),
    name: '',
    playerName: '',
    race: '',
    className: '',
    level: 1,
    tracking: 'player',
    ac: 12,
    maxHp: 10,
    hp: 10,
    speed: 30,
    passivePerception: 10,
    passiveInsight: 10,
    passiveInvestigation: 10,
    spellDc: '',
    languages: 'Common',
    notes: '',
    inspiration: false,
    active: true,
  }
}

function initials(name) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('') || '?'
  )
}

/** A linked member's edit dialog: everything but the DM's notes comes from the player's sheet. */
function LinkedMemberModal({ member, onClose, onSave }) {
  const [notes, setNotes] = useState(member.notes || '')
  const submit = (e) => {
    e.preventDefault()
    onSave({ ...member, notes })
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${member.name}`}
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={submit}>
            Save
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={submit}>
        <div className="link-teaser">
          <UserCheck size={16} />
          <span>
            <strong>Played by {member.playerName || 'a player'}</strong>: their name, level, AC, hit points and passives come from their own sheet in the Codex, and update as they play.
          </span>
        </div>
        <Field label="DM notes">
          <textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Backstory hooks, secrets, things to remember…" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

function MemberModal({ open, member, onClose, onSave }) {
  const [form, setForm] = useState(member)
  const { data: options } = useAsync(getCharacterOptions, [])
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const tracked = form.tracking === 'app'

  const submit = (e) => {
    e.preventDefault()
    if (!form.name.trim()) return
    const maxHp = Number(form.maxHp) || 1
    onSave({
      ...form,
      name: form.name.trim(),
      level: clamp(Number(form.level) || 1, 1, 20),
      maxHp,
      hp: clamp(Number(form.hp ?? maxHp), 0, maxHp),
      ac: Number(form.ac) || 10,
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={member.name ? `Edit ${member.name}` : 'Add a character'}
      size="lg"
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={submit}>
            Save character
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Character name">
            <input className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Elowen Brightwater" />
          </Field>
          <Field label="Player">
            <input className="input" value={form.playerName} onChange={(e) => set({ playerName: e.target.value })} placeholder="Who plays them?" />
          </Field>
        </div>
        <div className="form-grid">
          {/* Same dropdowns as the NPC generator: SRD options, or "Custom…" to type anything. */}
          <Field label="Race">
            <ComboField variant="field" label="Race" value={form.race} onChange={(race) => set({ race })} groups={[{ options: (options?.races || []).map((r) => r.name) }]} />
          </Field>
          <Field label="Class">
            <ComboField
              variant="field"
              label="Class"
              value={form.className}
              onChange={(className) => set({ className })}
              groups={[{ options: (options?.classes || []).map((c) => c.name) }]}
            />
          </Field>
          <Field label="Level">
            <input className="input" type="number" min="1" max="20" value={form.level} onChange={(e) => set({ level: e.target.value })} />
          </Field>
          <Field label="Armor class">
            <input className="input" type="number" value={form.ac} onChange={(e) => set({ ac: e.target.value })} />
          </Field>
        </div>

        <Field label="How is this character tracked?">
          <Segmented
            value={form.tracking}
            onChange={(tracking) => set({ tracking })}
            label="Tracking"
            options={[
              { value: 'player', label: 'Player tracks it', icon: Users },
              { value: 'app', label: 'Track in the Codex', icon: NotebookPen },
            ]}
          />
          <span className="field__hint">
            {tracked
              ? 'For characters you run yourself, like a DM-run party member, a sidekick, or an absent player’s character. You keep their HP and passives here and in combat.'
              : 'Great for physical sheets or other apps — the Codex only keeps what you need for initiative, AC and encounter balance.'}
          </span>
        </Field>

        {tracked && (
          <>
            <div className="form-grid">
              <Field label="Max HP">
                <input className="input" type="number" value={form.maxHp} onChange={(e) => set({ maxHp: e.target.value, hp: e.target.value })} />
              </Field>
              <Field label="Speed">
                <input className="input" type="number" value={form.speed} onChange={(e) => set({ speed: e.target.value })} />
              </Field>
              <Field label="Spell save DC">
                <input className="input" type="number" value={form.spellDc} onChange={(e) => set({ spellDc: e.target.value })} placeholder="—" />
              </Field>
            </div>
            <div className="form-grid">
              <Field label="Passive Perception">
                <input className="input" type="number" value={form.passivePerception} onChange={(e) => set({ passivePerception: e.target.value })} />
              </Field>
              <Field label="Passive Insight">
                <input className="input" type="number" value={form.passiveInsight} onChange={(e) => set({ passiveInsight: e.target.value })} />
              </Field>
              <Field label="Passive Investigation">
                <input className="input" type="number" value={form.passiveInvestigation} onChange={(e) => set({ passiveInvestigation: e.target.value })} />
              </Field>
            </div>
            <Field label="Languages">
              <input className="input" value={form.languages} onChange={(e) => set({ languages: e.target.value })} />
            </Field>
          </>
        )}

        <Field label="DM notes">
          <textarea className="textarea" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Backstory hooks, secrets, things to remember…" />
        </Field>

        <div className="link-teaser">
          <Link2 size={16} />
          <span>
            <strong>Playing in the Codex?</strong> Players can join with their own character from an invite in Campaign settings; it shows up here with numbers from their sheet.
          </span>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

function HpControl({ member, onChange, readOnly }) {
  const [amount, setAmount] = useState('')
  const value = Number(amount) || 0
  const pct = member.maxHp ? (member.hp / member.maxHp) * 100 : 0
  const state = member.hp === 0 ? 'down' : pct <= 25 ? 'critical' : pct <= 50 ? 'bloodied' : 'healthy'
  return (
    <div className="hp-control">
      <div className="hp-control__numbers">
        <Heart size={15} />
        <strong>{member.hp}</strong>
        <span>/ {member.maxHp}</span>
      </div>
      <div className="hp-bar">
        <div className={cx('hp-bar__fill', `hp--${state}`)} style={{ width: `${pct}%` }} />
      </div>
      {readOnly ? (
        <span className="faint small">From their sheet</span>
      ) : (
      <div className="hp-control__adjust">
        <button className="btn btn--ghost btn--icon btn--sm" onClick={() => value && onChange(clamp(member.hp - value, 0, member.maxHp))} title="Damage" aria-label="Damage">
          <Minus size={14} />
        </button>
        <input
          className="input input--number"
          type="number"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0"
          aria-label={`HP change for ${member.name}`}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && value) {
              onChange(clamp(member.hp - value, 0, member.maxHp))
              setAmount('')
            }
          }}
        />
        <button className="btn btn--ghost btn--icon btn--sm" onClick={() => value && onChange(clamp(member.hp + value, 0, member.maxHp))} title="Heal" aria-label="Heal">
          <Plus size={14} />
        </button>
      </div>
      )}
    </div>
  )
}

export default function Party() {
  const { campaign, campaigns, update, addLog, advanceTime, refresh, room, takeLinkedCharacters } = useCampaign()
  const isOwner = campaigns.find((c) => c.id === campaign.id)?.role === 'owner'
  const { toast, confirm } = useUi()
  const [editing, setEditing] = useState(null)
  const { party } = campaign

  const save = (member) => {
    update((c) => ({
      ...c,
      party: c.party.some((m) => m.id === member.id) ? c.party.map((m) => (m.id === member.id ? member : m)) : [...c.party, member],
    }))
    setEditing(null)
  }

  const patch = (id, changes) => update((c) => ({ ...c, party: c.party.map((m) => (m.id === id ? { ...m, ...changes } : m)) }))

  // A linked character's inspiration is on the player's sheet: granting it goes to the character.
  const toggleInspiration = async (m) => {
    if (m.tracking !== 'linked' || !m.characterId) return patch(m.id, { inspiration: !m.inspiration })
    try {
      const { character } = await setLinkedInspiration(campaign.id, m.characterId, !m.inspiration)
      takeLinkedCharacters([character])
    } catch (error) {
      toast(`Couldn’t change ${m.name}’s inspiration: ${error.message}`, { tone: 'danger' })
    }
  }

  const remove = async (member) => {
    if (member.tracking === 'linked') {
      const ok = await confirm({
        title: `Remove ${member.playerName || 'this player'} from the campaign?`,
        message: `${member.name} is played by ${member.playerName || 'a player'} from their own sheet. Removing them takes ${member.playerName || 'the player'} out of “${campaign.name}”; ${member.name} stays here as a player-tracked character you can delete. They can join again with an invite.`,
        confirmLabel: 'Remove player',
        tone: 'danger',
      })
      if (!ok) return
      try {
        await removePlayer(campaign.id, member.userId)
        toast(`${member.playerName || 'The player'} was removed from the campaign`)
        refresh()
      } catch (error) {
        toast(`Couldn’t remove them: ${error.message}`, { tone: 'danger' })
      }
      return
    }
    const ok = await confirm({
      title: 'Remove character?',
      message: `${member.name} will be removed from the party. To keep them but skip a session, use the “At the table” switch instead.`,
      confirmLabel: 'Remove',
      tone: 'danger',
    })
    if (ok) update((c) => ({ ...c, party: c.party.filter((m) => m.id !== member.id) }))
  }

  const { rest } = useActions()

  const active = party.filter((m) => m.active !== false)
  const tracked = active.filter((m) => m.tracking === 'app' || m.tracking === 'linked')
  const avgLevel = active.length ? (active.reduce((s, m) => s + Number(m.level), 0) / active.length).toFixed(1).replace('.0', '') : '—'

  const passives = useMemo(
    () =>
      [
        ['passivePerception', 'Perception', Eye],
        ['passiveInsight', 'Insight', Brain],
        ['passiveInvestigation', 'Investigation', Search],
      ].map(([key, label, icon]) => ({
        key,
        label,
        icon,
        members: tracked.map((m) => ({ name: m.name, value: Number(m[key]) || 0 })).sort((a, b) => b.value - a.value),
      })),
    [tracked],
  )

  return (
    <div className="party">
      <PageHeader
        icon={Users}
        eyebrow="Your world"
        title="Party"
        subtitle="Your adventurers at a glance. Track sheets here, or let players keep their own — it’s per character."
        actions={
          <>
            {party.length > 0 && (
              <>
                <button className="btn btn--subtle" onClick={() => rest('short')}>
                  <Coffee size={16} /> Short rest
                </button>
                <button className="btn btn--subtle" onClick={() => rest('long')}>
                  <BedDouble size={16} /> Long rest
                </button>
              </>
            )}
            <button className="btn btn--primary" onClick={() => setEditing(blankMember())}>
              <Plus size={17} /> Add character
            </button>
          </>
        }
      />

      {isOwner && (
        <section className="card card--pad party-invite">
          <h2 className="card__title">
            <UserPlus size={18} /> Invite players
          </h2>
          <p className="muted small">Players open the link, or type the code on the Player side, and join with their own character. They show up here.</p>
          <InviteControls inline />
        </section>
      )}

      {party.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Gather your party"
          action={
            <button className="btn btn--primary" onClick={() => setEditing(blankMember())}>
              <Plus size={17} /> Add the first character
            </button>
          }
        >
          Add each player’s character. Their levels power the encounter builder, and they join combat with one click.
        </EmptyState>
      ) : (
        <>
          <div className="party-summary">
            <div className="party-summary__stat">
              <span>Adventurers</span>
              <strong>{active.length}</strong>
            </div>
            <div className="party-summary__stat">
              <span>Average level</span>
              <strong>{avgLevel}</strong>
            </div>
            {passives.map((p) => {
              const Icon = p.icon
              return (
                <div key={p.key} className="party-summary__passive">
                  <span>
                    <Icon size={14} /> Passive {p.label}
                  </span>
                  <div className="passive-lineup">
                    {p.members.length === 0 && <span className="faint small">No tracked characters</span>}
                    {p.members.map((m) => (
                      <span key={m.name} className="passive-lineup__item" title={m.name}>
                        <strong>{m.value}</strong> {m.name.split(' ')[0]}
                      </span>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="party-grid">
            {party.map((m) => {
              const color = CLASS_COLORS[m.className] || 'var(--gold)'
              const isLinked = m.tracking === 'linked'
              const isTracked = m.tracking === 'app' || (isLinked && m.maxHp)
              return (
                <article key={m.id} className={cx('member-card card', m.active === false && 'is-away')} style={{ '--class-color': color }}>
                  <header className="member-card__header">
                    <div className="member-card__avatar">{initials(m.name)}</div>
                    <div className="grow">
                      <h3>
                        {m.name} {m.tracking === 'linked' && room.connected && <OnlineDot online={room.people.some((p) => p.userId === m.userId)} name={m.name} />}
                      </h3>
                      <p className="muted small">
                        Level {m.level} {m.race} {m.className}
                        {m.playerName && <span className="faint"> · {m.playerName}</span>}
                      </p>
                    </div>
                    <button
                      className={cx('inspiration', m.inspiration && 'is-on')}
                      onClick={() => toggleInspiration(m)}
                      title={m.inspiration ? 'Has inspiration' : 'Grant inspiration'}
                      aria-pressed={m.inspiration}
                    >
                      <Star size={16} />
                    </button>
                  </header>

                  <div className="member-card__stats">
                    <div className="member-stat member-stat--ac" title="Armor Class">
                      <Shield size={15} />
                      <strong>{m.ac || '—'}</strong>
                      <span>AC</span>
                    </div>
                    {isTracked ? (
                      <>
                        <HpControl member={m} onChange={(hp) => patch(m.id, { hp })} readOnly={isLinked} />
                        <div className="member-card__minis">
                          <span title="Speed">
                            <Footprints size={13} /> {m.speed} ft
                          </span>
                          <span title="Passive Perception">
                            <Eye size={13} /> {m.passivePerception}
                          </span>
                          {m.spellDc && <span title="Spell save DC">DC {m.spellDc}</span>}
                        </div>
                      </>
                    ) : isLinked ? (
                      <div className="member-card__external">
                        <UserCheck size={16} />
                        <span>
                          Played in the Codex
                          <small>AC and hit points show once their sheet is built</small>
                        </span>
                      </div>
                    ) : (
                      <div className="member-card__external">
                        <Users size={16} />
                        <span>
                          Player-tracked
                          <small>{m.left ? 'Left the campaign: this is their last known sheet' : 'Uses their own sheet or app'}</small>
                        </span>
                      </div>
                    )}
                  </div>

                  {m.notes && <p className="member-card__notes">{m.notes}</p>}

                  <footer className="member-card__footer">
                    <Toggle checked={m.active !== false} onChange={(v) => patch(m.id, { active: v })} label={m.active !== false ? 'At the table' : 'Sitting out'} />
                    <div className="row">
                      <button className="btn btn--ghost btn--icon btn--sm" onClick={() => setEditing(m)} title="Edit">
                        <Pencil size={15} />
                      </button>
                      <button className="btn btn--ghost btn--icon btn--sm" onClick={() => remove(m)} title="Remove">
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </footer>
                </article>
              )
            })}
          </div>
        </>
      )}

      {editing && editing.tracking === 'linked' && <LinkedMemberModal member={editing} onClose={() => setEditing(null)} onSave={save} />}
      {editing && editing.tracking !== 'linked' && <MemberModal open member={editing} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  )
}
