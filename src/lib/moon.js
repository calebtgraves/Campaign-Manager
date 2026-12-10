/**
 * Moons and their phases. A world has any number of moons (world.moons, lib/world.js):
 *   { id, name, cycle (days from one new moon to the next; may be fractional),
 *     phases: [names, starting with the new moon], offset (days into its cycle on day 0) }
 * Phases split the cycle evenly, each centred on its moment: the first phase is centred on
 * the new moon (day 0 of the cycle), the middle one on the full moon.
 * Days are counted like the calendar's totalDays (lib/calendar.js toGameDate).
 */
import { uid } from './util'

export const EARTH_PHASES = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent']

/** The real Moon: what a world on the real-world calendar starts with. */
export const DEFAULT_MOONS = [{ id: 'moon', name: 'The Moon', cycle: 29.53, phases: EARTH_PHASES, offset: 0 }]

export const newMoon = (n = 1) => ({ id: uid(), name: n > 1 ? `Moon ${n}` : 'The Moon', cycle: 29.53, phases: EARTH_PHASES, offset: 0 })

const mod = (a, n) => ((a % n) + n) % n
const cycleOf = (moon) => Math.max(0.01, Number(moon.cycle) || 1)

/**
 * A moon on a day: { phase (name), phaseIndex, dayOfCycle (1-based, whole days),
 * age (days into the cycle, fractional), fraction (0 new .. 0.5 full .. 1), lit (0..1) }.
 */
export function moonOn(moon, totalDays) {
  const cycle = cycleOf(moon)
  const age = mod(totalDays + (Number(moon.offset) || 0), cycle)
  const fraction = age / cycle
  const phases = moon.phases?.length ? moon.phases : ['']
  const phaseIndex = Math.floor(mod(fraction + 0.5 / phases.length, 1) * phases.length) % phases.length
  return { phase: phases[phaseIndex], phaseIndex, dayOfCycle: Math.floor(age) + 1, age, fraction, lit: (1 - Math.cos(2 * Math.PI * fraction)) / 2 }
}

/** The offset that puts a moon on a given day of its cycle (1-based) on `totalDays`. */
export const offsetFor = (moon, totalDays, dayOfCycle) => mod(dayOfCycle - 1 - totalDays, cycleOf(moon))

/** The day of its cycle (1-based) at the middle of a phase: for "it's a full moon today". */
export const middleOfPhase = (moon, phaseIndex) => Math.floor(mod((phaseIndex / (moon.phases?.length || 1)) * cycleOf(moon), cycleOf(moon))) + 1
