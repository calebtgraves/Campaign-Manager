/**
 * Party loot: the shared pile every player in a campaign can see, and the moves between it and
 * the players' characters (shared by the app and the Worker, worker/domain/partyLoot.js).
 *
 * Campaign section `partyLoot` = { coins: { cp, sp, ep, gp, pp }, items: [entry], log: [{ id, at, text }] }.
 * Items are kept as character inventory entries (lib/character.js inventoryItem), so moving one
 * between the pile and a sheet loses nothing; pile items from the loot generator also carry
 * `rarity`, `valueGp` and `attunement`.
 *
 * The DM puts loot in (awarding a pile, with some of it handed straight to players) and can give
 * or remove what's there; players take from it, put their own things in, and give things to
 * each other. Every move is one server operation that changes the pile and the characters together.
 * The functions here are pure: each returns the next pile and characters, or throws LootError.
 */
import { inventoryItem } from './character'
import { enrichItem } from './itemEffects'
import { COINS } from './loot'
import { uid } from './util'

export class LootError extends Error {}

export const emptyCoins = () => ({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 })
export const emptyPartyLoot = () => ({ coins: emptyCoins(), items: [], log: [] })

const LOG_LENGTH = 100
const int = (v) => Math.max(0, Math.floor(Number(v) || 0))

/** Coins as whole, non-negative numbers of each kind. */
export const cleanCoins = (coins) => Object.fromEntries(COINS.map((k) => [k, int(coins?.[k])]))
export const hasCoins = (coins) => COINS.some((k) => int(coins?.[k]) > 0)
export const coinsText = (coins) =>
  COINS.filter((k) => int(coins?.[k]))
    .map((k) => `${int(coins[k]).toLocaleString()} ${k}`)
    .join(', ')

export function migratePartyLoot(data) {
  const d = data && typeof data === 'object' ? data : {}
  return {
    coins: cleanCoins(d.coins),
    items: Array.isArray(d.items) ? d.items.filter((i) => i && typeof i === 'object' && i.id && typeof i.name === 'string') : [],
    log: Array.isArray(d.log) ? d.log : [],
  }
}

/* ---------- items ---------- */

/** An item as text: "Potion of Healing", "3× Arrow". */
export const itemText = (entry, count = entry.count) => `${count > 1 ? `${count}× ` : ''}${entry.name}`

/** Whether two inventory entries are the same thing (so they stack). The player's own items stack by name. */
function sameThing(a, b) {
  if (a.source === 'own' || b.source === 'own') return a.source === b.source && a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && !a.notes && !b.notes
  return Boolean(a.index) && a.index === b.index && (a.source || '') === (b.source || '')
}

/** Adds `count` of an entry to a list, onto a matching unequipped stack if there is one. */
export function withItemAdded(list, entry, count = entry.count) {
  const n = int(count)
  if (!n) return list
  const stack = list.find((x) => !x.equipped && sameThing(x, entry))
  if (stack) return list.map((x) => (x === stack ? { ...x, count: (int(x.count) || 1) + n } : x))
  // eslint-disable-next-line no-unused-vars
  const { equipped, attuned, ...rest } = entry
  return [...list, { ...rest, id: uid(), count: n, equipped: false }]
}

/** Takes `count` of entry `id` out of a list: { list, entry } (entry carrying the count taken). */
export function withItemTaken(list, id, count, where = 'there') {
  const item = list.find((x) => x.id === id)
  if (!item) throw new LootError(`That item isn’t ${where} any more.`)
  const have = int(item.count) || 1
  const n = count === undefined || count === null ? have : int(count)
  if (n < 1) throw new LootError('Choose how many to move.')
  if (n > have) throw new LootError(`There ${have === 1 ? 'is' : 'are'} only ${have} ${item.name}.`)
  return { list: n === have ? list.filter((x) => x.id !== id) : list.map((x) => (x.id === id ? { ...x, count: have - n } : x)), entry: { ...item, count: n } }
}

/* ---------- coins ---------- */

export const addCoins = (a, b) => Object.fromEntries(COINS.map((k) => [k, int(a?.[k]) + int(b?.[k])]))

/** a minus b, refusing to go below zero. */
export function takeCoins(a, b, who = 'There') {
  const short = COINS.filter((k) => int(b?.[k]) > int(a?.[k]))
  if (short.length) throw new LootError(`${who} ${who === 'There' ? 'isn’t' : 'doesn’t have'} enough ${short.join(', ')}.`)
  return Object.fromEntries(COINS.map((k) => [k, int(a?.[k]) - int(b?.[k])]))
}

/* ---------- the loot generator's piles ---------- */

/**
 * A loot pile item (lib/loot.js toPileItem) as an inventory entry. itemList: the item list
 * (lib/api.js getItemList, worker/domain/compendium.js itemList); homebrew: the library's items.
 */
export function pileItemEntry(item, itemList = [], homebrew = []) {
  const count = int(item.quantity) || 1
  const extra = { ...(item.rarity && { rarity: item.rarity }), ...(item.valueGp !== null && item.valueGp !== undefined && { valueGp: item.valueGp }), ...(item.attunement && { attunement: true }) }
  if (item.customId) {
    const hb = homebrew.find((x) => x.id === item.customId)
    if (hb) return { ...inventoryItem(enrichItem({ ...hb, index: hb.id, source: 'custom' }, itemList), count, uid()), name: item.name || hb.name, ...extra }
  }
  if (item.ref?.index) {
    const summary = itemList.find((x) => x.index === item.ref.index && (x.source === item.ref.source || (item.ref.source !== 'magic' && x.source === 'mundane')))
    return { ...inventoryItem(summary || { index: item.ref.index, source: item.ref.source || 'mundane', name: item.name }, count, uid()), name: item.name, ...extra }
  }
  // Something the DM wrote in by name: the player's sheet shows it as written.
  return { ...inventoryItem({ own: true, name: item.name, notes: item.notes }, count, uid()), ...extra }
}

/** An inventory entry as sent by a client, cleaned up (the DM decides what's in it; we just keep it sane). */
export function cleanEntry(e) {
  if (!e || typeof e !== 'object' || typeof e.name !== 'string' || !e.name.trim()) throw new LootError('An item needs a name.')
  const out = { ...e, id: typeof e.id === 'string' && e.id ? e.id : uid(), name: e.name.trim().slice(0, 200), count: Math.max(1, int(e.count) || 1), equipped: false }
  delete out.attuned
  return out
}

/* ---------- moves ---------- */

const logged = (loot, text) => ({ ...loot, log: [{ id: uid(), at: Date.now(), text }, ...loot.log].slice(0, LOG_LENGTH) })

const nameOf = (ch) => ch?.name || 'Someone'

/**
 * The DM awards loot: `pile` ({ coins, items: [entry] }) goes into party loot, and each share
 * ({ characterId, coins, items: [entry] }) straight onto that character's sheet.
 * characters: { [id]: character }. Returns { partyLoot, characters } (only the changed ones).
 */
export function awardLoot(partyLoot, characters, { name = 'Treasure', pile = {}, shares = [] }) {
  let loot = { ...partyLoot, coins: addCoins(partyLoot.coins, pile.coins), items: (pile.items || []).map(cleanEntry).reduce((list, e) => withItemAdded(list, e), partyLoot.items) }
  const changed = {}
  const lines = []
  for (const share of shares) {
    const ch = changed[share.characterId] || characters[share.characterId]
    if (!ch) throw new LootError('One of those characters isn’t in this campaign any more.')
    const items = (share.items || []).map(cleanEntry)
    if (!items.length && !hasCoins(share.coins)) continue
    changed[ch.id] = { ...ch, coins: addCoins(ch.coins, share.coins), inventory: items.reduce((list, e) => withItemAdded(list, e), ch.inventory) }
    lines.push(`${nameOf(ch)}: ${[coinsText(share.coins), ...items.map((e) => itemText(e))].filter(Boolean).join(', ')}`)
  }
  const toPile = [coinsText(pile.coins), ...(pile.items || []).map((e) => itemText(e))].filter(Boolean).join(', ')
  if (toPile) lines.push(`Party loot: ${toPile}`)
  loot = logged(loot, `The DM awarded ${name}${lines.length ? ` (${lines.join('; ')})` : ''}`)
  return { partyLoot: loot, characters: changed }
}

/** Takes items and/or coins out of party loot onto a character's sheet. who: 'dm' when the DM gives it. */
export function takeFromPartyLoot(partyLoot, character, { itemId, count, coins }, who = 'player') {
  let loot = partyLoot
  let ch = character
  const parts = []
  if (itemId) {
    const { list, entry } = withItemTaken(loot.items, itemId, count, 'in the party loot')
    loot = { ...loot, items: list }
    ch = { ...ch, inventory: withItemAdded(ch.inventory, entry) }
    parts.push(itemText(entry))
  }
  if (hasCoins(coins)) {
    loot = { ...loot, coins: takeCoins(loot.coins, coins) }
    ch = { ...ch, coins: addCoins(ch.coins, coins) }
    parts.push(coinsText(coins))
  }
  if (!parts.length) throw new LootError('Nothing to take.')
  loot = logged(loot, who === 'dm' ? `The DM gave ${nameOf(character)} ${parts.join(' and ')} from the party loot` : `${nameOf(character)} took ${parts.join(' and ')}`)
  return { partyLoot: loot, characters: { [ch.id]: ch } }
}

/** A character puts items and/or coins from their sheet into party loot. */
export function putInPartyLoot(partyLoot, character, { itemId, count, coins }) {
  let loot = partyLoot
  let ch = character
  const parts = []
  if (itemId) {
    const { list, entry } = withItemTaken(ch.inventory, itemId, count, 'on your sheet')
    ch = { ...ch, inventory: list }
    loot = { ...loot, items: withItemAdded(loot.items, entry) }
    parts.push(itemText(entry))
  }
  if (hasCoins(coins)) {
    ch = { ...ch, coins: takeCoins(ch.coins, coins, nameOf(character)) }
    loot = { ...loot, coins: addCoins(loot.coins, coins) }
    parts.push(coinsText(coins))
  }
  if (!parts.length) throw new LootError('Nothing to put in.')
  loot = logged(loot, `${nameOf(character)} put ${parts.join(' and ')} in the party loot`)
  return { partyLoot: loot, characters: { [ch.id]: ch } }
}

/** One character gives items and/or coins to another. The pile only gets a log line. */
export function giveToCharacter(partyLoot, from, to, { itemId, count, coins }) {
  if (from.id === to.id) throw new LootError('Choose someone else to give it to.')
  let a = from
  let b = to
  const parts = []
  if (itemId) {
    const { list, entry } = withItemTaken(a.inventory, itemId, count, 'on your sheet')
    a = { ...a, inventory: list }
    b = { ...b, inventory: withItemAdded(b.inventory, entry) }
    parts.push(itemText(entry))
  }
  if (hasCoins(coins)) {
    a = { ...a, coins: takeCoins(a.coins, coins, nameOf(from)) }
    b = { ...b, coins: addCoins(b.coins, coins) }
    parts.push(coinsText(coins))
  }
  if (!parts.length) throw new LootError('Nothing to give.')
  return { partyLoot: logged(partyLoot, `${nameOf(from)} gave ${nameOf(to)} ${parts.join(' and ')}`), characters: { [a.id]: a, [b.id]: b } }
}

/** The DM takes items and/or coins out of party loot (sold, lost, a mistake). */
export function removeFromPartyLoot(partyLoot, { itemId, count, coins }) {
  let loot = partyLoot
  const parts = []
  if (itemId) {
    const { list, entry } = withItemTaken(loot.items, itemId, count, 'in the party loot')
    loot = { ...loot, items: list }
    parts.push(itemText(entry))
  }
  if (hasCoins(coins)) {
    loot = { ...loot, coins: takeCoins(loot.coins, coins) }
    parts.push(coinsText(coins))
  }
  if (!parts.length) throw new LootError('Nothing to remove.')
  return { partyLoot: logged(loot, `The DM removed ${parts.join(' and ')} from the party loot`), characters: {} }
}
