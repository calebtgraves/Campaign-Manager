/** The party (the Party page). */
import { z } from 'zod'
import { formatGameDate } from '../../../src/lib/calendar'
import { withPartyHp, withRest } from '../../../src/lib/campaignOps'
import { uid } from '../../../src/lib/util'
import { campaignId, partyDetail, partySummary, ToolError } from '../shared'
import { restLinkedCharacters, setLinkedInspiration } from '../../domain/players'

/** A new character with the Party page's defaults. */
function blankMember() {
  return {
    id: uid(),
    name: '',
    playerName: '',
    race: '',
    className: '',
    level: 1,
    tracking: 'player',
    ac: 12,
    maxHp: 10,
    hp: 10,
    speed: 30,
    passivePerception: 10,
    passiveInsight: 10,
    passiveInvestigation: 10,
    spellDc: '',
    languages: 'Common',
    notes: '',
    inspiration: false,
    active: true,
  }
}

const characterFields = {
  name: z.string().min(1).optional(),
  playerName: z.string().optional(),
  race: z.string().optional(),
  className: z.string().optional().describe('Class, e.g. "Wizard" or "Fighter / Rogue"'),
  level: z.number().int().min(1).max(20).optional(),
  trackedInApp: z
    .boolean()
    .optional()
    .describe('True: HP and passives are kept in the app. False (the default for a new character): the player keeps their own sheet, and the app only knows who they are and their AC'),
  ac: z.number().int().min(0).max(40).optional(),
  maxHp: z.number().int().min(1).optional(),
  hp: z.number().int().min(0).optional().describe('Current HP (defaults to max HP for a new character)'),
  speed: z.number().int().min(0).optional(),
  passivePerception: z.number().int().optional(),
  passiveInsight: z.number().int().optional(),
  passiveInvestigation: z.number().int().optional(),
  spellDc: z.number().int().optional(),
  languages: z.string().optional(),
  inspiration: z.boolean().optional(),
  atTheTable: z.boolean().optional().describe('False to keep the character but leave them out of combat and encounter maths (missing a session)'),
  notes: z.string().optional(),
}

/** Tool input → stored member fields. */
function toMember(fields) {
  const { trackedInApp, atTheTable, ...rest } = fields
  const out = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined))
  if (trackedInApp !== undefined) out.tracking = trackedInApp ? 'app' : 'player'
  if (atTheTable !== undefined) out.active = atTheTable
  return out
}

export default function register({ tool, read, change, db, userId }) {
  const findMember = (c, characterId) => {
    const member = c.party.find((m) => m.id === characterId)
    if (!member) throw new ToolError(`No character with id “${characterId}”. Use list_party.`)
    return member
  }

  tool(
    'list_party',
    { title: 'List party', description: 'The party’s characters. HP and AC are only known for characters tracked in the app.', inputSchema: z.object({ campaignId }) },
    async ({ campaignId: id }) => (await read(id)).party.map(partySummary),
  )

  tool(
    'get_party_member',
    { title: 'Read a character', description: 'Everything the app keeps about one party character.', inputSchema: z.object({ campaignId, characterId: z.string() }) },
    async ({ campaignId: id, characterId }) => partyDetail(findMember(await read(id), characterId)),
  )

  tool(
    'add_party_member',
    {
      write: true,
      title: 'Add a character',
      description: 'Adds a player character to the party. Only name is required; the rest uses the Party page’s defaults.',
      inputSchema: z.object({ campaignId, ...characterFields, name: z.string().min(1) }),
    },
    async ({ campaignId: id, ...fields }) => {
      const values = toMember(fields)
      const member = { ...blankMember(), ...values, hp: values.hp ?? values.maxHp ?? 10 }
      await change(id, (c) => ({ ...c, party: [...c.party, member] }))
      return partyDetail(member)
    },
  )

  tool(
    'update_party_member',
    {
      write: true,
      title: 'Edit a character',
      description: 'Changes the given fields of a party character; fields left out stay as they are. For damage and healing, update_party_member_hp is simpler.',
      inputSchema: z.object({ campaignId, characterId: z.string(), ...characterFields }),
    },
    async ({ campaignId: id, characterId, ...fields }) => {
      // A player's linked character keeps its inspiration on their sheet
      const { inspiration, ...rest } = fields
      let linked = null
      const { result } = await change(id, (c) => {
        const member = findMember(c, characterId)
        linked = member.tracking === 'linked' && member.characterId ? member : null
        const updated = { ...member, ...toMember(linked ? rest : fields) }
        if (updated.tracking === 'app') updated.hp = Math.min(Number(updated.hp) || 0, Number(updated.maxHp) || 0)
        return { campaign: { ...c, party: c.party.map((m) => (m.id === characterId ? updated : m)) }, result: partyDetail(updated) }
      })
      if (linked && inspiration !== undefined) {
        await setLinkedInspiration(db, userId, id, linked.characterId, inspiration)
        return { ...result, inspiration }
      }
      return result
    },
  )

  tool(
    'remove_party_member',
    {
      write: true,
      destructive: true,
      title: 'Remove a character',
      description:
        'Removes a character from the party for good. To keep them but leave them out of a session, use update_party_member with atTheTable false instead. Confirm with the DM first.',
      inputSchema: z.object({ campaignId, characterId: z.string() }),
    },
    async ({ campaignId: id, characterId }) => {
      const { result } = await change(id, (c) => {
        const member = findMember(c, characterId)
        return { campaign: { ...c, party: c.party.filter((m) => m.id !== characterId) }, result: { removed: member.name } }
      })
      return result
    },
  )

  tool(
    'update_party_member_hp',
    {
      write: true,
      title: 'Change a character’s HP',
      description:
        'Damage, heal, or set the current HP of a party character tracked in the app (outside combat; in combat, use change_hp on their combatant). Give exactly one of damage, healing or hp.',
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
        const member = findMember(c, characterId)
        if (member.tracking !== 'app') throw new ToolError(`${member.name} is tracked on the player’s own sheet, so their HP isn’t kept in the app.`)
        const target = hp ?? (damage !== undefined ? member.hp - damage : member.hp + healing)
        const next = withPartyHp(c, characterId, target)
        const updated = next.party.find((m) => m.id === characterId)
        return { campaign: next, result: { name: updated.name, hp: updated.hp, maxHp: updated.maxHp } }
      })
      return result
    },
  )

  tool(
    'take_rest',
    {
      write: true,
      title: 'Take a rest',
      description:
        'The party takes a short rest (1 hour passes) or a long rest (8 hours pass, and characters tracked in the app go back to full HP). Players’ characters linked to the campaign and at the table rest on their own sheets: a short rest brings back short-rest uses and pact slots; a long rest restores HP, spell slots, uses, death saves and half their hit dice. Logged in the journal. Spending hit dice on a short rest is up to the players.',
      inputSchema: z.object({ campaignId, kind: z.enum(['short', 'long']) }),
    },
    async ({ campaignId: id, kind }) => {
      const { campaign } = await change(id, (c) => withRest(c, kind))
      if (campaign.party.some((m) => m.tracking === 'linked' && m.active !== false)) await restLinkedCharacters(db, userId, id, kind)
      return { inGameNow: formatGameDate(campaign.calendar.now, campaign.calendar.config), party: campaign.party.map(partySummary) }
    },
  )
}
