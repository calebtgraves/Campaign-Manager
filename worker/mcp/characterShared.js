/**
 * What the character and character-option tools share: the rules data (the SRD snapshot plus the
 * user's homebrew, and the homebrew their DMs share with them, as the app's player side sees it),
 * spell look-ups, and the fixed option lists.
 */
import { z } from 'zod'
import { ABILITIES } from '../../src/lib/character'
import { indexRules } from '../../src/lib/characterRules'
import { withSharedHomebrew } from '../../src/lib/library'
import { sharedHomebrew } from '../domain/library'
import { spellList } from '../domain/compendium'
import { loadTable } from '../domain/tables'
import { ToolError } from './shared'

export const abilitySchema = z.enum(ABILITIES).describe('str, dex, con, int, wis or cha')
export const SKILLS = ['acrobatics', 'animal-handling', 'arcana', 'athletics', 'deception', 'history', 'insight', 'intimidation', 'investigation', 'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion', 'sleight-of-hand', 'stealth', 'survival']
export const LANGUAGES = ['abyssal', 'celestial', 'common', 'deep-speech', 'draconic', 'dwarvish', 'elvish', 'giant', 'gnomish', 'goblin', 'halfling', 'infernal', 'orc', 'primordial', 'sylvan', 'undercommon']
export const skillSchema = z.enum(SKILLS)
export const languageSchema = z.enum(LANGUAGES)

export const OPTION_SECTIONS = ['races', 'subraces', 'classes', 'subclasses', 'backgrounds', 'feats']
export const optionKindSchema = z.enum(OPTION_SECTIONS)

/**
 * The library the player side sees: the user's own, plus what their DMs share (own entries win).
 * Returns { own, library, merge }; `own` is the only one tools write to, and merge(own) lays the
 * shared homebrew over a newer copy of it.
 */
export async function playerLibrary(ctx) {
  const own = await ctx.library()
  const { sections } = await sharedHomebrew(ctx.db, ctx.userId)
  const merge = (lib) => withSharedHomebrew(lib, sections)
  return { own, library: merge(own), merge }
}

export const characterSrd = (ctx) => loadTable(ctx.env, ctx.origin, 'character-srd.json')

/** The rules derive() reads (lib/characterRules.js indexRules), for a library. */
export async function rulesFor(ctx, library) {
  const srd = await characterSrd(ctx)
  const { races, subraces, classes, subclasses, backgrounds, feats } = library
  return indexRules(srd, { races, subraces, classes, subclasses, backgrounds, feats })
}

/** Spell summaries as the player side's spell list shows them, plus a finder by index or exact name. */
export async function spellsFor(library) {
  const list = await spellList(library)
  const byIndex = new Map(list.map((s) => [s.index, s]))
  const byName = new Map(list.map((s) => [s.name.toLowerCase(), s]))
  const find = (ref) => byIndex.get(ref) || byName.get(String(ref).trim().toLowerCase()) || null
  /** Like find, but a readable error for an unknown spell. */
  const need = (ref) => {
    const s = find(ref)
    if (!s) throw new ToolError(`No spell “${ref}”. Use search_spells for its index or exact name, or save_spell to add a homebrew one.`)
    return s
  }
  return { list, find, need }
}

/** Where an option comes from, for lists: SRD, the user's homebrew, or a DM's shared / approved homebrew. */
export const sourceOf = (entry) =>
  entry?.shared ? (entry.shared.from ? `approved homebrew (${entry.shared.campaign})` : `DM homebrew from ${entry.shared.dm || 'your DM'} (${entry.shared.campaign})`) : entry?.homebrew ? 'your homebrew' : 'SRD'

/** The details panel's rules text ({ name, subtitle, desc, facts, sections }) as plain data. */
export const textView = (t) => ({
  name: t.name,
  subtitle: t.subtitle,
  ...(t.facts?.length ? { facts: Object.fromEntries(t.facts) } : {}),
  ...(t.desc ? { text: t.desc } : {}),
  ...(t.sections?.length ? { sections: t.sections.map((s) => ({ name: s.name, ...(s.meta ? { meta: s.meta } : {}), text: s.desc })) } : {}),
})
