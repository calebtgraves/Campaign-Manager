/**
 * Table-driven NPC generator (no AI): every field is a random pick from
 * npc-tables.json, and any field can be locked or re-rolled on its own.
 */
import { pick, randInt, uid, weightedPick } from './util'

/** Fields shown on the NPC card, in display order. */
export const NPC_FIELDS = [
  ['name', 'Name'],
  ['race', 'Race'],
  ['gender', 'Gender'],
  ['age', 'Age'],
  ['occupation', 'Occupation'],
  ['alignment', 'Alignment'],
  ['appearance', 'Appearance'],
  ['voice', 'Voice'],
  ['mannerism', 'Mannerism'],
  ['trait', 'Disposition'],
  ['talent', 'Talent'],
  ['ideal', 'Ideal'],
  ['bond', 'Bond'],
  ['flaw', 'Flaw'],
  ['motivation', 'Wants'],
  ['secret', 'Secret'],
]

/** Table phrases are lowercase; show them as sentences. */
const capitalize = (text = '') => text.charAt(0).toUpperCase() + text.slice(1)

const GENDERS = ['male', 'female']

/** Returns the name tables for a race, resolving "borrow" races like half-elves. */
/** The tables for a race; blank or custom races (from manual NPCs) use human tables. */
function raceTables(tables, raceKey) {
  return tables.races[raceKey] || tables.races.human
}

function nameTablesFor(tables, raceKey) {
  const race = raceTables(tables, raceKey)
  if (race.borrow) return tables.races[pick(race.borrow)].names
  return race.names
}

function syllableName(part) {
  if (!part) return ''
  if (part.list) return part.list.length ? pick(part.list) : ''
  if (!part.prefixes?.length) return ''
  return pick(part.prefixes) + pick(part.suffixes)
}

/** Generates a name appropriate to the race and presentation. */
export function generateName(tables, raceKey, gender) {
  const names = nameTablesFor(tables, raceKey)
  const style = GENDERS.includes(gender) ? gender : pick(GENDERS)

  // Some tieflings take a "virtue name" instead of a birth name.
  if (names.virtueNames && Math.random() < 0.35) return pick(names.virtueNames)

  const first = syllableName(names[style])
  const last = syllableName(names.surnames)
  return last ? `${first} ${last}` : first
}

function ageFor(tables, raceKey) {
  const [min, max] = raceTables(tables, raceKey)?.age || [18, 70]
  // Bias toward adults: average two rolls so extremes are rarer.
  return Math.round((randInt(min, max) + randInt(min, max)) / 2)
}

function displayRace(raceKey, raceNames) {
  return raceNames?.[raceKey] || raceKey.replace(/(^|-)\w/g, (s) => s.toUpperCase())
}

/**
 * Rolls a single field. `npc` is the current NPC so dependent fields
 * (e.g. a name depends on race) stay consistent.
 */
export function rollField(field, npc, tables, options = {}) {
  switch (field) {
    case 'race': {
      const weights = {}
      Object.entries(tables.races).forEach(([key, race]) => (weights[key] = race.weight))
      const key = options.race && options.race !== 'any' ? options.race : weightedPick(weights)
      return { raceKey: key, race: displayRace(key, options.raceNames) }
    }
    case 'gender':
      return { gender: options.gender && options.gender !== 'any' ? options.gender : pick(GENDERS) }
    case 'name':
      return { name: generateName(tables, npc.raceKey, npc.gender) }
    case 'age':
      return { age: ageFor(tables, npc.raceKey) }
    case 'occupation': {
      let pool = options.group && options.group !== 'any' ? tables.occupations.filter((o) => o.group === options.group) : tables.occupations
      if (!pool.length) pool = tables.occupations
      // If the NPC already has an alignment (e.g. it's locked), favour jobs that fit it.
      const alignmentIndex = tables.alignmentWeights?.order.indexOf(npc.alignment) ?? -1
      let job
      if (alignmentIndex >= 0) {
        const weights = {}
        pool.forEach((o, i) => (weights[i] = alignmentWeightsFor(tables, o)[alignmentIndex] ?? 1))
        const chosen = weightedPick(weights)
        job = chosen !== undefined ? pool[Number(chosen)] : pick(pool)
      } else {
        job = pick(pool)
      }
      return { occupation: job.name, statBlock: job.statBlock, occupationGroup: job.group }
    }
    case 'alignment': {
      // Weighted by occupation, so a pickpocket is never lawful good.
      const job = tables.occupations.find((o) => o.name.toLowerCase() === String(npc.occupation || '').trim().toLowerCase())
      if (!job || !tables.alignmentWeights) return { alignment: pick(tables.alignments) }
      const weights = {}
      tables.alignmentWeights.order.forEach((a, i) => (weights[a] = alignmentWeightsFor(tables, job)[i]))
      return { alignment: weightedPick(weights) || pick(tables.alignments) }
    }
    case 'appearance':
      return { appearance: capitalize(pick(tables.appearance)) }
    case 'voice':
      return { voice: capitalize(pick(tables.voices)) }
    case 'mannerism':
      return { mannerism: capitalize(pick(tables.mannerisms)) }
    case 'trait':
      return { trait: capitalize(pick(tables.interactionTraits)) }
    case 'talent':
      return { talent: capitalize(pick(tables.talents)) }
    case 'ideal':
      return { ideal: capitalize(pick(tables.ideals)) }
    case 'bond':
      return { bond: capitalize(pick(tables.bonds)) }
    case 'flaw':
      return { flaw: capitalize(pick(tables.flaws)) }
    case 'motivation':
      return { motivation: capitalize(pick(tables.motivations)) }
    case 'secret':
      return { secret: capitalize(pick(tables.secrets)) }
    default:
      return {}
  }
}

/**
 * Generates a full NPC. Locked fields are copied from `previous` unchanged.
 * Race and presentation are rolled first because the name and age depend on them.
 */
export function generateNpc(tables, options = {}, previous = null, locked = new Set()) {
  let npc = { id: uid(), createdAt: Date.now() }
  const order = ['race', 'gender', ...NPC_FIELDS.map(([f]) => f).filter((f) => f !== 'race' && f !== 'gender')]

  // Copy locked fields first, so the rolled ones can fit them
  // (e.g. a locked "lawful good" steers the occupation roll).
  if (previous) for (const field of order) if (locked.has(field)) npc = { ...npc, ...pickFieldValues(field, previous) }
  for (const field of order) {
    if (previous && locked.has(field)) continue
    npc = { ...npc, ...rollField(field, npc, tables, options) }
  }
  return npc
}

/** Alignment odds for an occupation: its own override, else its group's, else even odds. */
export function alignmentWeightsFor(tables, job) {
  const w = tables.alignmentWeights
  if (!w) return Array(9).fill(1)
  return w.occupations?.[job.name] || w.groups?.[job.group] || Array(w.order.length).fill(1)
}

/** Copies the stored values that belong to one field (some fields store extra data). */
function pickFieldValues(field, npc) {
  switch (field) {
    case 'race':
      return { race: npc.race, raceKey: npc.raceKey }
    case 'occupation':
      return { occupation: npc.occupation, statBlock: npc.statBlock, occupationGroup: npc.occupationGroup }
    default:
      return { [field]: npc[field] }
  }
}

/** Short one-line pitch used on saved NPC cards. */
export function npcTagline(npc) {
  const who = [npc.race, npc.occupation?.toLowerCase()].filter(Boolean).join(' ')
  return [who, npc.trait?.toLowerCase()].filter(Boolean).join(', ') || 'No details yet'
}

/** An empty NPC for the DM to fill in by hand. */
export function blankNpc() {
  const npc = { id: uid(), createdAt: Date.now(), statBlock: 'commoner', notes: '', manual: true }
  for (const [field] of NPC_FIELDS) npc[field] = ''
  npc.raceKey = null
  return npc
}
