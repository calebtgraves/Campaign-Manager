/**
 * Character options as rules text: what the details panel shows for a race, subrace, class,
 * subclass, background or feat (type 'text': { name, subtitle, desc, facts, sections }).
 * Shared by the Character Options page and the character builder, so both read the same.
 */
import { ABILITY_NAMES } from './character'
import { featEffects } from './featEffects'

const signed = (n) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`)
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th']

/** "Skill: Stealth" -> "Stealth". */
export const shortName = (name) => String(name).replace(/^(Skill|Fighting Style|Metamagic|Draconic Ancestry|Dragon Ancestor|Pact of the|Saving Throw): ?/i, '').replace(/^\((.*)\)$/, '$1')

/** { str: 2, cha: 1 } -> "+2 STR, +1 CHA". */
export const bonusText = (bonuses) =>
  Object.entries(bonuses || {})
    .map(([a, n]) => `${signed(n)} ${a.toUpperCase()}`)
    .join(', ')

const names = (list) => (list || []).map((x) => shortName(x.name)).join(', ')
const choiceFacts = (choices = []) => choices.filter((c) => c.kind !== 'ability').map((c) => [c.label, `Choose ${c.choose} from ${c.from.map((o) => shortName(o.name)).join(', ')}`])

/** "Strength 13" / "Strength 13 or Dexterity 13". */
export const prerequisiteText = (list = [], any = false) => list.map((p) => `${ABILITY_NAMES[p.ability] || p.ability} ${p.minimum}`).join(any ? ' or ' : ', ')

const traitSections = (indexes, rules) => (indexes || []).map((i) => rules.traits[i]).filter(Boolean).map((t) => ({ name: t.name, desc: t.desc }))

/** One-line summary of a race, for lists. */
export function raceSummary(r) {
  const choice = (r.choices || []).find((c) => c.kind === 'ability')
  const free = choice && `+1 to ${choice.choose === 2 ? 'two' : choice.choose} others`
  return [[bonusText(r.abilityBonuses), free].filter(Boolean).join(', '), `${r.speed} ft`, r.size].filter(Boolean).join(' · ')
}

export function raceDetails(r, rules) {
  const abilityChoice = (r.choices || []).find((c) => c.kind === 'ability')
  return {
    type: 'text',
    name: r.name,
    subtitle: r.homebrew ? 'Homebrew race' : 'Race',
    facts: [
      ['Ability scores', [bonusText(r.abilityBonuses), abilityChoice && `${abilityChoice.label}: +1 to ${abilityChoice.choose} of your choice`].filter(Boolean).join('; ') || 'None'],
      ['Speed', `${r.speed} ft`],
      ['Size', r.size],
      ['Languages', names(r.languages) || '—'],
      ...(r.proficiencies?.length ? [['Proficiencies', names(r.proficiencies)]] : []),
      ...choiceFacts(r.choices),
      ...(r.subraces?.length ? [['Subraces', r.subraces.map((s) => s.name).join(', ')]] : []),
    ],
    desc: [r.desc, r.age && `**Age.** ${r.age}`, r.alignment && `**Alignment.** ${r.alignment}`, r.sizeDesc && `**Size.** ${r.sizeDesc}`, r.languageDesc && `**Languages.** ${r.languageDesc}`].filter(Boolean).join('\n\n'),
    sections: traitSections(r.traits, rules),
  }
}

export function subraceDetails(s, race, rules) {
  return {
    type: 'text',
    name: s.name,
    subtitle: `Subrace of ${race.name}`,
    facts: [
      ['Ability scores', bonusText(s.abilityBonuses) || 'None'],
      ...(s.languages?.length ? [['Languages', names(s.languages)]] : []),
      ...(s.proficiencies?.length ? [['Proficiencies', names(s.proficiencies)]] : []),
      ...choiceFacts(s.choices),
    ],
    desc: s.desc,
    sections: traitSections(s.traits, rules),
  }
}

/** One-line summary of a class, for lists. */
export const classSummary = (k) => [`d${k.hitDie}`, `${k.savingThrows.map((a) => a.toUpperCase()).join(' & ')} saves`, k.spellcasting && `${ABILITY_NAMES[k.spellcasting.ability]} caster`].filter(Boolean).join(' · ')

/** The class table: level, proficiency bonus, features, and for casters cantrips, spells known and slots. */
function classTable(k, rules) {
  const casts = k.levels.some((l) => l.spellcasting)
  const known = k.levels.some((l) => l.spellcasting?.known)
  const maxSlot = Math.max(0, ...k.levels.map((l) => (l.spellcasting?.slots || []).reduce((m, n, i) => (n ? i + 1 : m), 0)))
  // A column per spell slot level, as in the Player's Handbook (wide tables scroll in their box).
  const head = ['Level', 'Prof.', 'Features', ...(casts ? ['Cantrips'] : []), ...(known ? ['Known'] : []), ...ORDINAL.slice(0, maxSlot)]
  const rows = k.levels.map((l) => {
    const sc = l.spellcasting
    return [
      l.level,
      signed(l.profBonus),
      l.features.map((i) => rules.features[i]?.name || i).join(', ') || '—',
      ...(casts ? [sc?.cantrips || '—'] : []),
      ...(known ? [sc?.known || '—'] : []),
      ...Array.from({ length: maxSlot }, (_, i) => sc?.slots?.[i] || '—'),
    ]
  })
  const line = (cells) => `| ${cells.join(' | ')} |`
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n')
}

export function classDetails(k, rules) {
  const features = k.levels.flatMap((l) => l.features.map((i) => rules.features[i]).filter(Boolean).map((f) => ({ name: f.name, meta: `Level ${l.level}`, desc: f.desc })))
  return {
    type: 'text',
    name: k.name,
    subtitle: k.homebrew ? 'Homebrew class' : 'Class',
    facts: [
      ['Hit die', `d${k.hitDie}`],
      ['Saving throws', k.savingThrows.map((a) => ABILITY_NAMES[a]).join(', ')],
      ...(k.spellcasting ? [['Spellcasting', `${ABILITY_NAMES[k.spellcasting.ability]}, from level ${k.spellcasting.level || 1}`]] : []),
      ...(k.subclassLevel ? [[k.subclassFlavor || 'Subclass', `From level ${k.subclassLevel}: ${k.subclasses.map((s) => s.name).join(', ') || 'none yet'}`]] : []),
      ...(k.multiclass?.prerequisites?.length || k.multiclass?.prerequisiteAny?.length ? [['Multiclassing', prerequisiteText(k.multiclass.prerequisites?.length ? k.multiclass.prerequisites : k.multiclass.prerequisiteAny, !k.multiclass.prerequisites?.length)]] : []),
    ],
    // Long lists go in the text rather than the fact boxes.
    desc: [`**Proficiencies.** ${names(k.proficiencies) || 'None'}`, ...(k.choices || []).map((c) => `**${c.label.startsWith('Choose') ? 'Skills' : c.label}.** ${c.label.startsWith('Choose') ? c.label : `Choose ${c.choose} from ${c.from.map((o) => shortName(o.name)).join(', ')}`}`), classTable(k, rules)].join('\n\n'),
    sections: [...features, ...(k.spellList?.length ? [{ name: 'Spell list', meta: `${k.spellList.length} spells`, desc: k.spellList.map((s) => s.name).join(', ') }] : [])],
  }
}

/** One-line summary of a subclass, for lists. */
export const subclassSummary = (s, k) => `${s.flavor || k.subclassFlavor || 'Subclass'} · ${k.name}`

/** A subclass's own spellcasting table, as markdown, from the level it starts casting. */
function subclassCastTable(s, k) {
  const sc = s.spellcasting
  const top = Math.max(1, ...sc.table.map((r) => (r.slots || []).reduce((m, n, i) => (n ? i + 1 : m), 0)))
  const ord = (n) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`
  const known = sc.table.some((r) => r.known)
  const head = [`${k.name} level`, 'Cantrips', ...(known ? ['Spells known'] : []), ...Array.from({ length: top }, (_, i) => ord(i + 1))]
  const rows = sc.table
    .map((r, i) => [i + 1, r])
    .filter(([lv]) => lv >= sc.level)
    .map(([lv, r]) => [ord(lv), r.cantrips || '—', ...(known ? [r.known || '—'] : []), ...Array.from({ length: top }, (_, i) => r.slots?.[i] || '—')])
  return [`| ${head.join(' | ')} |`, `|${head.map(() => ' --- ').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')
}

export function subclassDetails(s, k, rules) {
  const spells = (s.spells || []).reduce((by, x) => ({ ...by, [x.level]: [...(by[x.level] || []), x.spell.name] }), {})
  return {
    type: 'text',
    name: s.name,
    subtitle: `${s.flavor || k.subclassFlavor || 'Subclass'} · ${k.name}${s.homebrew ? ' · Homebrew' : ''}`,
    facts: [
      ...(s.spellcasting ? [['Spellcasting', `${ABILITY_NAMES[s.spellcasting.ability]}, ${rules.classes[s.spellcasting.list]?.name || k.name} spells, from level ${s.spellcasting.level}`]] : []),
      ...Object.entries(spells).map(([lv, list]) => [`Spells at ${k.name} level ${lv}`, list.join(', ')]),
    ],
    desc: [s.desc, s.spellcasting?.table && subclassCastTable(s, k)].filter(Boolean).join('\n\n'),
    sections: (s.levels || []).flatMap((l) => l.features.map((i) => rules.features[i]).filter(Boolean).map((f) => ({ name: f.name, meta: `Level ${l.level}`, desc: f.desc }))),
  }
}

export const backgroundSummary = (b) => names(b.proficiencies) || 'Skills of your choice'

export function backgroundDetails(b) {
  const gear = (b.equipment || []).map((e) => `${e.count > 1 ? `${e.count} × ` : ''}${e.name}`)
  const gearChoices = (b.equipmentChoices || []).map((c) => c.label)
  return {
    type: 'text',
    name: b.name,
    subtitle: b.homebrew ? 'Homebrew background' : 'Background',
    facts: [
      ['Proficiencies', names(b.proficiencies) || 'None'],
      ...choiceFacts(b.choices),
      ...(gear.length || gearChoices.length ? [['Equipment', [...gear, ...gearChoices].join(', ')]] : []),
    ],
    desc: b.desc || '',
    sections: [
      ...(b.feature ? [{ name: b.feature.name, meta: 'Feature', desc: b.feature.desc }] : []),
      ...(b.personality?.options?.length ? [{ name: 'Personality traits', desc: b.personality.options.map((o, i) => `${i + 1}. ${o}`).join('\n') }] : []),
      ...(b.ideals?.options?.length ? [{ name: 'Ideals', desc: b.ideals.options.map((o, i) => `${i + 1}. ${o.desc}${o.alignments?.length ? ` (${o.alignments.join(', ')})` : ''}`).join('\n') }] : []),
      ...(b.bonds?.options?.length ? [{ name: 'Bonds', desc: b.bonds.options.map((o, i) => `${i + 1}. ${o}`).join('\n') }] : []),
      ...(b.flaws?.options?.length ? [{ name: 'Flaws', desc: b.flaws.options.map((o, i) => `${i + 1}. ${o}`).join('\n') }] : []),
    ],
  }
}

/** "Strength 13", "Proficiency with heavy armor", or both. */
const featPrerequisite = (f) => [prerequisiteText(f.prerequisites || []), f.prerequisiteText].filter(Boolean).join('; ')

export const featSummary = (f) => (featPrerequisite(f) ? `Requires ${featPrerequisite(f)}` : 'No prerequisite')

export function featDetails(f) {
  return {
    type: 'text',
    name: f.name,
    subtitle: f.homebrew ? 'Homebrew feat' : 'Feat',
    ...(f.homebrew && !f.shared && { homebrew: { kind: 'feats', index: f.index } }), // the details panel offers to edit it
    facts: [...(featPrerequisite(f) ? [['Prerequisite', featPrerequisite(f)]] : []), ...(featEffects(f).summary.length ? [['On your sheet', featEffects(f).summary.join(' · ')]] : [])],
    desc: f.desc,
  }
}

/**
 * The details panel target for one homebrew library entry of any section (a player's homebrew
 * up for review, say). rules: indexRules with that entry in it, so its parent race or class and
 * the traits and features it brings resolve.
 */
export function homebrewEntryDetails(section, entry, rules) {
  switch (section) {
    case 'races':
      return raceDetails(rules?.races[entry.index] || entry, rules)
    case 'subraces': {
      const race = rules?.races[entry.race]
      return subraceDetails(race?.subraces?.find((s) => s.index === entry.index) || entry, race || { name: 'a race that isn’t available' }, rules)
    }
    case 'classes':
      return classDetails(rules?.classes[entry.index] || entry, rules)
    case 'subclasses': {
      const k = rules?.classes[entry.class]
      return subclassDetails(k?.subclasses?.find((s) => s.index === entry.index) || entry, k || { name: 'a class that isn’t available' }, rules)
    }
    case 'backgrounds':
      return backgroundDetails(entry)
    case 'feats':
      return featDetails(entry)
    case 'spells':
      return { type: 'spell', index: entry.index, spell: entry }
    case 'items':
      return { type: 'item', item: { ...entry, source: 'custom' } }
    case 'spellLists':
      return { type: 'text', name: `${entry.className} expanded spells`, subtitle: 'Spells added to a class’s list', desc: (entry.spells || []).map((s) => `- ${s.name}`).join('\n') || 'No spells.' }
    default:
      return { type: 'text', name: entry.name || 'Homebrew', desc: entry.desc || '' }
  }
}
