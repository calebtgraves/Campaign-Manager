/**
 * Locations: countries, regions, cities and towns, and suburbs (a city's outlying
 * neighbourhoods). Regions sit in countries; cities in regions or straight in a country;
 * towns in regions; suburbs in cities. Any of them can also stand alone, at the top level.
 * Table-driven generator like the NPC one (location-tables.json): every field can be
 * edited, locked or re-rolled. Shared by the Locations page and the MCP tools.
 *
 * Rolls fit each other. Table entries carry conditions (see the tables' description):
 * a country's government decides who rules it, what its name looks like and which
 * cultures, faiths, troubles and secrets make sense; a region's terrain decides its
 * landmarks, people and climate, inside the country's climate band; a city or town
 * follows its region's terrain and coast and its country's government. Re-rolling or
 * changing one field re-rolls the unlocked fields that no longer fit (`reconcile`).
 *
 * The tables passed around (`t`) are location-tables.json plus `t.npc`, the NPC
 * tables, used for the names of rulers and leaders (so they can become roster NPCs).
 *
 * campaign.locations = { places: [...], partyAt: placeId | null, weather: { ... } }
 * (weather: the DM's re-rolled and hand-set days, see lib/weather.js).
 */
import { generateName } from './npc'
import { CLIMATE_KEYS, ELEVATION_KEYS } from './weather'
import { pick, randInt, uid, weightedPick } from './util'

export const LOCATION_TYPES = ['country', 'region', 'city', 'town', 'suburb']
export const TYPE_LABELS = { country: 'Country', region: 'Region', city: 'City', town: 'Town', suburb: 'Suburb' }

/** What each type can sit inside. */
export const PARENT_TYPES = { country: [], region: ['country'], city: ['region', 'country'], town: ['region'], suburb: ['city'] }
/** What each type can hold. */
export const CHILD_TYPES = { country: ['region', 'city'], region: ['city', 'town'], city: ['suburb'], town: [], suburb: [] }

/**
 * Fields on each type's card: [field, label, kind]. kind: text (one line), long
 * (paragraph), number. `name` comes first on every type.
 */
export const LOCATION_FIELDS = {
  country: [
    ['name', 'Name', 'text'],
    ['government', 'Government', 'text'],
    ['ruler', 'Ruled by', 'text'],
    ['capital', 'Capital', 'text'],
    ['population', 'Population', 'text'],
    ['exports', 'Known for exporting', 'text'],
    ['culture', 'People and culture', 'long'],
    ['religion', 'Religion', 'long'],
    ['tension', 'Current trouble', 'long'],
    ['secret', 'Secret', 'long'],
  ],
  region: [
    ['name', 'Name', 'text'],
    ['terrain', 'Terrain', 'text'],
    ['people', 'Who lives here', 'long'],
    ['landmarks', 'Landmarks', 'long'],
    ['dangers', 'Dangers', 'long'],
    ['resources', 'Resources', 'text'],
    ['tension', 'Current trouble', 'long'],
    ['secret', 'Secret', 'long'],
  ],
  city: [
    ['name', 'Name', 'text'],
    ['population', 'Population', 'number'],
    ['government', 'Ruled by', 'text'],
    ['knownFor', 'Known for', 'text'],
    ['tavern', 'Inn or tavern', 'text'],
    ['defenses', 'Defenses', 'text'],
    ['districts', 'Districts', 'long'],
    ['landmarks', 'Landmarks', 'long'],
    ['tension', 'Current trouble', 'long'],
    ['secret', 'Secret', 'long'],
  ],
  town: [
    ['name', 'Name', 'text'],
    ['population', 'Population', 'number'],
    ['government', 'Led by', 'text'],
    ['knownFor', 'Known for', 'text'],
    ['tavern', 'Inn or tavern', 'text'],
    ['landmarks', 'Landmarks', 'long'],
    ['tension', 'Current trouble', 'long'],
    ['secret', 'Secret', 'long'],
  ],  suburb: [
    ['name', 'Name', 'text'],
    ['population', 'Population', 'number'],
    ['government', 'Led by', 'text'],
    ['knownFor', 'Known for', 'text'],
    ['tavern', 'Inn or tavern', 'text'],
    ['landmarks', 'Landmarks', 'long'],
    ['tension', 'Current trouble', 'long'],
    ['secret', 'Secret', 'long'],
  ],
}

/** Fields that name a person (who can be made into a roster NPC): field -> true. */
export const PERSON_FIELDS = { country: ['ruler'], region: [], city: ['government'], town: ['government'], suburb: ['government'] }

/** Fields that roll as part of the weather settings (regions only), locked together as "weather". */
export const WEATHER_LOCK = 'weather'

const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1)
const fill = (form, values) => form.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? '')
/** Joins name pieces and smooths the seams: no doubled vowels, at most two vowels in a row. */
const joinName = (...parts) =>
  cap(
    parts
      .join('')
      .toLowerCase()
      .replace(/([aeiou])\1+/g, '$1')
      .replace(/([aeiou]{2})[aeiou]+/g, '$1'),
  )

/* ---------- fitting rolls together ---------- */

const textOf = (entry) => (typeof entry === 'string' ? entry : entry.text)
const any = (list, values) => list.some((x) => values.includes(x))

/**
 * Whether a table entry fits the context: { gov: [tags], terrain, coastal, band }.
 * Unknown context (e.g. a town with no region) doesn't rule anything out.
 */
export function fits(entry, ctx = {}) {
  if (typeof entry === 'string') return true
  const gov = ctx.gov || null
  if (entry.gov && gov && !any(entry.gov, gov)) return false
  if (entry.gov && !gov) return false // e.g. "the ruler's palace" needs a ruler
  if (entry.notGov && gov && any(entry.notGov, gov)) return false
  if (entry.terrain && ctx.terrain && !entry.terrain.includes(ctx.terrain)) return false
  if (entry.notTerrain && ctx.terrain && entry.notTerrain.includes(ctx.terrain)) return false
  if (entry.coastal && !ctx.coastal) return false
  if (entry.band && ctx.band && !entry.band.includes(ctx.band)) return false
  if (entry.notBand && ctx.band && entry.notBand.includes(ctx.band)) return false
  return true
}

/** A random entry that fits, favouring ones the government prefers. */
function choose(list, ctx = {}) {
  const pool = list.filter((e) => fits(e, ctx))
  const from = pool.length ? pool : list.filter((e) => typeof e === 'string' || (!e.gov && !e.coastal))
  const weights = {}
  from.forEach((e, i) => (weights[i] = typeof e !== 'string' && e.prefer && ctx.gov && any(e.prefer, ctx.gov) ? 4 : 1))
  return from[Number(weightedPick(weights) ?? 0)] ?? pick(list)
}
const chooseText = (list, ctx) => textOf(choose(list, ctx))

/** Several different fitting entries. */
function chooseSome(list, ctx, n) {
  const out = []
  let pool = list.filter((e) => fits(e, ctx))
  while (out.length < n && pool.length) {
    const e = choose(pool, ctx)
    out.push(textOf(e))
    pool = pool.filter((x) => x !== e)
  }
  return out
}

/* ---------- names ---------- */

function stem(t) {
  return pick(t.names.prefixes) + pick(t.names.middles)
}

export const governmentOf = (t, name) => t.governments.find((g) => g.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null

/** A country's name in a form that suits its government ("The Holy See of …" only for theocracies). */
function countryName(t, gov, base = joinName(stem(t), pick(t.names.countrySuffixes))) {
  const forms = gov?.forms || ['{name}']
  return { name: fill(pick(forms), { name: base }), nameBase: base }
}

function regionName(t, terrain, ctx) {
  const features = t.names.regionFeatures[terrain] || t.names.regionFeatures.plains
  const name = joinName(stem(t), pick(t.names.regionStems))
  return fill(pick(t.names.regionForms), { adj: chooseText(t.names.regionAdjectives, { ...ctx, terrain }), feature: pick(features), name })
}

/**
 * Built from pieces, never picked whole: a word compound ("Ash" + "ford"), syllables with
 * a place ending ("Cor" + "en" + "ford"), or syllables with a soft ending ("Val" + "mora").
 * Pieces fit the place: no "-port" inland, no "Frost-" in the hot south.
 */
export function settlementName(t, type = 'city', ctx = {}) {
  const r = Math.random()
  const first = () => chooseText(t.names.settlementFirst, ctx)
  const last = () => chooseText(t.names.settlementLast, ctx)
  const base = r < 0.5 ? first() + last() : r < 0.8 ? joinName(stem(t), last()) : joinName(stem(t), pick(t.names.settlementEndings))
  return type === 'town' ? base + chooseText(t.names.townSuffixes, ctx) : base
}

/** A suburb's name, from pieces: "East" + "gate", "Low" + "market", or a word + "side". */
export function suburbName(t, ctx = {}) {
  return Math.random() < 0.7 ? pick(t.names.suburbFirst) + pick(t.names.suburbLast) : chooseText(t.names.settlementFirst, ctx) + pick(t.names.suburbLast)
}

/* ---------- people ---------- */

const RACE_LABELS = { 'half-elf': 'Half-Elf', 'half-orc': 'Half-Orc' }
export const raceLabel = (key) => RACE_LABELS[key] || cap(key || '')

/**
 * Rolls who rules: an entry from a rulers list. Returns { text, person } where person
 * is null for a council or assembly, or { name, gender, raceKey, title, occupation, group, statBlock }.
 */
function rollRuler(t, list, ctx) {
  const entry = choose(list, ctx)
  if (!entry.text.includes('{name}')) return { text: entry.text, person: null }
  const gender = entry.female ? 'female' : entry.male ? 'male' : Math.random() < 0.5 ? 'male' : 'female'
  let raceKey = entry.race
  let name
  if (t.npc) {
    if (!raceKey) {
      const weights = {}
      for (const [key, race] of Object.entries(t.npc.races)) weights[key] = race.weight
      raceKey = weightedPick(weights) || 'human'
    }
    name = generateName(t.npc, raceKey, gender)
  } else {
    name = joinName(stem(t), pick(['a', 'is', 'en', 'ric', 'wyn', 'ra', 'ius', 'eth', 'ara', 'on']))
  }
  const title = entry.titles?.[gender] || ''
  return {
    text: fill(entry.text, { title, name }).replace(/^\s+/, ''),
    person: { name, gender, raceKey: raceKey || null, title, occupation: entry.occupation?.[gender] || (typeof entry.occupation === 'string' && entry.occupation) || 'Ruler', group: entry.group || null, statBlock: entry.statBlock || 'noble' },
  }
}

/** The person a field names, if the field still names them (the DM may have rewritten it). */
export function personIn(place, field) {
  const person = place.people?.[field]
  return person && String(place[field] || '').includes(person.name) ? person : null
}

/* ---------- the place tree ---------- */

export const findPlace = (campaign, id) => campaign.locations.places.find((p) => p.id === id) || null

/** The place and everything it sits inside, innermost first. */
export function ancestry(campaign, place) {
  const chain = []
  const seen = new Set()
  let current = place
  while (current && !seen.has(current.id)) {
    chain.push(current)
    seen.add(current.id)
    current = current.parentId ? findPlace(campaign, current.parentId) : null
  }
  return chain
}

/** The region a place is in (or is): its weather comes from here. */
export const regionOf = (campaign, place) => ancestry(campaign, place).find((p) => p.type === 'region') || null

/** "Thornwick, the Grey Marches, Valoria" */
export const placePath = (campaign, place) =>
  ancestry(campaign, place)
    .map((p) => p.name || `Unnamed ${p.type}`)
    .join(', ')

export const childrenOf = (campaign, id) => campaign.locations.places.filter((p) => (p.parentId || null) === (id || null))

/** Everything inside a place, at any depth. */
/**
 * The city a country's Capital field names, among `places` (its saved contents, or its
 * draft contents before it's saved). Null when the capital isn't one of them.
 */
export function capitalCity(country, places) {
  const name = String(country.capital || '').trim().toLowerCase()
  if (!name) return null
  return places.find((p) => p?.type === 'city' && String(p.name || '').trim().toLowerCase() === name) || null
}

export function descendantIds(campaign, id) {
  const out = []
  const walk = (parent) => {
    for (const child of childrenOf(campaign, parent)) {
      if (out.includes(child.id)) continue
      out.push(child.id)
      walk(child.id)
    }
  }
  walk(id)
  return out
}

/** Short line for lists: "City of 12,400 · known for its canals". */
/** A region's climate, as its one-line summary shows it. */
const CLIMATE_SHORT = {
  polar: 'polar climate',
  subarctic: 'subarctic climate',
  temperate: 'temperate climate',
  mediterranean: 'warm, dry summers',
  steppe: 'semi-arid climate',
  desert: 'desert climate',
  savanna: 'tropical, wet & dry seasons',
  tropical: 'tropical, wet all year',
  underground: 'underground, no weather',
}

export function placeTagline(place) {
  const bits = [TYPE_LABELS[place.type]]
  if (place.type === 'region' && place.terrain) bits[0] = `${cap(place.terrain)} region`
  if (['city', 'town', 'suburb'].includes(place.type) && place.population) bits[0] = `${place.capital ? 'Capital city' : TYPE_LABELS[place.type]} of ${Number(place.population).toLocaleString()}`
  if (place.type === 'region' && CLIMATE_SHORT[place.weather?.climate]) bits.push(CLIMATE_SHORT[place.weather.climate])
  if (place.type === 'country' && place.government) bits.push(place.government.toLowerCase())
  if (place.knownFor) bits.push(`known for ${place.knownFor}`)
  return bits.join(' · ')
}

/**
 * What rolls for a place have to fit: its country's government tags and climate band,
 * its region's terrain and coast. `place` itself counts (a country's own government,
 * a region's own terrain). Also the city names and resources inside a country, for its
 * capital and exports.
 */
export function contextOf(t, chain, inside = []) {
  const ctx = {}
  for (const p of chain) {
    if (p.type === 'country') {
      ctx.gov ??= governmentOf(t, p.government)?.tags || null
      ctx.band ??= p.climateBand || null
      ctx.ruler ??= p.ruler || null
    }
    if (p.type === 'region') {
      ctx.terrain ??= p.terrain || null
      ctx.coastal ??= p.terrain === 'coast' || !!p.weather?.coastal
      ctx.climate ??= p.weather?.climate || null
    }
  }
  ctx.cityNames = inside.filter((p) => p.type === 'city').map((p) => p.name)
  ctx.resources = inside.filter((p) => p.type === 'region').flatMap((p) => String(p.resources || '').split(/;\s*/))
  // A country is coastal if any of its regions is.
  if (ctx.coastal === undefined && inside.some((p) => p.type === 'region')) ctx.coastal = inside.some((p) => p.type === 'region' && (p.terrain === 'coast' || p.weather?.coastal))
  return ctx
}

/** The context for a place in a campaign (with its ancestors, and what's inside it). */
export function placeContext(t, campaign, place) {
  const chain = [place, ...(place.parentId ? ancestry(campaign, findPlace(campaign, place.parentId) || { id: '?' }).filter((p) => p.id !== '?') : [])]
  const inside = [...descendantIds(campaign, place.id).map((id) => findPlace(campaign, id)), ...(place.draftContents || [])]
  return contextOf(t, chain, inside)
}

/* ---------- rolling ---------- */

const weighted = (weights, fallback) => (weights ? weightedPick(weights) : null) || fallback

/** Terrains that can occur in a climate band. */
function terrainsFor(t, band) {
  const climates = t.climateBands[band]?.climates
  if (!climates) return t.terrains
  return t.terrains.filter((terrain) => Object.keys(t.terrainClimates[terrain] || {}).some((c) => climates.includes(c) || c === 'underground'))
}

/** A region's weather settings, rolled to fit its terrain (and the country's climate band). */
export function rollWeatherSettings(t, terrain, band) {
  const all = t.terrainClimates[terrain] || { temperate: 1 }
  const allowed = t.climateBands[band]?.climates
  const inBand = allowed ? Object.fromEntries(Object.entries(all).filter(([c]) => allowed.includes(c) || c === 'underground')) : all
  const climate = weighted(Object.keys(inBand).length ? inBand : all, 'temperate')
  const elevation = weighted(t.terrainElevations[terrain], Math.random() < 0.8 ? 'lowland' : 'highland')
  return { climate, elevation, coastal: terrain === 'coast' || (!['desert', 'underground', 'mountains'].includes(terrain) && Math.random() < 0.15), hemisphere: 'north' }
}

const byTerrain = (table, terrain, n = 2) => {
  const pool = [...(table[terrain] || []), ...(table.any || [])]
  const out = []
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
  return out
}
const sentence = (items) => cap(items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join('')) + '.'

/** Which table each plain field rolls from, so `reconcile` can check it still fits. */
const FIELD_TABLES = {
  'country:culture': 'cultures',
  'country:religion': 'religions',
  'country:tension': 'countryTensions',
  'country:secret': 'countrySecrets',
  'region:people': 'regionPeople',
  'region:tension': 'regionTensions',
  'region:secret': 'regionSecrets',
  'city:knownFor': 'cityKnownFor',
  'town:knownFor': 'townKnownFor',
  'suburb:knownFor': 'suburbKnownFor',
  'city:defenses': 'defenses',
  'city:tension': 'settlementTensions',
  'town:tension': 'settlementTensions',
  'suburb:tension': 'settlementTensions',
  'city:secret': 'settlementSecrets',
  'town:secret': 'settlementSecrets',
  'suburb:secret': 'settlementSecrets',
}

const withPerson = (place, field, rolled) => ({ [field]: rolled.text, people: { ...(place.people || {}), [field]: rolled.person } })

/**
 * Rolls one field of `place`, fitting `ctx` (see contextOf: the government, terrain and
 * so on of the place and what it's in). Returns the fields to change.
 */
export function rollLocationField(field, place, t, ctx = {}) {
  const key = `${place.type}:${field}`
  if (FIELD_TABLES[key]) {
    const value = chooseText(t[FIELD_TABLES[key]], ctx)
    return { [field]: key === 'region:people' ? `${cap(value)}.` : value }
  }
  const terrain = ctx.terrain || 'plains'
  switch (key) {
    case 'country:name':
      return countryName(t, governmentOf(t, place.government))
    case 'region:name':
      return { name: regionName(t, terrain, ctx) }
    case 'city:name':
    case 'town:name':
      return { name: settlementName(t, place.type, ctx) }
    case 'suburb:name':
      return { name: suburbName(t, ctx) }
    case 'country:government':
      return { government: pick(t.governments).name }
    case 'country:ruler':
      return withPerson(place, 'ruler', rollRuler(t, governmentOf(t, place.government)?.rulers || [{ text: 'A council of elders' }], ctx))
    case 'country:capital':
      return { capital: ctx.cityNames?.length ? pick(ctx.cityNames) : settlementName(t, 'city', ctx) }
    case 'country:population':
      return { population: pick(t.countryPopulations) }
    case 'country:exports': {
      // Goods only: "a silver mine" exports silver; a harbour or a spring isn't a trade good.
      const own = [...new Set((ctx.resources || []).map((r) => r.trim().replace(/^a (\w+) mine$/, '$1')).filter((r) => r && !/harbour|spring|rumoured/.test(r)))]
      const pool = own.length >= 2 ? own : [...own, ...t.exportsFallback]
      const two = []
      while (two.length < 2 && pool.length) two.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
      return { exports: two.join(two.some((x) => x.includes(' and ')) ? ', ' : ' and ') }
    }
    case 'region:terrain': {
      const options = terrainsFor(t, ctx.band).filter((x) => x !== 'underground' || Math.random() < 0.3)
      return { terrain: pick(options.length ? options : t.terrains) }
    }
    case 'region:landmarks':
      return { landmarks: sentence(byTerrain(t.regionLandmarks, terrain)) }
    case 'region:dangers':
      return { dangers: sentence(byTerrain(t.regionDangers, terrain)) }
    case 'region:resources':
      return { resources: byTerrain(t.regionResources, terrain).join('; ') }
    case 'city:population':
    case 'town:population':
    case 'suburb:population': {
      const [min, max] = place.type === 'suburb' ? t.suburbPopulation : place.type === 'town' ? t.townPopulation : place.capital ? t.capitalPopulation : t.cityPopulation
      const step = place.type === 'city' ? 100 : 50
      // Smaller places are commoner: the lower of two rolls.
      const n = Math.min(randInt(min, max), randInt(min, max))
      return { population: Math.round(n / step) * step }
    }
    case 'city:government':
      if (place.capital && ctx.ruler) {
        const who = /^(A|An|The) /.test(ctx.ruler) ? ctx.ruler.charAt(0).toLowerCase() + ctx.ruler.slice(1) : ctx.ruler
        return { government: `The country’s own rulers: ${who}`, people: { ...(place.people || {}), government: null } }
      }
      return withPerson(place, 'government', rollRuler(t, t.cityRulers, ctx))
    case 'town:government':
      return withPerson(place, 'government', rollRuler(t, t.townRulers, ctx))
    case 'suburb:government':
      return withPerson(place, 'government', rollRuler(t, t.suburbRulers, ctx))
    case 'city:tavern':
    case 'town:tavern':
    case 'suburb:tavern':
      return { tavern: `The ${chooseText(t.tavernFirst, ctx)} ${chooseText(t.tavernSecond, ctx)}` }
    case 'city:districts':
      return { districts: sentence(chooseSome(t.districts, ctx, 3)) }
    case 'city:landmarks':
      return { landmarks: sentence(chooseSome(t.cityLandmarks, ctx, 3)) }
    case 'town:landmarks':
      return { landmarks: sentence(chooseSome(t.townLandmarks, ctx, 2)) }
    case 'suburb:landmarks':
      return { landmarks: sentence(chooseSome(t.suburbLandmarks || t.townLandmarks, ctx, 2)) }
    default:
      return {}
  }
}

/**
 * After a change, re-rolls the unlocked fields that no longer fit: a new government
 * brings its own ruler and name form, and culture, faith, troubles and secrets that
 * suit it; a new terrain brings its own landmarks, people and climate. Fields the DM
 * wrote (not from the tables) are left alone. `changed`: the fields just changed.
 */
export function reconcile(place, t, ctx, locked = new Set(), changed = []) {
  let next = place
  const free = (f) => !locked.has(f)
  if (place.type === 'country' && changed.includes('government')) {
    const gov = governmentOf(t, next.government)
    if (free('ruler')) next = { ...next, ...rollLocationField('ruler', next, t, ctx) }
    // Keep the country's own name, in its new government's form.
    if (free('name') && next.nameBase && t.governments.some((g) => g.forms.some((f) => fill(f, { name: next.nameBase }) === next.name))) next = { ...next, ...countryName(t, gov, next.nameBase) }
  }
  if (place.type === 'region' && changed.includes('terrain')) {
    for (const f of ['name', 'landmarks', 'dangers', 'resources']) if (free(f)) next = { ...next, ...rollLocationField(f, next, t, ctx) }
    if (free(WEATHER_LOCK)) next = { ...next, weather: rollWeatherSettings(t, next.terrain, ctx.band) }
  }
  for (const [key, table] of Object.entries(FIELD_TABLES)) {
    const [type, field] = key.split(':')
    if (type !== place.type || !free(field)) continue
    const value = String(next[field] || '').replace(/\.$/, '').toLowerCase()
    const entry = t[table].find((e) => textOf(e).replace(/\.$/, '').toLowerCase() === value)
    if (entry && !fits(entry, ctx)) next = { ...next, ...rollLocationField(field, next, t, ctx) }
  }
  // Who leads a city, town or suburb: a capital follows the country's rulers; others must suit its government.
  const rulers = { city: t.cityRulers, town: t.townRulers, suburb: t.suburbRulers }[place.type]
  if (rulers && free('government')) {
    const text = String(next.government || '')
    if (next.capital && ctx.ruler) {
      if (!text.toLowerCase().includes(ctx.ruler.toLowerCase())) next = { ...next, ...rollLocationField('government', next, t, ctx) }
    } else {
      const entry = rulerEntry(rulers, text)
      if (entry && !fits(entry, ctx)) next = { ...next, ...rollLocationField('government', next, t, ctx) }
    }
  }
  return next
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The rulers-table entry a text was rolled from (the most specific one that matches), if any. */
function rulerEntry(list, text) {
  // {title} matches only the entry's own titles (its male and female forms), {name} anything.
  const pattern = (e) => {
    const titles = e.titles ? `(?:${Object.values(e.titles).map(escapeRegExp).join('|')})` : '.+'
    return e.text.split(/(\{(?:title|name)\})/).map((part) => (part === '{title}' ? titles : part === '{name}' ? '.+' : escapeRegExp(part))).join('')
  }
  const matches = list.filter((e) => new RegExp(`^${pattern(e)}$`).test(text))
  return matches.sort((a, b) => b.text.replace(/\{\w+\}/g, '').length - a.text.replace(/\{\w+\}/g, '').length)[0] || null
}

/**
 * Rolls a whole place of `type`. Locked fields are kept from `previous`.
 * ctx: what it has to fit (contextOf). Options: { parentId, terrain, climate, band }.
 */
export function generateLocation(t, type, { parentId = null, terrain: wantTerrain, climate, band } = {}, ctx = {}, previous = null, locked = new Set()) {
  let place = { id: uid(), type, parentId, createdAt: Date.now(), notes: '' }
  if (previous) {
    place = { ...place, parentId: previous.parentId ?? parentId, notes: previous.notes || '', capital: previous.capital }
    for (const field of locked) if (field in previous) place[field] = previous[field]
    if (locked.has('name') && previous.nameBase) place.nameBase = previous.nameBase
    for (const field of PERSON_FIELDS[type]) if (locked.has(field) && previous.people?.[field]) place.people = { ...(place.people || {}), [field]: previous.people[field] }
  }
  let own = { ...ctx }
  if (type === 'country') {
    place.climateBand = previous?.climateBand && locked.has('name') ? previous.climateBand : band || pick(Object.keys(t.climateBands))
    own.band = place.climateBand
  }
  // What the rest depends on goes first: a country's government, a region's terrain.
  const fields = LOCATION_FIELDS[type].map(([f]) => f)
  const first = { country: ['government'], region: ['terrain'] }[type] || []
  const order = [...first, ...fields.filter((f) => !first.includes(f))]
  for (const field of order) {
    if (previous && locked.has(field)) continue
    if (type === 'region' && field === 'terrain' && wantTerrain) place.terrain = wantTerrain
    else place = { ...place, ...rollLocationField(field, place, t, own) }
    if (field === 'government' && type === 'country') own = { ...own, gov: governmentOf(t, place.government)?.tags || null }
    if (field === 'terrain') own = { ...own, terrain: place.terrain, coastal: place.terrain === 'coast' }
  }
  if (type === 'region') {
    place.weather = previous && locked.has(WEATHER_LOCK) ? previous.weather : rollWeatherSettings(t, place.terrain, own.band)
    if (climate && CLIMATE_KEYS.includes(climate)) place.weather = { ...place.weather, climate }
    // A coastal climate means a coastal region: re-roll anything that assumed otherwise.
    if (place.weather.coastal && !own.coastal) place = reconcile(place, t, { ...own, coastal: true }, locked)
  }
  return place
}

/**
 * Rolls a place together with what's inside it: a country gets 2–4 regions, each with
 * its cities and towns; a region gets a city or two and some towns. The country's
 * capital is one of its own cities, and its exports come from its regions. Returns
 * { place, contents } (contents in the order they nest, each with its parentId set).
 */
export function generateWithContents(t, type, options = {}, ctx = {}, previous = null, locked = new Set()) {
  let place = generateLocation(t, type, options, ctx, previous, locked)
  if (type !== 'country' && type !== 'region') return { place, contents: [] }
  const contents = []
  const own = contextOf(t, [place], [])
  const fullCtx = { ...ctx, ...Object.fromEntries(Object.entries(own).filter(([, v]) => v !== null && v !== undefined)) }

  const settle = (region, regionCtx, { cities, towns }) => {
    for (let i = 0; i < cities; i++) contents.push(generateLocation(t, 'city', { parentId: region.id }, regionCtx))
    for (let i = 0; i < towns; i++) contents.push(generateLocation(t, 'town', { parentId: region.id }, regionCtx))
  }

  if (type === 'region') {
    settle(place, { ...ctx, ...contextOf(t, [place], []) }, { cities: randInt(0, 1) + (Math.random() < 0.3 ? 1 : 0), towns: randInt(1, 3) })
    return { place, contents }
  }

  const regionCount = randInt(2, 4)
  for (let i = 0; i < regionCount; i++) {
    const region = generateLocation(t, 'region', { parentId: place.id }, { gov: fullCtx.gov, band: place.climateBand })
    contents.push(region)
    settle(region, { ...contextOf(t, [region], []), gov: fullCtx.gov, band: place.climateBand }, { cities: i === 0 ? randInt(1, 2) : randInt(0, 1), towns: randInt(1, 3) })
  }
  // The capital: one of its own cities, bigger than the rest, ruled by the country's rulers.
  const cities = contents.filter((p) => p.type === 'city')
  if (cities.length) {
    const capital = cities[0]
    const capRegion = contents.find((p) => p.id === capital.parentId)
    const capCtx = { ...contextOf(t, [capRegion], []), gov: fullCtx.gov, ruler: place.ruler }
    let updated = { ...capital, capital: true }
    updated = { ...updated, ...rollLocationField('population', updated, t, capCtx), ...rollLocationField('government', updated, t, capCtx) }
    contents[contents.indexOf(capital)] = updated
    if (!locked.has('capital')) place = { ...place, capital: updated.name }
  }
  if (!locked.has('exports')) place = { ...place, ...rollLocationField('exports', place, t, contextOf(t, [place], contents)) }
  // Now that it has regions, re-check what depends on them (e.g. a port culture needs a coast).
  place = reconcile(place, t, contextOf(t, [place], contents), locked)
  return { place, contents }
}

/** An empty place to fill in by hand. */
export function blankLocation(type, parentId = null) {
  const place = { id: uid(), type, parentId, createdAt: Date.now(), notes: '', manual: true }
  for (const [field] of LOCATION_FIELDS[type]) place[field] = ''
  if (type === 'region') place.weather = { climate: 'temperate', elevation: 'lowland', coastal: false, hemisphere: 'north' }
  return place
}

/** Checks a region's weather settings (from the MCP or an import). */
export function cleanWeatherSettings(w = {}) {
  return {
    climate: CLIMATE_KEYS.includes(w.climate) ? w.climate : 'temperate',
    elevation: ELEVATION_KEYS.includes(w.elevation) ? w.elevation : 'lowland',
    coastal: !!w.coastal,
    hemisphere: w.hemisphere === 'south' ? 'south' : 'north',
  }
}

/** What a new place under `parentId` has to fit. */
export function contextFor(t, campaign, parentId) {
  const parent = parentId ? findPlace(campaign, parentId) : null
  return parent ? contextOf(t, ancestry(campaign, parent)) : {}
}

/** Whether `type` may sit inside `parent` (null: at the top level, always allowed). */
export const canNest = (type, parent) => !parent || PARENT_TYPES[type].includes(parent.type)

/**
 * A roster NPC for a person a place names (a ruler or leader), rolled from the NPC tables
 * with their name, race and gender kept. `npcTables`: npc-tables.json.
 */
export function personToNpc(npcTables, person, place, fieldLabel, generateNpc) {
  const job = npcTables.occupations.find((o) => o.name.toLowerCase() === String(person.occupation || '').toLowerCase())
  const npc = generateNpc(npcTables, { race: person.raceKey || 'any', gender: person.gender, group: person.group || 'any' })
  return {
    ...npc,
    name: [person.title, person.name].filter(Boolean).join(' '),
    gender: person.gender,
    ...(person.raceKey ? { raceKey: person.raceKey, race: raceLabel(person.raceKey) } : {}),
    occupation: job?.name || person.occupation,
    occupationGroup: job?.group || person.group || npc.occupationGroup,
    statBlock: person.statBlock || job?.statBlock || npc.statBlock,
    notes: `${fieldLabel} ${place.name}.`,
    savedAt: Date.now(),
  }
}
