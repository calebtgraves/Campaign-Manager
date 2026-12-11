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

/** Every starting-equipment choice from the class (first class only) and background. */
export function equipmentChoicesOf(sheet) {
  const first = sheet.classes[0]
  const bg = sheet.background && !sheet.background.custom ? sheet.background : null
  // Each entry and choice says where it comes from: "Wizard" or "Acolyte background".
  const classFrom = first ? first.def.name : ''
  const bgFrom = bg ? `${bg.name} background` : ''
  const fixed = [...(first?.def.equipment || []).map((e) => ({ ...e, from: classFrom })), ...(bg?.equipment || []).map((e) => ({ ...e, from: bgFrom }))]
  const choices = [...(first?.def.equipmentChoices || []).map((c) => ({ ...c, from: classFrom })), ...(bg?.equipmentChoices || []).map((c) => ({ ...c, from: bgFrom }))]
  return { fixed, choices }
}

/** The items a set of equipment picks adds up to: [{ index, name, count }]. */
export function kitOf(character, sheet) {
  const { fixed, choices } = equipmentChoicesOf(sheet)
  const items = [...fixed]
  for (const ch of choices) {
    const pick = character.choices[`equip:${ch.id}`] || {}
    const option = ch.options[pick.option ?? 0]
    if (!option) continue
    option.forEach((entry, j) => {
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
