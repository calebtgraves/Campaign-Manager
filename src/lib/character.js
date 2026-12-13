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
 *   extraFeats: [{ id, index, name, source }] feats given outside an Ability Score Improvement
 *   proficiencyMarks: { 'skill.<index>': 'none' | 'proficient' | 'expert', 'save.<ability>': 'none' | 'proficient' }
 *               the sheet's circles filled in (or rubbed out) by hand, outside the rules; they win
 *   extraProficiencies / extraLanguages: [name] written in by the player
 *   removedProficiencies / removedLanguages: [index] ones the rules give that the player took off
 *               (the Proficiencies & languages dialog: like a paper sheet, the list says what it says)
 *   customFeatures: [{ id, name, desc, uses?: { max, reset } }] features the player wrote on the sheet
 *               themselves (a DM's boon, a house rule), shown in Features & traits with a tracker
 *   summary:    the sheet's main numbers (characterSummary), kept up to date by the open sheet,
 *               so a DM's party (lib/party.js) can show them without working the sheet out
 */
import { unshared } from './library'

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
    removedProficiencies: [], // ones the rules give, taken off by the player: proficiency indexes
    removedLanguages: [], // language indexes
    ammo: {}, // ammunition left for a weapon with no matching ammunition in the inventory: { [inventory id]: n }
    extraFeats: [], // feats not from an Ability Score Improvement (a variant race, a DM's gift): [{ id, index, name, source }]
    proficiencyMarks: {}, // circles marked by hand: { 'skill.stealth': 'expert', 'save.dex': 'proficient' }
    customFeatures: [], // written on the sheet by the player: [{ id, name, desc, uses?: { max, reset } }]
    summary: null, // characterSummary(sheet), written by the open sheet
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
    removedProficiencies: arr(d.removedProficiencies).filter((x) => typeof x === 'string'),
    removedLanguages: arr(d.removedLanguages).filter((x) => typeof x === 'string'),
    ammo: obj(d.ammo) || {},
    extraFeats: arr(d.extraFeats).filter((f) => f && typeof f === 'object' && typeof f.index === 'string' && f.id),
    proficiencyMarks: obj(d.proficiencyMarks) || {},
    customFeatures: arr(d.customFeatures).filter((f) => f && typeof f === 'object' && f.id && typeof f.name === 'string'),
    summary: obj(d.summary),
  }
}

/**
 * The numbers a DM's party and combat need, from a worked-out sheet (lib/characterRules.js
 * derive). Saved on the character as `summary` whenever they change.
 */
export function characterSummary(sheet) {
  return {
    ac: sheet.ac ?? null,
    maxHp: sheet.maxHp ?? null,
    speed: sheet.speed ?? null,
    initiative: sheet.initiative ?? null,
    passivePerception: sheet.passive?.perception ?? null,
    passiveInsight: sheet.passive?.insight ?? null,
    passiveInvestigation: sheet.passive?.investigation ?? null,
    spellDc: sheet.casting?.[0]?.dc ?? null,
    languages: (sheet.languages || []).join(', '),
    // What comes back on a short rest (resource ids), so a DM's rest needs no rules engine (withCharacterRest).
    shortRest: (sheet.resources || []).filter((r) => r.reset === 'short').map((r) => r.id),
  }
}

/**
 * A rest the DM calls for a character playing in their campaign (worker/domain/players.js
 * restLinkedCharacters). Short: uses that come back on a short rest (and warlock pact slots);
 * spending hit dice is the player's. Long: hit points to maximum, death saves cleared, every
 * spell slot and use back, and half the character's hit dice (at least one), biggest first.
 * Hit points come from the sheet's summary; a character whose sheet was never opened keeps them.
 */
export function withCharacterRest(c, kind) {
  const short = new Set([...(c.summary?.shortRest || []), 'pact'])
  if (kind === 'short') {
    const resources = Object.fromEntries(Object.entries(c.resources || {}).filter(([id]) => !short.has(id)))
    return { ...c, resources }
  }
  let regain = Math.max(1, Math.floor(characterLevel(c) / 2))
  const hitDiceUsed = { ...c.hitDiceUsed }
  for (const die of Object.keys(hitDiceUsed).sort((a, b) => Number(b) - Number(a))) {
    const back = Math.min(regain, Number(hitDiceUsed[die]) || 0)
    hitDiceUsed[die] = (Number(hitDiceUsed[die]) || 0) - back
    regain -= back
  }
  const maxHp = c.summary?.maxHp
  return {
    ...c,
    hp: { ...c.hp, current: Number.isFinite(maxHp) ? maxHp : c.hp.current },
    deathSaves: { successes: 0, failures: 0 },
    resources: {},
    spells: { ...c.spells, slotsUsed: {} },
    hitDiceUsed,
  }
}

/** Conditions as the combat tracker keeps them: [{ index, name, rounds }] (rounds: null until removed). */
export function cleanConditions(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const x of list) {
    if (!x || typeof x.index !== 'string' || typeof x.name !== 'string' || seen.has(x.index)) continue
    seen.add(x.index)
    const rounds = Math.floor(Number(x.rounds))
    out.push({ index: x.index.slice(0, 60), name: x.name.slice(0, 60), rounds: rounds > 0 ? rounds : null })
  }
  return out.slice(0, 20)
}

/** An inventory entry from an item list summary (lib/api.js getItemList, or homebrew): the numbers the sheet needs are copied in. */
export function inventoryItem(item, count = 1, id) {
  // An item of the player's own, written on the sheet like on paper: just a name (and notes).
  if (item.own) return { id, index: null, source: 'own', name: String(item.name || '').trim() || 'Item', count, equipped: false, weight: null, costGp: null, ...(item.notes ? { notes: item.notes } : {}) }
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
    // A magic item's effects while equipped (lib/itemEffects.js): AC, attack and damage, saves, set scores.
    ...(item.effects && { effects: item.effects }),
  }
}

/** What opens when an inventory entry is clicked: the item, or for one of the player's own, its notes. */
export const inventoryDetails = (it) =>
  it.source === 'own'
    ? { type: 'text', name: it.name, subtitle: 'Your own item', desc: it.notes || 'An item written on your sheet. It isn’t from the rules or your homebrew, so the app doesn’t know what it does.' }
    : { type: 'item', source: it.source === 'magic' ? 'magic' : 'mundane', index: it.index, name: it.name }

/** Total character level (all classes). */
export const characterLevel = (c) => c.classes.reduce((sum, k) => sum + (Number(k.level) || 0), 0)

/** "Level 5 Hill Dwarf Cleric 3 / Fighter 2", or what's chosen so far. Empty for a blank character. */
export function characterTagline(c) {
  const race = c.race ? c.race.subrace?.name || c.race.name : ''
  const classes = c.classes.map((k) => (c.classes.length > 1 ? `${k.name} ${k.level}` : k.name)).join(' / ')
  const level = characterLevel(c)
  return [level ? `Level ${level}` : '', race, classes].filter(Boolean).join(' ')
}

/* ---------- export / import ---------- */

export const CHARACTER_FILE_KIND = 'campaign-codex-character'

/**
 * A character as a self-contained file: its data, plus the homebrew it uses (any library
 * entry whose index appears in it: race, class, subclass, background, feats, spells), so it
 * can be imported into another account. The id, version and campaign stay behind.
 */
export function characterFile(character, library = {}) {
  const { id: _id, version: _version, campaignId: _campaignId, createdAt: _createdAt, updatedAt: _updatedAt, ...data } = character
  const text = JSON.stringify(data)
  const homebrew = {}
  for (const [section, entries] of Object.entries(library)) {
    if (section === 'items' || !Array.isArray(entries)) continue // inventory entries carry their own numbers
    const used = entries.filter((e) => e?.index && text.includes(`"${e.index}"`)).map(unshared) // a DM's shared homebrew travels as a plain copy
    if (used.length) homebrew[section] = used
  }
  return { kind: CHARACTER_FILE_KIND, version: 1, exportedAt: new Date().toISOString(), character: data, homebrew }
}

/** Reads a character file. Throws a readable error if it isn't one. Returns { character, homebrew }. */
export async function readCharacterFile(file) {
  let data
  try {
    data = JSON.parse(await file.text())
  } catch {
    throw new Error('That file isn’t valid JSON')
  }
  const character = data?.kind === CHARACTER_FILE_KIND ? data.character : null
  if (!character || typeof character !== 'object' || Array.isArray(character)) throw new Error('That isn’t a Campaign Codex character file')
  const name = typeof character.name === 'string' && character.name.trim() ? character.name.trim().slice(0, MAX_CHARACTER_NAME) : 'Imported character'
  const homebrew = data.homebrew && typeof data.homebrew === 'object' && !Array.isArray(data.homebrew) ? data.homebrew : {}
  return { character: { ...migrateCharacterData(character), name }, homebrew }
}

/**
 * The sheet's Import over this character: the file's character replaces everything on it
 * (name, build, numbers, inventory, notes…). Only what belongs to the table stays: which
 * campaign it plays in, and while it's in one, the conditions the DM set on it.
 */
export function withImportedCharacter(current, imported) {
  return {
    ...imported,
    id: current.id,
    version: current.version,
    campaignId: current.campaignId ?? null,
    createdAt: current.createdAt,
    updatedAt: current.updatedAt,
    conditions: current.campaignId ? current.conditions : imported.conditions,
  }
}
