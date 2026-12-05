/**
 * Reads a pasted 5e stat block (from D&D Beyond, Roll20, a wiki, a PDF or your own
 * notes) into the same shape the SRD API returns, so homebrew creatures work
 * everywhere stat blocks do.
 *
 * Two steps, so a person can fix anything in between:
 *   parseStatBlock(text) -> { form, warnings }   text fields for the editor
 *   formToMonster(form)  -> monster               API-shaped stat block
 * and monsterToForm(monster) to edit a saved one.
 *
 * Handles 2014 blocks ("Armor Class 15 (natural armor)", "STR DEX CON… 18 (+4)…",
 * "Challenge 3 (700 XP)") and 2024 blocks ("AC 15", "Str 18 +4 +4", "CR 3 (XP 700; PB +2)").
 */
import { CR_XP, formatCR } from './rules'
import { uid } from './util'

const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan']
const ABILITY_KEYS = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma']
const ABILITY_SHORT = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']
const SECTION_HEADINGS = [
  ['actions', /^actions?$/i],
  ['bonus_actions', /^bonus actions?$/i],
  ['reactions', /^reactions?$/i],
  ['legendary_actions', /^legendary actions?$/i],
  ['mythic_actions', /^mythic actions?$/i],
  ['lair_actions', /^lair actions?$/i],
  ['description', /^(description|lore)$/i],
]

/** Page furniture from copying a web page: breadcrumbs ("Creatures » Plants » …") and image file names. */
const JUNK_LINE = /»|›|\.(jpe?g|png|gif|webp)$/i
/** Labels of the "header" lines between the abilities and the traits. */
const FIELD_LABELS = /^(Saving Throws|Saves|Skills|Damage Vulnerabilities|Vulnerabilities|Damage Resistances|Resistances|Damage Immunities|Immunities|Condition Immunities|Senses|Languages|Challenge|CR|Proficiency Bonus|Gear|Initiative)\b/i

export const EMPTY_FORM = {
  name: '',
  size: 'Medium',
  type: 'humanoid',
  subtype: '',
  alignment: 'unaligned',
  ac: '10',
  acNote: '',
  hp: '1',
  hpRoll: '',
  speed: '30 ft.',
  strength: '10',
  dexterity: '10',
  constitution: '10',
  intelligence: '10',
  wisdom: '10',
  charisma: '10',
  saves: '',
  skills: '',
  vulnerabilities: '',
  resistances: '',
  immunities: '',
  conditionImmunities: '',
  senses: 'passive Perception 10',
  languages: '—',
  cr: '0',
  traits: '',
  actions: '',
  bonusActions: '',
  reactions: '',
  legendary: '',
  description: '',
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** Unify the characters PDFs and web pages use for minus signs, dashes, quotes and spaces. */
function normalize(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[−‒–—](?=\s*\d)/g, '-') // minus/en/em dash before a number -> "-"
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
}

/** "1/2" -> 0.5, "3" -> 3 */
export function crNumber(text) {
  const t = String(text ?? '').trim()
  if (/^\d+\/\d+$/.test(t)) {
    const [a, b] = t.split('/').map(Number)
    return b ? a / b : 0
  }
  const n = Number(t)
  return Number.isFinite(n) ? n : 0
}

export function proficiencyForCr(cr) {
  if (cr < 5) return 2
  if (cr < 9) return 3
  if (cr < 13) return 4
  if (cr < 17) return 5
  if (cr < 21) return 6
  if (cr < 25) return 7
  if (cr < 29) return 8
  return 9
}

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** Splits "a, b; c" lists. Semicolons win (SRD style "bludgeoning, piercing, and slashing from nonmagical attacks"). */
function splitList(text) {
  const t = String(text || '').trim()
  if (!t || t === '—' || t === '-') return []
  const parts = t.includes(';') ? t.split(';') : t.split(',')
  return parts.map((p) => p.trim().replace(/^and\s+/i, '')).filter(Boolean)
}

/** "Dex +5, Wis +3" -> [{ name: 'DEX', value: 5 }] */
function parseBonuses(text) {
  const out = []
  for (const m of String(text || '').matchAll(/([A-Za-z][A-Za-z ()'-]*?)\s*([+-]\s*\d+)/g)) {
    out.push({ name: m[1].trim(), value: Number(m[2].replace(/\s/g, '')) })
  }
  return out
}

const SAVE_NAMES = { str: 'STR', strength: 'STR', dex: 'DEX', dexterity: 'DEX', con: 'CON', constitution: 'CON', int: 'INT', intelligence: 'INT', wis: 'WIS', wisdom: 'WIS', cha: 'CHA', charisma: 'CHA' }

/** "30 ft., fly 60 ft. (hover), swim 30 ft." -> { walk: '30 ft.', fly: '60 ft.', hover: true, swim: '30 ft.' } */
function parseSpeed(text) {
  const speed = {}
  for (const part of String(text || '').split(',')) {
    const p = part.trim()
    if (!p) continue
    if (/hover/i.test(p)) speed.hover = true
    const m = p.match(/^(walk|fly|swim|burrow|climb)?\s*(\d+\s*ft\.?)/i)
    if (m) speed[(m[1] || 'walk').toLowerCase()] = m[2].replace(/ft$/, 'ft.').replace(/\s+/, ' ')
  }
  return speed
}

function formatSpeed(speed = {}) {
  return Object.entries(speed)
    .filter(([k, v]) => v && k !== 'hover')
    .map(([k, v]) => (k === 'walk' ? v : `${k} ${v}${k === 'fly' && speed.hover ? ' (hover)' : ''}`))
    .join(', ')
}

/** "darkvision 60 ft., passive Perception 12" -> { darkvision: '60 ft.', passive_perception: 12 } */
function parseSenses(text) {
  const senses = {}
  for (const part of String(text || '').split(/[,;]/)) {
    const p = part.trim()
    const passive = p.match(/passive perception\s*(\d+)/i)
    if (passive) senses.passive_perception = Number(passive[1])
    else {
      const m = p.match(/^(blindsight|darkvision|tremorsense|truesight)\s+(.+)$/i)
      if (m) senses[m[1].toLowerCase()] = m[2].trim()
    }
  }
  return senses
}

function formatSenses(senses = {}) {
  return Object.entries(senses)
    .map(([k, v]) => (k === 'passive_perception' ? `passive Perception ${v}` : `${k} ${v}`))
    .join(', ')
}

/**
 * Paragraphs of "Name. Description" (as in a stat block) into [{ name, desc }].
 * A new entry starts on a line that begins with a short capitalised name and a full stop
 * (e.g. "Multiattack.", "Bite.", "Fire Breath (Recharge 5–6)."); other lines continue the
 * previous one (PDF line wraps). Text before the first entry is kept as `intro`.
 */
/** "Fire Breath (Recharge 5–6)", "Keen Sight and Smell": capitalised words (small words and brackets aside). */
function isTitle(name) {
  const words = name.replace(/\([^)]*\)/g, '').trim().split(/\s+/)
  return words.every((w) => /^[A-Z0-9]/.test(w) || /^(of|the|and|or|in|a|an|to|with|on|from|for|by|at)$/.test(w))
}

export function parseEntries(text) {
  const entries = []
  let intro = ''
  const lines = normalize(text).split('\n').map((l) => l.trim())
  for (const line of lines) {
    if (!line) {
      if (entries.length) entries[entries.length - 1].break = true
      continue
    }
    const m = line.match(/^([A-Z][^.!?]{0,70}?(?:\([^)]{0,40}\))?)\.\s+(.+)$/)
    const looksLikeName = m && m[1].split(/\s+/).length <= 9 && !/^(The|A|An|If|When|Each|It|This|On|At|Until)\s/.test(m[1]) && isTitle(m[1])
    if (looksLikeName) entries.push({ name: m[1].trim(), desc: m[2].trim() })
    else if (entries.length) {
      const last = entries[entries.length - 1]
      last.desc += (last.break ? '\n\n' : ' ') + line
      last.break = false
    } else intro += (intro ? ' ' : '') + line
  }
  return { intro, entries: entries.map(({ name, desc }) => ({ name, desc })) }
}

export function formatEntries(list = [], intro = '') {
  const body = list.map((e) => `${e.name}${e.usage ? ` (${formatUsage(e.usage)})` : ''}. ${e.desc}`).join('\n\n')
  return intro ? `${intro}\n\n${body}`.trim() : body
}

function formatUsage(usage) {
  if (usage.type === 'per day') return `${usage.times}/Day`
  if (usage.type === 'recharge on roll') return `Recharge ${usage.min_value}–6`
  return usage.type
}

/* ------------------------------------------------------------------ */
/* Text -> form                                                        */
/* ------------------------------------------------------------------ */

/** Lore lines into blank-line-separated paragraphs. */
const toParagraphText = (lines = []) =>
  lines
    .join('\n')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n')

/** Reads pasted stat block text into editor fields; `warnings` lists what couldn't be found. */
export function parseStatBlock(raw) {
  const text = normalize(raw)
    .split('\n')
    .filter((l) => !JUNK_LINE.test(l.trim()))
    .join('\n')
  const lines = text.split('\n').map((l) => l.trim())
  const nonEmpty = lines.filter(Boolean)
  const form = { ...EMPTY_FORM }
  const warnings = []
  const found = (re) => text.match(re)

  // Name: the first line that isn't the size/type line or a field.
  form.name = nonEmpty.find((l) => !new RegExp(`^(${SIZES.join('|')})\\b`, 'i').test(l) && !FIELD_LABELS.test(l)) || ''
  if (!form.name) warnings.push('No name found.')

  // "Large dragon (chromatic), chaotic evil" / "Medium or Small Humanoid (Wizard), Neutral"
  const typeLine = nonEmpty.find((l) => new RegExp(`^(${SIZES.join('|')})\\b`, 'i').test(l) && /,/.test(l))
  if (typeLine) {
    const m = typeLine.match(new RegExp(`^((?:${SIZES.join('|')})(?:\\s+or\\s+(?:${SIZES.join('|')}))?)\\s+([^,(]+?)\\s*(?:\\(([^)]+)\\))?\\s*,\\s*(.+)$`, 'i'))
    if (m) {
      form.size = SIZES.find((s) => s.toLowerCase() === m[1].split(/\s+/)[0].toLowerCase()) || 'Medium'
      form.type = m[2].trim().toLowerCase()
      form.subtype = (m[3] || '').trim()
      form.alignment = m[4].trim().toLowerCase()
    }
  } else warnings.push('No size / type / alignment line found.')

  // Armor class
  const ac = found(/(?:^|\n)\s*(?:Armor Class|AC)\s*:?\s*(\d+)\s*(?:\(([^)]+)\))?/i)
  if (ac) {
    form.ac = ac[1]
    form.acNote = (ac[2] || '').trim()
  } else warnings.push('No Armor Class found.')

  // Hit points
  const hp = found(/(?:^|\n)\s*(?:Hit Points|HP)\s*:?\s*(\d+)\s*(?:\(([^)]+)\))?/i)
  if (hp) {
    form.hp = hp[1]
    form.hpRoll = (hp[2] || '').replace(/\s+/g, '')
  } else warnings.push('No Hit Points found.')

  // Speed
  const speed = found(/(?:^|\n)\s*Speed\s*:?\s*([^\n]+)/i)
  if (speed) form.speed = speed[1].trim()

  // Ability scores: labelled ("STR 18 (+4)", "Str 18 +4 +4") or a STR…CHA header followed by six scores.
  const scores = {}
  // Abbreviated ("STR 18") or spelled out, as in table pastes ("Strength\t18\t+4").
  for (const m of text.matchAll(/\b(STR|DEX|CON|INT|WIS|CHA)(?:ength|terity|stitution|elligence|dom|risma)?\b\s*:?\s*(\d{1,2})\b/gi)) {
    const key = ABILITY_KEYS[ABILITY_SHORT.indexOf(m[1].toUpperCase())]
    if (!(key in scores)) scores[key] = m[2]
  }
  // A STR…CHA header row followed by the numbers can fake one labelled match ("CHA\n23"),
  // so labels only count if all six matched; otherwise read the six scores in order.
  if (Object.keys(scores).length < 6) {
    for (const k of Object.keys(scores)) delete scores[k]
    const header = text.search(/\bSTR\b/i)
    if (header >= 0) {
      const after = text.slice(header)
      const stop = after.search(/\n\s*(?:Saving Throws|Saves|Skills|Damage|Condition|Senses|Languages|Challenge|CR)\b/i)
      const chunk = stop > 0 ? after.slice(0, stop) : after.slice(0, 400)
      // Unsigned numbers that aren't modifiers: "18 (+4)" keeps 18, skips +4.
      const nums = [...chunk.matchAll(/(^|[^+\-\d(])(\d{1,2})\b(?!\s*\))/g)].map((m) => m[2])
      ABILITY_KEYS.forEach((k, i) => {
        if (!(k in scores) && nums[i] !== undefined) scores[k] = nums[i]
      })
    }
  }
  ABILITY_KEYS.forEach((k) => (form[k] = scores[k] || '10'))
  if (Object.keys(scores).length < 6) warnings.push('Some ability scores were missing (set to 10).')

  // Header lines
  const field = (re) => (found(re)?.[1] || '').trim()
  form.saves = field(/(?:^|\n)\s*(?:Saving Throws|Saves)\s*:?\s*([^\n]+)/i)
  form.skills = field(/(?:^|\n)\s*Skills\s*:?\s*([^\n]+)/i)
  form.vulnerabilities = field(/(?:^|\n)\s*(?:Damage )?Vulnerabilities\s*:?\s*([^\n]+)/i)
  form.resistances = field(/(?:^|\n)\s*(?:Damage )?Resistances\s*:?\s*([^\n]+)/i)
  // 2024 blocks merge damage and condition immunities on one "Immunities" line, split by ";".
  const damageImm = field(/(?:^|\n)\s*Damage Immunities\s*:?\s*([^\n]+)/i)
  const condImm = field(/(?:^|\n)\s*Condition Immunities\s*:?\s*([^\n]+)/i)
  const merged = !damageImm && !condImm ? field(/(?:^|\n)\s*Immunities\s*:?\s*([^\n]+)/i) : ''
  if (merged) {
    const [dmg, cond] = merged.split(';')
    form.immunities = (dmg || '').trim()
    form.conditionImmunities = (cond || '').trim()
  } else {
    form.immunities = damageImm
    form.conditionImmunities = condImm
  }
  form.senses = field(/(?:^|\n)\s*Senses\s*:?\s*([^\n]+)/i) || form.senses
  form.languages = field(/(?:^|\n)\s*Languages\s*:?\s*([^\n]+)/i) || form.languages

  const cr = found(/(?:^|\n)\s*(?:Challenge(?: Rating)?|CR)\s*:?\s*(\d+(?:\/\d+)?)/i)
  if (cr) form.cr = cr[1]
  else warnings.push('No challenge rating found (set to 0).')

  // Everything after the header lines: traits, then each titled section.
  const bodyStart = (() => {
    let last = -1
    lines.forEach((l, i) => {
      if (FIELD_LABELS.test(l) || /^(Armor Class|AC|Hit Points|HP|Speed)\b/i.test(l)) last = i
    })
    return last + 1
  })()
  const sections = { traits: [] }
  let current = 'traits'
  for (const line of lines.slice(bodyStart)) {
    const heading = SECTION_HEADINGS.find(([, re]) => re.test(line.replace(/[:.]$/, '')))
    if (heading) {
      current = heading[0]
      sections[current] = sections[current] || []
      continue
    }
    sections[current].push(line)
  }
  const block = (key) => (sections[key] || []).join('\n').trim()
  form.traits = block('traits')
  form.actions = block('actions')
  form.bonusActions = block('bonus_actions')
  form.reactions = block('reactions')
  form.legendary = block('legendary_actions')
  // Mythic and lair actions have no place in the SRD shape; keep them readable in the description.
  const extra = [
    block('mythic_actions') && `Mythic Actions\n${block('mythic_actions')}`,
    block('lair_actions') && `Lair Actions\n${block('lair_actions')}`,
  ].filter(Boolean)
  form.description = [toParagraphText(sections.description), ...extra].filter(Boolean).join('\n\n')
  if (!form.actions) warnings.push('No Actions section found.')

  return { form, warnings }
}

/* ------------------------------------------------------------------ */
/* Form <-> monster                                                    */
/* ------------------------------------------------------------------ */

/** Builds an API-shaped stat block from the editor's fields. Keeps `index` when editing. */
export function formToMonster(form, existing = null) {
  const cr = crNumber(form.cr)
  const pb = proficiencyForCr(cr)
  const abilities = Object.fromEntries(ABILITY_KEYS.map((k) => [k, Math.max(1, Math.min(30, Number(form[k]) || 10))]))
  const saves = parseBonuses(form.saves).map(({ name, value }) => {
    const short = SAVE_NAMES[name.toLowerCase()] || name.toUpperCase().slice(0, 3)
    return { value, proficiency: { index: `saving-throw-${short.toLowerCase()}`, name: `Saving Throw: ${short}` } }
  })
  const skills = parseBonuses(form.skills).map(({ name, value }) => ({
    value,
    proficiency: { index: `skill-${slug(name)}`, name: `Skill: ${name.replace(/\b\w/g, (c) => c.toUpperCase())}` },
  }))
  const traits = parseEntries(form.traits)
  const legendary = parseEntries(form.legendary)
  const name = form.name.trim() || 'Unnamed creature'
  return {
    index: existing?.index || `hb-${slug(name) || 'creature'}-${uid().slice(0, 6)}`,
    name,
    homebrew: true,
    size: form.size || 'Medium',
    type: (form.type || 'humanoid').trim().toLowerCase(),
    subtype: form.subtype?.trim() || null,
    alignment: form.alignment?.trim() || 'unaligned',
    armor_class: [{ type: form.acNote ? 'armor' : 'dex', value: Number(form.ac) || 10, desc: form.acNote?.trim() || undefined }],
    hit_points: Math.max(1, Number(form.hp) || 1),
    hit_points_roll: form.hpRoll?.trim() || null,
    speed: parseSpeed(form.speed),
    ...abilities,
    proficiencies: [...saves, ...skills],
    // Damage types in lowercase like the SRD ("fire", not "Fire"), so filters and highlights match.
    damage_vulnerabilities: splitList(form.vulnerabilities).map((d) => d.toLowerCase()),
    damage_resistances: splitList(form.resistances).map((d) => d.toLowerCase()),
    damage_immunities: splitList(form.immunities).map((d) => d.toLowerCase()),
    condition_immunities: splitList(form.conditionImmunities).map((c) => ({ index: slug(c), name: c.replace(/\b\w/g, (ch) => ch.toUpperCase()) })),
    senses: parseSenses(form.senses),
    languages: form.languages?.trim() || '—',
    challenge_rating: cr,
    proficiency_bonus: pb,
    xp: CR_XP[cr] ?? 0,
    special_abilities: traits.entries,
    actions: parseEntries(form.actions).entries,
    bonus_actions: parseEntries(form.bonusActions).entries,
    reactions: parseEntries(form.reactions).entries,
    legendary_desc: legendary.intro || undefined,
    legendary_actions: legendary.entries,
    desc: [traits.intro, form.description?.trim()].filter(Boolean).join('\n\n') || undefined,
    image: null,
    createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
  }
}

/** A saved stat block back into editor fields. */
export function monsterToForm(m) {
  const ac = m.armor_class?.[0]
  const profs = m.proficiencies || []
  const bonus = (prefix) =>
    profs
      .filter((p) => p.proficiency.name.startsWith(prefix))
      .map((p) => `${p.proficiency.name.replace(prefix, '')} ${p.value >= 0 ? '+' : ''}${p.value}`)
      .join(', ')
  return {
    ...EMPTY_FORM,
    name: m.name || '',
    size: m.size || 'Medium',
    type: m.type || '',
    subtype: m.subtype || '',
    alignment: m.alignment || '',
    ac: String(ac?.value ?? 10),
    acNote: ac?.desc || (ac?.armor || []).map((a) => a.name).join(', ') || (ac?.type === 'natural' && !m.homebrew ? 'natural armor' : ''),
    hp: String(m.hit_points ?? 1),
    hpRoll: m.hit_points_roll || '',
    speed: formatSpeed(m.speed),
    ...Object.fromEntries(ABILITY_KEYS.map((k) => [k, String(m[k] ?? 10)])),
    saves: bonus('Saving Throw: '),
    skills: bonus('Skill: '),
    vulnerabilities: (m.damage_vulnerabilities || []).join('; '),
    resistances: (m.damage_resistances || []).join('; '),
    immunities: (m.damage_immunities || []).join('; '),
    conditionImmunities: (m.condition_immunities || []).map((c) => c.name || c).join(', '),
    senses: formatSenses(m.senses),
    languages: m.languages || '—',
    cr: formatCR(m.challenge_rating ?? 0),
    traits: formatEntries(m.special_abilities),
    actions: formatEntries(m.actions),
    bonusActions: formatEntries(m.bonus_actions),
    reactions: formatEntries(m.reactions),
    legendary: formatEntries(m.legendary_actions, m.legendary_desc),
    description: m.desc || '',
  }
}
