/**
 * Party members linked to a player's character (shared by the app and the Worker).
 *
 * When a player joins a campaign with a character (worker/domain/players.js), the party gets a
 * member { tracking: 'linked', characterId, userId, ... }. The member's own fields are a
 * snapshot; the DM's app lays the character's live numbers over them (withLinkedParty), from
 * the projection the server sends with the campaign (`characters`, see linkedCharacter in
 * worker/domain/players.js): { id, name, version, userId, playerName, race, classes, summary, hp, conditions }.
 * When the character leaves, the member becomes a player-tracked snapshot (leftMember).
 */
import { characterLevel } from './character'
import { uid } from './util'

const has = (v) => v !== null && v !== undefined && v !== ''

/** The party fields a linked character fills in (only those it knows). */
export function linkedFields(ch) {
  const s = ch.summary || {}
  const level = characterLevel(ch)
  const fields = {
    name: ch.name,
    playerName: ch.playerName,
    race: ch.race ? ch.race.subrace?.name || ch.race.name : '',
    className: ch.classes.map((k) => (ch.classes.length > 1 ? `${k.name} ${k.level}` : k.name)).join(' / '),
    level: level || 1,
    ac: s.ac,
    maxHp: s.maxHp,
    hp: has(ch.hp?.current) ? ch.hp.current : s.maxHp,
    tempHp: ch.hp?.temp || 0,
    speed: s.speed,
    passivePerception: s.passivePerception,
    passiveInsight: s.passiveInsight,
    passiveInvestigation: s.passiveInvestigation,
    spellDc: s.spellDc ?? '',
    languages: s.languages,
    inspiration: !!ch.inspiration, // the sheet's; the DM grants it through setLinkedInspiration
  }
  const out = Object.fromEntries(Object.entries(fields).filter(([, v]) => has(v) || v === ''))
  // The character's conditions: the combat tracker shows and sets these for a linked member (not the combatant's own).
  out.conditions = Array.isArray(ch.conditions) ? ch.conditions : []
  return out
}

/** A new party member for a character joining the campaign. */
export function linkedMember(ch) {
  return {
    id: uid(),
    tracking: 'linked',
    characterId: ch.id,
    userId: ch.userId,
    name: ch.name,
    playerName: '',
    race: '',
    className: '',
    level: 1,
    ac: null,
    maxHp: null,
    hp: null,
    speed: 30,
    passivePerception: 10,
    passiveInsight: 10,
    passiveInvestigation: 10,
    spellDc: '',
    languages: '',
    notes: '',
    inspiration: false,
    active: true,
    ...linkedFields(ch),
  }
}

/** The member a character leaves behind: a player-tracked snapshot the DM can keep or delete. */
export function leftMember(member, ch) {
  // eslint-disable-next-line no-unused-vars
  const { characterId, userId, ...rest } = member
  // eslint-disable-next-line no-unused-vars
  const { conditions, ...fields } = ch ? linkedFields(ch) : {}
  return { ...rest, ...fields, tracking: 'player', left: true }
}

/** The party with each linked member's live numbers laid over it. The same array when nothing is linked. */
export function withLinkedParty(party, characters) {
  if (!characters?.length || !party.some((m) => m.tracking === 'linked')) return party
  const byId = new Map(characters.map((ch) => [ch.id, ch]))
  return party.map((m) => {
    const ch = m.tracking === 'linked' && byId.get(m.characterId)
    return ch ? { ...m, ...linkedFields(ch) } : m
  })
}
