/**
 * Today's weather where the party is: the top-bar chip, and the details panel
 * (effects at the table, re-roll, set it by hand, the next few days).
 * The weather itself is worked out in lib/weather.js from the party's region.
 */
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Mountain, Pencil, RefreshCw, RotateCcw, Snowflake, Sun, Wind } from 'lucide-react'
import { formatGameDate } from '../lib/calendar'
import { placePath, regionOf, findPlace } from '../lib/location'
import { CLIMATES, formatHour, formatTemp, PRECIPITATION, SKIES, spellsSummary, weatherAt, weatherEffects, weatherOn, weatherSummary, WINDS } from '../lib/weather'
import { cx } from '../lib/util'
import { useCampaign } from '../state/CampaignContext'
import { useUi } from '../state/UiContext'
import { withWeatherRerolled, withWeatherSet } from '../lib/weather'
import Autocomplete from './Autocomplete'
import { Field } from './ui'

const DAY = 24 * 60

/** Where the party is, the region whose weather applies, today's weather there, and the weather right now (`now`, this hour). */
export function useWeather() {
  const { campaign } = useCampaign()
  const place = campaign.locations.partyAt ? findPlace(campaign, campaign.locations.partyAt) : null
  const region = place ? regionOf(campaign, place) : null
  const day = Math.floor(campaign.calendar.now / DAY)
  const hour = Math.floor((campaign.calendar.now - day * DAY) / 60)
  const weather = region ? weatherOn(campaign, region, day) : null
  const now = weather ? weatherAt(weather, hour) : null
  return {
    campaign,
    place,
    region,
    day,
    hour,
    weather,
    now,
    unit: campaign.settings.temperatureUnit || 'F',
  }
}

export function WeatherIcon({ weather, size = 16 }) {
  if (!weather) return <Cloud size={size} />
  if (weather.underground) return <Mountain size={size} />
  const p = weather.precipitation
  if (p === 'thunderstorm') return <CloudLightning size={size} />
  if (p === 'blizzard') return <Snowflake size={size} />
  if (p === 'snow' || p === 'heavy snow' || p === 'sleet') return <CloudSnow size={size} />
  if (p === 'drizzle') return <CloudDrizzle size={size} />
  if (p !== 'none') return <CloudRain size={size} />
  if (weather.sky === 'fog') return <CloudFog size={size} />
  if (weather.wind === 'gale' || weather.wind === 'strong winds') return <Wind size={size} />
  if (weather.sky === 'clear') return <Sun size={size} />
  if (weather.sky === 'partly cloudy') return <CloudSun size={size} />
  return <Cloud size={size} />
}

/** Top-bar chip: today's weather where the party is. Hidden until the party is somewhere with weather. */
export function WeatherChip() {
  const { now, region, unit } = useWeather()
  const { openDetails } = useUi()
  if (!now) return null
  return (
    <button className="weather-chip" onClick={() => openDetails({ type: 'weather', name: 'Weather' })} title={`Weather in ${region.name || 'this region'}: open details`}>
      <WeatherIcon weather={now} />
      <span className="weather-chip__temp">{formatTemp(now.temp, unit)}</span>
      <span className="weather-chip__sky">{weatherSummary(now)}</span>
    </button>
  )
}

/** The details panel: today's weather, what it does, and the next few days. */
export function WeatherPanel() {
  const { campaign, place, region, day, hour, weather, now, unit } = useWeather()
  const { update } = useCampaign()
  const { closeDetails } = useUi()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)

  if (!place || !region) {
    return (
      <div className="item-detail">
        <p className="muted">
          {place
            ? `${place.name} isn’t inside a region, so there’s no weather for it. The weather comes from a region’s climate: put it inside one to get weather.`
            : 'Set where the party is from a location’s card, and the weather follows that region’s climate.'}
        </p>
        <div className="row">
          <button
            className="btn btn--subtle"
            onClick={() => {
              closeDetails()
              navigate('/locations')
            }}
          >
            Open Locations
          </button>
        </div>
      </div>
    )
  }

  const climate = CLIMATES[region.weather?.climate] || CLIMATES.temperate
  const effects = weatherEffects(now)
  const spells = spellsSummary(weather)
  const forecast = [1, 2, 3].map((n) => weatherOn(campaign, region, day + n))

  return (
    <div className="item-detail weather-panel">
      <p className="muted small">
        {placePath(campaign, place)} · {weather.underground ? 'underground' : `${climate.label.toLowerCase()} climate, ${weather.season}`}
      </p>
      <div className="weather-today">
        <span className="weather-today__icon">
          <WeatherIcon weather={now} size={40} />
        </span>
        <div className="grow">
          <div className="weather-today__summary">
            {weatherSummary(now)}
            <span className="weather-today__now">
              {' '}
              · {formatTemp(now.temp, unit)}
              {now.underground ? '' : ` at ${formatHour(hour)}`}
            </span>
          </div>
          {!weather.underground && (
            <div className="weather-today__temps">
              Today: high {formatTemp(weather.high, unit)} · low {formatTemp(weather.low, unit)}
              {weather.precipitation === 'none' && weather.sky !== 'fog' ? `, ${weatherSummary(weather).toLowerCase()}` : ''}
            </div>
          )}
          {weather.underground && <div className="weather-today__temps">About the same all day, and close to it all year</div>}
          {spells && <div className="weather-today__temps">{spells}</div>}
          {weather.sky === 'fog' && weather.precipitation === 'none' && <div className="weather-today__temps">Fog in the morning</div>}
          {(weather.edited || weather.rerolled) && <div className="faint small">{weather.edited ? 'Set by you' : 'Re-rolled'}</div>}
        </div>
      </div>

      <div className="row row--wrap">
        <button className="btn btn--subtle btn--sm" onClick={() => update((c) => withWeatherRerolled(c, region.id, day))}>
          <RefreshCw size={14} /> Re-roll today
        </button>
        <button className="btn btn--subtle btn--sm" onClick={() => setEditing(true)}>
          <Pencil size={14} /> Set it yourself
        </button>
        {(weather.edited || weather.rerolled) && (
          <button className="btn btn--ghost btn--sm" onClick={() => update((c) => withWeatherSet(c, region.id, day, null))}>
            <RotateCcw size={14} /> Back to the first roll
          </button>
        )}
      </div>

      {!weather.underground && (
        <ol className="weather-hours" aria-label="Today, hour by hour">
          {weather.hours
            .filter((h) => h.hour % 3 === 0)
            .map((h) => (
              <li key={h.hour} className={cx(Math.floor(hour / 3) * 3 === h.hour && 'is-now')} title={`${formatHour(h.hour)}: ${weatherSummary(h)}, ${formatTemp(h.temp, unit)}`}>
                <span className="weather-hours__hour">{formatHour(h.hour)}</span>
                <WeatherIcon weather={h} size={18} />
                <span className="weather-hours__temp">{formatTemp(h.temp, unit)}</span>
              </li>
            ))}
        </ol>
      )}

      {effects.length > 0 && (
        <div className="detail-section">
          <h3 className="eyebrow">At the table, right now</h3>
          <dl className="detail-list">
            {effects.map((e) => (
              <div key={e.name}>
                <dt>{e.name}</dt>
                <dd>{e.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {!weather.underground && (
        <div className="detail-section">
          <h3 className="eyebrow">The next few days</h3>
          <ul className="weather-forecast">
            {forecast.map((w) => (
              <li key={w.day}>
                <WeatherIcon weather={w} size={18} />
                <span className="weather-forecast__day">
                  {formatGameDate(w.day * DAY, campaign.calendar.config, {
                    withTime: false,
                  })}
                </span>
                <span className="grow">{weatherSummary(w)}</span>
                <span className="weather-forecast__temp">
                  {formatTemp(w.high, unit)} / {formatTemp(w.low, unit)}
                </span>
              </li>
            ))}
          </ul>
          <p className="faint small">If the party stays in {region.name || 'this region'}. Moving elsewhere changes it.</p>
        </div>
      )}

      <WeatherEditor
        open={editing}
        weather={weather}
        unit={unit}
        onClose={() => setEditing(false)}
        onSave={(record) => {
          update((c) => withWeatherSet(c, region.id, day, record))
          setEditing(false)
        }}
      />
    </div>
  )
}

const toUnit = (f, unit) => (unit === 'C' ? Math.round(((f - 32) * 5) / 9) : Math.round(f))
const fromUnit = (v, unit) => (unit === 'C' ? Math.round((Number(v) * 9) / 5 + 32) : Math.round(Number(v)))
const options = (list) =>
  list.map((v) => ({
    value: v,
    label: v.charAt(0).toUpperCase() + v.slice(1),
  }))

/** Set a day's weather by hand (e.g. from a weather table rolled with real dice). */
function WeatherEditor({ open, weather, unit, onClose, onSave }) {
  const [form, setForm] = useState(null)
  const mid = (weather.high + weather.low) / 2
  const current = form || {
    high: toUnit(weather.underground ? mid : weather.high, unit),
    low: toUnit(weather.underground ? mid : weather.low, unit),
    sky: weather.sky,
    precipitation: weather.precipitation,
    wind: weather.wind,
  }
  const set = (patch) => setForm({ ...current, ...patch })
  const close = () => {
    setForm(null)
    onClose()
  }
  const valid = current.high !== '' && current.low !== '' && !Number.isNaN(Number(current.high)) && !Number.isNaN(Number(current.low))
  if (!open) return null
  return (
    <div className="weather-editor card card--pad">
      <h3 className="eyebrow">Set today’s weather</h3>
      {weather.underground ? (
        <div className="weather-editor__grid">
          <Field label={`Temperature (°${unit})`}>
            <input className="input" type="number" value={current.high} onChange={(e) => set({ high: e.target.value, low: e.target.value })} />
          </Field>
        </div>
      ) : (
        <div className="weather-editor__grid">
          <Field label={`High (°${unit})`}>
            <input className="input" type="number" value={current.high} onChange={(e) => set({ high: e.target.value })} />
          </Field>
          <Field label={`Low (°${unit})`}>
            <input className="input" type="number" value={current.low} onChange={(e) => set({ low: e.target.value })} />
          </Field>
          <Field label="Sky">
            <Autocomplete label="Sky" value={current.sky} onChange={(sky) => set({ sky })} options={options(SKIES)} />
          </Field>
          <Field label="Rain or snow">
            <Autocomplete label="Rain or snow" value={current.precipitation} onChange={(precipitation) => set({ precipitation })} options={options(PRECIPITATION)} />
          </Field>
          <Field label="Wind" className={cx('weather-editor__wide')}>
            <Autocomplete label="Wind" value={current.wind} onChange={(wind) => set({ wind })} options={options(WINDS)} />
          </Field>
        </div>
      )}
      <div className="row">
        <button className="btn btn--ghost btn--sm" onClick={close}>
          Cancel
        </button>
        <div className="grow" />
        <button
          className="btn btn--gold btn--sm"
          disabled={!valid}
          onClick={() => {
            onSave({
              ...current,
              high: fromUnit(current.high, unit),
              low: fromUnit(current.low, unit),
            })
            setForm(null)
          }}
        >
          Save
        </button>
      </div>
    </div>
  )
}
