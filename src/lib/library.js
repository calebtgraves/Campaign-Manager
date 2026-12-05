/**
 * The DM's homebrew library, shared by the app (state/LibraryContext.jsx) and the
 * Worker (worker/domain/library.js): stat blocks, spells and items usable in every
 * campaign. Same shapes as before, when homebrew lived in each campaign:
 *   monsters: SRD-API-shaped stat blocks, index "hb-…"   (statblockParser)
 *   spells:   SRD-API-shaped spells, index "hb-…"        (spellParser)
 *   items:    homebrew items, { id, name, kind, … }      (itemParser)
 *
 * Campaigns still carry their old `homebrew` and `loot.customItems` fields. They're
 * only read to fill the library (once, and when a campaign is imported).
 */
export const LIBRARY_SECTIONS = ['monsters', 'spells', 'items']

export const emptyLibrary = () => ({ monsters: [], spells: [], items: [] })

/** The homebrew stored inside a campaign (pre-library saves, backups, imports). */
export function homebrewOf(campaign) {
  return {
    monsters: Array.isArray(campaign?.homebrew?.monsters) ? campaign.homebrew.monsters : [],
    spells: Array.isArray(campaign?.homebrew?.spells) ? campaign.homebrew.spells : [],
    items: Array.isArray(campaign?.loot?.customItems) ? campaign.loot.customItems : [],
  }
}

const keyOf = { monsters: (m) => m.index, spells: (s) => s.index, items: (i) => i.id }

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
