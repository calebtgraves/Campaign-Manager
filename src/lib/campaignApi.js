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
/** Homebrew the user's DMs share with them: { sections: { [section]: entries }, version } */
export const fetchSharedHomebrew = () => request('/shared', { base: '/api/library' })
/** changes: { sections: { [section]: { data, baseVersion } } } */
export const saveLibrary = (changes) => request('', { base: '/api/library', method: 'PATCH', body: changes })

/** The player's characters (lib/character.js): [character] */
export const listCharacters = () => request('', { base: '/api/characters' })
export const fetchCharacterVersions = () => request('/versions', { base: '/api/characters' })
export const createCharacter = (character) => request('', { base: '/api/characters', method: 'POST', body: character })
/** changes: { name?, data?, baseVersion } -> { saved, character } */
export const saveCharacter = (id, changes, options = {}) => request(`/${encodeURIComponent(id)}`, { base: '/api/characters', method: 'PATCH', body: changes, ...options })
export const deleteCharacter = (id) => request(`/${encodeURIComponent(id)}`, { base: '/api/characters', method: 'DELETE' })

/** A campaign's players, for its DM (worker/domain/players.js). */
export const fetchInvite = (id) => request(`/${encodeURIComponent(id)}/invite`) // { invite: { code, createdAt } | null }
export const makeInvite = (id) => request(`/${encodeURIComponent(id)}/invite`, { method: 'POST' })
export const stopInvites = (id) => request(`/${encodeURIComponent(id)}/invite`, { method: 'DELETE' })
/** Invites sent to email addresses (DM): { invites: [{ token, email, createdAt }] } */
export const fetchEmailInvites = (id) => request(`/${encodeURIComponent(id)}/email-invites`)
export const inviteByEmail = (id, email) => request(`/${encodeURIComponent(id)}/email-invites`, { method: 'POST', body: { email } })
export const cancelEmailInvite = (id, token) => request(`/${encodeURIComponent(id)}/email-invites/${encodeURIComponent(token)}`, { method: 'DELETE' })
/** Invites sent to the signed-in user's address (player): { invites: [{ token, campaignId, campaignName, dmName, createdAt }] } */
export const fetchMyInvites = () => request('/email-invites', { base: '/api/play' })
export const declineMyInvite = (token) => request(`/email-invites/${encodeURIComponent(token)}`, { base: '/api/play', method: 'DELETE' })
export const listPlayers = (id) => request(`/${encodeURIComponent(id)}/players`)
/** Players' homebrew their characters use, for the DM: { requests } (worker/domain/homebrewReview.js). */
export const fetchHomebrewRequests = (id) => request(`/${encodeURIComponent(id)}/homebrew-requests`)
/** review: { userId, section, key, decision: 'approve' | 'decline' } */
export const reviewHomebrew = (id, review) => request(`/${encodeURIComponent(id)}/homebrew-requests`, { method: 'POST', body: review })
/** A DM's party loot move: { action: 'award' | 'give' | 'remove', … } -> { partyLoot } (worker/domain/partyLoot.js). */
export const dmLootMove = (id, move) => request(`/${encodeURIComponent(id)}/party-loot`, { method: 'POST', body: move })
/** The DM sets a linked character's conditions -> { character } (as the DM sees it). */
export const setLinkedInspiration = (id, characterId, inspiration) => request(`/${encodeURIComponent(id)}/characters/${encodeURIComponent(characterId)}/inspiration`, { method: 'PUT', body: { inspiration } })
export const setLinkedConditions = (id, characterId, conditions) => request(`/${encodeURIComponent(id)}/characters/${encodeURIComponent(characterId)}/conditions`, { method: 'PUT', body: { conditions } })
/** A rest for the linked characters at the table -> { characters }. */
export const restLinked = (id, kind) => request(`/${encodeURIComponent(id)}/rest`, { method: 'POST', body: { kind } })
export const removePlayer = (id, userId) => request(`/${encodeURIComponent(id)}/players/${encodeURIComponent(userId)}`, { method: 'DELETE' })

/** Playing in campaigns (/api/play). */
export const listPlayerCampaigns = () => request('/campaigns', { base: '/api/play' })
export const previewInvite = (code) => request(`/invites/${encodeURIComponent(code)}`, { base: '/api/play' })
/** -> { campaignId, character } */
export const joinCampaign = (code, characterId) => request('/join', { base: '/api/play', method: 'POST', body: { code, characterId } })
export const fetchPlayerView = (id) => request(`/campaigns/${encodeURIComponent(id)}`, { base: '/api/play' })
export const fetchPlayerViewVersion = (id) => request(`/campaigns/${encodeURIComponent(id)}/version`, { base: '/api/play' })
/** A player's party loot move: { action: 'take' | 'put' | 'give', itemId?, count?, coins?, characterId? } -> { partyLoot, character }. */
export const playerLootMove = (id, move) => request(`/campaigns/${encodeURIComponent(id)}/party-loot`, { base: '/api/play', method: 'POST', body: move })
/** The player calls out their initiative in the campaign's combat -> { initiative }. */
export const setMyInitiative = (id, initiative) => request(`/campaigns/${encodeURIComponent(id)}/initiative`, { base: '/api/play', method: 'POST', body: { initiative } })
/** The WebSocket URL of a campaign's live room (worker/live). */
export const liveUrl = (id) => `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/api/live/${encodeURIComponent(id)}`
export const leaveCampaign = (id) => request(`/campaigns/${encodeURIComponent(id)}`, { base: '/api/play', method: 'DELETE' })

/** How an invite code is shown and read out: ABCD-EFGH. */
export const formatInviteCode = (code) => (code && code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code || '')
/** The link that opens the invite in the app (the player side's join page). */
export const inviteLink = (code) => `${window.location.origin}/#/play/join/${code}`
