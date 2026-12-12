/** Loot piles and the treasure generator (the Loot page). Homebrew items are in tools/homebrew.js. */
import { z } from 'zod'
import { getItemList } from '../../../src/lib/api'
import { withLootAwarded } from '../../../src/lib/campaignOps'
import { assignScrollSpells, COINS, DEFAULT_RARITY_WEIGHTS, generateLoot, scrollLevel, toPileItem } from '../../../src/lib/loot'
import { TIER_LABELS } from '../../../src/lib/rules'
import { uid } from '../../../src/lib/util'
import { itemList, spellList } from '../../domain/compendium'
import { dmLootMove } from '../../domain/partyLoot'
import { addCoins, coinsText, hasCoins, itemText, pileItemEntry, takeCoins } from '../../../src/lib/partyLoot'
import { getTreasureTables } from '../../domain/tables'
import { campaignId, pileSummary, ToolError } from '../shared'

const coinsSchema = z.object(Object.fromEntries(COINS.map((c) => [c, z.number().int().min(0).optional()]))).describe('Coins by type: cp, sp, ep, gp, pp')

const pileItemSchema = z.object({
  itemId: z.string().optional().describe('From search_items, e.g. "magic:bag-of-holding", "gear:longsword", "custom:…"'),
  name: z.string().optional().describe('For anything not in search_items (a letter, a key, a named gem): just a name'),
  quantity: z.number().int().min(1).optional(),
  valueGp: z.number().min(0).optional().describe('Value each, in gp (for named things, or to override)'),
  spellIndex: z.string().optional().describe('For a spell scroll: the spell it holds (search_spells); otherwise one of its level is picked'),
})

const emptyCoins = () => ({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 })

/** Pile entries for the tool's item inputs (SRD, homebrew, or just a name), checked against the lists. */
async function buildPileItems(library, inputs) {
  if (!inputs.length) return []
  const items = await itemList(library)
  const spells = inputs.some((i) => i.spellIndex) ? await spellList(library) : []
  return inputs.map((input) => {
    let entry
    if (input.itemId) {
      const item = items.find((i) => i.id === input.itemId)
      if (!item) throw new ToolError(`No item “${input.itemId}”. Use search_items to find its id, or give just a name.`)
      entry = toPileItem(item)
    } else if (input.name?.trim()) {
      entry = { id: uid(), kind: 'gear', name: input.name.trim(), rarity: null, category: null, valueGp: null, ref: null, customId: null, attunement: false, quantity: 1, locked: false }
    } else throw new ToolError('Each item needs an itemId or a name.')
    if (input.quantity) entry.quantity = input.quantity
    if (input.valueGp !== undefined) entry.valueGp = input.valueGp
    if (input.spellIndex) {
      const level = scrollLevel(entry)
      if (level === null) throw new ToolError(`${entry.name} isn’t a spell scroll, so it can’t hold a spell.`)
      const spell = spells.find((s) => s.index === input.spellIndex)
      if (!spell) throw new ToolError(`No spell “${input.spellIndex}”. Use search_spells.`)
      if (spell.level !== level) throw new ToolError(`${spell.name} is level ${spell.level}; ${entry.name} holds level ${level} spells.`)
      entry.spell = { index: spell.index, name: spell.name, level: spell.level }
    }
    return entry
  })
}

/** Party loot as the AI sees it. */
const partyLootView = (loot) => ({
  coins: loot.coins,
  items: loot.items.map((i) => ({ id: i.id, name: i.name, count: i.count, ...(i.rarity && { rarity: i.rarity }), ...(i.source === 'own' && { note: 'written in by name' }) })),
  recent: loot.log.slice(0, 15).map((l) => l.text),
})

export default function register({ tool, read, change, env, origin, library, db, userId }) {
  const findPile = (c, pileId) => {
    const pile = c.loot.piles.find((p) => p.id === pileId)
    if (!pile) throw new ToolError(`No saved loot pile with id “${pileId}”. Use list_loot_piles.`)
    return pile
  }
  const savePile = (c, pile) => {
    const exists = c.loot.piles.some((p) => p.id === pile.id)
    return { ...c, loot: { ...c.loot, piles: exists ? c.loot.piles.map((p) => (p.id === pile.id ? pile : p)) : [pile, ...c.loot.piles] } }
  }

  tool(
    'list_loot_piles',
    {
      title: 'List loot',
      description: 'Saved loot piles (newest first) with coins, items and value, and whether they’ve been awarded. Also the unsaved pile open on the Loot page, if any.',
      inputSchema: z.object({ campaignId, includeAwarded: z.boolean().optional().describe('Default true') }),
    },
    async ({ campaignId: id, includeAwarded = true }) => {
      const c = await read(id)
      const draft = c.loot.draft && (c.loot.draft.items.length || COINS.some((k) => c.loot.draft.coins[k])) ? pileSummary(c.loot.draft) : null
      return { piles: c.loot.piles.filter((p) => includeAwarded || !p.awardedAt).map(pileSummary), openOnLootPage: draft ? { ...draft, note: 'Not saved yet; the DM is working on it in the app.' } : null }
    },
  )

  tool(
    'generate_loot',
    {
      write: true,
      title: 'Roll treasure',
      description:
        'Rolls treasure from the DMG-style tables, as the Loot page does, using the campaign’s generator settings (rarity weights, item categories, whether to include homebrew items, coin types) unless overridden, and saves it as a loot pile. Spell scrolls get a spell of their level. Awarding it is a separate step (award_loot_pile).',
      inputSchema: z.object({
        campaignId,
        name: z.string().min(1).describe('e.g. "Goblin camp hoard"'),
        mode: z.enum(['individual', 'hoard']).describe('Individual: coins carried by each creature. Hoard: a treasure trove'),
        tier: z.number().int().min(0).max(3).describe(`Challenge tier: ${TIER_LABELS.map((l, i) => `${i} = ${l}`).join(', ')}`),
        creatures: z.number().int().min(1).max(100).optional().describe('Individual mode: how many creatures carried coins'),
        includeCoins: z.boolean().optional(),
        includeValuables: z.boolean().optional().describe('Hoard mode: gems and art objects'),
        includeMagic: z.boolean().optional(),
        magicItems: z.number().int().min(0).max(20).optional().describe('Exact number of magic items (default: the tables decide)'),
        mundaneItems: z.number().int().min(0).max(20).optional(),
        trinkets: z.number().int().min(0).max(20).optional(),
      }),
    },
    async ({ campaignId: id, name, mode, tier, creatures, includeCoins, includeValuables, includeMagic, magicItems, mundaneItems, trinkets }) => {
      const [campaign, homebrew] = await Promise.all([read(id), library()])
      const [items, tables, spells] = await Promise.all([getItemList(), getTreasureTables(env, origin), spellList(homebrew)])
      const saved = campaign.loot.config
      const overrides = Object.fromEntries(
        Object.entries({ includeCoins, includeValuables, includeMagic, creatures, mundaneCount: mundaneItems, trinketCount: trinkets }).filter(([, v]) => v !== undefined),
      )
      const config = {
        ...saved,
        ...overrides,
        mode,
        tier,
        rarityWeights: tier === saved.tier ? saved.rarityWeights : { ...DEFAULT_RARITY_WEIGHTS[tier] },
        magicCount: magicItems ?? 'auto',
        enabledCoins: campaign.settings.coins?.length ? campaign.settings.coins : COINS,
      }
      const rolled = generateLoot(config, items, tables, homebrew.items, null)
      const pile = { id: uid(), name: name.trim(), coins: rolled.coins, items: assignScrollSpells(rolled.items, spells), createdAt: Date.now(), savedAt: Date.now() }
      await change(id, (c) => savePile(c, pile))
      return pileSummary(pile)
    },
  )

  tool(
    'create_loot_pile',
    {
      write: true,
      title: 'Make a loot pile',
      description: 'Saves a loot pile the DM describes: coins and items (SRD or homebrew by id, or anything else by name).',
      inputSchema: z.object({ campaignId, name: z.string().min(1), coins: coinsSchema.optional(), items: z.array(pileItemSchema).optional() }),
    },
    async ({ campaignId: id, name, coins = {}, items = [] }) => {
      const homebrew = await library()
      const entries = assignScrollSpells(await buildPileItems(homebrew, items), await spellList(homebrew))
      const pile = { id: uid(), name: name.trim(), coins: { ...emptyCoins(), ...coins }, items: entries, createdAt: Date.now(), savedAt: Date.now() }
      await change(id, (c) => savePile(c, pile))
      return pileSummary(pile)
    },
  )

  tool(
    'update_loot_pile',
    {
      write: true,
      title: 'Edit a loot pile',
      description: 'Renames a saved pile, sets coin amounts (only the coin types given change), adds or removes items, or changes quantities. Leave out what should stay the same.',
      inputSchema: z.object({
        campaignId,
        pileId: z.string(),
        name: z.string().min(1).optional(),
        coins: coinsSchema.optional(),
        addItems: z.array(pileItemSchema).optional(),
        removeItemIds: z.array(z.string()).optional().describe('Pile item ids (the "id" of each item in the pile)'),
        quantities: z.array(z.object({ id: z.string().describe('Pile item id'), quantity: z.number().int().min(1) })).optional(),
      }),
    },
    async ({ campaignId: id, pileId, name, coins, addItems = [], removeItemIds = [], quantities = [] }) => {
      const homebrew = await library()
      const added = assignScrollSpells(await buildPileItems(homebrew, addItems), addItems.length ? await spellList(homebrew) : [])
      const { result } = await change(id, (c) => {
        const pile = findPile(c, pileId)
        const unknown = [...removeItemIds, ...quantities.map((q) => q.id)].filter((iid) => !pile.items.some((i) => i.id === iid))
        if (unknown.length) throw new ToolError(`No item ${unknown.join(', ')} in “${pile.name}”. Use list_loot_piles for item ids.`)
        const items = [...pile.items, ...added]
          .filter((i) => !removeItemIds.includes(i.id))
          .map((i) => {
            const q = quantities.find((x) => x.id === i.id)
            return q ? { ...i, quantity: q.quantity } : i
          })
        const updated = { ...pile, ...(name ? { name: name.trim() } : {}), coins: { ...pile.coins, ...coins }, items, savedAt: Date.now() }
        return { campaign: savePile(c, updated), result: pileSummary(updated) }
      })
      return result
    },
  )

  tool(
    'delete_loot_pile',
    {
      write: true,
      destructive: true,
      title: 'Delete a loot pile',
      description: 'Deletes a saved loot pile (its journal entry, if awarded, stays). Confirm with the DM first.',
      inputSchema: z.object({ campaignId, pileId: z.string() }),
    },
    async ({ campaignId: id, pileId }) => {
      const { result } = await change(id, (c) => ({
        campaign: { ...c, loot: { ...c.loot, piles: c.loot.piles.filter((p) => p.id !== pileId) } },
        result: { deleted: findPile(c, pileId).name },
      }))
      return result
    },
  )

  /** Players' characters in the campaign (linked party members), for handing loot out. */
  const linkedOf = (c) => c.party.filter((m) => m.tracking === 'linked' && m.characterId && m.active !== false)

  tool(
    'award_loot_pile',
    {
      write: true,
      title: 'Award loot',
      description:
        'Awards a saved pile, as the Loot page’s Award screen does: everything goes into the party loot (the shared pile players see and take from) unless handed straight to a player’s character with `give`. Writes “Treasure found” with its contents (and who got what) to the journal and marks the pile awarded. Characters: get_party_loot lists the players’ characters in the campaign.',
      inputSchema: z.object({
        campaignId,
        pileId: z.string(),
        give: z
          .array(
            z.object({
              characterId: z.string().describe('A player’s character in the campaign (get_party_loot)'),
              items: z.array(z.object({ pileItemId: z.string().describe('An item id in the pile (list_loot_piles)'), quantity: z.number().int().min(1).optional().describe('Default: the whole stack') })).optional(),
              coins: coinsSchema.optional(),
            }),
          )
          .optional()
          .describe('What goes straight onto players’ sheets; the rest goes into the party loot'),
      }),
    },
    async ({ campaignId: id, pileId, give = [] }) => {
      const c = await read(id)
      const pile = findPile(c, pileId)
      if (pile.awardedAt) throw new ToolError(`“${pile.name}” was already awarded.`)
      const members = linkedOf(c)
      const lib = await library()
      const list = await itemList(lib)
      // Split the pile: what each character gets, the rest to party loot.
      const left = new Map(pile.items.map((i) => [i.id, Number(i.quantity) || 1]))
      let coinsLeft = { ...emptyCoins(), ...pile.coins }
      const shares = give.map((g) => {
        const member = members.find((m) => m.characterId === g.characterId)
        if (!member) throw new ToolError(`No player’s character “${g.characterId}” in this campaign. Use get_party_loot for their ids.`)
        const items = (g.items || []).map(({ pileItemId, quantity }) => {
          const item = pile.items.find((i) => i.id === pileItemId)
          if (!item) throw new ToolError(`No item “${pileItemId}” in “${pile.name}”. Use list_loot_piles for item ids.`)
          const n = quantity ?? left.get(pileItemId)
          if (n > left.get(pileItemId)) throw new ToolError(`Only ${left.get(pileItemId)} ${item.name} left to give.`)
          left.set(pileItemId, left.get(pileItemId) - n)
          return pileItemEntry({ ...item, quantity: n }, list, lib.items)
        })
        const coins = { ...emptyCoins(), ...g.coins }
        try {
          coinsLeft = takeCoins(coinsLeft, coins)
        } catch {
          throw new ToolError(`The pile doesn’t have that many coins to give (${coinsText(addCoins(coinsLeft, {})) || 'none left'}).`)
        }
        return { characterId: g.characterId, name: member.name, coins, items }
      })
      const toParty = pile.items.filter((i) => left.get(i.id) > 0).map((i) => pileItemEntry({ ...i, quantity: left.get(i.id) }, list, lib.items))
      const { partyLoot } = await dmLootMove(db, userId, id, { action: 'award', name: pile.name, pile: { coins: coinsLeft, items: toParty }, shares })
      const line = (items, coins) => [coinsText(coins), ...items.map((e) => itemText(e))].filter(Boolean).join(', ')
      const handedOut = shares.filter((s) => s.items.length || hasCoins(s.coins)).map((s) => `${s.name}: ${line(s.items, s.coins)}`)
      if (handedOut.length && (toParty.length || hasCoins(coinsLeft))) handedOut.push(`Party loot: ${line(toParty, coinsLeft)}`)
      const { result } = await change(id, (fresh) => {
        const next = withLootAwarded(fresh, findPile(fresh, pileId), handedOut)
        return { campaign: next, result: pileSummary(findPile(next, pileId)) }
      })
      return { pile: result, handedOut, partyLoot: partyLootView(partyLoot) }
    },
  )

  tool(
    'get_party_loot',
    {
      title: 'Get party loot',
      description: 'The party loot: the shared pile of coins and items the players see and take from, its recent moves, and the players’ characters in the campaign (who loot can be given to).',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const c = await read(id)
      return { ...partyLootView(c.partyLoot), characters: linkedOf(c).map((m) => ({ characterId: m.characterId, name: m.name, player: m.playerName || '' })) }
    },
  )

  tool(
    'give_from_party_loot',
    {
      write: true,
      title: 'Give party loot to a player',
      description: 'Moves an item (or some of a stack) and/or coins from the party loot onto a player’s character sheet.',
      inputSchema: z.object({
        campaignId,
        characterId: z.string().describe('A player’s character in the campaign (get_party_loot)'),
        itemId: z.string().optional().describe('A party loot item id (get_party_loot)'),
        count: z.number().int().min(1).optional().describe('How many of the item; default all of it'),
        coins: coinsSchema.optional(),
      }),
    },
    async ({ campaignId: id, characterId, itemId, count, coins }) => {
      const { partyLoot } = await dmLootMove(db, userId, id, { action: 'give', characterId, itemId, count, coins })
      return partyLootView(partyLoot)
    },
  )

  tool(
    'remove_from_party_loot',
    {
      write: true,
      destructive: true,
      title: 'Remove party loot',
      description: 'Takes an item (or some of a stack) and/or coins out of the party loot without giving them to anyone (sold, lost, a mistake). Confirm with the DM first.',
      inputSchema: z.object({
        campaignId,
        itemId: z.string().optional().describe('A party loot item id (get_party_loot)'),
        count: z.number().int().min(1).optional(),
        coins: coinsSchema.optional(),
      }),
    },
    async ({ campaignId: id, itemId, count, coins }) => {
      const { partyLoot } = await dmLootMove(db, userId, id, { action: 'remove', itemId, count, coins })
      return partyLootView(partyLoot)
    },
  )
}
