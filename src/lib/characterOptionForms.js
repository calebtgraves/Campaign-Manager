/**
 * Homebrew character options as editable forms: races, subraces, classes, subclasses,
 * backgrounds and feats. For each kind: an empty form, toForm (a saved entry, SRD or homebrew,
 * into a form; also how "start from a copy" works) and fromForm (a form into the rules-data
 * shape of public/data/character-srd.json, which derive() reads). Homebrew entries have an
 * index starting "hb-" and homebrew: true; the traits and features they bring are carried in
 * traitDefs / featureDefs (indexRules adds them to the rules).
 *
 * Lists the player types (tools, equipment, personality traits…) are kept as text in the form,
 * one entry per line or separated by commas, so editing stays simple and round trips are lossless.
 */
import { ABILITIES, ABILITY_NAMES } from './character'
import { CASTER_TYPE, PREPARES } from './characterRules'
import { uid } from './util'
import { featureUses } from './featureUses'

export const OPTION_KINDS = {
  races: { one: 'race', many: 'races', title: 'Race' },
  subraces: { one: 'subrace', many: 'subraces', title: 'Subrace' },
  classes: { one: 'class', many: 'classes', title: 'Class' },
  subclasses: { one: 'subclass', many: 'subclasses', title: 'Subclass' },
  backgrounds: { one: 'background', many: 'backgrounds', title: 'Background' },
  feats: { one: 'feat', many: 'feats', title: 'Feat' },
}

export const SIZES = ['Tiny', 'Small', 'Medium', 'Large']
export const HIT_DICE = [6, 8, 10, 12]
export const CASTER_TYPES = [
  { value: 'none', label: 'Doesn’t cast spells' },
  { value: 'full', label: 'Full caster (like a wizard)' },
  { value: 'half', label: 'Half caster (like a paladin)' },
  { value: 'pact', label: 'Pact magic (like a warlock)' },
]
export const PREPARE_TYPES = [
  { value: 'none', label: 'Knows a set number of spells' },
  { value: 'full', label: 'Prepares spells: ability mod + level' },
  { value: 'half', label: 'Prepares spells: ability mod + half level' },
]
/** The class whose slot table each caster type uses. */
const SLOT_TEMPLATE = { full: 'wizard', half: 'paladin', pact: 'warlock' }
export const DEFAULT_ASI_LEVELS = [4, 8, 12, 16, 19]
const ASI_NAME = 'Ability Score Improvement'
const ASI_DESC =
  'When you reach this level, you can increase one ability score of your choice by 2, or you can increase two ability scores of your choice by 1. As normal, you can’t increase an ability score above 20 using this feature.'

export const slug = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

const newIndex = (name, existing) => existing?.homebrew && existing.index ? existing.index : `hb-${slug(name) || 'option'}-${uid().slice(0, 6)}`
const lines = (text) =>
  String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]?)\s+/, '').trim())
    .filter(Boolean)
const commaList = (text) =>
  String(text || '')
    .split(/,|;|\n/)
    .map((s) => s.trim())
    .filter(Boolean)
const shortName = (name) => String(name).replace(/^(Skill|Saving Throw): ?/i, '')
const numberOr = (v, fallback = 0) => (Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : fallback)
const emptyBonuses = () => Object.fromEntries(ABILITIES.map((a) => [a, 0]))
const bonusesOf = (form) => Object.fromEntries(ABILITIES.filter((a) => numberOr(form.bonuses?.[a])).map((a) => [a, numberOr(form.bonuses[a])]))

const skillRef = (rules, index) => ({ index: `skill-${index}`, name: `Skill: ${rules.skills.find((s) => s.index === index)?.name || index}` })
const skillsOf = (proficiencies = []) => proficiencies.filter((p) => p.index.startsWith('skill-')).map((p) => p.index.slice(6))
const languageRef = (rules, index) => ({ index, name: rules.languages.find((l) => l.index === index)?.name || index })
/** "Thieves' tools, Herbalism kit" -> proficiencies, matching the SRD's index style. */
const namedRefs = (text) => commaList(text).map((name) => ({ index: slug(name), name }))
/** Names for a comma-separated field. SRD names like "Crossbows, light" become "Light crossbows" so the comma doesn't split them. */
const namesText = (list = []) => list.map((x) => x.name.replace(/^([\w' ]+), (light|heavy|hand)$/i, (_, thing, kind) => `${kind[0].toUpperCase()}${kind.slice(1)} ${thing.toLowerCase()}`)).join(', ')

/** "2 × Torch, a set of common clothes, 15 gp" -> [{ index, name, count }]. */
export function parseItems(text) {
  // "a belt pouch containing 15 gp" is a pouch and 15 gp (coins are read as coins by readEquipmentEntry)
  return commaList(String(text || '').replace(/\band\b/g, ',').replace(/\s+(?:containing|with)\s+(?=\d+\s*(?:cp|sp|ep|gp|pp)\b)/gi, ','))
    .map((raw) => {
      const m = raw.match(/^(\d+)\s*(?:×|x)?\s+(.+)$/i)
      const count = m ? Number(m[1]) : 1
      const name = (m ? m[2] : raw).replace(/^(a|an|one|some)\s+/i, '').trim()
      return name ? { index: slug(name), name: name[0].toUpperCase() + name.slice(1), count } : null
    })
    .filter(Boolean)
}
export const itemsText = (list = []) => list.map((e) => `${e.count > 1 ? `${e.count} × ` : ''}${e.name}`).join(', ')

/** Traits / features in a form: [{ index?, name, level?, desc }]. */
const cleanEntries = (list = []) => list.map((e) => ({ ...e, name: String(e.name || '').trim(), desc: String(e.desc || '').trim() })).filter((e) => e.name)
/**
 * A trait's or feature's uses in a form (usesMax '' = read from its text, as feats do) and back.
 * Saved as uses: { max, reset }; max 0 = no tracker.
 */
const usesForm = (def) => ({ usesMax: def?.uses ? String(def.uses.max) : '', usesReset: def?.uses?.reset || '' })
const usesOfEntry = (e) => (String(e.usesMax ?? '').trim() !== '' ? { uses: { max: Math.max(0, numberOr(e.usesMax, 0)), reset: e.usesReset || featureUses(e.desc, USES_PREVIEW)?.reset || 'long' } } : {})
const entryIndex = (owner, e, i) => e.index || `${owner}-${slug(e.name) || i}${e.level ? `-${e.level}` : ''}`

/* ---------- feats ---------- */

/** A stand-in character for reading uses from a feat's text in the editor (a +0 modifier, level 1). */
export const USES_PREVIEW = { mod: () => 0, profBonus: 2, level: 1, classLevel: () => 1 }

export const emptyFeatForm = () => ({ name: '', prerequisites: [], prerequisiteText: '', desc: '', usesMax: '', usesReset: '', abilityFrom: [], abilityAmount: 1, skillCount: '', expertiseCount: '', spellsMode: 'none', spells: [], spellLists: [], spellPicks: [{ level: 0, count: 2 }, { level: 1, count: 1 }] })

export const featToForm = (f) => ({ name: f.name || '', prerequisites: (f.prerequisites || []).map((p) => ({ ...p })), prerequisiteText: f.prerequisiteText || '', desc: f.desc || '', usesMax: f.uses ? String(f.uses.max) : '', usesReset: f.uses?.reset || '', abilityFrom: [...(f.abilityIncrease?.from || [])], abilityAmount: f.abilityIncrease?.amount || 1, skillCount: f.skillGrants ? String(f.skillGrants.skills || 0) : '', expertiseCount: f.skillGrants ? String(f.skillGrants.expertise || 0) : '', spells: (f.spells || []).map((sp) => ({ ...sp })), spellsMode: f.spellChoice ? 'choose' : f.spells?.length ? 'fixed' : 'none', spellLists: [...(f.spellChoice?.lists || [])], spellPicks: f.spellChoice?.picks?.map((p) => ({ ...p })) || [{ level: 0, count: 2 }, { level: 1, count: 1 }] })

export function featFromForm(form, existing = null) {
  const name = form.name.trim()
  return {
    index: newIndex(name, existing),
    name,
    desc: form.desc.trim(),
    prerequisites: form.prerequisites.filter((p) => p.ability && numberOr(p.minimum)).map((p) => ({ ability: p.ability, minimum: numberOr(p.minimum) })),
    ...(form.prerequisiteText.trim() && { prerequisiteText: form.prerequisiteText.trim() }),
    ...(form.abilityFrom?.length && { abilityIncrease: { from: [...form.abilityFrom], amount: Number(form.abilityAmount) || 1 } }),
    ...((String(form.skillCount ?? '') !== '' || String(form.expertiseCount ?? '') !== '') && { skillGrants: { skills: numberOr(form.skillCount, 0), expertise: numberOr(form.expertiseCount, 0) } }),
    ...(form.spellsMode === 'choose' && form.spellLists?.length && { spellChoice: { lists: [...form.spellLists], picks: (form.spellPicks || []).filter((p) => numberOr(p.count, 0) > 0).map((p) => ({ level: Number(p.level) || 0, count: numberOr(p.count, 1) })) } }),
    ...((form.spellsMode || 'fixed') === 'fixed' && form.spells?.length && { spells: form.spells.map((sp) => ({ index: sp.index, name: sp.name, level: sp.level ?? 0 })) }),
    // Uses set by hand (0 = no tracker); without it the sheet reads them from the text
    ...(String(form.usesMax ?? '').trim() !== '' && { uses: { max: Math.max(0, numberOr(form.usesMax, 0)), reset: form.usesReset || featureUses(form.desc, USES_PREVIEW)?.reset || 'long' } }),
    homebrew: true,
  }
}

/* ---------- backgrounds ---------- */

export const emptyBackgroundForm = () => ({ name: '', desc: '', skills: [], tools: '', languages: 0, equipment: '', featureName: '', featureDesc: '', personality: '', ideals: '', bonds: '', flaws: '', equipmentChoices: [] })

const tableText = (t) => (t?.options || []).map((o) => (typeof o === 'string' ? o : `${o.desc}${o.alignments?.length ? ` (${o.alignments.join(', ')})` : ''}`)).join('\n')

export function backgroundToForm(b) {
  const language = (b.choices || []).find((c) => c.kind === 'language')
  return {
    name: b.name || '',
    desc: b.desc || '',
    skills: skillsOf(b.proficiencies),
    tools: namesText((b.proficiencies || []).filter((p) => !p.index.startsWith('skill-'))),
    languages: language?.choose || 0,
    equipment: itemsText(b.equipment),
    featureName: b.feature?.name || '',
    featureDesc: b.feature?.desc || '',
    personality: tableText(b.personality),
    ideals: tableText(b.ideals),
    bonds: tableText(b.bonds),
    flaws: tableText(b.flaws),
    equipmentChoices: b.equipmentChoices || [],
  }
}

export function backgroundFromForm(form, rules, existing = null) {
  const name = form.name.trim()
  const index = newIndex(name, existing)
  const count = numberOr(form.languages)
  const ideals = lines(form.ideals).map((line) => {
    const m = line.match(/^(.*?)\s*\(([^)]*)\)\s*$/)
    return m ? { desc: m[1], alignments: m[2].split(/\s*,\s*/).filter(Boolean) } : { desc: line, alignments: [] }
  })
  return {
    index,
    name,
    desc: form.desc.trim(),
    proficiencies: [...form.skills.map((s) => skillRef(rules, s)), ...namedRefs(form.tools)],
    choices: count ? [{ id: `background:${index}:language`, label: 'Languages', choose: count, kind: 'language', from: rules.languages.map((l) => ({ index: l.index, name: l.name })) }] : [],
    equipment: parseItems(form.equipment),
    equipmentChoices: form.equipmentChoices || [],
    feature: form.featureName.trim() ? { name: form.featureName.trim(), desc: form.featureDesc.trim() } : null,
    personality: { choose: 2, options: lines(form.personality) },
    ideals: { choose: 1, options: ideals },
    bonds: { choose: 1, options: lines(form.bonds) },
    flaws: { choose: 1, options: lines(form.flaws) },
    homebrew: true,
  }
}

/* ---------- races and subraces ---------- */

export const emptyRaceForm = () => ({
  name: '',
  race: '', // subraces only: the race it belongs to
  desc: '',
  speed: 30,
  size: 'Medium',
  bonuses: emptyBonuses(),
  freeBonuses: 0, // "+1 to N other ability scores of your choice"
  age: '',
  alignment: '',
  sizeDesc: '',
  languages: [],
  extraLanguages: 0,
  languageDesc: '',
  skills: [],
  extraSkills: 0,
  traits: [],
})

/** A race (or subrace) into a form; traits are looked up in the rules. */
export function raceToForm(r, rules, { copy = false } = {}) {
  const choice = (kind) => (r.choices || []).find((c) => c.kind === kind)
  const own = new Map((r.traitDefs || []).map((t) => [t.index, t]))
  return {
    ...emptyRaceForm(),
    name: r.name || '',
    race: r.race || '',
    desc: r.desc || '',
    speed: r.speed ?? 30,
    size: r.size || 'Medium',
    bonuses: { ...emptyBonuses(), ...(r.abilityBonuses || {}) },
    freeBonuses: choice('ability')?.choose || 0,
    age: r.age || '',
    alignment: r.alignment || '',
    sizeDesc: r.sizeDesc || '',
    languages: (r.languages || []).map((l) => l.index),
    extraLanguages: choice('language')?.choose || 0,
    languageDesc: r.languageDesc || '',
    skills: skillsOf(r.proficiencies),
    extraSkills: (r.choices || []).find((c) => c.kind === 'proficiency')?.choose || 0,
    traits: (r.traits || [])
      .map((i) => own.get(i) || rules.traits[i])
      .filter(Boolean)
      .map((t) => ({ ...(copy || !own.has(t.index) ? {} : { index: t.index }), name: t.name, desc: t.desc || '', ...usesForm(t) })),
  }
}

export function raceFromForm(form, rules, existing = null, { subrace = false } = {}) {
  const name = form.name.trim()
  const index = newIndex(name, existing)
  const bonuses = bonusesOf(form)
  const traitDefs = cleanEntries(form.traits).map((t, i) => ({ index: entryIndex(index, t, i), name: t.name, desc: t.desc, proficiencies: [], choices: [], ...usesOfEntry(t) }))
  const free = numberOr(form.freeBonuses)
  const extraLanguages = numberOr(form.extraLanguages)
  const extraSkills = numberOr(form.extraSkills)
  const choices = [
    ...(free ? [{ id: `race:${index}:ability`, label: 'Ability score increases', choose: free, kind: 'ability', from: ABILITIES.filter((a) => !bonuses[a]).map((a) => ({ index: a, name: a.toUpperCase(), bonus: 1 })) }] : []),
    ...(extraLanguages ? [{ id: `race:${index}:language`, label: extraLanguages === 1 ? 'Extra language' : 'Extra languages', choose: extraLanguages, kind: 'language', from: rules.languages.filter((l) => !form.languages.includes(l.index)).map((l) => ({ index: l.index, name: l.name })) }] : []),
    ...(extraSkills ? [{ id: `race:${index}:skill`, label: extraSkills === 1 ? 'Skill proficiency' : 'Skill proficiencies', choose: extraSkills, kind: 'proficiency', from: rules.skills.filter((s) => !form.skills.includes(s.index)).map((s) => skillRef(rules, s.index)) }] : []),
  ]
  const common = {
    index,
    name,
    desc: form.desc.trim(),
    abilityBonuses: bonuses,
    proficiencies: form.skills.map((s) => skillRef(rules, s)),
    languages: form.languages.map((l) => languageRef(rules, l)),
    traits: traitDefs.map((t) => t.index),
    choices,
    traitDefs,
    homebrew: true,
  }
  if (subrace) return { ...common, race: form.race }
  return {
    ...common,
    speed: numberOr(form.speed, 30),
    size: form.size || 'Medium',
    sizeDesc: form.sizeDesc.trim(),
    age: form.age.trim(),
    alignment: form.alignment.trim(),
    languageDesc: form.languageDesc.trim(),
    subraces: [],
  }
}

/* ---------- classes ---------- */

const twenty = (fill) => Array.from({ length: 20 }, () => fill)

export const emptyClassForm = () => ({
  name: '',
  desc: '',
  hitDie: 8,
  saves: [],
  armor: '',
  weapons: '',
  tools: '',
  skillCount: 2,
  skillOptions: [], // none picked = any skill
  equipment: '',
  equipmentChoices: [],
  casterType: 'none',
  castAbility: 'int',
  castLevel: 1,
  prepares: 'none',
  spellbook: false,
  cantrips: twenty(0),
  known: twenty(0),
  slots: null, // 20 × 9 from a pasted table; null = the caster type's usual table
  subclassFlavor: '',
  subclassLevel: 3,
  asiLevels: [...DEFAULT_ASI_LEVELS],
  multiclass: [],
  features: [],
  subclassNames: [], // subclasses to add when the class is saved (named in a pasted table, or typed)
  spellList: '', // pasted spell names: the spells this class can learn
})

const isArmor = (name) => /armou?r|shield/i.test(name)
const isWeapon = (name) => /weapon|sword|bow|dagger|dart|sling|staff|club|mace|crossbow|javelin|spear|axe|hammer|rapier|scimitar|flail|trident|whip|lance|pike|halberd|glaive|sickle|maul|morningstar|net/i.test(name)

export function classToForm(k, rules, { copy = false } = {}) {
  const own = new Map((k.featureDefs || []).map((f) => [f.index, f]))
  const features = []
  for (const l of k.levels || []) {
    for (const i of l.features) {
      const f = own.get(i) || rules.features[i]
      if (!f || f.name === ASI_NAME) continue
      features.push({ ...(copy || !own.has(i) ? {} : { index: i }), name: f.name, level: l.level, desc: f.desc || '', ...usesForm(f) })
    }
  }
  const skill = (k.choices || []).find((c) => c.kind === 'proficiency' && c.from.every((o) => o.index.startsWith('skill-')))
  const profs = (k.proficiencies || []).filter((p) => !p.index.startsWith('skill-') && !p.index.startsWith('saving-throw-'))
  const casterType = k.casterType || CASTER_TYPE[k.index] || (k.spellcasting ? 'full' : 'none')
  const allSkills = skill && skill.from.length >= rules.skills.length
  return {
    ...emptyClassForm(),
    name: k.name || '',
    desc: k.desc || '',
    hitDie: k.hitDie || 8,
    saves: [...(k.savingThrows || [])],
    armor: namesText(profs.filter((p) => isArmor(p.name))),
    weapons: namesText(profs.filter((p) => !isArmor(p.name) && isWeapon(p.name))),
    tools: namesText(profs.filter((p) => !isArmor(p.name) && !isWeapon(p.name))),
    skillCount: skill?.choose || 0,
    skillOptions: skill && !allSkills ? skill.from.map((o) => o.index.slice(6)) : [],
    equipment: itemsText(k.equipment),
    equipmentChoices: k.equipmentChoices || [],
    casterType: k.spellcasting ? casterType : 'none',
    castAbility: k.spellcasting?.ability || 'int',
    castLevel: k.spellcasting?.level || 1,
    prepares: k.prepares || PREPARES[k.index] || 'none',
    spellbook: k.spellbook ?? k.index === 'wizard',
    cantrips: (k.levels || []).map((l) => l.spellcasting?.cantrips || 0).concat(twenty(0)).slice(0, 20),
    known: (k.levels || []).map((l) => l.spellcasting?.known || 0).concat(twenty(0)).slice(0, 20),
    slots: k.homebrew && k.spellcasting ? (k.levels || []).map((l) => [...(l.spellcasting?.slots || Array(9).fill(0))]) : null,
    subclassFlavor: k.subclassFlavor || '',
    subclassLevel: k.subclassLevel || 3,
    asiLevels: (k.levels || []).filter((l) => l.asi).map((l) => l.level),
    multiclass: (k.multiclass?.prerequisites?.length ? k.multiclass.prerequisites : k.multiclass?.prerequisiteAny || []).map((p) => ({ ...p })),
    multiclassAny: !k.multiclass?.prerequisites?.length && !!k.multiclass?.prerequisiteAny?.length,
    features,
    spellList: (k.spellList || []).map((s) => s.name).join('\n'),
  }
}

const LEVEL_LABEL = /^(cantrips?|\d(st|nd|rd|th)[- ]level|level \d)\b/i
/** "Cantrip" -> 0, "3rd Level" / "Level 3" -> 3, else null. */
const levelOfLabel = (t) => (/^cantrips?\b/i.test(t) ? 0 : Number(t.match(/^(\d)(?:st|nd|rd|th)[- ]level\b/i)?.[1] ?? t.match(/^level (\d)\b/i)?.[1] ?? NaN))
const cleanSpellName = (s) => s.replace(/\((ritual|concentration|[a-z]{1,3})\)/gi, '').replace(/[*†‡]/g, '').trim()
const isListHeading = (t) => LEVEL_LABEL.test(t) || /^([\w' ]*spells?( list)?:?|[\w' ]*\(\d+ level\))$/i.test(t)

/**
 * The spells in a pasted spell list, with what the paste says about each. Takes:
 * - plain lists, one per line or comma-separated, under headings like "Cantrips (0 Level)" or
 *   "1st Level", with markers like "(ritual)" or "*" removed;
 * - copied tables ("Spell Name  School  Casting Time  Range  Duration  Components", tab-separated):
 *   the first cell is the name, the rest fill in a new spell. Several tables can be pasted one after
 *   another (a site's Cantrip / 1st Level / … tabs); a tab bar line is skipped.
 * Each row: { name, level, block, school?, castingTime?, range?, duration?, components? }; level is
 * from a heading (a number) or null; block numbers each table or headed group, so spellLevelsFor
 * can work out a block's level from the spells it already knows.
 */
export function spellRowsIn(text) {
  const rows = []
  let level = null
  let block = 0
  let columns = null
  for (const line of String(text || '').split(/\n/)) {
    const t = line.trim()
    if (!t) continue
    if (line.includes('\t')) {
      const cells = line.split('\t').map((c) => c.trim())
      const filled = cells.filter(Boolean)
      if (filled.every((c) => LEVEL_LABEL.test(c))) continue // a tab bar: "Cantrip  1st Level  2nd Level"
      if (filled.some((c) => /^(spell name|name|school|casting time|range|duration|components)$/i.test(c))) {
        // A table's header row: a new table starts (its level, unless headed, comes from its spells).
        columns = cells.map((c) => c.toLowerCase())
        block++
        continue
      }
      const name = cleanSpellName(cells[0] || '')
      if (!name || rows.some((r) => r.name.toLowerCase() === name.toLowerCase())) continue
      const cell = (key, i) => cells[columns ? columns.findIndex((c) => c.startsWith(key)) : i] || ''
      rows.push({ name, level, block, school: cell('school', 1), castingTime: cell('casting', 2), range: cell('range', 3), duration: cell('duration', 4), components: cell('components', 5) })
      continue
    }
    if (isListHeading(t)) {
      const n = levelOfLabel(t)
      if (Number.isFinite(n)) {
        level = n
        block++
      }
      continue
    }
    for (const part of t.split(/[,;•]/)) {
      const name = cleanSpellName(part)
      if (name && !rows.some((r) => r.name.toLowerCase() === name.toLowerCase())) rows.push({ name, level, block })
    }
  }
  return rows
}

/** Spell names from a pasted spell list (see spellRowsIn). */
export const spellNamesIn = (text) => spellRowsIn(text).map((r) => r.name)

/**
 * Levels for a pasted list's rows: a heading's level, else the level most of the block's known
 * spells have (knownLevel(name) -> level or undefined). Returns Map(lowercase name -> level).
 */
export function spellLevelsFor(rows, knownLevel) {
  const votes = new Map()
  for (const r of rows) {
    const lv = knownLevel(r.name)
    if (lv === undefined || lv === null) continue
    const v = votes.get(r.block) || new Map()
    v.set(lv, (v.get(lv) || 0) + 1)
    votes.set(r.block, v)
  }
  const blockLevel = (b) => [...(votes.get(b) || new Map())].sort((x, y) => y[1] - x[1])[0]?.[0]
  return new Map(rows.map((r) => [r.name.toLowerCase(), r.level ?? knownLevel(r.name) ?? blockLevel(r.block) ?? null]))
}

export function classFromForm(form, rules, existing = null, spellIndex = () => null) {
  const name = form.name.trim()
  const index = newIndex(name, existing)
  const features = cleanEntries(form.features).map((f, i) => ({ ...f, level: Math.min(20, Math.max(1, numberOr(f.level, 1))), index: entryIndex(index, { ...f, level: numberOr(f.level, 1) }, i) }))
  const asiLevels = [...new Set(form.asiLevels.map(Number))].filter((l) => l >= 1 && l <= 20)
  const asi = { index: `${index}-ability-score-improvement`, name: ASI_NAME, level: asiLevels[0] || 4, class: index, desc: ASI_DESC }
  const featureDefs = [...features.map((f) => ({ index: f.index, name: f.name, level: f.level, class: index, desc: f.desc, ...usesOfEntry(f) })), ...(asiLevels.length ? [asi] : [])]
  const casts = form.casterType !== 'none'
  const template = casts ? rules.classes[SLOT_TEMPLATE[form.casterType]] : null
  const castLevel = numberOr(form.castLevel, 1)
  const skills = form.skillOptions.length ? form.skillOptions : rules.skills.map((s) => s.index)
  const skillCount = numberOr(form.skillCount)
  const wordFor = (n) => ['no', 'one', 'two', 'three', 'four', 'five', 'six'][n] || n
  const proficiencies = [...namedRefs(form.armor), ...namedRefs(form.weapons), ...namedRefs(form.tools)]
  const multiclass = form.multiclass.filter((p) => p.ability && numberOr(p.minimum)).map((p) => ({ ability: p.ability, minimum: numberOr(p.minimum) }))
  return {
    index,
    name,
    desc: form.desc.trim(),
    hitDie: numberOr(form.hitDie, 8),
    savingThrows: form.saves.slice(0, 2),
    proficiencies,
    choices: skillCount
      ? [
          {
            id: `class:${index}:proficiency:0`,
            label: `Choose ${wordFor(skillCount)} skills from ${form.skillOptions.length ? form.skillOptions.map((s) => rules.skills.find((x) => x.index === s)?.name || s).join(', ') : 'any skill'}`,
            choose: skillCount,
            kind: 'proficiency',
            from: skills.map((s) => skillRef(rules, s)),
          },
        ]
      : [],
    equipment: parseItems(form.equipment),
    equipmentChoices: form.equipmentChoices || [],
    spellcasting: casts ? { ability: form.castAbility, level: castLevel } : null,
    casterType: casts ? form.casterType : null,
    prepares: casts && form.prepares !== 'none' ? form.prepares : null,
    spellbook: casts && !!form.spellbook,
    spellList: casts && spellNamesIn(form.spellList).length ? spellNamesIn(form.spellList).map((n) => ({ index: spellIndex(n) || slug(n), name: n.replace(/\b\w/g, (c) => c.toUpperCase()) })) : null,
    multiclass: { prerequisites: form.multiclassAny ? [] : multiclass, prerequisiteAny: form.multiclassAny ? multiclass : [], proficiencies: [], choices: [] },
    subclassFlavor: form.subclassFlavor.trim() || 'Subclass',
    subclassLevel: Math.min(20, Math.max(1, numberOr(form.subclassLevel, 3))),
    levels: Array.from({ length: 20 }, (_, i) => {
      const level = i + 1
      const isAsi = asiLevels.includes(level)
      return {
        level,
        profBonus: Math.ceil(level / 4) + 1,
        asi: isAsi,
        features: [...features.filter((f) => f.level === level).map((f) => f.index), ...(isAsi ? [asi.index] : [])],
        spellcasting:
          casts && level >= castLevel
            ? { cantrips: numberOr(form.cantrips[i]), known: numberOr(form.known[i]) || null, slots: [...(form.slots?.[i] || template?.levels[i]?.spellcasting?.slots || Array(9).fill(0))] }
            : null,
        classSpecific: {},
      }
    }),
    subclasses: [],
    featureDefs,
    homebrew: true,
  }
}

/* ---------- subclasses ---------- */

/** The usual one-third caster slots (Eldritch Knight, Arcane Trickster), by class level. */
export const THIRD_CASTER_SLOTS = [[], [], [2], [3], [3], [3], [4, 2], [4, 2], [4, 2], [4, 3], [4, 3], [4, 3], [4, 3, 2], [4, 3, 2], [4, 3, 2], [4, 3, 3], [4, 3, 3], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 1]]
const nine = (a) => [...(a || []), ...Array(9).fill(0)].slice(0, 9)
/** A subclass's own spellcasting table (20 rows of cantrips, known, slots), the third-caster one by default. */
export const thirdCasterRows = () => THIRD_CASTER_SLOTS.map((slots) => ({ cantrips: 0, known: 0, slots: nine(slots) }))

export const emptySubclassForm = () => ({ name: '', class: '', flavor: '', desc: '', features: [], spells: '', casts: false, castAbility: 'int', castList: '', castLevel: 3, castRows: thirdCasterRows() })

export function subclassToForm(s, rules, { copy = false } = {}) {
  const own = new Map((s.featureDefs || []).map((f) => [f.index, f]))
  const byLevel = {}
  for (const x of s.spells || []) (byLevel[x.level] ||= []).push(x.spell.name)
  return {
    name: s.name || '',
    class: s.class || '',
    flavor: s.flavor || '',
    desc: s.desc || '',
    features: (s.levels || []).flatMap((l) =>
      l.features
        .map((i) => own.get(i) || rules.features[i])
        .filter(Boolean)
        .map((f) => ({ ...(copy || !own.has(f.index) ? {} : { index: f.index }), name: f.name, level: l.level, desc: f.desc || '', ...usesForm(f) })),
    ),
    spells: Object.entries(byLevel)
      .map(([lv, names]) => `${lv}: ${names.join(', ')}`)
      .join('\n'),
    casts: !!s.spellcasting,
    castAbility: s.spellcasting?.ability || 'int',
    castList: s.spellcasting?.list || '',
    castLevel: s.spellcasting?.level || 3,
    castRows: s.spellcasting?.table?.length ? s.spellcasting.table.map((r) => ({ cantrips: r.cantrips || 0, known: r.known || 0, slots: nine(r.slots) })) : thirdCasterRows(),
  }
}

/** spellIndex(name) finds a spell's index by name (SRD or homebrew); unknown names keep a made-up index. */
export function subclassFromForm(form, rules, existing = null, spellIndex = () => null) {
  const name = form.name.trim()
  const index = newIndex(name, existing)
  const features = cleanEntries(form.features).map((f, i) => ({ ...f, level: Math.min(20, Math.max(1, numberOr(f.level, 1))), index: entryIndex(index, { ...f, level: numberOr(f.level, 1) }, i) }))
  const levels = [...new Set(features.map((f) => f.level))].sort((a, b) => a - b).map((level) => ({ level, features: features.filter((f) => f.level === level).map((f) => f.index) }))
  const spells = lines(form.spells).flatMap((line) => {
    const m = line.match(/^(\d+)(?:st|nd|rd|th)?\s*(?:level)?\s*[:|-]?\s*(.+)$/i)
    if (!m) return []
    return commaList(m[2]).map((spellName) => ({ level: Number(m[1]), spell: { index: spellIndex(spellName) || slug(spellName), name: spellName.replace(/\b\w/g, (c) => c.toUpperCase()) } }))
  })
  const k = rules.classes[form.class]
  return {
    index,
    name,
    class: form.class,
    flavor: form.flavor.trim() || k?.subclassFlavor || 'Subclass',
    desc: form.desc.trim(),
    levels,
    spells,
    featureDefs: features.map((f) => ({ index: f.index, name: f.name, level: f.level, class: form.class, subclass: index, desc: f.desc, ...usesOfEntry(f) })),
    spellcasting: form.casts
      ? { ability: form.castAbility, list: form.castList || null, level: Math.min(20, Math.max(1, numberOr(form.castLevel, 3))), table: (form.castRows || thirdCasterRows()).map((r) => ({ cantrips: numberOr(r.cantrips), known: numberOr(r.known) || null, slots: nine(r.slots).map((n) => numberOr(n)) })) }
      : null,
    homebrew: true,
  }
}

/** Ability name for a select: 'str' -> 'Strength'. */
export const abilityOptions = ABILITIES.map((a) => ({ value: a, label: ABILITY_NAMES[a] }))

/* ---------- duplicates ---------- */

const PARENT_KEY = { subraces: 'race', subclasses: 'class' }
const nameWords = (s) => ` ${String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `

/**
 * One of the user's own homebrew entries that looks like the same thing as `entry` (a new one
 * being saved): the same kind (and, for subraces / subclasses, the same parent) with the same name,
 * or one name inside the other as whole words ("Path of the Lantern" / "TEST – Path of the Lantern").
 * Typical cause: a class's subclassNames made an empty subclass, then a full one was saved separately.
 * Returns { entry, empty } or null; empty = it has no text or features yet (a placeholder to fill in).
 */
export function similarOption(kind, list, entry) {
  const parentKey = PARENT_KEY[kind]
  const n = nameWords(entry.name)
  if (n.trim().length < 3) return null
  const found = (list || []).find((x) => {
    if (x.index === entry.index || (parentKey && x[parentKey] !== entry[parentKey])) return false
    const m = nameWords(x.name)
    return m === n || (m.trim().length >= 4 && n.includes(m)) || (n.trim().length >= 4 && m.includes(n))
  })
  if (!found) return null
  const empty = !String(found.desc || '').trim() && !(found.featureDefs || found.traitDefs || []).length && !(found.features || found.traits || []).length
  return { entry: found, empty }
}
