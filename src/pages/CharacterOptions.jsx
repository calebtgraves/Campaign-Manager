/**
 * Character Options: every race, class, background and feat a character can be built from
 * (the SRD, plus homebrew from the user's library), as rules reference. On both sides of the
 * app. Homebrew is added, edited and deleted here (HomebrewOptionEditor).
 */
import { useMemo, useState } from 'react'
import { Award, ClipboardPaste, Drama, Footprints, Library, Pencil, Swords, Trash2 } from 'lucide-react'
import { useUi } from '../state/UiContext'
import { useCharacterRules } from '../state/useCharacterRules'
import { useHomebrewOptions } from '../state/LibraryContext'
import { useSessionState } from '../lib/hooks'
import { backgroundDetails, backgroundSummary, classDetails, classSummary, featDetails, featSummary, raceDetails, raceSummary, subclassDetails, subraceDetails } from '../lib/characterOptions'
import { OPTION_KINDS } from '../lib/characterOptionForms'
import HomebrewOptionEditor from '../components/HomebrewOptionEditor'
import Masonry from '../components/Masonry'
import { ChipGroup, EmptyState, ErrorState, HomebrewBadge, LoadingState, OpenTarget, PageHeader, SearchInput, Segmented } from '../components/ui'
import '../styles/compendium.css'
import '../styles/character-options.css'

const TABS = [
  { value: 'races', label: 'Races', icon: Footprints, sub: 'subraces' },
  { value: 'classes', label: 'Classes', icon: Swords, sub: 'subclasses' },
  { value: 'backgrounds', label: 'Backgrounds', icon: Drama },
  { value: 'feats', label: 'Feats', icon: Award },
]

/** Edit / delete buttons for a homebrew entry. */
function HomebrewTools({ name, onEdit, onDelete }) {
  return (
    <span className="co-tools">
      <button type="button" className="btn btn--ghost btn--icon btn--sm" title={`Edit ${name}`} aria-label={`Edit ${name}`} onClick={onEdit}>
        <Pencil size={14} />
      </button>
      <button type="button" className="btn btn--ghost btn--icon btn--sm" title={`Delete ${name}`} aria-label={`Delete ${name}`} onClick={onDelete}>
        <Trash2 size={14} />
      </button>
    </span>
  )
}

/** One option: the card opens its rules text; its subraces or subclasses open theirs. */
function OptionCard({ title, summary, homebrew, shared, onOpen, onEdit, onDelete, subs, subLabel }) {
  return (
    <article className="co-card card">
      <div className="co-card__head">
        <OpenTarget className="co-card__main" onClick={onOpen} title={`Read about ${title}`}>
          <span className="grow">
            <span className="open-target__title co-card__title">
              {title}
              {homebrew && <HomebrewBadge shared={shared} />}
            </span>
            <span className="open-target__meta">{summary}</span>
          </span>
        </OpenTarget>
        {homebrew && onEdit && <HomebrewTools name={title} onEdit={onEdit} onDelete={onDelete} />}
      </div>
      {subs?.length > 0 && (
        <div className="co-card__subs">
          <span className="co-card__sub-label">{subLabel}</span>
          {subs.map((s) => (
            <span key={s.key} className={['co-sub', s.homebrew && 'co-sub--homebrew', s.empty && 'co-sub--empty'].filter(Boolean).join(' ')}>
              <button type="button" className="chip chip--sm" onClick={s.empty ? s.onEdit : s.onOpen} title={s.empty ? `${s.name} has nothing in it yet: click to fill it in` : `Read about ${s.name}${s.shared ? ` (shared by ${s.shared.dm || 'your DM'})` : s.homebrew ? ' (homebrew)' : ''}`}>
                {s.name}
                {s.empty && <span className="co-sub__todo">to fill in</span>}
              </button>
              {s.homebrew && s.onEdit && <HomebrewTools name={s.name} onEdit={s.onEdit} onDelete={s.onDelete} />}
            </span>
          ))}
        </div>
      )}
    </article>
  )
}

export default function CharacterOptions() {
  const { rules, error, loading, reload } = useCharacterRules()
  const { openDetails, confirm, toast } = useUi()
  const [tab, setTab] = useSessionState('character-options-tab', { value: 'races' })
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState([]) // ['homebrew'] to show only homebrew
  const [editor, setEditor] = useState({ open: false, kind: 'races', editing: null, defaults: null })
  const homebrew = {
    races: useHomebrewOptions('races'),
    subraces: useHomebrewOptions('subraces'),
    classes: useHomebrewOptions('classes'),
    subclasses: useHomebrewOptions('subclasses'),
    backgrounds: useHomebrewOptions('backgrounds'),
    feats: useHomebrewOptions('feats'),
  }
  const current = TABS.find((t) => t.value === tab.value) || TABS[0]
  const q = query.trim().toLowerCase()

  const edit = (kind, entry) => setEditor({ open: true, kind, editing: homebrew[kind].find(entry.index) || entry, defaults: null })
  const add = (kind, defaults = null) => setEditor({ open: true, kind, editing: null, defaults })
  const remove = async (kind, entry) => {
    const nouns = OPTION_KINDS[kind]
    const ok = await confirm({
      title: `Delete ${entry.name}?`,
      message: `This homebrew ${nouns.one} is removed from your library. Characters built with it keep their choices, but the sheet can’t work out what it gave them until you pick something else.`,
      confirmLabel: `Delete ${nouns.one}`,
      tone: 'danger',
    })
    if (!ok) return
    homebrew[kind].remove(entry.index)
    toast(`Deleted ${entry.name}`, { tone: 'success' })
  }

  const cards = useMemo(() => {
    if (!rules) return []
    const hit = (...texts) => !q || texts.some((t) => String(t || '').toLowerCase().includes(q))
    const shown = (entry, subs = []) => !only.length || entry.homebrew || subs.some((s) => s.homebrew)
    const tools = (kind, entry) => (entry.shared ? { shared: entry.shared } : { onEdit: () => edit(kind, entry), onDelete: () => remove(kind, entry) })
    if (tab.value === 'races')
      return rules.list.races
        .filter((r) => hit(r.name, ...(r.subraces || []).map((s) => s.name)) && shown(r, r.subraces))
        .map((r) => ({
          key: r.index,
          title: r.name,
          summary: raceSummary(r),
          homebrew: r.homebrew,
          onOpen: () => openDetails(raceDetails(r, rules)),
          ...tools('races', r),
          subLabel: 'Subraces',
          subs: (r.subraces || []).map((s) => ({ key: s.index, name: s.name, homebrew: s.homebrew, onOpen: () => openDetails(subraceDetails(s, r, rules)), ...tools('subraces', s) })),
        }))
    if (tab.value === 'classes')
      return rules.list.classes
        .filter((k) => hit(k.name, ...(k.subclasses || []).map((s) => s.name)) && shown(k, k.subclasses))
        .map((k) => ({
          key: k.index,
          title: k.name,
          summary: classSummary(k),
          homebrew: k.homebrew,
          onOpen: () => openDetails(classDetails(k, rules)),
          ...tools('classes', k),
          subLabel: k.subclassFlavor || 'Subclasses',
          subs: (k.subclasses || []).map((s) => ({ key: s.index, name: s.name, homebrew: s.homebrew, empty: s.homebrew && !s.shared && !(s.levels || []).length && !s.desc, onOpen: () => openDetails(subclassDetails(s, k, rules)), ...tools('subclasses', s) })),
        }))
    if (tab.value === 'backgrounds')
      return rules.list.backgrounds
        .filter((b) => hit(b.name) && shown(b))
        .map((b) => ({ key: b.index, title: b.name, summary: backgroundSummary(b), homebrew: b.homebrew, onOpen: () => openDetails(backgroundDetails(b)), ...tools('backgrounds', b) }))
    return rules.list.feats
      .filter((f) => hit(f.name, f.desc) && shown(f))
      .map((f) => ({ key: f.index, title: f.name, summary: featSummary(f), homebrew: f.homebrew, onOpen: () => openDetails(featDetails(f)), ...tools('feats', f) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- edit/remove only read state at click time
  }, [rules, tab.value, q, only, openDetails])

  const nouns = OPTION_KINDS[current.value]
  const homebrewCount = homebrew[current.value].list.length + (current.sub ? homebrew[current.sub].list.length : 0)
  return (
    <div className="character-options compendium">
      <PageHeader
        icon={Library}
        eyebrow="Compendium"
        title="Character Options"
        subtitle="Every race, class, background and feat a character can be built from."
        actions={<Segmented value={current.value} onChange={(value) => setTab({ value })} label="Kind of option" options={TABS.map(({ value, label, icon }) => ({ value, label, icon }))} />}
      />
      {loading ? (
        <LoadingState label="Loading the rules…" />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : (
        <div className="stack">
          <div className="toolbar">
            <SearchInput value={query} onChange={setQuery} placeholder={`Search ${nouns.many}…`} />
            <button className="btn btn--gold" onClick={() => add(current.value)} title={`Paste a ${nouns.one} from anywhere, copy one, or write your own`}>
              <ClipboardPaste size={16} /> Add {nouns.one}
            </button>
            {current.sub && (
              <button className="btn btn--subtle" onClick={() => add(current.sub)} title={`Add a ${OPTION_KINDS[current.sub].one} to any ${nouns.one}`}>
                <ClipboardPaste size={16} /> Add {OPTION_KINDS[current.sub].one}
              </button>
            )}
          </div>
          {homebrewCount > 0 && <ChipGroup size="sm" options={[{ value: 'homebrew', label: `Homebrew (${homebrewCount})` }]} value={only} onChange={setOnly} />}
          <p className="results-count">
            <strong>{cards.length}</strong> {cards.length === 1 ? nouns.one : nouns.many}
          </p>
          {cards.length === 0 ? (
            <EmptyState icon={current.icon} title={`No ${nouns.many} found`} />
          ) : (
            <Masonry items={cards} getKey={(c) => c.key} minColumnWidth={300} renderItem={({ key, ...card }) => <OptionCard {...card} />} />
          )}
        </div>
      )}
      <HomebrewOptionEditor
        key={editor.kind}
        kind={editor.kind}
        open={editor.open}
        editing={editor.editing}
        defaults={editor.defaults}
        onClose={() => setEditor((e) => ({ ...e, open: false }))}
      />
    </div>
  )
}
