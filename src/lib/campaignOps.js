/**
 * Pure campaign changes shared by the app and the Worker's MCP tools, so an
 * edit made by an AI assistant looks exactly like the same edit made in the app.
 * Each takes a campaign and returns the next one (never mutating).
 */
import { formatDuration, formatGameDate } from './calendar'
import { npcTagline } from './npc'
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

/** Moves the in-game clock (negative goes back). An hour or more also gets a journal entry, as in the Journal page. */
export function withTimeAdvanced(campaign, minutes, label) {
  const delta = Math.round(minutes)
  const now = Math.max(0, campaign.calendar.now + delta)
  let next = { ...campaign, calendar: { ...campaign.calendar, now } }
  if (delta >= 60) next = withLogEntry(next, { type: 'time', title: label || `${formatDuration(delta)} passed`, gameTime: now })
  return next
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
