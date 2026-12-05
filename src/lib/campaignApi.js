/**
 * Client for /api/campaigns and /api/library (see worker/routes).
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
/** { name, versions: { [section]: version } }, for noticing changes made elsewhere. */
export const fetchCampaignVersions = (id) => request(`/${encodeURIComponent(id)}/versions`)
export const createCampaign = (campaign, { replace = false } = {}) => request('', { method: 'POST', body: { campaign, replace } })
export const deleteCampaign = (id) => request(`/${encodeURIComponent(id)}`, { method: 'DELETE' })
/** changes: { name?, sections: { [section]: { data, baseVersion } } } */
export const saveCampaign = (id, changes, options = {}) => request(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes, ...options })

/** The homebrew library: { sections: { monsters|spells|items: { data, version } } } */
export const fetchLibrary = () => request('', { base: '/api/library' })
export const fetchLibraryVersions = () => request('/versions', { base: '/api/library' })
/** changes: { sections: { [section]: { data, baseVersion } } } */
export const saveLibrary = (changes) => request('', { base: '/api/library', method: 'PATCH', body: changes })
