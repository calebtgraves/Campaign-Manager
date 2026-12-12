/**
 * Player characters (the player side: Characters, the sheet and its build steps, level up).
 * The user's own characters; any number, each playing in at most one campaign.
 *
 * Like the app, the tools store only the player's choices (race, classes, background, scores,
 * picks…); lib/characterRules.js derive() works every number out, and overrides win. Each change
 * goes through the same helpers as the builder (lib/characterBuild.js) and re-saves the sheet's
 * `summary`, so a DM's party sees the new numbers. The open app picks changes up within seconds.
 */
import { z } from 'zod'
import { ABILITIES, ABILITY_NAMES, characterFile, CHARACTER_FILE_KIND, characterTagline, inventoryItem, MAX_CHARACTER_NAME, migrateCharacterData, characterSummary } from '../../../src/lib/character'
import { asiDone, asiOf, averageHp, CUSTOM_BACKGROUND, derive, MAX_LEVEL, needsSubrace, POINT_BUY_BUDGET, POINT_BUY_COST, STANDARD_ARRAY } from '../../../src/lib/characterRules'
import {
  asiScores,
  entryText,
  equipmentChoicesOf,
  equipmentOpen,
  itemKey,
  withKitCoins,
  gpToCoins,
  kitOf,
  multiclassNote,
  withLevelRemoved,
  spellCounts,
  spellOutside,
  spellPoolFor,
  spellsKnownElsewhere,
  STARTING_WEALTH,
  withHpChange,
  withOtherList,
  withOverlaps,
  withSpellToggled,
  spellChoiceOptions,
} from '../../../src/lib/characterBuild'
import { roll } from '../../../src/lib/dice'
import { mergeIntoLibrary } from '../../../src/lib/library'
import { COINS } from '../../../src/lib/loot'
import { uid } from '../../../src/lib/util'
import { createCharacter, deleteCharacter, getCharacter, listCharacters, mutateCharacter } from '../../domain/characters'
import { itemList } from '../../domain/compendium'
import { beforeCharacterDeleted, joinCampaign, leaveCampaign, listPlayerCampaigns, playerView } from '../../domain/players'
import { playerLootMove } from '../../domain/partyLoot'
import { abilitySchema, playerLibrary, rulesFor, spellsFor } from '../characterShared'
import { ToolError } from '../shared'

const characterId = z.string().describe('The character’s id, from list_characters')
const ALIGNMENTS = ['Lawful Good', 'Neutral Good', 'Chaotic Good', 'Lawful Neutral', 'Neutral', 'Chaotic Neutral', 'Lawful Evil', 'Neutral Evil', 'Chaotic Evil', 'Unaligned']
const scoresSchema = z.object(Object.fromEntries(ABILITIES.map((a) => [a, z.number().int().min(1).max(30).optional()])))

const show = (n) => (n === Infinity ? 'unlimited' : n)
const signedText = (n) => (n >= 0 ? `+${n}` : `${n}`)

/* ---------- what the AI sees ---------- */

/** What's still to do to finish the build, step by step (the sheet's gold outlines), with the tool for each. */
function checklist(character, sheet) {
  const out = []
  const add = (step, need, toolName, extra = {}) => out.push({ step, need, tool: toolName, ...extra })
  if (!sheet.race) add('race', character.race ? `“${character.race.name}” isn’t in the rules any more: choose a race` : 'Choose a race', 'set_character_race')
  else if (needsSubrace(sheet.race) && !sheet.subrace) add('race', `Choose a ${sheet.race.name} subrace`, 'set_character_race', { options: sheet.race.subraces.map((s) => ({ index: s.index, name: s.name })) })
  for (const k of character.classes) if (!sheet.classes.some((x) => x.index === k.index)) add('class', `“${k.name}” isn’t in the rules any more: remove it and choose another class`, 'remove_character_class', { class: k.index })
  if (!sheet.classes.length) add('class', 'Choose a class', 'set_character_class')
  for (const k of sheet.classes) {
    if (k.def.subclassLevel && k.def.subclasses?.length && k.level >= k.def.subclassLevel && !k.subclass) add('class', `Choose a ${k.def.subclassFlavor} for ${k.def.name}`, 'set_character_class', { class: k.index, options: k.def.subclasses.map((s) => ({ index: s.index, name: s.name })) })
  }
  if (ABILITIES.some((a) => sheet.abilities[a].base === null)) add('abilities', 'Set the ability scores', 'set_ability_scores')
  if (!sheet.background) add('background', 'Choose a background', 'set_character_background')
  for (const t of sheet.todo) add(t.step, t.label, t.kind === 'asi' ? 'set_ability_score_improvement' : 'make_character_choices', { choiceId: t.id, ...(t.source && t.source !== t.label ? { from: t.source } : {}) })
  if (sheet.classes.length && !character.inventory.length) add('equipment', 'Starting equipment', 'choose_starting_equipment or use_starting_gold')
  else for (const open of equipmentOpen(character, sheet)) add('equipment', `Pick the item for ${open}`, 'choose_starting_equipment')
  for (const x of spellCounts(character, sheet)) {
    if (x.cantrips.have < x.cantrips.need) add('spells', `${x.entry.className}: ${x.cantrips.need - x.cantrips.have} more cantrip${x.cantrips.need - x.cantrips.have === 1 ? '' : 's'}`, 'choose_character_spells', { class: x.entry.classIndex })
    if (x.spells.need !== null && x.spells.have < x.spells.need) add('spells', `${x.entry.className}: ${x.spells.need - x.spells.have} more spell${x.spells.need - x.spells.have === 1 ? '' : 's'} (${x.spells.label.toLowerCase()})`, 'choose_character_spells', { class: x.entry.classIndex })
  }
  if (!character.details.alignment) add('details', 'Alignment', 'update_character_details')
  return out
}

/** A short result after a change: who, the main numbers, and what's left to choose. */
function brief(character, sheet, rules) {
  return {
    id: character.id,
    name: character.name,
    tagline: characterTagline(character) || 'Not built yet',
    ...(sheet.classes.length ? { ac: sheet.ac, hp: { current: character.hp.current ?? sheet.maxHp, max: sheet.maxHp, temp: character.hp.temp || 0 } } : {}),
    stillToDo: checklist(character, sheet),
  }
}

/** The whole sheet, as the three-page paper sheet shows it. */
function sheetView(character, sheet, rules, { featureText = false } = {}) {
  const c = character
  const counts = spellCounts(c, sheet)
  return {
    id: c.id,
    name: c.name,
    tagline: characterTagline(c) || 'Not built yet',
    campaignId: c.campaignId,
    level: sheet.level,
    race: sheet.race ? { index: sheet.race.index, name: sheet.race.name, ...(sheet.subrace ? { subrace: { index: sheet.subrace.index, name: sheet.subrace.name } } : {}) } : c.race ? { name: c.race.name, missing: true } : null,
    classes: sheet.classes.map((k) => ({ index: k.index, name: k.def.name, level: k.level, hitDie: `d${k.def.hitDie}`, subclass: k.subclass ? { index: k.subclass.index, name: k.subclass.name, ...(k.subclassAuto ? { automatic: true } : {}) } : null })),
    background: sheet.background ? { index: sheet.background.index, name: sheet.background.name, ...(sheet.background.custom ? { custom: true, feature: c.background.feature || '', featureDesc: c.background.featureDesc || '' } : {}) } : null,
    abilityMethod: c.abilities.method,
    abilities: Object.fromEntries(ABILITIES.map((a) => {
      const x = sheet.abilities[a]
      return [a, { score: x.score, mod: x.mod, base: x.base, racial: x.racial, improvements: x.improvement }]
    })),
    proficiencyBonus: sheet.profBonus,
    savingThrows: Object.fromEntries(ABILITIES.map((a) => [a, `${signedText(sheet.saves[a].value)}${sheet.saves[a].proficient ? ' (proficient)' : ''}${sheet.saves[a].marked ? ' (marked by hand)' : ''}`])),
    skills: Object.fromEntries(sheet.skills.map((s) => [s.name, `${signedText(s.value)}${s.expert ? ' (expertise)' : s.proficient ? ' (proficient)' : ''}${s.marked ? ' (marked by hand)' : ''}`])),
    passive: sheet.passive,
    ac: sheet.ac,
    initiative: sheet.initiative,
    speed: sheet.speed,
    size: sheet.size,
    hp: { current: c.hp.current ?? sheet.maxHp, max: sheet.maxHp, temp: c.hp.temp || 0, rolledPerLevel: c.hp.rolls },
    hitDice: sheet.hitDice.map((h) => ({ die: `d${h.die}`, total: h.count, spent: Number(c.hitDiceUsed[h.die]) || 0 })),
    deathSaves: c.deathSaves,
    inspiration: c.inspiration,
    xp: c.xp,
    proficiencies: sheet.proficiencies.map((p) => p.name),
    languages: sheet.languages,
    features: sheet.features.map((f) => ({ name: f.name, source: f.source, kind: f.kind, ...(f.customId ? { customFeatureId: f.customId } : {}), ...(f.picked ? { chosen: f.picked } : {}), ...(featureText || f.customId ? { text: f.desc } : {}) })),
    feats: sheet.featsTaken.map((t) => ({ index: t.index, name: rules.feats[t.index]?.name || t.index, at: t.at.startsWith('extra-feat:') ? `given: ${c.extraFeats.find((f) => `extra-feat:${f.id}` === t.at)?.source || 'no source given'}` : t.at })),
    limitedUses: sheet.resources.map((r) => ({ id: r.id, name: r.label, max: show(r.max), used: Number(c.resources?.[r.id]) || 0, reset: r.reset === 'short' ? 'short or long rest' : 'long rest', ...(r.pool ? { pool: true } : {}) })),
    attacks: sheet.attacks.map((a) => ({ inventoryId: a.id, name: a.name, toHit: signedText(a.toHit), damage: `${a.damage} ${a.damageType}`.trim(), ...(a.proficient ? {} : { notProficient: true }) })),
    spellcasting: sheet.casting.map((e) => {
      const x = counts.find((n) => n.entry.classIndex === e.classIndex)
      return {
        class: e.classIndex,
        name: e.className,
        list: e.listName,
        ability: ABILITY_NAMES[e.ability],
        saveDc: e.dc,
        attack: signedText(e.attack),
        maxSpellLevel: e.maxLevel,
        cantrips: `${x.cantrips.have} of ${x.cantrips.need}`,
        ...(x.spells.need !== null ? { spells: `${x.spells.have} of ${x.spells.need} (${x.spells.label.toLowerCase()})` } : {}),
        ...(e.prepared !== null ? { preparedToday: `${c.spells.list.filter((s) => s.class === e.classIndex && s.level > 0 && s.prepared).length} of ${e.prepared}` } : {}),
      }
    }),
    spellSlots: sheet.slots.map((n, i) => (n ? { level: i + 1, total: n, used: Number(c.spells.slotsUsed?.[i + 1]) || 0 } : null)).filter(Boolean),
    ...(sheet.pact ? { pactSlots: { level: sheet.pact.level, total: sheet.pact.count, used: Number(c.resources?.pact) || 0 } } : {}),
    // Every spell the character has, as the sheet's spell page lists them: class picks (with
    // class and prepared) plus spells from the race, feats, features and subclass (with from).
    // get_character fills in names and levels from the spell list and sorts by level.
    spells: [
      ...c.spells.list.map((s) => ({ index: s.index, name: s.name, level: s.level, class: s.class, from: sheet.casting.find((e) => e.classIndex === s.class)?.className || s.class, ...(s.level > 0 ? { prepared: !!s.prepared } : {}) })),
      ...sheet.featSpells.map((s) => ({ index: s.index, name: s.name, ...(s.level != null ? { level: s.level } : {}), from: s.feat })),
      ...sheet.choices.race.filter((ch) => ch.kind === 'spell').flatMap((ch) => ch.picks.map((p) => ({ index: p, name: ch.from.find((o) => o.index === p)?.name || p, from: ch.label }))),
      ...sheet.classes.flatMap((k) => (k.subclass?.spells || []).filter((s) => !s.level || s.level <= k.level).map((s) => ({ index: s.spell.index, name: s.spell.name, from: k.subclass.name, alwaysPrepared: true }))),
    ],
    ...(Object.keys(sheet.spellMarks || {}).length ? { spellMarks: Object.entries(sheet.spellMarks).map(([index, mark]) => ({ index, mark })) } : {}),
    inventory: c.inventory.map((it) => ({ id: it.id, name: it.name, count: it.count, ...(it.armor || it.damage ? { equipped: !!it.equipped } : {}), ...(it.source === 'own' ? { ownItem: true, ...(it.notes ? { notes: it.notes } : {}) } : { itemId: it.source === 'custom' ? `custom:${it.index}` : `${it.source === 'magic' ? 'magic' : 'gear'}:${it.index}` }) })),
    coins: c.coins,
    details: c.details,
    notes: c.notes,
    // Written in by hand, and rules ones taken off (set them with update_character_details' proficiencies / languages).
    writtenIn: { proficiencies: c.extraProficiencies, languages: c.extraLanguages },
    takenOff: { proficiencies: sheet.proficienciesRemoved.map((r) => r.name), languages: sheet.languagesRemoved.map((r) => r.name) },
    overrides: Object.fromEntries(Object.entries(c.overrides).map(([k, v]) => [k, { value: v, worksOutTo: sheet.computed[k] ?? null }])),
    stillToDo: checklist(c, sheet),
  }
}

/** One choice as the AI sees it: what to pick and from what (spell choices get their options from the spell list). */
function choiceView(ch, spells, sheet, character) {
  if (ch.kind === 'asi') {
    return { id: ch.id, step: 'abilities', kind: 'ability score improvement', label: ch.label, done: asiDone(ch.value), current: ch.value || null, ...(ch.overlaps?.length ? { note: `${ch.overlaps[0].name} was already taken at ${ch.overlaps[0].source}: choose something else` } : {}) }
  }
  const from = ch.spellFrom ? spellOptions(ch, spells, character).map((s) => ({ index: s.index, name: s.name })) : ch.from
  // Spell Mastery picks from spells the character has, so "already have" doesn't apply there.
  const known = ch.spellFrom?.known ? new Set() : ch.kind === 'spell' ? new Set(sheet.knownSpells || []) : new Set(ch.taken || [])
  return {
    id: ch.id,
    step: String(ch.asiId || '').startsWith('extra-feat:') ? 'feats' : ch.step,
    kind: ch.kind,
    label: ch.label,
    ...(ch.source && ch.source !== ch.label ? { from: ch.source } : {}),
    ...(ch.desc ? { rules: ch.desc } : {}),
    choose: Math.min(ch.choose, from.length || ch.choose),
    picked: ch.picks.map((p) => ({ index: p, name: from.find((o) => o.index === p)?.name || p })),
    options: from.map((o) => ({ index: o.index, name: o.name, ...(known.has(o.index) && !ch.picks.includes(o.index) ? { alreadyHave: true } : {}) })),
    ...(ch.overlaps?.length ? { overlaps: ch.overlaps.map((o) => `${o.name} already comes from ${o.source}: pick another`) } : {}),
  }
}

const spellOptions = (ch, spells, character) => spellChoiceOptions(ch, spells.list, character)

const allChoices = (sheet) => Object.values(sheet.choices).flat()

/** The starting-equipment step: fixed gear, choices (with what's picked), and the gold alternative. */
function equipmentView(character, sheet) {
  const { fixed, choices } = equipmentChoicesOf(sheet)
  const wealth = STARTING_WEALTH[sheet.classes[0]?.index]
  const gold = character.choices['equip:gold'] ?? null
  const spent = character.inventory.reduce((sum, it) => sum + (it.costGp || 0) * (it.count || 0), 0)
  return {
    mode: character.choices['equip:mode'] === 'custom' ? 'starting gold' : 'class and background equipment',
    fixed: fixed.map((e) => `${entryText(e)} (${e.from})`),
    choices: choices.map((ch) => {
      const value = character.choices[`equip:${ch.id}`] || { option: 0, picks: {} }
      return {
        id: ch.id,
        label: ch.label || 'Choose one',
        from: ch.from,
        chosenOption: value.option ?? 0,
        options: ch.options.map((o, i) => ({
          option: i,
          entries: o.map((e, j) => (e.pick ? { entry: j, pick: e.pick.label, choose: e.pick.choose, from: e.pick.from.map((x) => x.index), picked: value.option === i ? value.picks?.[j] || [] : [] } : entryText(e))),
        })),
      }
    }),
    startingGold: wealth ? `${wealth[0]}d4${wealth[1] > 1 ? ` × ${wealth[1]}` : ''} gp` : 'not listed for this class: ask the DM',
    ...(gold !== null ? { gold, spent: Math.round(spent * 100) / 100, left: Math.round((gold - spent) * 100) / 100 } : {}),
  }
}

/* ---------- the module ---------- */

export default function register(ctx) {
  const { tool, db, userId, changeLibrary } = ctx

  /** Rules and the player-side library, loaded once per call. */
  const env = async () => {
    const { library, own } = await playerLibrary(ctx)
    return { library, own, rules: await rulesFor(ctx, library) }
  }

  /**
   * Changes a character: fn(character, env) returns the next character, or { character, result }.
   * The sheet's summary is kept up to date (the DM's party reads it). Returns { character, sheet, result, env }.
   */
  const change = async (id, fn) => {
    const e = await env()
    const { character, result } = await mutateCharacter(db, userId, id, async (current) => {
      const out = await fn(current, e)
      const wrapped = out && out.character && 'result' in out
      let next = wrapped ? out.character : out
      if (!next || next === current) return out
      const summary = characterSummary(derive(next, e.rules))
      if (JSON.stringify(summary) !== JSON.stringify(next.summary)) next = { ...next, summary }
      return wrapped ? { character: next, result: out.result } : next
    })
    return { character, sheet: derive(character, e.rules), result, env: e }
  }

  /** A change's reply: what it did, plus the brief. */
  const reply = ({ character, sheet, result, env: e }) => ({ ...(result || {}), character: brief(character, sheet, e.rules) })

  /* ---------- reading ---------- */

  tool(
    'list_characters',
    {
      title: 'List characters',
      description: 'The user’s player characters (the player side of the app), with their level, race and classes, the campaign each plays in, and how many build choices are left. Use the id with the other character tools.',
      inputSchema: z.object({}),
    },
    async () => {
      const [list, e, campaigns] = await Promise.all([listCharacters(db, userId), env(), listPlayerCampaigns(db, userId)])
      return list.map((c) => {
        const sheet = derive(c, e.rules)
        return { id: c.id, name: c.name, tagline: characterTagline(c) || 'Not built yet', campaign: campaigns.find((x) => x.id === c.campaignId)?.name || null, stillToDo: checklist(c, sheet).length }
      })
    },
  )

  tool(
    'get_character',
    {
      title: 'Read a character sheet',
      description:
        'A character’s whole sheet, worked out from their choices as the app does: scores, saves, skills, AC, HP, features, limited uses, attacks, spellcasting and spells, inventory, details, numbers typed over (overrides) and what’s still to do. featureText adds each feature’s rules text.',
      inputSchema: z.object({ characterId, featureText: z.boolean().optional() }),
    },
    async ({ characterId: id, featureText }) => {
      const [c, e] = await Promise.all([getCharacter(db, userId, id), env()])
      const view = sheetView(c, derive(c, e.rules), e.rules, { featureText })
      if (view.spells.length) {
        const spells = await spellsFor(e.library)
        const sheet = derive(c, e.rules)
        const seen = new Set()
        view.spells = view.spells
          .map((s) => {
            const known = spells.find(s.index)
            // Spells picked for a feat or race are stored by index: name them, and give every spell its level.
            const named = { ...s, name: s.name === s.index ? known?.name || s.name : s.name, level: s.level ?? known?.level ?? null }
            // A class spell from outside its list or level (allowed, as on paper) is marked, as on the sheet.
            const entry = s.class && sheet.casting.find((x) => x.classIndex === s.class)
            const why = entry && spellOutside(entry, s, spells.list)
            return why ? { ...named, outside: why } : named
          })
          .filter((s) => {
            // The same spell from the same source listed twice (e.g. a feature and its subclass) shows once.
            const key = `${s.index}|${s.class || ''}`
            if (seen.has(key)) return false
            seen.add(key)
            return true
          })
          .sort((a, b) => (a.level ?? 99) - (b.level ?? 99) || a.name.localeCompare(b.name))
      }
      if (c.campaignId) {
        try {
          const pv = await playerView(db, userId, c.campaignId)
          const declined = (pv.homebrew || []).filter((h) => h.characterId === id && h.status !== 'approved')
          view.campaign = { id: pv.id, name: pv.name, dm: pv.dmName, ...(declined.length ? { homebrewNotApproved: declined.map((h) => ({ name: h.name, status: h.status === 'declined' ? 'declined by the DM' : 'waiting for the DM' })) } : {}) }
        } catch {
          // no longer in it
        }
      }
      return view
    },
  )

  tool(
    'get_character_choices',
    {
      title: 'Read a character’s build choices',
      description:
        'Every choice the character’s build asks for (skills, languages, tools, fighting styles, expertise, race and feat options, Ability Score Improvements, a feat’s spells…) with its id, options and picks, plus the starting equipment step and the steps still to do. Open choices only unless all is true. Make picks with make_character_choices (ASIs: set_ability_score_improvement).',
      inputSchema: z.object({ characterId, all: z.boolean().optional().describe('Include choices already made') }),
    },
    async ({ characterId: id, all }) => {
      const [c, e] = await Promise.all([getCharacter(db, userId, id), env()])
      const sheet = derive(c, e.rules)
      const open = new Set(sheet.todo.map((t) => t.id))
      const list = allChoices(sheet).filter((ch) => all || open.has(ch.id))
      const spells = list.some((ch) => ch.spellFrom) ? await spellsFor(e.library) : null
      return {
        stillToDo: checklist(c, sheet),
        choices: list.map((ch) => choiceView(ch, spells, sheet, c)),
        ...(sheet.classes.length ? { equipment: equipmentView(c, sheet) } : {}),
      }
    },
  )

  /* ---------- making and removing characters ---------- */

  tool(
    'create_character',
    {
      write: true,
      title: 'Create a character',
      description:
        'Makes a new, blank player character for the user (it starts empty, like the app’s New character). Then build it: set_character_race, set_character_class, set_ability_scores, set_character_background, get_character_choices / make_character_choices, starting equipment, choose_character_spells, update_character_details. Never invent a character the user didn’t ask for.',
      inputSchema: z.object({ name: z.string().min(1).max(MAX_CHARACTER_NAME) }),
    },
    async ({ name }) => {
      const c = await createCharacter(db, userId, { name })
      const e = await env()
      return { created: brief(c, derive(c, e.rules), e.rules) }
    },
  )

  tool(
    'delete_character',
    {
      write: true,
      destructive: true,
      title: 'Delete a character',
      description: 'Deletes one of the user’s characters for good. If it plays in a campaign it leaves it first (the DM keeps a snapshot in their party). Confirm with the user first.',
      inputSchema: z.object({ characterId }),
    },
    async ({ characterId: id }) => {
      const c = await getCharacter(db, userId, id)
      await beforeCharacterDeleted(db, userId, id)
      await deleteCharacter(db, userId, id)
      return { deleted: c.name }
    },
  )

  tool(
    'export_character',
    {
      title: 'Export a character',
      description: 'A character as the app’s export file (JSON): its data plus the homebrew it uses, so it can be imported into another account with import_character.',
      inputSchema: z.object({ characterId }),
    },
    async ({ characterId: id }) => {
      const [c, e] = await Promise.all([getCharacter(db, userId, id), env()])
      return characterFile(c, e.library)
    },
  )

  tool(
    'import_character',
    {
      write: true,
      title: 'Import a character',
      description: 'Makes a new character from a Campaign Codex character file (from export_character or the app’s Export), adding the homebrew it carries to the user’s library (entries they already have win).',
      inputSchema: z.object({ file: z.record(z.string(), z.unknown()).describe('The whole export file, as JSON') }),
    },
    async ({ file }) => {
      const data = file?.kind === CHARACTER_FILE_KIND ? file.character : null
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ToolError('That isn’t a Campaign Codex character file (kind "campaign-codex-character").')
      const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, MAX_CHARACTER_NAME) : 'Imported character'
      const homebrew = file.homebrew && typeof file.homebrew === 'object' && !Array.isArray(file.homebrew) ? file.homebrew : {}
      if (Object.keys(homebrew).length) await changeLibrary((l) => mergeIntoLibrary(l, homebrew))
      const c = await createCharacter(db, userId, { ...migrateCharacterData(data), name })
      const e = await env()
      return { imported: brief(c, derive(c, e.rules), e.rules) }
    },
  )

  /* ---------- race, class, background ---------- */

  tool(
    'set_character_race',
    {
      write: true,
      title: 'Choose a character’s race',
      description:
        'Sets the race (and subrace) from list_character_options (SRD, the user’s homebrew or their DM’s). A race with one subrace gets it automatically. Then make the race’s choices (get_character_choices). To make a new race, use save_homebrew_race first.',
      inputSchema: z.object({ characterId, race: z.string().describe('Race index'), subrace: z.string().nullable().optional().describe('Subrace index; null for none (only where the race allows it)') }),
    },
    async ({ characterId: id, race, subrace }) =>
      reply(
        await change(id, (c, { rules }) => {
          const r = rules.races[race]
          if (!r) throw new ToolError(`No race “${race}”. Use list_character_options with kind "races".`)
          let sub = null
          if (subrace) {
            sub = (r.subraces || []).find((s) => s.index === subrace)
            if (!sub) throw new ToolError(`${r.name} has no subrace “${subrace}”. Its subraces: ${(r.subraces || []).map((s) => `${s.index} (${s.name})`).join(', ') || 'none'}.`)
          } else if (subrace === undefined && r.subraces?.length === 1 && needsSubrace(r)) sub = r.subraces[0]
          return { ...c, race: { index: r.index, name: r.name, subrace: sub ? { index: sub.index, name: sub.name } : null } }
        }),
      ),
  )

  tool(
    'set_character_class',
    {
      write: true,
      title: 'Add or change a character’s class',
      description:
        'Adds a class (the first one is the starting class; another one multiclasses) or changes a class’s level or subclass. For an existing character going up one level, prefer level_up_character. A subclass can be picked once the class reaches its subclass level. Then make the class’s choices (get_character_choices).',
      inputSchema: z.object({
        characterId,
        class: z.string().describe('Class index, from list_character_options'),
        level: z.number().int().min(1).max(MAX_LEVEL).optional().describe('The class’s level (new classes start at 1)'),
        subclass: z.string().nullable().optional().describe('Subclass index; null to clear'),
      }),
    },
    async ({ characterId: id, class: classIndex, level, subclass }) =>
      reply(
        await change(id, (c, { rules }) => {
          const k = rules.classes[classIndex]
          if (!k) throw new ToolError(`No class “${classIndex}”. Use list_character_options with kind "classes".`)
          const had = c.classes.find((x) => x.index === classIndex)
          const others = c.classes.filter((x) => x.index !== classIndex).reduce((s, x) => s + (Number(x.level) || 0), 0)
          const nextLevel = level ?? had?.level ?? 1
          if (others + nextLevel > MAX_LEVEL) throw new ToolError(`That would make the character level ${others + nextLevel}; the most is ${MAX_LEVEL}.`)
          let sub = had?.subclass ?? null
          if (subclass === null) sub = null
          else if (subclass) {
            const s = (k.subclasses || []).find((x) => x.index === subclass)
            if (!s) throw new ToolError(`${k.name} has no ${k.subclassFlavor} “${subclass}”. Options: ${(k.subclasses || []).map((x) => `${x.index} (${x.name})`).join(', ') || 'none (save_homebrew_subclass adds one)'}.`)
            if (k.subclassLevel && nextLevel < k.subclassLevel) throw new ToolError(`A ${k.name} chooses their ${k.subclassFlavor} at level ${k.subclassLevel}.`)
            sub = { index: s.index, name: s.name }
          }
          const entry = { index: k.index, name: k.name, level: nextLevel, subclass: sub }
          const sheetBefore = had || !c.classes.length ? null : derive(c, rules)
          const note = sheetBefore ? multiclassNote(k, sheetBefore) : ''
          return {
            character: { ...c, classes: had ? c.classes.map((x) => (x.index === k.index ? { ...x, ...entry } : x)) : [...c.classes, entry] },
            result: note ? { warning: `${note} (the app allows it; check with the DM)` } : {},
          }
        }),
      ),
  )

  tool(
    'remove_character_class',
    {
      write: true,
      destructive: true,
      title: 'Remove a class from a character',
      description: 'Takes a class off the character: its levels, subclass and what they gave. Confirm with the user first.',
      inputSchema: z.object({ characterId, class: z.string() }),
    },
    async ({ characterId: id, class: classIndex }) =>
      reply(
        await change(id, (c) => {
          if (!c.classes.some((k) => k.index === classIndex)) throw new ToolError(`The character has no class “${classIndex}”.`)
          return { ...c, classes: c.classes.filter((k) => k.index !== classIndex) }
        }),
      ),
  )

  tool(
    'remove_character_level',
    {
      write: true,
      destructive: true,
      title: 'Remove a level from a character',
      description:
        'Undoes a level, as the sheet’s Remove a level: the named class (default: the one with most levels) loses its last level (at level 1 the class goes, unless it’s the only one). That level’s hit point roll, a subclass the class no longer reaches and the choices only that level asked (ASI or feat, features) go; current HP drops by what the maximum lost. Spells picked for it stay, flagged over the count. Confirm with the user first.',
      inputSchema: z.object({ characterId, class: z.string().optional().describe('Class index to take the level from') }),
    },
    async ({ characterId: id, class: classIndex }) =>
      reply(
        await change(id, (c, { rules }) => {
          const sheet = derive(c, rules)
          if (sheet.level <= 1) throw new ToolError('The character is level 1: there is no level to remove.')
          const k = classIndex ? sheet.classes.find((x) => x.index === classIndex) : sheet.classes.reduce((best, x) => (x.level > best.level ? x : best), sheet.classes[0])
          if (!k) throw new ToolError(`The character has no class “${classIndex}”.`)
          return withLevelRemoved(c, rules, k.index)
        }),
      ),
  )

  tool(
    'level_up_character',
    {
      write: true,
      title: 'Level up a character',
      description:
        'Takes one new level, as the app’s Level up: in the class with most levels unless another (or a new class, to multiclass) is named. hitPoints is the hit die the player rolled for it (physical dice: ask them); leave it out for the average. Current HP goes up by what the maximum went up. Returns what the level brings and the choices it opens (subclass, features, ASI, spells).',
      inputSchema: z.object({ characterId, class: z.string().optional().describe('Class index to take the level in'), hitPoints: z.number().int().min(1).max(12).optional().describe('The hit die roll (not counting Constitution)') }),
    },
    async ({ characterId: id, class: classIndex, hitPoints }) => {
      const done = await change(id, (c, { rules }) => {
        const before = derive(c, rules)
        if (!before.classes.length) throw new ToolError('The character has no class yet: use set_character_class.')
        if (before.level >= MAX_LEVEL) throw new ToolError(`The character is already level ${MAX_LEVEL}.`)
        const main = before.classes.reduce((best, k) => (k.level > best.level ? k : best), before.classes[0])
        const k = classIndex ? rules.classes[classIndex] : main.def
        if (!k) throw new ToolError(`No class “${classIndex}”. Use list_character_options with kind "classes".`)
        const had = c.classes.find((x) => x.index === k.index)
        const level = had ? (Number(had.level) || 1) + 1 : 1
        const note = had ? '' : multiclassNote(k, before)
        if (hitPoints && hitPoints > k.hitDie) throw new ToolError(`A ${k.name}’s hit die is a d${k.hitDie}.`)
        let next = { ...c, classes: had ? c.classes.map((x) => (x.index === k.index ? { ...x, level } : x)) : [...c.classes, { index: k.index, name: k.name, level, subclass: null }] }
        if (hitPoints) next = { ...next, hp: { ...next.hp, rolls: { ...next.hp.rolls, [`${k.index}:${level}`]: hitPoints } } }
        const after = derive(next, rules)
        const gained = after.maxHp - before.maxHp
        if (gained && next.hp.current !== null && next.hp.current !== undefined) next = { ...next, hp: { ...next.hp, current: Math.max(0, next.hp.current + gained) } }
        const features = (k.levels[level - 1]?.features || []).map((i) => rules.features[i]?.name).filter(Boolean)
        const sub = after.classes.find((x) => x.index === k.index)?.subclass
        const subFeatures = sub ? (sub.levels || []).filter((l) => l.level === level).flatMap((l) => l.features.map((i) => rules.features[i]?.name)).filter(Boolean) : []
        return {
          character: next,
          result: {
            leveledUp: `${k.name} ${level}, character level ${after.level}`,
            hitPoints: { gained, max: after.maxHp, ...(hitPoints ? { rolled: hitPoints } : { average: averageHp(k.hitDie) }) },
            newFeatures: [...features, ...subFeatures],
            ...(note ? { warning: `${note} (the app allows it; check with the DM)` } : {}),
          },
        }
      })
      return reply(done)
    },
  )

  tool(
    'set_hit_point_rolls',
    {
      write: true,
      title: 'Set hit point rolls',
      description: 'The hit die a player rolled for each level of a class after the first (physical dice: ask for them); null goes back to the average. The starting class’s level 1 is always the full die.',
      inputSchema: z.object({ characterId, class: z.string(), rolls: z.array(z.object({ level: z.number().int().min(1).max(20), value: z.number().int().min(1).max(12).nullable() })).min(1) }),
    },
    async ({ characterId: id, class: classIndex, rolls }) =>
      reply(
        await change(id, (c, { rules }) => {
          const k = c.classes.find((x) => x.index === classIndex)
          const def = rules.classes[classIndex]
          if (!k || !def) throw new ToolError(`The character has no class “${classIndex}”.`)
          const next = { ...c.hp.rolls }
          for (const r of rolls) {
            if (r.level > k.level) throw new ToolError(`${def.name} is only level ${k.level}.`)
            if (r.value !== null && r.value > def.hitDie) throw new ToolError(`A ${def.name}’s hit die is a d${def.hitDie}.`)
            if (r.value === null) delete next[`${classIndex}:${r.level}`]
            else next[`${classIndex}:${r.level}`] = r.value
          }
          return { ...c, hp: { ...c.hp, rolls: next } }
        }),
      ),
  )

  tool(
    'set_character_background',
    {
      write: true,
      title: 'Choose a character’s background',
      description: 'Sets the background from list_character_options, or "custom" for the rules’ make-your-own background (any two skills and two languages, with a feature agreed with the DM). Then make its choices (get_character_choices).',
      inputSchema: z.object({
        characterId,
        background: z.string().describe('Background index, or "custom"'),
        customName: z.string().optional().describe('Custom background only: its name'),
        featureName: z.string().optional().describe('Custom background only'),
        featureDesc: z.string().optional().describe('Custom background only'),
      }),
    },
    async ({ characterId: id, background, customName, featureName, featureDesc }) =>
      reply(
        await change(id, (c, { rules }) => {
          if (background === CUSTOM_BACKGROUND) {
            const was = c.background?.index === CUSTOM_BACKGROUND ? c.background : {}
            return { ...c, background: { index: CUSTOM_BACKGROUND, name: customName ?? was.name ?? '', feature: featureName ?? was.feature ?? '', featureDesc: featureDesc ?? was.featureDesc ?? '' } }
          }
          const b = rules.backgrounds[background]
          if (!b) throw new ToolError(`No background “${background}”. Use list_character_options with kind "backgrounds", or "custom".`)
          return { ...c, background: { index: b.index, name: b.name } }
        }),
      ),
  )

  /* ---------- ability scores, choices, feats ---------- */

  tool(
    'set_ability_scores',
    {
      write: true,
      title: 'Set ability scores',
      description:
        `Sets the base ability scores (before racial bonuses and improvements) and how they were made: standard (each of ${STANDARD_ARRAY.join(', ')} once), pointbuy (8–15, ${POINT_BUY_BUDGET} points), rolled (3–18; physical dice first: ask for the player’s rolls, or set roll to let the app roll 4d6 drop the lowest for any not given) or manual (1–30, e.g. scores the DM gave). Scores left out keep their value where it fits the method.`,
      inputSchema: z.object({ characterId, method: z.enum(['standard', 'pointbuy', 'rolled', 'manual']), scores: scoresSchema.optional(), roll: z.boolean().optional() }),
    },
    async ({ characterId: id, method, scores = {}, roll: rollRest }) =>
      reply(
        await change(id, (c) => {
          const was = c.abilities.base
          // As the builder's method switch: point buy starts at 8; the standard array keeps only its numbers.
          const base = Object.fromEntries(ABILITIES.map((a) => [a, method === 'pointbuy' ? (POINT_BUY_COST[was[a]] !== undefined ? was[a] : 8) : method === 'standard' ? (STANDARD_ARRAY.includes(was[a]) ? was[a] : null) : was[a]]))
          for (const [a, v] of Object.entries(scores)) if (v !== undefined) base[a] = v
          const rolled = {}
          if (rollRest) {
            if (method !== 'rolled') throw new ToolError('roll only works with the rolled method.')
            for (const a of ABILITIES) {
              if (scores[a] !== undefined) continue
              const r = roll('4d6kh3')
              base[a] = r.total
              rolled[ABILITY_NAMES[a]] = `${r.total} ${r.detail}`
            }
          }
          for (const a of ABILITIES) {
            const v = base[a]
            if (v === null || v === undefined) continue
            if (method === 'standard' && !STANDARD_ARRAY.includes(v)) throw new ToolError(`${ABILITY_NAMES[a]}: ${v} isn’t in the standard array (${STANDARD_ARRAY.join(', ')}).`)
            if (method === 'pointbuy' && (v < 8 || v > 15)) throw new ToolError(`${ABILITY_NAMES[a]}: point buy scores go from 8 to 15.`)
            if (method === 'rolled' && (v < 3 || v > 18)) throw new ToolError(`${ABILITY_NAMES[a]}: rolled scores go from 3 to 18.`)
          }
          if (method === 'standard') {
            const used = ABILITIES.map((a) => base[a]).filter((v) => v !== null)
            if (new Set(used).size !== used.length) throw new ToolError('Each standard array number can be used once.')
          }
          if (method === 'pointbuy') {
            const spent = ABILITIES.reduce((s, a) => s + POINT_BUY_COST[base[a]], 0)
            if (spent > POINT_BUY_BUDGET) throw new ToolError(`That costs ${spent} points; point buy has ${POINT_BUY_BUDGET}.`)
          }
          return { character: { ...c, abilities: { method, base } }, result: Object.keys(rolled).length ? { rolled } : {} }
        }),
      ),
  )

  tool(
    'make_character_choices',
    {
      write: true,
      title: 'Make build choices',
      description:
        'Makes picks for choices from get_character_choices (skills, languages, tools, fighting styles, expertise, race traits and spells, a feat’s ability / skills / spell list / spells…). Each pick list replaces that choice’s picks; options marked alreadyHave can’t be picked. New choices a pick opens (a feat’s spells after its spell list) show in the reply’s stillToDo. Not for Ability Score Improvements (set_ability_score_improvement).',
      inputSchema: z.object({
        characterId,
        choices: z.array(z.object({ id: z.string().describe('The choice id'), picks: z.array(z.string()).describe('Option indexes (spells: index or exact name); [] clears') })).min(1),
      }),
    },
    async ({ characterId: id, choices }) => {
      // Spell choices (a feat's spells, Magical Secrets, Mystic Arcanum…) check picks against the spell list.
      const spells = await spellsFor((await playerLibrary(ctx)).library)
      return reply(
        await change(id, (c, { rules }) => {
          let next = c
          for (const pick of choices) {
            // Worked out again after each pick: one can open the next (a feat's spell list, then its spells).
            const sheet = derive(next, rules)
            const ch = allChoices(sheet).find((x) => x.id === pick.id)
            if (!ch) throw new ToolError(`No choice “${pick.id}” on this character now. Use get_character_choices.`)
            if (ch.kind === 'asi') throw new ToolError('That’s an Ability Score Improvement: use set_ability_score_improvement.')
            let options = ch.from
            let picks = pick.picks
            if (ch.spellFrom) {
              options = spellOptions(ch, spells, next).map((s) => ({ index: s.index, name: s.name }))
              picks = picks.map((p) => spells.find(p)?.index || p)
            }
            const max = Math.min(ch.choose, options.length || ch.choose)
            if (new Set(picks).size !== picks.length) throw new ToolError(`${ch.label}: the same option twice.`)
            if (picks.length > max) throw new ToolError(`${ch.label}: choose at most ${max}.`)
            const bad = picks.filter((p) => !options.some((o) => o.index === p))
            if (bad.length) throw new ToolError(`${ch.label}: not an option: ${bad.join(', ')}. ${options.length > 40 ? `It has ${options.length} options: see get_character_choices.` : `Options: ${options.map((o) => o.index).join(', ')}.`}`)
            const taken = ch.spellFrom?.known ? new Set() : ch.kind === 'spell' ? new Set((sheet.knownSpells || []).filter((s) => !ch.picks.includes(s))) : new Set(ch.taken || [])
            const dup = picks.filter((p) => taken.has(p) && !ch.picks.includes(p))
            if (dup.length) throw new ToolError(`${ch.label}: the character already has ${dup.join(', ')} from elsewhere; pick another.`)
            next = { ...next, choices: { ...next.choices, [ch.id]: ch.kind === 'ability' ? picks : withOverlaps(ch, picks) } }
          }
          return next
        }),
      )
    },
  )

  tool(
    'set_ability_score_improvement',
    {
      write: true,
      title: 'Make an Ability Score Improvement',
      description:
        'One Ability Score Improvement (choice ids "asi:<class>:<level>" from get_character_choices): increase one ability (+2) or two (+1 each), never above 20; or take a feat instead (list_character_options kind "feats"; save_homebrew_feat makes a new one). A feat’s own choices then show in stillToDo. clear empties it.',
      inputSchema: z.object({
        characterId,
        id: z.string().describe('The improvement’s choice id'),
        increase: z.array(abilitySchema).min(1).max(2).optional(),
        feat: z.string().optional().describe('Feat index'),
        clear: z.boolean().optional(),
      }),
    },
    async ({ characterId: id, id: asiId, increase, feat, clear }) => {
      if ([increase, feat, clear].filter((x) => x !== undefined && x !== false).length !== 1) throw new ToolError('Give exactly one of increase, feat or clear.')
      return reply(
        await change(id, (c, { rules }) => {
          const sheet = derive(c, rules)
          const ch = sheet.choices.abilities.find((x) => x.kind === 'asi' && x.id === asiId)
          if (!ch) throw new ToolError(`No Ability Score Improvement “${asiId}” on this character. Use get_character_choices.`)
          const warnings = []
          let value = null
          if (increase) {
            const v = asiOf(c, asiId) || {}
            if (new Set(increase).size !== increase.length) throw new ToolError('Two different abilities, or one for +2.')
            const before = (a) => (sheet.abilities[a].score ?? 0) - (Number(v.scores?.[a]) || 0)
            const full = increase.filter((a) => before(a) >= 20)
            if (full.length) throw new ToolError(`${full.map((a) => ABILITY_NAMES[a]).join(' and ')} is already 20.`)
            value = asiScores(increase, before)
            if (!asiDone(value)) warnings.push(`${ABILITY_NAMES[increase[0]]} can only go up by 1 more, so pick a second ability for the other +1.`)
          } else if (feat) {
            const f = rules.feats[feat]
            if (!f) throw new ToolError(`No feat “${feat}”. Use list_character_options with kind "feats".`)
            const elsewhere = new Set([...sheet.choices.abilities.filter((x) => x.kind === 'asi' && x.id !== asiId && x.value?.feat).map((x) => x.value.feat), ...sheet.featsTaken.filter((t) => t.at.startsWith('extra-feat:')).map((t) => t.index)])
            if (elsewhere.has(feat)) throw new ToolError(`The character already has ${f.name}.`)
            const unmet = (f.prerequisites || []).filter((p) => (sheet.abilities[p.ability]?.score ?? 0) < p.minimum)
            if (unmet.length) warnings.push(`${f.name} needs ${unmet.map((p) => `${ABILITY_NAMES[p.ability]} ${p.minimum}`).join(', ')} (the app allows it; check with the DM).`)
            if (f.prerequisiteText) warnings.push(`${f.name} also needs: ${f.prerequisiteText}`)
            value = { feat }
          }
          const nextChoices = { ...c.choices }
          if (value) nextChoices[asiId] = value
          else delete nextChoices[asiId]
          return { character: { ...c, choices: nextChoices }, result: warnings.length ? { warnings } : {} }
        }),
      )
    },
  )

  tool(
    'add_character_feat',
    {
      write: true,
      title: 'Give a character a feat',
      description:
        'Gives a feat that doesn’t come from an Ability Score Improvement (a variant human’s feat, one the DM hands out): check with the DM. Its effects apply and its choices show in stillToDo. Feats at an improvement: set_ability_score_improvement.',
      inputSchema: z.object({ characterId, feat: z.string().describe('Feat index'), source: z.string().optional().describe('Where it came from, e.g. "Variant human"') }),
    },
    async ({ characterId: id, feat, source }) =>
      reply(
        await change(id, (c, { rules }) => {
          const f = rules.feats[feat]
          if (!f) throw new ToolError(`No feat “${feat}”. Use list_character_options with kind "feats".`)
          if (derive(c, rules).featsTaken.some((t) => t.index === feat)) throw new ToolError(`The character already has ${f.name}.`)
          return { ...c, extraFeats: [...(c.extraFeats || []), { id: uid(), index: f.index, name: f.name, source: source || '' }] }
        }),
      ),
  )

  tool(
    'remove_character_feat',
    {
      write: true,
      destructive: true,
      title: 'Remove a feat from a character',
      description: 'Takes a feat off the character: a given feat just goes; a feat taken at an Ability Score Improvement leaves that improvement open again (pick scores or another feat). Confirm with the user first.',
      inputSchema: z.object({ characterId, feat: z.string().describe('Feat index') }),
    },
    async ({ characterId: id, feat }) =>
      reply(
        await change(id, (c, { rules }) => {
          const taken = derive(c, rules).featsTaken.find((t) => t.index === feat)
          if (!taken) throw new ToolError(`The character doesn’t have feat “${feat}”.`)
          return taken.at.startsWith('extra-feat:')
            ? { ...c, extraFeats: (c.extraFeats || []).filter((x) => `extra-feat:${x.id}` !== taken.at) }
            : { ...c, choices: Object.fromEntries(Object.entries(c.choices).filter(([k]) => k !== taken.at)) }
        }),
      ),
  )

  /* ---------- equipment and inventory ---------- */

  /** Inventory entries from items (SRD gear and magic items, the user's and shared homebrew). */
  const itemFinder = async (library) => {
    const list = await itemList(library)
    const byId = new Map(list.map((i) => [i.id, i]))
    const gear = new Map(list.filter((i) => i.source !== 'magic' && !i.custom).map((i) => [i.index, i]))
    const gearByName = new Map(list.filter((i) => i.source !== 'magic' && !i.custom).map((i) => [itemKey(i.name), i]))
    const entry = (item, count) => (item.custom ? inventoryItem({ ...item, id: item.customId, index: undefined }, count, uid()) : inventoryItem(item, count, uid()))
    const need = (itemId) => {
      const item = byId.get(itemId)
      if (!item) throw new ToolError(`No item “${itemId}”. Use search_items for its id ("gear:…", "magic:…" or "custom:…").`)
      return item
    }
    // A kit entry: by index, else by name (homebrew kits name items in words: "Light crossbow").
    const kitItem = (e) => gear.get(e.index) || gearByName.get(itemKey(e.name)) || { index: e.index, name: e.name, source: 'mundane' }
    return { gear, entry, need, kitItem }
  }

  tool(
    'choose_starting_equipment',
    {
      write: true,
      title: 'Choose starting equipment',
      description:
        'The class and background starting gear (see get_character_choices → equipment): pick an option for each choice (0-based), and items for entries like "a martial weapon". With addToInventory (default true) the inventory is replaced by the kit (coins kept; armor and weapons equipped), so check with the user if the inventory isn’t empty. Switches back from starting gold.',
      inputSchema: z.object({
        characterId,
        choices: z
          .array(z.object({ id: z.string(), option: z.number().int().min(0), picks: z.record(z.string(), z.array(z.string())).optional().describe('For an option’s pick entries: { "<entry number>": [item indexes] }') }))
          .optional(),
        addToInventory: z.boolean().optional(),
      }),
    },
    async ({ characterId: id, choices = [], addToInventory = true }) => {
      const { library } = await playerLibrary(ctx)
      const items = await itemFinder(library)
      return reply(
        await change(id, (c, { rules }) => {
          const sheet = derive(c, rules)
          if (!sheet.classes.length) throw new ToolError('Choose a class first: starting equipment comes from the class and background.')
          const { choices: list } = equipmentChoicesOf(sheet)
          let next = { ...c, choices: { ...c.choices, 'equip:mode': 'class' } }
          for (const x of choices) {
            const ch = list.find((e) => e.id === x.id)
            if (!ch) throw new ToolError(`No equipment choice “${x.id}”. Use get_character_choices.`)
            const option = ch.options[x.option]
            if (!option) throw new ToolError(`${ch.label}: options go from 0 to ${ch.options.length - 1}.`)
            const picks = {}
            for (const [j, indexes] of Object.entries(x.picks || {})) {
              const e = option[Number(j)]
              if (!e?.pick) throw new ToolError(`${ch.label}: option ${x.option} has no pick at entry ${j}.`)
              if (indexes.length > e.pick.choose) throw new ToolError(`${e.pick.label}: choose ${e.pick.choose}.`)
              const bad = indexes.filter((i) => !e.pick.from.some((o) => o.index === i))
              if (bad.length) throw new ToolError(`${e.pick.label}: not an option: ${bad.join(', ')}.`)
              picks[j] = indexes
            }
            next = { ...next, choices: { ...next.choices, [`equip:${ch.id}`]: { option: x.option, picks } } }
          }
          if (!addToInventory) return next
          const kit = kitOf(next, sheet).map((e) => {
            const entry = items.entry(items.kitItem(e), e.count)
            return { ...entry, equipped: !!(entry.armor || entry.damage) }
          })
          const openPicks = equipmentOpen(next, sheet)
          const done = withKitCoins({ ...next, inventory: kit }, sheet)
          return { character: done, result: { inventory: kit.map((it) => `${it.count > 1 ? `${it.count} × ` : ''}${it.name}`), coins: done.coins, ...(openPicks.length ? { notPicked: openPicks } : {}) } }
        }),
      )
    },
  )

  tool(
    'use_starting_gold',
    {
      write: true,
      title: 'Buy gear with starting gold',
      description:
        'Instead of the class and background gear: starting gold to buy gear with (check with the DM). The first switch empties the inventory. Give the gold the player rolled (physical dice first), or roll to let the app roll the class’s amount; buy adds items whose price comes off the gold; putLeftoverInPurse puts what’s left in the coins.',
      inputSchema: z.object({
        characterId,
        gold: z.number().int().min(0).max(100000).optional(),
        roll: z.boolean().optional(),
        buy: z.array(z.object({ itemId: z.string(), count: z.number().int().min(1).max(1000).optional() })).optional(),
        putLeftoverInPurse: z.boolean().optional(),
      }),
    },
    async ({ characterId: id, gold, roll: rollGold, buy = [], putLeftoverInPurse }) => {
      const { library } = await playerLibrary(ctx)
      const items = buy.length ? await itemFinder(library) : null
      return reply(
        await change(id, (c, { rules }) => {
          const sheet = derive(c, rules)
          if (!sheet.classes.length) throw new ToolError('Choose a class first.')
          const switching = c.choices['equip:mode'] !== 'custom'
          let next = { ...c, inventory: switching ? [] : c.inventory, choices: { ...c.choices, 'equip:mode': 'custom' } }
          const result = {}
          if (rollGold) {
            const wealth = STARTING_WEALTH[sheet.classes[0].index]
            if (!wealth) throw new ToolError(`${sheet.classes[0].def.name} has no starting wealth listed: ask the DM and give gold.`)
            const r = roll(`${wealth[0]}d4`)
            gold = r.total * wealth[1]
            result.rolled = `${wealth[0]}d4${wealth[1] > 1 ? ` × ${wealth[1]}` : ''}: ${r.detail} = ${gold} gp`
          }
          if (gold !== undefined) next = { ...next, choices: { ...next.choices, 'equip:gold': gold } }
          for (const b of buy) next = { ...next, inventory: [...next.inventory, items.entry(items.need(b.itemId), b.count || 1)] }
          const total = next.choices['equip:gold'] ?? null
          const spent = next.inventory.reduce((sum, it) => sum + (it.costGp || 0) * (it.count || 0), 0)
          if (total !== null) result.gold = { total, spent: Math.round(spent * 100) / 100, left: Math.round((total - spent) * 100) / 100 }
          if (putLeftoverInPurse) {
            if (total === null) throw new ToolError('Set the starting gold first.')
            if (total - spent < 0) throw new ToolError(`That’s ${Math.round((spent - total) * 100) / 100} gp over budget.`)
            next = { ...next, coins: { ...next.coins, ...gpToCoins(total - spent) } }
            result.purse = next.coins
          }
          if (switching && c.inventory.length) result.note = 'The inventory was emptied for shopping.'
          return { character: next, result }
        }),
      )
    },
  )

  tool(
    'update_character_inventory',
    {
      write: true,
      title: 'Change a character’s inventory',
      description: 'Adds items (ids from search_items: SRD gear, magic items, homebrew; or, like writing on a paper sheet, just a name for an item of the player’s own with optional notes), changes counts, names/notes of own items, or what’s equipped (armor, shields and weapons: equipped armor sets AC, equipped weapons are attacks), removes entries, and sets coins. An own item has no rules numbers; for gear with stats, use search_items or a homebrew item.',
      inputSchema: z.object({
        characterId,
        add: z
          .array(
            z.object({
              itemId: z.string().optional().describe('From search_items. Leave out and give name for an item of the player’s own'),
              name: z.string().max(120).optional().describe('An own item’s name (with no itemId)'),
              notes: z.string().max(2000).optional().describe('An own item’s notes'),
              count: z.number().int().min(1).max(10000).optional(),
              equipped: z.boolean().optional(),
            }),
          )
          .optional(),
        change: z.array(z.object({ entryId: z.string().describe('Inventory entry id from get_character'), count: z.number().int().min(0).max(10000).optional(), equipped: z.boolean().optional(), name: z.string().max(120).optional().describe('Own items only'), notes: z.string().max(2000).optional().describe('Own items only') })).optional(),
        remove: z.array(z.string()).optional().describe('Inventory entry ids'),
        coins: z.object(Object.fromEntries(COINS.map((k) => [k, z.number().int().min(0).optional()]))).optional().describe('Coins to set (others stay)'),
      }),
    },
    async ({ characterId: id, add = [], change: changes = [], remove = [], coins }) => {
      const { library } = await playerLibrary(ctx)
      const items = add.some((a) => a.itemId) ? await itemFinder(library) : null
      return reply(
        await change(id, (c) => {
          let inventory = [...c.inventory]
          for (const a of add) {
            if (!a.itemId) {
              if (!a.name?.trim()) throw new ToolError('Give an itemId (search_items) or a name for an item of the player’s own.')
              inventory.push(inventoryItem({ own: true, name: a.name, notes: a.notes?.trim() || undefined }, a.count || 1, uid()))
              continue
            }
            const entry = items.entry(items.need(a.itemId), a.count || 1)
            inventory.push(a.equipped && (entry.armor || entry.damage) ? { ...entry, equipped: true } : entry)
          }
          for (const x of changes) {
            const it = inventory.find((i) => i.id === x.entryId)
            if (!it) throw new ToolError(`No inventory entry “${x.entryId}”. Use get_character.`)
            if (x.equipped !== undefined && !(it.armor || it.damage)) throw new ToolError(`${it.name} isn’t armor, a shield or a weapon, so it isn’t equipped.`)
            if ((x.name !== undefined || x.notes !== undefined) && it.source !== 'own') throw new ToolError(`${it.name} comes from the item list, so its name and notes aren’t edited here.`)
            const own = it.source === 'own' ? { ...(x.name?.trim() ? { name: x.name.trim() } : {}), ...(x.notes !== undefined ? { notes: x.notes.trim() } : {}) } : {}
            inventory = inventory.map((i) => (i.id === x.entryId ? { ...i, ...own, ...(x.count !== undefined ? { count: x.count } : {}), ...(x.equipped !== undefined ? { equipped: x.equipped } : {}) } : i))
          }
          for (const r of remove) {
            if (!inventory.some((i) => i.id === r)) throw new ToolError(`No inventory entry “${r}”.`)
            inventory = inventory.filter((i) => i.id !== r)
          }
          return { ...c, inventory, coins: coins ? { ...c.coins, ...Object.fromEntries(Object.entries(coins).filter(([, v]) => v !== undefined)) } : c.coins }
        }),
      )
    },
  )

  /* ---------- spells ---------- */

  tool(
    'get_spell_options',
    {
      title: 'Spells a character can choose',
      description: 'For one of the character’s spellcasting classes: the cantrips and spells on its list up to the level it can cast (with expanded spells marked), how many it needs and has, and which it already knows from elsewhere.',
      inputSchema: z.object({ characterId, class: z.string().describe('Class index'), query: z.string().optional().describe('Part of the spell name') }),
    },
    async ({ characterId: id, class: classIndex, query }) => {
      const [c, e] = await Promise.all([getCharacter(db, userId, id), env()])
      const sheet = derive(c, e.rules)
      const x = spellCounts(c, sheet).find((n) => n.entry.classIndex === classIndex)
      if (!x) throw new ToolError(`The character has no spellcasting from “${classIndex}” (at this level). Spellcasting classes: ${sheet.casting.map((s) => s.classIndex).join(', ') || 'none'}.`)
      const spells = await spellsFor(e.library)
      const elsewhere = spellsKnownElsewhere(sheet, classIndex)
      const listName = x.entry.listName || x.entry.className
      const q = query?.trim().toLowerCase()
      const pool = spellPoolFor(x.entry, spells.list).filter((s) => (s.level === 0 || s.level <= x.entry.maxLevel) && (!q || s.name.toLowerCase().includes(q)))
      const have = new Set(c.spells.list.filter((s) => s.class === classIndex).map((s) => s.index))
      const row = (s) => ({ index: s.index, name: s.name, level: s.level, ...(have.has(s.index) ? { chosen: true } : {}), ...(elsewhere.has(s.index) ? { knownFrom: elsewhere.get(s.index) } : {}), ...(s.expanded?.includes(listName) ? { expanded: true } : {}) })
      return {
        class: x.entry.className,
        list: listName,
        cantrips: { need: x.cantrips.need, have: x.cantrips.have, options: pool.filter((s) => s.level === 0).map(row) },
        spells: { label: x.spells.label, need: x.spells.need, have: x.spells.have, upToLevel: x.entry.maxLevel, options: pool.filter((s) => s.level > 0).map(row) },
      }
    },
  )

  tool(
    'choose_character_spells',
    {
      write: true,
      title: 'Choose a character’s spells',
      description:
        'Adds spells to (or removes them from) one class’s cantrips and spells known / prepared / spellbook, as the builder’s Spells step. Spells should be on the class’s list (get_spell_options) and within its level and count; like a paper sheet, others are still added (a DM’s ruling) with a warning, and the sheet marks them. Wizard spellbook spells start unprepared; prepare them with prepare_character_spells.',
      inputSchema: z.object({ characterId, class: z.string(), add: z.array(z.string()).optional().describe('Spell indexes or exact names'), remove: z.array(z.string()).optional() }),
    },
    async ({ characterId: id, class: classIndex, add = [], remove = [] }) => {
      const { library } = await playerLibrary(ctx)
      const spells = await spellsFor(library)
      return reply(
        await change(id, (c, { rules }) => {
          let next = c
          const warnings = []
          for (const ref of remove) {
            const s = spells.find(ref)
            const mine = next.spells.list.find((x) => x.class === classIndex && (x.index === (s?.index ?? ref) || x.name.toLowerCase() === String(ref).toLowerCase()))
            if (!mine) throw new ToolError(`The character’s ${classIndex} spells don’t include “${ref}”.`)
            next = withSpellToggled(next, derive(next, rules), mine, classIndex)
          }
          for (const ref of add) {
            const s = spells.need(ref)
            const sheet = derive(next, rules)
            const x = spellCounts(next, sheet).find((n) => n.entry.classIndex === classIndex)
            if (!x) throw new ToolError(`The character has no spellcasting from “${classIndex}” (at this level).`)
            if (next.spells.list.some((y) => y.class === classIndex && y.index === s.index)) continue
            const known = spellsKnownElsewhere(sheet, classIndex)
            if (known.has(s.index)) throw new ToolError(`${s.name} is already known from ${known.get(s.index)}.`)
            if (s.level > 0 && x.spells.need === null) throw new ToolError(`${x.entry.className} doesn’t choose levelled spells (it has its whole list, or prepares from it): use prepare_character_spells.`)
            if (!spellPoolFor(x.entry, spells.list).some((y) => y.index === s.index)) warnings.push(`${s.name} isn’t on the ${x.entry.listName || x.entry.className} spell list: added anyway; check with the DM (set_expanded_spells adds spells to a list for good).`)
            if (s.level > 0 && s.level > x.entry.maxLevel) warnings.push(`${s.name} is level ${s.level}; ${x.entry.className} can cast up to level ${x.entry.maxLevel}: added anyway.`)
            if (s.level === 0 && x.cantrips.have >= x.cantrips.need) warnings.push(`${x.entry.className} had all ${x.cantrips.need} cantrips: ${s.name} is one more than the class gives.`)
            if (s.level > 0 && x.spells.have >= x.spells.need) warnings.push(`${x.entry.className} had all ${x.spells.need} spells (${x.spells.label.toLowerCase()}): ${s.name} is one more than the class gives.`)
            next = withSpellToggled(next, sheet, s, classIndex)
          }
          return warnings.length ? { character: next, result: { warnings } } : next
        }),
      )
    },
  )

  tool(
    'prepare_character_spells',
    {
      write: true,
      title: 'Prepare spells',
      description: 'Marks a class’s chosen spells prepared or not (clerics, druids, paladins, wizards…). The number a class can prepare each day is in get_character’s spellcasting.',
      inputSchema: z.object({ characterId, class: z.string(), prepare: z.array(z.string()).optional(), unprepare: z.array(z.string()).optional() }),
    },
    async ({ characterId: id, class: classIndex, prepare = [], unprepare = [] }) =>
      reply(
        await change(id, (c, { rules }) => {
          const sheet = derive(c, rules)
          const e = sheet.casting.find((x) => x.classIndex === classIndex)
          const find = (ref) => {
            const s = c.spells.list.find((x) => x.class === classIndex && x.level > 0 && (x.index === ref || x.name.toLowerCase() === String(ref).toLowerCase()))
            if (!s) throw new ToolError(`“${ref}” isn’t one of the character’s ${classIndex} spells (cantrips are always ready).`)
            return s
          }
          const on = new Set(prepare.map((r) => find(r).index))
          const off = new Set(unprepare.map((r) => find(r).index))
          const list = c.spells.list.map((s) => (s.class !== classIndex ? s : on.has(s.index) ? { ...s, prepared: true } : off.has(s.index) ? { ...s, prepared: false } : s))
          const count = list.filter((s) => s.class === classIndex && s.level > 0 && s.prepared).length
          return { character: { ...c, spells: { ...c.spells, list } }, result: { prepared: e?.prepared != null ? `${count} of ${e.prepared}` : count, ...(e?.prepared != null && count > e.prepared ? { warning: `More than the ${e.prepared} the class can prepare each day.` } : {}) } }
        }),
      ),
  )

  /* ---------- details, overrides, tracking ---------- */

  const detailFields = Object.fromEntries(
    ['playerName', 'age', 'height', 'weight', 'eyes', 'hair', 'skin', 'personality', 'ideals', 'bonds', 'flaws', 'appearance', 'backstory', 'allies', 'symbol', 'additionalFeatures', 'treasure', 'attackNotes'].map((f) => [f, z.string().optional()]),
  )

  tool(
    'update_character_details',
    {
      write: true,
      title: 'Change a character’s details',
      description:
        'Name, alignment, appearance, personality, ideals, bonds, flaws, backstory, allies, notes, experience points, inspiration, and the sheet’s Other proficiencies & languages list. Background suggestions for personality and so on are in get_character_option for the background.',
      inputSchema: z.object({
        characterId,
        name: z.string().min(1).max(MAX_CHARACTER_NAME).optional(),
        alignment: z.enum(ALIGNMENTS).optional(),
        details: z.object(detailFields).optional().describe('Text fields to set (others stay)'),
        notes: z.string().optional(),
        xp: z.number().int().min(0).max(10000000).optional(),
        inspiration: z.boolean().optional(),
        proficiencies: z
          .array(z.string())
          .optional()
          .describe('Armor, weapon and tool proficiencies: the whole list as the sheet should read (get_character’s proficiencies, changed). Like the sheet’s dialog and a paper sheet: names left out are taken off even if the rules give them, new names are written in, a name taken off before comes back. A skill or saving throw named here marks that one instead (better: mark_character_proficiencies)'),
        languages: z.array(z.string()).optional().describe('The whole list as the sheet should read (get_character’s languages, changed), the same way'),
      }),
    },
    async ({ characterId: id, name, alignment, details, notes, xp, inspiration, proficiencies, languages }) =>
      reply(
        await change(id, (c, { rules }) => {
          let x = c
          if (proficiencies) x = withOtherList(x, derive(x, rules), 'proficiencies', proficiencies)
          if (languages) x = withOtherList(x, derive(x, rules), 'languages', languages)
          return {
            ...x,
            ...(name !== undefined ? { name: name.trim() } : {}),
            details: { ...c.details, ...Object.fromEntries(Object.entries(details || {}).filter(([, v]) => v !== undefined)), ...(alignment ? { alignment } : {}) },
            ...(notes !== undefined ? { notes } : {}),
            ...(xp !== undefined ? { xp } : {}),
            ...(inspiration !== undefined ? { inspiration } : {}),
          }
        }),
      ),
  )

  /* ---------- custom features ---------- */

  const usesInput = {
    usesMax: z.number().int().min(0).max(999).optional().describe('How many times it can be used between rests (0 = no tracker). Left out: read from the text, as for any feature'),
    usesReset: z.enum(['short', 'long']).optional().describe('short = a short or long rest; long = a long rest'),
  }
  const usesOf = (max, reset, old) => (max === undefined ? (reset && old ? { ...old, reset } : old) : { max, reset: reset || old?.reset || 'long' })

  // New "own features" are made as homebrew feats now (save_homebrew_feat + add_character_feat); these two
  // only look after the ones characters already have.
  tool(
    'update_custom_feature',
    {
      write: true,
      title: 'Change a feature written on the sheet',
      description: 'Changes the name, text or uses of a feature the player wrote on the sheet (customFeatureId from get_character’s features). New ones are made as a homebrew feat (save_homebrew_feat) given with add_character_feat.',
      inputSchema: z.object({ characterId, customFeatureId: z.string(), name: z.string().min(1).max(120).optional(), text: z.string().max(5000).optional(), ...usesInput }),
    },
    async ({ characterId: id, customFeatureId, name, text, usesMax, usesReset }) =>
      reply(
        await change(id, (c) => {
          const old = (c.customFeatures || []).find((f) => f.id === customFeatureId)
          if (!old) throw new ToolError(`No custom feature “${customFeatureId}”. get_character lists them with customFeatureId.`)
          const uses = usesOf(usesMax, usesReset, old.uses)
          const { uses: _drop, ...rest } = old
          const f = { ...rest, ...(name !== undefined ? { name: name.trim() } : {}), ...(text !== undefined ? { desc: text.trim() } : {}), ...(uses ? { uses } : {}) }
          return { ...c, customFeatures: c.customFeatures.map((x) => (x.id === customFeatureId ? f : x)) }
        }),
      ),
  )

  tool(
    'remove_custom_feature',
    {
      write: true,
      destructive: true,
      title: 'Remove a feature written on the sheet',
      description: 'Takes a feature the player wrote on the sheet off it, with its tracker.',
      inputSchema: z.object({ characterId, customFeatureId: z.string() }),
    },
    async ({ characterId: id, customFeatureId }) =>
      reply(
        await change(id, (c) => {
          if (!(c.customFeatures || []).some((f) => f.id === customFeatureId)) throw new ToolError(`No custom feature “${customFeatureId}”.`)
          const resources = { ...c.resources }
          delete resources[`uses:custom:custom:${customFeatureId}`] // its tracker (derive: uses:<kind>:<index>)
          return { ...c, customFeatures: c.customFeatures.filter((f) => f.id !== customFeatureId), resources }
        }),
      ),
  )

  const OVERRIDE_KEY = /^(ac|maxHp|speed|initiative|profBonus|score\.(str|dex|con|int|wis|cha)|mod\.(str|dex|con|int|wis|cha)|save\.(str|dex|con|int|wis|cha)|skill\.[a-z-]+|passive\.(perception|insight|investigation)|spellDc\.[\w-]+|spellAttack\.[\w-]+|slots\.[1-9]|resource\..+|attack\..+)$/

  tool(
    'set_character_overrides',
    {
      write: true,
      title: 'Type over a sheet number',
      description:
        'Numbers typed over on the sheet (Edit numbers): they always win over what the app works out. Keys: ac, maxHp, speed, initiative, profBonus, score.<ability>, mod.<ability> (the modifier itself, when it shouldn’t follow the score; checks, saves, skills and attacks use it), save.<ability>, skill.<skill index>, passive.perception|insight|investigation, spellDc.<class>, spellAttack.<class>, slots.<1-9>, resource.<limited use id>, attack.<inventory entry id>. clear goes back to the worked-out number. Use only when the player wants a number the rules don’t give.',
      inputSchema: z.object({ characterId, set: z.record(z.string(), z.number().int().min(-50).max(999)).optional(), clear: z.array(z.string()).optional() }),
    },
    async ({ characterId: id, set = {}, clear = [] }) =>
      reply(
        await change(id, (c, { rules }) => {
          const bad = [...Object.keys(set), ...clear].filter((k) => !OVERRIDE_KEY.test(k))
          if (bad.length) throw new ToolError(`Not a sheet number: ${bad.join(', ')}.`)
          const overrides = { ...c.overrides }
          for (const k of clear) delete overrides[k]
          for (const [k, v] of Object.entries(set)) overrides[k] = v
          // As the sheet: a typed number equal to the worked-out one isn't kept.
          const sheet = derive({ ...c, overrides }, rules)
          for (const k of Object.keys(set)) if (sheet.computed[k] === overrides[k]) delete overrides[k]
          return { ...c, overrides }
        }),
      ),
  )

  tool(
    'mark_character_proficiencies',
    {
      write: true,
      title: 'Mark skill or save proficiencies by hand',
      description:
        'Like filling in (or rubbing out) a circle on a paper sheet, outside the rules: a skill becomes not proficient, proficient or expertise; a saving throw not proficient or proficient. "rules" removes the mark and goes back to what the build gives. A mark equal to what the rules give isn’t kept. Use it only when the player wants a proficiency the build doesn’t give (a DM’s boon, training); proficiencies the rules offer as a choice go through make_character_choices.',
      inputSchema: z.object({
        characterId,
        skills: z.record(z.string(), z.enum(['none', 'proficient', 'expert', 'rules'])).optional().describe('By skill index (stealth, sleight-of-hand…)'),
        saves: z.object(Object.fromEntries(ABILITIES.map((a) => [a, z.enum(['none', 'proficient', 'rules']).optional()]))).optional().describe('By ability: str, dex, con, int, wis, cha'),
      }),
    },
    async ({ characterId: id, skills = {}, saves = {} }) =>
      reply(
        await change(id, (c, { rules }) => {
          const marks = { ...(c.proficiencyMarks || {}) }
          for (const [skill, state] of Object.entries(skills)) {
            if (!rules.skills.some((s) => s.index === skill)) throw new ToolError(`No skill “${skill}”. Skills: ${rules.skills.map((s) => s.index).join(', ')}.`)
            if (state === 'rules') delete marks[`skill.${skill}`]
            else marks[`skill.${skill}`] = state
          }
          for (const [a, state] of Object.entries(saves)) {
            if (state === 'rules') delete marks[`save.${a}`]
            else marks[`save.${a}`] = state
          }
          // As the sheet: a mark the rules already give isn't kept.
          const sheet = derive({ ...c, proficiencyMarks: {} }, rules)
          for (const [key, state] of Object.entries(marks)) {
            const [kind, which] = key.split('.')
            const rulesState = kind === 'save' ? sheet.saves[which]?.rules : sheet.skills.find((s) => s.index === which)?.rules
            if (rulesState === state) delete marks[key]
          }
          return { ...c, proficiencyMarks: marks }
        }),
      ),
  )

  tool(
    'update_character_status',
    {
      write: true,
      title: 'Track a character’s hit points and uses',
      description:
        'The sheet’s trackers: damage, healing or temporary HP (as the sheet: temp HP absorbs damage first, damage at 0 HP is a failed death save, healing from 0 clears them), or set current HP outright; death saves; spent hit dice, spell slots, pact slots and limited uses (ids from get_character). Rests are left to the DM in this app.',
      inputSchema: z.object({
        characterId,
        damage: z.number().int().min(1).max(999).optional(),
        heal: z.number().int().min(1).max(999).optional(),
        tempHp: z.number().int().min(0).max(999).optional(),
        currentHp: z.number().int().min(0).max(9999).optional(),
        deathSaves: z.object({ successes: z.number().int().min(0).max(3).optional(), failures: z.number().int().min(0).max(3).optional() }).optional(),
        hitDiceSpent: z.record(z.string(), z.number().int().min(0).max(20)).optional().describe('{ "<die size, e.g. 8>": spent }'),
        slotsUsed: z.record(z.string(), z.number().int().min(0).max(9)).optional().describe('{ "<spell level 1-9>": used }'),
        pactSlotsUsed: z.number().int().min(0).max(9).optional(),
        usesSpent: z.record(z.string(), z.number().int().min(0).max(999)).optional().describe('{ "<limited use id>": used }'),
      }),
    },
    async ({ characterId: id, damage, heal, tempHp, currentHp, deathSaves, hitDiceSpent, slotsUsed, pactSlotsUsed, usesSpent }) =>
      reply(
        await change(id, (c, { rules }) => {
          const sheet = derive(c, rules)
          let next = c
          if (currentHp !== undefined) next = { ...next, hp: { ...next.hp, current: Math.min(currentHp, sheet.maxHp) } }
          if (tempHp !== undefined) next = withHpChange(next, sheet.maxHp, 'temp', tempHp)
          if (damage) next = withHpChange(next, sheet.maxHp, 'damage', damage)
          if (heal) next = withHpChange(next, sheet.maxHp, 'heal', heal)
          if (deathSaves) next = { ...next, deathSaves: { ...next.deathSaves, ...Object.fromEntries(Object.entries(deathSaves).filter(([, v]) => v !== undefined)) } }
          if (hitDiceSpent) {
            for (const [die, n] of Object.entries(hitDiceSpent)) {
              const h = sheet.hitDice.find((x) => String(x.die) === String(die).replace(/^d/, ''))
              if (!h) throw new ToolError(`The character has no d${die} hit dice.`)
              if (n > h.count) throw new ToolError(`Only ${h.count} d${h.die} hit dice.`)
            }
            next = { ...next, hitDiceUsed: { ...next.hitDiceUsed, ...Object.fromEntries(Object.entries(hitDiceSpent).map(([d, n]) => [String(d).replace(/^d/, ''), n])) } }
          }
          if (slotsUsed) {
            for (const [lv, n] of Object.entries(slotsUsed)) if (!(n <= (sheet.slots[Number(lv) - 1] || 0))) throw new ToolError(`Only ${sheet.slots[Number(lv) - 1] || 0} level ${lv} slots.`)
            next = { ...next, spells: { ...next.spells, slotsUsed: { ...next.spells.slotsUsed, ...slotsUsed } } }
          }
          if (pactSlotsUsed !== undefined) {
            if (!sheet.pact || pactSlotsUsed > sheet.pact.count) throw new ToolError(sheet.pact ? `Only ${sheet.pact.count} pact slots.` : 'The character has no pact magic.')
            next = { ...next, resources: { ...next.resources, pact: pactSlotsUsed } }
          }
          if (usesSpent) {
            for (const [rid, n] of Object.entries(usesSpent)) {
              const r = sheet.resources.find((x) => x.id === rid)
              if (!r) throw new ToolError(`No limited use “${rid}”. Ids are in get_character’s limitedUses.`)
              if (n > r.max) throw new ToolError(`${r.label}: at most ${show(r.max)}.`)
            }
            next = { ...next, resources: { ...next.resources, ...usesSpent } }
          }
          return next
        }),
      ),
  )

  /* ---------- campaigns ---------- */

  tool(
    'list_played_campaigns',
    {
      title: 'List campaigns the user plays in',
      description: 'Campaigns the user plays in as a player (not ones they run), with the DM and which of their characters plays there.',
      inputSchema: z.object({}),
    },
    async () => {
      const [list, characters] = await Promise.all([listPlayerCampaigns(db, userId), listCharacters(db, userId)])
      return list.map((x) => ({ id: x.id, name: x.name, dm: x.dmName, characters: x.characterIds.map((cid) => characters.find((c) => c.id === cid)?.name || cid) }))
    },
  )

  tool(
    'join_campaign',
    {
      write: true,
      title: 'Join a campaign with a character',
      description: 'Joins a campaign with an invite code from its DM, playing one of the user’s characters. A character plays in one campaign at a time and a player brings one character to a campaign: either already elsewhere leaves there first. Confirm with the user.',
      inputSchema: z.object({ code: z.string().describe('The invite code (or the link ending /play/join/CODE)'), characterId }),
    },
    async ({ code, characterId: id }) => {
      const clean = String(code).trim().replace(/^.*\/join\//, '')
      const { campaignId: joined, character } = await joinCampaign(db, userId, { code: clean, characterId: id })
      const campaign = (await listPlayerCampaigns(db, userId)).find((x) => x.id === joined)
      return { joined: campaign?.name || joined, campaignId: joined, dm: campaign?.dmName || null, character: character.name }
    },
  )

  tool(
    'leave_campaign',
    {
      write: true,
      destructive: true,
      title: 'Leave a campaign',
      description: 'The user leaves a campaign they play in, with their character (the DM keeps a snapshot of it in their party). Confirm with the user first.',
      inputSchema: z.object({ campaignId: z.string().describe('From list_played_campaigns') }),
    },
    async ({ campaignId: cid }) => {
      await leaveCampaign(db, userId, cid)
      return { left: cid }
    },
  )

  /* ---------- party loot (the shared pile in the character's campaign) ---------- */

  const lootCoins = z.object(Object.fromEntries(COINS.map((k) => [k, z.number().int().min(0).optional()]))).describe('Coins by type: cp, sp, ep, gp, pp')
  const campaignOf = async (id) => {
    const ch = await getCharacter(db, userId, id)
    if (!ch.campaignId) throw new ToolError(`${ch.name} isn’t playing in a campaign. Use join_campaign first.`)
    return ch
  }
  const lootView = (view) => ({
    coins: view.partyLoot.coins,
    items: view.partyLoot.items.map((i) => ({ id: i.id, name: i.name, count: i.count, ...(i.rarity && { rarity: i.rarity }) })),
    recent: view.partyLoot.log.slice(0, 10).map((l) => l.text),
    partyMembers: view.party.filter((m) => m.characterId && !m.mine).map((m) => ({ characterId: m.characterId, name: m.name })),
  })
  const lootAmount = {
    itemId: z.string().optional().describe('The item’s id (get_party_loot_for_character for the pile, get_character inventory for the sheet)'),
    count: z.number().int().min(1).optional().describe('How many of the item; default all of it'),
    coins: lootCoins.optional(),
  }

  tool(
    'get_party_loot_for_character',
    {
      title: 'See the party loot',
      description: 'The party loot in the campaign the character plays in: the shared pile of coins and items the DM awarded, its recent moves, and the other players’ characters things can be given to.',
      inputSchema: z.object({ characterId }),
    },
    async ({ characterId: id }) => {
      const ch = await campaignOf(id)
      return lootView(await playerView(db, userId, ch.campaignId))
    },
  )

  tool(
    'take_party_loot',
    {
      write: true,
      title: 'Take from the party loot',
      description: 'Moves an item (or some of a stack) and/or coins from the party loot onto the character’s sheet.',
      inputSchema: z.object({ characterId, ...lootAmount }),
    },
    async ({ characterId: id, itemId, count, coins }) => {
      const ch = await campaignOf(id)
      await playerLootMove(db, userId, ch.campaignId, { action: 'take', itemId, count, coins })
      return lootView(await playerView(db, userId, ch.campaignId))
    },
  )

  tool(
    'put_in_party_loot',
    {
      write: true,
      title: 'Put something in the party loot',
      description: 'Moves an inventory item (or some of a stack) and/or coins from the character’s sheet into the party loot, for anyone in the party to take.',
      inputSchema: z.object({ characterId, ...lootAmount }),
    },
    async ({ characterId: id, itemId, count, coins }) => {
      const ch = await campaignOf(id)
      await playerLootMove(db, userId, ch.campaignId, { action: 'put', itemId, count, coins })
      return lootView(await playerView(db, userId, ch.campaignId))
    },
  )

  tool(
    'give_to_party_member',
    {
      write: true,
      title: 'Give something to another player',
      description: 'Moves an inventory item (or some of a stack) and/or coins from the character’s sheet to another player’s character in the same campaign.',
      inputSchema: z.object({ characterId, toCharacterId: z.string().describe('From get_party_loot_for_character partyMembers'), ...lootAmount }),
    },
    async ({ characterId: id, toCharacterId, itemId, count, coins }) => {
      const ch = await campaignOf(id)
      await playerLootMove(db, userId, ch.campaignId, { action: 'give', characterId: toCharacterId, itemId, count, coins })
      return { given: true, ...lootView(await playerView(db, userId, ch.campaignId)) }
    },
  )
}
