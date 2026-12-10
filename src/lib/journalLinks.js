/**
 * Links a journal entry to the thing it's about, as a details-panel target.
 * New entries store ids (npcId, pileId, encounterId, defeated); older entries
 * fall back to matching by name. Returns null when there's nothing to open
 * (session markers, rests, notes, or things that have since been deleted).
 */
export function journalTarget(entry, campaign) {
  switch (entry.type) {
    case 'npc': {
      const npc = campaign.npcs.find((n) => n.id === entry.npcId) || campaign.npcs.find((n) => entry.title === `Met ${n.name}`)
      return npc ? { type: 'npc', id: npc.id, name: npc.name } : null
    }
    case 'loot': {
      const piles = campaign.loot.piles
      const pile = piles.find((p) => p.id === entry.pileId) || piles.find((p) => entry.title === `Treasure found: ${p.name}`)
      return pile ? { type: 'pile', id: pile.id, name: pile.name } : null
    }
    case 'combat': {
      if (entry.defeated?.length) return { type: 'combat', entry, name: entry.title }
      const encounter =
        campaign.encounters.find((e) => e.id === entry.encounterId) ||
        campaign.encounters.find((e) => entry.title === `Encounter: ${e.name}`)
      return encounter ? { type: 'encounter', id: encounter.id, name: encounter.name } : null
    }
    case 'faction': {
      const faction = (campaign.factions || []).find((f) => f.id === entry.factionId)
      return faction ? { type: 'faction', id: faction.id, name: faction.name } : null
    }
    case 'travel': {
      const place = campaign.locations?.places.find((p) => p.id === entry.locationId)
      return place ? { type: 'location', id: place.id, name: place.name } : null
    }
    default:
      return null
  }
}
