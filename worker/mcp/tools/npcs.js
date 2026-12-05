/** The NPC roster and generator (the NPCs page). */
import { z } from 'zod'
import { withNpcDead, withNpcRemoved, withNpcSaved } from '../../../src/lib/campaignOps'
import { blankNpc, generateNpc, NPC_FIELDS } from '../../../src/lib/npc'
import { monsterList } from '../../domain/compendium'
import { getNpcTables } from '../../domain/tables'
import { ALIGNMENTS, campaignId, NPC_RACES, npcDetail, npcSummary, OCCUPATION_GROUPS, ToolError } from '../shared'

/** Typed like the NPC card: gender and alignment are pickers, age a number; the rest is free text. */
const TYPED = {
  race: z.string().describe(`Free text. Known races (their names and ages follow the tables): ${NPC_RACES.join(', ')}`),
  gender: z.enum(['male', 'female']),
  age: z.number().int().min(0).max(5000).describe('Age in years'),
  occupation: z.string().describe('Free text; a known occupation (as generate_npc rolls) also sets a fitting stat block'),
  alignment: z.enum(ALIGNMENTS),
}
const npcFieldsSchema = z.object(
  Object.fromEntries([
    ...NPC_FIELDS.map(([field, label]) => [field, (TYPED[field] || z.string().describe(label)).optional()]),
    ['notes', z.string().optional().describe('The DM’s private notes about this NPC')],
    ['statBlock', z.string().nullable().optional().describe('Stat block index used in combat, from search_stat_blocks (e.g. "commoner", "veteran", or homebrew "hb-…"); null for none (untracked HP)')],
  ]),
)

/**
 * Applies typed fields as the NPC card does: a known race also sets raceKey (names and ages
 * follow it); a known occupation suggests its stat block unless one is given. Checks the stat block exists.
 */
async function npcPatch(env, origin, library, fields) {
  const tables = await getNpcTables(env, origin)
  const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
  if (patch.race !== undefined) {
    const key = Object.keys(tables.races).find((k) => k === patch.race.trim().toLowerCase().replace(/\s+/g, '-'))
    patch.raceKey = key || null
  }
  if (patch.occupation !== undefined) {
    const job = tables.occupations.find((o) => o.name.toLowerCase() === patch.occupation.trim().toLowerCase())
    if (job) {
      patch.occupationGroup = job.group
      if (patch.statBlock === undefined) patch.statBlock = job.statBlock
    }
  }
  if (patch.statBlock) {
    const list = await monsterList(library)
    if (!list.some((m) => m.index === patch.statBlock)) throw new ToolError(`No stat block “${patch.statBlock}”. Use search_stat_blocks to find its index.`)
  }
  return patch
}

export const findNpc = (campaign, npcId) => {
  const npc = campaign.npcs.find((n) => n.id === npcId)
  if (!npc) throw new ToolError(`No NPC with id “${npcId}” in this campaign. Use list_npcs to find it.`)
  return npc
}

export default function register({ tool, read, change, env, origin, library }) {
  tool(
    'list_npcs',
    {
      title: 'List NPCs',
      description: 'NPCs in the campaign’s roster, newest first, with a one-line summary each.',
      inputSchema: z.object({
        campaignId,
        search: z.string().optional().describe('Only NPCs whose name, race, occupation or notes contain this'),
        includeDead: z.boolean().optional().describe('Include dead NPCs (default true)'),
      }),
    },
    async ({ campaignId: id, search, includeDead = true }) => {
      const q = search?.trim().toLowerCase()
      return (await read(id)).npcs
        .filter((n) => includeDead || !n.dead)
        .filter((n) => !q || [n.name, n.race, n.occupation, n.notes].some((v) => String(v || '').toLowerCase().includes(q)))
        .map(npcSummary)
    },
  )

  tool(
    'get_npc',
    { title: 'Read an NPC', description: 'Everything about one NPC, including the DM’s notes.', inputSchema: z.object({ campaignId, npcId: z.string() }) },
    async ({ campaignId: id, npcId }) => npcDetail(findNpc(await read(id), npcId)),
  )

  tool(
    'generate_npc',
    {
      write: true,
      title: 'Roll an NPC',
      description:
        'Rolls a new NPC from the app’s tables (the same generator as the NPCs page) and saves it to the roster, with a journal entry. Leave options out for a fully random NPC.',
      inputSchema: z.object({
        campaignId,
        race: z.enum(NPC_RACES).optional(),
        gender: z.enum(['male', 'female']).optional(),
        occupationGroup: z.enum(OCCUPATION_GROUPS).optional().describe('Walk of life'),
        name: z.string().optional().describe('Use this name instead of rolling one'),
      }),
    },
    async ({ campaignId: id, race, gender, occupationGroup, name }) => {
      const tables = await getNpcTables(env, origin)
      let npc = generateNpc(tables, { race, gender, group: occupationGroup })
      if (name?.trim()) npc = { ...npc, name: name.trim() }
      await change(id, (c) => withNpcSaved(c, npc))
      return npcDetail(npc)
    },
  )

  tool(
    'create_npc',
    {
      write: true,
      title: 'Write an NPC',
      description: 'Saves an NPC the DM describes to the roster (with a journal entry). Only name is required; leave out anything not given.',
      inputSchema: npcFieldsSchema.extend({ campaignId, name: z.string().min(1) }),
    },
    async ({ campaignId: id, ...fields }) => {
      const patch = await npcPatch(env, origin, await library(), fields)
      const npc = { ...blankNpc(), ...patch, statBlock: patch.statBlock === undefined ? 'commoner' : patch.statBlock }
      await change(id, (c) => withNpcSaved(c, npc))
      return npcDetail(npc)
    },
  )

  tool(
    'update_npc',
    {
      write: true,
      title: 'Edit an NPC',
      description: 'Changes the given fields of a roster NPC; fields left out stay as they are. To add to notes, read them first with get_npc and send the full text.',
      inputSchema: npcFieldsSchema.extend({ campaignId, npcId: z.string() }),
    },
    async ({ campaignId: id, npcId, ...fields }) => {
      const patch = await npcPatch(env, origin, await library(), fields)
      const { result } = await change(id, (c) => {
        const updated = { ...findNpc(c, npcId), ...patch }
        return { campaign: withNpcSaved(c, updated), result: npcDetail(updated) }
      })
      return result
    },
  )

  tool(
    'set_npc_dead',
    {
      write: true,
      title: 'Mark an NPC dead or alive',
      description: 'Marking an NPC dead adds a journal entry; marking them alive again removes it.',
      inputSchema: z.object({ campaignId, npcId: z.string(), dead: z.boolean() }),
    },
    async ({ campaignId: id, npcId, dead }) => {
      const { result } = await change(id, (c) => ({ campaign: withNpcDead(c, npcId, dead), result: npcSummary({ ...findNpc(c, npcId), dead }) }))
      return result
    },
  )

  tool(
    'delete_npc',
    {
      write: true,
      destructive: true,
      title: 'Delete an NPC',
      description: 'Removes an NPC from the roster, with their “Met …” and death journal entries. To keep them as dead, use set_npc_dead instead. Confirm with the DM first.',
      inputSchema: z.object({ campaignId, npcId: z.string() }),
    },
    async ({ campaignId: id, npcId }) => {
      const { result } = await change(id, (c) => ({ campaign: withNpcRemoved(c, npcId), result: { deleted: findNpc(c, npcId).name } }))
      return result
    },
  )
}
