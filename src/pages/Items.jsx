/**
 * Item compendium: SRD equipment, SRD magic items and the campaign's homebrew
 * items, with filters for category, rarity, attunement, weapon and armor
 * properties and cost. Items can be added to the current loot pile.
 */
import { useMemo, useState } from 'react'
import {
  ArrowUpDown,
  Axe,
  Backpack,
  Coins,
  Crosshair,
  FlaskConical,
  Gem,
  Hammer,
  Shield,
  Sparkles,
  Wand2,
  Filter,
  X,
  Plus,
  ScrollText,
  ClipboardPaste,
  Pencil,
  Trash2,
  CircleDot,
  Ship,
} from 'lucide-react'
import { getItemList, RARITY_ORDER } from '../lib/api'
import { useAsync, useDebounced, useInfiniteCount, useSessionState } from '../lib/hooks'
import { cx } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useActions } from '../state/useActions'
import { ItemDetail } from '../components/Details'
import { ChipGroup, Drawer, EmptyState, ErrorState, LoadingState, PageHeader, RarityBadge, SearchInput, Segmented } from '../components/ui'
import '../styles/compendium.css'
import Autocomplete from '../components/Autocomplete'
import HomebrewItemEditor from '../components/HomebrewItemEditor'
import { itemSubtitle } from '../lib/itemParser'
import { useUi } from '../state/UiContext'

const CATEGORY_ICONS = {
  Weapon: Axe,
  Armor: Shield,
  'Adventuring Gear': Backpack,
  Tools: Hammer,
  'Mounts and Vehicles': Ship,
  'Wondrous Items': Sparkles,
  Potion: FlaskConical,
  Ring: CircleDot,
  Rod: Wand2,
  Staff: Wand2,
  Wand: Wand2,
  Scroll: ScrollText,
  Ammunition: Crosshair,
  Homebrew: Gem,
}

const RARITIES = RARITY_ORDER

const SORTS = {
  name: { label: 'Name', fn: (a, b) => a.name.localeCompare(b.name) },
  rarity: {
    label: 'Rarity',
    fn: (a, b) => RARITIES.indexOf(a.rarity) - RARITIES.indexOf(b.rarity) || a.name.localeCompare(b.name),
  },
  'cost-asc': { label: 'Cost (low → high)', fn: (a, b) => (a.costGp ?? Infinity) - (b.costGp ?? Infinity) },
  'cost-desc': { label: 'Cost (high → low)', fn: (a, b) => (b.costGp ?? -1) - (a.costGp ?? -1) },
  weight: { label: 'Weight', fn: (a, b) => (a.weight ?? Infinity) - (b.weight ?? Infinity) },
}

const DEFAULT_FILTERS = {
  q: '',
  source: 'all',
  categories: [],
  rarities: [],
  attunement: 'any',
  hideVariants: true,
  weaponCategory: [],
  weaponRange: [],
  damageType: '',
  armorCategory: [],
  maxCost: '',
  sort: 'name',
}

function filterItems(items, f, q) {
  const maxCost = f.maxCost === '' ? null : Number(f.maxCost)
  return items.filter((item) => {
    if (q && !`${item.name} ${item.subtitle || ''}`.toLowerCase().includes(q)) return false
    if (f.source !== 'all' && item.source !== f.source) return false
    if (f.categories.length && !f.categories.includes(item.category)) return false
    if (f.rarities.length && !f.rarities.includes(item.rarity)) return false
    if (f.attunement === 'required' && !item.attunement) return false
    if (f.attunement === 'none' && item.attunement) return false
    if (f.hideVariants && item.variant) return false
    if (f.weaponCategory.length && !f.weaponCategory.includes(item.weaponCategory)) return false
    if (f.weaponRange.length && !f.weaponRange.includes(item.weaponRange)) return false
    if (f.damageType && item.damageType !== f.damageType) return false
    if (f.armorCategory.length && !f.armorCategory.includes(item.armorCategory)) return false
    if (maxCost !== null && (item.costGp === null || item.costGp === undefined || item.costGp > maxCost)) return false
    return true
  })
}

function countActive(f) {
  return (
    f.categories.length +
    f.rarities.length +
    f.weaponCategory.length +
    f.weaponRange.length +
    f.armorCategory.length +
    (f.attunement !== 'any') +
    (f.damageType ? 1 : 0) +
    (f.maxCost !== '' ? 1 : 0) +
    (f.source !== 'all' ? 1 : 0)
  )
}

export default function Items() {
  const { data: srdItems, error, loading, reload } = useAsync(getItemList, [])
  const { campaign, update } = useCampaign()
  const { addItemToLoot } = useActions()
  const { confirm, toast } = useUi()
  // Homebrew item editor: open for a new item (null) or an existing one.
  const [itemEditor, setItemEditor] = useState({ open: false, item: null })
  const deleteHomebrew = async (entry) => {
    const ok = await confirm({ title: `Delete ${entry.name}?`, message: 'This homebrew item will be removed from your item pool. Loot piles that already contain it keep their copy.', confirmLabel: 'Delete item', tone: 'danger' })
    if (!ok) return
    update((c) => ({ ...c, loot: { ...c.loot, customItems: c.loot.customItems.filter((x) => x.id !== entry.customId) } }))
    setSelected(null)
    toast(`Deleted ${entry.name}`, { tone: 'success' })
  }
  const [filters, setFilters] = useSessionState('item-filters', DEFAULT_FILTERS)
  const [selected, setSelected] = useState(null)
  const [showFilters, setShowFilters] = useState(false)

  const q = useDebounced(filters.q.trim().toLowerCase(), 150)
  const set = (patch) => setFilters((f) => ({ ...f, ...patch }))

  // Homebrew items from the Loot page are browsable alongside SRD items.
  const items = useMemo(() => {
    const homebrew = campaign.loot.customItems.map((c) => ({
      ...c,
      id: `custom:${c.id}`,
      customId: c.id,
      custom: true,
      source: 'custom',
      category: 'Homebrew', // its own filter category on this page…
      homebrewCategory: c.category, // …while its details show what kind of item it is
      subtitle: itemSubtitle(c),
      costGp: c.valueGp ?? null,
      cost: c.valueGp ? `${c.valueGp} gp` : null,
    }))
    return [...homebrew, ...(srdItems || [])]
  }, [srdItems, campaign.loot.customItems])

  const categoryOptions = useMemo(() => {
    const counts = {}
    items.filter((i) => filters.source === 'all' || i.source === filters.source).forEach((i) => (counts[i.category] = (counts[i.category] || 0) + 1))
    return Object.keys(counts)
      .sort()
      .map((c) => ({ value: c, label: c, count: counts[c] }))
  }, [items, filters.source])

  const results = useMemo(() => filterItems(items, filters, q).sort(SORTS[filters.sort].fn), [items, filters, q])
  const [visible, sentinelRef] = useInfiniteCount(results.length, 60, JSON.stringify({ ...filters, q }))
  const activeCount = countActive(filters)
  const clearFilters = () => setFilters({ ...DEFAULT_FILTERS, q: filters.q, sort: filters.sort })
  // How many search matches the filters are hiding.
  const hiddenByFilters = useMemo(() => {
    if (!q || !activeCount) return 0
    return filterItems(items, { ...DEFAULT_FILTERS, q: filters.q }, q).length - results.length
  }, [items, q, activeCount, filters.q, results.length])

  const showWeapon = filters.source !== 'magic' && (filters.categories.length === 0 || filters.categories.includes('Weapon'))
  const showArmor = filters.source !== 'magic' && (filters.categories.length === 0 || filters.categories.includes('Armor'))
  const showMagic = filters.source !== 'mundane'

  return (
    <div className="compendium">
      <PageHeader
        icon={Shield}
        eyebrow="Compendium"
        title="Items"
        subtitle="Mundane gear, magic items and your homebrew in one place. Find the perfect reward and add it to a loot pile."
        actions={
          <button className="btn btn--gold" onClick={() => setItemEditor({ open: true, item: null })} title="Paste an item from anywhere, or write your own">
            <ClipboardPaste size={16} /> Add homebrew item
          </button>
        }
      />

      <div className="toolbar">
        <SearchInput value={filters.q} onChange={(v) => set({ q: v })} placeholder="Search items…" />
        <Segmented
          label="Item source"
          value={filters.source}
          onChange={(source) => set({ source, categories: [] })}
          options={[
            { value: 'all', label: 'All' },
            { value: 'mundane', label: 'Mundane' },
            { value: 'magic', label: 'Magic' },
            { value: 'custom', label: 'Homebrew' },
          ]}
        />
        <label className="toolbar__sort">
          <ArrowUpDown size={15} aria-hidden="true" />
          <Autocomplete label="Sort items" value={filters.sort} onChange={(sort) => set({ sort })} options={Object.entries(SORTS).map(([key, s]) => ({ value: key, label: s.label }))} />
        </label>
        <button className={cx('btn btn--subtle toolbar__filters-toggle', activeCount && 'has-active')} onClick={() => setShowFilters((s) => !s)}>
          <Filter size={16} /> Filters {activeCount > 0 && <span className="badge badge--gold">{activeCount}</span>}
        </button>
      </div>

      <div className="compendium__layout">
        <aside className={cx('filters card', showFilters && 'is-open')} aria-label="Item filters">
          <div className="filters__header">
            <h2>Filters</h2>
            {activeCount > 0 && (
              <button className="btn btn--ghost btn--sm" onClick={clearFilters}>
                <X size={14} /> Clear all
              </button>
            )}
          </div>

          <section className="filters__section">
            <h3>Category</h3>
            <ChipGroup size="sm" options={categoryOptions} value={filters.categories} onChange={(categories) => set({ categories })} />
          </section>

          {showMagic && (
            <>
              <section className="filters__section">
                <h3>Rarity</h3>
                <ChipGroup size="sm" options={RARITIES} value={filters.rarities} onChange={(rarities) => set({ rarities })} />
              </section>
              <section className="filters__section">
                <h3>Attunement</h3>
                <Segmented
                  size="sm"
                  label="Attunement"
                  value={filters.attunement}
                  onChange={(attunement) => set({ attunement })}
                  options={[
                    { value: 'any', label: 'Any' },
                    { value: 'required', label: 'Required' },
                    { value: 'none', label: 'None' },
                  ]}
                />
              </section>
              <section className="filters__section">
                <ChipGroup
                  size="sm"
                  options={[{ value: 'hide', label: 'Hide +1/+2/+3 variants' }]}
                  value={filters.hideVariants ? ['hide'] : []}
                  onChange={(v) => set({ hideVariants: v.includes('hide') })}
                />
              </section>
            </>
          )}

          {showWeapon && (
            <section className="filters__section">
              <h3>Weapons</h3>
              <ChipGroup size="sm" options={['Simple', 'Martial']} value={filters.weaponCategory} onChange={(weaponCategory) => set({ weaponCategory })} />
              <ChipGroup size="sm" options={['Melee', 'Ranged']} value={filters.weaponRange} onChange={(weaponRange) => set({ weaponRange })} />
              <Autocomplete
                label="Damage type"
                value={filters.damageType}
                onChange={(damageType) => set({ damageType })}
                options={[{ value: '', label: 'Any damage type' }, 'Bludgeoning', 'Piercing', 'Slashing']}
              />
            </section>
          )}

          {showArmor && (
            <section className="filters__section">
              <h3>Armor</h3>
              <ChipGroup size="sm" options={['Light', 'Medium', 'Heavy', 'Shield']} value={filters.armorCategory} onChange={(armorCategory) => set({ armorCategory })} />
            </section>
          )}

          <section className="filters__section">
            <h3>Max cost</h3>
            <div className="input-affix">
              <input
                className="input"
                type="number"
                min="0"
                placeholder="No limit"
                value={filters.maxCost}
                onChange={(e) => set({ maxCost: e.target.value })}
                aria-label="Maximum cost in gold"
              />
              <span>gp</span>
            </div>
            <p className="field__hint">Magic items have no SRD price, so a cost limit hides them.</p>
          </section>
        </aside>

        <section className="compendium__results" aria-live="polite">
          {error && <ErrorState error={error} onRetry={reload} />}
          {loading && <LoadingState label="Opening the armory…" />}
          {srdItems && (
            <>
              <p className="results-count">
                <strong>{results.length}</strong> of {items.length} items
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
                <EmptyState icon={Coins} title="The shelves are bare">
                  No items match those filters.
                </EmptyState>
              ) : (
                <div className="item-list card">
                  {results.slice(0, visible).map((item) => {
                    const Icon = CATEGORY_ICONS[item.category] || Backpack
                    return (
                      <div key={item.id} className="item-row" role="button" tabIndex={0} onClick={() => setSelected(item)} onKeyDown={(e) => e.key === 'Enter' && setSelected(item)}>
                        <span className={cx('item-row__icon', item.source === 'magic' && 'is-magic', item.source === 'custom' && 'is-custom')}>
                          <Icon size={18} />
                        </span>
                        <div className="item-row__main">
                          <span className="item-row__name">{item.name}</span>
                          <span className="item-row__sub">{item.subtitle || item.category}</span>
                        </div>
                        <div className="item-row__meta">
                          {item.rarity && <RarityBadge rarity={item.rarity} />}
                          {item.attunement && <span className="badge badge--purple">Attune</span>}
                          {item.damage && <span className="badge">{item.damage}</span>}
                          {item.armorClass && <span className="badge">AC {item.armorClass}</span>}
                          {item.cost && <span className="badge badge--gold">{item.cost}</span>}
                          {item.weight ? <span className="faint small">{item.weight} lb</span> : null}
                        </div>
                        <button
                          className="btn btn--ghost btn--sm item-row__add"
                          onClick={(e) => {
                            e.stopPropagation()
                            addItemToLoot(item)
                          }}
                          title="Add to loot pile"
                        >
                          <Plus size={15} /> Loot
                        </button>
                      </div>
                    )
                  })}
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
            <button className="btn btn--primary btn--sm" onClick={() => addItemToLoot(selected)}>
              <Coins size={15} /> Add to loot
            </button>
          )
        }
      >
        {selected && <ItemDetail item={selected} />}
        {selected?.custom && (
          <div className="row homebrew-actions">
            <button className="btn btn--subtle btn--sm" onClick={() => setItemEditor({ open: true, item: campaign.loot.customItems.find((c) => c.id === selected.customId) || null })}>
              <Pencil size={14} /> Edit item
            </button>
            <button className="btn btn--ghost btn--sm" onClick={() => deleteHomebrew(selected)}>
              <Trash2 size={14} /> Delete
            </button>
          </div>
        )}
      </Drawer>

      <HomebrewItemEditor
        open={itemEditor.open}
        editing={itemEditor.item}
        onClose={() => setItemEditor({ open: false, item: null })}
        onSaved={() => setSelected(null)}
      />
    </div>
  )
}
