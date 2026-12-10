/**
 * Daily weather, worked out from the climate of the region the party is in and the
 * time of year. Shared by the app and the Worker's MCP tools.
 *
 * Weather isn't stored day by day: each day's weather is rolled from a seed made of
 * the campaign, the region and the day, so the app and the MCP server always agree,
 * and jumping the clock ahead needs no bookkeeping. Each day follows on from the day
 * before (a cold snap or a wet spell lasts a few days), so a day is worked out by
 * rolling the few days before it too. The DM can re-roll a day (stored as a new
 * seed) or type its weather in (stored as is) — see `locations.weather`.
 */
import { daysPerYear } from './calendar'
import { clamp } from './util'

/** Climates a region can have: average daily highs (°F) in deep winter and high summer, and how wet it is. */
export const CLIMATES = {
  polar: { label: 'Polar', winter: -10, summer: 40, swing: 12, wet: [0.25, 0.3], snowAbove: 0 },
  subarctic: { label: 'Subarctic', winter: 8, summer: 65, swing: 18, wet: [0.3, 0.35] },
  temperate: { label: 'Temperate', winter: 38, summer: 80, swing: 18, wet: [0.35, 0.3] },
  mediterranean: { label: 'Warm & dry summers', winter: 56, summer: 88, swing: 20, wet: [0.35, 0.05] },
  steppe: { label: 'Semi-arid (steppe)', winter: 35, summer: 88, swing: 26, wet: [0.15, 0.15] },
  desert: { label: 'Desert', winter: 65, summer: 105, swing: 32, wet: [0.06, 0.03] },
  savanna: { label: 'Tropical, wet & dry seasons', winter: 85, summer: 90, swing: 18, wet: [0.08, 0.55] },
  tropical: { label: 'Tropical, wet all year', winter: 86, summer: 89, swing: 14, wet: [0.55, 0.6] },
  underground: { label: 'Underground (no weather, a steady temperature)', winter: 55, summer: 55, swing: 0, wet: [0, 0] },
}
export const CLIMATE_KEYS = Object.keys(CLIMATES)

/** Height above the lowlands: cooler, windier, snowier. */
export const ELEVATIONS = { lowland: { label: 'Lowland', cool: 0 }, highland: { label: 'Highland', cool: 10 }, mountain: { label: 'High mountains', cool: 25 } }
export const ELEVATION_KEYS = Object.keys(ELEVATIONS)

export const SKIES = ['clear', 'partly cloudy', 'overcast', 'fog']
export const PRECIPITATION = ['none', 'drizzle', 'rain', 'heavy rain', 'thunderstorm', 'sleet', 'snow', 'heavy snow', 'blizzard']
export const WINDS = ['calm', 'breezy', 'strong winds', 'gale']

const DEFAULT_WEATHER_SETTINGS = { climate: 'temperate', elevation: 'lowland', coastal: false, hemisphere: 'north' }

/** A region's weather settings, filled in. */
export function weatherSettings(region) {
  return { ...DEFAULT_WEATHER_SETTINGS, ...(region?.weather || {}) }
}

/* ---------- seeded randomness ---------- */

function hash(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

/** mulberry32: a small, fast seeded random number generator. */
function seeded(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Roughly bell-shaped: the average of three rolls, from -1 to 1. */
const bell = (rand) => (rand() + rand() + rand()) / 1.5 - 1

/* ---------- seasons ---------- */

/** Day of the year (0-based) a month and day fall on, both clamped to the calendar. */
function dayOfYear(config, month, day) {
  const months = config.months
  const m = Math.min(Math.max(0, Math.round(Number(month) || 0)), months.length - 1)
  const d = Math.min(Math.max(1, Math.round(Number(day) || 1)), Number(months[m]?.days) || 1)
  return months.slice(0, m).reduce((sum, x) => sum + Number(x.days || 0), 0) + d - 1
}

/**
 * Where the coldest day falls, as a fraction of the year (northern hemisphere): the
 * calendar's `coldest` { month, day } (month 0-based) if the DM set one, otherwise
 * about three weeks into the year, as with January.
 */
export function coldestFraction(config) {
  if (!config.coldest) return 0.055
  return dayOfYear(config, config.coldest.month, config.coldest.day) / daysPerYear(config)
}

/**
 * Where a day is in the year's cycle: 0 on the coldest day, 0.5 on the warmest half a year
 * later, warming in between. The southern hemisphere is half a year off.
 */
export function yearPhase(day, calendarConfig, hemisphere = 'north') {
  const year = daysPerYear(calendarConfig)
  const fraction = (((day % year) + year) % year) / year
  const phase = fraction - coldestFraction(calendarConfig) + (hemisphere === 'south' ? 0.5 : 0)
  return ((phase % 1) + 1) % 1
}

/** How far into summer a day is: 0 in deep winter, 1 in high summer. */
export function summerness(day, calendarConfig, hemisphere = 'north') {
  return (1 - Math.cos(2 * Math.PI * yearPhase(day, calendarConfig, hemisphere))) / 2
}

/** The season's name; `phase` (yearPhase) tells spring (warming) from autumn (cooling). */
export function seasonName(s, climate, phase = 0.25) {
  if (climate === 'tropical' || climate === 'savanna') return s > 0.5 ? 'wet season' : 'dry season'
  if (s > 0.8) return 'summer'
  if (s < 0.2) return 'winter'
  return phase < 0.5 ? 'spring' : 'autumn'
}

/* ---------- one day ---------- */

/** The usual high for this day of the year, before anything unusual. */
function normalHigh(settings, s) {
  const climate = CLIMATES[settings.climate] || CLIMATES.temperate
  let winter = climate.winter
  let summer = climate.summer
  if (settings.coastal) {
    // The sea evens things out.
    const mid = (winter + summer) / 2
    winter = mid - (mid - winter) * 0.7
    summer = mid + (summer - mid) * 0.7
  }
  return winter + (summer - winter) * s - (ELEVATIONS[settings.elevation]?.cool || 0)
}

/**
 * Rolls one day. `prev` is the day before (or null), so spells of weather carry on.
 * `cave`: an underground region's own steady temperature (°F).
 */
function rollDay(rand, settings, s, prev, cave) {
  const climate = CLIMATES[settings.climate] || CLIMATES.temperate
  if (settings.climate === 'underground') {
    // Caves barely change: a degree or two either way of their own temperature.
    const anomaly = clamp((prev?.anomaly || 0) * 0.8 + bell(rand) * 1.5, -4, 4)
    const mid = cave + anomaly
    return { high: Math.round(mid + 1), low: Math.round(mid - 1), sky: 'overcast', precipitation: 'none', wind: 'calm', underground: true, anomaly }
  }
  const swing = climate.swing * (settings.coastal ? 0.7 : 1)
  // Warm and cold spells: today's departure from normal leans on yesterday's.
  const anomaly = clamp((prev?.anomaly || 0) * 0.65 + bell(rand) * 9, -25, 25)
  const high = Math.round(normalHigh(settings, s) + anomaly)
  const low = Math.round(high - swing * (0.75 + rand() * 0.5))

  // Wet spells: rain is likelier after a wet day.
  const [wetWinter, wetSummer] = climate.wet
  let wetChance = wetWinter + (wetSummer - wetWinter) * s
  if (settings.coastal) wetChance += 0.05
  if (settings.elevation === 'mountain') wetChance += 0.05
  if (prev && prev.precipitation !== 'none') wetChance += 0.2
  const wet = rand() < clamp(wetChance, 0, 0.9)

  let precipitation = 'none'
  let sky
  if (wet) {
    const heavy = rand()
    const freezing = high <= 34 || (high <= 40 && low <= 28)
    const nearFreezing = !freezing && low <= 34 && high <= 42
    if (freezing) precipitation = heavy > 0.9 ? 'blizzard' : heavy > 0.65 ? 'heavy snow' : 'snow'
    else if (nearFreezing && heavy > 0.5) precipitation = 'sleet'
    else if (high >= 75 && heavy > 0.6) precipitation = 'thunderstorm'
    else precipitation = heavy > 0.75 ? 'heavy rain' : heavy > 0.3 ? 'rain' : 'drizzle'
    sky = 'overcast'
  } else {
    const r = rand()
    const foggy = (settings.coastal ? 0.12 : 0.05) * (s < 0.5 ? 1.5 : 0.7)
    sky = r < foggy ? 'fog' : r < 0.45 ? 'clear' : r < 0.78 ? 'partly cloudy' : 'overcast'
  }

  const w = rand() + (settings.coastal ? 0.1 : 0) + (settings.elevation === 'mountain' ? 0.12 : 0) + (precipitation === 'thunderstorm' ? 0.25 : 0)
  let wind = w > 1.02 ? 'gale' : w > 0.82 ? 'strong winds' : w > 0.45 ? 'breezy' : 'calm'
  if (precipitation === 'blizzard' && (wind === 'calm' || wind === 'breezy')) wind = 'strong winds'
  if (sky === 'fog' && wind !== 'calm') wind = 'calm'

  return { high, low, sky, precipitation, wind, anomaly }
}

/** How far the given weather is from normal (for days the DM typed in). */
function anomalyOf(record, settings, s) {
  return clamp((Number(record.high) || 0) - normalHigh(settings, s), -25, 25)
}

const keyFor = (regionId, day) => `${regionId}:${day}`

/**
 * The weather in a region on a day (whole days since the calendar's start).
 * campaign: needs id, calendar.config and locations.weather (the DM's re-rolls and edits).
 * Returns { high, low, sky, precipitation, wind, day, season, edited?, rerolled?, hours, spells }:
 * the day as a whole, plus `hours` (24 of { hour, temp, sky, precipitation, wind }) and
 * `spells` (when it rains or snows). `weatherAt(w, hour)` gives one hour.
 */
export function weatherOn(campaign, region, day) {
  const settings = weatherSettings(region)
  const changes = campaign.locations?.weather || {}
  const config = campaign.calendar.config
  // Each underground region keeps its own temperature, somewhere from cool caves to a warm deep.
  const cave = 46 + (hash(`${campaign.id}|${region.id}|cave`) % 25)
  let prev = null
  // A few days of lead-in, so today follows on from the days before it.
  for (let d = day - 5; d <= day; d++) {
    const s = summerness(d, config, settings.hemisphere)
    const change = changes[keyFor(region.id, d)]
    let record
    if (change?.weather) {
      record = { ...change.weather, anomaly: settings.climate === 'underground' ? 0 : anomalyOf(change.weather, settings, s), edited: true, ...(settings.climate === 'underground' ? { underground: true, sky: 'overcast', precipitation: 'none', wind: 'calm' } : {}) }
    } else {
      const rand = seeded(hash(`${campaign.id}|${region.id}|${d}|${change?.reroll || 0}`))
      record = { ...rollDay(rand, settings, s, prev, cave), ...(change?.reroll ? { rerolled: true } : {}) }
    }
    prev = record
  }
  const s = summerness(day, config, settings.hemisphere)
  const { anomaly, ...weather } = prev
  const change = changes[keyFor(region.id, day)]
  const rand = seeded(hash(`${campaign.id}|${region.id}|${day}|${change?.reroll || 0}|hours`))
  return { ...weather, day, season: seasonName(s, settings.climate, yearPhase(day, config, settings.hemisphere)), ...hoursOf(weather, rand) }
}

/* ---------- hour by hour ---------- */

const HEAVIER = { 'heavy rain': 'rain', 'heavy snow': 'snow', blizzard: 'heavy snow' }
const randInt = (rand, min, max) => min + Math.floor(rand() * (max - min + 1))

/**
 * When it rains or snows on a wet day: [{ start, end, precipitation }] (hours, end not
 * included). A thunderstorm is a few hours in the afternoon; heavy rain or snow one long
 * spell; anything lighter one or two shorter ones.
 */
function rollSpells(rand, precipitation) {
  if (precipitation === 'none') return []
  if (precipitation === 'thunderstorm') {
    const start = randInt(rand, 13, 17)
    return [{ start, end: Math.min(24, start + randInt(rand, 2, 4)), precipitation }]
  }
  if (HEAVIER[precipitation]) {
    const length = randInt(rand, 8, 16)
    const start = randInt(rand, 0, 24 - length)
    return [{ start, end: start + length, precipitation }]
  }
  const length = randInt(rand, 3, 8)
  const start = randInt(rand, 0, 24 - length)
  const spells = [{ start, end: start + length, precipitation }]
  if (rand() < 0.4) {
    // A second shower, with a dry gap of at least three hours.
    const second = randInt(rand, 2, 5)
    const after = start + length + 3
    const before = start - 3 - second
    if (after + second <= 24) spells.push({ start: after, end: after + second, precipitation })
    else if (before >= 0) spells.unshift({ start: before, end: before + second, precipitation })
  }
  return spells
}

/** Coolest just before dawn (6 AM), warmest mid-afternoon (3 PM). */
function tempAt(hour, high, low) {
  if (hour >= 6 && hour <= 15) return low + ((high - low) * (1 - Math.cos((Math.PI * (hour - 6)) / 9))) / 2
  const h = hour < 6 ? hour + 24 : hour
  return high - ((high - low) * (1 - Math.cos((Math.PI * (h - 15)) / 15))) / 2
}

/**
 * The day hour by hour, fitted around its weather (rolled or set by the DM):
 * { hours: [{ hour, temp, sky, precipitation, wind }] × 24, spells }.
 */
function hoursOf(day, rand) {
  if (day.underground) {
    const temp = Math.round((day.high + day.low) / 2)
    return { hours: Array.from({ length: 24 }, (_, hour) => ({ hour, temp, sky: 'overcast', precipitation: 'none', wind: 'calm' })), spells: [] }
  }
  const spells = rollSpells(rand, day.precipitation)
  const spellAt = (h) => spells.find((s) => h >= s.start && h < s.end)
  const nearSpell = (h) => spells.some((s) => h >= s.start - 2 && h < s.end + 2)
  const fogLifts = randInt(rand, 8, 11)
  const afternoonClouds = rand() < 0.35
  const base = Math.max(0, WINDS.indexOf(day.wind))
  const steadyWind = base >= 2 && rand() < 0.5
  const hours = []
  for (let hour = 0; hour < 24; hour++) {
    const spell = spellAt(hour)
    const edge = spell && HEAVIER[spell.precipitation] && (hour === spell.start || hour === spell.end - 1)
    const precipitation = spell ? (edge ? HEAVIER[spell.precipitation] : spell.precipitation) : 'none'
    const foggy = day.sky === 'fog' && hour < fogLifts
    let sky
    if (spell || nearSpell(hour)) sky = 'overcast'
    else if (foggy) sky = 'fog'
    else if (day.precipitation !== 'none' || day.sky === 'fog') sky = 'partly cloudy'
    else if (day.sky === 'clear' && afternoonClouds && hour >= 13 && hour < 19) sky = 'partly cloudy'
    else sky = day.sky
    // Wind drops at night and picks up through the day; storms bring their own.
    const night = hour < 7 || hour >= 21
    let wind = night && !steadyWind ? base - 1 : base
    if (spell?.precipitation === 'thunderstorm' || spell?.precipitation === 'blizzard') wind = Math.max(wind, 2)
    if (foggy) wind = 0
    // Rain or snow takes the edge off an afternoon's warmth.
    let temp = tempAt(hour, day.high, day.low)
    const cooled = spells.some((sp) => hour >= sp.start && hour < sp.end + 3)
    if (cooled && hour >= 10 && hour < 21) temp -= (temp - day.low) * 0.3
    hours.push({ hour, temp: Math.round(temp), sky, precipitation, wind: WINDS[clamp(wind, 0, 3)] })
  }
  return { hours, spells }
}

/** The day's weather as it is at one hour (0–23): its temp, sky, rain or snow and wind replace the day's. */
export function weatherAt(w, hour) {
  const now = w?.hours?.[clamp(Math.floor(hour), 0, 23)]
  return now ? { ...w, ...now } : w
}

/** "1 PM" style. */
export function formatHour(hour) {
  const h = ((hour % 24) + 24) % 24
  return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`
}

/** "Rain from 2 PM to 7 PM, and from 10 PM to midnight". */
export function spellsSummary(w) {
  if (!w?.spells?.length) return ''
  const end = (h) => (h >= 24 ? 'midnight' : formatHour(h))
  const parts = w.spells.map((s) => (s.start === 0 && s.end >= 24 ? 'all day' : `from ${s.start === 0 ? 'midnight' : formatHour(s.start)} to ${end(s.end)}`))
  const what = w.precipitation.charAt(0).toUpperCase() + w.precipitation.slice(1)
  return `${what} ${parts.join(', and ')}`
}

/** Re-rolls a region's weather for a day. */
export function withWeatherRerolled(campaign, regionId, day) {
  const weather = { ...(campaign.locations.weather || {}) }
  const key = keyFor(regionId, day)
  weather[key] = { reroll: (weather[key]?.reroll || 0) + 1 }
  return { ...campaign, locations: { ...campaign.locations, weather } }
}

/** Sets a region's weather for a day by hand; null goes back to the rolled weather. */
export function withWeatherSet(campaign, regionId, day, record) {
  const weather = { ...(campaign.locations.weather || {}) }
  const key = keyFor(regionId, day)
  // Rain or snow falls from a grey sky.
  const sky = record && record.precipitation !== 'none' && (record.sky === 'clear' || record.sky === 'partly cloudy') ? 'overcast' : record?.sky
  if (record) weather[key] = { weather: { high: record.high, low: record.low, sky, precipitation: record.precipitation, wind: record.wind } }
  else delete weather[key]
  return { ...campaign, locations: { ...campaign.locations, weather } }
}

/* ---------- what it means at the table ---------- */

/**
 * The weather's effects in play, in the spirit of the 2014 rules for extreme
 * weather: [{ name, text }]. Temperatures in °F. Given a day, it goes by the whole day;
 * given `weatherAt(day, hour)`, by that hour.
 */
export function weatherEffects(w) {
  if (!w) return []
  const out = []
  const cold = w.temp ?? w.low
  const hot = w.temp ?? w.high
  if (cold <= 0)
    out.push({ name: 'Extreme cold', text: 'Each hour outdoors without cold-weather gear: DC 10 Constitution save or gain a level of exhaustion (automatic success with resistance or immunity to cold).' })
  if (hot >= 100)
    out.push({ name: 'Extreme heat', text: 'Each hour without water: Constitution save (DC 5, +1 per extra hour) or gain a level of exhaustion. Medium or heavy armor or heavy clothing gives disadvantage on the save.' })
  if (w.underground) return out
  if (w.wind === 'strong winds' || w.wind === 'gale' || w.precipitation === 'blizzard')
    out.push({ name: 'Strong wind', text: 'Disadvantage on ranged weapon attacks and on Wisdom (Perception) checks that rely on hearing. Open flames go out, fog disperses, and flying without magic is nearly impossible (fliers must land at the end of their turn or fall).' })
  if (['heavy rain', 'thunderstorm', 'heavy snow', 'blizzard'].includes(w.precipitation))
    out.push({ name: 'Heavy precipitation', text: 'Everything is lightly obscured: disadvantage on Wisdom (Perception) checks that rely on sight. Heavy rain also puts out open flames and gives disadvantage on Perception checks that rely on hearing.' })
  if (w.sky === 'fog') out.push({ name: 'Fog', text: 'Lightly obscured, or heavily obscured where it’s thick.' })
  if (['snow', 'heavy snow', 'blizzard'].includes(w.precipitation) || (w.precipitation === 'sleet' && cold <= 32))
    out.push({ name: 'Snow and ice', text: 'Fresh snow or ice underfoot may be difficult terrain; slippery ice can call for a DC 10 Dexterity (Acrobatics) check to keep footing.' })
  return out
}

/** °F, or °C when the campaign uses Celsius. */
export function formatTemp(f, unit = 'F') {
  return unit === 'C' ? `${Math.round(((f - 32) * 5) / 9)}°C` : `${Math.round(f)}°F`
}

/** "Light rain, breezy" style one-liner. */
export function weatherSummary(w) {
  if (!w) return ''
  if (w.underground) return 'Underground: no weather'
  const sky = w.precipitation !== 'none' ? w.precipitation : w.sky
  const parts = [sky.charAt(0).toUpperCase() + sky.slice(1)]
  if (w.wind !== 'calm') parts.push(w.wind)
  return parts.join(', ')
}
