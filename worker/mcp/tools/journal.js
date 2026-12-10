/** The journal and the in-game clock (the Journal page). Setting the date is in tools/campaigns.js. */
import { z } from 'zod'
import { formatGameDate } from '../../../src/lib/calendar'
import { withLogEntry, withSessionStarted, withTimeAdvanced } from '../../../src/lib/campaignOps'
import { campaignId, entrySummary, ToolError } from '../shared'

const ENTRY_TYPES = ['note', 'session', 'time', 'npc', 'combat', 'loot', 'rest', 'travel']

export default function register({ tool, read, change }) {
  const findEntry = (c, entryId) => {
    const entry = c.journal.entries.find((e) => e.id === entryId)
    if (!entry) throw new ToolError(`No journal entry with id “${entryId}”. Use list_journal.`)
    return entry
  }

  tool(
    'list_journal',
    {
      title: 'Read the journal',
      description: 'Journal entries, newest first: notes, session starts, time passing, NPCs met, combats, loot, rests.',
      inputSchema: z.object({
        campaignId,
        limit: z.number().int().min(1).max(200).optional().describe('How many entries (default 20)'),
        session: z.number().int().min(0).optional().describe('Only entries from this session'),
        types: z.array(z.enum(ENTRY_TYPES)).optional().describe('Only these kinds of entry'),
        search: z.string().optional().describe('Only entries whose title or text contains this'),
      }),
    },
    async ({ campaignId: id, limit = 20, session, types, search }) => {
      const c = await read(id)
      const q = search?.trim().toLowerCase()
      return c.journal.entries
        .filter((e) => session === undefined || e.session === session)
        .filter((e) => !types?.length || types.includes(e.type))
        .filter((e) => !q || `${e.title || ''}\n${e.body || ''}`.toLowerCase().includes(q))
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
    'edit_journal_entry',
    {
      write: true,
      title: 'Edit a journal entry',
      description: 'Changes the title and/or text of a journal entry. Leave out what should stay the same.',
      inputSchema: z.object({ campaignId, entryId: z.string(), title: z.string().optional(), body: z.string().optional() }),
    },
    async ({ campaignId: id, entryId, title, body }) => {
      const { result } = await change(id, (c) => {
        const updated = { ...findEntry(c, entryId), ...(title !== undefined ? { title: title.trim() } : {}), ...(body !== undefined ? { body: body.trim() } : {}) }
        return {
          campaign: { ...c, journal: { ...c.journal, entries: c.journal.entries.map((e) => (e.id === entryId ? updated : e)) } },
          result: entrySummary(updated, c.calendar),
        }
      })
      return result
    },
  )

  tool(
    'delete_journal_entry',
    {
      write: true,
      destructive: true,
      title: 'Delete a journal entry',
      description: 'Removes an entry from the journal. Confirm with the DM first.',
      inputSchema: z.object({ campaignId, entryId: z.string() }),
    },
    async ({ campaignId: id, entryId }) => {
      const { result } = await change(id, (c) => {
        const entry = findEntry(c, entryId)
        return { campaign: { ...c, journal: { ...c.journal, entries: c.journal.entries.filter((e) => e.id !== entryId) } }, result: { deleted: entry.title } }
      })
      return result
    },
  )

  tool(
    'advance_time',
    {
      write: true,
      title: 'Advance the in-game clock',
      description: 'Moves the in-game clock forward (or back, with a negative number). An hour or more also adds a journal entry. For rests, use take_rest.',
      inputSchema: z.object({
        campaignId,
        minutes: z.number().int().describe('e.g. 10 minutes, 60 for an hour, 480 for 8 hours, 1440 for a day'),
        label: z.string().optional().describe('Journal title for the time passing, e.g. "Travelled to Phandalin"'),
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
}
