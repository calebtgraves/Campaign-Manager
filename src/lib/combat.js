/**
 * Pure helpers for the combat tracker. Combat state lives in the campaign:
 * { active, round, turnId, combatants: [...], name, startedAt, log: [...] }
 */
import { averageOf, d20Notation, roll } from './dice'
import { abilityMod, uid } from './util'

export function emptyCombat() {
  return { active: false, round: 0, turnId: null, combatants: [], name: '', startedAt: null, encounterId: null, log: [] }
}

/** Monster HP based on the campaign setting ("average" or "roll"). */
export function monsterHp(monster, mode) {
  if (mode === 'roll' && monster.hpRoll) {
    const result = roll(monster.hpRoll)
    if (result) return Math.max(1, result.total)
  }
  return monster.hp
}

/**
 * Creates numbered monster combatants (e.g. "Goblin 1", "Goblin 2").
 * @param monster summary from getMonsterList()
 */
export function monsterCombatants(monster, count, hpMode, existing = []) {
  const already = existing.filter((c) => c.monsterIndex === monster.index).length
  const needsNumber = count > 1 || already > 0
  return Array.from({ length: count }, (_, i) => {
    const hp = monsterHp(monster, hpMode)
    return {
      id: uid(),
      kind: 'monster',
      baseName: monster.name,
      name: needsNumber ? `${monster.name} ${already + i + 1}` : monster.name,
      monsterIndex: monster.index,
      cr: monster.cr,
      xp: monster.xp,
      initiative: null,
      initBonus: abilityMod(monster.dex ?? 10),
      ac: monster.ac,
      hp,
      maxHp: hp,
      tempHp: 0,
      conditions: [],
      defeated: false,
      concentrating: false,
      notes: '',
    }
  })
}

/**
 * When a second copy of a monster joins, renames the original "Goblin" to
 * "Goblin 1" so every copy is distinguishable at the table.
 */
export function numberDuplicates(list) {
  const counts = {}
  list.forEach((c) => c.baseName && (counts[c.baseName] = (counts[c.baseName] || 0) + 1))
  return list.map((c) => (c.baseName && counts[c.baseName] > 1 && c.name === c.baseName ? { ...c, name: `${c.baseName} 1` } : c))
}

/** Creates a combatant for a party member. Players who track their own sheets have no HP here (AC is always known). */
export function partyCombatant(member) {
  const tracked = member.tracking === 'app'
  return {
    id: uid(),
    kind: 'pc',
    partyId: member.id,
    name: member.name,
    playerName: member.playerName,
    initiative: null,
    initBonus: 0, // players roll their own initiative and call it out
    ac: Number(member.ac) || null,
    hp: tracked ? Number(member.hp ?? member.maxHp) || 0 : null,
    maxHp: tracked ? Number(member.maxHp) || 0 : null,
    tempHp: 0,
    tracked,
    conditions: [],
    defeated: false,
    concentrating: false,
    deathSaves: { success: 0, fail: 0 },
    notes: '',
  }
}

/** A blank custom combatant (lair action, ally, hazard, etc.). */
export function customCombatant({ name, initBonus = 0, ac = null, hp = null, kind = 'npc', monsterIndex = null }) {
  return {
    id: uid(),
    kind,
    name,
    monsterIndex,
    initiative: null,
    initBonus: Number(initBonus) || 0,
    ac: ac === null || ac === '' ? null : Number(ac),
    hp: hp === null || hp === '' ? null : Number(hp),
    maxHp: hp === null || hp === '' ? null : Number(hp),
    tempHp: 0,
    conditions: [],
    defeated: false,
    concentrating: false,
    notes: '',
  }
}

/**
 * A roster NPC as a combatant: their SRD stat block's AC/HP/initiative when they have one,
 * otherwise a blank NPC. Keeps the NPC's own name (never numbered like monsters).
 */
export function npcCombatant(npc, statSummary, hpMode) {
  const [entry] = statSummary ? monsterCombatants(statSummary, 1, hpMode, []) : [customCombatant({ name: npc.name, kind: 'npc' })]
  // eslint-disable-next-line no-unused-vars
  const { baseName, ...rest } = entry
  return { ...rest, kind: 'npc', name: npc.name, npcId: npc.id }
}

/** Rolls initiative for one combatant. */
export function rollInitiative(combatant) {
  return roll(d20Notation(combatant.initBonus)).total
}

/** Sort order: initiative desc, then initiative bonus desc, then name. Unrolled go last. */
export function sortCombatants(list) {
  return [...list].sort((a, b) => {
    const ai = a.initiative ?? -Infinity
    const bi = b.initiative ?? -Infinity
    if (bi !== ai) return bi - ai
    if (b.initBonus !== a.initBonus) return b.initBonus - a.initBonus
    return a.name.localeCompare(b.name)
  })
}

/**
 * Applies damage (temp HP absorbs first). Returns the updated combatant and
 * a concentration DC when the combatant was concentrating.
 */
export function applyDamage(combatant, amount) {
  if (combatant.hp === null) return { combatant, concentrationDc: combatant.concentrating ? Math.max(10, Math.floor(amount / 2)) : null }
  let remaining = amount
  let tempHp = combatant.tempHp || 0
  const absorbed = Math.min(tempHp, remaining)
  tempHp -= absorbed
  remaining -= absorbed
  const hp = Math.max(0, combatant.hp - remaining)

  const updated = { ...combatant, hp, tempHp }
  if (hp === 0 && combatant.kind !== 'pc') updated.defeated = true
  if (hp === 0 && combatant.kind === 'pc' && !updated.conditions.some((c) => c.index === 'unconscious')) {
    updated.conditions = [...updated.conditions, { index: 'unconscious', name: 'Unconscious' }]
  }
  return { combatant: updated, concentrationDc: combatant.concentrating ? Math.max(10, Math.floor(amount / 2)) : null }
}

export function applyHealing(combatant, amount) {
  if (combatant.hp === null) return combatant
  const hp = Math.min(combatant.maxHp, combatant.hp + amount)
  const revived = combatant.hp === 0 && hp > 0
  return {
    ...combatant,
    hp,
    defeated: hp > 0 ? false : combatant.defeated,
    deathSaves: revived ? { success: 0, fail: 0 } : combatant.deathSaves,
    conditions: revived ? combatant.conditions.filter((c) => c.index !== 'unconscious') : combatant.conditions,
  }
}

/* ---------- damage types and defences ---------- */

export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder']
/** The types the usual "from nonmagical attacks" defences are about. */
export const PHYSICAL_TYPES = ['bludgeoning', 'piercing', 'slashing']
/** A target's defence against one hit: none, resistant (½), immune (0) or vulnerable (×2). */
export const DEFENSES = ['normal', 'resist', 'immune', 'vuln']

/**
 * Whether one stat block defence entry (e.g. "fire", "bludgeoning, piercing, and slashing from
 * nonmagical attacks that aren't silvered") covers a hit of this type. Entries with other conditions
 * ("from magic weapons wielded by good creatures", "damage from spells") are left to the DM.
 */
function entryCovers(entry, type, magical) {
  const text = String(entry?.name ?? entry ?? '').toLowerCase()
  if (!new RegExp(`\\b${type}\\b`).test(text)) return false
  if (/non-?magical/.test(text)) return !magical
  return !/\b(from|while|except|that|when|if)\b/.test(text)
}

/**
 * A creature's defence against a damage type, from its stat block (the monster summary's or the
 * full stat block's immunity / resistance / vulnerability lists). magical: the attack is magical
 * (or silvered, adamantine…), which gets past "nonmagical" defences. Resistant and vulnerable together cancel out.
 */
export function defenseAgainst(monster, type, magical = false) {
  if (!monster || !type) return 'normal'
  const list = (key) => monster[key] || monster[`damage_${key}`] || []
  const has = (key) => list(key).some((entry) => entryCovers(entry, type, magical))
  if (has('immunities')) return 'immune'
  const resist = has('resistances')
  const vuln = has('vulnerabilities')
  return resist === vuln ? 'normal' : resist ? 'resist' : 'vuln'
}

/** The damage one target takes: halved for a save, then halved for resistance or doubled for vulnerability (rounding down each time). */
export function damageTaken(amount, { saved = false, defense = 'normal' } = {}) {
  if (defense === 'immune') return 0
  let value = saved ? Math.floor(amount / 2) : amount
  if (defense === 'resist') value = Math.floor(value / 2)
  if (defense === 'vuln') value *= 2
  return value
}

/**
 * Damage, healing or temp HP for some combatants, as the HP dialog applies it (the Combat page and
 * MCP change_hp). Damage can come in several parts of different types (a hit plus Divine Smite):
 * parts [{ amount, type }] (or amount + type for one). saved: ids that take half; defenses:
 * { [id]: { [type or '']: 'resist' | 'immune' | 'vuln' } }, each part reduced by its own type.
 * Returns { updated: Map(id → combatant), messages, concentration }.
 */
export function hpChanges(combatants, { mode, amount = 0, type = null, parts, targetIds, saved = [], defenses = {} }) {
  const hits = (parts?.length ? parts : [{ amount, type }]).map((p) => ({ amount: Math.max(0, Math.floor(Number(p.amount) || 0)), type: p.type || null })).filter((p, i) => p.amount || i === 0)
  const updated = new Map()
  const messages = []
  const concentration = []
  for (const c of combatants) {
    if (!targetIds.includes(c.id)) continue
    const isSaved = saved.includes(c.id)
    if (mode === 'temp') {
      updated.set(c.id, { ...c, tempHp: isSaved ? Math.floor(hits[0].amount / 2) : hits[0].amount })
    } else if (mode === 'heal') {
      const value = isSaved ? Math.floor(hits[0].amount / 2) : hits[0].amount
      updated.set(c.id, applyHealing(c, value))
      messages.push(`${c.name} healed ${value}`)
    } else {
      const { total, text } = damageText(hits, { saved: isSaved, defenses: defenses[c.id] })
      if (!total) {
        messages.push(`${c.name} took no ${text}`)
        continue
      }
      const { combatant, concentrationDc } = applyDamage(c, total)
      updated.set(c.id, combatant)
      messages.push(`${c.name} took ${text}${combatant.defeated && !c.defeated ? ' and fell' : ''}`)
      if (concentrationDc) concentration.push(`${c.name}: concentration save DC ${concentrationDc}`)
    }
  }
  return { updated, messages, concentration }
}

/** A target's defence against one type, from hpChanges' defenses entry (a map by type, or one defence for every type). */
export function defenseFor(entry, type) {
  if (!entry) return 'normal'
  if (typeof entry === 'string') return entry
  return entry[type || ''] || 'normal'
}

const DEFENSE_WORD = { resist: 'resistant', immune: 'immune', vuln: 'vulnerable' }

/**
 * What one target takes from the parts, and the log text after "took": "7 fire damage (saved, resistant)",
 * "14 damage (5 slashing + 9 radiant; resistant to slashing)", "no fire damage (immune)".
 */
export function damageText(hits, { saved = false, defenses } = {}) {
  const taken = hits.map((p) => ({ ...p, defense: defenseFor(defenses, p.type), taken: damageTaken(p.amount, { saved, defense: defenseFor(defenses, p.type) }) }))
  const total = taken.reduce((sum, p) => sum + p.taken, 0)
  if (taken.length === 1) {
    const [p] = taken
    const why = [saved && 'saved', DEFENSE_WORD[p.defense]].filter(Boolean)
    return { total, text: `${total || ''}${total ? ' ' : ''}${p.type ? `${p.type} ` : ''}damage${why.length ? ` (${why.join(', ')})` : ''}` }
  }
  const split = taken.map((p) => `${p.taken} ${p.type || 'untyped'}`).join(' + ')
  const why = [saved && 'saved', ...taken.filter((p) => p.defense !== 'normal').map((p) => `${DEFENSE_WORD[p.defense]} to ${p.type || 'untyped'}`)].filter(Boolean)
  return { total, text: `${total || ''}${total ? ' ' : ''}damage (${split}${why.length ? `; ${why.join(', ')}` : ''})` }
}

/** Health state used for colouring HP bars. */
export function healthState(combatant) {
  if (combatant.hp === null || !combatant.maxHp) return 'unknown'
  const ratio = combatant.hp / combatant.maxHp
  if (combatant.hp === 0) return 'down'
  if (ratio <= 0.25) return 'critical'
  if (ratio <= 0.5) return 'bloodied'
  return 'healthy'
}

/** How a creature looks hurt, in a word, for players who see only that (settings.playerHpView 'condition'). Null when its HP isn't tracked. */
export function healthWord(combatant) {
  if (combatant.defeated) return 'Down'
  if (combatant.hp === null || combatant.hp === undefined || !combatant.maxHp) return null
  const ratio = combatant.hp / combatant.maxHp
  if (combatant.hp <= 0) return 'Down'
  if (ratio >= 1) return 'Unhurt'
  if (ratio > 0.5) return 'Wounded'
  if (ratio > 0.25) return 'Bloodied'
  return 'Near death'
}

/** Next living combatant's id after the current one; wraps around and reports new rounds. */
export function nextTurn(combat) {
  const order = combat.combatants.filter((c) => !c.defeated)
  if (!order.length) return { turnId: null, round: combat.round, newRound: false }
  const index = order.findIndex((c) => c.id === combat.turnId)
  const nextIndex = index + 1
  if (index === -1 || nextIndex >= order.length) {
    return { turnId: order[0].id, round: index === -1 ? Math.max(1, combat.round) : combat.round + 1, newRound: index !== -1 }
  }
  return { turnId: order[nextIndex].id, round: combat.round, newRound: false }
}

export function previousTurn(combat) {
  const order = combat.combatants.filter((c) => !c.defeated)
  if (!order.length) return { turnId: null, round: combat.round }
  const index = order.findIndex((c) => c.id === combat.turnId)
  if (index <= 0) {
    if (combat.round <= 1) return { turnId: order[0].id, round: 1 }
    return { turnId: order[order.length - 1].id, round: combat.round - 1 }
  }
  return { turnId: order[index - 1].id, round: combat.round }
}

/** Total XP for defeated monsters, used when combat ends. */
/** XP for defeated monsters, plus any NPC combatants (by id) the DM chose to award. */
export function defeatedXp(combat, awardedIds = []) {
  return combat.combatants
    .filter((c) => (c.kind === 'monster' && c.defeated) || awardedIds.includes(c.id))
    .reduce((sum, c) => sum + (c.xp || 0), 0)
}

/** Average HP of a monster's hit-dice notation (fallback for custom entries). */
export { averageOf }

/** When auto-roll is on, monsters and NPCs roll initiative on joining; players never do. */
export function withAutoInitiative(combatants, autoRoll) {
  if (!autoRoll) return combatants
  return combatants.map((c) => (c.kind === 'pc' || c.initiative !== null ? c : { ...c, initiative: rollInitiative(c) }))
}
