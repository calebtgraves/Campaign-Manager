/**
 * The character builder's rules engine: works out a character's sheet from their choices
 * (lib/character.js) and the rules data (public/data/character-srd.json, plus homebrew
 * later). "Guided with overrides": every number is computed, and anything the player typed
 * over (character.overrides[key]) wins. derive() also lists the choices still to make.
 *
 * Rules data, after indexRules(): { races, classes, backgrounds, feats } (by index), plus
 * features and traits (by index), skills and languages (lists). A "choice" is
 * { id, label, choose, kind, from: [{ index, name }] }; the picks are character.choices[id].
 */
import { ABILITIES, ABILITY_NAMES } from './character'
import { featEffects } from './featEffects'
import { featureUses } from './featureUses'

export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8]
export const POINT_BUY_COST = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 }
export const POINT_BUY_BUDGET = 27
export const MAX_LEVEL = 20

export const abilityMod = (score) => Math.floor((Number(score) - 10) / 2)
export const signed = (n) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`)
export const proficiencyBonusFor = (level) => Math.ceil(Math.max(1, level) / 4) + 1

/** How each SRD class casts. full / half count towards multiclass slots; pact (warlock) has its own. */
export const CASTER_TYPE = { bard: 'full', cleric: 'full', druid: 'full', sorcerer: 'full', wizard: 'full', paladin: 'half', ranger: 'half', warlock: 'pact' }
/** Classes that prepare spells each day: how many = ability mod + class level (full) or half of it (half). */
export const PREPARES = { cleric: 'full', druid: 'full', wizard: 'full', paladin: 'half' }

/** PHB multiclass spellcaster table: slots per spell level for a combined caster level. */
const MULTICLASS_SLOTS = [
  [],
  [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
]
const nineSlots = (list) => Array.from({ length: 9 }, (_, i) => list[i] || 0)

/** A background of your own: the SRD has only one, and the rules allow making one up. */
export const CUSTOM_BACKGROUND = 'custom'

/** Limited-use class resources, from the class tables' class-specific columns. */
// match: the feature the tracker sits beside on the sheet (by name).
const RESOURCES = {
  rage_count: { label: 'Rage', reset: 'long', match: /^rage$/i },
  ki_points: { label: 'Ki points', reset: 'short', match: /^ki$/i },
  sorcery_points: { label: 'Sorcery points', reset: 'long', match: /^font of magic$/i },
  channel_divinity_charges: { label: 'Channel Divinity', reset: 'short', match: /^channel divinity/i },
  action_surges: { label: 'Action Surge', reset: 'short', match: /^action surge/i },
  indomitable_uses: { label: 'Indomitable', reset: 'long', match: /^indomitable/i },
  wild_shape_max_cr: null,
}

/** Proficiencies some SRD features give that the API only describes in words. */
const FEATURE_PROFICIENCIES = {
  'bonus-proficiency': [{ index: 'heavy-armor', name: 'Heavy Armor' }], // Life Domain
}

/** Rules data by index, for derive(). Homebrew entries (same shapes) override SRD ones with the same index. */
/**
 * The rules data indexed for derive(): the SRD plus homebrew from the library
 * ({ races, subraces, classes, subclasses, backgrounds, feats }). Homebrew subraces and
 * subclasses join the race or class they name (SRD or homebrew); the traits and features
 * homebrew carries (traitDefs, featureDefs) join the trait and feature indexes.
 */
export function indexRules(srd, homebrew = {}) {
  const byIndex = (list) => Object.fromEntries(list.map((x) => [x.index, x]))
  const hb = (key) => (Array.isArray(homebrew[key]) ? homebrew[key] : [])
  const defs = (list, key) => list.flatMap((x) => x[key] || [])
  const subraces = hb('subraces')
  const subclasses = hb('subclasses')
  const races = [...srd.races, ...hb('races')].map((r) => {
    const extra = subraces.filter((s) => s.race === r.index)
    return extra.length ? { ...r, subraces: [...(r.subraces || []), ...extra] } : r
  })
  const classes = [...srd.classes, ...hb('classes')].map((k) => {
    const extra = subclasses.filter((s) => s.class === k.index)
    return extra.length ? { ...k, subclasses: [...(k.subclasses || []), ...extra] } : k
  })
  const backgrounds = [...srd.backgrounds, ...hb('backgrounds')]
  const feats = [...srd.feats, ...hb('feats')]
  const traits = { ...srd.traits }
  for (const t of defs([...hb('races'), ...subraces], 'traitDefs')) traits[t.index] = { ...t, homebrew: true }
  const features = { ...srd.features }
  for (const f of defs([...hb('classes'), ...subclasses], 'featureDefs')) features[f.index] = { ...f, homebrew: true }
  return {
    races: byIndex(races),
    classes: byIndex(classes),
    backgrounds: byIndex(backgrounds),
    feats: byIndex(feats),
    features,
    traits,
    skills: srd.skills,
    languages: srd.languages,
    equipmentCategories: srd.equipmentCategories || {},
    list: { races, classes, backgrounds, feats },
  }
}

/**
 * Whether a race needs a subrace picked. An SRD race that only has homebrew subraces
 * (a homebrew variant human) can be played without one.
 */
export const needsSubrace = (race) => !!race && (race.subraces || []).some((s) => !s.homebrew || race.homebrew)

/** The proficiency index of a skill ('stealth' -> 'skill-stealth'). */
export const skillProficiency = (skillIndex) => `skill-${skillIndex}`

/** Average hit points for a level after the first. */
export const averageHp = (hitDie) => hitDie / 2 + 1

/** The picks made for a choice, as an array. */
export const picksOf = (character, id) => (Array.isArray(character.choices[id]) ? character.choices[id] : [])

/** The ability score increases or feat taken at one Ability Score Improvement. */
/** Whether an Ability Score Improvement is fully chosen: a feat picked, or both +1s placed. */
export const asiDone = (v) => !!v && (v.feat !== undefined ? !!v.feat : Object.values(v.scores || {}).reduce((s, n) => s + (Number(n) || 0), 0) >= 2)

export const asiOf = (character, id) => {
  const v = character.choices[id]
  return v && !Array.isArray(v) && typeof v === 'object' ? v : null
}

/* ---------- the rules text shown with each choice ---------- */

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six']
const numberWord = (n) => NUMBER_WORDS[n] || String(n)
const firstParagraph = (text) => String(text || '').split(/\n\s*\n/)[0].trim()
const firstSentence = (text) => (String(text || '').match(/^.*?[.!?](\s|$)/)?.[0] || String(text || '')).trim()
const article = (word) => (/^[aeiou]/i.test(word) ? 'an' : 'a')
/** "As a half-elf, you can speak…" (text starting "You …" is lower-cased to fit). */
const asA = (name, text) => {
  if (!text) return ''
  const t = /^you\b/i.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text
  return `As ${article(name)} ${name.toLowerCase()}, ${t}`
}
const listWords = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

const wordNumber = (w) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS.indexOf(String(w).toLowerCase()))

/**
 * The choices a class feature asks for: its own (feature.choice / feature.choices, which the
 * SRD snapshot fills in, including ones the API only gives in words), or, for a homebrew
 * feature with none, the skills or languages "of your choice" its text names.
 */
export function featureChoicesOf(f, skills, languages) {
  const own = [f.choice, ...(f.choices || [])].filter(Boolean)
  if (own.length) return own
  const text = String(f.desc || '')
  const out = []
  const sk = text.match(/proficiency (?:in|with) (\w+) skills? of your choice/i)
  if (sk && wordNumber(sk[1]) > 0) out.push({ id: `feature:${f.index}:skills`, label: `${f.name}: skills`, choose: wordNumber(sk[1]), kind: 'proficiency', from: skills.map((s) => ({ index: skillProficiency(s.index), name: `Skill: ${s.name}` })) })
  const lang = text.match(/learn (\w+) (?:additional |extra )?languages? of your choice/i)
  if (lang && wordNumber(lang[1]) > 0) out.push({ id: `feature:${f.index}:languages`, label: `${f.name}: languages`, choose: wordNumber(lang[1]), kind: 'language', from: languages.map((l) => ({ index: l.index, name: l.name })) })
  return out
}

/**
 * Proficiencies a homebrew trait or feature gives in words: "You are proficient in Stealth",
 * "You gain proficiency with light armor and shields", "You have proficiency in Wisdom saving
 * throws". Lists with "or" or "of your choice" are choices (featureChoicesOf), not grants.
 * Names are matched to the rules' own proficiencies (skills, armor, weapons, tools), so they
 * count the same as an SRD grant; anything else is kept by name (a tool, a weapon).
 */
export function proficienciesInText(text, rules) {
  const out = []
  const known = new Map()
  for (const p of [...rules.list.classes.flatMap((k) => [...(k.proficiencies || []), ...(k.multiclass?.proficiencies || [])]), ...rules.list.backgrounds.flatMap((b) => b.proficiencies || []), ...rules.list.races.flatMap((r) => r.proficiencies || [])]) if (p?.name) known.set(p.name.toLowerCase(), p)
  for (const sk of rules.skills) known.set(sk.name.toLowerCase(), { index: skillProficiency(sk.index), name: `Skill: ${sk.name}` })
  for (const a of ABILITIES) known.set(`${ABILITY_NAMES[a].toLowerCase()} saving throws`, { index: `saving-throw-${a}`, name: `Saving Throw: ${ABILITY_NAMES[a]}` })
  const re = /\byou (?:are|become) proficient (?:in|with) ([^.;]+)|\byou (?:gain|have|also gain) proficiency (?:in|with) ([^.;]+)/gi
  for (const m of String(text || '').matchAll(re)) {
    const list = (m[1] || m[2]).replace(/\s*\(.*?\)/g, '')
    if (/\bor\b|of your choice|\bany\b|\b(?:one|two|three|four)\b/i.test(list)) continue
    for (let part of list.split(/,|\band\b/)) {
      part = part.trim().replace(/^(?:the|all)\s+/i, '').replace(/\s+skills?$/i, '').replace(/^(?:the )?\s*/, '').trim()
      if (!part || part.split(' ').length > 4) continue
      const key = part.toLowerCase()
      const hit = known.get(key) || known.get(key.replace(/s$/, '')) || known.get(`${key}s`) || (key === 'shield' && known.get('shields'))
      out.push(hit || { index: slug(part), name: part.charAt(0).toUpperCase() + part.slice(1) })
    }
  }
  return out
}
const slug = (x) => String(x).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function raceChoiceText(race, ch) {
  if (ch.kind === 'language') return asA(race.name, firstSentence(race.languageDesc) || 'you know one extra language of your choice.')
  if (ch.kind === 'ability') {
    const fixed = Object.entries(race.abilityBonuses || {}).map(([a, n]) => `${ABILITY_NAMES[a]} score increases by ${n}`)
    const bonus = ch.from[0]?.bonus || 1
    const picked = `${numberWord(ch.choose)} ${fixed.length ? 'other ' : ''}ability scores of your choice each increase by ${bonus}`
    return asA(race.name, fixed.length ? `your ${listWords(fixed)}, and ${picked}.` : `${picked}.`)
  }
  return ''
}

/**
 * Everything the sheet shows, worked out from the character's choices. Pure.
 * Returns the sheet plus `choices` (every choice the build asks for, by step, with its picks)
 * and `computed` (the value before any override, for keys the player overrode).
 */
const isExtraFeatChoice = (ch) => String(ch.asiId || '').startsWith('extra-feat:')

const FEAT_SPELL_LABELS = ['Cantrips', '1st-level spell', '2nd-level spell', '3rd-level spell', '4th-level spell', '5th-level spell', '6th-level spell', '7th-level spell', '8th-level spell', '9th-level spell']

export function derive(character, rules) {
  const c = character
  const overrides = c.overrides || {}
  const computed = {}
  const ov = (key, value) => {
    if (overrides[key] === undefined || overrides[key] === null || overrides[key] === '') return value
    computed[key] = value
    return overrides[key]
  }

  const race = c.race ? rules.races[c.race.index] : null
  const subrace = race && c.race.subrace ? race.subraces.find((s) => s.index === c.race.subrace.index) || null : null
  const classes = c.classes
    .map((k, i) => {
      const def = rules.classes[k.index]
      if (!def) return null
      const level = Math.max(1, Math.min(MAX_LEVEL, Number(k.level) || 1))
      // With only one subclass to choose from (as in the SRD), it's taken once the class reaches its level.
      const only = def.subclasses.length === 1 && def.subclassLevel && level >= def.subclassLevel ? def.subclasses[0] : null
      const found = (k.subclass ? def.subclasses.find((s) => s.index === k.subclass.index) : null) || only
      // Spells that belong to one option of the subclass's choice (a Circle of the Land's land) only come with that pick.
      const picked = (found?.choices || []).flatMap((ch) => picksOf(c, ch.id))
      const subclass = found?.spells?.some((sp) => sp.when) ? { ...found, spells: found.spells.filter((sp) => !sp.when || picked.includes(sp.when)) } : found
      return { ...k, def, level, subclass, subclassAuto: !k.subclass && !!only, first: i === 0 }
    })
    .filter(Boolean)
  const level = classes.reduce((sum, k) => sum + k.level, 0)
  const background = c.background?.index === CUSTOM_BACKGROUND ? { index: CUSTOM_BACKGROUND, name: c.background.name || 'Custom background', custom: true } : c.background ? rules.backgrounds[c.background.index] || null : null

  /* ---------- the choices the build asks for ---------- */

  const choices = { race: [], class: [], background: [], abilities: [] }
  const ask = (step, choice, source, owner = null, desc = '') => choice && choices[step].push({ ...choice, step, source, owner, desc, picks: picksOf(c, choice.id) })

  // A homebrew trait without proficiencies of its own gives the ones its text names (proficienciesInText).
  const textProfs = (x) => (x.proficiencies?.length || !x.homebrew ? x.proficiencies || [] : proficienciesInText(x.desc, rules))
  const raceTraits = [...(race?.traits || []), ...(subrace?.traits || [])].map((i) => rules.traits[i]).filter(Boolean).map((t) => (t.homebrew ? { ...t, proficiencies: textProfs(t) } : t))
  if (race) {
    for (const ch of race.choices) ask(ch.kind === 'ability' ? 'abilities' : 'race', ch, race.name, null, raceChoiceText(race, ch))
    for (const ch of subrace?.choices || []) ask('race', ch, subrace.name, null, ch.kind === 'language' ? asA(subrace.name, 'you can speak, read, and write one extra language of your choice.') : '')
    for (const t of raceTraits) {
      const of = subrace?.traits?.includes(t.index) ? subrace : race
      for (const ch of t.choices) ask('race', ch, t.name, null, asA(of.name, firstParagraph(t.desc)))
    }
  }

  /** Features a class has by its level (and its subclass's), each with its chosen sub-features. */
  const classFeatures = []
  const takenFeats = new Set()
  const chosenFeatSpells = [] // spells picked for a feat (spellChoice) or a class feature (Magical Secrets)
  const spellMarks = {} // spell index -> what marks it (Spell Mastery, Signature spell)
  const knownTaken = {} // class index -> spells known used up by feature picks (Magical Secrets)
  const optionPicks = {} // feature index -> the names picked for its option choice (Favored enemy: Undead)
  /**
   * Asks a class feature's choices. Invocations' count follows the class table (countBy) and
   * their prerequisites (level, a pact boon, a spell) limit the list; a feature picked here
   * that asks something of its own (Pact of the Tome's cantrips) is asked too.
   */
  const askFeatureChoices = (f, k, source, depth = 0) => {
    for (const base of featureChoicesOf(f, rules.skills, rules.languages)) {
      const row = k.def.levels[k.level - 1]?.classSpecific || {}
      const ch = { ...base, ...(base.countBy && row[base.countBy] !== undefined && { choose: row[base.countBy] }) }
      const picks = picksOf(c, ch.id)
      if (ch.kind === 'feature') {
        const have = (index) => k.def.levels.some((lv) => lv.level <= k.level && lv.features.includes(index)) || Object.values(c.choices || {}).some((v) => Array.isArray(v) && v.includes(index))
        const knows = (index) => (c.spells.list || []).some((sp) => sp.index === index)
        ch.from = ch.from.filter((o) => {
          const req = rules.features[o.index]?.requires
          if (!req || picks.includes(o.index)) return true
          return (!req.level || k.level >= req.level) && (!req.feature || have(req.feature)) && (!req.spell || knows(req.spell))
        })
      }
      if (!ch.choose) continue
      ask('class', ch, source, k.index, depth ? '' : firstParagraph(f.desc))
      if (ch.kind === 'spell') {
        for (const index of picks) {
          if (ch.marks) spellMarks[index] = ch.marks
          else chosenFeatSpells.push({ index, name: index, level: ch.spellFrom?.level ?? null, feat: ch.label, class: k.index })
        }
        if (ch.countsAsKnown) knownTaken[k.index] = (knownTaken[k.index] || 0) + ch.choose
      }
      if (ch.kind === 'option' && picks.length) optionPicks[f.index] = [...(optionPicks[f.index] || []), ...picks.map((p) => ch.from.find((o) => o.index === p)?.name || p)]
      if (ch.kind === 'feature' && depth < 2) for (const p of picks) if (rules.features[p]) askFeatureChoices(rules.features[p], k, `${rules.features[p].name} (${k.def.name})`, depth + 1)
    }
  }
  const featTaken = [] // { feat, fx: featEffects(feat), asiId, ability: its ability choice id }
  /**
   * A feat taken (at an Ability Score Improvement, or given): what its text says it does
   * (featEffects), with any choices it asks for listed under where it was taken (asiId: the
   * improvement's id, or extra-feat:<id>). The same feat twice only counts once.
   */
  const takeFeat = (index, hostId, owner = null) => {
    const feat = !takenFeats.has(index) ? rules.feats[index] : null
    if (!feat) return
    takenFeats.add(feat.index)
    const fx = featEffects(feat)
    const base = `feat:${hostId}:${feat.index}`
    const taken = { feat, fx, asiId: hostId }
    if (fx.abilities.choose) {
      const { count, amount, from } = fx.abilities.choose
      taken.ability = `${base}:ability`
      ask('abilities', { id: taken.ability, asiId: hostId, fromFeat: true, label: `${feat.name}: ability score`, choose: count, kind: 'ability', from: from.map((a) => ({ index: a, name: ABILITY_NAMES[a], bonus: amount })) }, feat.name, owner, `Increase ${count === 1 ? 'one' : numberWord(count)} of these by ${amount}, to a maximum of 20.`)
    }
    if (fx.skills) ask('abilities', { id: `${base}:skills`, asiId: hostId, label: `${feat.name}: skills`, choose: fx.skills, kind: 'proficiency', from: rules.skills.map((s) => ({ index: skillProficiency(s.index), name: `Skill: ${s.name}` })) }, feat.name, owner)
    if (fx.expertise) ask('abilities', { id: `${base}:expertise`, asiId: hostId, label: `${feat.name}: expertise`, choose: fx.expertise, kind: 'expertise', from: rules.skills.map((s) => ({ index: skillProficiency(s.index), name: `Skill: ${s.name}` })) }, feat.name, owner)
    if (fx.languages) ask('abilities', { id: `${base}:languages`, asiId: hostId, label: `${feat.name}: languages`, choose: fx.languages, kind: 'language', from: rules.languages.map((l) => ({ index: l.index, name: l.name })) }, feat.name, owner)
    // Spells picked from a class's list: { lists: [class indexes], picks: [{ level, count }] }.
    // With several lists the player picks one first; the spells' options are filled in by the
    // builder from the spell list (spellFrom), since derive has no spell data.
    const sc = feat.spellChoice || (fx.spellChoice && { ...fx.spellChoice, lists: fx.spellChoice.lists.filter((i) => rules.classes[i]) })
    if (sc?.lists?.length && sc.picks?.length) {
      const listId = `${base}:spell-list`
      if (sc.lists.length > 1) ask('abilities', { id: listId, asiId: hostId, label: `${feat.name}: spell list`, choose: 1, kind: 'spell-list', from: sc.lists.map((i) => ({ index: i, name: rules.classes[i]?.name || i })) }, feat.name, owner)
      const list = sc.lists.length > 1 ? picksOf(c, listId)[0] : sc.lists[0]
      if (list) {
        for (const p of sc.picks) {
          const id = `${base}:spells:${p.level}`
          ask('abilities', { id, asiId: hostId, label: `${feat.name}: ${FEAT_SPELL_LABELS[p.level] || 'spells'}`, choose: p.count, kind: 'spell', from: [], spellFrom: { class: rules.classes[list]?.name || list, level: p.level } }, feat.name, owner)
          for (const index of picksOf(c, id)) chosenFeatSpells.push({ index, name: index, level: p.level, feat: feat.name })
        }
      }
    }
    featTaken.push(taken)
  }
  for (const k of classes) {
    const proficiencyChoices = k.first ? k.def.choices : k.def.multiclass?.choices || []
    for (const ch of proficiencyChoices) {
      // The API's label is "Choose four from Acrobatics, Athletics, …": shorten it and say it as text.
      const skills = ch.from.every((o) => o.index.startsWith('skill-'))
      const ofYourChoice = /of your choice$/i.test(ch.label)
      const label = skills ? 'Skill proficiencies' : ofYourChoice ? ch.label.replace(/ of your choice$/i, '').replace(/^\w+ /, '').replace(/^./, (x) => x.toUpperCase()) : ch.label
      const desc = skills ? `you're proficient in ${numberWord(ch.choose)} skills from this list.` : ofYourChoice ? `you're proficient with ${ch.label.charAt(0).toLowerCase()}${ch.label.slice(1)}.` : ''
      ask('class', { ...ch, label }, k.def.name, k.index, desc && asA(k.first ? k.def.name : `${k.def.name} (multiclassing)`, desc))
    }
    const indexes = []
    for (const lv of k.def.levels) if (lv.level <= k.level) indexes.push(...lv.features.map((f) => [f, lv.level, `classes:${k.index}`]))
    for (const lv of k.subclass?.levels || []) if (lv.level <= k.level) indexes.push(...lv.features.map((f) => [f, lv.level, `subclasses:${k.subclass.index}`]))
    // A subclass's own choices (Circle of the Land: which land, which picks its circle spells).
    for (const ch of k.subclass?.choices || []) ask('class', ch, k.subclass.name, k.index)
    for (const [index, lv, from] of indexes) {
      const f = rules.features[index]
      if (!f) continue
      classFeatures.push({ ...f, level: lv, source: k.def.name, classIndex: k.index, from })
      askFeatureChoices(f, k, `${f.name} (${k.def.name} ${lv})`)
    }
    for (const lv of k.def.levels) {
      if (lv.level > k.level || !lv.asi) continue
      const id = `asi:${k.index}:${lv.level}`
      const value = asiOf(c, id)
      choices.abilities.push({ id, kind: 'asi', label: `Ability Score Improvement (${k.def.name} ${lv.level})`, source: k.def.name, owner: k.index, value })
      if (value?.feat) takeFeat(value.feat, id, k.index)
    }
  }
  // Feats given outside an Ability Score Improvement (a variant race, a DM's gift).
  for (const f of c.extraFeats || []) takeFeat(f.index, `extra-feat:${f.id}`)

  if (background?.custom) {
    ask('background', { id: 'background:custom:skills', label: 'Skill proficiencies', choose: 2, kind: 'proficiency', from: rules.skills.map((s) => ({ index: skillProficiency(s.index), name: `Skill: ${s.name}` })) }, background.name)
    ask('background', { id: 'background:custom:languages', label: 'Languages', choose: 2, kind: 'language', from: rules.languages.map((l) => ({ index: l.index, name: l.name })) }, background.name)
  } else if (background) {
    for (const ch of background.choices) ask('background', ch, background.name, null, ch.kind === 'language' ? asA(background.name, `you learn ${numberWord(ch.choose)} ${ch.choose === 1 ? 'language' : 'languages'} of your choice.`) : ch.kind === 'proficiency' ? asA(background.name, `you gain ${numberWord(ch.choose)} of these proficiencies.`) : '')
  }

  /* ---------- overlapping proficiencies and languages ---------- */
  // 2014 PHB: gaining the same proficiency twice lets you choose another instead. A pick that
  // something else already gives (a fixed grant, or an earlier choice) doesn't count, so the
  // list it came from reopens and the player picks another from that list. When two fixed
  // grants give the same skill, there's no list: a new choice of any other skill is added.
  const fixedGrants = []
  const grant = (list, source, step, owner = null) => (list || []).forEach((p) => p && fixedGrants.push({ index: p.index, name: p.name, source, step, owner }))
  grant(race?.proficiencies, race?.name, 'race')
  grant(subrace?.proficiencies, subrace?.name, 'race')
  raceTraits.forEach((t) => grant(t.proficiencies, t.name, 'race'))
  for (const k of classes) grant(k.first ? k.def.proficiencies : k.def.multiclass?.proficiencies, k.def.name, 'class', k.index)
  if (background && !background.custom) grant(background.proficiencies, background.name, 'background')
  for (const f of classFeatures) grant(FEATURE_PROFICIENCIES[f.index] || (f.homebrew ? textProfs(f) : null), f.name, 'class', f.classIndex)
  const fixedBy = new Map()
  const doubled = []
  for (const g of fixedGrants) {
    if (fixedBy.has(g.index)) doubled.push(g)
    else fixedBy.set(g.index, g)
  }
  for (const g of doubled) {
    const first = fixedBy.get(g.index)
    if (!g.index.startsWith('skill-')) continue // no full tool list to offer instead
    const skillName = g.name.replace(/^Skill: /, '')
    const id = `overlap:${g.index}`
    choices[g.step].push({
      id,
      kind: 'proficiency',
      label: 'Overlapping proficiency',
      choose: 1,
      from: rules.skills.map((s) => ({ index: skillProficiency(s.index), name: `Skill: ${s.name}` })).filter((o) => !fixedBy.has(o.index)),
      source: g.source,
      step: g.step,
      owner: g.owner,
      desc: `${first.source} and ${g.source} both give you ${skillName}, so you choose one other skill instead.`,
      picks: picksOf(c, id),
    })
  }

  // Languages work the same way: a language you'd chosen (from a background, say) that your race
  // then gives you reopens its list. Two fixed grants of one language add a choice of any other.
  const fixedLangBy = new Map()
  const langGrant = (list, source) => {
    for (const l of list || []) {
      const first = fixedLangBy.get(l.index)
      if (!first) {
        fixedLangBy.set(l.index, { index: l.index, name: l.name, source, step: 'race' })
        continue
      }
      if (first.source === source) continue
      const id = `overlap:language:${l.index}`
      choices.race.push({
        id,
        kind: 'language',
        label: 'Overlapping language',
        choose: 1,
        from: rules.languages.map((x) => ({ index: x.index, name: x.name })).filter((x) => !fixedLangBy.has(x.index)),
        source,
        step: 'race',
        owner: null,
        desc: `${first.source} and ${source} both give you ${l.name}, so you learn one other language instead.`,
        picks: picksOf(c, id),
      })
    }
  }
  langGrant(race?.languages, race?.name)
  langGrant(subrace?.languages, subrace?.name)

  const allChoices = [...choices.race, ...choices.class, ...choices.background, ...choices.abilities]
  // Skills, tools, languages and class features (fighting styles, Metamagic) can't be had twice.
  // Features are matched by name: each class has its own "Fighting Style: Defense".
  const OVERLAP_KINDS = new Set(['proficiency', 'language', 'feature'])
  const optionOf = (ch, pick) => ch.from.find((o) => o.index === pick) || { index: pick, name: pick }
  const keyOf = (ch, o) => (ch.kind === 'feature' ? `feature:${o.name.toLowerCase()}` : `${ch.kind}:${o.index}`)
  const fixedFor = (ch, o) => (ch.kind === 'language' ? fixedLangBy.get(o.index) : ch.kind === 'proficiency' ? fixedBy.get(o.index) : null)
  const chosenBy = new Map() // key -> the choice that made that pick first
  for (const ch of allChoices) {
    if (!OVERLAP_KINDS.has(ch.kind)) continue
    ch.overlaps = []
    const kept = []
    for (const pick of ch.picks) {
      // by: where it already comes from, and the build step that gives it (where the overlap shows too)
      const o = optionOf(ch, pick)
      const fixed = fixedFor(ch, o)
      const by = fixed ? { source: fixed.source, step: fixed.step } : chosenBy.get(keyOf(ch, o))
      if (by) ch.overlaps.push({ index: pick, name: o.name.replace(/^(Skill|Fighting Style|Metamagic): /, ''), source: by.source, step: by.step })
      else {
        kept.push(pick)
        chosenBy.set(keyOf(ch, o), { id: ch.id, source: !ch.source || ch.source.startsWith(ch.label) ? ch.source || ch.label : `${ch.label} (${ch.source})`, step: ch.step })
      }
    }
    ch.picks = kept
  }
  // Options a list offers that you already have from elsewhere (greyed out, so no new duplicates).
  for (const ch of allChoices) {
    if (!OVERLAP_KINDS.has(ch.kind)) continue
    ch.taken = ch.from.filter((o) => !ch.picks.includes(o.index) && (fixedFor(ch, o) || (chosenBy.has(keyOf(ch, o)) && chosenBy.get(keyOf(ch, o)).id !== ch.id))).map((o) => o.index)
  }
  // The same feat at two Ability Score Improvements: the later one is open again.
  const featBy = new Map()
  for (const ch of choices.abilities) {
    if (ch.kind !== 'asi' || !ch.value?.feat) continue
    const first = featBy.get(ch.value.feat)
    if (first) {
      ch.overlaps = [{ index: ch.value.feat, name: rules.feats[ch.value.feat]?.name || ch.value.feat, source: first.label, step: 'abilities' }]
      ch.value = null
    } else featBy.set(ch.value.feat, ch)
  }
  const pickedOf = (kind) => allChoices.filter((ch) => ch.kind === kind).flatMap((ch) => ch.picks)

  /* ---------- feats and chosen features ---------- */

  const feats = []
  // host: what gave the feat (its Ability Score Improvement's choice id, or extra-feat:<id>), so the sheet can remove it
  for (const ch of choices.abilities) if (ch.kind === 'asi' && ch.value?.feat) feats.push({ ...(rules.feats[ch.value.feat] || { index: ch.value.feat, name: ch.value.feat, desc: '' }), host: ch.id, asiLabel: ch.label })
  for (const f of c.extraFeats || []) if (!feats.some((x) => x.index === f.index)) feats.push({ ...(rules.feats[f.index] || { index: f.index, name: f.name || f.index, desc: '' }), givenBy: f.source || '', host: `extra-feat:${f.id}` })
  // Spells a homebrew feat gives (always known; listed with the race's on the spell page)
  const featSpells = [...feats.flatMap((f) => (f.spells || []).map((sp) => ({ index: sp.index, name: sp.name, level: sp.level ?? 0, feat: f.name }))), ...chosenFeatSpells]
  const chosenFeatures = pickedOf('feature').map((i) => rules.features[i]).filter(Boolean)
  const chosenTraits = pickedOf('trait').map((i) => rules.traits[i]).filter(Boolean)
  const hasFeature = (index) => classFeatures.some((f) => f.index === index) || chosenFeatures.some((f) => f.index === index)
  const hasTrait = (index) => raceTraits.some((t) => t.index === index)

  /* ---------- ability scores ---------- */

  const racial = Object.fromEntries(ABILITIES.map((a) => [a, 0]))
  for (const [a, n] of Object.entries(race?.abilityBonuses || {})) racial[a] += n
  for (const [a, n] of Object.entries(subrace?.abilityBonuses || {})) racial[a] += n
  for (const ch of choices.abilities.filter((x) => x.kind === 'ability' && !x.fromFeat)) {
    for (const pick of ch.picks) {
      const opt = ch.from.find((o) => o.index === pick)
      if (opt && racial[pick] !== undefined) racial[pick] += opt.bonus || 1
    }
  }
  const improvement = Object.fromEntries(ABILITIES.map((a) => [a, 0]))
  for (const ch of choices.abilities) if (ch.kind === 'asi' && ch.value?.scores) for (const [a, n] of Object.entries(ch.value.scores)) if (improvement[a] !== undefined) improvement[a] += Number(n) || 0
  // Feats: fixed increases ("Increase your Constitution score by 1") and the one chosen.
  const featChoice = (id) => id && choices.abilities.find((ch) => ch.id === id)
  for (const t of featTaken) {
    for (const [a, n] of Object.entries(t.fx.abilities.fixed)) improvement[a] += n
    const ch = featChoice(t.ability)
    for (const pick of ch?.picks || []) if (improvement[pick] !== undefined) improvement[pick] += ch.from.find((o) => o.index === pick)?.bonus || 1
  }

  // Equipped items' effects (lib/itemEffects.js): a belt that sets Strength to 21, a ring's +1 to AC and saves.
  const equipped = c.inventory.filter((it) => it.equipped)
  const itemFx = equipped.map((it) => it.effects).filter(Boolean)
  const itemScore = (a) => Math.max(0, ...itemFx.map((fx) => fx.scores?.[a] || 0))
  const itemBonus = (key) => itemFx.reduce((sum, fx) => sum + (Number(fx[key]) || 0), 0)

  const abilities = {}
  for (const a of ABILITIES) {
    const base = c.abilities.base[a]
    const set = base !== null && base !== undefined && base !== ''
    // An item that sets a score only helps if it's higher ("no effect if your Strength is already 19 or higher").
    const score = ov(`score.${a}`, set ? Math.max(itemScore(a), Math.min(20, Number(base) + racial[a] + improvement[a])) : null)
    abilities[a] = { base: set ? Number(base) : null, racial: racial[a], improvement: improvement[a], score, mod: ov(`mod.${a}`, score === null ? 0 : abilityMod(score)) } // a typed modifier (a house rule) feeds everything that uses it
  }
  const mod = (a) => abilities[a].mod

  /* ---------- proficiencies ---------- */

  const profs = new Map() // index -> name
  const add = (list) => list.forEach((p) => p && profs.set(p.index, p.name))
  add(race?.proficiencies || [])
  add(subrace?.proficiencies || [])
  raceTraits.forEach((t) => add(t.proficiencies))
  for (const k of classes) add(k.first ? k.def.proficiencies : k.def.multiclass?.proficiencies || [])
  if (background && !background.custom) add(background.proficiencies)
  for (const ch of allChoices) if (ch.kind === 'proficiency') for (const pick of ch.picks) add([ch.from.find((o) => o.index === pick) || { index: pick, name: pick }])
  for (const f of classFeatures) add(FEATURE_PROFICIENCIES[f.index] || (f.homebrew ? textProfs(f) : []))
  for (const t of featTaken) add(t.fx.proficiencies)
  // An extra proficiency typed by name: a skill ("Stealth") or a saving throw counts as that one.
  for (const name of c.extraProficiencies || []) {
    if (!name) continue
    const sk = rules.skills.find((x) => x.name.toLowerCase() === String(name).replace(/^skill:\s*/i, '').trim().toLowerCase())
    const sv = ABILITIES.find((a) => new RegExp(`^(saving throw:\\s*)?${ABILITY_NAMES[a]}( saving throws?| save)?$`, 'i').test(String(name).trim()) && /sav/i.test(name))
    if (sk) profs.set(skillProficiency(sk.index), `Skill: ${sk.name}`)
    else if (sv) profs.set(`saving-throw-${sv}`, `Saving Throw: ${ABILITY_NAMES[sv]}`)
    else profs.set(`extra:${name.toLowerCase()}`, name)
  }
  // Ones the player took off the list (not skills or saves: those are the circles' marks).
  const proficienciesRemoved = []
  for (const index of c.removedProficiencies || []) {
    if (index.startsWith('skill-') || index.startsWith('saving-throw-') || !profs.has(index)) continue
    proficienciesRemoved.push({ index, name: profs.get(index) })
    profs.delete(index)
  }
  // Expertise is only for proficiencies you have (the SRD lists every skill), and not ones
  // another Expertise choice already doubled. A pick that stops fitting stays listed so it can be undone.
  for (const ch of allChoices) {
    if (ch.kind !== 'expertise') continue
    const elsewhere = new Set(allChoices.filter((x) => x.kind === 'expertise' && x !== ch).flatMap((x) => x.picks))
    ch.from = ch.from.filter((o) => ch.picks.includes(o.index) || (profs.has(o.index) && !elsewhere.has(o.index)))
  }
  const expertise = new Set(pickedOf('expertise'))

  const profBonus = ov('profBonus', proficiencyBonusFor(level))
  const jack = hasFeature('jack-of-all-trades')

  const firstClass = classes[0]
  const saveProfs = new Set(firstClass?.def.savingThrows || [])
  if (hasFeature('diamond-soul')) ABILITIES.forEach((a) => saveProfs.add(a))
  for (const index of profs.keys()) if (index.startsWith('saving-throw-')) saveProfs.add(index.slice('saving-throw-'.length))
  for (const t of featTaken) {
    t.fx.saves.forEach((a) => saveProfs.add(a))
    if (t.fx.saveFromAbility) (featChoice(t.ability)?.picks || []).forEach((a) => saveProfs.add(a)) // Resilient
  }
  // A circle marked by hand (character.proficiencyMarks, like pencil on a paper sheet) wins over
  // the rules; `rules` keeps what the rules give, and `marked` says the mark is the player's.
  const marks = c.proficiencyMarks || {}
  const saves = Object.fromEntries(ABILITIES.map((a) => {
    const rulesState = saveProfs.has(a) ? 'proficient' : 'none'
    const mark = marks[`save.${a}`]
    const proficient = (mark || rulesState) === 'proficient'
    return [a, { proficient, rules: rulesState, ...(mark && { marked: true }), value: ov(`save.${a}`, mod(a) + (proficient ? profBonus : 0) + itemBonus('saves')) }]
  }))

  const skills = rules.skills.map((s) => {
    const rulesProficient = profs.has(skillProficiency(s.index))
    const rulesState = rulesProficient && expertise.has(skillProficiency(s.index)) ? 'expert' : rulesProficient ? 'proficient' : 'none'
    const mark = marks[`skill.${s.index}`]
    const state = mark || rulesState
    const expert = state === 'expert'
    const proficient = expert || state === 'proficient'
    const bonus = expert ? profBonus * 2 : proficient ? profBonus : jack ? Math.floor(profBonus / 2) : 0
    return { index: s.index, name: s.name, ability: s.ability, proficient, expert, rules: rulesState, ...(mark && { marked: true }), value: ov(`skill.${s.index}`, mod(s.ability) + bonus) }
  })
  const skill = (index) => skills.find((s) => s.index === index)?.value ?? 0

  const proficiencyList = [...profs.entries()].filter(([i]) => !i.startsWith('skill-') && !i.startsWith('saving-throw-')).map(([index, name]) => ({ index, name, expert: expertise.has(index) }))

  /* ---------- hit points ---------- */

  const con = mod('con')
  let maxHp = 0
  const hitDice = {}
  for (const k of classes) {
    const die = k.def.hitDie
    hitDice[die] = (hitDice[die] || 0) + k.level
    for (let lv = 1; lv <= k.level; lv++) {
      const gained = k.first && lv === 1 ? die : Number(c.hp.rolls?.[`${k.index}:${lv}`]) || averageHp(die)
      maxHp += Math.max(1, gained + con)
    }
  }
  if (hasTrait('dwarven-toughness')) maxHp += level
  if (hasFeature('draconic-resilience')) maxHp += classes.find((k) => k.index === 'sorcerer')?.level || 0
  for (const t of featTaken) maxHp += t.fx.hpPerLevel * level // Tough
  maxHp = ov('maxHp', maxHp)

  /* ---------- armor class, speed, initiative ---------- */

  const armor = equipped.find((it) => it.armor && it.armorCategory !== 'Shield')
  const shield = equipped.some((it) => it.armorCategory === 'Shield')
  const dex = mod('dex')
  let ac
  if (armor) {
    const { base, dex: usesDex, max } = armor.armor
    ac = base + (usesDex ? (max ? Math.min(max, dex) : dex) : 0)
    if (chosenFeatures.some((f) => /fighting-style-defense$/.test(f.index))) ac += 1
  } else {
    const options = [10 + dex]
    if (hasFeature('barbarian-unarmored-defense')) options.push(10 + dex + con)
    if (hasFeature('monk-unarmored-defense') && !shield) options.push(10 + dex + mod('wis'))
    if (hasFeature('draconic-resilience')) options.push(13 + dex)
    ac = Math.max(...options)
  }
  if (shield) ac += 2
  ac += itemBonus('ac') // magic armor and shields (+1…), rings and cloaks of protection
  ac = ov('ac', ac)

  let speed = race?.speed ?? 30
  const heavy = armor?.armorCategory === 'Heavy'
  if (hasFeature('fast-movement') && !heavy) speed += 10
  const monk = classes.find((k) => k.index === 'monk')
  if (monk && !armor && !shield) speed += Number(monk.def.levels[monk.level - 1]?.classSpecific?.unarmored_movement) || 0
  for (const t of featTaken) speed += t.fx.speed
  speed = ov('speed', speed)

  const featInitiative = featTaken.reduce((sum, t) => sum + t.fx.initiative, 0) // Alert
  const initiative = ov('initiative', dex + (jack ? Math.floor(profBonus / 2) : 0) + featInitiative)

  /* ---------- languages ---------- */

  const languages = new Map()
  for (const l of [...(race?.languages || []), ...(subrace?.languages || [])]) languages.set(l.index, l.name)
  for (const ch of allChoices) if (ch.kind === 'language') for (const pick of ch.picks) languages.set(pick, ch.from.find((o) => o.index === pick)?.name || pick)
  for (const name of c.extraLanguages || []) if (name) languages.set(`extra:${name.toLowerCase()}`, name)
  const languagesRemoved = []
  for (const key of c.removedLanguages || []) {
    if (!languages.has(key)) continue
    languagesRemoved.push({ index: key, name: languages.get(key) })
    languages.delete(key)
  }

  /* ---------- features ---------- */

  // from: the library entry (section:index) each one comes from, so the sheet can mark homebrew its DM declined.
  const unsortedFeatures = [
    ...raceTraits.map((t) => {
      const sub = subrace && subrace.traits.includes(t.index)
      return { index: t.index, name: t.name, desc: t.desc, source: sub ? subrace.name : race.name, kind: 'trait', from: sub ? `subraces:${subrace.index}` : `races:${race.index}`, ...(t.uses && { uses: t.uses }) }
    }),
    ...chosenTraits.map((t) => ({ index: t.index, name: t.name, desc: t.desc, source: race?.name || 'Race', kind: 'trait', from: race && `races:${race.index}` })),
    ...classFeatures.map((f) => ({ index: f.index, name: f.name, desc: f.desc, source: `${f.source} ${f.level}`, kind: 'feature', from: f.from, ...(f.uses && { uses: f.uses }), ...(optionPicks[f.index] && { picked: optionPicks[f.index] }) })),
    ...chosenFeatures.map((f) => ({ index: f.index, name: f.name, desc: f.desc, source: rules.classes[f.class]?.name || 'Class', kind: 'feature', from: `classes:${f.class}` })),
    ...(background?.feature ? [{ index: `background:${background.index}`, name: background.feature.name, desc: background.feature.desc, source: background.name, kind: 'background', from: `backgrounds:${background.index}` }] : []),
    ...(background?.custom && c.background.feature ? [{ index: 'background:custom', name: c.background.feature, desc: c.background.featureDesc || '', source: background.name, kind: 'background' }] : []),
    // Written on the sheet by the player (a DM's boon, a house rule); its tracker comes from uses or its text.
    ...(c.customFeatures || []).map((f) => ({ index: `custom:${f.id}`, name: f.name, desc: f.desc || '', source: 'Your own', kind: 'custom', customId: f.id, ...(f.uses && { uses: f.uses }) })),
    ...feats.map((f) => ({ index: `feat:${f.index}`, name: f.name, desc: f.desc, source: f.givenBy ? `Feat · ${f.givenBy}` : 'Feat', kind: 'feat', from: `feats:${f.index}`, ...(f.uses && { uses: f.uses }), ...(f.homebrew && !f.shared && { homebrewFeat: f.index }), featHost: f.host, ...(f.asiLabel && { asiLabel: f.asiLabel }) })),
  ]
  // When each was gained, as a character level, for the sheet's chronological order. Levels taken
  // aren't recorded in order, so a multiclass character counts its first class's levels first.
  // Race, class and background come at level 1 (in that order); feats given outside an
  // Ability Score Improvement and the player's own features go last, in the order they were added.
  const levelBefore = {}
  classes.reduce((sum, k) => ((levelBefore[k.index] = sum), sum + k.level), 0)
  const atClassLevel = (classIndex, lv) => (levelBefore[classIndex] ?? 0) + (Number(lv) || 1)
  const gainedAt = (f) => {
    if (f.kind === 'trait') return [1, 0]
    if (f.kind === 'background') return [1, 2]
    if (f.kind === 'feature') {
      const cf = classFeatures.find((x) => x.index === f.index)
      if (cf) return [atClassLevel(cf.classIndex, cf.level), 1]
      const chosen = chosenFeatures.find((x) => x.index === f.index)
      return [chosen ? atClassLevel(chosen.class, chosen.level) : 1, 1]
    }
    if (f.kind === 'feat' && f.featHost?.startsWith('asi:')) {
      const [, classIndex, lv] = f.featHost.split(':')
      return [atClassLevel(classIndex, lv), 1]
    }
    return [Infinity, 3]
  }
  const features = unsortedFeatures
    .map((f, i) => ({ f, i, at: gainedAt(f) }))
    .sort((x, y) => x.at[0] - y.at[0] || x.at[1] - y.at[1] || x.i - y.i)
    .map(({ f, at }) => ({ ...f, gained: Number.isFinite(at[0]) ? at[0] : null }))

  /* ---------- spellcasting ---------- */

  const casting = []
  let casterLevel = 0
  let pact = null
  for (const k of classes) {
    // A subclass can bring its own spellcasting (Arcane Trickster: a third caster on the wizard's list).
    const own = !k.def.spellcasting && k.subclass?.spellcasting
    const sc = k.def.spellcasting || own
    const row = own ? (k.level >= own.level ? own.table?.[k.level - 1] : null) : k.def.levels[k.level - 1]?.spellcasting
    if (!sc || !row) continue
    const type = own ? 'third' : k.def.casterType || CASTER_TYPE[k.index] || 'full'
    const abilityModValue = mod(sc.ability)
    const prepares = own ? null : k.def.prepares || PREPARES[k.index]
    const entry = {
      classIndex: k.index,
      className: k.def.name,
      // The class whose spell list it picks from (a subclass may use another class's).
      listName: own ? rules.classes[own.list]?.name || k.def.name : k.def.name,
      listIndex: own ? own.list || k.index : k.index,
      // A homebrew class's pasted spell list (lowercase names, so a spell added later as homebrew
      // still matches), offered besides spells that name the class.
      spellList: ((own ? rules.classes[own.list] : k.def)?.spellList || []).map((s) => s.name.toLowerCase()),
      type,
      ownSlots: nineSlots(row.slots),
      ability: sc.ability,
      dc: ov(`spellDc.${k.index}`, 8 + profBonus + abilityModValue),
      attack: ov(`spellAttack.${k.index}`, profBonus + abilityModValue),
      cantrips: row.cantrips || 0,
      // Spells a feature gives that count as spells known (Magical Secrets) leave fewer to pick.
      known: row.known === null || row.known === undefined ? null : Math.max(0, row.known - (knownTaken[k.index] || 0)),
      prepared: prepares ? Math.max(1, abilityModValue + (prepares === 'half' ? Math.floor(k.level / 2) : k.level)) : null,
      maxLevel: nineSlots(row.slots).reduce((m, n, i) => (n ? i + 1 : m), 0),
      spellbook: own ? false : (k.def.spellbook ?? k.index === 'wizard'),
    }
    casting.push(entry)
    if (type === 'pact') pact = { level: entry.maxLevel, count: nineSlots(row.slots).reduce((a, b) => a + b, 0) }
    else casterLevel += type === 'half' ? (classes.length > 1 ? Math.floor(k.level / 2) : k.level) : type === 'third' ? Math.floor(k.level / 3) : k.level
  }
  const nonPact = casting.filter((e) => e.type !== 'pact')
  let slots = nineSlots([])
  if (nonPact.length === 1) {
    slots = nonPact[0].ownSlots
  } else if (nonPact.length > 1) {
    slots = nineSlots(MULTICLASS_SLOTS[Math.min(20, casterLevel)] || [])
  }
  slots = slots.map((n, i) => ov(`slots.${i + 1}`, n))

  /* ---------- class resources ---------- */

  const resources = []
  for (const k of classes) {
    const specific = k.def.levels[k.level - 1]?.classSpecific || {}
    for (const [key, value] of Object.entries(specific)) {
      const meta = RESOURCES[key]
      if (!meta || typeof value !== 'number' || value <= 0) continue
      resources.push({ id: `${k.index}:${key}`, label: meta.label, max: ov(`resource.${k.index}:${key}`, value === 9999 ? Infinity : value), reset: meta.reset, match: meta.match })
    }
  }
  if (hasFeature('bardic-inspiration-d6') || classFeatures.some((f) => f.index.startsWith('bardic-inspiration'))) {
    resources.push({ id: 'bard:bardic-inspiration', label: 'Bardic Inspiration', max: ov('resource.bard:bardic-inspiration', Math.max(1, mod('cha'))), reset: classes.find((k) => k.index === 'bard')?.level >= 5 ? 'short' : 'long', match: /^bardic inspiration/i })
  }
  if (hasFeature('lay-on-hands')) resources.push({ id: 'paladin:lay-on-hands', label: 'Lay on Hands (HP pool)', max: ov('resource.paladin:lay-on-hands', 5 * (classes.find((k) => k.index === 'paladin')?.level || 0)), reset: 'long', pool: true, match: /^lay on hands/i })
  if (hasFeature('second-wind')) resources.push({ id: 'fighter:second-wind', label: 'Second Wind', max: ov('resource.fighter:second-wind', 1), reset: 'short', match: /^second wind/i })

  // Each tracker sits beside its feature (feature: 'kind:index'); other features, traits and
  // feats get one when their text says how often they can be used (featureUses).
  const featureKey = (f) => `${f.kind}:${f.index}`
  for (const r of resources) {
    const f = r.match && features.find((x) => r.match.test(x.name))
    if (f) r.feature = featureKey(f)
  }
  const usesCtx = { mod, profBonus, level, classLevel: (name) => classes.find((k) => k.def.name.toLowerCase() === String(name).toLowerCase())?.level || 0 }
  for (const f of features) {
    if (resources.some((r) => r.feature === featureKey(f) || r.match?.test(f.name))) continue // known, or a later version of a known one
    const uses = f.uses ? (f.uses.max > 0 ? f.uses : null) : featureUses(f.desc, usesCtx)
    if (!uses) continue
    const id = `uses:${featureKey(f)}`
    resources.push({ id, label: f.name, max: ov(`resource.${id}`, uses.max), reset: uses.reset, pool: !!uses.pool, feature: featureKey(f) })
  }
  for (const r of resources) delete r.match

  /* ---------- attacks (equipped weapons) ---------- */

  const weaponProficient = (it) => {
    const plural = `${it.name.toLowerCase()}s`
    const names = [...profs.values()].map((n) => n.toLowerCase())
    return names.includes(`${(it.weaponCategory || '').toLowerCase()} weapons`) || names.some((n) => n === plural || n === it.name.toLowerCase())
  }
  const attacks = equipped
    .filter((it) => it.damage)
    .map((it) => {
      const props = (it.properties || []).map((p) => p.toLowerCase())
      const ranged = it.weaponRange === 'Ranged'
      const ability = ranged ? 'dex' : props.includes('finesse') && mod('dex') > mod('str') ? 'dex' : 'str'
      const proficient = weaponProficient(it)
      const toHit = mod(ability) + (proficient ? profBonus : 0) + (it.effects?.attack || 0)
      const [dice, ...type] = String(it.damage).split(' ')
      const dmgMod = mod(ability) + (it.effects?.damage || 0)
      return { id: it.id, name: it.name, ability, proficient, toHit: ov(`attack.${it.id}`, toHit), damage: `${dice}${dmgMod ? (dmgMod > 0 ? `+${dmgMod}` : dmgMod) : ''}`, damageType: type.join(' '), properties: it.properties || [] }
    })

  /* ---------- progress ---------- */

  // A feat's spell choice has no options here (the builder fills them from the spell list), so it's open until all are picked.
  const open = (list) => list.filter((ch) => (ch.kind === 'asi' ? !asiDone(ch.value) : ch.picks.length < (ch.spellFrom ? ch.choose : Math.min(ch.choose, ch.from.length))))
  const abilitiesSet = ABILITIES.every((a) => abilities[a].base !== null)
  const progress = {
    race: !!race && (!needsSubrace(race) || !!subrace) && open(choices.race).length === 0,
    // A class with no subclasses yet (new homebrew) has none to pick.
    class: classes.length > 0 && classes.every((k) => !k.def.subclassLevel || !k.def.subclasses?.length || k.level < k.def.subclassLevel || k.subclass) && open(choices.class).length === 0,
    abilities: abilitiesSet && open(choices.abilities.filter((ch) => !isExtraFeatChoice(ch))).length === 0,
    // Choices for feats given outside an improvement (the sheet's "Add a feat" dialog asks them)
    feats: open(choices.abilities.filter(isExtraFeatChoice)).length === 0,
    background: !!background && open(choices.background).length === 0,
  }
  // Every choice still to make, with the build step it belongs to (the sheet highlights these).
  const todo = Object.entries(choices).flatMap(([step, list]) => open(list).map((ch) => ({ ...ch, step: isExtraFeatChoice(ch) ? 'feats' : step })))

  return {
    race,
    subrace,
    classes,
    background,
    level,
    profBonus,
    abilities,
    saves,
    skills,
    passive: {
      perception: ov('passive.perception', 10 + skill('perception') + featTaken.reduce((sum, t) => sum + t.fx.passive.perception, 0)),
      insight: ov('passive.insight', 10 + skill('insight')),
      investigation: ov('passive.investigation', 10 + skill('investigation') + featTaken.reduce((sum, t) => sum + t.fx.passive.investigation, 0)),
    },
    maxHp,
    hitDice: Object.entries(hitDice).map(([die, count]) => ({ die: Number(die), count })).sort((a, b) => b.die - a.die),
    ac,
    speed,
    size: race?.size || 'Medium',
    initiative,
    proficiencies: proficiencyList,
    languages: [...languages.values()],
    // The same with their keys ("extra:<name>" for typed ones), and the rules' ones the player took off.
    languageList: [...languages.entries()].map(([index, name]) => ({ index, name })),
    proficienciesRemoved,
    languagesRemoved,
    // The same, as language indexes ("elvish"), to grey out ones already known in a choice list.
    languageIndexes: [...languages.keys()].map((k) => (k.startsWith('extra:') ? k.slice(6).trim().replace(/\s+/g, '-') : k)),
    features,
    casting,
    slots,
    pact,
    resources,
    attacks,
    choices,
    todo,
    progress,
    // Every feat taken, and where (an improvement's id, or extra-feat:<id> for one given).
    featSpells,
    // The SRD's equipment categories, so a homebrew kit's "a martial weapon" can be read as a pick (equipmentChoicesOf)
    equipmentCategories: rules.equipmentCategories || {},
    // Spells a feature marks rather than adds (Spell Mastery, Signature Spells): index -> label
    spellMarks,
    // Every spell the character already has (class list, race, feats), so a feat's spell choice skips them
    knownSpells: [...new Set([...(c.spells.list || []).map((sp) => sp.index), ...featSpells.map((sp) => sp.index), ...choices.race.filter((ch) => ch.kind === 'spell').flatMap((ch) => ch.picks)])],
    featsTaken: featTaken.map((t) => ({ index: t.feat.index, at: t.asiId })),
    computed,
  }
}
