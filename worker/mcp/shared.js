/**
 * Shapes and schemas shared by the MCP tool modules (worker/mcp/tools/*).
 * Tools return plain data; these turn campaign objects into what the AI sees.
 */
import { z } from 'zod'
import { formatGameDate } from '../../src/lib/calendar'
import { COINS, pileToText, pileValue } from '../../src/lib/loot'
import { NPC_FIELDS, npcTagline } from '../../src/lib/npc'
import { CR_VALUES, evaluateEncounter, formatCR } from '../../src/lib/rules'

/** A mistake in the AI's request: shown to it as a tool error it can fix. */
export class ToolError extends Error {}

/* ---------- schemas ---------- */

export const campaignId = z.string().describe('The campaign’s id, from list_campaigns')

/*
 * Fixed option lists, matching the app's own pickers, so the AI can only send
 * values the app accepts. Free-text fields in the app stay strings here.
 */
export const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan']
export const CREATURE_TYPES = ['aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey', 'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'swarm of tiny beasts', 'undead']
export const ALIGNMENTS = ['lawful good', 'neutral good', 'chaotic good', 'lawful neutral', 'neutral', 'chaotic neutral', 'lawful evil', 'neutral evil', 'chaotic evil', 'unaligned']
export const CR_LABELS = CR_VALUES.map(formatCR)
export const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Exhaustion', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious']
export const NPC_RACES = ['human', 'dwarf', 'elf', 'halfling', 'gnome', 'half-elf', 'half-orc', 'dragonborn', 'tiefling']
export const OCCUPATION_GROUPS = ['Craft', 'Trade', 'Labor', 'Scholar', 'Entertainer', 'Martial', 'Wilderness', 'Faith', 'Arcane', 'Nobility', 'Underworld']

/** A challenge rating as the app writes it: "0", "1/8", "1/4", "1/2", "1" … "30". */
export const crSchema = z.enum(CR_LABELS)

/* ---------- NPCs ---------- */

export const npcSummary = (npc) => ({ id: npc.id, name: npc.name, tagline: npcTagline(npc), dead: !!npc.dead })
export const npcDetail = (npc) => {
  const out = { id: npc.id }
  for (const [field] of NPC_FIELDS) out[field] = npc[field] ?? ''
  return { ...out, statBlock: npc.statBlock || null, notes: npc.notes || '', dead: !!npc.dead }
}

/* ---------- party ---------- */

export const partySummary = (m) => ({
  id: m.id,
  name: m.name,
  player: m.playerName || null,
  race: m.race || null,
  class: m.className || null,
  level: m.level,
  tracking: m.tracking === 'app' ? 'in the app' : m.tracking === 'linked' ? 'on the player’s sheet in the app (HP is the player’s: read only)' : 'on the player’s own sheet',
  ac: m.ac,
  ...(m.tracking === 'app' || (m.tracking === 'linked' && m.maxHp) ? { hp: m.hp, maxHp: m.maxHp } : {}),
  atTheTable: m.active !== false,
})

export const partyDetail = (m) => ({
  id: m.id,
  name: m.name,
  playerName: m.playerName || '',
  race: m.race || '',
  className: m.className || '',
  level: m.level,
  trackedInApp: m.tracking === 'app',
  ...(m.tracking === 'linked' ? { linkedSheet: true, hpNote: 'HP comes from the player’s sheet; only the player changes it.' } : {}),
  ac: m.ac,
  ...(m.tracking === 'app' || (m.tracking === 'linked' && m.maxHp) ? { hp: m.hp, maxHp: m.maxHp, speed: m.speed } : {}),
  passivePerception: m.passivePerception,
  passiveInsight: m.passiveInsight,
  passiveInvestigation: m.passiveInvestigation,
  spellDc: m.spellDc || null,
  languages: m.languages || '',
  inspiration: !!m.inspiration,
  atTheTable: m.active !== false,
  notes: m.notes || '',
})

/* ---------- journal ---------- */

export const entrySummary = (e, calendar) => ({
  id: e.id,
  type: e.type,
  session: e.session,
  title: e.title || '',
  body: e.body || '',
  inGame: typeof e.gameTime === 'number' ? formatGameDate(e.gameTime, calendar.config) : null,
})

/* ---------- encounters ---------- */

/** Levels of the characters an encounter is for (the party at the table, or the chosen ones). */
export function encounterLevels(campaign, encounter) {
  return campaign.party
    .filter((p) => p.active !== false && (!encounter?.partyIds || encounter.partyIds.includes(p.id)))
    .map((p) => Number(p.level) || 1)
}

export function encounterSummary(campaign, e) {
  const levels = encounterLevels(campaign, e)
  const rating = levels.length && e.monsters.length ? evaluateEncounter(e.monsters, levels) : null
  const useXp = campaign.settings.useXp !== false
  return {
    id: e.id,
    name: e.name,
    creatures: e.monsters.map((m) => ({ index: m.index, name: m.name, count: m.count, cr: formatCR(m.cr), ...(useXp ? { xp: m.xp } : {}) })),
    notes: e.notes || '',
    forCharacters: e.partyIds ? campaign.party.filter((p) => e.partyIds.includes(p.id)).map((p) => p.name) : 'the party at the table',
    difficulty: rating
      ? { rating: rating.difficulty, adjustedXp: rating.adjustedXp, ...(useXp ? { xpPerCharacter: rating.xpPerPlayer } : {}), thresholds: rating.thresholds }
      : levels.length
        ? null
        : 'unknown: no characters to rate it against',
    timesRun: e.timesRun || 0,
  }
}

/* ---------- combat ---------- */

export const combatantSummary = (c) => ({
  id: c.id,
  name: c.name,
  kind: { pc: 'player character', monster: 'creature', npc: 'NPC' }[c.kind] || c.kind,
  initiative: c.initiative,
  ac: c.ac,
  hp: c.hp,
  maxHp: c.maxHp,
  tempHp: c.tempHp || 0,
  conditions: c.conditions.map((x) => (x.rounds ? `${x.name} (${x.rounds} rounds)` : x.name)),
  concentrating: !!c.concentrating,
  defeated: !!c.defeated,
  ...(c.kind === 'pc' ? { deathSaves: c.deathSaves, hpTrackedInApp: c.tracked !== false } : {}),
  ...(c.sheetHp ? { sheetHp: { ...c.sheetHp, note: 'From the player’s sheet; only the player changes it.' } } : {}),
  ...(c.monsterIndex ? { statBlock: c.monsterIndex } : {}),
  ...(c.npcId ? { npcId: c.npcId } : {}),
  ...(c.cr !== undefined && c.kind !== 'pc' ? { cr: formatCR(c.cr), xp: c.xp } : {}),
  notes: c.notes || '',
})

export function combatState(campaign, { logLines = 15 } = {}) {
  const { combat } = campaign
  if (!combat.active) return { active: false }
  const current = combat.combatants.find((c) => c.id === combat.turnId)
  return {
    active: true,
    name: combat.name,
    stage: combat.round === 0 ? 'setup: rolling initiative (call begin_combat to start round 1)' : 'running',
    round: combat.round,
    currentTurn: current ? { id: current.id, name: current.name } : null,
    order: combat.combatants.map(combatantSummary),
    recentLog: combat.log.slice(0, logLines).map((l) => `Round ${l.round}: ${l.text}`),
  }
}

/* ---------- loot ---------- */

export const pileItemSummary = (i) => ({
  id: i.id,
  name: i.spell ? `${i.name} (${i.spell.name})` : i.name,
  kind: i.kind,
  quantity: i.quantity || 1,
  ...(i.rarity ? { rarity: i.rarity } : {}),
  ...(i.valueGp ? { valueGp: i.valueGp } : {}),
  ...(i.attunement ? { attunement: true } : {}),
  ...(i.ref ? { itemId: `${i.ref.source === 'magic' ? 'magic' : 'gear'}:${i.ref.index}` } : {}),
  ...(i.customId ? { itemId: `custom:${i.customId}` } : {}),
})

export const pileSummary = (p) => ({
  id: p.id,
  name: p.name,
  coins: Object.fromEntries(COINS.filter((c) => p.coins[c]).map((c) => [c, p.coins[c]])),
  items: p.items.map(pileItemSummary),
  totalValueGp: Math.round(pileValue(p) * 100) / 100,
  awarded: !!p.awardedAt,
  asText: pileToText(p),
})

/* ---------- compendium ---------- */

export const monsterRow = (m) => ({
  index: m.index,
  name: m.name,
  size: m.size,
  type: m.subtype ? `${m.type} (${m.subtype})` : m.type,
  cr: formatCR(m.cr),
  xp: m.xp,
  ac: m.ac,
  hp: m.hp,
  ...(m.homebrew ? { homebrew: true } : {}),
})

export const spellRow = (s) => ({
  index: s.index,
  name: s.name,
  level: s.level === 0 ? 'cantrip' : s.level,
  school: s.school,
  classes: s.classes,
  ...(s.concentration ? { concentration: true } : {}),
  ...(s.ritual ? { ritual: true } : {}),
  ...(s.homebrew ? { homebrew: true } : {}),
})

export const itemRow = (i) => ({
  id: i.id,
  name: i.name,
  category: i.category,
  ...(i.rarity ? { rarity: i.rarity } : {}),
  ...(i.cost ? { cost: i.cost } : i.valueGp ? { cost: `${i.valueGp} gp` } : {}),
  ...(i.attunement ? { attunement: true } : {}),
  ...(i.custom ? { homebrew: true } : {}),
})

/** Drops the API's bookkeeping fields from an SRD record. */
export function clean(record) {
  return JSON.parse(JSON.stringify(record, (key, value) => (key === 'url' || key === 'updated_at' || key === '_id' ? undefined : value)))
}
