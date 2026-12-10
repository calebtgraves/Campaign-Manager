/**
 * Campaigns, campaign settings, worlds and the calendar (the Campaign settings and
 * World settings pages). The calendar's layout and seasons belong to the campaign's
 * world (shared by every campaign set in it); the date belongs to the campaign.
 */
import { z } from 'zod'
import { formatGameDate, fromGameDate, toGameDate } from '../../../src/lib/calendar'
import { newCampaign } from '../../../src/lib/campaign'
import { shownEntries } from '../../../src/lib/campaignOps'
import { moonOn, offsetFor } from '../../../src/lib/moon'
import { uid } from '../../../src/lib/util'
import { COINS } from '../../../src/lib/loot'
import { createCampaign, deleteCampaign, listCampaigns } from '../../domain/campaigns'
import { createWorld, deleteWorld, listWorlds, moveCampaignToWorld, saveWorld, worldOfCampaign } from '../../domain/worlds'
import { campaignId, combatState, entrySummary, partySummary, ToolError } from '../shared'

const settingsView = (c) => ({
  autoRollInitiative: c.settings.autoRollInitiative,
  creatureHp: c.settings.monsterHp,
  advanceClockAfterCombat: c.settings.advanceClockAfterCombat,
  useXp: c.settings.useXp !== false,
  coins: c.settings.coins,
  temperatureUnit: c.settings.temperatureUnit || 'F',
})

const moonView = (moon, day) => {
  const p = moonOn(moon, day)
  return { name: moon.name, phase: p.phase, dayOfCycle: p.dayOfCycle, cycleDays: moon.cycle }
}

const worldView = (w) => ({ id: w.id, name: w.name, campaigns: w.campaigns?.map((c) => ({ id: c.id, name: c.name })), monthsInYear: w.calendar.months.length })

const calendarView = (c) => ({
  now: formatGameDate(c.calendar.now, c.calendar.config),
  yearLabel: c.calendar.config.yearSuffix || '',
  weekdays: c.calendar.config.weekdays,
  months: c.calendar.config.months,
  // Where the weather's year turns: the coldest day (month 1-based), or null for about three weeks into the year.
  coldestDay: c.calendar.config.coldest ? { month: c.calendar.config.coldest.month + 1, day: c.calendar.config.coldest.day } : null,
})

export default function register({ tool, read, change, db, userId }) {
  tool('list_campaigns', { title: 'List campaigns', description: 'The DM’s campaigns, with their ids and the world each is set in.' }, async () => {
    const worlds = await listWorlds(db, userId)
    return (await listCampaigns(db, userId)).map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role,
      world: worlds.find((w) => w.id === c.worldId)?.name ?? null,
      partyCount: c.partyCount,
      journalEntries: c.journalCount,
    }))
  })

  tool(
    'list_worlds',
    {
      title: 'List worlds',
      description:
        'The DM’s worlds, with the campaigns set in each. A world is a step up from a campaign: several campaigns can be set in one world and share its calendar (months, weekdays, year label) and seasons. Each campaign keeps its own date, party, NPCs, places and everything else.',
    },
    async () => (await listWorlds(db, userId)).map(worldView),
  )

  tool(
    'create_world',
    {
      write: true,
      title: 'Create a world',
      description: 'Creates a world with the real-world calendar and seasons. Change them with update_calendar on a campaign set in it; set a campaign in it with create_campaign or move_campaign_to_world.',
      inputSchema: z.object({ name: z.string().min(1).max(80) }),
    },
    async ({ name }) => worldView(await createWorld(db, userId, { name })),
  )

  tool(
    'rename_world',
    { write: true, title: 'Rename a world', description: 'Renames one of the DM’s worlds (list_worlds gives ids).', inputSchema: z.object({ worldId: z.string(), name: z.string().min(1).max(80) }) },
    async ({ worldId, name }) => worldView((await saveWorld(db, userId, worldId, { name })).world),
  )

  tool(
    'delete_world',
    {
      write: true,
      destructive: true,
      title: 'Delete a world',
      description: 'Deletes a world that has no campaigns set in it (its calendar and seasons go with it). The DM always keeps at least one world.',
      inputSchema: z.object({ worldId: z.string() }),
    },
    async ({ worldId }) => {
      await deleteWorld(db, userId, worldId)
      return { deleted: worldId }
    },
  )

  tool(
    'move_campaign_to_world',
    {
      write: true,
      title: 'Set a campaign in another world',
      description:
        'Sets a campaign in another of the DM’s worlds, so it uses that world’s calendar and seasons. Its date stays on the same day of the same month where the other calendar has one. Only the campaign’s owner can.',
      inputSchema: z.object({ campaignId, worldId: z.string() }),
    },
    async ({ campaignId: id, worldId }) => {
      const world = await moveCampaignToWorld(db, userId, id, worldId)
      const c = await read(id)
      return { world: world.name, inGameNow: formatGameDate(c.calendar.now, c.calendar.config) }
    },
  )

  tool(
    'get_campaign_overview',
    {
      title: 'Campaign overview',
      description:
        'A summary of one campaign: in-game date and time, current session, settings, party, NPC count, encounters, saved loot, whether combat is running, and the latest journal entries.',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const c = await read(id)
      const combat = combatState(c, { logLines: 0 })
      return {
        id: c.id,
        name: c.name,
        world: { id: c.worldId, name: (await worldOfCampaign(db, c.id)).name },
        inGameNow: formatGameDate(c.calendar.now, c.calendar.config),
        session: c.journal.session,
        settings: settingsView(c),
        party: c.party.map(partySummary),
        npcs: { total: c.npcs.length, dead: c.npcs.filter((n) => n.dead).length },
        factions: (c.factions || []).length,
        encounters: c.encounters.map((e) => ({ id: e.id, name: e.name })),
        lootPiles: c.loot.piles.length,
        combat: combat.active ? { name: combat.name, round: combat.round, currentTurn: combat.currentTurn?.name || null, combatants: combat.order.length } : null,
        latestJournal: shownEntries(c.journal).slice(0, 5).map((e) => entrySummary(e, c.calendar)),
      }
    },
  )

  tool(
    'create_campaign',
    {
      write: true,
      title: 'Create a campaign',
      description:
        'Starts a new, empty campaign set in one of the DM’s worlds (list_worlds). With one world it goes there; with several, ask the DM which world (or whether to create_world first) and pass worldId.',
      inputSchema: z.object({ name: z.string().min(1).max(120), worldId: z.string().optional().describe('The world it’s set in; needed when the DM has more than one') }),
    },
    async ({ name, worldId }) => {
      const created = await createCampaign(db, userId, newCampaign(name.trim()), { worldId })
      return { id: created.id, name: created.name, world: created.world.name }
    },
  )

  tool(
    'delete_campaign',
    {
      write: true,
      destructive: true,
      title: 'Delete a campaign',
      description: 'Permanently deletes a campaign and everything in it. Only its owner can. Confirm with the DM first, naming the campaign.',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const { name } = await read(id)
      await deleteCampaign(db, userId, id)
      return { deleted: name }
    },
  )

  tool(
    'get_campaign_settings',
    {
      title: 'Campaign settings and calendar',
      description: 'The campaign’s options (initiative, creature HP, XP, coins), its world, its calendar (months, weekdays, year label and seasons from the world; today’s date from the campaign) and the phases of its world’s moons today.',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const c = await read(id)
      const world = await worldOfCampaign(db, id)
      const today = Math.floor(c.calendar.now / 1440)
      return { name: c.name, settings: settingsView(c), world: { id: world.id, name: world.name }, calendar: calendarView(c), moonsToday: world.moons.map((m) => moonView(m, today)) }
    },
  )

  tool(
    'update_campaign_settings',
    {
      write: true,
      title: 'Change campaign settings',
      description: 'Renames the campaign or changes its options. Leave out anything that should stay the same.',
      inputSchema: z.object({
        campaignId,
        name: z.string().min(1).max(120).optional(),
        autoRollInitiative: z.boolean().optional().describe('Creatures and NPCs roll initiative when they join combat (players never do)'),
        creatureHp: z.enum(['average', 'roll']).optional().describe('Creatures get average HP, or roll their hit dice'),
        advanceClockAfterCombat: z.boolean().optional().describe('Ending combat moves the in-game clock by default'),
        useXp: z.boolean().optional().describe('Off for milestone levelling: hides XP totals and awards'),
        coins: z.array(z.enum(COINS)).min(1).optional().describe('Coin types this campaign uses; loot converts others into these'),
        temperatureUnit: z.enum(['F', 'C']).optional().describe('Weather temperatures in °F or °C'),
      }),
    },
    async ({ campaignId: id, name, creatureHp, ...patch }) => {
      const defined = Object.fromEntries(Object.entries({ ...patch, monsterHp: creatureHp }).filter(([, v]) => v !== undefined))
      if (defined.coins) defined.coins = COINS.filter((c) => defined.coins.includes(c))
      const { campaign } = await change(id, (c) => ({ ...c, name: name?.trim() || c.name, settings: { ...c.settings, ...defined } }))
      return { name: campaign.name, settings: settingsView(campaign) }
    },
  )

  tool(
    'update_calendar',
    {
      write: true,
      title: 'Change the calendar',
      description:
        'Changes the calendar of the world this campaign is set in, so it changes for every campaign in that world (say so to the DM if there are others; list_worlds shows them): month names and lengths, weekday names, year label, and the coldest day of the year (where the weather’s seasons turn: the warmest day is half a year later, flipped in the southern hemisphere). Each campaign’s date stays where it is (days past the end of a shorter month move to its last day). Send whole lists, not just changed entries.',
      inputSchema: z.object({
        campaignId,
        yearLabel: z.string().max(20).optional().describe('Shown after the year, e.g. "DR"; empty for "Year N"'),
        weekdays: z.array(z.string().min(1)).min(1).max(20).optional(),
        months: z
          .array(z.object({ name: z.string().min(1), days: z.number().int().min(1).max(100) }))
          .min(1)
          .max(30)
          .optional(),
        coldestDay: z
          .object({ month: z.number().int().min(1).describe('Month number, 1 = the first month'), day: z.number().int().min(1) })
          .nullable()
          .optional()
          .describe('The coldest day of the year in this calendar; null for the default (about three weeks into the year)'),
      }),
    },
    async ({ campaignId: id, yearLabel, weekdays, months, coldestDay }) => {
      const c = await read(id) // checks access
      const world = await worldOfCampaign(db, id)
      const patch = Object.fromEntries(Object.entries({ yearSuffix: yearLabel, weekdays, months }).filter(([, v]) => v !== undefined))
      const list = months || world.calendar.months
      if (coldestDay !== undefined) {
        if (coldestDay && !list[coldestDay.month - 1]) throw new ToolError(`There’s no month ${coldestDay.month}; this calendar has ${list.length}.`)
        if (coldestDay && coldestDay.day > list[coldestDay.month - 1].days) throw new ToolError(`${list[coldestDay.month - 1].name} has only ${list[coldestDay.month - 1].days} days.`)
        patch.coldest = coldestDay ? { month: coldestDay.month - 1, day: coldestDay.day } : null
      } else if (world.calendar.coldest) {
        // Months changed under the coldest day: keep it inside the calendar.
        const month = list[world.calendar.coldest.month]
        patch.coldest = month ? { ...world.calendar.coldest, day: Math.min(world.calendar.coldest.day, month.days) } : null
      }
      const { world: saved } = await saveWorld(db, userId, world.id, { calendar: { ...world.calendar, ...patch } })
      const fresh = await read(id) // its date moved onto the new calendar
      return { world: saved.name, otherCampaignsInWorld: (await listWorlds(db, userId)).find((w) => w.id === saved.id)?.campaigns.filter((x) => x.id !== c.id).map((x) => x.name), ...calendarView(fresh) }
    },
  )

  tool(
    'get_moon_phases',
    {
      title: 'Moon phases',
      description:
        'The phases of the moons of the world this campaign is set in, today or on a given day, optionally for several days in a row (e.g. to find the next full moon). Leave out the date for today in this campaign.',
      inputSchema: z.object({
        campaignId,
        year: z.number().int().min(0).optional(),
        month: z.number().int().min(1).optional().describe('Month number, 1 = the first month'),
        day: z.number().int().min(1).optional(),
        days: z.number().int().min(1).max(60).optional().describe('How many days to list from that date (default 1)'),
      }),
    },
    async ({ campaignId: id, year, month, day, days = 1 }) => {
      const c = await read(id)
      const world = await worldOfCampaign(db, id)
      const { config } = c.calendar
      const d = toGameDate(c.calendar.now, config)
      const monthIndex = month === undefined ? d.monthIndex : month - 1
      if (!config.months[monthIndex]) throw new ToolError(`This calendar has ${config.months.length} months.`)
      const dayOf = day ?? (month === undefined && year === undefined ? d.day : 1)
      if (dayOf > config.months[monthIndex].days) throw new ToolError(`${config.months[monthIndex].name} has ${config.months[monthIndex].days} days.`)
      const start = Math.floor(fromGameDate({ year: year ?? d.year, monthIndex, day: dayOf }, config) / 1440)
      if (!world.moons.length) return { world: world.name, moons: [], note: 'This world has no moons.' }
      return {
        world: world.name,
        days: Array.from({ length: days }, (_, i) => ({
          date: formatGameDate((start + i) * 1440, config, { withTime: false }),
          moons: world.moons.map((m) => moonView(m, start + i)),
        })),
      }
    },
  )

  tool(
    'set_moons',
    {
      write: true,
      title: 'Set the moons',
      description:
        'Sets the moons of the world this campaign is set in (shared by every campaign in that world): send the whole list; a moon left out is removed. Each has a name, a cycle in days (new moon to new moon, decimals allowed, e.g. 29.53) and its phase names in order, starting with the new moon (they split the cycle evenly; the real Moon’s are New Moon, Waxing Crescent, First Quarter, Waxing Gibbous, Full Moon, Waning Gibbous, Last Quarter, Waning Crescent). todayDayOfCycle says where it is today in this campaign (1 = new moon); left out, a moon already there keeps its place.',
      inputSchema: z.object({
        campaignId,
        moons: z
          .array(
            z.object({
              name: z.string().min(1).max(60),
              cycleDays: z.number().min(1).max(10000),
              phases: z.array(z.string().min(1).max(40)).min(1).max(32),
              todayDayOfCycle: z.number().int().min(1).optional(),
            }),
          )
          .max(20),
      }),
    },
    async ({ campaignId: id, moons }) => {
      const c = await read(id)
      const world = await worldOfCampaign(db, id)
      const today = Math.floor(c.calendar.now / 1440)
      const next = moons.map((m) => {
        const old = world.moons.find((o) => o.name.toLowerCase() === m.name.toLowerCase())
        const moon = { id: old?.id || uid(), name: m.name, cycle: m.cycleDays, phases: m.phases, offset: old?.offset ?? 0 }
        if (m.todayDayOfCycle !== undefined) {
          if (m.todayDayOfCycle > Math.ceil(m.cycleDays)) throw new ToolError(`${m.name}’s cycle is ${m.cycleDays} days.`)
          moon.offset = offsetFor(moon, today, m.todayDayOfCycle)
        }
        return moon
      })
      const { world: saved } = await saveWorld(db, userId, world.id, { moons: next })
      return { world: saved.name, today: saved.moons.map((m) => moonView(m, today)) }
    },
  )

  tool(
    'set_date',
    {
      write: true,
      title: 'Set the in-game date and time',
      description: 'Sets the in-game clock to a date and time (no journal entry). To let time pass, use advance_time instead. Parts left out keep their current value.',
      inputSchema: z.object({
        campaignId,
        year: z.number().int().min(0).optional(),
        month: z.number().int().min(1).optional().describe('Month number, 1 = the first month (get_campaign_settings lists this calendar’s months)'),
        day: z.number().int().min(1).optional(),
        hour: z.number().int().min(0).max(23).optional(),
        minute: z.number().int().min(0).max(59).optional(),
      }),
    },
    async ({ campaignId: id, year, month, day, hour, minute }) => {
      const { campaign } = await change(id, (c) => {
        const { config } = c.calendar
        const d = toGameDate(c.calendar.now, config)
        const monthIndex = month === undefined ? d.monthIndex : month - 1
        if (monthIndex >= config.months.length) {
          throw new ToolError(`This calendar has ${config.months.length} months: ${config.months.map((m, i) => `${i + 1} ${m.name}`).join(', ')}.`)
        }
        const length = Number(config.months[monthIndex].days)
        const dayOf = day ?? Math.min(d.day, length)
        if (dayOf > length) throw new ToolError(`${config.months[monthIndex].name} has ${length} days.`)
        const now = fromGameDate({ year: year ?? d.year, monthIndex, day: dayOf, hour: hour ?? d.hour, minute: minute ?? d.minute }, config)
        return { ...c, calendar: { ...c.calendar, now } }
      })
      return { inGameNow: formatGameDate(campaign.calendar.now, campaign.calendar.config) }
    },
  )
}
