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
