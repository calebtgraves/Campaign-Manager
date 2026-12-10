/**
 * Client for /api/campaigns, /api/worlds, /api/library and /api/characters (see worker/routes).
 * Every function throws an Error with a readable message on failure;
 * error.status holds the HTTP status (0 when the server couldn't be reached).
 */

/** How often a visible tab checks for changes made elsewhere (e.g. by an AI assistant). */
export const POLL_DELAY = 4000

async function request(path, { method = 'GET', body, keepalive, base = '/api/campaigns' } = {}) {
  let response
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      keepalive,
    })
  } catch {
    throw Object.assign(new Error('Couldn’t reach the server'), { status: 0 })
  }
  if (response.status === 204) return null
  const data = await response.json().catch(() => null)
  if (!response.ok) throw Object.assign(new Error(data?.error || `Request failed (${response.status})`), { status: response.status })
  return data
}

export const listCampaigns = () => request('')
export const fetchCampaign = (id) => request(`/${encodeURIComponent(id)}`)
/** { name, versions: { [section]: version }, world: { id, version } }, for noticing changes made elsewhere. */
export const fetchCampaignVersions = (id) => request(`/${encodeURIComponent(id)}/versions`)
/** worldId: the world it's set in; needed when the user has several and the campaign brings no calendar. */
export const createCampaign = (campaign, { replace = false, worldId } = {}) => request('', { method: 'POST', body: { campaign, replace, worldId } })
/** Sets a campaign in another world (its date is kept). Resolves { world }. */
export const moveCampaign = (id, worldId) => request(`/${encodeURIComponent(id)}/world`, { method: 'PUT', body: { worldId } })
export const deleteCampaign = (id) => request(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
/** changes: { name?, sections: { [section]: { data, baseVersion } } } */
export const saveCampaign = (id, changes, options = {}) => request(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes, ...options })

/** Worlds: [{ id, name, version, calendar, campaigns: [{ id, name }] }] */
export const listWorlds = () => request('', { base: '/api/worlds' })
export const createWorld = (world) => request('', { base: '/api/worlds', method: 'POST', body: world })
/** changes: { name?, calendar?, baseVersion? } -> { saved, world } */
export const saveWorld = (id, changes) => request(`/${encodeURIComponent(id)}`, { base: '/api/worlds', method: 'PATCH', body: changes })
export const deleteWorld = (id) => request(`/${encodeURIComponent(id)}`, { base: '/api/worlds', method: 'DELETE' })

/** The homebrew library: { sections: { monsters|spells|items: { data, version } } } */
export const fetchLibrary = () => request('', { base: '/api/library' })
export const fetchLibraryVersions = () => request('/versions', { base: '/api/library' })
/** changes: { sections: { [section]: { data, baseVersion } } } */
export const saveLibrary = (changes) => request('', { base: '/api/library', method: 'PATCH', body: changes })

/** The player's characters (lib/character.js): [character] */
export const listCharacters = () => request('', { base: '/api/characters' })
export const fetchCharacterVersions = () => request('/versions', { base: '/api/characters' })
export const createCharacter = (character) => request('', { base: '/api/characters', method: 'POST', body: character })
/** changes: { name?, data?, baseVersion } -> { saved, character } */
export const saveCharacter = (id, changes, options = {}) => request(`/${encodeURIComponent(id)}`, { base: '/api/characters', method: 'PATCH', body: changes, ...options })
export const deleteCharacter = (id) => request(`/${encodeURIComponent(id)}`, { base: '/api/characters', method: 'DELETE' })
