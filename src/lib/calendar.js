/**
 * In-world calendar and clock.
 *
 * Game time is stored as a single number of minutes since the start of year 0,
 * which keeps "advance 8 hours" or "advance 3 days" as simple addition.
 */

/** Default: the real-world calendar. DMs can rename months, change lengths, etc. */
export const DEFAULT_CALENDAR = {
  yearSuffix: '',
  weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  months: [
    { name: 'January', days: 31 },
    { name: 'February', days: 28 },
    { name: 'March', days: 31 },
    { name: 'April', days: 30 },
    { name: 'May', days: 31 },
    { name: 'June', days: 30 },
    { name: 'July', days: 31 },
    { name: 'August', days: 31 },
    { name: 'September', days: 30 },
    { name: 'October', days: 31 },
    { name: 'November', days: 30 },
    { name: 'December', days: 31 },
  ],
}

/** The fantasy calendar earlier versions used by default (kept to migrate old saves). */
export const LEGACY_DEFAULT_CALENDAR = {
  yearSuffix: 'AV',
  weekdays: ['Moonday', 'Tideday', 'Wendsday', 'Thunderday', 'Fireday', 'Starday', 'Sunday'],
  months: [
    { name: 'Deepwinter', days: 30 },
    { name: 'Frostwane', days: 30 },
    { name: 'Thawmoon', days: 30 },
    { name: 'Greening', days: 30 },
    { name: 'Blossomtide', days: 30 },
    { name: 'Highsun', days: 30 },
    { name: 'Emberwake', days: 30 },
    { name: 'Goldfield', days: 30 },
    { name: 'Harvestide', days: 30 },
    { name: 'Leaffall', days: 30 },
    { name: 'Duskmoon', days: 30 },
    { name: 'Longnight', days: 30 },
  ],
}

const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR

export function daysPerYear(calendar) {
  return calendar.months.reduce((sum, m) => sum + Number(m.days || 0), 0) || 360
}

/** Converts total minutes into calendar parts. */
export function toGameDate(totalMinutes, calendar) {
  const minutes = Math.max(0, Math.floor(totalMinutes))
  const totalDays = Math.floor(minutes / MINUTES_PER_DAY)
  const yearLength = daysPerYear(calendar)

  const year = Math.floor(totalDays / yearLength)
  let dayOfYear = totalDays % yearLength
  let monthIndex = 0
  while (monthIndex < calendar.months.length - 1 && dayOfYear >= calendar.months[monthIndex].days) {
    dayOfYear -= calendar.months[monthIndex].days
    monthIndex++
  }

  const minuteOfDay = minutes % MINUTES_PER_DAY
  return {
    year,
    monthIndex,
    monthName: calendar.months[monthIndex]?.name || `Month ${monthIndex + 1}`,
    day: dayOfYear + 1,
    hour: Math.floor(minuteOfDay / MINUTES_PER_HOUR),
    minute: minuteOfDay % MINUTES_PER_HOUR,
    weekday: calendar.weekdays.length ? calendar.weekdays[totalDays % calendar.weekdays.length] : '',
    totalDays,
  }
}

/** Converts calendar parts back into total minutes. */
export function fromGameDate({ year, monthIndex, day, hour = 0, minute = 0 }, calendar) {
  const daysBeforeMonth = calendar.months.slice(0, monthIndex).reduce((sum, m) => sum + Number(m.days), 0)
  const totalDays = year * daysPerYear(calendar) + daysBeforeMonth + (day - 1)
  return totalDays * MINUTES_PER_DAY + hour * MINUTES_PER_HOUR + minute
}

/** "1492 DR" with a year label, or "Year 1" without one. */
export function formatYear(year, calendar) {
  return calendar.yearSuffix?.trim() ? `${year} ${calendar.yearSuffix.trim()}` : `Year ${year}`
}

export function formatClock(date) {
  const hour12 = date.hour % 12 || 12
  const period = date.hour < 12 ? 'AM' : 'PM'
  return `${hour12}:${String(date.minute).padStart(2, '0')} ${period}`
}

export function formatGameDate(totalMinutes, calendar, { withTime = true } = {}) {
  const d = toGameDate(totalMinutes, calendar)
  const date = `${d.day} ${d.monthName}, ${formatYear(d.year, calendar)}`
  return withTime ? `${date} · ${formatClock(d)}` : date
}

/** Describes the light / part of day for the clock widget. */
export function partOfDay(hour) {
  if (hour < 5) return 'Deep night'
  if (hour < 7) return 'Dawn'
  if (hour < 12) return 'Morning'
  if (hour < 14) return 'Midday'
  if (hour < 18) return 'Afternoon'
  if (hour < 21) return 'Dusk'
  return 'Night'
}

/** Formats a minute duration, e.g. 490 -> "8h 10m". */
export function formatDuration(minutes) {
  const days = Math.floor(minutes / MINUTES_PER_DAY)
  const hours = Math.floor((minutes % MINUTES_PER_DAY) / MINUTES_PER_HOUR)
  const mins = minutes % MINUTES_PER_HOUR
  return [days && `${days}d`, hours && `${hours}h`, mins && `${mins}m`].filter(Boolean).join(' ') || '0m'
}

/** Quick-advance presets shown on the clock. */
export const TIME_PRESETS = [
  { label: '+1 min', minutes: 1 },
  { label: '+10 min', minutes: 10 },
  { label: '+1 hour', minutes: 60 },
  { label: 'Short rest', minutes: 60, rest: 'short' },
  { label: 'Long rest', minutes: 480, rest: 'long' },
  { label: '+1 day', minutes: MINUTES_PER_DAY },
]

/** Default starting time: 9:00 AM on 1 January, year 1. */
export function defaultStartMinutes(calendar = DEFAULT_CALENDAR) {
  return fromGameDate({ year: 1, monthIndex: 0, day: 1, hour: 9, minute: 0 }, calendar)
}

/**
 * Re-expresses the current moment in a changed calendar so the displayed date
 * stays put (e.g. editing month lengths doesn't jump the clock forward).
 * Days past the end of a now-shorter month are clamped to its last day.
 */
export function convertCalendarTime(now, fromCalendar, toCalendar) {
  const d = toGameDate(now, fromCalendar)
  const monthIndex = Math.min(d.monthIndex, toCalendar.months.length - 1)
  const day = Math.min(d.day, Number(toCalendar.months[monthIndex]?.days) || 1)
  return fromGameDate({ year: d.year, monthIndex, day, hour: d.hour, minute: d.minute }, toCalendar)
}

/** True if a calendar config is exactly the old fantasy default. */
export function isLegacyDefaultCalendar(config) {
  return JSON.stringify(config) === JSON.stringify(LEGACY_DEFAULT_CALENDAR)
}
