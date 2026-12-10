/** Countries, regions, cities, towns and suburbs, where the party is, and the weather (the Locations page). */
import { z } from 'zod'
import { formatGameDate } from '../../../src/lib/calendar'
import { withLocationRemoved, withLocationSaved, withPartyMoved } from '../../../src/lib/campaignOps'
import {
  blankLocation,
  canNest,
  capitalCity,
  descendantIds,
  childrenOf,
  cleanWeatherSettings,
  contextFor,
  findPlace,
  generateLocation,
  generateWithContents,
  LOCATION_FIELDS,
  LOCATION_TYPES,
  PARENT_TYPES,
  PERSON_FIELDS,
  personIn,
  personToNpc,
  placePath,
  placeTagline,
  regionOf,
} from '../../../src/lib/location'
import { CLIMATE_KEYS, CLIMATES, ELEVATION_KEYS, formatHour, formatTemp, spellsSummary, weatherAt, PRECIPITATION, SKIES, weatherEffects, weatherOn, weatherSummary, WINDS, withWeatherRerolled, withWeatherSet } from '../../../src/lib/weather'
import { getLocationTables, getNpcTables } from '../../domain/tables'
import { generateNpc } from '../../../src/lib/npc'
import { campaignId, ToolError } from '../shared'

const DAY = 24 * 60
const TERRAINS = ['plains', 'forest', 'hills', 'mountains', 'swamp', 'desert', 'coast', 'tundra', 'jungle', 'underground']

const weatherSettingsSchema = z
  .object({
    climate: z.enum(CLIMATE_KEYS).optional().describe(CLIMATE_KEYS.map((k) => `${k}: ${CLIMATES[k].label}`).join('; ')),
    elevation: z.enum(ELEVATION_KEYS).optional(),
    coastal: z.boolean().optional().describe('By the sea: milder, foggier, windier'),
    hemisphere: z.enum(['north', 'south']).optional().describe('South flips the seasons'),
  })
  .describe('Regions only: what the weather there is rolled from')

/** Every text field any type has, described with the types that use it. */
const allFields = {}
for (const type of LOCATION_TYPES) {
  for (const [field, label, kind] of LOCATION_FIELDS[type]) {
    if (field === 'name') continue
    allFields[field] ??= { label, kind, types: [] }
    allFields[field].types.push(type)
  }
}
const fieldsSchema = z.object(
  Object.fromEntries(
    Object.entries(allFields).map(([field, { label, kind, types }]) => [
      field,
      (field === 'population' ? z.union([z.number().int().min(0), z.string()]) : kind === 'number' ? z.number().int().min(0) : z.string())
        .optional()
        .describe(`${label} (${types.join(', ')})${field === 'population' ? ': a number for cities, towns and suburbs, text for countries' : ''}${field === 'terrain' ? `. Usually one of: ${TERRAINS.join(', ')}` : ''}`),
    ]),
  ),
)

const summary = (campaign, p) => ({ id: p.id, type: p.type, name: p.name, in: p.parentId ? placePath(campaign, findPlace(campaign, p.parentId) || p) : null, tagline: placeTagline(p), partyHere: campaign.locations.partyAt === p.id })

function detail(campaign, p) {
  const out = { id: p.id, type: p.type, name: p.name, in: p.parentId ? { id: p.parentId, path: placePath(campaign, findPlace(campaign, p.parentId) || p) } : null }
  for (const [field] of LOCATION_FIELDS[p.type]) if (field !== 'name') out[field] = p[field] ?? ''
  if (p.type === 'region') out.weatherSettings = cleanWeatherSettings(p.weather)
  const people = PERSON_FIELDS[p.type].map((f) => [f, personIn(p, f)]).filter(([, person]) => person)
  if (people.length) out.namedPeople = people.map(([field, person]) => ({ field, name: [person.title, person.name].filter(Boolean).join(' '), npcId: person.npcId && campaign.npcs.some((n) => n.id === person.npcId) ? person.npcId : null }))
  return { ...out, notes: p.notes || '', partyHere: campaign.locations.partyAt === p.id, placesHere: childrenOf(campaign, p.id).map((c) => ({ id: c.id, type: c.type, name: c.name })) }
}

const findOrThrow = (campaign, id) => {
  const p = findPlace(campaign, id)
  if (!p) throw new ToolError(`No location with id “${id}”. Use list_locations.`)
  return p
}

function checkParent(campaign, type, parentId) {
  if (!parentId) return null
  const parent = findOrThrow(campaign, parentId)
  if (!canNest(type, parent)) throw new ToolError(`A ${type} can’t go inside a ${parent.type}. ${PARENT_TYPES[type].length ? `It can go inside: ${PARENT_TYPES[type].join(' or ')}.` : 'Countries stand alone.'}`)
  return parent
}

/** Applies given fields to a place, keeping only the ones its type has. */
function applyFields(place, fields = {}, weatherSettings) {
  const allowed = new Set(LOCATION_FIELDS[place.type].map(([f]) => f))
  const wrong = Object.keys(fields).filter((f) => fields[f] !== undefined && !allowed.has(f))
  if (wrong.length) throw new ToolError(`A ${place.type} has no ${wrong.join(', ')}. Its fields: ${[...allowed].join(', ')}.`)
  const next = { ...place }
  for (const [f, v] of Object.entries(fields)) if (v !== undefined) next[f] = f === 'population' && place.type !== 'country' && typeof v === 'string' ? Number(v.replace(/[^\d]/g, '')) || 0 : v
  if (weatherSettings) {
    if (place.type !== 'region') throw new ToolError('Only regions have weather settings.')
    next.weather = cleanWeatherSettings({ ...place.weather, ...Object.fromEntries(Object.entries(weatherSettings).filter(([, v]) => v !== undefined)) })
  }
  return next
}

/** For a country whose capital isn't one of its cities: how to fix that. The app links the capital by name. */
function capitalNote(campaign, place) {
  const country = place.type === 'country' ? place : null
  if (!country?.capital?.trim()) return {}
  const inside = descendantIds(campaign, country.id).map((id) => findPlace(campaign, id))
  if (capitalCity(country, inside)) return {}
  return {
    capitalNote: `The capital “${country.capital}” isn’t one of ${country.name}’s cities yet, so the app can’t link to it. Create a city named “${country.capital}” inside ${country.name} (or inside one of its regions), or move it there with update_location.`,
  }
}

const hourView = (h, unit) => ({ time: formatHour(h.hour), temp: formatTemp(h.temp, unit), summary: weatherSummary(h), sky: h.sky, precipitation: h.precipitation, wind: h.wind })

/**
 * The weather for the party (or a region) on a day, as the AI sees it. With `hour`
 * (the current hour on today's entry): the weather at that hour and its effects;
 * `hourly` adds every hour of the day.
 */
function weatherView(campaign, region, day, unit, { hour = null, hourly = false } = {}) {
  const w = weatherOn(campaign, region, day)
  const now = hour === null || w.underground ? null : weatherAt(w, hour)
  return {
    date: formatGameDate(day * DAY, campaign.calendar.config, { withTime: false }),
    summary: weatherSummary(w),
    ...(w.underground ? { temperature: formatTemp((w.high + w.low) / 2, unit) } : { high: formatTemp(w.high, unit), low: formatTemp(w.low, unit), sky: w.sky, precipitation: w.precipitation, wind: w.wind }),
    ...(spellsSummary(w) ? { whenItFalls: spellsSummary(w) } : {}),
    season: w.season,
    ...(w.edited ? { setByDm: true } : w.rerolled ? { rerolled: true } : {}),
    ...(now ? { now: hourView(now, unit) } : {}),
    effects: weatherEffects(now || w),
    ...(hourly && !w.underground ? { hours: w.hours.map((h) => hourView(h, unit)) } : {}),
  }
}

/** The region whose weather is asked for: the given one, or the party's. */
function weatherRegion(campaign, regionId) {
  if (regionId) {
    const region = regionOf(campaign, findOrThrow(campaign, regionId))
    if (!region) throw new ToolError('That place isn’t a region or inside one, so it has no weather.')
    return region
  }
  const at = campaign.locations.partyAt && findPlace(campaign, campaign.locations.partyAt)
  if (!at) throw new ToolError('The party isn’t anywhere yet. Use set_party_location, or give a regionId.')
  const region = regionOf(campaign, at)
  if (!region) throw new ToolError(`${at.name} isn’t inside a region, so it has no weather. Put it inside one with update_location.`)
  return region
}

export default function register({ tool, read, change, env, origin }) {
  tool(
    'list_locations',
    {
      title: 'List locations',
      description: 'The campaign’s countries, regions, cities, towns and suburbs, each with where it is, and where the party is.',
      inputSchema: z.object({ campaignId, type: z.enum(LOCATION_TYPES).optional(), search: z.string().optional().describe('Only places whose name, terrain, “known for” or notes contain this') }),
    },
    async ({ campaignId: id, type, search }) => {
      const c = await read(id)
      const q = search?.trim().toLowerCase()
      const at = c.locations.partyAt && findPlace(c, c.locations.partyAt)
      return {
        partyIsIn: at ? { id: at.id, path: placePath(c, at) } : null,
        locations: c.locations.places
          .filter((p) => !type || p.type === type)
          .filter((p) => !q || [p.name, p.terrain, p.knownFor, p.notes].some((v) => String(v || '').toLowerCase().includes(q)))
          .map((p) => summary(c, p)),
      }
    },
  )

  tool(
    'get_location',
    { title: 'Read a location', description: 'Everything about one place, including the DM’s notes and what’s inside it.', inputSchema: z.object({ campaignId, locationId: z.string() }) },
    async ({ campaignId: id, locationId }) => {
      const c = await read(id)
      return detail(c, findOrThrow(c, locationId))
    },
  )

  tool(
    'generate_location',
    {
      write: true,
      title: 'Roll a location',
      description:
        'Rolls a new country, region, city, town or suburb from the app’s tables (as the Locations page does) and saves it. Rolls fit each other: a government brings its own kind of ruler, regions get climates fitting their terrain and the country, and so on. A country comes with its regions, cities and towns (its capital is one of them), and a region with its cities and towns, unless withContents is false. Nesting: regions go in countries, cities in regions or straight in a country, towns in regions, suburbs (districts and wards) in cities; parentId is optional. Weather comes from the region a place is in, so a city straight in a country has none. name renames only the place rolled; to name a country’s capital, rename that city with update_location afterwards (the country’s capital field follows).',
      inputSchema: z.object({
        campaignId,
        type: z.enum(LOCATION_TYPES),
        parentId: z.string().optional().describe('The location it’s inside'),
        name: z.string().optional().describe('Use this name instead of rolling one'),
        terrain: z.enum(TERRAINS).optional().describe('Regions only'),
        climate: z.enum(CLIMATE_KEYS).optional().describe('Regions only: overrides the rolled climate'),
        withContents: z.boolean().optional().describe('Countries and regions: also roll what is inside (default true)'),
      }),
    },
    async ({ campaignId: id, type, parentId, name, terrain, climate, withContents = true }) => {
      const [locationTables, npc] = await Promise.all([getLocationTables(env, origin), getNpcTables(env, origin)])
      const tables = { ...locationTables, npc }
      const { result } = await change(id, (c) => {
        checkParent(c, type, parentId)
        const options = { parentId: parentId || null, terrain: type === 'region' ? terrain : undefined, climate: type === 'region' ? climate : undefined }
        const ctx = contextFor(tables, c, parentId)
        let { place, contents } = withContents ? generateWithContents(tables, type, options, ctx) : { place: generateLocation(tables, type, options, ctx), contents: [] }
        if (name?.trim()) place = { ...place, name: name.trim() }
        const next = [place, ...contents].reduce(withLocationSaved, c)
        return { campaign: next, result: { ...detail(next, place), ...(contents.length ? { alsoCreated: contents.map((p) => summary(next, p)) } : {}) } }
      })
      return result
    },
  )

  tool(
    'create_location',
    {
      write: true,
      title: 'Write a location',
      description:
        'Saves a place the DM describes, and optionally what’s inside it, in one call. Only type and name are required; leave out anything not given. Each type has its own fields (see the field descriptions). Nesting: regions go in countries, cities in regions or straight in a country, towns in regions, suburbs in cities. A country’s capital field links to the city of that name inside the country, so to describe a country with its capital, send the country with the city in contents (inside one of its regions if the DM named one: weather comes from the region a place is in).',
      inputSchema: z.object({
        campaignId,
        type: z.enum(LOCATION_TYPES),
        name: z.string().min(1),
        parentId: z.string().optional(),
        fields: fieldsSchema.optional(),
        weatherSettings: weatherSettingsSchema.optional(),
        notes: z.string().optional(),
        contents: z
          .array(
            z.object({
              ref: z.string().optional().describe('A short label for this entry, so later entries can go inside it'),
              inside: z.string().optional().describe('The ref of an earlier entry it goes inside (default: the main place)'),
              type: z.enum(LOCATION_TYPES),
              name: z.string().min(1),
              fields: fieldsSchema.optional(),
              weatherSettings: weatherSettingsSchema.optional(),
              notes: z.string().optional(),
            }),
          )
          .optional()
          .describe('Places inside this one, created with it, e.g. a country’s region and the capital city in that region'),
      }),
    },
    async ({ campaignId: id, type, name, parentId, fields, weatherSettings, notes, contents = [] }) => {
      const { result } = await change(id, (c) => {
        checkParent(c, type, parentId)
        const place = applyFields({ ...blankLocation(type, parentId || null), name: name.trim(), notes: notes || '' }, fields, weatherSettings)
        let next = withLocationSaved(c, place)
        const refs = {}
        const created = contents.map((entry, i) => {
          const parentRef = entry.inside?.trim()
          if (parentRef && !refs[parentRef]) throw new ToolError(`contents[${i}] (${entry.name}) is inside “${parentRef}”, which isn’t the ref of an earlier entry.`)
          const parent = parentRef ? refs[parentRef] : place
          checkParent(next, entry.type, parent.id)
          const child = applyFields({ ...blankLocation(entry.type, parent.id), name: entry.name.trim(), notes: entry.notes || '' }, entry.fields, entry.weatherSettings)
          if (entry.ref?.trim()) refs[entry.ref.trim()] = child
          next = withLocationSaved(next, child)
          return child
        })
        return { campaign: next, result: { ...detail(next, place), ...(created.length ? { alsoCreated: created.map((p) => summary(next, p)) } : {}), ...capitalNote(next, place) } }
      })
      return result
    },
  )

  tool(
    'update_location',
    {
      write: true,
      title: 'Edit a location',
      description: 'Changes the given fields of a place; anything left out stays. Renaming a capital city renames the country’s capital too. parentId moves it (null: top level). To add to notes, read them first with get_location and send the full text.',
      inputSchema: z.object({
        campaignId,
        locationId: z.string(),
        name: z.string().min(1).optional(),
        parentId: z.string().nullable().optional(),
        fields: fieldsSchema.optional(),
        weatherSettings: weatherSettingsSchema.optional(),
        notes: z.string().optional(),
      }),
    },
    async ({ campaignId: id, locationId, name, parentId, fields, weatherSettings, notes }) => {
      const { result } = await change(id, (c) => {
        let place = applyFields(findOrThrow(c, locationId), fields, weatherSettings)
        if (name !== undefined) place.name = name.trim()
        if (notes !== undefined) place.notes = notes
        if (parentId !== undefined) {
          if (parentId === locationId) throw new ToolError('A place can’t be inside itself.')
          let up = parentId && checkParent(c, place.type, parentId)
          while (up) {
            if (up.id === locationId) throw new ToolError('That would put the place inside something that’s inside it.')
            up = up.parentId && findPlace(c, up.parentId)
          }
          place = { ...place, parentId: parentId || null }
        }
        const next = withLocationSaved(c, place)
        return { campaign: next, result: { ...detail(next, place), ...capitalNote(next, place) } }
      })
      return result
    },
  )

  tool(
    'make_location_npc',
    {
      write: true,
      title: 'Make a ruler or leader an NPC',
      description: 'Rolls the person a location names (a country’s ruler, a city’s, town’s or suburb’s leader; see namedPeople in get_location) as a roster NPC, keeping their name, race and role, and links them. Councils and assemblies have no one to make.',
      inputSchema: z.object({ campaignId, locationId: z.string() }),
    },
    async ({ campaignId: id, locationId }) => {
      const npcTables = await getNpcTables(env, origin)
      const { result } = await change(id, (c) => {
        const place = findOrThrow(c, locationId)
        const field = PERSON_FIELDS[place.type].find((f) => personIn(place, f))
        if (!field) throw new ToolError(`${place.name} doesn’t name a person (it may be ruled by a council, or the text was rewritten).`)
        const person = personIn(place, field)
        if (person.npcId && c.npcs.some((n) => n.id === person.npcId)) throw new ToolError(`They’re already an NPC (id ${person.npcId}). Use get_npc.`)
        const npc = personToNpc(npcTables, person, place, place.type === 'country' ? 'Rules' : 'Leads', generateNpc)
        const next = withLocationSaved({ ...c, npcs: [npc, ...c.npcs] }, { ...place, people: { ...place.people, [field]: { ...person, npcId: npc.id } } })
        return { campaign: next, result: { npcId: npc.id, name: npc.name, race: npc.race, occupation: npc.occupation, statBlock: npc.statBlock } }
      })
      return result
    },
  )

  tool(
    'delete_location',
    {
      write: true,
      destructive: true,
      title: 'Delete a location',
      description: 'Deletes a place. What was inside it moves up a level, unless withContents is true (then it’s all deleted). Confirm with the DM first.',
      inputSchema: z.object({ campaignId, locationId: z.string(), withContents: z.boolean().optional() }),
    },
    async ({ campaignId: id, locationId, withContents = false }) => {
      const { result } = await change(id, (c) => ({ campaign: withLocationRemoved(c, locationId, { withContents }), result: { deleted: findOrThrow(c, locationId).name } }))
      return result
    },
  )

  tool(
    'set_party_location',
    {
      write: true,
      title: 'Move the party',
      description: 'Sets where the party is (logged in the journal as travel). The weather follows the region it’s in. null: nowhere in particular.',
      inputSchema: z.object({ campaignId, locationId: z.string().nullable() }),
    },
    async ({ campaignId: id, locationId }) => {
      const { result } = await change(id, (c) => {
        if (locationId) findOrThrow(c, locationId)
        const next = withPartyMoved(c, locationId)
        const at = locationId && findPlace(next, locationId)
        return { campaign: next, result: at ? { partyIsIn: placePath(next, at), hasWeather: !!regionOf(next, at) } : { partyIsIn: null } }
      })
      return result
    },
  )

  tool(
    'get_weather',
    {
      title: 'Read the weather',
      description:
        'Today’s weather where the party is (or in a given region): the day as a whole, when any rain or snow falls, the weather right now (it changes by the hour: temperature, sky, rain or snow, wind) and its effects at the table; optionally every hour, and the next days. Worked out from the region’s climate and the season; the same every time it’s asked unless re-rolled or set. Re-rolling or setting a day changes the whole day; its hours follow.',
      inputSchema: z.object({ campaignId, regionId: z.string().optional().describe('Default: the party’s region'), days: z.number().int().min(1).max(10).optional().describe('How many days to show, from today (default 1)'), hourly: z.boolean().optional().describe('Include every hour of each day (default false)') }),
    },
    async ({ campaignId: id, regionId, days = 1, hourly = false }) => {
      const c = await read(id)
      const region = weatherRegion(c, regionId)
      const today = Math.floor(c.calendar.now / DAY)
      const unit = c.settings.temperatureUnit || 'F'
      return { region: { id: region.id, name: region.name, climate: CLIMATES[cleanWeatherSettings(region.weather).climate].label }, days: Array.from({ length: days }, (_, i) => weatherView(c, region, today + i, unit, { hour: i === 0 ? Math.floor((c.calendar.now - today * DAY) / 60) : null, hourly })) }
    },
  )

  tool(
    'set_weather',
    {
      write: true,
      title: 'Change the weather',
      description:
        'Changes a day’s weather in the party’s region (or a given one): reroll it, set it by hand (e.g. from a table the DM rolled with real dice), or reset it to the first roll. Temperatures are in the campaign’s unit.',
      inputSchema: z.object({
        campaignId,
        regionId: z.string().optional().describe('Default: the party’s region'),
        daysFromToday: z.number().int().min(0).max(30).optional().describe('0 (default) is today'),
        action: z.enum(['reroll', 'set', 'reset']),
        high: z.number().optional().describe('For set'),
        low: z.number().optional().describe('For set'),
        sky: z.enum(SKIES).optional().describe('For set'),
        precipitation: z.enum(PRECIPITATION).optional().describe('For set'),
        wind: z.enum(WINDS).optional().describe('For set'),
      }),
    },
    async ({ campaignId: id, regionId, daysFromToday = 0, action, ...set }) => {
      const { result } = await change(id, (c) => {
        const region = weatherRegion(c, regionId)
        const day = Math.floor(c.calendar.now / DAY) + daysFromToday
        const unit = c.settings.temperatureUnit || 'F'
        let next
        if (action === 'reroll') next = withWeatherRerolled(c, region.id, day)
        else if (action === 'reset') next = withWeatherSet(c, region.id, day, null)
        else {
          const current = weatherOn(c, region, day)
          const toF = (v) => (unit === 'C' ? Math.round((v * 9) / 5 + 32) : Math.round(v))
          const record = {
            high: set.high !== undefined ? toF(set.high) : current.high,
            low: set.low !== undefined ? toF(set.low) : current.low,
            sky: set.sky || current.sky,
            precipitation: set.precipitation || current.precipitation,
            wind: set.wind || current.wind,
          }
          if (record.low > record.high) throw new ToolError('The low is above the high.')
          next = withWeatherSet(c, region.id, day, record)
        }
        return { campaign: next, result: weatherView(next, region, day, unit) }
      })
      return result
    },
  )
}
