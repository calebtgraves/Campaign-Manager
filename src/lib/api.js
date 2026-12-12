/**
 * Data access for the D&D 5e SRD API (https://www.dnd5eapi.co), 2014 rules.
 *
 * - Bulk lists (all monsters, all items, all spells) are fetched once through the
 *   API's GraphQL endpoint so the browse pages can filter entirely client-side.
 * - Details (full stat blocks, item text, rules) come from the REST endpoints.
 * - Everything is cached in memory, and bulk lists are also cached in localStorage
 *   for a week so the app opens instantly on later visits.
 */
import { enrichItem } from './itemEffects'

export const API_ORIGIN = 'https://www.dnd5eapi.co'
const REST_BASE = `${API_ORIGIN}/api/2014`
const GRAPHQL_URL = `${API_ORIGIN}/graphql/2014`

const CACHE_PREFIX = 'codex:api-cache:v1:'
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** In-flight and completed requests, keyed by URL/query, so nothing is fetched twice. */
const memoryCache = new Map()

function readPersistent(key) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key)
    if (!raw) return null
    const { savedAt, data } = JSON.parse(raw)
    if (Date.now() - savedAt > CACHE_TTL_MS) return null
    return data
  } catch {
    return null
  }
}

function writePersistent(key, data) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ savedAt: Date.now(), data }))
  } catch {
    // Storage full or unavailable — the in-memory cache still works.
  }
}

/** Clears cached API data (used by Settings → "Refresh SRD data"). */
export function clearApiCache() {
  memoryCache.clear()
  Object.keys(localStorage)
    .filter((key) => key.startsWith(CACHE_PREFIX))
    .forEach((key) => localStorage.removeItem(key))
}

/**
 * Wraps a loader with memory + optional localStorage caching.
 * Failed requests are evicted so they can be retried.
 */
function cached(key, loader, { persist = false } = {}) {
  if (memoryCache.has(key)) return memoryCache.get(key)
  if (persist) {
    const stored = readPersistent(key)
    if (stored) {
      const resolved = Promise.resolve(stored)
      memoryCache.set(key, resolved)
      return resolved
    }
  }
  const promise = loader()
    .then((data) => {
      if (persist) writePersistent(key, data)
      return data
    })
    .catch((error) => {
      memoryCache.delete(key)
      throw error
    })
  memoryCache.set(key, promise)
  return promise
}

async function getJson(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Request failed (${response.status}) for ${url}`)
  return response.json()
}

async function graphql(query) {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  if (!response.ok) throw new Error(`GraphQL request failed (${response.status})`)
  const body = await response.json()
  if (body.errors?.length) throw new Error(body.errors[0].message)
  return body.data
}

/** GET a REST path such as "/monsters/goblin" (cached in memory). */
export function rest(path) {
  return cached(`rest:${path}`, () => getJson(`${REST_BASE}${path}`))
}

/** Absolute URL for an API-relative image path. */
export function imageUrl(path) {
  return path ? `${API_ORIGIN}${path}` : null
}

/* ------------------------------------------------------------------ */
/* Monsters                                                            */
/* ------------------------------------------------------------------ */

const MONSTER_LIST_QUERY = `{
  monsters(limit: 1000) {
    index name type subtype size alignment challenge_rating xp hit_points hit_points_roll
    dexterity image languages damage_immunities damage_resistances damage_vulnerabilities
    armor_class {
      ... on ArmorClassNatural { value }
      ... on ArmorClassArmor { value }
      ... on ArmorClassDex { value }
      ... on ArmorClassSpell { value }
      ... on ArmorClassCondition { value }
    }
    speed { walk fly swim burrow climb hover }
    legendary_actions { name }
    condition_immunities { index }
  }
}`

/** Normalizes a monster (GraphQL list entry or a full REST-shaped stat block) into the flat shape the UI filters on. */
export function toMonsterSummary(m) {
  const speed = m.speed || {}
  return {
    index: m.index,
    name: m.name,
    type: m.type,
    subtype: m.subtype,
    size: m.size,
    alignment: m.alignment,
    cr: m.challenge_rating,
    xp: m.xp,
    hp: m.hit_points,
    hpRoll: m.hit_points_roll,
    dex: m.dexterity,
    ac: m.armor_class?.[0]?.value ?? 10,
    image: m.image,
    languages: m.languages,
    movement: ['fly', 'swim', 'burrow', 'climb'].filter((mode) => speed[mode]),
    walk: speed.walk,
    legendary: (m.legendary_actions || []).length > 0,
    immunities: m.damage_immunities || [],
    resistances: m.damage_resistances || [],
    vulnerabilities: m.damage_vulnerabilities || [],
    conditionImmunities: (m.condition_immunities || []).map((c) => c.index),
    homebrew: m.homebrew === true,
    ...(m.shared && { shared: m.shared }),
  }
}

/** All SRD monsters as summaries (one request, cached for a week). */
export function getMonsterList() {
  return cached(
    'monster-list',
    async () => {
      const data = await graphql(MONSTER_LIST_QUERY)
      return data.monsters.map(toMonsterSummary).sort((a, b) => a.name.localeCompare(b.name))
    },
    { persist: true },
  )
}

/** Full stat block for one monster. */
export function getMonster(index) {
  return rest(`/monsters/${index}`)
}

/* ------------------------------------------------------------------ */
/* Items                                                               */
/* ------------------------------------------------------------------ */

const ITEM_LIST_QUERY = `{
  magicItems(limit: 1000) {
    index name variant desc
    rarity { name }
    equipment_category { index name }
  }
  equipments(limit: 1000) {
    ... on IEquipment { index name cost { quantity unit } weight }
    ... on Weapon {
      equipment_category { index name } weapon_category weapon_range
      damage { damage_dice damage_type { name } } properties { name }
    }
    ... on Armor {
      equipment_category { index name } armor_category
      armor_class { base dex_bonus max_bonus } stealth_disadvantage str_minimum
    }
    ... on Gear { equipment_category { index name } gear_category { name } }
    ... on Pack { equipment_category { index name } gear_category { name } }
    ... on Ammunition { equipment_category { index name } gear_category { name } }
    ... on Tool { equipment_category { index name } tool_category }
    ... on Vehicle { equipment_category { index name } vehicle_category }
  }
}`

const COIN_TO_GP = { cp: 0.01, sp: 0.1, ep: 0.5, gp: 1, pp: 10 }

export const RARITY_ORDER = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact', 'Varies']

function toMagicItemSummary(item) {
  const subtitle = item.desc?.[0] || ''
  return {
    id: `magic:${item.index}`,
    index: item.index,
    source: 'magic',
    name: item.name,
    category: item.equipment_category?.name || 'Wondrous Items',
    rarity: item.rarity?.name || 'Varies',
    attunement: /requires attunement/i.test(subtitle),
    variant: item.variant,
    subtitle,
  }
}

function toEquipmentSummary(item) {
  const costGp = item.cost ? item.cost.quantity * (COIN_TO_GP[item.cost.unit] ?? 1) : null
  let subtitle = item.gear_category?.name || item.tool_category || item.vehicle_category || ''
  if (item.weapon_category) subtitle = `${item.weapon_category} ${item.weapon_range} weapon`
  if (item.armor_category) subtitle = item.armor_category === 'Shield' ? 'Shield' : `${item.armor_category} armor`
  return {
    id: `gear:${item.index}`,
    index: item.index,
    source: 'mundane',
    name: item.name,
    category: item.equipment_category?.name || 'Adventuring Gear',
    subtitle,
    cost: item.cost ? `${item.cost.quantity} ${item.cost.unit}` : null,
    costGp,
    weight: item.weight ?? null,
    weaponCategory: item.weapon_category || null,
    weaponRange: item.weapon_range || null,
    damage: item.damage ? `${item.damage.damage_dice} ${item.damage.damage_type?.name?.toLowerCase() || ''}`.trim() : null,
    damageType: item.damage?.damage_type?.name || null,
    properties: (item.properties || []).map((p) => p.name),
    armorCategory: item.armor_category || null,
    armorClass: item.armor_class
      ? `${item.armor_class.base}${item.armor_class.dex_bonus ? ` + Dex${item.armor_class.max_bonus ? ` (max ${item.armor_class.max_bonus})` : ''}` : ''}`
      : null,
    stealthDisadvantage: item.stealth_disadvantage || false,
    armor: item.armor_class ? { base: item.armor_class.base, dex: !!item.armor_class.dex_bonus, max: item.armor_class.max_bonus ?? null } : null,
  }
}

/** All SRD equipment and magic items as one list (cached for a week). */
export function getItemList() {
  return cached(
    'item-list:3', // :2 added armor numbers (character sheets work out AC); :3 magic items' effects (lib/itemEffects.js)
    async () => {
      const data = await graphql(ITEM_LIST_QUERY)
      const gear = data.equipments.map(toEquipmentSummary)
      // Magic items get what they do on a sheet (AC, scores, base armor or weapon), read from their text.
      const magic = data.magicItems.map((m) => {
        const { desc, ...summary } = enrichItem({ ...toMagicItemSummary(m), desc: m.desc }, gear)
        return summary
      })
      return [...magic, ...gear].sort((a, b) => a.name.localeCompare(b.name))
    },
    { persist: true },
  )
}

/** Full detail for an item from the list above. */
export function getItemDetail(item) {
  return rest(item.source === 'magic' ? `/magic-items/${item.index}` : `/equipment/${item.index}`)
}

/* ------------------------------------------------------------------ */
/* Spells, conditions, rules, character options                        */
/* ------------------------------------------------------------------ */

/** A spell (GraphQL list entry or full REST-shaped spell, SRD or homebrew) as the flat summary lists use. */
export function toSpellSummary(s) {
  return {
    index: s.index,
    name: s.name,
    level: s.level,
    school: s.school?.name || s.school,
    classes: (s.classes || []).map((c) => c.name || c),
    concentration: s.concentration,
    ritual: s.ritual,
    castingTime: s.casting_time,
    range: s.range,
    duration: s.duration,
    homebrew: s.homebrew === true,
    ...(s.shared && { shared: s.shared }),
  }
}

export function getSpellList() {
  return cached(
    'spell-list',
    async () => {
      const data = await graphql(`{
        spells(limit: 1000) {
          index name level concentration ritual casting_time range duration
          school { name } classes { name }
        }
      }`)
      return data.spells
        .map(toSpellSummary)
        .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
    },
    { persist: true },
  )
}

export function getSpell(index) {
  return rest(`/spells/${index}`)
}

/** All conditions with their descriptions (used by the combat tracker and reference). */
export function getConditions() {
  return cached(
    'conditions',
    async () => {
      const data = await graphql('{ conditions { index name desc } }')
      return data.conditions
    },
    { persist: true },
  )
}

/**
 * Rule chapters as a tree: [{ index, name, children: [...] }].
 * The API returns every rule flat; chapters are the ones that are nobody's child.
 */
export function getRuleTree() {
  return cached(
    'rule-tree',
    async () => {
      const data = await graphql('{ rules { index name children { index name } } }')
      const byIndex = new Map(data.rules.map((r) => [r.index, r]))
      const childIds = new Set(data.rules.flatMap((r) => (r.children || []).map((c) => c.index)))
      const build = (rule) => ({
        index: rule.index,
        name: rule.name,
        children: (rule.children || []).map((c) => build(byIndex.get(c.index) || { ...c, children: [] })),
      })
      return data.rules.filter((r) => !childIds.has(r.index)).map(build)
    },
    { persist: true },
  )
}

/** Every rule section with its text (Markdown), for searching inside the rules: [{ index, name, desc }]. */
export function getRuleTexts() {
  return cached('rule-texts', async () => (await graphql('{ rules { index name desc } }')).rules)
}

export function getRule(index) {
  return rest(`/rules/${index}`)
}

/** Races and classes, used by the party panel and NPC generator. */
export function getCharacterOptions() {
  return cached(
    'character-options',
    async () => {
      const data = await graphql('{ races { index name } classes { index name } }')
      return data
    },
    { persist: true },
  )
}
