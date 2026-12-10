/** Factions and subfactions, their links, and the party's standing with them (the Factions page). */
import { z } from 'zod'
import { withFactionRelation, withFactionRemoved, withFactionSaved, withStandingChanged } from '../../../src/lib/campaignOps'
import {
  blankFaction,
  childFactions,
  contextForFaction,
  FACTION_FIELDS,
  factionPath,
  findFaction,
  generateFaction,
  kindOf,
  leaderOf,
  leaderToNpc,
  STANDING_MAX,
  STANDING_MIN,
  standingLabel,
  standingOf,
  subfactionIds,
} from '../../../src/lib/faction'
import { findPlace, placePath } from '../../../src/lib/location'
import { generateNpc } from '../../../src/lib/npc'
import { getFactionTables, getNpcTables } from '../../domain/tables'
import { campaignId, ToolError } from '../shared'

/** The card's text fields (everything but the name), all free text as in the app. */
const fieldsSchema = z
  .object(
    Object.fromEntries(
      FACTION_FIELDS.filter(([f]) => f !== 'name').map(([field, label]) => [
        field,
        z
          .string()
          .optional()
          .describe(
            field === 'kind'
              ? 'Kind, free text. Usually one of the kinds generate_faction rolls (e.g. "Thieves\' guild", "Cult", "Noble house"); for a subfaction, a unit such as "Crew", "Cell", "Chapter" or "Branch"'
              : label,
          ),
      ]),
    ),
  )
  .describe('The faction’s card fields; leave out anything not given')

const findOrThrow = (campaign, id) => {
  const faction = findFaction(campaign, id)
  if (!faction) throw new ToolError(`No faction with id “${id}”. Use list_factions.`)
  return faction
}

/** Checks the place, NPC and parent ids a faction links to. */
function checkLinks(campaign, { parentId, headquartersId, activeInIds, memberIds }, selfId = null) {
  if (parentId) {
    findOrThrow(campaign, parentId)
    if (selfId && (parentId === selfId || subfactionIds(campaign, selfId).includes(parentId))) throw new ToolError('A faction can’t be part of itself or of one of its own subfactions.')
  }
  for (const id of [headquartersId, ...(activeInIds || [])].filter(Boolean)) if (!findPlace(campaign, id)) throw new ToolError(`No location with id “${id}”. Use list_locations.`)
  for (const id of memberIds || []) if (!campaign.npcs.some((n) => n.id === id)) throw new ToolError(`No NPC with id “${id}”. Use list_npcs.`)
}

const ref = (f) => ({ id: f.id, name: f.name })

const summary = (campaign, f) => ({
  id: f.id,
  name: f.name,
  kind: f.kind || null,
  partOf: f.parentId ? factionPath(campaign, findFaction(campaign, f.parentId) || { id: '?', name: '?' }) : null,
  partyStanding: standingOf(f, 'party', campaign.party),
  subfactions: childFactions(campaign, f.id).length,
})

function detail(campaign, f) {
  const out = { id: f.id, name: f.name, partOf: f.parentId ? { id: f.parentId, path: factionPath(campaign, findFaction(campaign, f.parentId) || f) } : null }
  for (const [field] of FACTION_FIELDS) if (field !== 'name') out[field] = f[field] ?? ''
  const leader = leaderOf(f)
  if (leader) out.leaderIsPerson = { name: [leader.title, leader.name].filter(Boolean).join(' '), npcId: leader.npcId && campaign.npcs.some((n) => n.id === leader.npcId) ? leader.npcId : null }
  const place = (id) => findPlace(campaign, id)
  const hq = f.headquarters && place(f.headquarters)
  const related = (kind) => (f.relations || []).filter((r) => r.kind === kind).map((r) => findFaction(campaign, r.id)).filter(Boolean).map(ref)
  return {
    ...out,
    headquarters: hq ? { id: hq.id, path: placePath(campaign, hq) } : null,
    activeIn: (f.activeIn || []).map(place).filter(Boolean).map((p) => ({ id: p.id, path: placePath(campaign, p) })),
    members: (f.members || []).map((id) => campaign.npcs.find((n) => n.id === id)).filter(Boolean).map((n) => ({ id: n.id, name: n.name })),
    allies: related('ally'),
    rivals: related('rival'),
    standing: {
      party: { value: standingOf(f, 'party', campaign.party), label: standingLabel(standingOf(f, 'party', campaign.party)), isAverageOfCharacters: campaign.party.length > 0 },
      characters: campaign.party.map((m) => ({ characterId: m.id, name: m.name, value: standingOf(f, m.id), label: standingLabel(standingOf(f, m.id)) })),
    },
    subfactions: childFactions(campaign, f.id).map(ref),
    notes: f.notes || '',
  }
}

/** Link fields from tool input, as stored on a faction. */
function linkPatch({ headquartersId, activeInIds, memberIds }) {
  const out = {}
  if (headquartersId !== undefined) out.headquarters = headquartersId || null
  if (activeInIds !== undefined) out.activeIn = [...new Set(activeInIds)]
  if (memberIds !== undefined) out.members = [...new Set(memberIds)]
  return out
}

const cleanFields = (fields = {}) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))

const linkInputs = {
  headquartersId: z.string().nullable().optional().describe('Location id of its headquarters (from list_locations); null for none'),
  activeInIds: z.array(z.string()).optional().describe('Location ids of the places it’s active in (replaces the list)'),
  memberIds: z.array(z.string()).optional().describe('NPC ids of its members (from list_npcs; replaces the list)'),
}

export default function register({ tool, read, change, env, origin }) {
  const tables = async () => {
    const [factionTables, npc] = await Promise.all([getFactionTables(env, origin), getNpcTables(env, origin)])
    return { ...factionTables, npc }
  }

  tool(
    'list_factions',
    {
      title: 'List factions',
      description: 'The campaign’s factions and subfactions: each one’s kind, what it’s part of, and the party’s standing with it (-100 to 100).',
      inputSchema: z.object({ campaignId, search: z.string().optional().describe('Only factions whose name, kind, leader, goal or notes contain this') }),
    },
    async ({ campaignId: id, search }) => {
      const c = await read(id)
      const q = search?.trim().toLowerCase()
      return (c.factions || []).filter((f) => !q || [f.name, f.kind, f.leader, f.goal, f.notes].some((v) => String(v || '').toLowerCase().includes(q))).map((f) => summary(c, f))
    },
  )

  tool(
    'get_faction',
    {
      title: 'Read a faction',
      description: 'Everything about one faction: its card, leader, headquarters and places, members, allies and rivals, subfactions, the DM’s notes, and its standing with the party and each character.',
      inputSchema: z.object({ campaignId, factionId: z.string() }),
    },
    async ({ campaignId: id, factionId }) => {
      const c = await read(id)
      return detail(c, findOrThrow(c, factionId))
    },
  )

  tool(
    'generate_faction',
    {
      write: true,
      title: 'Roll a faction',
      description:
        'Rolls a new faction from the app’s tables (as the Factions page does) and saves it. Its kind decides which goals, methods, secrets, names and leaders fit. With parentId it’s a subfaction (a crew, cell, chapter…) of that faction, following its kind. The party’s standing starts at 0.',
      inputSchema: z.object({
        campaignId,
        kind: z.string().optional().describe('A kind to roll as (not for subfactions); any of the kinds the error message lists if it’s unknown. Default: any'),
        parentId: z.string().optional().describe('The faction it’s part of, making it a subfaction'),
        name: z.string().optional().describe('Use this name instead of rolling one'),
      }),
    },
    async ({ campaignId: id, kind, parentId, name }) => {
      const t = await tables()
      if (kind && !parentId && !kindOf(t, kind)) throw new ToolError(`Unknown kind “${kind}”. Kinds: ${t.kinds.map((k) => k.name).join(', ')}.`)
      const { result } = await change(id, (c) => {
        checkLinks(c, { parentId })
        let faction = generateFaction(t, { parentId: parentId || null, kind: parentId ? undefined : kind }, contextForFaction(t, c, parentId))
        if (name?.trim()) faction = { ...faction, name: name.trim() }
        const next = withFactionSaved(c, faction)
        return { campaign: next, result: detail(next, faction) }
      })
      return result
    },
  )

  tool(
    'create_faction',
    {
      write: true,
      title: 'Write a faction',
      description: 'Saves a faction the DM describes. Only name is required; leave out anything not given. With parentId it’s a subfaction of that faction.',
      inputSchema: z.object({ campaignId, name: z.string().min(1), parentId: z.string().optional(), fields: fieldsSchema.optional(), ...linkInputs, notes: z.string().optional() }),
    },
    async ({ campaignId: id, name, parentId, fields, notes, ...links }) => {
      const { result } = await change(id, (c) => {
        checkLinks(c, { parentId, ...links })
        const faction = { ...blankFaction(parentId || null), ...cleanFields(fields), ...linkPatch(links), name: name.trim(), notes: notes || '' }
        const next = withFactionSaved(c, faction)
        return { campaign: next, result: detail(next, faction) }
      })
      return result
    },
  )

  tool(
    'update_faction',
    {
      write: true,
      title: 'Edit a faction',
      description:
        'Changes the given fields and links of a faction; anything left out stays. parentId moves it (null: its own faction). activeInIds and memberIds replace their lists, so read them first with get_faction to add to them. To add to notes, read them first and send the full text. Allies and rivals: set_faction_relation. Standing: change_faction_standing.',
      inputSchema: z.object({ campaignId, factionId: z.string(), name: z.string().min(1).optional(), parentId: z.string().nullable().optional(), fields: fieldsSchema.optional(), ...linkInputs, notes: z.string().optional() }),
    },
    async ({ campaignId: id, factionId, name, parentId, fields, notes, ...links }) => {
      const { result } = await change(id, (c) => {
        const current = findOrThrow(c, factionId)
        checkLinks(c, { parentId, ...links }, factionId)
        const faction = {
          ...current,
          ...cleanFields(fields),
          ...linkPatch(links),
          ...(name !== undefined ? { name: name.trim() } : {}),
          ...(notes !== undefined ? { notes } : {}),
          ...(parentId !== undefined ? { parentId: parentId || null } : {}),
        }
        const next = withFactionSaved(c, faction)
        return { campaign: next, result: detail(next, faction) }
      })
      return result
    },
  )

  tool(
    'delete_faction',
    {
      write: true,
      destructive: true,
      title: 'Delete a faction',
      description: 'Deletes a faction. Its subfactions move up a level, unless withSubfactions is true (then they’re deleted too). Journal entries about it stay. Confirm with the DM first.',
      inputSchema: z.object({ campaignId, factionId: z.string(), withSubfactions: z.boolean().optional() }),
    },
    async ({ campaignId: id, factionId, withSubfactions = false }) => {
      const { result } = await change(id, (c) => {
        const faction = findOrThrow(c, factionId)
        const subs = subfactionIds(c, factionId).length
        return { campaign: withFactionRemoved(c, factionId, { withContents: withSubfactions }), result: { deleted: faction.name, subfactions: subs ? (withSubfactions ? `${subs} deleted` : `${subs} moved up a level`) : 'none' } }
      })
      return result
    },
  )

  tool(
    'set_faction_relation',
    {
      write: true,
      title: 'Set allies and rivals',
      description: 'Makes two factions allies or rivals, or neither ("none"). It applies to both sides.',
      inputSchema: z.object({ campaignId, factionId: z.string(), otherFactionId: z.string(), relation: z.enum(['ally', 'rival', 'none']) }),
    },
    async ({ campaignId: id, factionId, otherFactionId, relation }) => {
      const { result } = await change(id, (c) => {
        const a = findOrThrow(c, factionId)
        const b = findOrThrow(c, otherFactionId)
        if (a.id === b.id) throw new ToolError('A faction can’t be its own ally or rival.')
        const next = withFactionRelation(c, a.id, b.id, relation === 'none' ? null : relation)
        return { campaign: next, result: { relation: relation === 'none' ? `${a.name} and ${b.name} are neither allies nor rivals` : `${a.name} and ${b.name} are ${relation === 'ally' ? 'allies' : 'rivals'}` } }
      })
      return result
    },
  )

  tool(
    'change_faction_standing',
    {
      write: true,
      title: 'Change standing with a faction',
      description: `Changes how a faction regards one character, or the whole party: by an amount (change) or to a number (setTo), from ${STANDING_MIN} to ${STANDING_MAX}. The party’s standing is the average of its characters’ standings, so a change for "party" changes every character by that amount (or sets them all to setTo) and the average follows. Logged in the journal with the reason, as on the Factions page. Give exactly one of change and setTo.`,
      inputSchema: z.object({
        campaignId,
        factionId: z.string(),
        who: z.string().describe('"party" for the party as a whole, or a character id from list_party'),
        change: z.number().int().optional().describe('e.g. 10 or -15'),
        setTo: z.number().int().min(STANDING_MIN).max(STANDING_MAX).optional(),
        reason: z.string().describe('Why, for the journal, e.g. "Returned the stolen ledger"'),
      }),
    },
    async ({ campaignId: id, factionId, who, change: delta, setTo, reason }) => {
      if ((delta === undefined) === (setTo === undefined)) throw new ToolError('Give exactly one of change and setTo.')
      const { result } = await change(id, (c) => {
        const faction = findOrThrow(c, factionId)
        if (who !== 'party' && !c.party.some((m) => m.id === who)) throw new ToolError(`No character with id “${who}”. Use list_party, or "party" for the whole party.`)
        const before = standingOf(faction, who, c.party)
        const next = withStandingChanged(c, factionId, who, { delta, value: setTo, reason })
        const updated = findFaction(next, factionId)
        const after = standingOf(updated, who, c.party)
        const name = who === 'party' ? 'the party (average)' : c.party.find((m) => m.id === who).name
        const characters = who === 'party' ? c.party.map((m) => ({ name: m.name, before: standingOf(faction, m.id), after: standingOf(updated, m.id) })) : undefined
        return { campaign: next, result: { faction: faction.name, who: name, before, after, label: standingLabel(after), characters, logged: next !== c } }
      })
      return result
    },
  )

  tool(
    'make_faction_leader_npc',
    {
      write: true,
      title: 'Make a faction’s leader an NPC',
      description: 'Rolls the person a faction’s leader field names as a roster NPC (keeping their name, race and role), links them as the leader and adds them to its members. Councils and the like have no one to make.',
      inputSchema: z.object({ campaignId, factionId: z.string() }),
    },
    async ({ campaignId: id, factionId }) => {
      const t = await tables()
      const { result } = await change(id, (c) => {
        const faction = findOrThrow(c, factionId)
        const person = leaderOf(faction)
        if (!person) throw new ToolError(`${faction.name}’s leader (“${faction.leader || 'none'}”) isn’t a single named person, so there’s no one to make.`)
        const existing = person.npcId && c.npcs.find((n) => n.id === person.npcId)
        if (existing) return { campaign: c, result: { alreadyAnNpc: { id: existing.id, name: existing.name } } }
        const npc = leaderToNpc(t.npc, person, faction, generateNpc)
        const updated = { ...faction, people: { ...faction.people, leader: { ...person, npcId: npc.id } }, members: [...new Set([...(faction.members || []), npc.id])] }
        const next = withFactionSaved({ ...c, npcs: [npc, ...c.npcs] }, updated)
        return { campaign: next, result: { npc: { id: npc.id, name: npc.name, race: npc.race, occupation: npc.occupation, statBlock: npc.statBlock }, faction: faction.name } }
      })
      return result
    },
  )
}
