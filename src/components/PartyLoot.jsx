/**
 * Party loot (lib/partyLoot.js, worker/domain/partyLoot.js): the pile every player in a campaign
 * can see. Here:
 *  - AwardLootDialog: the DM's Award screen. Everything starts in party loot; the DM drags items
 *    (or uses each item's Move button) onto players and types in coins for them, then awards it all at once.
 *  - DmPartyLoot: the pile on the DM's Loot page, with Give and Remove.
 *  - PlayerPartyLoot: the pile in a player's campaign panel, with Take.
 *  - PartyLootProvider / usePartyLoot: a player's moves (take, put in, give), used by the panel and the sheet.
 *  - LootMoveDialog: how many, which coins, and where to.
 * Every move is one server operation; the app never saves the pile as a campaign section.
 */
import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { ArrowRight, Coins, Gift, GripVertical, HandCoins, Package, ScrollText, Trash2, Users } from 'lucide-react'
import * as api from '../lib/campaignApi'
import { inventoryDetails } from '../lib/character'
import { COINS } from '../lib/loot'
import { addCoins, coinsText, emptyCoins, hasCoins, itemText, pileItemEntry, takeCoins } from '../lib/partyLoot'
import { cx, formatRealTime, uid } from '../lib/util'
import { useCharacters } from '../state/CharacterContext'
import { useUi } from '../state/UiContext'
import { Modal, OpenTarget, RarityBadge, Stepper } from './ui'

const int = (v) => Math.max(0, Math.floor(Number(v) || 0))

/* ---------- shared pieces ---------- */

/** Coin inputs, each capped at what's available (max: coins, or null for no cap). */
function CoinInputs({ value, onChange, max = null, label = '' }) {
  const kinds = max ? COINS.filter((k) => int(max[k]) > 0 || int(value[k]) > 0) : COINS
  if (!kinds.length) return <p className="faint small">No coins.</p>
  return (
    <div className="loot-coins">
      {kinds.map((k) => (
        <label key={k} className="loot-coins__coin">
          <span className="loot-coins__name">{k}</span>
          <input
            className="input loot-coins__input"
            inputMode="numeric"
            aria-label={`${label}${k}`}
            value={value[k] || ''}
            placeholder="0"
            onChange={(e) => {
              const n = int(e.target.value.replace(/\D/g, ''))
              onChange({ ...value, [k]: max ? Math.min(n, int(max[k])) : n })
            }}
          />
          {max && <span className="faint small">of {int(max[k]).toLocaleString()}</span>}
        </label>
      ))}
    </div>
  )
}

/** One item: opens its details. */
function LootItemName({ entry, count = entry.count }) {
  const { openDetails } = useUi()
  return (
    <OpenTarget className="loot-entry__name" onClick={() => openDetails(inventoryDetails(entry))} title={`View ${entry.name}`}>
      <span className="grow">
        <span className="open-target__title">{itemText(entry, count)}</span>
        {(entry.rarity || entry.attunement) && (
          <span className="open-target__meta">
            {entry.rarity && <RarityBadge rarity={entry.rarity} />}
            {entry.attunement && <span className="faint small"> attunement</span>}
          </span>
        )}
      </span>
    </OpenTarget>
  )
}

/** The pile's recent moves. */
function LootLog({ log, shown = 6 }) {
  if (!log?.length) return null
  return (
    <details className="loot-log">
      <summary className="faint small">
        <ScrollText size={13} aria-hidden="true" /> Recent ({Math.min(log.length, 30)})
      </summary>
      <ul>
        {log.slice(0, Math.max(shown, 30)).map((l) => (
          <li key={l.id} className="small">
            <span className="faint">{formatRealTime(l.at)}</span> {l.text}
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * How many of an item, which coins, and where to. item: an entry (or null); coins: the coins
 * available (or null); destinations: [{ value, label }] (or null). onSubmit({ count, coins, to })
 * resolves true when done (the dialog closes).
 */
export function LootMoveDialog({ open, title, item = null, coins = null, destinations = null, confirmLabel = 'Move', onSubmit, onClose }) {
  const [count, setCount] = useState(item?.count || 1)
  const [picked, setPicked] = useState(emptyCoins())
  const [to, setTo] = useState(destinations?.[0]?.value ?? null)
  const [busy, setBusy] = useState(false)
  const nothing = !item && !hasCoins(picked)
  const submit = async () => {
    if (nothing || busy) return
    setBusy(true)
    const done = await onSubmit({ count: item ? count : undefined, coins: coins ? picked : undefined, to })
    setBusy(false)
    if (done) onClose()
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--gold" onClick={submit} disabled={nothing || busy || (destinations && !to)}>
            {busy ? 'Moving…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="stack">
        {item && (
          <div className="loot-move__item">
            <strong>{item.name}</strong>
            {item.count > 1 && <Stepper value={count} onChange={setCount} min={1} max={item.count} label={`How many ${item.name}`} />}
          </div>
        )}
        {coins && <CoinInputs value={picked} onChange={setPicked} max={coins} />}
        {destinations && (
          <div className="loot-move__to" role="radiogroup" aria-label="Where to">
            {destinations.map((d) => (
              <button key={d.value} type="button" role="radio" aria-checked={to === d.value} className={cx('chip', to === d.value && 'is-active')} onClick={() => setTo(d.value)}>
                {d.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ---------- the DM's Award screen ---------- */

/**
 * pile: the Loot page's pile; itemList / homebrew: to turn its items into inventory entries.
 * members: the linked party members [{ id, name, playerName, characterId }].
 * onAwarded({ shares: [{ name, text }] }) after the server has it (the page writes the journal).
 */
export function AwardLootDialog({ open, pile, itemList, homebrew, members, campaignId, onAwarded, onClose }) {
  const { toast } = useUi()
  // Units: stacks of a pile item and where they're going ('party' or a characterId).
  const [units, setUnits] = useState(() => pile.items.map((item) => ({ key: uid(), item, count: int(item.quantity) || 1, to: 'party' })))
  const [coinShares, setCoinShares] = useState({}) // { [characterId]: coins }
  const [over, setOver] = useState(null)
  const [moving, setMoving] = useState(null) // { key, count }
  const [busy, setBusy] = useState(false)

  const given = Object.values(coinShares).reduce((sum, c) => addCoins(sum, c), emptyCoins())
  const left = (() => {
    try {
      return takeCoins(pile.coins, given)
    } catch {
      return emptyCoins()
    }
  })()

  /** Moves `count` of a unit to a column, joining a stack of the same item already there. */
  const move = (key, to, count) => {
    setUnits((list) => {
      const unit = list.find((u) => u.key === key)
      if (!unit || unit.to === to) return list
      const n = Math.min(count ?? unit.count, unit.count)
      let next = n === unit.count ? list.filter((u) => u.key !== key) : list.map((u) => (u.key === key ? { ...u, count: u.count - n } : u))
      const there = next.find((u) => u.to === to && u.item.id === unit.item.id)
      next = there ? next.map((u) => (u === there ? { ...u, count: u.count + n } : u)) : [...next, { key: uid(), item: unit.item, count: n, to }]
      return next
    })
    setMoving(null)
  }

  const splitCoins = () => {
    if (!members.length) return
    const each = Object.fromEntries(COINS.map((k) => [k, Math.floor(int(pile.coins[k]) / members.length)]))
    setCoinShares(Object.fromEntries(members.map((m) => [m.characterId, each])))
  }

  const columns = [{ id: 'party', name: 'Party loot', note: 'Everyone can take from it' }, ...members.map((m) => ({ id: m.characterId, name: m.name, note: m.playerName }))]

  const award = async () => {
    setBusy(true)
    const entries = (to) => units.filter((u) => u.to === to).map((u) => pileItemEntry({ ...u.item, quantity: u.count }, itemList, homebrew))
    const shares = members.map((m) => ({ characterId: m.characterId, coins: coinShares[m.characterId] || emptyCoins(), items: entries(m.characterId) })).filter((s) => s.items.length || hasCoins(s.coins))
    try {
      await api.dmLootMove(campaignId, { action: 'award', name: pile.name, pile: { coins: left, items: entries('party') }, shares })
    } catch (error) {
      setBusy(false)
      toast(`Couldn’t award the loot: ${error.message}`, { tone: 'danger', duration: 8000 })
      return
    }
    const named = (id) => members.find((m) => m.characterId === id)?.name || 'Someone'
    const text = (list, coins) => [coinsText(coins), ...list.map((e) => itemText(e))].filter(Boolean).join(', ')
    onAwarded({ shares: [...shares.map((s) => ({ name: named(s.characterId), text: text(s.items, s.coins) })), { name: 'Party loot', text: text(entries('party'), left) }].filter((s) => s.text) })
    setBusy(false)
    onClose()
  }

  const unitRow = (u) => {
    const others = columns.filter((col) => col.id !== u.to)
    const isMoving = moving?.key === u.key
    return (
      <li
        key={u.key}
        className={cx('award-unit', isMoving && 'is-moving')}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', u.key)
          e.dataTransfer.effectAllowed = 'move'
        }}
      >
        <div className="award-unit__row">
          <GripVertical size={14} className="award-unit__grip" aria-hidden="true" />
          <LootItemName entry={{ ...pileItemEntry(u.item, itemList, homebrew), id: u.key }} count={u.count} />
          <button type="button" className="icon-toggle" title="Move…" aria-label={`Move ${u.item.name}`} onClick={() => setMoving(isMoving ? null : { key: u.key, count: u.count })}>
            <ArrowRight size={14} />
          </button>
        </div>
        {isMoving && (
          <div className="award-unit__move">
            {u.count > 1 && <Stepper value={moving.count} onChange={(count) => setMoving({ ...moving, count })} min={1} max={u.count} label={`How many ${u.item.name}`} />}
            <span className="faint small">to</span>
            {others.map((col) => (
              <button key={col.id} type="button" className="chip chip--sm" onClick={() => move(u.key, col.id, moving.count)}>
                {col.name}
              </button>
            ))}
          </div>
        )}
      </li>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Award ${pile.name}`}
      size="xl"
      footer={
        <>
          <button className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--gold" onClick={award} disabled={busy}>
            <Gift size={16} /> {busy ? 'Awarding…' : 'Award loot'}
          </button>
        </>
      }
    >
      <p className="muted small award__intro">
        Everything goes into the party loot unless you hand it to someone: drag items onto a player (or use the arrow beside an item) and type in their coins.
        Nothing reaches anyone until you award it.
        {!members.length && ' No player has joined with a character yet, so it all goes into the party loot.'}
      </p>
      <div className="award__columns">
        {columns.map((col) => {
          const party = col.id === 'party'
          const mine = units.filter((u) => u.to === col.id)
          return (
            <section
              key={col.id}
              className={cx('award-col', party && 'award-col--party', over === col.id && 'is-over')}
              onDragOver={(e) => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (over !== col.id) setOver(col.id)
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setOver(null)}
              onDrop={(e) => {
                e.preventDefault()
                setOver(null)
                move(e.dataTransfer.getData('text/plain'), col.id)
              }}
            >
              <header className="award-col__header">
                {party ? <Package size={16} aria-hidden="true" /> : <Users size={16} aria-hidden="true" />}
                <span className="grow">
                  <strong>{col.name}</strong>
                  {col.note && <span className="faint small"> · {col.note}</span>}
                </span>
              </header>
              {party ? (
                hasCoins(pile.coins) && (
                  <div className="award-col__coins">
                    <Coins size={14} aria-hidden="true" /> {coinsText(left) || 'No coins left'}
                    {members.length > 0 && (
                      <button type="button" className="btn btn--ghost btn--sm" onClick={splitCoins}>
                        Split evenly
                      </button>
                    )}
                  </div>
                )
              ) : (
                hasCoins(pile.coins) && (
                  <CoinInputs
                    label={`${col.name} `}
                    value={coinShares[col.id] || emptyCoins()}
                    max={addCoins(left, coinShares[col.id])}
                    onChange={(coins) => setCoinShares((s) => ({ ...s, [col.id]: coins }))}
                  />
                )
              )}
              <ul className="award-col__items">{mine.map(unitRow)}</ul>
              {!mine.length && <p className="award-col__empty faint small">{party ? 'No items.' : 'Drop items here.'}</p>}
            </section>
          )
        })}
      </div>
    </Modal>
  )
}

/* ---------- the DM's view of the pile ---------- */

/** The party loot on the DM's Loot page. partyLoot: the campaign's section; members: linked party members. */
export function DmPartyLoot({ partyLoot, members, campaignId }) {
  const { toast, confirm } = useUi()
  // The server's answer to the DM's own move, shown until the campaign's copy catches up.
  const [fresh, setFresh] = useState(null)
  const loot = fresh && fresh.base === partyLoot ? fresh.data : partyLoot
  const [dialog, setDialog] = useState(null) // { kind: 'give' | 'remove', item? }

  const run = async (body) => {
    try {
      const { partyLoot: next } = await api.dmLootMove(campaignId, body)
      setFresh({ base: partyLoot, data: next })
      return true
    } catch (error) {
      toast(error.message, { tone: 'danger' })
      return false
    }
  }
  const destinations = members.map((m) => ({ value: m.characterId, label: m.name }))
  const empty = !loot.items.length && !hasCoins(loot.coins)

  return (
    <div className="card">
      <div className="card__header">
        <h2 className="card__title">
          <Package size={18} /> Party loot
        </h2>
      </div>
      <div className="card__body stack">
        {empty ? (
          <p className="muted small">Awarded loot that nobody has taken yet sits here. Players see it and take what they want.</p>
        ) : (
          <>
            {hasCoins(loot.coins) && (
              <div className="loot-entry">
                <Coins size={15} aria-hidden="true" />
                <span className="grow">{coinsText(loot.coins)}</span>
                {destinations.length > 0 && (
                  <button type="button" className="icon-toggle" title="Give coins to a player" onClick={() => setDialog({ kind: 'give', coins: true })}>
                    <HandCoins size={14} />
                  </button>
                )}
                <button type="button" className="icon-toggle" title="Remove coins" onClick={() => setDialog({ kind: 'remove', coins: true })}>
                  <Trash2 size={14} />
                </button>
              </div>
            )}
            <ul className="pile-list">
              {loot.items.map((it) => (
                <li key={it.id} className="loot-entry">
                  <LootItemName entry={it} />
                  {destinations.length > 0 && (
                    <button type="button" className="icon-toggle" title={`Give ${it.name} to a player`} onClick={() => setDialog({ kind: 'give', item: it })}>
                      <Gift size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-toggle"
                    title={`Remove ${it.name}`}
                    onClick={async () => {
                      if (it.count > 1) return setDialog({ kind: 'remove', item: it })
                      if (await confirm({ title: `Remove ${it.name}?`, message: 'It leaves the party loot (sold, lost or a mistake).', confirmLabel: 'Remove', tone: 'danger' })) run({ action: 'remove', itemId: it.id })
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <LootLog log={loot.log} />
      </div>
      {dialog && (
        <LootMoveDialog
          open
          title={dialog.kind === 'give' ? (dialog.item ? `Give ${dialog.item.name}` : 'Give coins') : dialog.item ? `Remove ${dialog.item.name}` : 'Remove coins'}
          item={dialog.item || null}
          coins={dialog.coins ? loot.coins : null}
          destinations={dialog.kind === 'give' ? destinations : null}
          confirmLabel={dialog.kind === 'give' ? 'Give' : 'Remove'}
          onClose={() => setDialog(null)}
          onSubmit={({ count, coins, to }) => run({ action: dialog.kind, itemId: dialog.item?.id, count, coins, characterId: to })}
        />
      )}
    </div>
  )
}

/* ---------- players ---------- */

const PartyLootContext = createContext(null)

/**
 * A player's party loot moves in one campaign, for the panel and the sheet under it.
 * view: the player view (usePlayerView); reload: refetches it after a move.
 */
export function PartyLootProvider({ view, reload, children }) {
  const { toast } = useUi()
  const { flush, adopt } = useCharacters()
  const run = useCallback(
    async (body) => {
      await flush() // the sheet's own edits first, so the move doesn't clash with them
      try {
        const { character } = await api.playerLootMove(view.id, body)
        adopt(character)
        reload?.()
        return true
      } catch (error) {
        toast(error.message, { tone: 'danger' })
        return false
      }
    },
    [view?.id, flush, adopt, reload, toast],
  )
  const value = useMemo(() => (view ? { view, run } : null), [view, run])
  return <PartyLootContext.Provider value={value}>{children}</PartyLootContext.Provider>
}

/** { view, run(body) } in a campaign, or null. */
export const usePartyLoot = () => useContext(PartyLootContext)

/** Where a player can send things from their sheet: the party loot, or another linked character. */
export function sendDestinations(view) {
  return [{ value: 'party', label: 'Party loot' }, ...view.party.filter((m) => m.characterId && !m.mine).map((m) => ({ value: m.characterId, label: m.name }))]
}

/** A move from the sheet (item or coins) to a destination from sendDestinations. */
export const sendBody = ({ itemId, count, coins, to }) => (to === 'party' ? { action: 'put', itemId, count, coins } : { action: 'give', characterId: to, itemId, count, coins })

/** The party loot in a player's campaign panel. */
export function PlayerPartyLoot({ view }) {
  const ctx = usePartyLoot()
  const [dialog, setDialog] = useState(null) // { item } | { coins: true }
  const loot = view.partyLoot
  if (!loot) return null
  const empty = !loot.items.length && !hasCoins(loot.coins)
  const canMove = Boolean(ctx)

  return (
    <div className="play-loot">
      <h3 className="play-panel__heading">
        <Package size={15} aria-hidden="true" /> Party loot
      </h3>
      {empty ? (
        <p className="faint small">Nothing in it. Loot the DM awards to the party shows up here.</p>
      ) : (
        <ul className="play-loot__list">
          {hasCoins(loot.coins) && (
            <li className="loot-entry">
              <Coins size={15} aria-hidden="true" />
              <span className="grow small">{coinsText(loot.coins)}</span>
              {canMove && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDialog({ coins: true })}>
                  Take
                </button>
              )}
            </li>
          )}
          {loot.items.map((it) => (
            <li key={it.id} className="loot-entry">
              <LootItemName entry={it} />
              {canMove && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => (it.count > 1 ? setDialog({ item: it }) : ctx.run({ action: 'take', itemId: it.id, count: 1 }))}>
                  Take
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {dialog && (
        <LootMoveDialog
          open
          title={dialog.item ? `Take ${dialog.item.name}` : 'Take coins'}
          item={dialog.item || null}
          coins={dialog.coins ? loot.coins : null}
          confirmLabel="Take"
          onClose={() => setDialog(null)}
          onSubmit={({ count, coins }) => ctx.run({ action: 'take', itemId: dialog.item?.id, count, coins })}
        />
      )}
    </div>
  )
}
