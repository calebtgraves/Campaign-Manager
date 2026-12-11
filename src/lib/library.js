/**
 * The DM's homebrew library, shared by the app (state/LibraryContext.jsx) and the
 * Worker (worker/domain/library.js): stat blocks, spells and items usable in every
 * campaign. Same shapes as before, when homebrew lived in each campaign:
 *   monsters: SRD-API-shaped stat blocks, index "hb-…"   (statblockParser)
 *   spells:   SRD-API-shaped spells, index "hb-…"        (spellParser)
 *   items:    homebrew items, { id, name, kind, … }      (itemParser)
 *   races, subraces, classes, subclasses, backgrounds, feats: homebrew character options,
 *     in the shape of public/data/character-srd.json, index "hb-…", with homebrew: true
 *     (lib/characterOptionForms.js). A subrace names its race (race: index) and a subclass
 *     its class (class: index), so they can extend SRD ones. Traits and features they add
 *     are carried with them (traitDefs, featureDefs) and indexed by indexRules.
 *
 * Campaigns still carry their old `homebrew` and `loot.customItems` fields. They're
 * only read to fill the library (once, and when a campaign is imported).
 */
/** Character option sections, as named in the rules data. */
export const CHARACTER_OPTION_SECTIONS = ['races', 'subraces', 'classes', 'subclasses', 'backgrounds', 'feats']

/**
 * spellLists: spells added to a class's list (Tasha's expanded lists, a DM's own), one entry
 * per class, SRD or homebrew: { index: 'list-<class>', class, className, spells: [{ index, name }] }.
 */
export const LIBRARY_SECTIONS = ['monsters', 'spells', 'items', ...CHARACTER_OPTION_SECTIONS, 'spellLists']

/**
 * The classes each spell joins through spell lists in the library: a homebrew class's own pasted
 * list, and additions to any class's list. Map(lowercase spell name -> [class names]).
 */
export function listedClasses(library) {
  const out = new Map()
  const add = (spells, className, expanded) => {
    for (const s of spells || []) {
      const key = String(s.name || '').toLowerCase()
      const have = out.get(key) || { classes: [], expanded: [] }
      if (!className || have.classes.includes(className)) continue
      out.set(key, { classes: [...have.classes, className], expanded: expanded ? [...have.expanded, className] : have.expanded })
    }
  }
  for (const k of library?.classes || []) add(k.spellList, k.name, false)
  for (const l of library?.spellLists || []) add(l.spells, l.className, true)
  // Homebrew classes have no official list, so their spells are never "expanded" for them.
  out.homebrewClasses = new Set((library?.classes || []).map((k) => k.name))
  return out
}

/**
 * One spell's classes: its own (names or { name }) plus those the library's spell lists add, and
 * `expanded`, the classes it's an expanded spell for (shown as "expanded" so it's clear): those
 * whose lists it was added to, and, for a homebrew spell, the non-homebrew classes it names.
 */
export function spellClassesOf(spell, listed) {
  const own = (spell.classes || []).map((c) => c.name || c)
  const extra = listed.get(String(spell.name || '').toLowerCase())
  const fromSpell = spell.homebrew ? own.filter((c) => !listed.homebrewClasses?.has(c)) : []
  if (!extra) return { classes: own, expanded: fromSpell }
  return { classes: [...own, ...extra.classes.filter((c) => !own.includes(c))], expanded: [...fromSpell, ...extra.expanded.filter((c) => !own.includes(c))] }
}

/** Spell summaries (classes as names) with the classes the library's spell lists add, and `expanded`. */
export function withListedClasses(spells, library) {
  const listed = listedClasses(library)
  if (!spells) return spells
  return spells.map((s) => {
    const { classes, expanded } = spellClassesOf(s, listed)
    return classes.length === (s.classes || []).length && !expanded.length ? s : { ...s, classes, expanded }
  })
}

export const emptyLibrary = () => Object.fromEntries(LIBRARY_SECTIONS.map((section) => [section, []]))

/** The homebrew stored inside a campaign (pre-library saves, backups, imports). */
export function homebrewOf(campaign) {
  return {
    monsters: Array.isArray(campaign?.homebrew?.monsters) ? campaign.homebrew.monsters : [],
    spells: Array.isArray(campaign?.homebrew?.spells) ? campaign.homebrew.spells : [],
    items: Array.isArray(campaign?.loot?.customItems) ? campaign.loot.customItems : [],
  }
}

const keyOf = { ...Object.fromEntries(LIBRARY_SECTIONS.map((section) => [section, (x) => x.index])), items: (i) => i.id }

/** Adds entries the library doesn't have yet (by index / id); existing ones win. Unchanged sections keep their arrays. */
export function mergeIntoLibrary(library, extra) {
  const next = { ...library }
  for (const section of LIBRARY_SECTIONS) {
    const have = new Set(library[section].map(keyOf[section]))
    const added = (extra[section] || []).filter((entry) => entry && keyOf[section](entry) && !have.has(keyOf[section](entry)) && have.add(keyOf[section](entry)))
    if (added.length) next[section] = [...library[section], ...added]
  }
  return next
}

/** A campaign as a self-contained backup: its own data plus the library's homebrew. */
export function withLibrary(campaign, library) {
  return { ...campaign, homebrew: { ...campaign.homebrew, monsters: library.monsters, spells: library.spells }, loot: { ...campaign.loot, customItems: library.items } }
}

/**
 * Homebrew a DM shares with their players: campaign setting `shareHomebrew`, one switch per group.
 * Each group shares these library sections. Stat blocks stay private unless switched on.
 */
export const SHARE_GROUPS = [
  { key: 'races', label: 'Races & subraces', sections: ['races', 'subraces'] },
  { key: 'classes', label: 'Classes & subclasses', sections: ['classes', 'subclasses'] },
  { key: 'backgrounds', label: 'Backgrounds', sections: ['backgrounds'] },
  { key: 'feats', label: 'Feats', sections: ['feats'] },
  { key: 'spells', label: 'Spells & expanded spell lists', sections: ['spells', 'spellLists'] },
  { key: 'items', label: 'Items', sections: ['items'] },
  { key: 'monsters', label: 'Stat blocks', sections: ['monsters'] },
]
export const SHARE_DEFAULTS = Object.fromEntries(SHARE_GROUPS.map((g) => [g.key, g.key !== 'monsters']))

/** The library sections a campaign's settings share with its players. */
export const sharedSections = (settings) => {
  const share = { ...SHARE_DEFAULTS, ...(settings?.shareHomebrew || {}) }
  return SHARE_GROUPS.filter((g) => share[g.key]).flatMap((g) => g.sections)
}

/**
 * The library a player sees: their own plus homebrew shared by their DMs (each shared entry
 * carries `shared: { campaignId, campaign, dm }`). Their own entries win on the same index / id.
 */
export function withSharedHomebrew(library, shared) {
  if (!shared) return library
  const next = { ...library }
  for (const section of LIBRARY_SECTIONS) {
    const extra = shared[section]
    if (!extra?.length) continue
    // Spell list additions all apply (the player's own and each DM's), so they never hide each other.
    if (section === 'spellLists') {
      next[section] = [...library[section], ...extra.map((l) => ({ ...l, index: `shared:${l.shared?.campaignId}:${l.index}` }))]
      continue
    }
    const have = new Set(library[section].map(keyOf[section]))
    const added = extra.filter((entry) => !have.has(keyOf[section](entry)))
    if (added.length) next[section] = [...library[section], ...added]
  }
  return next
}

/** An entry without its `shared` tag, for copying into a library or a file. */
export const unshared = (entry) => {
  if (!entry?.shared) return entry
  const { shared: _shared, ...rest } = entry
  return rest
}

/* ---------- players' homebrew, reviewed by the DM ---------- */

/** Library sections a character can use (stat blocks aren't on a sheet), so the ones a DM reviews. */
export const REVIEW_SECTIONS = LIBRARY_SECTIONS.filter((section) => section !== 'monsters')

/** An entry's key in its section: items by id, everything else by index. */
export const entryKey = (section, entry) => (entry ? keyOf[section]?.(entry) : undefined)

/**
 * A short fingerprint of an entry's content (FNV-1a of its JSON, without the shared tag), so an
 * approval or a decline is for one version of it: editing it afterwards asks the DM again.
 */
export function hashEntry(entry) {
  const text = JSON.stringify(unshared(entry))
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

/** What each section's entries are called, for review lists: [one, many]. */
export const SECTION_NOUNS = {
  races: ['race', 'races'],
  subraces: ['subrace', 'subraces'],
  classes: ['class', 'classes'],
  subclasses: ['subclass', 'subclasses'],
  backgrounds: ['background', 'backgrounds'],
  feats: ['feat', 'feats'],
  spells: ['spell', 'spells'],
  spellLists: ['spell list addition', 'spell list additions'],
  items: ['item', 'items'],
  monsters: ['stat block', 'stat blocks'],
}
