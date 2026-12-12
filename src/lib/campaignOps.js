/**
 * Pure campaign changes shared by the app and the Worker's MCP tools, so an
 * edit made by an AI assistant looks exactly like the same edit made in the app.
 * Each takes a campaign and returns the next one (never mutating).
 */
import { formatGameDate } from './calendar'
import { defeatedXp, emptyCombat } from './combat'
import { pileToText } from './loot'
import { npcTagline } from './npc'
import { descendantIds, findPlace, placePath, placeTagline } from './location'
import { findFaction, standingChanged, standingOf, subfactionIds } from './faction'
import { clamp, uid } from './util'

/** Adds a journal entry stamped with real and in-game time (newest first). */
export function withLogEntry(campaign, entry) {
  const { journal, calendar } = campaign
  return {
    ...campaign,
    journal: {
      ...journal,
      entries: [{ id: uid(), realTime: Date.now(), gameTime: calendar.now, session: journal.session, type: 'note', ...entry }, ...journal.entries],
    },
  }
}

/** Journal entries to show. Old campaigns logged plain time jumps ("4 hours passed"); those are kept but hidden. */
export const shownEntries = (journal) => journal.entries.filter((e) => e.type !== 'time')

/** Moves the in-game clock (negative goes back). Not logged: every journal entry already carries its in-game time. */
export function withTimeAdvanced(campaign, minutes) {
  const now = Math.max(0, campaign.calendar.now + Math.round(minutes))
  return { ...campaign, calendar: { ...campaign.calendar, now } }
}

/** Starts the next session and logs it. */
export function withSessionStarted(campaign) {
  const number = campaign.journal.session + 1
  const next = { ...campaign, journal: { ...campaign.journal, session: number } }
  return withLogEntry(next, {
    type: 'session',
    title: `Session ${number} begins`,
    session: number,
    body: formatGameDate(campaign.calendar.now, campaign.calendar.config),
  })
}

/** Adds an NPC to the roster (or replaces the one with the same id). New NPCs get a "Met …" journal entry. */
export function withNpcSaved(campaign, npc) {
  const exists = campaign.npcs.some((n) => n.id === npc.id)
  const saved = { ...npc, savedAt: npc.savedAt || Date.now(), notes: npc.notes || '' }
  const next = { ...campaign, npcs: exists ? campaign.npcs.map((n) => (n.id === npc.id ? saved : n)) : [saved, ...campaign.npcs] }
  return exists ? next : withLogEntry(next, { type: 'npc', title: `Met ${npc.name}`, body: npcTagline(npc), npcId: npc.id })
}

/** Marks a roster NPC dead (with a journal entry) or alive again (removing that entry). */
export function withNpcDead(campaign, npcId, dead) {
  const npc = campaign.npcs.find((n) => n.id === npcId)
  if (!npc || !!npc.dead === dead) return campaign
  const updated = { ...npc, dead, diedAt: dead ? campaign.calendar.now : null }
  const next = { ...campaign, npcs: campaign.npcs.map((n) => (n.id === npcId ? updated : n)) }
  if (dead) return withLogEntry(next, { type: 'npc', title: `${npc.name} died`, body: npcTagline(updated), npcId, death: true })
  return { ...next, journal: { ...next.journal, entries: next.journal.entries.filter((e) => !(e.npcId === npcId && e.death)) } }
}

/** Sets a party member's current HP (clamped to 0..max). Only characters tracked in the app have HP here. */
export function withPartyHp(campaign, memberId, hp) {
  return {
    ...campaign,
    party: campaign.party.map((m) => (m.id === memberId ? { ...m, hp: clamp(Math.round(hp), 0, Number(m.maxHp) || 0) } : m)),
  }
}

/** Moves the clock without a journal entry (as rests and combat do in the app). */
export function withClockMoved(campaign, minutes) {
  return { ...campaign, calendar: { ...campaign.calendar, now: Math.max(0, campaign.calendar.now + Math.round(minutes)) } }
}

/** Removes a roster NPC and their "Met …" / death journal entries, as the NPCs page does. */
export function withNpcRemoved(campaign, npcId) {
  const target = campaign.npcs.find((n) => n.id === npcId)
  const isTheirs = (e) => e.type === 'npc' && (e.npcId === npcId || (!e.npcId && target && e.title === `Met ${target.name}`))
  return {
    ...campaign,
    npcs: campaign.npcs.filter((n) => n.id !== npcId),
    journal: { ...campaign.journal, entries: campaign.journal.entries.filter((e) => !isTheirs(e)) },
    // They're no longer a member of anything, and a leader made from them is just a name again.
    factions: (campaign.factions || []).map((f) =>
      (f.members || []).includes(npcId) || f.people?.leader?.npcId === npcId
        ? { ...f, members: (f.members || []).filter((id) => id !== npcId), people: f.people?.leader?.npcId === npcId ? { ...f.people, leader: { ...f.people.leader, npcId: undefined } } : f.people }
        : f,
    ),
  }
}

/**
 * A short or long rest, as on the Party page: a long rest restores HP for characters tracked in the app.
 * Players' linked characters rest on their own sheets (worker/domain/players.js restLinkedCharacters,
 * lib/character.js withCharacterRest); callers do that separately, since it changes the characters, not the campaign.
 */
export function withRest(campaign, kind) {
  const linked = campaign.party.some((m) => m.tracking === 'linked' && m.active !== false)
  if (kind === 'long') {
    const rested = { ...campaign, party: campaign.party.map((m) => (m.tracking === 'app' ? { ...m, hp: m.maxHp } : m)) }
    return withLogEntry(withClockMoved(rested, 8 * 60), {
      type: 'rest',
      title: 'The party took a long rest',
      body: `Hit points restored for characters tracked in the Codex${linked ? ' and on players’ sheets (with spell slots, uses and half their hit dice)' : ''}. 8 hours passed.`,
    })
  }
  return withLogEntry(withClockMoved(campaign, 60), { type: 'rest', title: 'The party took a short rest', body: `${linked ? 'Short-rest uses are back on players’ sheets. ' : ''}1 hour passed.` })
}

/** Applies a change to the combat state and appends lines to the combat log, as the Combat page does. */
export function withCombat(campaign, fn, ...logLines) {
  const next = fn(campaign.combat)
  const lines = logLines.filter(Boolean).map((text) => ({ id: uid(), at: Date.now(), round: next.round, text }))
  return { ...campaign, combat: lines.length ? { ...next, log: [...lines, ...next.log].slice(0, 200) } : next }
}

/**
 * Ends combat as the Combat page's "End combat" dialog does: optional journal summary,
 * clock advance, roster NPCs marked dead (with journal entries), and XP for chosen NPC combatants.
 * Returns { campaign, xp, xpEach, defeated, died } rather than just the campaign.
 */
export function withCombatEnded(campaign, { logIt = true, advanceClock = campaign.settings.advanceClockAfterCombat, deaths = [], awards = [] } = {}) {
  const { combat, settings } = campaign
  const useXp = settings.useXp !== false
  const defeated = combat.combatants.filter((c) => c.kind !== 'pc' && (c.defeated || c.hp === 0))
  const xp = defeatedXp(combat, awards)
  const pcs = combat.combatants.filter((c) => c.kind === 'pc').length || 1
  let next = campaign
  if (logIt) {
    const xpText = useXp ? ` ${xp.toLocaleString()} XP total (${Math.floor(xp / pcs).toLocaleString()} each).` : ''
    next = withLogEntry(next, {
      type: 'combat',
      title: `${combat.name || 'Combat'} ended after ${combat.round} round${combat.round === 1 ? '' : 's'}`,
      body: defeated.length ? `Defeated: ${defeated.map((d) => d.name).join(', ')}.${xpText}` : 'No one was defeated.',
      encounterId: combat.encounterId,
      rounds: combat.round,
      ...(useXp ? { xp } : {}),
      defeated: defeated.map((d) => ({ name: d.name, index: d.monsterIndex || null, kind: d.kind })),
    })
  }
  if (advanceClock) next = withClockMoved(next, Math.max(1, Math.ceil((combat.round * 6) / 60)))
  const died = next.npcs.filter((n) => deaths.includes(n.id) && !n.dead)
  if (died.length) {
    next = { ...next, npcs: next.npcs.map((n) => (died.some((d) => d.id === n.id) ? { ...n, dead: true, diedAt: next.calendar.now } : n)) }
    for (const n of died) next = withLogEntry(next, { type: 'npc', title: `${n.name} died`, body: `Fell in ${combat.name || 'combat'}.`, npcId: n.id, death: true })
  }
  return { campaign: { ...next, combat: emptyCombat() }, xp, xpEach: Math.floor(xp / pcs), defeated: defeated.map((d) => d.name), died: died.map((n) => n.name) }
}

/**
 * Awards a loot pile: journal entry, and the pile saved as awarded, as the Loot page's "Award" does.
 * handedOut: lines saying who got what ("Mira: 50 gp, Dagger"), when some went straight to players.
 */
export function withLootAwarded(campaign, pile, handedOut = []) {
  const body = [pileToText(pile), handedOut.length && handedOut.join('\n')].filter(Boolean).join('\n\n')
  const next = withLogEntry(campaign, { type: 'loot', title: `Treasure found: ${pile.name}`, body, pileId: pile.id })
  const awarded = { ...pile, awardedAt: Date.now(), savedAt: pile.savedAt || Date.now() }
  const piles = next.loot.piles.some((p) => p.id === pile.id) ? next.loot.piles.map((p) => (p.id === pile.id ? awarded : p)) : [awarded, ...next.loot.piles]
  return { ...next, loot: { ...next.loot, piles } }
}

/* ---------- locations ---------- */

const withPlaces = (campaign, patch) => ({ ...campaign, locations: { ...campaign.locations, ...patch } })

/**
 * Adds a place (or replaces the one with the same id). Renaming a city that is its
 * country's capital renames the capital too, since the country links to it by name.
 */
export function withLocationSaved(campaign, place) {
  const places = campaign.locations.places
  const before = places.find((p) => p.id === place.id)
  const saved = { ...place, savedAt: place.savedAt || Date.now(), notes: place.notes || '' }
  let next = before ? places.map((p) => (p.id === place.id ? saved : p)) : [...places, saved]
  const key = (name) => String(name || '').trim().toLowerCase()
  if (before && place.type === 'city' && key(before.name) !== key(place.name)) {
    const countries = new Set()
    for (let up = next.find((p) => p.id === place.parentId); up; up = up.parentId && next.find((p) => p.id === up.parentId)) if (up.type === 'country') countries.add(up.id)
    next = next.map((p) => (countries.has(p.id) && key(p.capital) === key(before.name) ? { ...p, capital: place.name } : p))
  }
  return withPlaces(campaign, { places: next })
}

/**
 * Removes a place. What was inside it moves up into its parent, unless `withContents`
 * (then everything inside goes too). Its weather changes go with it, and if the party
 * was there they're no longer anywhere.
 */
export function withLocationRemoved(campaign, id, { withContents = false } = {}) {
  const place = findPlace(campaign, id)
  if (!place) return campaign
  const gone = new Set([id, ...(withContents ? descendantIds(campaign, id) : [])])
  const places = campaign.locations.places.filter((p) => !gone.has(p.id)).map((p) => (p.parentId === id ? { ...p, parentId: place.parentId || null } : p))
  const weather = Object.fromEntries(Object.entries(campaign.locations.weather || {}).filter(([key]) => !gone.has(key.split(':')[0])))
  const next = withPlaces(campaign, { places, weather, partyAt: gone.has(campaign.locations.partyAt) ? null : campaign.locations.partyAt })
  // Factions lose any headquarters or territory that went.
  const factions = (campaign.factions || []).map((f) =>
    gone.has(f.headquarters) || (f.activeIn || []).some((p) => gone.has(p)) ? { ...f, headquarters: gone.has(f.headquarters) ? null : f.headquarters, activeIn: (f.activeIn || []).filter((p) => !gone.has(p)) } : f,
  )
  return { ...next, factions }
}

/* ---------- factions ---------- */

const withFactions = (campaign, factions) => ({ ...campaign, factions })

/** Adds a faction (or replaces the one with the same id). */
export function withFactionSaved(campaign, faction) {
  const list = campaign.factions || []
  const saved = { ...faction, savedAt: faction.savedAt || Date.now(), notes: faction.notes || '' }
  return withFactions(campaign, list.some((f) => f.id === faction.id) ? list.map((f) => (f.id === faction.id ? saved : f)) : [...list, saved])
}

/**
 * Removes a faction. Its subfactions move up into its parent, unless `withContents`
 * (then they all go). Other factions' ally and rival links to anything removed go too.
 */
export function withFactionRemoved(campaign, id, { withContents = false } = {}) {
  const faction = findFaction(campaign, id)
  if (!faction) return campaign
  const gone = new Set([id, ...(withContents ? subfactionIds(campaign, id) : [])])
  return withFactions(
    campaign,
    campaign.factions
      .filter((f) => !gone.has(f.id))
      .map((f) => ({ ...f, parentId: f.parentId === id ? faction.parentId || null : f.parentId, relations: (f.relations || []).filter((r) => !gone.has(r.id)) })),
  )
}

/** Sets how two factions stand: 'ally', 'rival' or null (neither). Kept on both sides. */
export function withFactionRelation(campaign, aId, bId, kind) {
  if (aId === bId) return campaign
  const link = (f, otherId) => {
    const rest = (f.relations || []).filter((r) => r.id !== otherId)
    return { ...f, relations: kind ? [...rest, { id: otherId, kind }] : rest }
  }
  return withFactions(
    campaign,
    campaign.factions.map((f) => (f.id === aId ? link(f, bId) : f.id === bId ? link(f, aId) : f)),
  )
}

/**
 * Changes a faction's standing with the party (`who` = 'party') or one character (their
 * party id): by `delta`, or to `value`. For the party, every character's standing changes,
 * and the party's (their average) follows (lib/faction.js standingOf). Clamped to -100..100
 * and logged in the journal with the reason. Returns the campaign unchanged if nothing moved.
 */
export function withStandingChanged(campaign, factionId, who, { delta, value, reason = '' }) {
  const faction = findFaction(campaign, factionId)
  if (!faction) return campaign
  const member = who === 'party' ? null : campaign.party.find((m) => m.id === who)
  if (who !== 'party' && !member) return campaign
  const before = standingOf(faction, who, campaign.party)
  const standing = standingChanged(faction, who, campaign.party, { delta, value })
  const after = standingOf({ ...faction, standing }, who, campaign.party)
  const moved = who === 'party' ? campaign.party.some((m) => standingOf({ ...faction, standing }, m.id) !== standingOf(faction, m.id)) || after !== before : after !== before
  if (!moved) return campaign
  const next = withFactions(
    campaign,
    campaign.factions.map((f) => (f.id === factionId ? { ...f, standing } : f)),
  )
  const signed = (n) => `${n > 0 ? '+' : ''}${n}`
  if (!member && campaign.party.length) {
    // The whole party: what was asked for, the new average, and where everyone now stands.
    const asked = value !== undefined && value !== null ? `everyone set to ${after}` : `everyone ${signed(Math.round(Number(delta) || 0))}`
    const each = campaign.party.map((m) => `${m.name} ${signed(standing.characters[m.id])}`).join(' · ')
    return withLogEntry(next, {
      type: 'faction',
      title: `${faction.name}: the party, ${asked} (average now ${signed(after)})`,
      body: [reason.trim(), each].filter(Boolean).join('\n\n'),
      factionId,
    })
  }
  return withLogEntry(next, {
    type: 'faction',
    title: `${faction.name}: ${member ? member.name : 'the party'} ${signed(after - before)} (now ${after})`,
    body: reason.trim(),
    factionId,
  })
}

/** Moves the party to a place (null: nowhere in particular), with a journal entry. */
export function withPartyMoved(campaign, id) {
  if ((campaign.locations.partyAt || null) === (id || null)) return campaign
  const place = id ? findPlace(campaign, id) : null
  const next = withPlaces(campaign, { partyAt: place ? place.id : null })
  if (!place) return next
  return withLogEntry(next, { type: 'travel', title: `Arrived in ${place.name || 'an unnamed ' + place.type}`, body: [placePath(campaign, place), placeTagline(place)].join(' — '), locationId: place.id })
}
