/**
 * What a feat does to the numbers, read from its rules text, so any feat (SRD or homebrew,
 * pasted or typed) works on the sheet without filling in extra fields. Pure; shared by the
 * rules engine (derive) and the feat details panel.
 *
 * featEffects(feat) → {
 *   abilities: { fixed: { con: 1 }, choose: { count, amount, from: ['str', 'dex'] } | null },
 *   speed, initiative, hpPerLevel, passive: { perception, investigation },
 *   saveFromAbility (Resilient: proficiency in the chosen ability's saves), saves: ['con'],
 *   skills: n of your choice, languages: n of your choice,
 *   proficiencies: [{ index, name }] (armor), summary: ['Constitution +1', 'Speed +10 ft', …]
 * }
 * Things it can't tell from the text (conditional bonuses, new actions) stay as the feat's
 * text on the sheet, and any number can still be typed over.
 */
import { ABILITIES, ABILITY_NAMES } from './character'

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, a: 1, an: 1 }
const num = (w) => (/^\d+$/.test(w) ? Number(w) : WORDS[String(w).toLowerCase()] || 0)
const BY_NAME = Object.fromEntries(ABILITIES.map((a) => [ABILITY_NAMES[a].toLowerCase(), a]))
const abilitiesIn = (text) => [...String(text).matchAll(/strength|dexterity|constitution|intelligence|wisdom|charisma/gi)].map((m) => BY_NAME[m[0].toLowerCase()])

const ARMOR = [
  [/gain proficiency with heavy armor/i, { index: 'heavy-armor', name: 'Heavy Armor' }],
  [/gain proficiency with medium armor/i, { index: 'medium-armor', name: 'Medium Armor' }],
  [/gain proficiency with light armor/i, { index: 'light-armor', name: 'Light Armor' }],
  [/gain proficiency with (?:medium armor and )?shields/i, { index: 'shields', name: 'Shields' }],
]

export function featEffects(feat) {
  // A prerequisite line ("Prerequisite: Proficiency with medium armor") isn't something the feat gives.
  const text = (Array.isArray(feat?.desc) ? feat.desc.join('\n') : String(feat?.desc || '')).replace(/^.*prerequisites?:.*$/gim, '').replace(/\s+/g, ' ')
  const fx = { abilities: { fixed: {}, choose: null }, speed: 0, initiative: 0, hpPerLevel: 0, passive: { perception: 0, investigation: 0 }, saveFromAbility: false, saves: [], skills: 0, expertise: 0, languages: 0, proficiencies: [], summary: [] }

  // "Increase your Strength or Dexterity score by 1" / "Increase your Constitution score by 1"
  // / "Increase one ability score of your choice by 1" (to a maximum of 20 is the usual cap).
  // Set in the homebrew feat editor: { from: ['str'] or several to choose from, amount }
  const own = feat?.abilityIncrease
  if (own?.from?.length) {
    if (own.from.length === 1) fx.abilities.fixed[own.from[0]] = own.amount || 1
    else fx.abilities.choose = { count: 1, amount: own.amount || 1, from: [...own.from] }
  }
  if (!own?.from?.length) for (const m of text.matchAll(/increase (?:your )?((?:(?:strength|dexterity|constitution|intelligence|wisdom|charisma)(?:,\s*|\s+or\s+|,\s*or\s+)?)+) scores? by (\d|one|two)/gi)) {
    const list = [...new Set(abilitiesIn(m[1]))]
    const amount = num(m[2]) || 1
    if (list.length === 1) fx.abilities.fixed[list[0]] = (fx.abilities.fixed[list[0]] || 0) + amount
    else if (list.length > 1 && !fx.abilities.choose) fx.abilities.choose = { count: 1, amount, from: list }
  }
  const any = text.match(/increase (one|two) ability scores? of your choice by (\d|one|two)/i)
  if (any && !fx.abilities.choose) fx.abilities.choose = { count: num(any[1]), amount: num(any[2]) || 1, from: [...ABILITIES] }
  // Resilient: "Choose one ability score … Increase the chosen ability score by 1".
  const chosen = text.match(/increase the chosen ability score by (\d|one|two)/i)
  if (chosen && !fx.abilities.choose) fx.abilities.choose = { count: 1, amount: num(chosen[1]) || 1, from: [...ABILITIES] }

  const speed = text.match(/(?:your (?:walking )?)?speed increases by (\d+) feet/i)
  if (speed) fx.speed = Number(speed[1])

  const init = text.match(/\+(\d+) bonus to initiative/i) || text.match(/bonus to initiative (?:rolls )?equal to (?:your )?\+?(\d+)/i)
  if (init) fx.initiative = Number(init[1])

  // Tough: "increases by an amount equal to twice your level … an additional 2 hit points".
  if (/hit point maximum increases by an amount equal to twice your level/i.test(text)) fx.hpPerLevel = 2
  else if (/hit point maximum increases by an amount equal to your level/i.test(text)) fx.hpPerLevel = 1

  const passive = text.match(/\+(\d+) bonus to your passive ([^.]*)/i)
  if (passive) {
    if (/perception/i.test(passive[2])) fx.passive.perception = Number(passive[1])
    if (/investigation/i.test(passive[2])) fx.passive.investigation = Number(passive[1])
  }

  if (/proficiency in saving throws using the chosen ability/i.test(text)) fx.saveFromAbility = true
  for (const m of text.matchAll(/proficiency in ((?:strength|dexterity|constitution|intelligence|wisdom|charisma)(?:(?:,\s*|\s+and\s+|,\s*and\s+)(?:strength|dexterity|constitution|intelligence|wisdom|charisma))*) saving throws/gi)) fx.saves.push(...abilitiesIn(m[1]))

  const skills = text.match(/proficiency in any combination of (\w+) skills/i) || text.match(/proficiency (?:in|with) (\w+) skills? of your choice/i)
  if (skills) fx.skills = num(skills[1])
  // Skill Expert: "Choose one skill in which you have proficiency. You gain expertise with that skill"
  const expert = text.match(/choose (one|two|three|\d) (?:of your )?skills? (?:in which you have proficiency|you are proficient in)[^.]*\.[^.]*expertise/i) || text.match(/gain expertise (?:in|with) (one|two|three|\d) skills?/i)
  if (expert) fx.expertise = num(expert[1]) || 1
  // Set in the homebrew feat editor: wins over the text
  if (feat?.skillGrants) {
    fx.skills = feat.skillGrants.skills || 0
    fx.expertise = feat.skillGrants.expertise || 0
  }

  const langs = text.match(/learn (\w+) languages? of your choice/i)
  if (langs) fx.languages = num(langs[1])

  for (const [re, prof] of ARMOR) if (re.test(text)) fx.proficiencies.push(prof)

  // In words, for the details panel and the builder.
  for (const [a, n] of Object.entries(fx.abilities.fixed)) fx.summary.push(`${ABILITY_NAMES[a]} +${n}`)
  if (fx.abilities.choose) {
    const c = fx.abilities.choose
    fx.summary.push(c.from.length === 6 ? `+${c.amount} to ${c.count === 1 ? 'an ability' : `${c.count} abilities`} of your choice` : `${c.from.map((a) => ABILITY_NAMES[a]).join(' or ')} +${c.amount}`)
  }
  if (fx.saveFromAbility) fx.summary.push('Saving throws with that ability')
  if (fx.saves.length) fx.summary.push(`${fx.saves.map((a) => ABILITY_NAMES[a]).join(', ')} saving throws`)
  if (fx.speed) fx.summary.push(`Speed +${fx.speed} ft`)
  if (fx.initiative) fx.summary.push(`Initiative +${fx.initiative}`)
  if (fx.hpPerLevel) fx.summary.push(`+${fx.hpPerLevel} hit points per level`)
  if (fx.passive.perception) fx.summary.push(`Passive Perception +${fx.passive.perception}`)
  if (fx.passive.investigation) fx.summary.push(`Passive Investigation +${fx.passive.investigation}`)
  if (fx.expertise) fx.summary.push(`Expertise in ${fx.expertise} skill${fx.expertise === 1 ? '' : 's'}`)
  if (fx.skills) fx.summary.push(`${fx.skills} skill${fx.skills === 1 ? '' : 's'} of your choice`)
  if (fx.languages) fx.summary.push(`${fx.languages} language${fx.languages === 1 ? '' : 's'} of your choice`)
  for (const p of fx.proficiencies) fx.summary.push(p.name)
  // Magic Initiate style: "Choose a class: bard, cleric, … You learn two cantrips of your choice
  // from that class's spell list … choose one 1st-level spell to learn from that same list".
  const classes = text.match(/choose (?:a|one) class:?\s*([a-z ,]+?)(?:\.|$)/i)
  if (classes) {
    const lists = classes[1].split(/,|\bor\b/i).map((x) => x.trim().toLowerCase()).filter(Boolean)
    const picks = []
    const cantrips = text.match(/learn (one|two|three|four|\d) cantrips?/i)
    if (cantrips) picks.push({ level: 0, count: num(cantrips[1]) || 1 })
    for (const m of text.matchAll(/(one|two|three|\d) (\d)(?:st|nd|rd|th)-level spells?/gi)) picks.push({ level: Number(m[2]), count: num(m[1]) || 1 })
    if (lists.length && picks.length) {
      fx.spellChoice = { lists, picks }
      fx.summary.push(`Spells from the ${lists.length > 1 ? 'chosen class' : lists[0]} list`)
    }
  }
  return fx
}
