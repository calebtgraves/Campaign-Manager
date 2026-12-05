/**
 * Stat Blocks compendium: every SRD stat block (monsters and NPCs), filterable
 * by CR, type, size, alignment, movement, defenses and more. Creatures can be sent straight to
 * the encounter builder or the combat tracker.
 */
import { useMemo, useState } from 'react'
import { Castle, Crown, Feather, Filter, Mountain, Plus, Skull, Swords, Waves, X, ArrowUpDown, Bug, ClipboardPaste, Pencil, Trash2 } from 'lucide-react'
import { imageUrl } from '../lib/api'
import { useAsync, useDebounced, useInfiniteCount, useSessionState } from '../lib/hooks'
import { CR_VALUES, formatCR } from '../lib/rules'
import { cx } from '../lib/util'
import { useActions } from '../state/useActions'
import { useMonsterList } from '../state/useMonsters'
import StatBlock from '../components/StatBlock'
import AddToEncounterModal from '../components/AddToEncounterModal'
import { ChipGroup, CRBadge, Drawer, EmptyState, ErrorState, PageHeader, SearchInput, Stepper } from '../components/ui'
import '../styles/compendium.css'
import Autocomplete from '../components/Autocomplete'
import HomebrewMonsterEditor from '../components/HomebrewMonsterEditor'
import { useHomebrewMonsters } from '../state/useMonsters'
import { useUi } from '../state/UiContext'
import { toMonsterSummary } from '../lib/api'

const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan']
const ALIGNMENT_GROUPS = ['lawful', 'neutral', 'chaotic', 'good', 'evil', 'unaligned', 'any']
const MOVEMENT = [
  { value: 'fly', label: 'Flying' },
  { value: 'swim', label: 'Swimming' },
  { value: 'burrow', label: 'Burrowing' },
  { value: 'climb', label: 'Climbing' },
]
const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder']
const SORTS = {
  name: { label: 'Name', fn: (a, b) => a.name.localeCompare(b.name) },
  'cr-asc': { label: 'CR (low → high)', fn: (a, b) => a.cr - b.cr || a.name.localeCompare(b.name) },
  'cr-desc': { label: 'CR (high → low)', fn: (a, b) => b.cr - a.cr || a.name.localeCompare(b.name) },
  hp: { label: 'Hit points', fn: (a, b) => b.hp - a.hp },
  ac: { label: 'Armor class', fn: (a, b) => b.ac - a.ac },
}

const DEFAULT_FILTERS = {
  q: '',
  crMin: 0,
  crMax: CR_VALUES.length - 1,
  types: [],
  sizes: [],
  alignments: [],
  movement: [],
  legendary: false,
  defense: '',
  defenseKind: 'immune',
  source: 'all', // "all" | "srd" | "homebrew"
  sort: 'name',
}

const MOVE_ICONS = { fly: Feather, swim: Waves, burrow: Mountain, climb: Bug }

/** Applies every filter; kept as a plain function so it's easy to test and reuse. */
function filterMonsters(monsters, f, q) {
  const minCr = CR_VALUES[f.crMin]
  const maxCr = CR_VALUES[f.crMax]
  return monsters.filter((m) => {
    if (q && !(`${m.name} ${m.type} ${m.subtype || ''}`.toLowerCase().includes(q))) return false
    if (m.cr < minCr || m.cr > maxCr) return false
    if (f.types.length && !f.types.includes(m.type)) return false
    if (f.sizes.length && !f.sizes.includes(m.size)) return false
    if (f.alignments.length && !f.alignments.some((a) => m.alignment.includes(a))) return false
    if (f.movement.length && !f.movement.every((mode) => m.movement.includes(mode))) return false
    if (f.legendary && !m.legendary) return false
    if (f.source === 'srd' && m.homebrew) return false
    if (f.source === 'homebrew' && !m.homebrew) return false
    if (f.defense) {
      const list = f.defenseKind === 'immune' ? m.immunities : f.defenseKind === 'resist' ? m.resistances : m.vulnerabilities
      if (!list.some((entry) => entry.toLowerCase().includes(f.defense))) return false
    }
    return true
  })
}

function countActive(f) {
  let n = 0
  if (f.crMin !== 0 || f.crMax !== CR_VALUES.length - 1) n++
  n += f.types.length + f.sizes.length + f.alignments.length + f.movement.length
  if (f.legendary) n++
  if (f.source && f.source !== 'all') n++
  if (f.defense) n++
  return n
}

function MonsterCard({ monster, onOpen, onEncounter, onCombat }) {
  const [imgFailed, setImgFailed] = useState(false)
  return (
    <article className="monster-card card card--interactive" onClick={onOpen}>
      <div className="monster-card__art">
        {monster.image && !imgFailed ? (
          <img src={imageUrl(monster.image)} alt="" loading="lazy" onError={() => setImgFailed(true)} />
        ) : (
          <div className="monster-card__placeholder">
            <Skull size={34} />
          </div>
        )}
        <CRBadge cr={monster.cr} />
        {monster.homebrew && <span className="monster-card__homebrew">Homebrew</span>}
        {monster.legendary && (
          <span className="monster-card__legend" title="Has legendary actions">
            <Crown size={13} /> Legendary
          </span>
        )}
      </div>
      <div className="monster-card__body">
        <h3>{monster.name}</h3>
        <p className="monster-card__meta">
          {monster.size} {monster.type}
          {monster.subtype ? ` (${monster.subtype})` : ''}
        </p>
        <dl className="monster-card__stats">
          <div>
            <dt>AC</dt>
            <dd>{monster.ac}</dd>
          </div>
          <div>
            <dt>HP</dt>
            <dd>{monster.hp}</dd>
          </div>
          <div>
            <dt>XP</dt>
            <dd>{monster.xp.toLocaleString()}</dd>
          </div>
          <div className="monster-card__moves">
            {monster.movement.map((mode) => {
              const Icon = MOVE_ICONS[mode]
              return <Icon key={mode} size={14} aria-label={mode} />
            })}
          </div>
        </dl>
      </div>
      <div className="monster-card__actions">
        <button
          className="btn btn--subtle btn--sm"
          onClick={(e) => {
            e.stopPropagation()
            onEncounter()
          }}
          title="Add to the encounter builder"
        >
          <Castle size={15} /> Encounter
        </button>
        <button
          className="btn btn--subtle btn--sm"
          onClick={(e) => {
            e.stopPropagation()
            onCombat()
          }}
          title="Add directly to combat"
        >
          <Swords size={15} /> Combat
        </button>
      </div>
    </article>
  )
}

export default function Monsters() {
  const { data: monsters, error, loading, reload } = useMonsterList()
  const [filters, setFilters] = useSessionState('monster-filters', DEFAULT_FILTERS)
  const [selected, setSelected] = useState(null)
  const [count, setCount] = useState(1)
  const [showFilters, setShowFilters] = useState(false)
  const { addMonsterToCombat } = useActions()
  // Creature waiting for the "which encounter?" dialog: { monster, count }
  const [encounterTarget, setEncounterTarget] = useState(null)
  // Homebrew stat block editor: open for a new one (null) or an existing one.
  const [editor, setEditor] = useState({ open: false, monster: null })
  const homebrew = useHomebrewMonsters()
  const { confirm, toast } = useUi()

  const deleteHomebrew = async (summary) => {
    const ok = await confirm({
      title: `Delete ${summary.name}?`,
      message: 'This homebrew stat block will be removed from this campaign. Encounters and fights that already use it keep their copies of its numbers, but its full stat block will be gone.',
      confirmLabel: 'Delete stat block',
      tone: 'danger',
    })
    if (!ok) return
    homebrew.remove(summary.index)
    setSelected(null)
    toast(`Deleted ${summary.name}`, { tone: 'success' })
  }

  const q = useDebounced(filters.q.trim().toLowerCase(), 150)
  const set = (patch) => setFilters((f) => ({ ...f, ...patch }))

  const types = useMemo(() => {
    if (!monsters) return []
    const counts = {}
    monsters.forEach((m) => (counts[m.type] = (counts[m.type] || 0) + 1))
    return Object.keys(counts)
      .sort()
      .map((t) => ({ value: t, label: t, count: counts[t] }))
  }, [monsters])

  const results = useMemo(() => {
    if (!monsters) return []
    return filterMonsters(monsters, filters, q).sort(SORTS[filters.sort].fn)
  }, [monsters, filters, q])

  const [visible, sentinelRef] = useInfiniteCount(results.length, 36, JSON.stringify({ ...filters, q }))
  const activeCount = countActive(filters)
  const clearFilters = () => setFilters({ ...DEFAULT_FILTERS, q: filters.q, sort: filters.sort })
  // How many search matches the filters are hiding.
  const hiddenByFilters = useMemo(() => {
    if (!monsters || !q || !activeCount) return 0
    return filterMonsters(monsters, { ...DEFAULT_FILTERS, q: filters.q }, q).length - results.length
  }, [monsters, q, activeCount, filters.q, results.length])

  const open = (monster) => {
    setSelected(monster)
    setCount(1)
  }

  return (
    <div className="compendium">
      <PageHeader
        icon={Skull}
        eyebrow="Compendium"
        title="Stat Blocks"
        subtitle="Every monster and NPC stat block in the 5e SRD, plus your own homebrew. Filter by what your scene needs, then drop them into an encounter or straight into combat."
        actions={
          <button className="btn btn--gold" onClick={() => setEditor({ open: true, monster: null })} title="Paste a stat block from anywhere, or write your own">
            <ClipboardPaste size={16} /> Add stat block
          </button>
        }
      />

      <div className="toolbar">
        <SearchInput value={filters.q} onChange={(v) => set({ q: v })} placeholder="Search stat blocks by name or type…" />
        <label className="toolbar__sort">
          <ArrowUpDown size={15} aria-hidden="true" />
          <Autocomplete label="Sort stat blocks" value={filters.sort} onChange={(sort) => set({ sort })} options={Object.entries(SORTS).map(([key, s]) => ({ value: key, label: s.label }))} />
        </label>
        <button className={cx('btn btn--subtle toolbar__filters-toggle', activeCount && 'has-active')} onClick={() => setShowFilters((s) => !s)}>
          <Filter size={16} /> Filters {activeCount > 0 && <span className="badge badge--gold">{activeCount}</span>}
        </button>
      </div>

      <div className="compendium__layout">
        <aside className={cx('filters card', showFilters && 'is-open')} aria-label="Monster filters">
          <div className="filters__header">
            <h2>Filters</h2>
            {activeCount > 0 && (
              <button className="btn btn--ghost btn--sm" onClick={clearFilters}>
                <X size={14} /> Clear all
              </button>
            )}
          </div>

          <section className="filters__section">
            <h3>Challenge rating</h3>
            <div className="range-pair">
              <Autocomplete
                label="Minimum CR"
                value={filters.crMin}
                onChange={(v) => set({ crMin: Math.min(Number(v), filters.crMax) })}
                options={CR_VALUES.map((cr, i) => ({ value: i, label: formatCR(cr) }))}
              />
              <span className="faint">to</span>
              <Autocomplete
                label="Maximum CR"
                value={filters.crMax}
                onChange={(v) => set({ crMax: Math.max(Number(v), filters.crMin) })}
                options={CR_VALUES.map((cr, i) => ({ value: i, label: formatCR(cr) }))}
              />
            </div>
            <input
              type="range"
              className="range"
              min={0}
              max={CR_VALUES.length - 1}
              value={filters.crMax}
              onChange={(e) => set({ crMax: Math.max(Number(e.target.value), filters.crMin) })}
              aria-label="Maximum CR slider"
            />
          </section>

          <section className="filters__section">
            <h3>Type</h3>
            <ChipGroup size="sm" options={types} value={filters.types} onChange={(types) => set({ types })} />
          </section>

          <section className="filters__section">
            <h3>Size</h3>
            <ChipGroup size="sm" options={SIZES} value={filters.sizes} onChange={(sizes) => set({ sizes })} />
          </section>

          <section className="filters__section">
            <h3>Alignment</h3>
            <ChipGroup size="sm" options={ALIGNMENT_GROUPS} value={filters.alignments} onChange={(alignments) => set({ alignments })} />
          </section>

          <section className="filters__section">
            <h3>Movement</h3>
            <ChipGroup size="sm" options={MOVEMENT} value={filters.movement} onChange={(movement) => set({ movement })} />
          </section>

          <section className="filters__section">
            <h3>Damage defenses</h3>
            <div className="range-pair">
              <Autocomplete
                label="Defense kind"
                value={filters.defenseKind}
                onChange={(defenseKind) => set({ defenseKind })}
                options={[
                  { value: 'immune', label: 'Immune to' },
                  { value: 'resist', label: 'Resists' },
                  { value: 'vulnerable', label: 'Vulnerable to' },
                ]}
              />
              <Autocomplete label="Damage type" value={filters.defense} onChange={(defense) => set({ defense })} options={[{ value: '', label: 'Any' }, ...DAMAGE_TYPES]} />
            </div>
          </section>

          <section className="filters__section">
            <ChipGroup
              size="sm"
              options={[{ value: 'legendary', label: 'Legendary actions only' }]}
              value={filters.legendary ? ['legendary'] : []}
              onChange={(v) => set({ legendary: v.includes('legendary') })}
            />
          </section>

          {/* Only once there's homebrew to tell apart from the SRD. */}
          {(homebrew.monsters.length > 0 || filters.source !== 'all') && (
            <section className="filters__section">
              <h3>Source</h3>
              <ChipGroup
                single
                size="sm"
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'srd', label: 'SRD' },
                  { value: 'homebrew', label: `Homebrew (${homebrew.monsters.length})` },
                ]}
                value={[filters.source || 'all']}
                onChange={(v) => set({ source: v[0] || 'all' })}
              />
            </section>
          )}
        </aside>

        <section className="compendium__results" aria-live="polite">
          {error && <ErrorState error={error} onRetry={reload} />}
          {loading && (
            <div className="monster-grid">
              {Array.from({ length: 9 }, (_, i) => (
                <div key={i} className="skeleton" style={{ height: 300 }} />
              ))}
            </div>
          )}
          {monsters && (
            <>
              <p className="results-count">
                <strong>{results.length}</strong> of {monsters.length} monsters
                {activeCount > 0 && (
                  <>
                    {' · '}
                    <span className="results-count__filters">
                      {activeCount} filter{activeCount === 1 ? '' : 's'} on
                    </span>{' '}
                    <button className="link-button" onClick={clearFilters}>
                      Clear
                    </button>
                  </>
                )}
              </p>
              {/* Filters hiding part of a search is easy to miss, so say so. */}
              {hiddenByFilters > 0 && (
                <p className="results-hidden">
                  <Filter size={14} aria-hidden="true" />
                  <span>
                    {hiddenByFilters} more {hiddenByFilters === 1 ? 'matches' : 'match'} “{filters.q.trim()}” but {hiddenByFilters === 1 ? 'is' : 'are'} hidden by your filters.
                  </span>
                  <button className="btn btn--subtle btn--sm" onClick={clearFilters}>
                    <X size={14} /> Clear filters
                  </button>
                </p>
              )}
              {results.length === 0 ? (
                <EmptyState icon={Skull} title="Nothing lurks here">
                  No monsters match those filters. Try widening the CR range or clearing a few chips.
                </EmptyState>
              ) : (
                <div className="monster-grid">
                  {results.slice(0, visible).map((m) => (
                    <MonsterCard
                      key={m.index}
                      monster={m}
                      onOpen={() => open(m)}
                      onEncounter={() => setEncounterTarget({ monster: m, count: 1 })}
                      onCombat={() => addMonsterToCombat(m)}
                    />
                  ))}
                </div>
              )}
              {visible < results.length && <div ref={sentinelRef} className="load-sentinel" aria-hidden="true" />}
            </>
          )}
        </section>
      </div>

      <Drawer
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.name || ''}
        actions={
          selected && (
            <>
              <Stepper value={count} onChange={setCount} min={1} max={20} label="How many" />
              <button className="btn btn--subtle btn--sm" onClick={() => setEncounterTarget({ monster: selected, count })}>
                <Plus size={15} /> Encounter
              </button>
              <button className="btn btn--primary btn--sm" onClick={() => addMonsterToCombat(selected, count)}>
                <Swords size={15} /> Combat
              </button>
            </>
          )
        }
      >
        {selected && <StatBlock index={selected.index} />}
        {selected?.homebrew && (
          <div className="row homebrew-actions">
            <button className="btn btn--subtle btn--sm" onClick={() => setEditor({ open: true, monster: homebrew.find(selected.index) })}>
              <Pencil size={14} /> Edit stat block
            </button>
            <button className="btn btn--ghost btn--sm" onClick={() => deleteHomebrew(selected)}>
              <Trash2 size={14} /> Delete
            </button>
          </div>
        )}
      </Drawer>

      <HomebrewMonsterEditor
        open={editor.open}
        editing={editor.monster}
        onClose={() => setEditor({ open: false, monster: null })}
        onSaved={(monster) => {
          // Show the saved stat block (fresh numbers if it was being viewed).
          setSelected(toMonsterSummary(monster))
          setCount(1)
        }}
      />

      <AddToEncounterModal monster={encounterTarget?.monster} initialCount={encounterTarget?.count} onClose={() => setEncounterTarget(null)} />
    </div>
  )
}
