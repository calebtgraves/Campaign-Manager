/**
 * Builds public/data/character-srd.json: the SRD's character-building rules (races,
 * subraces, classes with all 20 levels, subclasses, features, backgrounds, feats,
 * languages, skills) from dnd5eapi.co, in the app's own simpler shape, which homebrew
 * races, classes, subclasses, backgrounds and feats use too (see src/lib/characterRules.js).
 *
 * The SRD doesn't change, so this is a snapshot rather than hundreds of API calls per
 * visit. Run again to refresh it:  node scripts/build-character-srd.mjs
 *
 * A "choice" everywhere is { id, label, choose, kind, from: [{ index, name }] }, where kind
 * is proficiency | language | ability | feature | trait | spell | equipment.
 */
import { writeFileSync } from 'node:fs'

const BASE = 'https://www.dnd5eapi.co'
const API = `${BASE}/api/2014`
const ABILITIES = ['str', 'dex', 'con', 'int', 'wis', 'cha']

const cache = new Map()
async function get(path) {
  const url = path.startsWith('/api/') ? `${BASE}${path}` : `${API}${path}`
  if (!cache.has(url)) {
    cache.set(
      url,
      (async () => {
        for (let attempt = 0; ; attempt++) {
          const res = await fetch(url)
          if (res.ok) return res.json()
          if (res.status === 404) return null
          if (attempt > 4) throw new Error(`${res.status} ${url}`)
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
        }
      })(),
    )
  }
  return cache.get(url)
}

/** Runs fn over items, a few at a time. */
async function each(items, fn, limit = 8) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i], i)
      }
    }),
  )
  return out
}

const list = async (path) => (await get(path)).results
const text = (desc) => (Array.isArray(desc) ? desc.join('\n\n') : desc || '')
const ref = (r) => ({ index: r.index, name: r.name })
const abilityOf = (r) => r.index // ability-score refs are { index: 'str' }

/** Options of an API choice, flattened to [{ index, name }] (resource lists are fetched). */
async function optionsOf(from) {
  if (!from) return []
  if (from.option_set_type === 'resource_list') return (await list(from.resource_list_url)).map(ref)
  if (from.option_set_type === 'equipment_category') {
    const cat = await get(`/equipment-categories/${from.equipment_category.index}`)
    return cat.equipment.map(ref)
  }
  const out = []
  for (const o of from.options) {
    if (o.option_type === 'choice') out.push(...(await optionsOf(o.choice.from))) // "one artisan's tool or one instrument": one list
    else if (o.item) out.push(ref(o.item))
    else if (o.ability_score) out.push({ index: o.ability_score.index, name: o.ability_score.name, bonus: o.bonus })
    else if (o.string) out.push({ index: o.string, name: o.string })
  }
  const seen = new Set()
  return out.filter((o) => !seen.has(o.index) && seen.add(o.index))
}

/** How many to pick. "Pick 1 of [pick 2 from A, pick 2 from B]" becomes "pick 2 from A and B". */
function chooseOf(c) {
  const nested = (c.from?.options || []).filter((o) => o.option_type === 'choice')
  if (c.choose === 1 && nested.length && nested.length === c.from.options.length) return Math.max(...nested.map((o) => o.choice.choose))
  return c.choose
}

async function choiceOf(c, { id, label, kind }) {
  if (!c) return null
  return { id, label: label || c.desc || '', choose: chooseOf(c), kind, from: await optionsOf(c.from) }
}

const kindOfProficiencyChoice = (from) => (from.every((o) => o.index.startsWith('skill-')) ? 'proficiency' : 'proficiency')

/* ---------- traits (race features) ---------- */

async function buildTraits() {
  const traits = {}
  await each(await list('/traits'), async (r) => {
    const t = await get(`/traits/${r.index}`)
    const choices = []
    if (t.proficiency_choices) choices.push(await choiceOf(t.proficiency_choices, { id: `trait:${t.index}:proficiency`, label: t.name, kind: 'proficiency' }))
    if (t.language_options) choices.push(await choiceOf(t.language_options, { id: `trait:${t.index}:language`, label: t.name, kind: 'language' }))
    const spec = t.trait_specific || {}
    if (spec.subtrait_options) choices.push(await choiceOf(spec.subtrait_options, { id: `trait:${t.index}:subtrait`, label: t.name, kind: 'trait' }))
    if (spec.spell_options) choices.push(await choiceOf(spec.spell_options, { id: `trait:${t.index}:spell`, label: t.name, kind: 'spell' }))
    traits[t.index] = {
      index: t.index,
      name: t.name,
      desc: text(t.desc),
      proficiencies: (t.proficiencies || []).map(ref),
      choices: choices.filter(Boolean),
      ...(spec.damage_type && { damageType: spec.damage_type.name }),
      ...(spec.breath_weapon && { breathWeapon: { name: spec.breath_weapon.name, desc: text(spec.breath_weapon.desc), area: spec.breath_weapon.area_of_effect, dc: spec.breath_weapon.dc?.dc_type?.index } }),
      ...(t.parent && { parent: t.parent.index }),
    }
  })
  return traits
}

/* ---------- races ---------- */

async function buildRace(r, traits) {
  const race = await get(`/races/${r.index}`)
  const choices = []
  if (race.ability_bonus_options) choices.push(await choiceOf(race.ability_bonus_options, { id: `race:${race.index}:ability`, label: 'Ability score increases', kind: 'ability' }))
  if (race.language_options) choices.push(await choiceOf(race.language_options, { id: `race:${race.index}:language`, label: 'Extra language', kind: 'language' }))
  if (race.starting_proficiency_options) choices.push(await choiceOf(race.starting_proficiency_options, { id: `race:${race.index}:proficiency`, label: 'Proficiency', kind: 'proficiency' }))
  const subraces = await each(race.subraces || [], async (s) => {
    const sub = await get(`/subraces/${s.index}`)
    const subChoices = []
    if (sub.language_options) subChoices.push(await choiceOf(sub.language_options, { id: `subrace:${sub.index}:language`, label: 'Extra language', kind: 'language' }))
    return {
      index: sub.index,
      name: sub.name,
      desc: text(sub.desc),
      abilityBonuses: Object.fromEntries((sub.ability_bonuses || []).map((b) => [abilityOf(b.ability_score), b.bonus])),
      proficiencies: (sub.starting_proficiencies || []).map(ref),
      languages: (sub.languages || []).map(ref),
      traits: (sub.racial_traits || []).map((t) => t.index).filter((i) => traits[i]),
      choices: subChoices,
    }
  })
  return {
    index: race.index,
    name: race.name,
    speed: race.speed,
    size: race.size,
    sizeDesc: race.size_description || '',
    age: race.age || '',
    alignment: race.alignment || '',
    languageDesc: race.language_desc || '',
    abilityBonuses: Object.fromEntries((race.ability_bonuses || []).map((b) => [abilityOf(b.ability_score), b.bonus])),
    proficiencies: (race.starting_proficiencies || []).map(ref),
    languages: (race.languages || []).map(ref),
    traits: (race.traits || []).map((t) => t.index).filter((i) => traits[i]),
    choices,
    subraces,
  }
}

/* ---------- classes ---------- */

/** A starting-equipment option: [{ index, name, count }] or a category pick { category, name, choose, from }. */
async function equipmentOption(o) {
  if (o.option_type === 'counted_reference') return [{ index: o.of.index, name: o.of.name, count: o.count }]
  if (o.option_type === 'reference') return [{ index: o.item.index, name: o.item.name, count: 1 }]
  if (o.option_type === 'multiple') return (await each(o.items, equipmentOption, 2)).flat()
  if (o.option_type === 'choice') {
    const c = o.choice
    return [{ pick: { label: c.desc || `${c.choose} from ${c.from.equipment_category?.name || 'a list'}`, choose: c.choose, from: await optionsOf(c.from) } }]
  }
  return []
}

async function equipmentChoices(options, prefix) {
  return each(options || [], async (c, i) => {
    if (c.from.option_set_type === 'equipment_category') {
      return { id: `${prefix}:equipment:${i}`, label: c.desc || `Choose ${c.choose}: ${c.from.equipment_category.name}`, choose: 1, options: [[{ pick: { label: c.from.equipment_category.name, choose: c.choose, from: await optionsOf(c.from) } }]] }
    }
    return { id: `${prefix}:equipment:${i}`, label: c.desc || '', choose: c.choose, options: await each(c.from.options, equipmentOption, 2) }
  }, 2)
}

function slotsOf(sc) {
  if (!sc) return null
  const slots = Array.from({ length: 9 }, (_, i) => sc[`spell_slots_level_${i + 1}`] || 0)
  return { cantrips: sc.cantrips_known ?? 0, known: sc.spells_known ?? null, slots }
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1)
const skillOptions = async () => (await list('/skills')).map((s) => ({ index: `skill-${s.index}`, name: `Skill: ${s.name}` }))
const languageOptions = async () => (await list('/languages')).map(ref)

/**
 * Choices the API only describes in words, by feature index. A spell choice has no options
 * of its own (from: []): spellFrom says which spells it offers ({ class (name), level,
 * maxLevel, known: only spells the character already has }), and the builder fills them in.
 * countsAsKnown: the spells count against the class's spells known (Magical Secrets).
 * marks: the picks are spells the character already has, marked rather than added (Spell Mastery).
 */
const spellChoice = (f, label, choose, spellFrom, extra = {}, id = `feature:${f.index}`) => ({ id, label, choose, kind: 'spell', from: [], spellFrom, ...extra })
const TEXT_CHOICES = {
  'bonus-proficiencies': async (f) => [{ id: `feature:${f.index}`, label: 'Bonus Proficiencies', choose: 3, kind: 'proficiency', from: await skillOptions() }],
  'bonus-cantrip': (f) => [spellChoice(f, 'Bonus cantrip', 1, { class: 'Druid', level: 0 })],
  'magical-secrets-1': (f) => [spellChoice(f, 'Magical Secrets', 2, { maxLevel: 5 }, { countsAsKnown: true })],
  'magical-secrets-2': (f) => [spellChoice(f, 'Magical Secrets', 2, { maxLevel: 7 }, { countsAsKnown: true })],
  'magical-secrets-3': (f) => [spellChoice(f, 'Magical Secrets', 2, { maxLevel: 9 }, { countsAsKnown: true })],
  'additional-magical-secrets': (f) => [spellChoice(f, 'Additional Magical Secrets', 2, { maxLevel: 3 })],
  'mystic-arcanum-6th-level': (f) => [spellChoice(f, 'Mystic Arcanum (6th level)', 1, { class: 'Warlock', level: 6 })],
  'mystic-arcanum-7th-level': (f) => [spellChoice(f, 'Mystic Arcanum (7th level)', 1, { class: 'Warlock', level: 7 })],
  'mystic-arcanum-8th-level': (f) => [spellChoice(f, 'Mystic Arcanum (8th level)', 1, { class: 'Warlock', level: 8 })],
  'mystic-arcanum-9th-level': (f) => [spellChoice(f, 'Mystic Arcanum (9th level)', 1, { class: 'Warlock', level: 9 })],
  'pact-of-the-tome': (f) => [spellChoice(f, 'Book of Shadows cantrips', 3, { level: 0 })],
  'spell-mastery': (f) => [
    spellChoice(f, 'Spell Mastery (1st level)', 1, { class: 'Wizard', level: 1, known: true }, { marks: 'Spell Mastery' }, `feature:${f.index}:1`),
    spellChoice(f, 'Spell Mastery (2nd level)', 1, { class: 'Wizard', level: 2, known: true }, { marks: 'Spell Mastery' }, `feature:${f.index}:2`),
  ],
  'signature-spell': (f) => [spellChoice(f, 'Signature Spells', 2, { class: 'Wizard', level: 3, known: true }, { marks: 'Signature spell' })],
}

/** An API string-option list ("aberrations", "beasts"…) as a choice of kind option. */
const optionChoice = (c, id, label) => ({ id, label, choose: c.choose || 1, kind: 'option', from: c.from.options.map((o) => (typeof o === 'string' ? o : o.string)).map((s) => ({ index: s, name: capital(s) })) })

/** An invocation's prerequisites: { level, feature, spell } (indexes). */
function requiresOf(f) {
  const out = {}
  for (const p of f.prerequisites || []) {
    if (p.type === 'level' && p.level) out.level = p.level
    if (p.type === 'feature' && p.feature) out.feature = p.feature.split('/').pop()
    if (p.type === 'spell' && p.spell) out.spell = p.spell.split('/').pop()
  }
  return Object.keys(out).length ? out : null
}

async function buildFeature(index, features) {
  if (features[index] !== undefined) return
  features[index] = null // in progress
  const f = await get(`/features/${index}`)
  if (!f) {
    delete features[index]
    return
  }
  let choice = null
  let choices = []
  const spec = f.feature_specific || {}
  if (spec.subfeature_options) choice = await choiceOf(spec.subfeature_options, { id: `feature:${f.index}`, label: f.name, kind: 'feature' })
  else if (spec.invocations?.length) {
    // How many grows with the class table's "Invocations Known" column (countBy).
    choice = { id: `feature:${f.index}`, label: f.name, choose: 2, countBy: 'invocations_known', kind: 'feature', from: spec.invocations.map(ref) }
  } else if (spec.enemy_type_options) {
    // Each Favored Enemy feature adds one enemy type and a language its creatures speak.
    choice = optionChoice(spec.enemy_type_options, `feature:${f.index}`, 'Favored enemy')
    choices = [{ id: `feature:${f.index}:language`, label: 'Favored enemy language', choose: 1, kind: 'language', from: await languageOptions() }]
  } else if (spec.terrain_type_options) choice = optionChoice(spec.terrain_type_options, `feature:${f.index}`, 'Favored terrain')
  else if (TEXT_CHOICES[f.index]) [choice, ...choices] = await TEXT_CHOICES[f.index](f)
  else if (spec.expertise_options) {
    // Expertise: "choose 2 of your skill proficiencies" (or Thieves' Tools)
    // Every SRD Expertise feature doubles two proficiencies (the API nests this as "one of several pairs").
    choice = await choiceOf(spec.expertise_options, { id: `feature:${f.index}`, label: f.name, kind: 'expertise' })
    choice.choose = 2
    if (f.class?.index === 'rogue' && !choice.from.some((o) => o.index === 'thieves-tools')) choice.from.push({ index: 'thieves-tools', name: "Thieves' Tools" })
  }
  features[index] = {
    index: f.index,
    name: f.name,
    level: f.level,
    class: f.class?.index,
    ...(f.subclass && { subclass: f.subclass.index }),
    ...(f.parent && { parent: f.parent.index }),
    desc: text(f.desc),
    ...(choice && { choice }),
    ...(choices.length && { choices }),
    ...(requiresOf(f) && { requires: requiresOf(f) }),
  }
  if (choice?.kind === 'feature') await each(choice.from, (o) => buildFeature(o.index, features), 4)
}

async function buildClass(r, features) {
  const k = await get(`/classes/${r.index}`)
  const levels = await get(`/classes/${r.index}/levels`)
  const base = levels.filter((l) => !l.subclass).sort((a, b) => a.level - b.level)
  for (const l of base) await each(l.features, (f) => buildFeature(f.index, features), 6)
  const subclasses = await each(k.subclasses, async (s) => {
    const sub = await get(`/subclasses/${s.index}`)
    const subLevels = (await get(`/subclasses/${s.index}/levels`)) || []
    for (const l of subLevels) await each(l.features, (f) => buildFeature(f.index, features), 6)
    // Circle of the Land: each spell belongs to one land (a "circle-of-the-land-arctic" prerequisite).
    // when: the land; the subclass then asks which land (a choice of kind option).
    const landOf = (sp) => sp.prerequisites?.find((p) => p.type === 'feature' && p.index?.startsWith('circle-of-the-land-'))?.index.replace('circle-of-the-land-', '')
    const spells = (sub.spells || []).map((sp) => ({ level: sp.prerequisites?.find((p) => p.type === 'level')?.index?.split('-').pop() * 1 || null, spell: ref(sp.spell), ...(landOf(sp) && { when: landOf(sp) }) }))
    const lands = [...new Set(spells.map((sp) => sp.when).filter(Boolean))]
    return {
      index: sub.index,
      name: sub.name,
      flavor: sub.subclass_flavor,
      desc: text(sub.desc),
      levels: subLevels.filter((l) => l.features?.length).map((l) => ({ level: l.level, features: l.features.map((f) => f.index) })),
      spells,
      ...(lands.length && { choices: [{ id: `subclass:${sub.index}:land`, label: 'Your land', choose: 1, kind: 'option', from: lands.map((l) => ({ index: l, name: capital(l) })) }] }),
    }
  })
  const subclassLevel = Math.min(...subclasses.flatMap((s) => s.levels.map((l) => l.level)), 99)
  const choices = await each(k.proficiency_choices || [], (c, i) => choiceOf(c, { id: `class:${k.index}:proficiency:${i}`, label: c.desc || 'Skill proficiencies', kind: 'proficiency' }), 2)
  const mc = k.multi_classing || {}
  return {
    index: k.index,
    name: k.name,
    hitDie: k.hit_die,
    savingThrows: k.saving_throws.map(abilityOf),
    proficiencies: k.proficiencies.filter((p) => !p.index.startsWith('saving-throw-')).map(ref),
    choices,
    equipment: (k.starting_equipment || []).map((e) => ({ index: e.equipment.index, name: e.equipment.name, count: e.quantity })),
    equipmentChoices: await equipmentChoices(k.starting_equipment_options, `class:${k.index}`),
    spellcasting: k.spellcasting ? { ability: k.spellcasting.spellcasting_ability.index, level: k.spellcasting.level } : null,
    multiclass: {
      prerequisites: (mc.prerequisites || []).map((p) => ({ ability: p.ability_score.index, minimum: p.minimum_score })),
      prerequisiteAny: mc.prerequisite_options ? mc.prerequisite_options.from.options.map((o) => ({ ability: o.ability_score.index, minimum: o.minimum_score })) : [],
      proficiencies: (mc.proficiencies || []).map(ref),
      choices: await each(mc.proficiency_choices || [], (c, i) => choiceOf(c, { id: `multiclass:${k.index}:proficiency:${i}`, label: c.desc || 'Proficiency', kind: 'proficiency' }), 2),
    },
    subclassFlavor: subclasses[0]?.flavor || 'Subclass',
    subclassLevel: subclassLevel === 99 ? null : subclassLevel,
    levels: base.map((l) => ({
      level: l.level,
      profBonus: l.prof_bonus,
      asi: (l.ability_score_bonuses || 0) > (base.find((x) => x.level === l.level - 1)?.ability_score_bonuses || 0),
      features: l.features.map((f) => f.index).filter((i) => features[i]),
      spellcasting: slotsOf(l.spellcasting),
      classSpecific: l.class_specific || {},
    })),
    subclasses,
  }
}

/* ---------- backgrounds, feats, languages, skills ---------- */

async function buildBackground(r) {
  const b = await get(`/backgrounds/${r.index}`)
  const choices = []
  if (b.language_options) choices.push(await choiceOf(b.language_options, { id: `background:${b.index}:language`, label: 'Languages', kind: 'language' }))
  const table = async (t, kind) => (t ? { choose: t.choose, options: (await optionsOf(t.from)).map((o) => o.name) } : null)
  const ideals = b.ideals ? { choose: b.ideals.choose, options: b.ideals.from.options.map((o) => ({ desc: o.desc, alignments: (o.alignments || []).map((a) => a.name) })) } : null
  return {
    index: b.index,
    name: b.name,
    proficiencies: (b.starting_proficiencies || []).map(ref),
    choices,
    equipment: (b.starting_equipment || []).map((e) => ({ index: e.equipment.index, name: e.equipment.name, count: e.quantity })),
    equipmentChoices: await equipmentChoices(b.starting_equipment_options, `background:${b.index}`),
    feature: b.feature ? { name: b.feature.name, desc: text(b.feature.desc) } : null,
    personality: await table(b.personality_traits),
    ideals,
    bonds: await table(b.bonds),
    flaws: await table(b.flaws),
  }
}

async function buildFeat(r) {
  const f = await get(`/feats/${r.index}`)
  return { index: f.index, name: f.name, desc: text(f.desc), prerequisites: (f.prerequisites || []).map((p) => ({ ability: p.ability_score?.index, minimum: p.minimum_score })) }
}

const EQUIPMENT_CATEGORIES = ['simple-weapons', 'martial-weapons', 'simple-melee-weapons', 'simple-ranged-weapons', 'martial-melee-weapons', 'martial-ranged-weapons', 'melee-weapons', 'ranged-weapons', 'light-armor', 'medium-armor', 'heavy-armor', 'shields', 'musical-instruments', 'artisans-tools', 'gaming-sets', 'holy-symbols', 'arcane-foci', 'druidic-foci', 'equipment-packs', 'ammunition']

async function main() {
  console.log('traits…')
  const traits = await buildTraits()
  console.log('races…')
  const races = await each(await list('/races'), (r) => buildRace(r, traits), 3)
  console.log('classes…')
  const features = {}
  const classes = []
  for (const r of await list('/classes')) {
    classes.push(await buildClass(r, features))
    console.log(' ', r.name)
  }
  console.log('backgrounds, feats, languages, skills…')
  const backgrounds = await each(await list('/backgrounds'), buildBackground, 2)
  const feats = await each(await list('/feats'), buildFeat, 2)
  const languages = await each(await list('/languages'), async (r) => {
    const l = await get(`/languages/${r.index}`)
    return { index: l.index, name: l.name, type: l.type, script: l.script || '' }
  })
  const skills = await each(await list('/skills'), async (r) => {
    const s = await get(`/skills/${r.index}`)
    return { index: s.index, name: s.name, ability: s.ability_score.index }
  })
  // The items in each category homebrew equipment can name ("a martial weapon", "an artisan's tools"),
  // so a homebrew class or background's "two simple weapons" becomes a pick (lib/characterOptionForms parseItems).
  const equipmentCategories = Object.fromEntries(
    await each(EQUIPMENT_CATEGORIES, async (index) => {
      const cat = await get(`/equipment-categories/${index}`)
      return [index, { name: cat.name, from: cat.equipment.filter((e) => !e.url?.includes('/magic-items/')).map(ref) }]
    }, 4),
  )
  const out = {
    source: 'SRD 5.1 (2014) via dnd5eapi.co',
    builtAt: new Date().toISOString().slice(0, 10),
    abilities: ABILITIES,
    skills,
    languages,
    races,
    traits,
    classes,
    features: Object.fromEntries(Object.entries(features).filter(([, f]) => f)),
    backgrounds,
    feats,
    equipmentCategories,
  }
  const file = new URL('../public/data/character-srd.json', import.meta.url)
  writeFileSync(file, JSON.stringify(out))
  console.log(`wrote ${file.pathname}: ${races.length} races, ${classes.length} classes, ${Object.keys(out.features).length} features, ${Object.keys(traits).length} traits, ${backgrounds.length} backgrounds, ${feats.length} feats`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
