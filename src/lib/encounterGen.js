/**
 * Random encounter generation: searches random monster combinations for one
 * whose adjusted XP lands inside the requested difficulty band.
 */
import { DIFFICULTIES, evaluateEncounter, partyThresholds } from './rules'
import { randInt, shuffle } from './util'

/** XP band [min, max) for a difficulty. Deadly is capped at 1.5× the deadly threshold. */
export function difficultyBand(levels, difficulty) {
  const t = partyThresholds(levels)
  const i = DIFFICULTIES.indexOf(difficulty)
  const min = t[difficulty]
  const max = i < DIFFICULTIES.length - 1 ? t[DIFFICULTIES[i + 1]] : Math.round(t.deadly * 1.5)
  return [min, max]
}

/**
 * @param monsters full monster summary list
 * @param levels   party levels
 * @param options  { difficulty, types: string[], maxDistinct, maxCount }
 * @returns array of { monster, count } or null if nothing fits
 */
export function generateEncounter(monsters, levels, { difficulty = 'medium', types = [], maxDistinct = 2, maxCount = 8 } = {}) {
  const [min, max] = difficultyBand(levels, difficulty)
  const avgLevel = levels.reduce((s, l) => s + l, 0) / levels.length
  const crCap = avgLevel + (difficulty === 'deadly' ? 5 : 3)

  const pool = monsters.filter((m) => m.cr <= crCap && m.xp <= max && (!types.length || types.includes(m.type)))
  if (!pool.length) return null

  const target = (min + max) / 2
  let best = null
  let bestScore = Infinity

  for (let attempt = 0; attempt < 600; attempt++) {
    const distinct = randInt(1, Math.min(maxDistinct, pool.length))
    const chosen = shuffle(pool).slice(0, distinct)
    const group = chosen.map((monster) => ({ monster, count: randInt(1, Math.max(1, Math.min(maxCount, Math.floor(max / monster.xp)))) }))
    const result = evaluateEncounter(
      group.map((g) => ({ xp: g.monster.xp, count: g.count })),
      levels,
    )
    const inBand = result.adjustedXp >= min && result.adjustedXp < max
    // Prefer in-band results close to the middle; out-of-band results are heavily penalized.
    const score = Math.abs(result.adjustedXp - target) + (inBand ? 0 : 1e6)
    if (score < bestScore) {
      best = group
      bestScore = score
    }
  }
  return best
}
