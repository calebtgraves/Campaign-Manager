/**
 * Loot generator and treasure piles. Roll DMG-style individual or hoard
 * treasure, tune every knob (tier, coin multiplier, rarity weights,
 * categories, gems, trinkets, homebrew), lock what you like and re-roll the rest.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Award, Coins, Copy, Dices, Eye, Gem, Pencil, ScrollText, Lock, LockOpen, PackagePlus, Plus, RefreshCw, Save, Sparkles, Trash2, Wand2, FolderOpen, SlidersHorizontal } from 'lucide-react'
import { getItemList } from '../lib/api'
import { itemSubtitle } from '../lib/itemParser'
import { useSpellList } from '../state/useSpells'
import HomebrewItemEditor from '../components/HomebrewItemEditor'
import { useAsync } from '../lib/hooks'
import { assignScrollSpells, COINS, DEFAULT_RARITY_WEIGHTS, defaultLootConfig, generateLoot, pileToText, pileValue, randomScrollSpell, rerollItem, scrollLevel, toPileItem } from '../lib/loot'
import { TIER_LABELS } from '../lib/rules'
import { getTreasureTables } from '../lib/tables'
import { cx, formatRealTime, uid } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useHomebrewItems } from '../state/LibraryContext'
import { useUi } from '../state/UiContext'
import { ItemPicker } from '../components/Pickers'
import CoinTypes, { enabledCoins } from '../components/CoinTypes'
import { ChipGroup, EmptyState, Field, OpenTarget, PageHeader, RarityBadge, Segmented, Stepper, Toggle } from '../components/ui'
import '../styles/loot.css'
import Autocomplete from '../components/Autocomplete'
import { AwardLootDialog, DmPartyLoot } from '../components/PartyLoot'

const MAGIC_CATEGORIES = ['Armor', 'Weapon', 'Ammunition', 'Potion', 'Ring', 'Rod', 'Scroll', 'Staff', 'Wand', 'Wondrous Items']
const RARITIES = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary']
const KIND_ICONS = { magic: Sparkles, gem: Gem, art: Award, trinket: Wand2 }

function emptyPile() {
  return { id: uid(), name: 'Treasure', coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, items: [], createdAt: Date.now() }
}

/** The spell on a spell scroll: picked at random for its level, changeable from the list or re-rolled. */
function ScrollSpell({ item, options, loading, onChange, onReroll, onView }) {
  const level = scrollLevel(item)
  const locked = item.locked
  return (
    <div className="loot-item__spell">
      <ScrollText size={14} aria-hidden="true" />
      <span className="loot-item__spell-label">{level === 0 ? 'Cantrip' : 'Spell'}</span>
      <span className="loot-item__spell-select" title={locked ? 'Unlock the item to change its spell' : undefined}>
        <Autocomplete
          label={`Spell on ${item.name}`}
          value={item.spell?.index || ''}
          disabled={loading}
          readOnly={locked}
          placeholder={loading ? 'Loading spells…' : 'Choose a spell…'}
          options={options.map((s) => ({ value: s.index, label: s.name, meta: s.school }))}
          onChange={(index) => {
            const spell = options.find((s) => s.index === index)
            if (spell) onChange({ index: spell.index, name: spell.name, level: spell.level })
          }}
        />
      </span>
      <button className="icon-toggle" onClick={onReroll} disabled={loading || locked} title={locked ? 'Unlock the item to change its spell' : 'Random spell of this level'}>
        <RefreshCw size={14} />
      </button>
      <button className="icon-toggle" onClick={onView} disabled={!item.spell} title={item.spell ? `View ${item.spell.name}` : undefined} aria-label="View spell">
        <Eye size={14} />
      </button>
    </div>
  )
}

export default function Loot() {
  const { campaign, update, addLog } = useCampaign()
  const { toast, openDetails } = useUi()
  const [renamingId, setRenamingId] = useState(null)
  const location = useLocation()
  const navigate = useNavigate()
  const { data: items } = useAsync(getItemList, [])
  const { data: tables } = useAsync(getTreasureTables, [])
  const { data: spells } = useSpellList() // SRD + homebrew, so scrolls can hold homebrew spells
  // Homebrew item editor: open for a new item (null) or an existing one.
  const [itemEditor, setItemEditor] = useState({ open: false, item: null })
  const newItem = () => setItemEditor({ open: true, item: null })
  const [showWeights, setShowWeights] = useState(false)
  const handledCombat = useRef(false)

  const { loot } = campaign
  const homebrewItems = useHomebrewItems()
  const customItems = homebrewItems.items
  const coinTypes = enabledCoins(campaign)
  const config = loot.config
  const pile = loot.draft || emptyPile()
  const ready = Boolean(items && tables)

  const setLoot = (fn) => update((c) => ({ ...c, loot: fn(c.loot) }))
  const setConfig = (patch) => setLoot((l) => ({ ...l, config: { ...l.config, ...patch } }))
  const setPile = (fn) => setLoot((l) => ({ ...l, draft: fn(l.draft || emptyPile()) }))

  const roll = (cfg = config) => {
    if (!ready) return
    const result = generateLoot({ ...cfg, enabledCoins: coinTypes }, items, tables, customItems, pile)
    setPile((p) => ({ ...p, coins: result.coins, items: result.items }))
  }

  // Arriving from "End & roll loot" in combat: preconfigure and roll once.
  useEffect(() => {
    const fromCombat = location.state?.fromCombat
    if (!fromCombat || !ready || handledCombat.current) return
    handledCombat.current = true
    const cfg = {
      ...config,
      mode: 'individual',
      tier: fromCombat.tier,
      creatures: fromCombat.creatures,
      rarityWeights: { ...DEFAULT_RARITY_WEIGHTS[fromCombat.tier] },
    }
    setConfig(cfg)
    setLoot((l) => ({ ...l, draft: { ...emptyPile(), name: `Spoils: ${fromCombat.name || 'combat'}` } }))
    const result = generateLoot({ ...cfg, enabledCoins: coinTypes }, items, tables, customItems, null)
    setPile((p) => ({ ...p, coins: result.coins, items: result.items }))
    navigate('.', { replace: true, state: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, location.state])

  const setTier = (tier) => setConfig({ tier, rarityWeights: { ...DEFAULT_RARITY_WEIGHTS[tier] } })

  // Spell scrolls get a spell of their level, however they arrived (rolled, re-rolled, added by hand,
  // or from combat). Scrolls that already have one (e.g. locked, or chosen by the DM) keep it.
  useEffect(() => {
    if (!spells || !loot.draft) return
    const items = assignScrollSpells(loot.draft.items, spells)
    if (items !== loot.draft.items) setPile((p) => ({ ...p, items: assignScrollSpells(p.items, spells) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spells, loot.draft?.items])
  const spellsByLevel = useMemo(() => {
    const map = {}
    for (const s of spells || []) (map[s.level] ||= []).push(s)
    return map
  }, [spells])

  const patchItem = (id, patch) => setPile((p) => ({ ...p, items: p.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }))
  const removeItem = (id) => setPile((p) => ({ ...p, items: p.items.filter((i) => i.id !== id) }))
  const rerollOne = (item) => {
    const next = rerollItem(item, config, items, tables, customItems)
    setPile((p) => ({ ...p, items: p.items.map((i) => (i.id === item.id ? { ...next, id: item.id } : i)) }))
  }

  const savePile = () => {
    setLoot((l) => {
      const exists = l.piles.some((p) => p.id === pile.id)
      const saved = { ...pile, savedAt: Date.now() }
      return { ...l, piles: exists ? l.piles.map((p) => (p.id === pile.id ? saved : p)) : [saved, ...l.piles] }
    })
    toast(`Saved “${pile.name}”`, { tone: 'success' })
  }

  // Linked party members (players who joined with a character) can be handed loot on the Award screen.
  const members = campaign.party.filter((m) => m.tracking === 'linked' && m.characterId && m.active !== false)
  const [awarding, setAwarding] = useState(false)

  /** After the Award screen: the journal entry (with who got what) and the pile marked awarded. */
  const awarded = ({ shares }) => {
    const handed = shares.length > 1 || (shares.length === 1 && shares[0].name !== 'Party loot')
    const body = [pileToText(pile), handed && shares.map((s) => `${s.name}: ${s.text}`).join('\n')].filter(Boolean).join('\n\n')
    addLog({ type: 'loot', title: `Treasure found: ${pile.name}`, body, pileId: pile.id })
    setLoot((l) => {
      const awarded = { ...pile, awardedAt: Date.now(), savedAt: Date.now() }
      const exists = l.piles.some((p) => p.id === pile.id)
      return { ...l, piles: exists ? l.piles.map((p) => (p.id === pile.id ? awarded : p)) : [awarded, ...l.piles], draft: emptyPile() }
    })
    toast('Treasure awarded: it’s in the party loot and the journal', { tone: 'success', action: { label: 'Journal', onClick: () => navigate('/journal') } })
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${pile.name}\n${pileToText(pile)}`)
      toast('Loot copied', { tone: 'success' })
    } catch {
      toast('Clipboard unavailable', { tone: 'danger' })
    }
  }

  const total = pileValue(pile)
  const magicCount = pile.items.filter((i) => i.kind === 'magic').length
  const weightTotal = useMemo(() => Object.values(config.rarityWeights).reduce((s, w) => s + Number(w), 0) || 1, [config.rarityWeights])

  return (
    <div className="loot">
      <PageHeader
        icon={Coins}
        eyebrow="Your world"
        title="Loot"
        subtitle="Generate treasure from the DMG tables, tweak everything, and award it to the party."
        actions={
          <button className="btn btn--subtle" onClick={newItem}>
            <PackagePlus size={16} /> Homebrew item
          </button>
        }
      />

      <div className="loot__layout">
        {/* ---------------- Config ---------------- */}
        <aside className="loot-config card card--pad">
          <h2 className="card__title">
            <SlidersHorizontal size={18} /> Generator
          </h2>

          <Field label="Treasure type">
            <Segmented
              value={config.mode}
              onChange={(mode) => setConfig({ mode })}
              label="Treasure type"
              options={[
                { value: 'individual', label: 'Individual' },
                { value: 'hoard', label: 'Hoard' },
              ]}
            />
          </Field>

          <Field label="Challenge tier">
            <div className="tier-grid">
              {TIER_LABELS.map((label, tier) => (
                <button key={label} className={cx('tier-option', config.tier === tier && 'is-active')} onClick={() => setTier(tier)}>
                  {label}
                </button>
              ))}
            </div>
          </Field>

          {config.mode === 'individual' && (
            <Field label="Creatures carrying coin">
              <Stepper value={config.creatures} onChange={(creatures) => setConfig({ creatures })} min={1} max={30} />
            </Field>
          )}

          <Field label={`Coin amount · ${config.coinMultiplier}%`} hint="Scale coin rolls for a stingy or generous campaign.">
            <input type="range" className="range" min="0" max="300" step="10" value={config.coinMultiplier} onChange={(e) => setConfig({ coinMultiplier: Number(e.target.value) })} />
          </Field>

          <div className="stack stack--sm">
            <Toggle checked={config.includeCoins} onChange={(includeCoins) => setConfig({ includeCoins })} label="Coins" />
            {config.includeCoins && (
              <div className="loot-coin-types">
                <CoinTypes />
                <p className="field__hint">Coins you turn off are converted into the ones you use, so treasure keeps its value. Also in Campaign settings.</p>
              </div>
            )}
            {config.mode === 'hoard' && <Toggle checked={config.includeValuables} onChange={(includeValuables) => setConfig({ includeValuables })} label="Gems & art objects" />}
            <Toggle checked={config.includeMagic} onChange={(includeMagic) => setConfig({ includeMagic })} label="Magic items" />
            <Toggle checked={config.useCustomPool} onChange={(useCustomPool) => setConfig({ useCustomPool })} label="Include homebrew items" description={`${customItems.length} in your pool`} />
          </div>

          {config.includeMagic && (
            <>
              <Field label="Magic items">
                <div className="row">
                  <Segmented
                    size="sm"
                    value={config.magicCount === 'auto' ? 'auto' : 'fixed'}
                    onChange={(v) => setConfig({ magicCount: v === 'auto' ? 'auto' : 1 })}
                    label="Magic item count"
                    options={[
                      { value: 'auto', label: 'Auto' },
                      { value: 'fixed', label: 'Exactly' },
                    ]}
                  />
                  {config.magicCount !== 'auto' && <Stepper value={Number(config.magicCount)} onChange={(magicCount) => setConfig({ magicCount })} min={0} max={12} />}
                </div>
              </Field>

              <div className="field">
                <button className="weights-toggle" onClick={() => setShowWeights((s) => !s)}>
                  <span className="field__label">Rarity odds</span>
                  <span className="rarity-bar" aria-hidden="true">
                    {RARITIES.map((r) => (
                      <span key={r} className={`rarity-bar__seg rarity-bar__seg--${r.toLowerCase().replace(' ', '-')}`} style={{ flex: Number(config.rarityWeights[r]) || 0 }} />
                    ))}
                  </span>
                </button>
                {showWeights && (
                  <div className="weights">
                    {RARITIES.map((r) => (
                      <label key={r} className="weights__row">
                        <RarityBadge rarity={r} />
                        <input
                          type="range"
                          className="range"
                          min="0"
                          max="100"
                          value={config.rarityWeights[r] || 0}
                          onChange={(e) => setConfig({ rarityWeights: { ...config.rarityWeights, [r]: Number(e.target.value) } })}
                        />
                        <span className="mono small">{Math.round(((config.rarityWeights[r] || 0) / weightTotal) * 100)}%</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <Field label="Magic item categories" hint="None selected = any category">
                <ChipGroup size="sm" options={MAGIC_CATEGORIES} value={config.magicCategories} onChange={(magicCategories) => setConfig({ magicCategories })} />
              </Field>
              <Toggle checked={config.allowVariants} onChange={(allowVariants) => setConfig({ allowVariants })} label="Allow +1/+2/+3 variants" />
            </>
          )}

          <div className="form-grid">
            <Field label="Mundane gear">
              <Stepper value={config.mundaneCount} onChange={(mundaneCount) => setConfig({ mundaneCount })} min={0} max={10} />
            </Field>
            <Field label="Trinkets">
              <Stepper value={config.trinketCount} onChange={(trinketCount) => setConfig({ trinketCount })} min={0} max={10} />
            </Field>
          </div>

          <div className="row">
            <button className="btn btn--ghost btn--sm" onClick={() => setConfig(defaultLootConfig(config.tier))}>
              Reset settings
            </button>
          </div>
        </aside>

        {/* ---------------- Pile ---------------- */}
        <section className="loot-pile">
          <div className="card loot-pile__card">
            <header className="loot-pile__header">
              <input className="loot-pile__name" value={pile.name} onChange={(e) => setPile((p) => ({ ...p, name: e.target.value }))} aria-label="Loot pile name" />
              <button className="btn btn--primary btn--lg" onClick={() => roll()} disabled={!ready}>
                <Dices size={18} /> {!ready ? 'Loading tables…' : pile.items.length || Object.values(pile.coins).some(Boolean) ? 'Re-roll' : 'Roll treasure'}
              </button>
            </header>

            <div className="coin-row">
              {COINS.filter((coin) => coinTypes.includes(coin) || pile.coins[coin] > 0).map((coin) => (
                <label key={coin} className={cx('coin', `coin--${coin}`)}>
                  <span className="coin__face">{coin}</span>
                  <input
                    type="number"
                    min="0"
                    value={pile.coins[coin]}
                    onChange={(e) => setPile((p) => ({ ...p, coins: { ...p.coins, [coin]: Math.max(0, Number(e.target.value) || 0) } }))}
                    aria-label={`${coin} amount`}
                  />
                </label>
              ))}
              <button
                className={cx('icon-toggle coin-lock', pile.coinsLocked && 'is-on')}
                onClick={() => setPile((p) => ({ ...p, coinsLocked: !p.coinsLocked }))}
                title={pile.coinsLocked ? 'Coins locked (re-roll keeps them)' : 'Lock coins'}
              >
                {pile.coinsLocked ? <Lock size={15} /> : <LockOpen size={15} />}
              </button>
            </div>

            <div className="loot-pile__items">
              {pile.items.length === 0 ? (
                <p className="muted small loot-pile__empty">No items yet — roll some treasure or add items below. Locked items survive re-rolls.</p>
              ) : (
                <ul>
                  {pile.items.map((item) => {
                    const Icon = KIND_ICONS[item.kind] || PackagePlus
                    return (
                      <li key={item.id} className={cx('loot-item', item.locked && 'is-locked', `loot-item--${item.kind}`)}>
                        {renamingId === item.id ? (
                          <div className="loot-item__rename grow">
                            <span className="loot-item__icon">
                              <Icon size={16} />
                            </span>
                            <input
                              className="input loot-item__name"
                              value={item.name}
                              autoFocus
                              onChange={(e) => patchItem(item.id, { name: e.target.value })}
                              onBlur={() => setRenamingId(null)}
                              onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()}
                              aria-label="Item name"
                            />
                          </div>
                        ) : (
                          <OpenTarget onClick={() => openDetails({ type: 'loot', entry: item })} title={`View ${item.name}`}>
                            <span className="loot-item__icon">
                              <Icon size={16} />
                            </span>
                            <span className="grow">
                              <span className="open-target__title">{item.name}</span>
                              <span className="loot-item__meta">
                                {item.rarity && <RarityBadge rarity={item.rarity} />}
                                {item.attunement && <span className="badge badge--purple">Attunement</span>}
                                {item.kind === 'gem' && <span className="badge">Gemstone</span>}
                                {item.kind === 'art' && <span className="badge">Art object</span>}
                                {item.kind === 'trinket' && <span className="badge">Trinket</span>}
                                {item.customId && <span className="badge badge--gold">Homebrew</span>}
                                {item.valueGp ? <span className="faint small">{item.valueGp.toLocaleString()} gp each</span> : null}
                              </span>
                            </span>
                          </OpenTarget>
                        )}
                        <Stepper value={item.quantity || 1} onChange={(quantity) => patchItem(item.id, { quantity })} min={1} max={99} label="Quantity" />
                        <div className="loot-item__actions">
                          <button className="icon-toggle" onClick={() => setRenamingId(item.id)} title="Rename">
                            <Pencil size={14} />
                          </button>
                          <button className={cx('icon-toggle', item.locked && 'is-on')} onClick={() => patchItem(item.id, { locked: !item.locked })} title={item.locked ? 'Unlock' : 'Lock'}>
                            {item.locked ? <Lock size={14} /> : <LockOpen size={14} />}
                          </button>
                          <button className="icon-toggle" onClick={() => rerollOne(item)} title="Re-roll this item" disabled={!ready}>
                            <RefreshCw size={14} />
                          </button>
                          <button className="icon-toggle" onClick={() => removeItem(item.id)} title="Remove">
                            <Trash2 size={14} />
                          </button>
                        </div>
                        {scrollLevel(item) !== null && (
                          <ScrollSpell
                            item={item}
                            options={spellsByLevel[scrollLevel(item)] || []}
                            loading={!spells}
                            onChange={(spell) => patchItem(item.id, { spell })}
                            onReroll={() => patchItem(item.id, { spell: randomScrollSpell(scrollLevel(item), spells) })}
                            onView={() => openDetails({ type: 'spell', index: item.spell.index, name: item.spell.name })}
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
              <ItemPicker customItems={customItems} onSelect={(item) => setPile((p) => ({ ...p, items: [...p.items, toPileItem(item)] }))} placeholder="Add a specific item…" />
            </div>

            <footer className="loot-pile__footer">
              <div className="loot-total">
                <span>Total value</span>
                <strong>{Math.round(total).toLocaleString()} gp</strong>
                {magicCount > 0 && <small>+ {magicCount} magic item{magicCount === 1 ? '' : 's'} (priceless)</small>}
              </div>
              <div className="row row--wrap">
                <button className="btn btn--ghost" onClick={() => setPile(() => emptyPile())}>
                  <Plus size={16} /> New pile
                </button>
                <button className="btn btn--ghost" onClick={copy}>
                  <Copy size={16} /> Copy
                </button>
                <button className="btn btn--subtle" onClick={savePile}>
                  <Save size={16} /> Save
                </button>
                <button className="btn btn--gold" onClick={() => setAwarding(true)}>
                  <Award size={16} /> Award to party
                </button>
              </div>
            </footer>
          </div>

          <div className="loot-lower">
            <DmPartyLoot partyLoot={campaign.partyLoot} members={members} campaignId={campaign.id} />

            <div className="card">
              <div className="card__header">
                <h2 className="card__title">
                  <FolderOpen size={18} /> Saved piles
                </h2>
              </div>
              <div className="card__body">
                {loot.piles.length === 0 ? (
                  <p className="muted small">Saved and awarded piles appear here.</p>
                ) : (
                  <ul className="pile-list">
                    {loot.piles.map((p) => (
                      <li key={p.id}>
                        <button className="grow" onClick={() => setLoot((l) => ({ ...l, draft: { ...p } }))}>
                          <strong>{p.name}</strong>
                          <span className="faint small">
                            {Math.round(pileValue(p)).toLocaleString()} gp · {p.items.length} item{p.items.length === 1 ? '' : 's'} · {formatRealTime(p.savedAt || p.createdAt)}
                          </span>
                        </button>
                        {p.awardedAt && <span className="badge badge--green">Awarded</span>}
                        <button className="icon-toggle" onClick={() => setLoot((l) => ({ ...l, piles: l.piles.filter((x) => x.id !== p.id) }))} title="Delete">
                          <Trash2 size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card__header">
                <h2 className="card__title">
                  <PackagePlus size={18} /> Homebrew pool
                </h2>
                <button className="btn btn--ghost btn--sm" onClick={newItem}>
                  <Plus size={14} /> Add
                </button>
              </div>
              <div className="card__body">
                {customItems.length === 0 ? (
                  <EmptyState icon={PackagePlus} title="No homebrew yet">
                    Add your own items and the generator can roll them alongside SRD treasure.
                  </EmptyState>
                ) : (
                  <ul className="pile-list">
                    {customItems.map((c) => (
                      <li key={c.id}>
                        <OpenTarget onClick={() => openDetails({ type: 'item', item: { ...c, id: `custom:${c.id}`, source: 'custom', custom: true } })} title={`View ${c.name}`}>
                          <span className="grow">
                            <span className="open-target__title">{c.name}</span>
                            <span className="open-target__meta" style={{ textTransform: 'none' }}>{itemSubtitle(c)}</span>
                          </span>
                        </OpenTarget>
                        <button className="icon-toggle" onClick={() => setPile((p) => ({ ...p, items: [...p.items, toPileItem({ ...c, custom: true })] }))} title="Add to pile">
                          <Plus size={14} />
                        </button>
                        <button className="icon-toggle" onClick={() => setItemEditor({ open: true, item: c })} title="Edit">
                          <Pencil size={14} />
                        </button>
                        <button className="icon-toggle" onClick={() => homebrewItems.remove(c.id)} title="Delete">
                          <Trash2 size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {awarding && <AwardLootDialog open pile={pile} itemList={items || []} homebrew={customItems} members={members} campaignId={campaign.id} onAwarded={awarded} onClose={() => setAwarding(false)} />}
      <HomebrewItemEditor open={itemEditor.open} editing={itemEditor.item} onClose={() => setItemEditor({ open: false, item: null })} />
    </div>
  )
}
