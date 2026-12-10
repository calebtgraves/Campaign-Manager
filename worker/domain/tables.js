/**
 * The app's own data tables (public/data/*.json), read from the static assets
 * so the Worker rolls NPCs and loot from exactly the same tables as the app.
 */
const cache = new Map()

/**
 * origin: the request's own origin. The dev server (Vite) rejects requests for
 * other hostnames, so a made-up host like https://assets.local gets a 403 there.
 */
export function loadTable(env, origin, file) {
  if (!cache.has(file)) {
    const promise = env.ASSETS.fetch(new Request(new URL(`/data/${file}`, origin)))
      .then((response) => {
        if (!response.ok) throw new Error(`Could not load ${file} (${response.status})`)
        return response.json()
      })
      .catch((error) => {
        cache.delete(file)
        throw error
      })
    cache.set(file, promise)
  }
  return cache.get(file)
}

export const getNpcTables = (env, origin) => loadTable(env, origin, 'npc-tables.json')
export const getTreasureTables = (env, origin) => loadTable(env, origin, 'treasure-tables.json')
export const getLocationTables = (env, origin) => loadTable(env, origin, 'location-tables.json')
export const getFactionTables = (env, origin) => loadTable(env, origin, 'faction-tables.json')
