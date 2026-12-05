/**
 * Treasure generation, loosely following the DMG's individual and hoard tables
 * but with every knob exposed so the DM can customize the results.
 */
import { roll } from './dice'
import { pick, randInt, uid, weightedPick } from './util'

export const COINS = ['cp', 'sp', 'ep', 'gp', 'pp']
export const COIN_VALUE_GP = { cp: 0.01, sp: 0.1, ep: 0.5, gp: 1, pp: 10 }

/**
 * Individual treasure, per creature. Each tier is a d100 table of
 * [upTo, { coin: notation × multiplier }] rows.
 */
const INDIVIDUAL_TABLES = [
  [
    [30, { cp: ['5d6', 1] }],
    [60, { sp: ['4d6', 1] }],
    [70, { ep: ['3d6', 1] }],
    [95, { gp: ['3d6', 1] }],
    [100, { pp: ['1d6', 1] }],
  ],
  [
    [30, { cp: ['4d6', 100], ep: ['1d6', 10] }],
    [60, { sp: ['6d6', 10], gp: ['2d6', 10] }],
    [70, { ep: ['3d6', 10], gp: ['2d6', 10] }],
    [95, { gp: ['4d6', 10] }],
    [100, { gp: ['2d6', 10], pp: ['3d6', 1] }],
  ],
  [
    [20, { sp: ['4d6', 100], gp: ['1d6', 100] }],
    [35, { ep: ['1d6', 100], gp: ['1d6', 100] }],
    [75, { gp: ['2d6', 100], pp: ['1d6', 10] }],
    [100, { gp: ['2d6', 100], pp: ['2d6', 10] }],
  ],
  [
    [15, { ep: ['2d6', 1000], gp: ['8d6', 100] }],
    [55, { gp: ['1d6', 1000], pp: ['1d6', 100] }],
    [100, { gp: ['1d6', 1000], pp: ['2d6', 100] }],
  ],
]

/** Hoard coins per tier. */
const HOARD_COINS = [
  { cp: ['6d6', 100], sp: ['3d6', 100], gp: ['2d6', 10] },
  { cp: ['2d6', 100], sp: ['2d6', 1000], gp: ['6d6', 100], pp: ['3d6', 10] },
  { gp: ['4d6', 1000], pp: ['5d6', 100] },
  { gp: ['12d6', 1000], pp: ['8d6', 1000] },
]

/** Possible gem / art-object bundles in a hoard: [count notation, kind, value in gp]. */
const HOARD_VALUABLES = [
  [['2d6', 'gem', 10], ['2d4', 'art', 25], ['2d6', 'gem', 50]],
  [['2d4', 'art', 25], ['3d6', 'gem', 50], ['3d6', 'gem', 100], ['2d4', 'art', 250]],
  [['2d4', 'art', 250], ['2d4', 'art', 750], ['3d6', 'gem', 500], ['3d6', 'gem', 1000]],
  [['3d6', 'gem', 1000], ['1d10', 'art', 2500], ['1d4', 'art', 7500], ['1d8', 'gem', 5000]],
]

/** Default magic item rarity weights per tier (the DM can edit these). */
export const DEFAULT_RARITY_WEIGHTS = [
  { Common: 50, Uncommon: 40, Rare: 10, 'Very Rare': 0, Legendary: 0 },
  { Common: 20, Uncommon: 45, Rare: 30, 'Very Rare': 5, Legendary: 0 },
  { Common: 5, Uncommon: 25, Rare: 40, 'Very Rare': 25, Legendary: 5 },
  { Common: 0, Uncommon: 10, Rare: 30, 'Very Rare': 35, Legendary: 25 },
]

/** Range of magic items in a hoard when the count is "auto". */
const AUTO_MAGIC_COUNT = [
  [0, 2],
  [1, 3],
  [1, 4],
  [2, 5],
]

export function defaultLootConfig(tier = 0) {
  return {
    mode: 'hoard',
    tier,
    creatures: 1,
    coinMultiplier: 100,
    includeCoins: true,
    includeValuables: true,
    includeMagic: true,
    magicCount: 'auto',
    rarityWeights: { ...DEFAULT_RARITY_WEIGHTS[tier] },
    magicCategories: [],
    allowVariants: true,
    mundaneCount: 0,
    trinketCount: 0,
    useCustomPool: true,
  }
}

function rollCoins(spec, multiplierPercent) {
  const coins = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }
  for (const [coin, [notation, times]] of Object.entries(spec)) {
    coins[coin] += Math.round((roll(notation).total * times * multiplierPercent) / 100)
  }
  return coins
}

function addCoins(a, b) {
  const sum = {}
  COINS.forEach((c) => (sum[c] = (a[c] || 0) + (b[c] || 0)))
  return sum
}

function rollIndividualCoins(tier, multiplier) {
  const d100 = randInt(1, 100)
  const row = INDIVIDUAL_TABLES[tier].find(([upTo]) => d100 <= upTo)
  return rollCoins(row[1], multiplier)
}

const COIN_VALUE_CP = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 }

/**
 * Converts coins of types the campaign doesn't use into the types it does,
 * keeping the total value (e.g. electrum becomes gold and silver).
 * Value smaller than the smallest enabled coin is rounded to the nearest coin.
 */
export function convertCoins(coins, enabled = COINS) {
  const allowed = COINS.filter((c) => enabled.includes(c))
  if (!allowed.length || allowed.length === COINS.length) return coins
  const result = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }
  let leftover = 0
  for (const coin of COINS) {
    if (allowed.includes(coin)) result[coin] = coins[coin] || 0
    else leftover += (coins[coin] || 0) * COIN_VALUE_CP[coin]
  }
  // Largest allowed coins first, so 30 ep becomes 15 gp rather than 1500 cp.
  for (const coin of [...allowed].reverse()) {
    const count = Math.floor(leftover / COIN_VALUE_CP[coin])
    result[coin] += count
    leftover -= count * COIN_VALUE_CP[coin]
  }
  const smallest = allowed[0]
  if (leftover >= COIN_VALUE_CP[smallest] / 2) result[smallest] += 1
  return result
}

/** Total value of coins in gp. */
export function coinValue(coins) {
  return COINS.reduce((sum, c) => sum + (coins[c] || 0) * COIN_VALUE_GP[c], 0)
}

/** Total value of a pile (coins + items with a known value). */
export function pileValue(pile) {
  const items = pile.items.reduce((sum, item) => sum + (Number(item.valueGp) || 0) * (item.quantity || 1), 0)
  return coinValue(pile.coins) + items
}

/* ------------------------------------------------------------------ */
/* Item pickers                                                        */
/* ------------------------------------------------------------------ */

function magicPool(items, config, rarity) {
  return items.filter(
    (i) =>
      i.source === 'magic' &&
      i.rarity === rarity &&
      (config.allowVariants || !i.variant) &&
      (config.magicCategories.length === 0 || config.magicCategories.includes(i.category)),
  )
}

/** Picks one random magic item using the configured rarity weights. */
export function randomMagicItem(items, config, customItems = []) {
  // Try a few rarities in case the DM's category filter leaves some empty.
  for (let attempt = 0; attempt < 8; attempt++) {
    const rarity = weightedPick(config.rarityWeights)
    if (!rarity) return null
    const pool = magicPool(items, config, rarity)
    const custom = config.useCustomPool ? customItems.filter((c) => c.kind === 'magic' && c.rarity === rarity) : []
    const combined = [...pool, ...custom]
    if (combined.length) return toPileItem(pick(combined))
  }
  return null
}

export function randomMundaneItem(items, customItems = [], config = {}) {
  const pool = items.filter((i) => i.source === 'mundane' && (i.costGp ?? 0) > 0)
  const custom = config.useCustomPool ? customItems.filter((c) => c.kind !== 'magic') : []
  const choice = pick([...pool, ...custom])
  return choice ? toPileItem(choice) : null
}

export function randomTrinket(tables) {
  return { id: uid(), kind: 'trinket', name: pick(tables.trinkets), valueGp: 0, quantity: 1, locked: false }
}

/** A gem or art object of a given value with a random description from the JSON tables. */
export function randomValuable(tables, kind, valueGp) {
  const list = kind === 'gem' ? tables.gems[valueGp] : tables.art[valueGp]
  const name = list ? pick(list) : kind === 'gem' ? 'Uncut gemstone' : 'Art object'
  return { id: uid(), kind, name, valueGp, quantity: 1, locked: false }
}

/** Converts an API item summary or a custom item into a pile entry. */
export function toPileItem(item) {
  const isCustom = item.custom === true
  return {
    id: uid(),
    kind: isCustom ? item.kind || 'custom' : item.source === 'magic' ? 'magic' : 'gear',
    name: item.name,
    rarity: item.rarity || null,
    category: item.category || null,
    valueGp: item.costGp ?? item.valueGp ?? null,
    ref: isCustom ? null : { source: item.source, index: item.index },
    customId: isCustom ? item.customId || item.id : null,
    attunement: item.attunement || false,
    quantity: 1,
    locked: false,
  }
}

/* ------------------------------------------------------------------ */
/* Pile generation                                                     */
/* ------------------------------------------------------------------ */

/**
 * Generates a loot pile.
 * @param config  settings from the Loot page
 * @param items   item list from the API
 * @param tables  treasure-tables.json
 * @param customItems the campaign's homebrew item pool
 * @param keep    locked items (and coins) to carry over from a previous roll
 */
export function generateLoot(config, items, tables, customItems = [], keep = null) {
  const lockedItems = keep?.items.filter((i) => i.locked) || []
  const pile = { coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, items: [...lockedItems] }

  if (keep?.coinsLocked) {
    pile.coins = { ...keep.coins }
  } else if (config.includeCoins) {
    if (config.mode === 'individual') {
      for (let i = 0; i < Math.max(1, config.creatures); i++) {
        pile.coins = addCoins(pile.coins, rollIndividualCoins(config.tier, config.coinMultiplier))
      }
    } else {
      pile.coins = rollCoins(HOARD_COINS[config.tier], config.coinMultiplier)
    }
    // Campaigns can turn coin types off (e.g. no electrum); convert those.
    pile.coins = convertCoins(pile.coins, config.enabledCoins)
  }

  if (config.mode === 'hoard' && config.includeValuables) {
    // Roughly a 2-in-3 chance of a bundle of gems or art objects.
    if (Math.random() < 0.67) {
      const [notation, kind, value] = pick(HOARD_VALUABLES[config.tier])
      const count = roll(notation).total
      const bundle = groupByName(Array.from({ length: count }, () => randomValuable(tables, kind, value)))
      pile.items.push(...bundle)
    }
  }

  if (config.includeMagic) {
    let count
    if (config.magicCount === 'auto') {
      const [min, max] = AUTO_MAGIC_COUNT[config.tier]
      count = config.mode === 'hoard' ? randInt(min, max) : Math.random() < 0.15 ? 1 : 0
    } else {
      count = Number(config.magicCount) || 0
    }
    for (let i = 0; i < count; i++) {
      const item = randomMagicItem(items, config, customItems)
      if (item) pile.items.push(item)
    }
  }

  for (let i = 0; i < config.mundaneCount; i++) {
    const item = randomMundaneItem(items, customItems, config)
    if (item) pile.items.push(item)
  }

  for (let i = 0; i < config.trinketCount; i++) {
    pile.items.push(randomTrinket(tables))
  }

  return pile
}

/** Merges identical gems/art objects into one entry with a quantity. */
function groupByName(entries) {
  const grouped = new Map()
  for (const entry of entries) {
    const existing = grouped.get(entry.name)
    if (existing) existing.quantity += 1
    else grouped.set(entry.name, { ...entry })
  }
  return [...grouped.values()]
}

/** Re-rolls one item in place, keeping its kind (and rarity for magic items). */
export function rerollItem(item, config, items, tables, customItems) {
  switch (item.kind) {
    case 'magic': {
      const weights = item.rarity ? { [item.rarity]: 1 } : config.rarityWeights
      return randomMagicItem(items, { ...config, rarityWeights: weights }, customItems) || item
    }
    case 'gem':
    case 'art':
      return { ...randomValuable(tables, item.kind, item.valueGp), quantity: item.quantity }
    case 'trinket':
      return randomTrinket(tables)
    default:
      return randomMundaneItem(items, customItems, config) || item
  }
}

/* ------------------------------------------------------------------ */
/* Spell scrolls                                                       */
/* ------------------------------------------------------------------ */

const SCROLL_LEVELS = { cantrip: 0, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5, '6th': 6, '7th': 7, '8th': 8, '9th': 9 }

/** The spell level a spell scroll holds (0 for a cantrip), or null if the item isn't a spell scroll. */
export function scrollLevel(item) {
  const source = item?.ref?.index || ''
  const match = source.match(/^spell-scroll-(cantrip|\d(?:st|nd|rd|th))$/) || (item?.name || '').match(/^Spell Scroll \((Cantrip|\d(?:st|nd|rd|th))\)$/i)
  if (!match) return null
  return SCROLL_LEVELS[match[1].toLowerCase()] ?? null
}

/** A random SRD spell of the scroll's level, as stored on the pile item. */
export function randomScrollSpell(level, spells) {
  const pool = (spells || []).filter((s) => s.level === level)
  const spell = pool.length ? pick(pool) : null
  return spell ? { index: spell.index, name: spell.name, level: spell.level } : null
}

/** Gives every spell scroll without a spell a random one of its level (others are left alone). */
export function assignScrollSpells(items, spells) {
  if (!spells?.length) return items
  let changed = false
  const next = items.map((item) => {
    const level = scrollLevel(item)
    if (level === null || item.spell) return item
    const spell = randomScrollSpell(level, spells)
    if (!spell) return item
    changed = true
    return { ...item, spell }
  })
  return changed ? next : items
}

/** Plain-text summary for copying into notes or chat. */
export function pileToText(pile) {
  const coins = COINS.filter((c) => pile.coins[c]).map((c) => `${pile.coins[c].toLocaleString()} ${c}`)
  const lines = []
  if (coins.length) lines.push(`Coins: ${coins.join(', ')}`)
  for (const item of pile.items) {
    const qty = item.quantity > 1 ? `${item.quantity}× ` : ''
    const extra = item.rarity ? ` (${item.rarity.toLowerCase()})` : item.valueGp ? ` (${item.valueGp} gp)` : ''
    const spell = item.spell ? ` of ${item.spell.name}` : ''
    lines.push(`• ${qty}${item.name}${spell}${extra}`)
  }
  return lines.join('\n')
}
