/**
 * Encounter builder: plan fights against your actual party (or a hypothetical
 * one), see the DMG difficulty live, generate random encounters, and send
 * an encounter to the combat tracker with one click.
 */
import { useMemo, useState } from 'react'
import { Castle, Copy, Dices, Plus, Swords, Trash2, Users, Wand2, ListPlus } from 'lucide-react'
import { generateEncounter } from '../lib/encounterGen'
import { useAsync } from '../lib/hooks'
import { DIFFICULTIES, evaluateEncounter, formatCR } from '../lib/rules'
import { cx, timeAgo, uid } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useMonsterList } from '../state/useMonsters'
import { useUi } from '../state/UiContext'
import { newEncounter, useActions } from '../state/useActions'
import { MonsterPicker, MonsterThumb } from '../components/Pickers'
import StatBlock from '../components/StatBlock'
import { ChipGroup, CRBadge, Drawer, EmptyState, Field, Modal, OpenTarget, PageHeader, Segmented, Stepper } from '../components/ui'
import '../styles/encounters.css'

const DIFFICULTY_LABELS = { trivial: 'Trivial', easy: 'Easy', medium: 'Medium', hard: 'Hard', deadly: 'Deadly' }

/** Character levels the encounter is balanced against. */
export function encounterLevels(encounter, party) {
  const members = party.filter((p) => p.active !== false)
  if (!encounter.customParty && members.length) {
    const chosen = encounter.partyIds ? members.filter((m) => encounter.partyIds.includes(m.id)) : members
    return chosen.map((m) => Number(m.level) || 1)
  }
  const { size = 4, level = 1 } = encounter.customParty || {}
  return Array.from({ length: size }, () => level)
}

export function DifficultyMeter({ evaluation }) {
  const { thresholds, adjustedXp, difficulty } = evaluation
  // Difficulty is still worked out from XP, but milestone campaigns don't see the numbers.
  const useXp = useCampaign().campaign.settings.useXp !== false
  const max = Math.max(thresholds.deadly * 1.35, adjustedXp * 1.05, 1)
  const pct = (v) => `${Math.min(100, (v / max) * 100)}%`
  return (
    <div className="difficulty">
      <div className="difficulty__head">
        <span className={cx('difficulty__label', `is-${difficulty}`)}>{DIFFICULTY_LABELS[difficulty]}</span>
        {useXp && (
          <span className="difficulty__xp">
            <strong>{adjustedXp.toLocaleString()}</strong> adjusted XP
          </span>
        )}
      </div>
      <div className="difficulty__bar">
        <div className="difficulty__zone is-easy" style={{ left: pct(thresholds.easy), width: `calc(${pct(thresholds.medium)} - ${pct(thresholds.easy)})` }} />
        <div className="difficulty__zone is-medium" style={{ left: pct(thresholds.medium), width: `calc(${pct(thresholds.hard)} - ${pct(thresholds.medium)})` }} />
        <div className="difficulty__zone is-hard" style={{ left: pct(thresholds.hard), width: `calc(${pct(thresholds.deadly)} - ${pct(thresholds.hard)})` }} />
        <div className="difficulty__zone is-deadly" style={{ left: pct(thresholds.deadly), right: 0 }} />
        <div className="difficulty__marker" style={{ left: pct(adjustedXp) }} />
      </div>
      <div className="difficulty__ticks">
        {DIFFICULTIES.map((d) => (
          <span key={d} style={{ left: pct(thresholds[d]) }}>
            {DIFFICULTY_LABELS[d]}
            {useXp && <small>{thresholds[d].toLocaleString()}</small>}
          </span>
        ))}
      </div>
    </div>
  )
}

function RandomEncounterModal({ open, onClose, onApply, levels }) {
  const { openDetails } = useUi()
  const { data: monsters } = useMonsterList()
  const [difficulty, setDifficulty] = useState('medium')
  const [types, setTypes] = useState([])
  const [maxDistinct, setMaxDistinct] = useState(2)
  const [preview, setPreview] = useState(null)
  const [failed, setFailed] = useState(false)

  const typeOptions = useMemo(() => [...new Set((monsters || []).map((m) => m.type))].sort(), [monsters])

  const rollIt = () => {
    const result = generateEncounter(monsters, levels, { difficulty, types, maxDistinct })
    setFailed(!result)
    setPreview(result)
  }

  const evaluation = preview && evaluateEncounter(preview.map((g) => ({ xp: g.monster.xp, count: g.count })), levels)

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Random encounter"
      size="md"
      footer={
        <>
          <button className="btn btn--subtle" onClick={rollIt} disabled={!monsters}>
            <Dices size={16} /> {preview ? 'Re-roll' : 'Roll'}
          </button>
          <button
            className="btn btn--primary"
            disabled={!preview}
            onClick={() => {
              onApply(preview)
              setPreview(null)
              onClose()
            }}
          >
            Use these creatures
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="Target difficulty">
          <Segmented value={difficulty} onChange={setDifficulty} options={DIFFICULTIES.map((d) => ({ value: d, label: DIFFICULTY_LABELS[d] }))} label="Difficulty" />
        </Field>
        <Field label="Creature types (optional)">
          <ChipGroup size="sm" options={typeOptions} value={types} onChange={setTypes} />
        </Field>
        <Field label="Different kinds of creature">
          <Stepper value={maxDistinct} onChange={setMaxDistinct} min={1} max={4} />
        </Field>
        <p className="small muted">
          Balanced for {levels.length} character{levels.length === 1 ? '' : 's'} of level {[...new Set(levels)].join('/')}.
        </p>
        {failed && <p className="small" style={{ color: 'var(--crimson-bright)' }}>No creatures fit those constraints. Try other types or a different difficulty.</p>}
        {preview && (
          <div className="random-preview">
            {preview.map((g) => (
              <OpenTarget
                key={g.monster.index}
                onClick={() => openDetails({ type: 'monster', index: g.monster.index, name: g.monster.name })}
                title={`View the ${g.monster.name} stat block`}
              >
                <MonsterThumb monster={g.monster} />
                <span className="grow open-target__title">
                  {g.count}× {g.monster.name}
                </span>
                <CRBadge cr={g.monster.cr} />
              </OpenTarget>
            ))}
            <DifficultyMeter evaluation={evaluation} />
          </div>
        )}
      </div>
    </Modal>
  )
}

export default function Encounters() {
  const { campaign, update } = useCampaign()
  const { toast, confirm } = useUi()
  const { runEncounter } = useActions()
  const [viewing, setViewing] = useState(null)
  const [randomOpen, setRandomOpen] = useState(false)

  const { encounters, party } = campaign
  const useXp = campaign.settings.useXp !== false
  const active = encounters.find((e) => e.id === campaign.activeEncounterId) || encounters[0] || null
  const members = party.filter((p) => p.active !== false)

  const setActive = (id) => update((c) => ({ ...c, activeEncounterId: id }))

  const patchEncounter = (patch) =>
    update((c) => ({
      ...c,
      encounters: c.encounters.map((e) => (e.id === active.id ? { ...e, ...patch, updatedAt: Date.now() } : e)),
    }))

  const createEncounter = () => {
    const created = newEncounter(`Encounter ${encounters.length + 1}`)
    update((c) => ({ ...c, encounters: [created, ...c.encounters], activeEncounterId: created.id }))
  }

  const duplicate = () => {
    const copy = { ...active, id: uid(), name: `${active.name} (copy)`, createdAt: Date.now(), timesRun: 0 }
    update((c) => ({ ...c, encounters: [copy, ...c.encounters], activeEncounterId: copy.id }))
  }

  const remove = async () => {
    const ok = await confirm({ title: 'Delete encounter?', message: `“${active.name}” will be removed. This can’t be undone.`, confirmLabel: 'Delete', tone: 'danger' })
    if (!ok) return
    update((c) => ({ ...c, encounters: c.encounters.filter((e) => e.id !== active.id), activeEncounterId: null }))
  }

  const addMonster = (monster) => {
    const existing = active.monsters.find((m) => m.index === monster.index)
    const monsters = existing
      ? active.monsters.map((m) => (m.index === monster.index ? { ...m, count: m.count + 1 } : m))
      : [...active.monsters, { ...monster, count: 1 }]
    patchEncounter({ monsters })
  }

  const setCount = (index, count) => {
    patchEncounter({ monsters: active.monsters.map((m) => (m.index === index ? { ...m, count } : m)).filter((m) => m.count > 0) })
  }

  const applyRandom = (group) => {
    patchEncounter({ monsters: group.map((g) => ({ ...g.monster, count: g.count })) })
    toast('Random encounter applied', { tone: 'success' })
  }

  const levels = active ? encounterLevels(active, party) : []
  const evaluation = active ? evaluateEncounter(active.monsters, levels) : null

  const start = async (mode) => {
    if (!active.monsters.length) return toast('Add some creatures first', { tone: 'danger' })
    if (
      mode === 'replace' &&
      campaign.combat.active &&
      !(await confirm({
        title: 'Replace the current combat?',
        message: 'A combat is already running. Starting this encounter ends it without logging a summary. To keep it, use “Add to current combat” instead.',
        confirmLabel: 'Replace combat',
        tone: 'danger',
      }))
    )
      return
    runEncounter(active, mode)
  }

  return (
    <div className="encounters">
      <PageHeader
        icon={Castle}
        eyebrow="At the table"
        title="Encounters"
        subtitle="Plan fights against your real party. Difficulty updates as you build, and one click puts everything into the combat tracker."
        actions={
          <button className="btn btn--primary" onClick={createEncounter}>
            <Plus size={17} /> New encounter
          </button>
        }
      />

      {encounters.length === 0 ? (
        <EmptyState
          icon={Castle}
          title="No encounters yet"
          action={
            <button className="btn btn--primary" onClick={createEncounter}>
              <Plus size={17} /> Build your first encounter
            </button>
          }
        >
          Start one here, or use the Encounter button on any stat block to add it to a new or existing encounter.
        </EmptyState>
      ) : (
        <div className="encounters__layout">
          <aside className="encounter-list">
            {encounters.map((e) => {
              const ev = evaluateEncounter(e.monsters, encounterLevels(e, party))
              const total = e.monsters.reduce((s, m) => s + m.count, 0)
              return (
                <button key={e.id} className={cx('encounter-tile', active?.id === e.id && 'is-active')} onClick={() => setActive(e.id)}>
                  <span className="encounter-tile__name">{e.name}</span>
                  <span className="encounter-tile__meta">
                    {total} creature{total === 1 ? '' : 's'} · {timeAgo(e.updatedAt)}
                  </span>
                  <span className={cx('encounter-tile__difficulty', `is-${ev.difficulty}`)}>{DIFFICULTY_LABELS[ev.difficulty]}</span>
                </button>
              )
            })}
          </aside>

          {active && (
            <section className="encounter-editor">
              <div className="card card--pad encounter-editor__head">
                <input className="encounter-editor__name" value={active.name} onChange={(e) => patchEncounter({ name: e.target.value })} aria-label="Encounter name" />
                <div className="row row--wrap">
                  <button className="btn btn--primary btn--lg" onClick={() => start('replace')}>
                    <Swords size={18} /> Run encounter
                  </button>
                  {campaign.combat.active && (
                    <button className="btn btn--subtle btn--lg" onClick={() => start('append')} title="Add these creatures to the fight in progress">
                      <ListPlus size={18} /> Add to current combat
                    </button>
                  )}
                  <div className="grow" />
                  <button className="btn btn--ghost btn--icon" onClick={duplicate} title="Duplicate">
                    <Copy size={17} />
                  </button>
                  <button className="btn btn--ghost btn--icon" onClick={remove} title="Delete">
                    <Trash2 size={17} />
                  </button>
                </div>
                <DifficultyMeter evaluation={evaluation} />
                {/* All XP maths; milestone campaigns see the creature count in the list instead. */}
                {useXp && (
                  <dl className="encounter-stats">
                    <div>
                      <dt>Creatures</dt>
                      <dd>{evaluation.monsterCount}</dd>
                    </div>
                    <div>
                      <dt>Base XP</dt>
                      <dd>{evaluation.baseXp.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Multiplier</dt>
                      <dd>×{evaluation.multiplier}</dd>
                    </div>
                    <div>
                      <dt>XP each</dt>
                      <dd>{evaluation.xpPerPlayer.toLocaleString()}</dd>
                    </div>
                  </dl>
                )}
              </div>

              <div className="encounter-editor__grid">
                <div className="card">
                  <div className="card__header">
                    <h2 className="card__title">
                      <Castle size={18} /> Creatures
                    </h2>
                    <button className="btn btn--gold btn--sm" onClick={() => setRandomOpen(true)}>
                      <Wand2 size={15} /> Random
                    </button>
                  </div>
                  <div className="card__body stack">
                    <MonsterPicker onSelect={addMonster} placeholder="Search stat blocks to add…" />
                    {active.monsters.length === 0 ? (
                      <p className="muted small">No creatures yet. Search above, roll a random encounter, or add from the Stat Blocks page.</p>
                    ) : (
                      <ul className="encounter-monsters">
                        {active.monsters.map((m) => (
                          <li key={m.index}>
                            <OpenTarget onClick={() => setViewing(m)} title={`View the ${m.name} stat block`}>
                              <MonsterThumb monster={m} />
                              <span className="grow">
                                <span className="open-target__title">{m.name}</span>
                                <span className="open-target__meta">
                                  CR {formatCR(m.cr)}
                                  {useXp && ` · ${m.xp.toLocaleString()} XP`} · AC {m.ac} · HP {m.hp}
                                </span>
                              </span>
                            </OpenTarget>
                            <Stepper value={m.count} onChange={(n) => setCount(m.index, n)} min={0} max={40} label={`${m.name} count`} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <div className="stack">
                  <div className="card">
                    <div className="card__header">
                      <h2 className="card__title">
                        <Users size={18} /> Balanced for
                      </h2>
                      {members.length > 0 && (
                        <Segmented
                          size="sm"
                          label="Party source"
                          value={active.customParty ? 'custom' : 'party'}
                          onChange={(v) => patchEncounter({ customParty: v === 'custom' ? { size: members.length || 4, level: members[0]?.level || 1 } : null })}
                          options={[
                            { value: 'party', label: 'Party' },
                            { value: 'custom', label: 'Custom' },
                          ]}
                        />
                      )}
                    </div>
                    <div className="card__body">
                      {!active.customParty && members.length > 0 ? (
                        <ul className="party-checklist">
                          {members.map((m) => {
                            const included = !active.partyIds || active.partyIds.includes(m.id)
                            return (
                              <li key={m.id}>
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={included}
                                    onChange={() => {
                                      const current = active.partyIds || members.map((x) => x.id)
                                      const next = included ? current.filter((id) => id !== m.id) : [...current, m.id]
                                      patchEncounter({ partyIds: next.length === members.length ? null : next })
                                    }}
                                  />
                                  <span className="grow">{m.name}</span>
                                  <span className="badge">Lv {m.level}</span>
                                </label>
                              </li>
                            )
                          })}
                        </ul>
                      ) : (
                        <div className="form-grid">
                          <Field label="Characters">
                            <Stepper
                              value={active.customParty?.size ?? 4}
                              onChange={(size) => patchEncounter({ customParty: { level: 1, ...active.customParty, size } })}
                              min={1}
                              max={10}
                            />
                          </Field>
                          <Field label="Level">
                            <Stepper
                              value={active.customParty?.level ?? 1}
                              onChange={(level) => patchEncounter({ customParty: { size: 4, ...active.customParty, level } })}
                              min={1}
                              max={20}
                            />
                          </Field>
                          {members.length === 0 && <p className="field__hint">Add your party on the Party page to balance against real characters.</p>}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="card">
                    <div className="card__header">
                      <h2 className="card__title">Notes</h2>
                    </div>
                    <div className="card__body">
                      <textarea
                        className="textarea"
                        placeholder="Terrain, tactics, triggers, treasure…"
                        value={active.notes}
                        onChange={(e) => patchEncounter({ notes: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      <RandomEncounterModal open={randomOpen} onClose={() => setRandomOpen(false)} onApply={applyRandom} levels={levels.length ? levels : [1, 1, 1, 1]} />

      <Drawer open={!!viewing} onClose={() => setViewing(null)} title={viewing?.name || ''}>
        {viewing && <StatBlock index={viewing.index} />}
      </Drawer>
    </div>
  )
}
