/** Saved encounters, the encounter builder and random encounters (the Encounters page). */
import { z } from 'zod'
import { withLogEntry } from '../../../src/lib/campaignOps'
import { emptyCombat, monsterCombatants, numberDuplicates, partyCombatant, withAutoInitiative } from '../../../src/lib/combat'
import { generateEncounter } from '../../../src/lib/encounterGen'
import { DIFFICULTIES } from '../../../src/lib/rules'
import { uid } from '../../../src/lib/util'
import { monsterList } from '../../domain/compendium'
import { campaignId, combatState, CREATURE_TYPES, encounterLevels, encounterSummary, ToolError } from '../shared'

const creaturesSchema = z
  .array(z.object({ index: z.string().describe('Stat block index from search_stat_blocks'), count: z.number().int().min(1).max(50) }))
  .describe('Creatures and how many of each')

export function newEncounter(name) {
  return { id: uid(), name, monsters: [], notes: '', partyIds: null, createdAt: Date.now(), updatedAt: Date.now(), timesRun: 0 }
}

/** The slim copy of a monster summary kept inside encounters (as useActions does). */
export function encounterMonster(monster, count = 1) {
  const { index, name, cr, xp, hp, hpRoll, ac, dex, type, image } = monster
  return { index, name, cr, xp, hp, hpRoll, ac, dex, type, image, count }
}

/** Looks up stat block indexes (SRD or homebrew) as monster summaries; unknown ones are an error. */
export async function resolveCreatures(library, creatures) {
  const list = await monsterList(library)
  const missing = creatures.filter((c) => !list.some((m) => m.index === c.index)).map((c) => c.index)
  if (missing.length) throw new ToolError(`No stat block with index ${missing.map((i) => `“${i}”`).join(', ')}. Use search_stat_blocks to find indexes.`)
  return creatures.map((c) => ({ monster: list.find((m) => m.index === c.index), count: c.count }))
}

/** Loads an encounter into combat, as useActions.runEncounter does. */
function withEncounterRun(c, encounter, mode) {
  const appending = mode === 'append' && c.combat.active
  const base = appending ? c.combat : { ...emptyCombat(), active: true, startedAt: Date.now(), name: encounter.name, encounterId: encounter.id }
  let combatants = [...base.combatants]
  if (!appending) {
    const members = c.party.filter((p) => p.active !== false && (!encounter.partyIds || encounter.partyIds.includes(p.id)))
    combatants.push(...members.map(partyCombatant))
  }
  for (const m of encounter.monsters) combatants.push(...monsterCombatants(m, m.count, c.settings.monsterHp, combatants))
  combatants = numberDuplicates(withAutoInitiative(combatants, c.settings.autoRollInitiative))
  const next = {
    ...c,
    combat: { ...base, combatants },
    encounters: c.encounters.map((e) => (e.id === encounter.id ? { ...e, timesRun: (e.timesRun || 0) + 1 } : e)),
  }
  return withLogEntry(next, {
    type: 'combat',
    title: `Encounter: ${encounter.name}`,
    body: encounter.monsters.map((m) => `${m.count}× ${m.name}`).join(', '),
    encounterId: encounter.id,
  })
}

export default function register({ tool, read, change, library }) {
  const findEncounter = (c, encounterId) => {
    const encounter = c.encounters.find((e) => e.id === encounterId)
    if (!encounter) throw new ToolError(`No encounter with id “${encounterId}”. Use list_encounters.`)
    return encounter
  }
  const checkPartyIds = (c, partyIds) => {
    const unknown = (partyIds || []).filter((pid) => !c.party.some((p) => p.id === pid))
    if (unknown.length) throw new ToolError(`No character with id ${unknown.join(', ')}. Use list_party.`)
  }

  tool(
    'list_encounters',
    {
      title: 'List encounters',
      description: 'Saved encounters with their creatures and difficulty for the party (DMG XP budgets).',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const c = await read(id)
      return c.encounters.map((e) => encounterSummary(c, e))
    },
  )

  tool(
    'create_encounter',
    {
      write: true,
      title: 'Build an encounter',
      description: 'Saves a new encounter. Returns its difficulty for the party.',
      inputSchema: z.object({
        campaignId,
        name: z.string().min(1),
        creatures: creaturesSchema.optional(),
        notes: z.string().optional(),
        characterIds: z.array(z.string()).optional().describe('Only these party characters (default: whoever is at the table)'),
      }),
    },
    async ({ campaignId: id, name, creatures = [], notes = '', characterIds }) => {
      const resolved = await resolveCreatures(await library(), creatures)
      const { result } = await change(id, (c) => {
        checkPartyIds(c, characterIds)
        const encounter = { ...newEncounter(name.trim()), notes, partyIds: characterIds?.length ? characterIds : null, monsters: resolved.map((r) => encounterMonster(r.monster, r.count)) }
        const next = { ...c, encounters: [encounter, ...c.encounters] }
        return { campaign: next, result: encounterSummary(next, encounter) }
      })
      return result
    },
  )

  tool(
    'update_encounter',
    {
      write: true,
      title: 'Edit an encounter',
      description:
        'Renames an encounter, changes its notes or characters, or changes creatures. setCreatures replaces the whole list; addCreatures adds to it; a count of 0 in setCreatures is ignored. Leave out what should stay the same.',
      inputSchema: z.object({
        campaignId,
        encounterId: z.string(),
        name: z.string().min(1).optional(),
        notes: z.string().optional(),
        characterIds: z.array(z.string()).nullable().optional().describe('Only these characters; null for whoever is at the table'),
        setCreatures: creaturesSchema.optional(),
        addCreatures: creaturesSchema.optional(),
        removeCreatures: z.array(z.string()).optional().describe('Stat block indexes to take out'),
      }),
    },
    async ({ campaignId: id, encounterId, name, notes, characterIds, setCreatures, addCreatures = [], removeCreatures = [] }) => {
      const homebrew = await library()
      const resolvedSet = setCreatures ? await resolveCreatures(homebrew, setCreatures) : null
      const resolvedAdd = await resolveCreatures(homebrew, addCreatures)
      const { result } = await change(id, (c) => {
        const encounter = findEncounter(c, encounterId)
        checkPartyIds(c, characterIds)
        let monsters = resolvedSet ? resolvedSet.map((r) => encounterMonster(r.monster, r.count)) : encounter.monsters
        for (const { monster, count } of resolvedAdd) {
          monsters = monsters.some((m) => m.index === monster.index)
            ? monsters.map((m) => (m.index === monster.index ? { ...m, count: m.count + count } : m))
            : [...monsters, encounterMonster(monster, count)]
        }
        monsters = monsters.filter((m) => !removeCreatures.includes(m.index))
        const updated = {
          ...encounter,
          ...(name ? { name: name.trim() } : {}),
          ...(notes !== undefined ? { notes } : {}),
          ...(characterIds !== undefined ? { partyIds: characterIds?.length ? characterIds : null } : {}),
          monsters,
          updatedAt: Date.now(),
        }
        const next = { ...c, encounters: c.encounters.map((e) => (e.id === encounterId ? updated : e)) }
        return { campaign: next, result: encounterSummary(next, updated) }
      })
      return result
    },
  )

  tool(
    'delete_encounter',
    {
      write: true,
      destructive: true,
      title: 'Delete an encounter',
      description: 'Deletes a saved encounter. Confirm with the DM first.',
      inputSchema: z.object({ campaignId, encounterId: z.string() }),
    },
    async ({ campaignId: id, encounterId }) => {
      const { result } = await change(id, (c) => ({
        campaign: { ...c, encounters: c.encounters.filter((e) => e.id !== encounterId) },
        result: { deleted: findEncounter(c, encounterId).name },
      }))
      return result
    },
  )

  tool(
    'generate_encounter',
    {
      write: true,
      title: 'Roll a random encounter',
      description:
        'Rolls a random encounter for the party at a difficulty, as the Encounters page’s random button does, and saves it. Includes the DM’s homebrew stat blocks.',
      inputSchema: z.object({
        campaignId,
        name: z.string().min(1).describe('Name for the saved encounter'),
        difficulty: z.enum(DIFFICULTIES),
        creatureTypes: z.array(z.enum(CREATURE_TYPES)).optional().describe('Only these creature types'),
        maxDistinct: z.number().int().min(1).max(4).optional().describe('Most different kinds of creature (default 2)'),
        maxCount: z.number().int().min(1).max(20).optional().describe('Most of any one kind (default 8)'),
        characterIds: z.array(z.string()).optional().describe('Rate against only these characters (default: whoever is at the table)'),
      }),
    },
    async ({ campaignId: id, name, difficulty, creatureTypes = [], maxDistinct = 2, maxCount = 8, characterIds }) => {
      const campaign = await read(id)
      checkPartyIds(campaign, characterIds)
      const partyIds = characterIds?.length ? characterIds : null
      const levels = encounterLevels(campaign, { partyIds })
      if (!levels.length) throw new ToolError('There are no characters to build an encounter for. Add some to the party first (add_party_member).')
      const types = creatureTypes
      const group = generateEncounter(await monsterList(await library()), levels, { difficulty, types, maxDistinct, maxCount })
      if (!group) throw new ToolError('No combination of creatures fits. Try other creature types or a different difficulty.')
      const encounter = { ...newEncounter(name.trim()), partyIds, monsters: group.map((g) => encounterMonster(g.monster, g.count)) }
      const { campaign: saved } = await change(id, (c) => ({ ...c, encounters: [encounter, ...c.encounters] }))
      return encounterSummary(saved, encounter)
    },
  )

  tool(
    'run_encounter',
    {
      write: true,
      title: 'Run an encounter',
      description:
        'Loads a saved encounter into the combat tracker with the party, as “Run” does in the app, and logs it in the journal. mode "replace" (default) starts a fresh fight, ending any running one without a summary; "append" adds its creatures to the running fight.',
      inputSchema: z.object({ campaignId, encounterId: z.string(), mode: z.enum(['replace', 'append']).optional() }),
    },
    async ({ campaignId: id, encounterId, mode = 'replace' }) => {
      const { campaign } = await change(id, (c) => withEncounterRun(c, findEncounter(c, encounterId), mode))
      return combatState(campaign)
    },
  )
}
