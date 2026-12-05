/**
 * Homebrew stat blocks, spells and items, in the DM's library shared by all their
 * campaigns (the Stat Blocks, Reference and Items pages).
 * Saved through the same form converters as the app's editors, from pasted text
 * (the app's parsers), from fields, or both (fields win).
 */
import { z } from 'zod'
import { toMonsterSummary, toSpellSummary } from '../../../src/lib/api'
import { EMPTY_ITEM_FORM, formToItem, ITEM_CATEGORIES, ITEM_RARITIES, itemToForm, parseItem } from '../../../src/lib/itemParser'
import { EMPTY_SPELL_FORM, formToSpell, LEVEL_NAMES, parseSpell, SCHOOLS, spellToForm } from '../../../src/lib/spellParser'
import { EMPTY_FORM, formToMonster, monsterToForm, parseStatBlock } from '../../../src/lib/statblockParser'
import { spellList } from '../../domain/compendium'
import { CREATURE_TYPES, crSchema, itemRow, monsterRow, SIZES, spellRow, ToolError } from '../shared'

/** A free-text field (the app's text inputs). */
const field = (description) => z.string().optional().describe(description)
/** A whole number (the app's number inputs). */
const int = (description, min, max) => z.number().int().min(min).max(max).optional().describe(description)
const score = int('Ability score', 1, 30)
const entriesHelp = 'One per paragraph, each starting with its name and a full stop, e.g. "Multiattack. The ogre makes two attacks.\\n\\nGreatclub. Melee Weapon Attack: +6 to hit, …"'

const statBlockFields = z
  .object({
    name: field('Name'),
    size: z.enum(SIZES).optional(),
    type: field(`Usually one of: ${CREATURE_TYPES.join(', ')} (custom types are allowed)`),
    subtype: field('e.g. "goblinoid"'),
    alignment: field('e.g. "chaotic evil", "unaligned"'),
    ac: int('Armor class', 0, 40),
    acNote: field('e.g. "natural armor", "chain mail, shield"'),
    hp: int('Average hit points', 1, 5000),
    hpRoll: field('Hit dice, e.g. "7d8 + 14"'),
    speed: field('e.g. "30 ft., fly 60 ft. (hover)"'),
    strength: score,
    dexterity: score,
    constitution: score,
    intelligence: score,
    wisdom: score,
    charisma: score,
    saves: field('e.g. "Dex +4, Wis +2"'),
    skills: field('e.g. "Perception +4, Stealth +6"'),
    vulnerabilities: field('Damage vulnerabilities, e.g. "fire"'),
    resistances: field('Damage resistances, separated by semicolons'),
    immunities: field('Damage immunities, separated by semicolons'),
    conditionImmunities: field('e.g. "charmed, frightened"'),
    senses: field('e.g. "darkvision 60 ft., passive Perception 12"'),
    languages: field('e.g. "Common, Goblin" or "—"'),
    cr: crSchema.optional().describe('Challenge rating'),
    traits: field(`Special traits (not spells: use spellcasting). ${entriesHelp}`),
    actions: field(`Actions (not spells: use spellcasting). ${entriesHelp}`),
    bonusActions: field(`Bonus actions. ${entriesHelp}`),
    reactions: field(`Reactions. ${entriesHelp}`),
    legendary: field(`Legendary actions: an optional intro paragraph, then entries. ${entriesHelp}`),
    description: field('Lore or description'),
  })
  .describe('Stat block fields, as in the app’s editor')

const spellFields = z
  .object({
    name: field('Name'),
    level: z.number().int().min(0).max(9).optional().describe('0 for a cantrip'),
    school: field(`Usually one of: ${SCHOOLS.join(', ')}`),
    castingTime: field('e.g. "1 action", "1 bonus action", "1 minute"'),
    ritual: z.boolean().optional(),
    range: field('e.g. "60 feet", "Self (15-foot cone)", "Touch"'),
    components: field('e.g. "V, S, M"'),
    material: field('Material components'),
    duration: field('e.g. "Instantaneous", "Up to 1 minute"'),
    concentration: z.boolean().optional(),
    classes: field('e.g. "Wizard, Sorcerer"'),
    description: field('The spell’s text; paragraphs separated by blank lines'),
    higherLevel: field('“At higher levels” text'),
  })
  .describe('Spell fields, as in the app’s editor')

const itemFields = z
  .object({
    name: field('Name'),
    kind: z.enum(['magic', 'gear', 'trinket']).optional(),
    category: z.enum(ITEM_CATEGORIES).optional().describe('Magic items only'),
    type: field('e.g. "Weapon (any sword)", "Wondrous item"'),
    rarity: z.enum(ITEM_RARITIES).optional().describe('Magic items only'),
    attunement: z.boolean().optional(),
    attunementNote: field('e.g. "by a wizard"'),
    valueGp: z.number().min(0).optional().describe('Value in gp'),
    desc: field('Description (Markdown)'),
  })
  .describe('Item fields, as in the app’s editor')

const ABILITY_NAMES = ['Intelligence', 'Wisdom', 'Charisma']

const spellcastingSchema = z
  .object({
    innate: z.boolean().optional().describe('Innate spellcasting (e.g. "At will", "3/day each") rather than a spellcaster with spell slots. Default false'),
    casterLevel: z.number().int().min(1).max(20).optional().describe('Spellcaster level, for slot-based casters, e.g. 11'),
    ability: z.enum(ABILITY_NAMES),
    saveDc: z.number().int().min(1).max(40).describe('Spell save DC'),
    attackBonus: z.number().int().min(-5).max(30).optional().describe('Spell attack bonus, e.g. 7 for +7'),
    casterClass: z.string().optional().describe('Class whose spell list it uses, e.g. "wizard" (slot-based casters)'),
    note: z.string().optional().describe('Anything else for the intro, e.g. "requiring no material components"'),
    groups: z
      .array(
        z.object({
          label: z.string().min(1).describe('e.g. "Cantrips (at will)", "1st level (4 slots)", "At will", "3/day each", "1/day each"'),
          spells: z.array(z.string().min(1)).min(1).describe('Exact spell names from search_spells (SRD or homebrew); add a new spell with save_spell first'),
        }),
      )
      .min(1),
  })
  .describe(
    'The creature’s spells. ALWAYS give spells here, never in traits or actions: this writes the standard Spellcasting (or Innate Spellcasting) trait, replacing any existing one, so the app links each spell to its details. Every spell must exist (search_spells).',
  )

/** Writes the Spellcasting trait from structured input, checking every spell exists. */
async function spellcastingEntry(library, sc, monsterName) {
  const known = new Map((await spellList(library)).map((s) => [s.name.toLowerCase(), s.name]))
  const unknown = sc.groups.flatMap((g) => g.spells).filter((n) => !known.has(n.trim().toLowerCase()))
  if (unknown.length) throw new ToolError(`Unknown spell${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Use search_spells for the exact name, or save_spell to add a homebrew one first.`)
  const who = `The ${(monsterName || 'creature').toLowerCase()}`
  const stats = `spell save DC ${sc.saveDc}${sc.attackBonus !== undefined ? `, ${sc.attackBonus >= 0 ? '+' : ''}${sc.attackBonus} to hit with spell attacks` : ''}`
  const intro = sc.innate
    ? `${who}'s innate spellcasting ability is ${sc.ability} (${stats}). It can innately cast the following spells${sc.note ? `, ${sc.note}` : ''}:`
    : `${who} is ${sc.casterLevel ? `a${[8, 11, 18].includes(sc.casterLevel) ? 'n' : ''} ${sc.casterLevel}${['th', 'st', 'nd', 'rd'][sc.casterLevel % 10 > 3 || [11, 12, 13].includes(sc.casterLevel) ? 0 : sc.casterLevel % 10]}-level spellcaster` : 'a spellcaster'}. Its spellcasting ability is ${sc.ability} (${stats}). It has the following ${sc.casterClass ? `${sc.casterClass.toLowerCase()} ` : ''}spells prepared${sc.note ? ` (${sc.note})` : ''}:`
  const lines = sc.groups.map((g) => `${sc.innate ? '' : '- '}${g.label.replace(/:\s*$/, '')}: ${g.spells.map((n) => known.get(n.trim().toLowerCase()).toLowerCase()).join(', ')}`)
  return { name: sc.innate ? 'Innate Spellcasting' : 'Spellcasting', desc: `${intro}\n\n${lines.join('\n')}` }
}

/** Merges pasted-text results and fields into an editor form (strings, as the app's inputs give). */
function buildForm(base, parsed, fields = {}) {
  const form = { ...base, ...(parsed?.form || {}) }
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) form[key] = typeof value === 'number' ? String(value) : value
  return form
}

/** Adds an entry to a library list, or replaces the one with the same key. */
const upsert = (list, entry, key) => (list.some((x) => x[key] === entry[key]) ? list.map((x) => (x[key] === entry[key] ? entry : x)) : [...list, entry])

export default function register({ tool, library, changeLibrary }) {
  tool(
    'list_homebrew',
    {
      title: 'List homebrew',
      description: 'The DM’s homebrew stat blocks, spells and items. They’re shared by all of the DM’s campaigns. Read one in full with get_stat_block, get_spell or get_item.',
      inputSchema: z.object({ kind: z.enum(['statBlocks', 'spells', 'items']).optional().describe('Default: all three') }),
    },
    async ({ kind }) => {
      const l = await library()
      return {
        ...(!kind || kind === 'statBlocks' ? { statBlocks: l.monsters.map((m) => monsterRow(toMonsterSummary(m))) } : {}),
        ...(!kind || kind === 'spells' ? { spells: l.spells.map((s) => spellRow(toSpellSummary(s))) } : {}),
        ...(!kind || kind === 'items' ? { items: l.items.map((i) => itemRow({ ...i, id: `custom:${i.id}`, custom: true })) } : {}),
      }
    },
  )

  tool(
    'save_stat_block',
    {
      write: true,
      title: 'Save a homebrew stat block',
      description:
        'Adds a homebrew stat block to the DM’s library (usable in every campaign), or edits one given its index. Give pasted stat block text (read by the app’s parser, 2014 or 2024 layout), fields, or both: fields override the text. When editing, fields left out stay as they are. To give it spells, use spellcasting (never traits or actions), so each spell links to its details in the app. Returns any parser warnings: check them.',
      inputSchema: z.object({
        index: z.string().optional().describe('A homebrew "hb-…" index to edit'),
        text: z.string().optional().describe('A whole stat block as copied from a page or PDF'),
        fields: statBlockFields.optional(),
        spellcasting: spellcastingSchema.optional(),
      }),
    },
    async ({ index, text, fields, spellcasting }) => {
      if (!index && !text && !fields?.name) throw new ToolError('Give the stat block’s text, or fields with at least a name.')
      const lib = spellcasting ? await library() : null
      const { result } = await changeLibrary(async (l) => {
        const existing = index ? l.monsters.find((m) => m.index === index) : null
        if (index && !existing) throw new ToolError(`No homebrew stat block “${index}”. Use list_homebrew.`)
        const parsed = text ? parseStatBlock(text) : null
        let monster = formToMonster(buildForm(existing ? monsterToForm(existing) : EMPTY_FORM, parsed, fields), existing)
        if (spellcasting) {
          const entry = await spellcastingEntry(lib, spellcasting, monster.name)
          const rest = (monster.special_abilities || []).filter((e) => !/spellcasting/i.test(e.name))
          monster = { ...monster, special_abilities: [...rest, entry] }
        }
        return {
          library: { ...l, monsters: upsert(l.monsters, monster, 'index') },
          result: { saved: monsterRow(toMonsterSummary(monster)), ...(parsed?.warnings.length ? { warnings: parsed.warnings } : {}) },
        }
      })
      return result
    },
  )

  tool(
    'save_spell',
    {
      write: true,
      title: 'Save a homebrew spell',
      description:
        'Adds a homebrew spell to the DM’s library (usable in every campaign), or edits one given its index. Give pasted spell text, fields, or both: fields override the text. When editing, fields left out stay as they are. Returns any parser warnings.',
      inputSchema: z.object({
        index: z.string().optional().describe('A homebrew "hb-…" index to edit'),
        text: z.string().optional().describe('A whole spell as copied from a page or PDF'),
        fields: spellFields.optional(),
      }),
    },
    async ({ index, text, fields }) => {
      if (!index && !text && !fields?.name) throw new ToolError('Give the spell’s text, or fields with at least a name.')
      const level = fields?.level === undefined ? undefined : LEVEL_NAMES[fields.level]
      const { result } = await changeLibrary((l) => {
        const existing = index ? l.spells.find((s) => s.index === index) : null
        if (index && !existing) throw new ToolError(`No homebrew spell “${index}”. Use list_homebrew.`)
        const parsed = text ? parseSpell(text) : null
        const spell = formToSpell(buildForm(existing ? spellToForm(existing) : EMPTY_SPELL_FORM, parsed, { ...fields, level }), existing)
        return {
          library: { ...l, spells: upsert(l.spells, spell, 'index') },
          result: { saved: spellRow(toSpellSummary(spell)), ...(parsed?.warnings.length ? { warnings: parsed.warnings } : {}) },
        }
      })
      return result
    },
  )

  tool(
    'save_item',
    {
      write: true,
      title: 'Save a homebrew item',
      description:
        'Adds a homebrew item to the DM’s library (usable in every campaign; the loot generator can roll it), or edits one given its id. Give pasted item text, fields, or both: fields override the text. When editing, fields left out stay as they are.',
      inputSchema: z.object({
        itemId: z.string().optional().describe('A homebrew item id ("custom:…") to edit'),
        text: z.string().optional().describe('A whole item as copied from a page or PDF'),
        fields: itemFields.optional(),
      }),
    },
    async ({ itemId, text, fields }) => {
      if (!itemId && !text && !fields?.name) throw new ToolError('Give the item’s text, or fields with at least a name.')
      const customId = itemId?.replace(/^custom:/, '')
      const { result } = await changeLibrary((l) => {
        const existing = customId ? l.items.find((i) => i.id === customId) : null
        if (customId && !existing) throw new ToolError(`No homebrew item “${itemId}”. Use list_homebrew.`)
        const parsed = text ? parseItem(text) : null
        const item = formToItem(buildForm(existing ? itemToForm(existing) : EMPTY_ITEM_FORM, parsed, fields), existing)
        // New items go first, as in the app's editor.
        const items = existing ? l.items.map((x) => (x.id === item.id ? item : x)) : [item, ...l.items]
        return {
          library: { ...l, items },
          result: { saved: itemRow({ ...item, id: `custom:${item.id}`, custom: true }), ...(parsed?.warnings.length ? { warnings: parsed.warnings } : {}) },
        }
      })
      return result
    },
  )

  tool(
    'delete_homebrew',
    {
      write: true,
      destructive: true,
      title: 'Delete homebrew',
      description:
        'Deletes a homebrew stat block, spell or item from the DM’s library, so it’s gone from every campaign. Loot piles keep their copies of items. Confirm with the DM first.',
      inputSchema: z.object({ id: z.string().describe('The stat block or spell index ("hb-…"), or the item id ("custom:…")') }),
    },
    async ({ id: target }) => {
      const { result } = await changeLibrary((l) => {
        const monster = l.monsters.find((m) => m.index === target)
        if (monster) return { library: { ...l, monsters: l.monsters.filter((m) => m !== monster) }, result: { deleted: monster.name } }
        const spell = l.spells.find((s) => s.index === target)
        if (spell) return { library: { ...l, spells: l.spells.filter((s) => s !== spell) }, result: { deleted: spell.name } }
        const item = l.items.find((i) => i.id === target.replace(/^custom:/, ''))
        if (item) return { library: { ...l, items: l.items.filter((i) => i !== item) }, result: { deleted: item.name } }
        throw new ToolError(`No homebrew with id “${target}”. Use list_homebrew.`)
      })
      return result
    },
  )
}
