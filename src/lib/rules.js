/**
 * 5e (2014) rules data used by the encounter builder and other tools.
 * Values come from the Dungeon Master's Guide encounter-building guidelines.
 */

/** XP thresholds per character level: [easy, medium, hard, deadly]. */
export const XP_THRESHOLDS = {
  1: [25, 50, 75, 100],
  2: [50, 100, 150, 200],
  3: [75, 150, 225, 400],
  4: [125, 250, 375, 500],
  5: [250, 500, 750, 1100],
  6: [300, 600, 900, 1400],
  7: [350, 750, 1100, 1700],
  8: [450, 900, 1400, 2100],
  9: [550, 1100, 1600, 2400],
  10: [600, 1200, 1900, 2800],
  11: [800, 1600, 2400, 3600],
  12: [1000, 2000, 3000, 4500],
  13: [1100, 2200, 3400, 5100],
  14: [1250, 2500, 3800, 5700],
  15: [1400, 2800, 4300, 6400],
  16: [1600, 3200, 4800, 7200],
  17: [2000, 3900, 5900, 8800],
  18: [2100, 4200, 6300, 9500],
  19: [2400, 4900, 7300, 10900],
  20: [2800, 5700, 8500, 12700],
}

export const DIFFICULTIES = ['easy', 'medium', 'hard', 'deadly']

/** XP awarded per challenge rating. */
export const CR_XP = {
  0: 10, 0.125: 25, 0.25: 50, 0.5: 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800,
  6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900, 11: 7200, 12: 8400, 13: 10000,
  14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000,
  21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000,
  28: 120000, 29: 135000, 30: 155000,
}

export const CR_VALUES = Object.keys(CR_XP).map(Number).sort((a, b) => a - b)

/** 0.125 -> "1/8", 0.5 -> "1/2", 3 -> "3" */
export function formatCR(cr) {
  if (cr === 0.125) return '1/8'
  if (cr === 0.25) return '1/4'
  if (cr === 0.5) return '1/2'
  return String(cr)
}

/** Encounter multiplier steps, used to adjust for the number of monsters. */
const MULTIPLIER_STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5]

/**
 * Returns the XP multiplier for a number of monsters, shifted for small (< 3)
 * or large (6+) parties as the DMG suggests.
 */
export function encounterMultiplier(monsterCount, partySize = 4) {
  if (monsterCount <= 0) return 1
  let step
  if (monsterCount === 1) step = 1
  else if (monsterCount === 2) step = 2
  else if (monsterCount <= 6) step = 3
  else if (monsterCount <= 10) step = 4
  else if (monsterCount <= 14) step = 5
  else step = 6

  if (partySize < 3) step += 1
  else if (partySize >= 6) step -= 1
  return MULTIPLIER_STEPS[Math.max(0, Math.min(MULTIPLIER_STEPS.length - 1, step))]
}

/** Sums each character's thresholds into party thresholds. */
export function partyThresholds(levels) {
  const totals = { easy: 0, medium: 0, hard: 0, deadly: 0 }
  for (const level of levels) {
    const row = XP_THRESHOLDS[Math.min(20, Math.max(1, Number(level) || 1))]
    DIFFICULTIES.forEach((d, i) => (totals[d] += row[i]))
  }
  return totals
}

/**
 * Full difficulty calculation for an encounter.
 * @param {Array<{xp:number,count:number}>} monsters
 * @param {number[]} levels character levels
 */
export function evaluateEncounter(monsters, levels) {
  const monsterCount = monsters.reduce((sum, m) => sum + m.count, 0)
  const baseXp = monsters.reduce((sum, m) => sum + m.xp * m.count, 0)
  const multiplier = encounterMultiplier(monsterCount, levels.length)
  const adjustedXp = Math.round(baseXp * multiplier)
  const thresholds = partyThresholds(levels)

  let difficulty = 'trivial'
  for (const d of DIFFICULTIES) {
    if (adjustedXp >= thresholds[d]) difficulty = d
  }

  return {
    monsterCount,
    baseXp,
    multiplier,
    adjustedXp,
    thresholds,
    difficulty,
    xpPerPlayer: levels.length ? Math.floor(baseXp / levels.length) : 0,
  }
}

/** Groups a CR into the four treasure tiers from the DMG. */
export function treasureTier(cr) {
  if (cr <= 4) return 0
  if (cr <= 10) return 1
  if (cr <= 16) return 2
  return 3
}

export const TIER_LABELS = ['CR 0–4', 'CR 5–10', 'CR 11–16', 'CR 17+']

export const ABILITIES = [
  ['strength', 'STR'],
  ['dexterity', 'DEX'],
  ['constitution', 'CON'],
  ['intelligence', 'INT'],
  ['wisdom', 'WIS'],
  ['charisma', 'CHA'],
]
