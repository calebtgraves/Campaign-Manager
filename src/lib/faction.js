/**
 * Factions: guilds, cults, noble houses, orders and the like, and their subfactions
 * (a guild's crews, a cult's cells), nested by parentId like locations. Shared by the
 * Factions page and the MCP tools.
 *
 * Table-driven generator like the NPC and location ones (faction-tables.json): every
 * field can be edited, locked or re-rolled. A faction's kind has tags (criminal,
 * religious, noble…) that decide which goals, methods, secrets, names and leaders fit
 * it; a subfaction follows the kind of the faction it belongs to. The tables passed
 * around (`t`) are faction-tables.json plus `t.npc`, the NPC tables (for leaders'
 * names, so they can become roster NPCs).
 *
 * campaign.factions = [{
 *   id, parentId, name, kind, leader, size, goal, methods, symbol, motto, resources,
 *   reputation, secret, notes, locked: [fields], people: { leader: person },
 *   headquarters: locationId | null, activeIn: [locationIds], members: [npcIds],
 *   relations: [{ id: factionId, kind: 'ally' | 'rival' }]   (kept on both sides),
 *   standing: { party: n, characters: { [partyMemberId]: n } }   (-100 to 100; see standingOf),
 * }]
 */
import { generateName } from './npc'
import { personToNpc } from './location'
import { clamp, pick, uid, weightedPick } from './util'

/** Fields on the card: [field, label, kind]. kind: text (one line) or long (paragraph). */
export const FACTION_FIELDS = [
  ['name', 'Name', 'text'],
  ['kind', 'Kind', 'text'],
  ['leader', 'Led by', 'text'],
  ['size', 'Size and reach', 'text'],
  ['goal', 'Wants', 'long'],
  ['methods', 'How they work', 'long'],
  ['resources', 'Resources', 'text'],
  ['reputation', 'Reputation', 'text'],
  ['symbol', 'Symbol', 'text'],
  ['motto', 'Motto', 'text'],
  ['secret', 'Secret', 'long'],
]

export const STANDING_MIN = -100
export const STANDING_MAX = 100
export const clampStanding = (n) => clamp(Math.round(Number(n) || 0), STANDING_MIN, STANDING_MAX)

/** A word for a standing, for display only (the number is what counts). */
export function standingLabel(n) {
  const v = Number(n) || 0
  if (v <= -60) return 'Hostile'
  if (v <= -20) return 'Unfriendly'
  if (v < 20) return 'Neutral'
  if (v < 60) return 'Friendly'
  return 'Allied'
}

/*
 * Standing. Each character has their own score. The party's standing is the average of
 * its characters' scores (rounded), not stored. standing.party is the baseline: where a
 * character starts before they have a score of their own (someone who joins later, or a
 * character from before party standing became an average, when it was its own number).
 * A change for the party changes every character (and the baseline) by the same amount,
 * so the average moves by that amount too, unless someone hits -100 or 100.
 */
const characterStanding = (faction, id) => faction.standing?.characters?.[id] ?? faction.standing?.party ?? 0

/**
 * A faction's standing with the party ('party') or one character (their party id).
 * party: the campaign's party (campaign.party), needed for the party's average; with
 * nobody in the party, the party's standing is the baseline.
 */
export function standingOf(faction, who, party = []) {
  if (who !== 'party') return characterStanding(faction, who)
  if (!party.length) return faction.standing?.party ?? 0
  return Math.round(party.reduce((sum, m) => sum + characterStanding(faction, m.id), 0) / party.length)
}

/**
 * A faction's standing after a change for the party or one character: by delta, or to value.
 * For the party, every character (and the baseline) moves. Returns the new standing object.
 */
export function standingChanged(faction, who, party, { delta, value }) {
  const move = (n) => clampStanding(value !== undefined && value !== null ? value : n + (Number(delta) || 0))
  const base = faction.standing?.party ?? 0
  const characters = { ...(faction.standing?.characters || {}) }
  if (who !== 'party') return { party: base, characters: { ...characters, [who]: move(characterStanding(faction, who)) } }
  for (const m of party) characters[m.id] = move(characterStanding(faction, m.id))
  return { party: move(base), characters }
}

const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1)
const fill = (form, values) => form.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? '')
const textOf = (entry) => (typeof entry === 'string' ? entry : entry.text)
const any = (list, values) => list.some((x) => values.includes(x))

/* ---------- fitting rolls to the kind ---------- */

export const kindOf = (t, name) => t.kinds.find((k) => k.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null

/** Whether a table entry fits a faction with these tags. No tags (a kind the DM wrote): anything fits. */
export function fits(entry, tags) {
  if (typeof entry === 'string' || !tags) return true
  if (entry.tags && !any(entry.tags, tags)) return false
  if (entry.notTags && any(entry.notTags, tags)) return false
  return true
}

function choose(list, ctx = {}) {
  const pool = list.filter((e) => fits(e, ctx.tags))
  const from = pool.length ? pool : list.filter((e) => typeof e === 'string' || !e.tags)
  const weights = {}
  from.forEach((e, i) => (weights[i] = typeof e !== 'string' && e.prefer && ctx.tags && any(e.prefer, ctx.tags) ? 4 : 1))
  return from[Number(weightedPick(weights) ?? 0)] ?? pick(list)
}
const chooseText = (list, ctx) => textOf(choose(list, ctx))

/* ---------- the faction tree ---------- */

export const findFaction = (campaign, id) => (campaign.factions || []).find((f) => f.id === id) || null
export const childFactions = (campaign, id) => (campaign.factions || []).filter((f) => (f.parentId || null) === (id || null))

/** The faction and everything it belongs to, innermost first. */
export function factionAncestry(campaign, faction) {
  const chain = []
  const seen = new Set()
  let current = faction
  while (current && !seen.has(current.id)) {
    chain.push(current)
    seen.add(current.id)
    current = current.parentId ? findFaction(campaign, current.parentId) : null
  }
  return chain
}

/** Every subfaction of a faction, at any depth. */
export function subfactionIds(campaign, id) {
  const out = []
  const walk = (parent) => {
    for (const child of childFactions(campaign, parent)) {
      if (out.includes(child.id)) continue
      out.push(child.id)
      walk(child.id)
    }
  }
  walk(id)
  return out
}

/** "The Dockside Crew, the Black Hands" */
export const factionPath = (campaign, faction) =>
  factionAncestry(campaign, faction)
    .map((f) => f.name || 'Unnamed faction')
    .join(', ')

/** Short line for lists: "Thieves' guild · led by Guildmistress Vela Thorn". */
export function factionTagline(faction) {
  const bits = [faction.kind || 'Faction']
  // "A council of elders" reads "led by a council of elders"; names keep their capitals.
  if (faction.leader && faction.leader.length < 60) bits.push(`led by ${faction.leader.replace(/^(A|An|The|No|Whichever|Someone) /, (m) => m.toLowerCase())}`)
  return bits.join(' · ')
}

/**
 * What rolls for a faction have to fit: the kind it is, or (for a subfaction whose kind is
 * a unit like "Crew") the kind of the faction it belongs to. `parent`: whether it's a subfaction.
 */
export function factionContext(t, chain) {
  for (const f of chain) {
    const kind = kindOf(t, f.kind)
    if (kind) return { kind, tags: kind.tags, isSub: chain.length > 1 || !!chain[0]?.parentId }
  }
  return { kind: null, tags: null, isSub: chain.length > 1 || !!chain[0]?.parentId }
}

/** The context for a faction in a campaign (with what it belongs to). */
export function factionContextIn(t, campaign, faction) {
  const above = faction.parentId ? factionAncestry(campaign, findFaction(campaign, faction.parentId) || { id: '?' }).filter((f) => f.id !== '?') : []
  return factionContext(t, [faction, ...above])
}

/** The context for a new faction under `parentId` (null: a faction of its own). */
export function contextForFaction(t, campaign, parentId) {
  const parent = parentId ? findFaction(campaign, parentId) : null
  if (!parent) return { kind: null, tags: null, isSub: false }
  return { ...factionContext(t, factionAncestry(campaign, parent)), isSub: true }
}

/* ---------- names and leaders ---------- */

const surname = (t) => {
  if (!t.npc) return pick(['Thorne', 'Vance', 'Ashby', 'Marlow', 'Crane', 'Holloway'])
  return generateName(t.npc, 'human', Math.random() < 0.5 ? 'male' : 'female').split(' ').at(-1)
}

/** A noun as written in the tables: "Wolf|Wolves" or "Hand". */
const nounForms = (text) => {
  const [one, many] = text.split('|')
  return { one, many: many || `${one}s` }
}

function factionName(t, ctx) {
  const kind = ctx.kind
  const noun = nounForms(chooseText(t.names.nouns, ctx))
  const craft = pick(t.names.crafts)
  if (ctx.isSub) {
    const unit = ctx.unit || pick(kind?.subunits || ['Chapter', 'Cell', 'Circle'])
    const forms = [`The ${pick(t.names.subAdjectives)} ${unit}`, `The ${pick(t.names.subAdjectives)} ${unit}`, `The ${chooseText(t.names.adjectives, ctx)} ${unit}`, `The ${unit} of the ${noun.one}`]
    return pick(forms)
  }
  const form = pick(kind?.forms || ['The {adj} {noun}', 'The {word} of the {adj} {noun}', 'The {adj} {nouns}'])
  // "The {nouns} of the {adj} {noun}" needs two different nouns.
  let other = noun
  for (let i = 0; i < 10 && other.one === noun.one; i++) other = nounForms(chooseText(t.names.nouns, ctx))
  return fill(form, {
    adj: chooseText(t.names.adjectives, ctx),
    noun: form.includes('{nouns}') ? other.one : noun.one,
    nouns: noun.many,
    word: pick(kind?.words || ['Society', 'Order', 'Company', 'Circle']),
    surname: surname(t),
    virtue: pick(t.names.virtues),
    craft: `${craft[0]}’`,
    crafts: craft[0],
    place: pick(t.names.places),
  })
}

/**
 * Who leads it: an entry from the kind's leaders, or a subfaction's own leader (titled for
 * its kind). Returns { text, person }: person is null for a council or the like.
 */
function rollLeader(t, ctx) {
  const kind = ctx.kind
  const entry = ctx.isSub
    ? { text: '{title} {name}', titles: kind?.subTitles || { male: '', female: '' } }
    : kind
      ? pick(kind.leaders)
      : { text: '{name}' }
  if (!entry.text.includes('{name}')) return { text: entry.text, person: null }
  const gender = entry.female ? 'female' : entry.male ? 'male' : Math.random() < 0.5 ? 'male' : 'female'
  let raceKey = null
  let name
  if (t.npc) {
    const weights = {}
    for (const [key, race] of Object.entries(t.npc.races)) weights[key] = race.weight
    raceKey = weightedPick(weights) || 'human'
    name = generateName(t.npc, raceKey, gender)
  } else {
    name = surname(t)
  }
  const title = entry.titles?.[gender] || ''
  const job = kind?.leader || {}
  return {
    text: fill(entry.text, { title, name }).replace(/^\s+/, ''),
    person: {
      name,
      gender,
      raceKey,
      title,
      occupation: job.occupation?.[gender] || (typeof job.occupation === 'string' && job.occupation) || 'Faction leader',
      group: job.group || null,
      statBlock: job.statBlock || 'noble',
    },
  }
}

/** The person the Leader field names, if it still names them (the DM may have rewritten it). */
export function leaderOf(faction) {
  const person = faction.people?.leader
  return person && String(faction.leader || '').includes(person.name) ? person : null
}

/** Makes the leader a roster NPC (see personToNpc), noting what they lead. */
export const leaderToNpc = (npcTables, person, faction, generateNpc) => personToNpc(npcTables, person, faction, 'Leads', generateNpc)

/* ---------- rolling ---------- */

/** Which table each plain field rolls from, so `reconcileFaction` can check it still fits. */
const FIELD_TABLES = { size: 'sizes', goal: 'goals', methods: 'methods', resources: 'resources', reputation: 'reputations', symbol: 'symbols', motto: 'mottos', secret: 'secrets' }

/** Rolls one field of `faction`, fitting `ctx` (see factionContext). Returns the fields to change. */
export function rollFactionField(field, faction, t, ctx = {}) {
  if (FIELD_TABLES[field]) {
    const value = chooseText(t[FIELD_TABLES[field]], ctx)
    return { [field]: field === 'goal' || field === 'methods' || field === 'secret' ? `${value}.` : value }
  }
  switch (field) {
    case 'name':
      return { name: factionName(t, { ...ctx, unit: ctx.isSub ? faction.kind : undefined }) }
    case 'kind':
      return { kind: ctx.isSub ? pick(ctx.kind?.subunits || ['Chapter', 'Cell', 'Circle']) : pick(t.kinds).name }
    case 'leader': {
      const rolled = rollLeader(t, ctx)
      return { leader: rolled.text, people: { ...(faction.people || {}), leader: rolled.person } }
    }
    default:
      return {}
  }
}

/** An empty faction to fill in by hand. */
export function blankFaction(parentId = null) {
  const faction = { id: uid(), parentId, createdAt: Date.now(), notes: '', manual: true }
  for (const [field] of FACTION_FIELDS) faction[field] = ''
  return { ...faction, ...emptyLinks() }
}

const emptyLinks = () => ({ headquarters: null, activeIn: [], members: [], relations: [], standing: { party: 0, characters: {} } })

/**
 * Rolls a whole faction. Locked fields are kept from `previous`. ctx: what it has to fit
 * (contextForFaction). Options: { parentId, kind } (kind: a kind's name to roll as).
 */
export function generateFaction(t, { parentId = null, kind: wantKind } = {}, ctx = {}, previous = null, locked = new Set()) {
  let faction = { id: uid(), parentId, createdAt: Date.now(), notes: '', ...emptyLinks() }
  if (previous) {
    faction = { ...faction, parentId: previous.parentId ?? parentId, notes: previous.notes || '' }
    for (const field of locked) if (field in previous) faction[field] = previous[field]
    if (locked.has('leader') && previous.people?.leader) faction.people = { leader: previous.people.leader }
  }
  let own = { ...ctx, isSub: !!(faction.parentId || ctx.isSub) }
  // The kind goes first: everything else follows it.
  if (!locked.has('kind') || !previous) {
    const wanted = !own.isSub && wantKind && kindOf(t, wantKind)
    faction = { ...faction, ...(wanted ? { kind: wanted.name } : rollFactionField('kind', faction, t, own)) }
  }
  if (!own.isSub) {
    const kind = kindOf(t, faction.kind)
    own = { ...own, kind, tags: kind?.tags || null }
  }
  for (const [field] of FACTION_FIELDS) {
    if (field === 'kind' || (previous && locked.has(field))) continue
    faction = { ...faction, ...rollFactionField(field, faction, t, own) }
  }
  return faction
}

/**
 * After a change, re-rolls the unlocked fields that no longer fit: a new kind brings its
 * own name, leader and whatever table entries don't suit it. Fields the DM wrote (not from
 * the tables) are left alone. `changed`: the fields just changed.
 */
export function reconcileFaction(faction, t, ctx, locked = new Set(), changed = []) {
  let next = faction
  const free = (f) => !locked.has(f)
  if (changed.includes('kind')) {
    for (const f of ['name', 'leader']) if (free(f)) next = { ...next, ...rollFactionField(f, next, t, ctx) }
  }
  for (const [field, table] of Object.entries(FIELD_TABLES)) {
    if (!free(field)) continue
    const value = String(next[field] || '').replace(/\.$/, '').toLowerCase()
    const entry = t[table].find((e) => textOf(e).replace(/\.$/, '').toLowerCase() === value)
    if (entry && !fits(entry, ctx.tags)) next = { ...next, ...rollFactionField(field, next, t, ctx) }
  }
  return next
}

/** Kinds to offer in the Kind field: every kind for a faction, the units of its kind for a subfaction. */
export function kindOptions(t, ctx) {
  if (ctx.isSub) return [...new Set([...(ctx.kind?.subunits || []), 'Chapter', 'Cell', 'Circle', 'Branch'])]
  return t.kinds.map((k) => k.name)
}
