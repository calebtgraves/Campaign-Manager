/**
 * The player character model, shared by the app and the Worker (worker/domain/characters.js).
 * A character belongs to the player who made it; it can play in one campaign at a time.
 *
 * The builder is "guided with overrides": it stores the player's choices (race, classes,
 * background, ability scores, picks), works every number out from them, and keeps any
 * number the player typed over in `overrides` ({ [what]: value }), which always wins.
 *
 * Stored (the `data` column; id, name and version are columns of their own):
 *   race:       { index, name, subrace: { index, name } | null } | null   (SRD or homebrew index)
 *   classes:    [{ index, name, level, subclass: { index, name } | null }]  (first is the starting class)
 *   background: { index, name } | null
 *   abilities:  { method: 'standard' | 'pointbuy' | 'rolled' | 'manual', base: { str, dex, con, int, wis, cha } }
 *   choices:    { [choiceKey]: [index, …] }  picks the builder asked for (skills, languages, features…)
 *   overrides:  { [what]: value }             numbers the player set by hand
 *   hp:         { current, temp, rolls: { 'class:level': hp rolled for that level } (missing: the average) }
 *   hitDiceUsed, deathSaves, conditions, spells, inventory, coins, resources (uses of limited features)
 *   xp, details (alignment, personality, appearance, backstory…), notes
 */

export const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha']
export const ABILITY_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }
export const MAX_CHARACTER_NAME = 80

const blankAbilities = () => Object.fromEntries(ABILITIES.map((a) => [a, null]))

// The paper sheet's text boxes (and its header's player name). symbol: the name in the Allies box's symbol.
export const DETAIL_FIELDS = ['playerName', 'alignment', 'age', 'height', 'weight', 'eyes', 'hair', 'skin', 'personality', 'ideals', 'bonds', 'flaws', 'appearance', 'backstory', 'allies', 'symbol', 'additionalFeatures', 'treasure', 'attackNotes']

export function newCharacterData() {
  return {
    race: null,
    classes: [],
    background: null,
    abilities: { method: 'standard', base: blankAbilities() },
    choices: {},
    overrides: {},
    hp: { current: null, temp: 0, rolls: {} },
    hitDiceUsed: {},
    deathSaves: { successes: 0, failures: 0 },
    conditions: [],
    spells: { list: [], slotsUsed: {} }, // list: [{ index, name, level, class, prepared }]
    inventory: [],
    coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
    resources: {},
    xp: 0,
    inspiration: false,
    details: Object.fromEntries(DETAIL_FIELDS.map((f) => [f, ''])),
    notes: '',
    extraProficiencies: [], // typed in by the player (from a feat, training, the DM…)
    extraLanguages: [],
  }
}

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null)
const arr = (v) => (Array.isArray(v) ? v : [])

/** Fills in anything missing (older saves, hand-made imports), keeping what's there. */
export function migrateCharacterData(data) {
  const base = newCharacterData()
  const d = obj(data) || {}
  return {
    ...base,
    ...d,
    race: obj(d.race),
    classes: arr(d.classes),
    background: obj(d.background),
    abilities: { ...base.abilities, ...obj(d.abilities), base: { ...base.abilities.base, ...obj(obj(d.abilities)?.base) } },
    choices: obj(d.choices) || {},
    overrides: obj(d.overrides) || {},
    hp: { ...base.hp, ...obj(d.hp), rolls: obj(obj(d.hp)?.rolls) || {} },
    hitDiceUsed: obj(d.hitDiceUsed) || {},
    deathSaves: { ...base.deathSaves, ...obj(d.deathSaves) },
    conditions: arr(d.conditions),
    spells: { ...base.spells, ...obj(d.spells), list: arr(obj(d.spells)?.list) },
    inventory: arr(d.inventory),
    coins: { ...base.coins, ...obj(d.coins) },
    resources: obj(d.resources) || {},
    xp: Number.isFinite(d.xp) ? d.xp : 0,
    inspiration: d.inspiration === true,
    details: { ...base.details, ...obj(d.details) },
    notes: typeof d.notes === 'string' ? d.notes : '',
    extraProficiencies: arr(d.extraProficiencies).filter((x) => typeof x === 'string'),
    extraLanguages: arr(d.extraLanguages).filter((x) => typeof x === 'string'),
  }
}

/** An inventory entry from an item list summary (lib/api.js getItemList, or homebrew): the numbers the sheet needs are copied in. */
export function inventoryItem(item, count = 1, id) {
  return {
    id,
    index: item.index || item.id,
    source: item.source || 'custom',
    name: item.name,
    count,
    equipped: false,
    weight: item.weight ?? null,
    costGp: item.costGp ?? null,
    ...(item.armor && { armor: item.armor, armorCategory: item.armorCategory }),
    ...(item.armorCategory === 'Shield' && { armorCategory: 'Shield', armor: item.armor || { base: 2 } }),
    ...(item.damage && { damage: item.damage, weaponCategory: item.weaponCategory, weaponRange: item.weaponRange, properties: item.properties || [] }),
  }
}

/** Total character level (all classes). */
export const characterLevel = (c) => c.classes.reduce((sum, k) => sum + (Number(k.level) || 0), 0)

/** "Level 5 Hill Dwarf Cleric 3 / Fighter 2", or what's chosen so far. Empty for a blank character. */
export function characterTagline(c) {
  const race = c.race ? c.race.subrace?.name || c.race.name : ''
  const classes = c.classes.map((k) => (c.classes.length > 1 ? `${k.name} ${k.level}` : k.name)).join(' / ')
  const level = characterLevel(c)
  return [level ? `Level ${level}` : '', race, classes].filter(Boolean).join(' ')
}
