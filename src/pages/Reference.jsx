/**
 * Quick rules reference: conditions, the SRD rules text and a spell finder.
 */
import { Fragment, useMemo, useState } from 'react'
import { BookOpen, ChevronRight, ClipboardPaste, Pencil, Sparkles, Trash2, TriangleAlert, ScrollText } from 'lucide-react'
import { useUi } from '../state/UiContext'
import { getConditions, getRule, getRuleTree, toSpellSummary } from '../lib/api'
import { useSpellList, useHomebrewSpells } from '../state/useSpells'
import HomebrewSpellEditor from '../components/HomebrewSpellEditor'
import { useAsync, useDebounced, useInfiniteCount, useSessionState } from '../lib/hooks'
import { cx } from '../lib/util'
import Markdown from '../components/Markdown'
import Masonry from '../components/Masonry'
import { SpellDetail } from '../components/Details'
import { ChipGroup, Drawer, EmptyState, HomebrewBadge, ErrorState, LoadingState, PageHeader, SearchInput, Segmented } from '../components/ui'
import '../styles/compendium.css'
import '../styles/reference.css'
import Autocomplete from '../components/Autocomplete'

const LEVEL_LABELS = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th']

function Conditions() {
  const { data, error, loading, reload } = useAsync(getConditions, [])
  const [query, setQuery] = useState('')
  if (loading) return <LoadingState />
  if (error) return <ErrorState error={error} onRetry={reload} />
  const list = data.filter((c) => !query || `${c.name} ${c.desc.join(' ')}`.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="stack">
      <SearchInput value={query} onChange={setQuery} placeholder="Search conditions…" />
      <Masonry
        items={list}
        getKey={(c) => c.index}
        minColumnWidth={300}
        renderItem={(c) => (
          <article className="condition-card card card--pad">
            <h3>{c.name}</h3>
            <Markdown>{c.desc}</Markdown>
          </article>
        )}
      />
    </div>
  )
}

function RuleNode({ node, depth, selected, onSelect, query }) {
  const [open, setOpen] = useState(false)
  const matches = (n) => n.name.toLowerCase().includes(query) || n.children.some(matches)
  if (query && !matches(node)) return null
  const expanded = open || Boolean(query)
  return (
    <li>
      <div className={cx('rule-node', selected === node.index && 'is-active')} style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}>
        {node.children.length > 0 ? (
          <button className={cx('rule-node__caret', expanded && 'is-open')} onClick={() => setOpen((o) => !o)} aria-label={expanded ? 'Collapse' : 'Expand'}>
            <ChevronRight size={14} />
          </button>
        ) : (
          <span className="rule-node__caret" />
        )}
        <button className="rule-node__name" onClick={() => onSelect(node.index)}>
          {node.name}
        </button>
      </div>
      {expanded && node.children.length > 0 && (
        <ul>
          {node.children.map((child) => (
            <RuleNode key={child.index} node={child} depth={depth + 1} selected={selected} onSelect={onSelect} query={query} />
          ))}
        </ul>
      )}
    </li>
  )
}

function RuleText({ index, onSelect }) {
  const { data, error, loading, reload } = useAsync(() => getRule(index), [index])
  if (loading) return <LoadingState />
  if (error) return <ErrorState error={error} onRetry={reload} />
  return (
    <article className="rule-text">
      {data.parent && (
        <button className="rule-text__crumb" onClick={() => onSelect(data.parent.index)}>
          {data.parent.name} <ChevronRight size={13} />
        </button>
      )}
      <h2>{data.name}</h2>
      {data.desc ? <Markdown>{data.desc}</Markdown> : <p className="muted">This chapter is made of the sections below.</p>}
      {data.children?.length > 0 && (
        <div className="rule-text__children">
          {data.children.map((c) => (
            <button key={c.index} className="chip" onClick={() => onSelect(c.index)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
    </article>
  )
}

function Rules() {
  const { data, error, loading, reload } = useAsync(getRuleTree, [])
  const [selected, setSelected] = useSessionState('rule-selected', { index: 'combat' })
  const [query, setQuery] = useState('')
  if (loading) return <LoadingState />
  if (error) return <ErrorState error={error} onRetry={reload} />
  const select = (index) => setSelected({ index })
  return (
    <div className="rules">
      <aside className="rules__tree card">
        <div className="rules__search">
          <SearchInput value={query} onChange={setQuery} placeholder="Find a rule…" />
        </div>
        <ul>
          {data.map((node) => (
            <RuleNode key={node.index} node={node} depth={0} selected={selected.index} onSelect={select} query={query.trim().toLowerCase()} />
          ))}
        </ul>
      </aside>
      <section className="rules__content card card--pad">
        <RuleText index={selected.index} onSelect={select} />
      </section>
    </div>
  )
}

function Spells() {
  const { data, error, loading, reload } = useSpellList()
  const homebrew = useHomebrewSpells()
  const { confirm, toast } = useUi()
  // Homebrew spell editor: open for a new spell (null) or an existing one.
  const [editor, setEditor] = useState({ open: false, spell: null })
  const [f, setF] = useSessionState('spell-filters', { q: '', levels: [], className: '', school: '', flags: [] })
  const [selected, setSelected] = useState(null)
  const q = useDebounced(f.q.trim().toLowerCase(), 150)
  const set = (patch) => setF((prev) => ({ ...prev, ...patch }))

  const classes = useMemo(() => [...new Set((data || []).flatMap((s) => s.classes))].sort(), [data])
  const schools = useMemo(() => [...new Set((data || []).map((s) => s.school))].sort(), [data])

  const results = useMemo(
    () =>
      (data || []).filter(
        (s) =>
          (!q || s.name.toLowerCase().includes(q)) &&
          (!f.levels.length || f.levels.includes(String(s.level))) &&
          (!f.className || s.classes.includes(f.className)) &&
          (!f.school || s.school === f.school) &&
          (!f.flags.includes('concentration') || s.concentration) &&
          (!f.flags.includes('ritual') || s.ritual) &&
          (!f.flags.includes('homebrew') || s.homebrew),
      )
        // Filtered by a class: its expanded spells (added to its list, not official) come last, apart.
        .sort((a, b) => (f.className ? !!a.expanded?.includes(f.className) - !!b.expanded?.includes(f.className) : 0)),
    [data, f, q],
  )
  const isExpanded = (s) => !!f.className && !!s.expanded?.includes(f.className)
  const [visible, sentinelRef] = useInfiniteCount(results.length, 60, JSON.stringify({ ...f, q }))

  const deleteSpell = async (summary) => {
    const ok = await confirm({ title: `Delete ${summary.name}?`, message: 'This homebrew spell will be removed from this campaign.', confirmLabel: 'Delete spell', tone: 'danger' })
    if (!ok) return
    homebrew.remove(summary.index)
    setSelected(null)
    toast(`Deleted ${summary.name}`, { tone: 'success' })
  }

  if (loading) return <LoadingState />
  if (error) return <ErrorState error={error} onRetry={reload} />

  return (
    <div className="stack">
      <div className="toolbar">
        <SearchInput value={f.q} onChange={(v) => set({ q: v })} placeholder="Search spells…" />
        <button className="btn btn--gold" onClick={() => setEditor({ open: true, spell: null })} title="Paste a spell from anywhere, or write your own">
          <ClipboardPaste size={16} /> Add spell
        </button>
        <span style={{ width: 170, flex: 'none' }}>
          <Autocomplete label="Class" value={f.className} onChange={(className) => set({ className })} options={[{ value: '', label: 'All classes' }, ...classes]} />
        </span>
        <span style={{ width: 170, flex: 'none' }}>
          <Autocomplete label="School" value={f.school} onChange={(school) => set({ school })} options={[{ value: '', label: 'All schools' }, ...schools]} />
        </span>
      </div>
      <div className="row row--wrap">
        <ChipGroup size="sm" options={LEVEL_LABELS.map((label, i) => ({ value: String(i), label }))} value={f.levels} onChange={(levels) => set({ levels })} />
        <ChipGroup
          size="sm"
          options={[
            { value: 'concentration', label: 'Concentration' },
            { value: 'ritual', label: 'Ritual' },
            ...(homebrew.spells.length ? [{ value: 'homebrew', label: `Homebrew (${homebrew.spells.length})` }] : []),
          ]}
          value={f.flags}
          onChange={(flags) => set({ flags })}
        />
      </div>
      <p className="results-count">
        <strong>{results.length}</strong> spells
      </p>
      {results.length === 0 ? (
        <EmptyState icon={Sparkles} title="No spells found" />
      ) : (
        <div className="item-list card">
          {results.slice(0, visible).map((s, i) => (
            <Fragment key={s.index}>
            {isExpanded(s) && !isExpanded(results[i - 1] || {}) && (
              <div className="item-list__section item-list__section--expanded">
                <Sparkles size={13} aria-hidden="true" /> Expanded {f.className} spells
                <span className="item-list__section-note">added to the {f.className} list, not in the SRD: check with your DM</span>
              </div>
            )}
            <div className={cx('item-row', isExpanded(s) && 'item-row--expanded')} role="button" tabIndex={0} onClick={() => setSelected(s)} onKeyDown={(e) => e.key === 'Enter' && setSelected(s)}>
              <span className="item-row__icon is-magic spell-level">{s.level === 0 ? 'C' : s.level}</span>
              <div className="item-row__main">
                <span className="item-row__name">{s.name}</span>
                <span className="item-row__sub">
                  {s.school} · {s.castingTime} · {s.range}
                </span>
              </div>
              <div className="item-row__meta">
                {s.concentration && <span className="badge badge--purple">Conc.</span>}
                {s.ritual && <span className="badge badge--blue">Ritual</span>}
                {s.homebrew && <HomebrewBadge shared={s.shared} />}
                <span className="faint small">{s.classes.slice(0, 3).join(', ')}</span>
              </div>
            </div>
            </Fragment>
          ))}
        </div>
      )}
      {visible < results.length && <div ref={sentinelRef} className="load-sentinel" />}
      <Drawer open={!!selected} onClose={() => setSelected(null)} title={selected?.name || ''}>
        {selected && <SpellDetail index={selected.index} />}
        {selected?.homebrew && !selected.shared && (
          <div className="row homebrew-actions">
            <button className="btn btn--subtle btn--sm" onClick={() => setEditor({ open: true, spell: homebrew.find(selected.index) })}>
              <Pencil size={14} /> Edit spell
            </button>
            <button className="btn btn--ghost btn--sm" onClick={() => deleteSpell(selected)}>
              <Trash2 size={14} /> Delete
            </button>
          </div>
        )}
      </Drawer>
      <HomebrewSpellEditor
        open={editor.open}
        editing={editor.spell}
        onClose={() => setEditor({ open: false, spell: null })}
        onSaved={(spell) => setSelected(toSpellSummary(spell))}
      />
    </div>
  )
}

export default function Reference() {
  const [tab, setTab] = useSessionState('reference-tab', { value: 'conditions' })
  return (
    <div className="reference compendium">
      <PageHeader
        icon={BookOpen}
        eyebrow="Compendium"
        title="Reference"
        subtitle="Look it up without breaking the game’s momentum."
        actions={
          <Segmented
            value={tab.value}
            onChange={(value) => setTab({ value })}
            label="Reference section"
            options={[
              { value: 'conditions', label: 'Conditions', icon: TriangleAlert },
              { value: 'rules', label: 'Rules', icon: ScrollText },
              { value: 'spells', label: 'Spells', icon: Sparkles },
            ]}
          />
        }
      />
      {tab.value === 'conditions' && <Conditions />}
      {tab.value === 'rules' && <Rules />}
      {tab.value === 'spells' && <Spells />}
    </div>
  )
}
