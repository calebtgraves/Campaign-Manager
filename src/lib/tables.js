/**
 * Loads the app's own published JSON data sets (served from /data on GitHub Pages).
 */
const cache = new Map()

function loadJson(file) {
  if (!cache.has(file)) {
    const url = `${import.meta.env.BASE_URL}data/${file}`
    const promise = fetch(url)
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

export const getNpcTables = () => loadJson('npc-tables.json')
export const getTreasureTables = () => loadJson('treasure-tables.json')
export const getLocationTables = () => loadJson('location-tables.json')
export const getFactionTables = () => loadJson('faction-tables.json')
/** The SRD's character-building rules (scripts/build-character-srd.mjs; lib/characterRules.js). */
export const getCharacterSrd = () => loadJson('character-srd.json')
