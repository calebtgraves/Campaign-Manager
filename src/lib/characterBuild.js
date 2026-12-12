import { derive } from './characterRules'
/**
 * Character building steps that change a character, shared by the app's builder and sheet
 * (pages/character/Builder.jsx, SheetView.jsx) and the MCP tools (worker/mcp/tools/characters.js),
 * so an AI's edit is the same as one made in the app. Pure: they take a character and a worked-out
 * sheet (lib/characterRules.js derive) and return values or the next character.
 */

/**
 * Picks to store for a list: the new picks plus the overlapping ones still waiting for a
 * replacement. Derive drops overlaps from the list's picks; storing them keeps the overlap known
 * (and its list reopened) until every one has been replaced, not just the first.
 */
export const withOverlaps = (ch, picks) => [...picks, ...(ch.overlaps || []).slice(0, Math.max(0, ch.choose - picks.length)).map((o) => o.index)]

/* ---------- spells ---------- */

/**
 * Spells a class already has from elsewhere, index -> where from: a race's cantrip (High Elf
 * Cantrip) and the class's subclass spells, which are always prepared. Picking one again in the
 * class's list would waste a pick, so they're greyed out there, and a duplicate doesn't count.
 */
export function spellsKnownElsewhere(sheet, classIndex) {
  const known = new Map()
  for (const ch of sheet.choices.race) if (ch.kind === 'spell') for (const pick of ch.picks) known.set(pick, ch.label)
  const k = sheet.classes.find((x) => x.index === classIndex)
  for (const s of k?.subclass?.spells || []) if (!s.level || s.level <= k.level) known.set(s.spell.index, `your ${k.subclass.name} (always prepared)`)
  return known
}

/** For each spellcasting class: how many cantrips and spells it needs and has. */
export function spellCounts(character, sheet) {
  return sheet.casting.map((e) => {
    const elsewhere = spellsKnownElsewhere(sheet, e.classIndex)
    const mine = character.spells.list?.filter((s) => s.class === e.classIndex && !elsewhere.has(s.index)) || []
    const cantrips = mine.filter((s) => s.level === 0).length
    const leveled = mine.filter((s) => s.level > 0).length
    const level = sheet.classes.find((k) => k.index === e.classIndex)?.level || 1
    const need = e.spellbook ? 6 + 2 * (level - 1) : e.known ?? e.prepared
    return { entry: e, cantrips: { have: cantrips, need: e.cantrips }, spells: { have: leveled, need, label: e.spellbook ? 'In your spellbook' : e.known !== null ? 'Spells known' : 'Prepared each day' } }
  })
}

/** The spells a casting entry can pick from (its class's list, or a homebrew class's pasted list). spells: spell summaries. */
export const spellPoolFor = (entry, spells) => (spells || []).filter((s) => s.classes.includes(entry.listName || entry.className) || entry.spellList?.includes(s.name.toLowerCase()))

// Why a chosen spell is outside what its class offers, or null when it fits. Like a paper sheet,
// such spells are allowed (a DM's ruling) but marked on the sheet and warned about by the MCP.
export function spellOutside(entry, spell, spells) {
  const found = (spells || []).find((s) => s.index === spell.index)
  if (found && !spellPoolFor(entry, [found]).length) return `not on the ${entry.listName || entry.className} list`
  if (spell.level > 0 && spell.level > entry.maxLevel) return `above the level ${entry.maxLevel} you can cast`
  return null
}

/**
 * Adds or removes a spell in a class's list, as the Spells step does: a wizard's spellbook spells
 * start unprepared, others prepared; a replacement pick drops the duplicate known elsewhere.
 */
export function withSpellToggled(character, sheet, spell, classIndex) {
  const list = character.spells.list || []
  const has = list.some((s) => s.index === spell.index && s.class === classIndex)
  const elsewhere = spellsKnownElsewhere(sheet, classIndex)
  const spellbook = sheet.casting.find((e) => e.classIndex === classIndex)?.spellbook
  const current = list.filter((s) => has || !(s.class === classIndex && elsewhere.has(s.index) && (s.level === 0) === (spell.level === 0)))
  const next = has ? current.filter((s) => !(s.index === spell.index && s.class === classIndex)) : [...current, { index: spell.index, name: spell.name, level: spell.level, class: classIndex, prepared: spell.level > 0 && !spellbook }]
  return { ...character, spells: { ...character.spells, list: next } }
}

/* ---------- equipment ---------- */

/* ---------- starting equipment ---------- */

const COUNT_WORDS = { a: 1, an: 1, one: 1, any: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, twenty: 20 }
// Item text that names a kind of item rather than one item -> its equipment category.
const CATEGORY_NAMES = [
  [/^(simple|martial) (melee|ranged) weapons?$/, (m) => `${m[1]}-${m[2]}-weapons`],
  [/^(simple|martial) weapons?$/, (m) => `${m[1]}-weapons`],
  [/^(melee|ranged) weapons?$/, (m) => `${m[1]}-weapons`],
  [/^(light|medium|heavy) armou?r$/, (m) => `${m[1]}-armor`],
  [/^(?:musical )?instruments?$/, () => 'musical-instruments'],
  [/^artisan(?:'|’)?s? tools?$/, () => 'artisans-tools'],
  [/^gaming sets?$/, () => 'gaming-sets'],
  [/^holy symbols?$/, () => 'holy-symbols'],
  [/^arcane foc(?:us|i)$/, () => 'arcane-foci'],
  [/^druidic foc(?:us|i)$/, () => 'druidic-foci'],
  [/^(?:equipment )?packs?$/, () => 'equipment-packs'],
]
const COIN = /^(cp|sp|ep|gp|pp)$/

/**
 * One starting-equipment entry, read for what it means: a kind of item ("Martial weapon",
 * "two simple weapons", "a musical instrument of your choice") becomes a pick from that
 * category; coins ("15 gp", or "Gp" × 15 as older homebrew saved it) become { coins }.
 * Anything else stays the item it is. categories: the SRD's (rules.equipmentCategories).
 */
export function readEquipmentEntry(entry, categories = {}) {
  if (!entry || entry.pick || entry.coins) return entry
  const raw = String(entry.name || '').trim()
  const text = raw.toLowerCase().replace(/\s+of your choice$/, '').replace(/^any\s+/, '').trim()
  const coin = text.match(/^(\d+)\s*(cp|sp|ep|gp|pp)$/)
  if (coin) return { coins: { [coin[2]]: Number(coin[1]) * (entry.count || 1) } }
  if (COIN.test(text)) return { coins: { [text]: entry.count || 1 } }
  const counted = text.match(/^(a|an|one|any|two|three|four|five|ten|twenty|\d+)\s+(.+)$/)
  const n = counted ? COUNT_WORDS[counted[1]] || Number(counted[1]) : 1
  const what = counted ? counted[2] : text
  for (const [re, toIndex] of CATEGORY_NAMES) {
    const m = what.match(re)
    const cat = m && categories[toIndex(m)]
    if (cat?.from?.length) return { pick: { label: raw.charAt(0).toUpperCase() + raw.slice(1), choose: n * (entry.count || 1), from: cat.from } }
  }
  return entry
}

/** Every starting-equipment choice from the class (first class only) and background. */
export function equipmentChoicesOf(sheet) {
  const first = sheet.classes[0]
  const bg = sheet.background && !sheet.background.custom ? sheet.background : null
  const cats = sheet.equipmentCategories || {}
  // Each entry and choice says where it comes from: "Wizard" or "Acolyte background".
  const classFrom = first ? first.def.name : ''
  const bgFrom = bg ? `${bg.name} background` : ''
  const fixed = []
  const choices = []
  const take = (list, from, prefix) =>
    (list || []).forEach((e, i) => {
      const read = readEquipmentEntry(e, cats)
      // A fixed "martial weapon" is a pick: it becomes a choice with one option.
      if (read.pick) choices.push({ id: `${prefix}:fixed:${i}`, label: read.pick.label, choose: 1, options: [[read]], from })
      else fixed.push({ ...read, from })
    })
  const readChoice = (c, from) => ({ ...c, from, options: (c.options || []).map((opt) => opt.map((e) => readEquipmentEntry(e, cats))) })
  take(first?.def.equipment, classFrom, `class:${first?.index}`)
  take(bg?.equipment, bgFrom, `background:${bg?.index}`)
  choices.unshift(...(first?.def.equipmentChoices || []).map((c) => readChoice(c, classFrom)))
  choices.push(...(bg?.equipmentChoices || []).map((c) => readChoice(c, bgFrom)))
  return { fixed, choices }
}

/** The picks still to make in the starting-equipment choices ("Fighter: a martial weapon"), in class-equipment mode. */
export function equipmentOpen(character, sheet) {
  if (character.choices['equip:mode'] === 'custom') return []
  return equipmentChoicesOf(sheet).choices.flatMap((ch) => {
    const v = character.choices[`equip:${ch.id}`] || { option: 0, picks: {} }
    return (ch.options[v.option ?? 0] || []).map((e, j) => (e.pick && (v.picks?.[j] || []).length < e.pick.choose ? (ch.label === e.pick.label ? ch.label : `${ch.label}: ${e.pick.label}`) : null)).filter(Boolean)
  })
}

/** Coins the starting kit gives (a background's 15 gp): { gp: 15 }. */
export function kitCoins(character, sheet) {
  const { fixed, choices } = equipmentChoicesOf(sheet)
  const out = {}
  const addCoins = (e) => e?.coins && Object.entries(e.coins).forEach(([k, n]) => (out[k] = (out[k] || 0) + n))
  fixed.forEach(addCoins)
  for (const ch of choices) (ch.options[(character.choices[`equip:${ch.id}`] || {}).option ?? 0] || []).forEach(addCoins)
  return out
}

/**
 * Puts the kit's coins in the purse. The coins it put there last time (choices['equip:coins'])
 * come out first, so using the kit again doesn't add them twice.
 */
export function withKitCoins(character, sheet) {
  const before = character.choices['equip:coins'] || {}
  const now = kitCoins(character, sheet)
  const coins = { ...character.coins }
  for (const k of new Set([...Object.keys(before), ...Object.keys(now)])) coins[k] = Math.max(0, (Number(coins[k]) || 0) - (before[k] || 0) + (now[k] || 0))
  return { ...character, coins, choices: { ...character.choices, 'equip:coins': now } }
}

/** An equipment entry as text: "2 × Torch", "15 gp", "a martial weapon". */
export const entryText = (e) => (e.coins ? Object.entries(e.coins).map(([k, n]) => `${n} ${k}`).join(', ') : e.pick ? e.pick.label : `${e.count > 1 ? `${e.count} × ` : ''}${e.name}`)

/** A name as a lookup key, so "Light crossbow" finds the SRD's "Crossbow, light". */
export const itemKey = (name) =>
  String(name || '')
    .toLowerCase()
    .replace(/^(.+?),\s*(light|heavy|hand)$/, '$2 $1')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** The items a set of equipment picks adds up to: [{ index, name, count }]. */
export function kitOf(character, sheet) {
  const { fixed, choices } = equipmentChoicesOf(sheet)
  const items = fixed.filter((e) => !e.coins)
  for (const ch of choices) {
    const pick = character.choices[`equip:${ch.id}`] || {}
    const option = ch.options[pick.option ?? 0]
    if (!option) continue
    option.forEach((entry, j) => {
      if (entry.coins) return // coins go in the purse (withKitCoins)
      if (entry.pick) {
        for (const index of pick.picks?.[j] || []) {
          const o = entry.pick.from.find((x) => x.index === index)
          if (o) items.push({ index: o.index, name: o.name, count: 1 })
        }
      } else items.push(entry)
    })
  }
  return items
}

/**
 * Starting wealth by class (Player's Handbook, chapter 5): [d4s to roll, multiplier] in gp.
 * Buying gear with it replaces both the class and the background equipment. Classes not listed
 * (homebrew) just type in their gold.
 */
export const STARTING_WEALTH = {
  barbarian: [2, 10], bard: [5, 10], cleric: [5, 10], druid: [2, 10], fighter: [5, 10], monk: [5, 1],
  paladin: [5, 10], ranger: [5, 10], rogue: [4, 10], sorcerer: [3, 10], warlock: [4, 10], wizard: [4, 10],
}

/** Gold as coins: 12.37 gp -> { gp: 12, sp: 3, cp: 7 }. */
export const gpToCoins = (gp) => {
  const cp = Math.max(0, Math.round(gp * 100))
  return { gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 }
}

/* ---------- hit points ---------- */

/**
 * Damage, healing or temp HP on a character, the way the combat tracker does it: damage
 * comes off temp HP first; damage at 0 HP is a failed death save; healing from 0 clears
 * the death saves; temp HP replaces what's there.
 */
export function withHpChange(x, maxHp, mode, value) {
  const current = x.hp.current ?? maxHp
  if (mode === 'temp') return { ...x, hp: { ...x.hp, temp: value } }
  if (mode === 'heal') {
    const hp = Math.min(maxHp, current + value)
    return { ...x, hp: { ...x.hp, current: hp }, deathSaves: current === 0 && hp > 0 ? { successes: 0, failures: 0 } : x.deathSaves }
  }
  const temp = x.hp.temp || 0
  const absorbed = Math.min(temp, value)
  const hp = Math.max(0, current - (value - absorbed))
  const deathSaves = current === 0 && value > absorbed ? { ...x.deathSaves, failures: Math.min(3, (x.deathSaves.failures || 0) + 1) } : x.deathSaves
  return { ...x, hp: { ...x.hp, current: hp, temp: temp - absorbed }, deathSaves }
}

/* ---------- classes ---------- */

/** '' if the character meets a class's multiclassing prerequisites, else "Needs STR 13 and …". */
export function multiclassNote(k, sheet) {
  const mc = k.multiclass
  if (!mc) return ''
  const meets = (p) => (sheet.abilities[p.ability].score ?? 0) >= p.minimum
  if (mc.prerequisites.every(meets) && (!mc.prerequisiteAny.length || mc.prerequisiteAny.some(meets))) return ''
  const parts = [...mc.prerequisites.map((p) => `${p.ability.toUpperCase()} ${p.minimum}`), ...(mc.prerequisiteAny.length ? [mc.prerequisiteAny.map((p) => `${p.ability.toUpperCase()} ${p.minimum}`).join(' or ')] : [])]
  return `Needs ${parts.join(' and ')} to multiclass`
}

/**
 * An Ability Score Improvement's scores, as the builder sets them: one ability gets +2, two get +1
 * each, never above 20 (before: the score without this improvement). null when none are picked.
 */
export function asiScores(abilities, before) {
  if (!abilities.length) return null
  const each = abilities.length === 1 ? 2 : 1
  return { scores: Object.fromEntries(abilities.map((a) => [a, Math.max(0, Math.min(each, 20 - before(a)))])) }
}

/**
 * The spells a spell choice offers (feat or class-feature choices have from: [] and a
 * spellFrom instead): { class (name), level, maxLevel (cantrips included), known (only spells
 * the character has from the choice's class, for Spell Mastery) }.
 */
export function spellChoiceOptions(ch, spells, character) {
  const f = ch.spellFrom || {}
  const known = f.known ? new Set((character?.spells?.list || []).filter((s) => !ch.owner || s.class === ch.owner).map((s) => s.index)) : null
  return spells.filter(
    (sp) =>
      (f.level === undefined || f.level === null || sp.level === f.level) &&
      (f.maxLevel === undefined || sp.level <= f.maxLevel) &&
      (!f.class || (sp.classes || []).includes(f.class)) &&
      (!known || known.has(sp.index)),
  )
}

/**
 * The sheet's Proficiencies & languages dialog (and MCP set_other_proficiencies), like a paper sheet:
 * `want` is the whole list as the player wants it to read. A rules entry left out is taken off
 * (removedProficiencies / removedLanguages), a typed one is written in (extraProficiencies /
 * extraLanguages), and naming one taken off before puts it back. kind: 'proficiencies' | 'languages'.
 * A typed skill or saving throw ("Stealth") still counts as that one (derive), so it shows in Skills.
 */
export function withOtherList(character, sheet, kind, want) {
  const prof = kind === 'proficiencies'
  const current = prof ? sheet.proficiencies : sheet.languageList
  const takenOff = (prof ? sheet.proficienciesRemoved : sheet.languagesRemoved) || []
  const extraKey = prof ? 'extraProficiencies' : 'extraLanguages'
  const removedKey = prof ? 'removedProficiencies' : 'removedLanguages'
  const norm = (s) => String(s).trim().toLowerCase()
  const wanted = new Map()
  for (const w of want) if (String(w).trim()) wanted.set(norm(w), String(w).trim())

  let extras = [...(character[extraKey] || [])]
  const removed = new Set(character[removedKey] || [])
  for (const e of current) {
    if (wanted.has(norm(e.name))) continue
    if (e.index.startsWith('extra:')) extras = extras.filter((x) => norm(x) !== norm(e.name))
    else removed.add(e.index)
  }
  const have = new Set(current.map((e) => norm(e.name)))
  for (const [key, name] of wanted) {
    if (have.has(key)) continue
    const back = takenOff.find((t) => norm(t.name) === key)
    if (back) removed.delete(back.index)
    else if (!extras.some((x) => norm(x) === key)) extras.push(name)
  }
  return { ...character, [extraKey]: extras, [removedKey]: [...removed] }
}

/**
 * Undoes a level: the class's last level goes (the class itself at level 1, unless it's the
 * only one), with what that level brought: its hit point roll, a subclass it no longer
 * reaches, and the choices only it asked (ASI or feat, invocations, expertise…). Current HP
 * drops by what the maximum lost. Spells picked for it stay, flagged over the count, as on paper.
 */
export function withLevelRemoved(character, rules, classIndex) {
  const had = character.classes.find((k) => k.index === classIndex)
  if (!had) return character
  const level = Number(had.level) || 1
  if (level <= 1 && character.classes.length === 1) return character
  const def = rules.classes[classIndex]
  const classes =
    level <= 1
      ? character.classes.filter((k) => k.index !== classIndex)
      : character.classes.map((k) => (k.index !== classIndex ? k : { ...k, level: level - 1, ...(def?.subclassLevel && level - 1 < def.subclassLevel && { subclass: null }) }))
  const rolls = { ...character.hp.rolls }
  delete rolls[`${classIndex}:${level}`]
  let next = { ...character, classes, hp: { ...character.hp, rolls } }
  const before = derive(character, rules)
  const after = derive(next, rules)
  const ids = (s) => new Set(Object.values(s.choices).flat().map((ch) => ch.id))
  const still = ids(after)
  const choices = { ...next.choices }
  for (const id of ids(before)) if (!still.has(id)) delete choices[id]
  next = { ...next, choices }
  const lost = before.maxHp - derive(next, rules).maxHp
  if (lost > 0 && next.hp.current !== null && next.hp.current !== undefined) next = { ...next, hp: { ...next.hp, current: Math.max(0, next.hp.current - lost) } }
  return next
}
