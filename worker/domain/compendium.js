/**
 * The SRD (dnd5eapi.co, 2014 rules) plus the user's homebrew library, for the MCP tools.
 * `library` is { monsters, spells, items } from worker/domain/library.js.
 * Uses the app's own src/lib/api.js, so lists and shapes match what the app shows.
 * (Its localStorage cache is skipped in the Worker; the in-memory cache lasts for
 * the life of the isolate.)
 */
import {
  getConditions,
  getItemDetail,
  getItemList,
  getMonster,
  getMonsterList,
  getRule,
  getRuleTree,
  getSpell,
  getSpellList,
  toMonsterSummary,
  toSpellSummary,
} from '../../src/lib/api'
import { listedClasses, spellClassesOf, withListedClasses } from '../../src/lib/library'
import { DomainError } from './campaigns'

const notFound = (what) => new DomainError(what, 404)

/** SRD monsters plus homebrew stat blocks, as summaries (as useMonsterList does). */
export async function monsterList(library) {
  const srd = await getMonsterList()
  const homebrew = library.monsters.map(toMonsterSummary)
  return homebrew.length ? [...srd, ...homebrew].sort((a, b) => a.name.localeCompare(b.name)) : srd
}

/** The full stat block for an SRD index or a homebrew "hb-" index. */
export async function monsterDetail(library, index) {
  const homebrew = library.monsters.find((m) => m.index === index)
  if (homebrew) return homebrew
  try {
    return await getMonster(index)
  } catch {
    throw notFound(`No stat block “${index}”. Use search_stat_blocks to find its index.`)
  }
}

/** SRD spells plus homebrew spells, as summaries (as useSpellList does). */
export async function spellList(library) {
  const srd = await getSpellList()
  const homebrew = library.spells.map(toSpellSummary)
  // Classes from the library's spell lists (a homebrew class's own list, Tasha's-style additions) join each spell's.
  return withListedClasses(homebrew.length ? [...srd, ...homebrew].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)) : srd, library)
}

export async function spellDetail(library, index) {
  const withLists = (spell) => {
    const { expanded } = spellClassesOf(spell, listedClasses(library))
    return expanded.length ? { ...spell, expandedSpellLists: expanded } : spell
  }
  const homebrew = library.spells.find((s) => s.index === index)
  if (homebrew) return withLists(homebrew)
  try {
    return withLists(await getSpell(index))
  } catch {
    throw notFound(`No spell “${index}”. Use search_spells to find its index.`)
  }
}

/**
 * SRD items plus homebrew items. Ids: "magic:<index>", "gear:<index>",
 * or "custom:<id>" for homebrew (the same ids the app uses).
 */
export async function itemList(library) {
  const srd = await getItemList()
  const custom = library.items.map((c) => ({ ...c, id: `custom:${c.id}`, customId: c.id, source: 'custom', custom: true }))
  return [...srd, ...custom].sort((a, b) => a.name.localeCompare(b.name))
}

export async function findItem(library, id) {
  const item = (await itemList(library)).find((i) => i.id === id)
  if (!item) throw notFound(`No item “${id}”. Use search_items to find its id.`)
  return item
}

export async function itemDetail(library, id) {
  const item = await findItem(library, id)
  if (item.custom) return item
  return { ...(await getItemDetail(item)), id: item.id }
}

export const conditions = () => getConditions()

/** Rule sections whose name matches, flattened from the rule tree. */
export async function searchRules(query) {
  const tree = await getRuleTree()
  const q = query.trim().toLowerCase()
  const out = []
  const walk = (nodes, chapter) => {
    for (const n of nodes) {
      if (!q || n.name.toLowerCase().includes(q)) out.push({ index: n.index, name: n.name, chapter: chapter || null })
      walk(n.children || [], chapter || n.name)
    }
  }
  walk(tree, null)
  return out
}

export async function ruleDetail(index) {
  try {
    return await getRule(index)
  } catch {
    throw notFound(`No rule section “${index}”. Use search_rules to find it.`)
  }
}
