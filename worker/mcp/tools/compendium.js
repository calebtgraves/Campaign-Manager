/**
 * Look-ups (the Stat Blocks, Items and Reference pages): the 2014 SRD plus the
 * DM's homebrew library. Also the dice roller.
 */
import { z } from 'zod'
import { RARITY_ORDER } from '../../../src/lib/api'
import { roll } from '../../../src/lib/dice'
import { SCHOOLS } from '../../../src/lib/spellParser'
import { crNumber } from '../../../src/lib/statblockParser'
import { conditions, itemDetail, itemList, monsterDetail, monsterList, ruleDetail, searchRules, spellDetail, spellList, stem } from '../../domain/compendium'
import { clean, CREATURE_TYPES, crSchema, itemRow, monsterRow, SIZES, spellRow, ToolError } from '../shared'

const limit = z.number().int().min(1).max(100).optional().describe('Most results (default 25)')

/**
 * Whether a name fits a search: the text as typed, or every word of it (by stem, any order),
 * so "light crossbow" finds "Crossbow, light" and "healing potions" finds "Potion of Healing".
 */
const matches = (text, q) => {
  if (!q || !q.trim()) return true
  const name = String(text || '').toLowerCase()
  if (name.includes(q.trim().toLowerCase())) return true
  const words = q.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean).map(stem)
  return words.length > 0 && words.every((w) => name.includes(w))
}
/** Categories match loosely: "weapons" finds "Weapon", "wondrous" finds "Wondrous Items". */
const sameCategory = (have, want) => {
  const a = String(have || '').toLowerCase()
  const b = stem(want.trim().toLowerCase())
  return a.startsWith(b) || stem(a) === b
}

/** Paged results: the first `limit` rows and how many matched in all. */
const page = (rows, max = 25) => ({ total: rows.length, results: rows.slice(0, max), ...(rows.length > max ? { more: `${rows.length - max} more; narrow the search` } : {}) })

export default function register({ tool, library }) {
  tool(
    'search_stat_blocks',
    {
      title: 'Search stat blocks',
      description: 'Finds creatures in the SRD and the DM’s homebrew by name, type, size or challenge rating. Returns indexes for get_stat_block, encounters and combat.',
      inputSchema: z.object({
        query: z.string().optional().describe('Part of the name'),
        type: z.enum(CREATURE_TYPES).optional(),
        size: z.enum(SIZES).optional(),
        minCr: crSchema.optional(),
        maxCr: crSchema.optional(),
        homebrewOnly: z.boolean().optional(),
        limit,
      }),
    },
    async ({ query, type, size, minCr, maxCr, homebrewOnly, limit: max }) => {
      const list = await monsterList(await library())
      const lo = minCr === undefined ? -Infinity : crNumber(String(minCr))
      const hi = maxCr === undefined ? Infinity : crNumber(String(maxCr))
      const rows = list.filter(
        (m) =>
          matches(m.name, query) &&
          (!type || m.type?.toLowerCase() === type) &&
          (!size || m.size === size) &&
          m.cr >= lo &&
          m.cr <= hi &&
          (!homebrewOnly || m.homebrew),
      )
      return page(rows.map(monsterRow), max)
    },
  )

  tool(
    'get_stat_block',
    { title: 'Read a stat block', description: 'A creature’s full stat block.', inputSchema: z.object({ index: z.string() }) },
    async ({ index }) => clean(await monsterDetail(await library(), index)),
  )

  tool(
    'search_spells',
    {
      title: 'Search spells',
      description: 'Finds spells in the SRD and the DM’s homebrew by name, level, class or school.',
      inputSchema: z.object({
        query: z.string().optional().describe('Part of the name'),
        level: z.number().int().min(0).max(9).optional().describe('0 for cantrips'),
        className: z.string().optional().describe('A class name, e.g. "Wizard", "Cleric", "Paladin"'),
        school: z.enum(SCHOOLS).optional(),
        concentration: z.boolean().optional(),
        ritual: z.boolean().optional(),
        limit,
      }),
    },
    async ({ query, level, className, school, concentration, ritual, limit: max }) => {
      const list = await spellList(await library())
      const rows = list.filter(
        (s) =>
          matches(s.name, query) &&
          (level === undefined || s.level === level) &&
          (!className || s.classes.some((c) => c.toLowerCase() === className.trim().toLowerCase())) &&
          (!school || s.school === school) &&
          (concentration === undefined || !!s.concentration === concentration) &&
          (ritual === undefined || !!s.ritual === ritual),
      )
      return page(rows.map(spellRow), max)
    },
  )

  tool(
    'get_spell',
    { title: 'Read a spell', description: 'A spell’s full text.', inputSchema: z.object({ index: z.string() }) },
    async ({ index }) => clean(await spellDetail(await library(), index)),
  )

  tool(
    'search_items',
    {
      title: 'Search items',
      description: 'Finds equipment and magic items in the SRD and the DM’s homebrew items. Returns ids for get_item and loot piles.',
      inputSchema: z.object({
        query: z.string().optional().describe('Part of the name, or its words in any order ("light crossbow", "potion healing")'),
        source: z.enum(['magic', 'mundane', 'homebrew']).optional(),
        rarity: z.enum(RARITY_ORDER).optional(),
        category: z.string().optional().describe('An item category as search results show it, e.g. "Weapon", "Armor", "Potion", "Ring", "Wondrous Items", "Adventuring Gear"'),
        limit,
      }),
    },
    async ({ query, source, rarity, category, limit: max }) => {
      const list = await itemList(await library())
      const rows = list.filter(
        (i) =>
          matches(i.name, query) &&
          (!source || (source === 'homebrew' ? i.custom : i.source === source)) &&
          (!rarity || i.rarity === rarity) &&
          (!category || sameCategory(i.category, category)),
      )
      return page(rows.map(itemRow), max)
    },
  )

  tool(
    'get_item',
    { title: 'Read an item', description: 'An item’s full details.', inputSchema: z.object({ itemId: z.string().describe('From search_items') }) },
    async ({ itemId }) => clean(await itemDetail(await library(), itemId)),
  )

  tool('get_conditions', { title: 'Conditions', description: 'Every condition (blinded, charmed, …) with its rules text.' }, async () =>
    (await conditions()).map((c) => ({ index: c.index, name: c.name, rules: c.desc })),
  )

  tool(
    'search_rules',
    {
      title: 'Search the rules',
      description: 'Finds sections of the SRD rules (combat, spellcasting, equipment, adventuring, …) by name or by what their text covers ("grapple" finds the grappling rules inside Melee Attacks, with the heading and a snippet). Read one with get_rule.',
      inputSchema: z.object({ query: z.string().describe('e.g. "grapple", "cover", "resting"; empty lists every section') }),
    },
    async ({ query }) => searchRules(query),
  )

  tool('get_rule', { title: 'Read a rule', description: 'The text of a rules section.', inputSchema: z.object({ index: z.string().describe('From search_rules') }) }, async ({ index }) =>
    clean(await ruleDetail(index)),
  )

  tool(
    'roll_dice',
    {
      title: 'Roll dice',
      description: 'Rolls dice notation, e.g. "1d20+5", "8d6", "4d6kh3", "2d20kl1". The DM may prefer to roll physical dice; ask when it’s their roll.',
      inputSchema: z.object({ notation: z.string() }),
    },
    async ({ notation }) => {
      const result = roll(notation)
      if (!result) throw new ToolError(`“${notation}” isn’t dice notation I can read. Try something like "2d6+3".`)
      return { notation: result.expression, total: result.total, detail: result.detail }
    },
  )
}
