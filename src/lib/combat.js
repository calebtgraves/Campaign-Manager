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
