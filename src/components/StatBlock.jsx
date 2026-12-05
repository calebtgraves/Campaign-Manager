/**
 * Full monster stat block: fetched from the REST API by index, looked up in the
 * DM's homebrew library for "hb-" indexes, or rendered straight from a `monster`
 * object (the homebrew editor's live preview).
 */
import { getMonster, imageUrl } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { ABILITIES, formatCR } from '../lib/rules'
import { abilityMod, signed } from '../lib/util'
import { ErrorState, LoadingState } from './ui'
import { useLibrary } from '../state/LibraryContext'
import { isHomebrewIndex } from '../state/useMonsters'
import { RollChip, RollableText } from './Rollable'
import { useSpellMatcher } from './SpellLink'

function formatSpeed(speed = {}) {
  return Object.entries(speed)
    .filter(([, v]) => v)
    .map(([mode, v]) => (mode === 'walk' ? v : mode === 'hover' ? '(hover)' : `${mode} ${v}`))
    .join(', ')
}

function formatList(list) {
  return (list || []).map((x) => (typeof x === 'string' ? x : x.name)).join(', ')
}

function profGroups(proficiencies = []) {
  const saves = []
  const skills = []
  for (const p of proficiencies) {
    const name = p.proficiency.name
    if (name.startsWith('Saving Throw: ')) saves.push({ name: name.replace('Saving Throw: ', ''), value: p.value })
    else if (name.startsWith('Skill: ')) skills.push({ name: name.replace('Skill: ', ''), value: p.value })
  }
  return { saves, skills }
}

const isSpellcasting = (entry) => /spellcasting/i.test(entry.name || '')

/** A Spellcasting entry: its lines kept, and the spells it lists open their card. */
function SpellcastingText({ text, label }) {
  const spells = useSpellMatcher()
  return (
    <span className="statblock__spellcasting">
      <RollableText text={text} label={label} spells={spells} />
    </span>
  )
}

function Section({ title, entries, label, intro }) {
  if (!entries?.length) return null
  return (
    <section className="statblock__section">
      {title && <h3 className="statblock__heading">{title}</h3>}
      {intro && <p className="statblock__entry">{intro}</p>}
      {entries.map((entry, i) => (
        <p key={`${entry.name}-${i}`} className="statblock__entry">
          <strong>
            {entry.name}
            {entry.usage ? ` (${formatUsage(entry.usage)})` : ''}.
          </strong>{' '}
          {isSpellcasting(entry) ? (
            <SpellcastingText text={entry.desc} label={`${label} · ${entry.name}`} />
          ) : (
            <RollableText text={entry.desc} label={`${label} · ${entry.name}`} />
          )}
        </p>
      ))}
    </section>
  )
}

/**
 * A damage vulnerabilities / resistances / immunities line. With `highlight` (while applying
 * damage) it's coloured, pulses a few times, and carries a badge saying what it does to damage.
 */
function DefenseLine({ title, list, tone, effect, highlight }) {
  if (!list?.length) return null
  return (
    <div className={highlight ? `statblock__defense is-${tone}` : undefined}>
      <dt>{title}</dt>
      <dd>
        {formatList(list)}
        {highlight && <span className="statblock__defense-effect">{effect}</span>}
      </dd>
    </div>
  )
}

function formatUsage(usage) {
  if (usage.type === 'per day') return `${usage.times}/Day`
  if (usage.type === 'recharge on roll') return `Recharge ${usage.min_value}–6`
  if (usage.type === 'recharge after rest') return `Recharges after a ${usage.rest_types?.join(' or ')} rest`
  return usage.type
}

/**
 * `highlightDefenses`: make the damage vulnerabilities / resistances / immunities lines stand
 * out (used while applying damage).
 */
export default function StatBlock({ index, monster = null, compact = false, highlightDefenses = false }) {
  const { library } = useLibrary()
  const homebrew = !monster && isHomebrewIndex(index)
  const remote = useAsync(() => (monster || homebrew ? null : getMonster(index)), [index, !!monster, homebrew])
  const m = monster || (homebrew ? library.monsters.find((x) => x.index === index) : remote.data)

  if (homebrew && !m) return <p className="muted">This homebrew stat block has been deleted.</p>
  if (!monster && !homebrew) {
    if (remote.loading) return <LoadingState label="Opening the bestiary…" />
    if (remote.error) return <ErrorState error={remote.error} onRetry={remote.reload} />
  }
  if (!m) return null

  const { saves, skills } = profGroups(m.proficiencies)
  const senses = Object.entries(m.senses || {})
    .map(([k, v]) => (k === 'passive_perception' ? `passive Perception ${v}` : `${k} ${v}`))
    .join(', ')
  const ac = m.armor_class?.[0]
  let acText = ac ? String(ac.value) : '—'
  if (ac?.desc) acText += ` (${ac.desc})` // homebrew: the note as written
  else if (ac?.type === 'armor' && ac.armor?.length) acText += ` (${formatList(ac.armor).toLowerCase()})`
  else if (ac?.type === 'natural') acText += ' (natural armor)'

  return (
    <article className={compact ? 'statblock statblock--compact' : 'statblock'}>
      <header className="statblock__header">
        <div>
          <h2 className="statblock__name">{m.name}</h2>
          <p className="statblock__meta">
            {m.size} {m.type}
            {m.subtype ? ` (${m.subtype})` : ''}, {m.alignment}
            {m.homebrew && <span className="statblock__homebrew">Homebrew</span>}
          </p>
        </div>
        {m.image && !compact && (
          <img className="statblock__portrait" src={imageUrl(m.image)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = 'none')} />
        )}
      </header>

      <div className="statblock__rule" />
      <dl className="statblock__core">
        <div>
          <dt>Armor Class</dt>
          <dd>{acText}</dd>
        </div>
        <div>
          <dt>Hit Points</dt>
          <dd>
            {m.hit_points}{' '}
            <RollChip notation={m.hit_points_roll} label={`${m.name} — HP`}>
              ({m.hit_points_roll})
            </RollChip>
          </dd>
        </div>
        <div>
          <dt>Speed</dt>
          <dd>{formatSpeed(m.speed)}</dd>
        </div>
      </dl>
      <div className="statblock__rule" />

      <div className="statblock__abilities">
        {ABILITIES.map(([key, short]) => (
          <div key={key} className="statblock__ability">
            <span>{short}</span>
            <strong>{m[key]}</strong>
            <RollChip notation={`1d20${signed(abilityMod(m[key])).replace('−', '-')}`} label={`${m.name} — ${short} check`}>
              {signed(abilityMod(m[key]))}
            </RollChip>
          </div>
        ))}
      </div>
      <div className="statblock__rule" />

      <dl className="statblock__details">
        {saves.length > 0 && (
          <div>
            <dt>Saving Throws</dt>
            <dd>
              {saves.map((s, i) => (
                <span key={s.name}>
                  {i > 0 && ', '}
                  {s.name}{' '}
                  <RollChip notation={`1d20+${s.value}`} label={`${m.name} — ${s.name} save`}>
                    {signed(s.value)}
                  </RollChip>
                </span>
              ))}
            </dd>
          </div>
        )}
        {skills.length > 0 && (
          <div>
            <dt>Skills</dt>
            <dd>
              {skills.map((s, i) => (
                <span key={s.name}>
                  {i > 0 && ', '}
                  {s.name}{' '}
                  <RollChip notation={`1d20+${s.value}`} label={`${m.name} — ${s.name}`}>
                    {signed(s.value)}
                  </RollChip>
                </span>
              ))}
            </dd>
          </div>
        )}
        <DefenseLine title="Damage Vulnerabilities" list={m.damage_vulnerabilities} tone="vuln" effect="×2 damage" highlight={highlightDefenses} />
        <DefenseLine title="Damage Resistances" list={m.damage_resistances} tone="resist" effect="½ damage" highlight={highlightDefenses} />
        <DefenseLine title="Damage Immunities" list={m.damage_immunities} tone="immune" effect="no damage" highlight={highlightDefenses} />
        {m.condition_immunities?.length > 0 && (
          <div>
            <dt>Condition Immunities</dt>
            <dd>{formatList(m.condition_immunities).toLowerCase()}</dd>
          </div>
        )}
        <div>
          <dt>Senses</dt>
          <dd>{senses || '—'}</dd>
        </div>
        <div>
          <dt>Languages</dt>
          <dd>{m.languages || '—'}</dd>
        </div>
        <div>
          <dt>Challenge</dt>
          <dd>
            {formatCR(m.challenge_rating)} ({m.xp.toLocaleString()} XP) · Proficiency {signed(m.proficiency_bonus)}
          </dd>
        </div>
      </dl>
      <div className="statblock__rule" />

      <Section entries={m.special_abilities} label={m.name} />
      <Section title="Actions" entries={m.actions} label={m.name} />
      <Section title="Bonus Actions" entries={m.bonus_actions} label={m.name} />
      <Section title="Reactions" entries={m.reactions} label={m.name} />
      <Section title="Legendary Actions" entries={m.legendary_actions} label={m.name} intro={m.legendary_desc} />
      {m.desc && !compact && <p className="statblock__lore">{m.desc}</p>}
    </article>
  )
}
