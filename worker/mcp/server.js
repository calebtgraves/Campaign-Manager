/**
 * The MCP server: tools an AI assistant can call to work with the signed-in
 * DM's campaigns. Built fresh for each request (stateless) for one user.
 *
 * Every tool goes through the domain layer (worker/domain), so access checks
 * and section versioning are the same as for the app. Changes use the shared
 * operations in src/lib/campaignOps.js, so they look exactly like edits made
 * in the app. The open app picks them up when its tab regains focus.
 *
 * Scopes: campaigns:read for the read tools; the write tools are only
 * registered when the user also granted campaigns:write.
 */
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { formatGameDate } from '../../src/lib/calendar'
import { withLogEntry, withNpcDead, withNpcSaved, withPartyHp, withSessionStarted, withTimeAdvanced } from '../../src/lib/campaignOps'
import { blankNpc, generateNpc, NPC_FIELDS, npcTagline } from '../../src/lib/npc'
import { DomainError, listCampaigns, loadCampaign, mutateCampaign } from '../domain/campaigns'
import { getNpcTables } from '../domain/tables'

export const SCOPES = { read: 'campaigns:read', write: 'campaigns:write' }

const INSTRUCTIONS = `Campaign Codex is a Dungeon Master's toolkit for D&D 5e (2014 rules). These tools read and change the signed-in DM's campaigns.
Start with list_campaigns to get a campaignId; every other tool needs one. get_campaign_overview gives a quick summary.
Changes appear in the DM's open app when they return to its tab. NPCs are rolled from the app's own tables (generate_npc), never invented, unless the DM asks you to write one with create_npc.`

/* ---------- result helpers ---------- */

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] })
const failure = (message) => ({ content: [{ type: 'text', text: message }], isError: true })

class ToolError extends Error {}

/* ---------- shapes the AI sees ---------- */

const npcSummary = (npc) => ({ id: npc.id, name: npc.name, tagline: npcTagline(npc), dead: !!npc.dead })
const npcDetail = (npc) => {
  const out = { id: npc.id }
  for (const [field] of NPC_FIELDS) out[field] = npc[field] ?? ''
  return { ...out, statBlock: npc.statBlock || null, notes: npc.notes || '', dead: !!npc.dead }
}
const partySummary = (m) => ({
  id: m.id,
  name: m.name,
  player: m.playerName || null,
  race: m.race || null,
  class: m.className || null,
  level: m.level,
  tracking: m.tracking === 'app' ? 'in the app' : 'on the player’s own sheet',
  ...(m.tracking === 'app' ? { hp: m.hp, maxHp: m.maxHp, ac: m.ac } : {}),
  active: m.active !== false,
})
const entrySummary = (e, calendar) => ({
  id: e.id,
  type: e.type,
  session: e.session,
  title: e.title || '',
  body: e.body || '',
  inGame: typeof e.gameTime === 'number' ? formatGameDate(e.gameTime, calendar.config) : null,
})

/* ---------- input schemas ---------- */

const campaignId = z.string().describe('The campaign’s id, from list_campaigns')
const npcFieldsSchema = z.object(
  Object.fromEntries([
    ...NPC_FIELDS.map(([field, label]) => [field, z.string().optional().describe(label)]),
    ['notes', z.string().optional().describe('The DM’s private notes about this NPC')],
    ['statBlock', z.string().optional().describe('SRD stat block index used in combat, e.g. "commoner", "guard", "veteran"')],
  ]),
)

export function buildMcpServer({ env, origin, userId, scopes }) {
  const db = env.DB
  const canWrite = scopes.includes(SCOPES.write)
  const server = new McpServer({ name: 'campaign-codex', version: '0.1.0' }, { instructions: INSTRUCTIONS })

  /** Registers a tool whose handler returns plain data; errors become readable tool errors. */
  const tool = (name, { write = false, ...config }, handler) => {
    if (write && !canWrite) return
    server.registerTool(
      name,
      { ...config, annotations: { readOnlyHint: !write, destructiveHint: false, openWorldHint: false, ...config.annotations } },
      async (args) => {
        try {
          return text(await handler(args ?? {}))
        } catch (error) {
          if (error instanceof DomainError || error instanceof ToolError) return failure(error.message)
          console.error(`MCP tool ${name} failed`, error)
          return failure('Something went wrong on the server.')
        }
      },
    )
  }

  const read = async (id) => (await loadCampaign(db, userId, id)).campaign
  const change = (id, fn) => mutateCampaign(db, userId, id, fn)
  const findNpc = (campaign, npcId) => {
    const npc = campaign.npcs.find((n) => n.id === npcId)
    if (!npc) throw new ToolError(`No NPC with id “${npcId}” in this campaign. Use list_npcs to find it.`)
    return npc
  }

  /* ----- campaigns ----- */

  tool('list_campaigns', { title: 'List campaigns', description: 'The DM’s campaigns, with their ids.' }, async () =>
    (await listCampaigns(db, userId)).map((c) => ({ id: c.id, name: c.name, role: c.role, partyCount: c.partyCount, journalEntries: c.journalCount })),
  )

  tool(
    'get_campaign_overview',
    {
      title: 'Campaign overview',
      description: 'A summary of one campaign: in-game date and time, current session, party, NPC count, whether combat is running, and the latest journal entries.',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const c = await read(id)
      return {
        id: c.id,
        name: c.name,
        inGameNow: formatGameDate(c.calendar.now, c.calendar.config),
        session: c.journal.session,
        usesXp: c.settings.useXp,
        party: c.party.map(partySummary),
        npcs: { total: c.npcs.length, dead: c.npcs.filter((n) => n.dead).length },
        combat: c.combat.active ? { name: c.combat.name, round: c.combat.round, combatants: c.combat.combatants.length } : null,
        latestJournal: c.journal.entries.slice(0, 5).map((e) => entrySummary(e, c.calendar)),
      }
    },
  )

  /* ----- party ----- */

  tool(
    'list_party',
    { title: 'List party', description: 'The party’s characters. HP and AC are only known for characters tracked in the app.', inputSchema: z.object({ campaignId }) },
    async ({ campaignId: id }) => (await read(id)).party.map(partySummary),
  )

  tool(
    'update_character_hp',
    {
      write: true,
      title: 'Change a character’s HP',
      description: 'Damage, heal, or set the current HP of a party character tracked in the app. Give exactly one of damage, healing or hp.',
      inputSchema: z.object({
        campaignId,
        characterId: z.string().describe('From list_party'),
        damage: z.number().int().positive().optional(),
        healing: z.number().int().positive().optional(),
        hp: z.number().int().min(0).optional().describe('Set current HP to this value'),
      }),
    },
    async ({ campaignId: id, characterId, damage, healing, hp }) => {
      if ([damage, healing, hp].filter((v) => v !== undefined).length !== 1) throw new ToolError('Give exactly one of damage, healing or hp.')
      const { result } = await change(id, (c) => {
        const member = c.party.find((m) => m.id === characterId)
        if (!member) throw new ToolError(`No character with id “${characterId}”. Use list_party.`)
        if (member.tracking !== 'app') throw new ToolError(`${member.name} is tracked on the player’s own sheet, so their HP isn’t kept in the app.`)
        const target = hp ?? (damage !== undefined ? member.hp - damage : member.hp + healing)
        const next = withPartyHp(c, characterId, target)
        const updated = next.party.find((m) => m.id === characterId)
        return { campaign: next, result: { name: updated.name, hp: updated.hp, maxHp: updated.maxHp } }
      })
      return result
    },
  )

  /* ----- NPCs ----- */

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
        race: z.enum(['human', 'dwarf', 'elf', 'halfling', 'gnome', 'half-elf', 'half-orc', 'dragonborn', 'tiefling']).optional(),
        gender: z.enum(['male', 'female']).optional(),
        occupationGroup: z
          .enum(['Craft', 'Trade', 'Labor', 'Scholar', 'Entertainer', 'Martial', 'Wilderness', 'Faith', 'Arcane', 'Nobility', 'Underworld'])
          .optional(),
        name: z.string().optional().describe('Use this name instead of rolling one'),
      }),
    },
    async ({ campaignId: id, race, gender, occupationGroup, name }) => {
      const tables = await getNpcTables(env, origin)
      // Rolled once, outside the retry loop, so a retry saves the same NPC.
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
      const npc = { ...blankNpc(), ...fields, statBlock: fields.statBlock || 'commoner' }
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
      const { result } = await change(id, (c) => {
        const updated = { ...findNpc(c, npcId), ...fields }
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

  /* ----- journal and time ----- */

  tool(
    'list_journal',
    {
      title: 'Read the journal',
      description: 'Journal entries, newest first: notes, session starts, time passing, NPCs met, combats and more.',
      inputSchema: z.object({
        campaignId,
        limit: z.number().int().min(1).max(200).optional().describe('How many entries (default 20)'),
        session: z.number().int().min(0).optional().describe('Only entries from this session'),
      }),
    },
    async ({ campaignId: id, limit = 20, session }) => {
      const c = await read(id)
      return c.journal.entries
        .filter((e) => session === undefined || e.session === session)
        .slice(0, limit)
        .map((e) => entrySummary(e, c.calendar))
    },
  )

  tool(
    'add_journal_note',
    {
      write: true,
      title: 'Add a journal note',
      description: 'Adds a note to the journal, stamped with the current in-game time and session. Markdown is supported in the body.',
      inputSchema: z.object({ campaignId, title: z.string().min(1), body: z.string().optional() }),
    },
    async ({ campaignId: id, title, body = '' }) => {
      const { campaign } = await change(id, (c) => withLogEntry(c, { type: 'note', title: title.trim(), body: body.trim() }))
      return entrySummary(campaign.journal.entries[0], campaign.calendar)
    },
  )

  tool(
    'advance_time',
    {
      write: true,
      title: 'Advance the in-game clock',
      description: 'Moves the in-game clock forward (or back, with a negative number). An hour or more also adds a journal entry.',
      inputSchema: z.object({
        campaignId,
        minutes: z.number().int().describe('e.g. 10 for a short rest walk, 60 for an hour, 480 for a long rest, 1440 for a day'),
        label: z.string().optional().describe('Journal title for the time passing, e.g. "Long rest at the inn"'),
      }),
    },
    async ({ campaignId: id, minutes, label }) => {
      const { campaign } = await change(id, (c) => withTimeAdvanced(c, minutes, label?.trim()))
      return { inGameNow: formatGameDate(campaign.calendar.now, campaign.calendar.config) }
    },
  )

  tool(
    'start_session',
    { write: true, title: 'Start a new session', description: 'Begins the next session number and logs it in the journal.', inputSchema: z.object({ campaignId }) },
    async ({ campaignId: id }) => {
      const { campaign } = await change(id, (c) => withSessionStarted(c))
      return { session: campaign.journal.session, inGameNow: formatGameDate(campaign.calendar.now, campaign.calendar.config) }
    },
  )

  return server
}
