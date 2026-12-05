/** The combat tracker (the Combat page). */
import { z } from 'zod'
import { withCombat, withCombatEnded } from '../../../src/lib/campaignOps'
import {
  applyDamage,
  applyHealing,
  customCombatant,
  emptyCombat,
  monsterCombatants,
  nextTurn,
  npcCombatant,
  numberDuplicates,
  partyCombatant,
  previousTurn,
  rollInitiative,
  sortCombatants,
  withAutoInitiative,
} from '../../../src/lib/combat'
import { treasureTier } from '../../../src/lib/rules'
import { conditions as srdConditions, monsterList } from '../../domain/compendium'
import { campaignId, combatState, CONDITIONS, ToolError } from '../shared'
import { resolveCreatures } from './encounters'

const skirmish = (name) => ({ ...emptyCombat(), active: true, startedAt: Date.now(), name: name || 'Skirmish' })

function requireCombat(c) {
  if (!c.combat.active) throw new ToolError('No combat is running. Start one with add_to_combat or run_encounter.')
  return c.combat
}

function findCombatant(combat, combatantId) {
  const combatant = combat.combatants.find((x) => x.id === combatantId)
  if (!combatant) throw new ToolError(`No combatant with id “${combatantId}”. Use get_combat.`)
  return combatant
}

/** Moves the turn on (or back), ticking down condition durations as the Combat page does. */
function withTurnChanged(c, back) {
  const combat = requireCombat(c)
  if (combat.round === 0) throw new ToolError('Combat hasn’t begun yet. Call begin_combat once initiative is in.')
  if (back) {
    const { turnId, round } = previousTurn(combat)
    return { campaign: withCombat(c, (cb) => ({ ...cb, turnId, round })), expired: [] }
  }
  const { turnId, round, newRound } = nextTurn(combat)
  const incoming = combat.combatants.find((x) => x.id === turnId)
  const expired = []
  const remaining = []
  for (const cond of incoming?.conditions || []) {
    if (!cond.rounds) remaining.push(cond)
    else if (cond.rounds > 1) remaining.push({ ...cond, rounds: cond.rounds - 1 })
    else expired.push(cond.name)
  }
  const campaign = withCombat(
    c,
    (cb) => ({ ...cb, turnId, round, combatants: cb.combatants.map((x) => (x.id === turnId ? { ...x, conditions: remaining } : x)) }),
    newRound && `Round ${round} begins`,
    expired.length && `${incoming.name}: ${expired.join(', ')} wore off`,
  )
  return { campaign, expired: expired.length ? `${incoming.name}: ${expired.join(', ')} wore off` : null }
}

export default function register({ tool, read, change, library }) {
  tool(
    'get_combat',
    {
      title: 'Combat status',
      description: 'The running combat: round, whose turn it is, initiative order with HP, AC and conditions, and the recent combat log.',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => combatState(await read(id)),
  )

  tool(
    'add_to_combat',
    {
      write: true,
      title: 'Add to combat',
      description:
        'Adds creatures (by stat block index), roster NPCs, the party, and/or custom combatants (allies, hazards, lair actions) to combat, starting a new fight if none is running. Creatures and NPCs roll initiative on joining when the campaign’s auto-roll is on; players never do (set theirs with set_initiative).',
      inputSchema: z.object({
        campaignId,
        creatures: z
          .array(z.object({ index: z.string().describe('Stat block index from search_stat_blocks'), count: z.number().int().min(1).max(50) }))
          .optional(),
        npcIds: z.array(z.string()).optional().describe('Roster NPCs (list_npcs); they fight with their stat block'),
        party: z.boolean().optional().describe('Add the party characters at the table who aren’t in the fight yet'),
        custom: z
          .array(
            z.object({
              name: z.string().min(1),
              initiativeBonus: z.number().int().optional(),
              ac: z.number().int().optional(),
              hp: z.number().int().min(1).optional(),
            }),
          )
          .optional(),
        combatName: z.string().optional().describe('Name for a new fight (default "Skirmish")'),
      }),
    },
    async ({ campaignId: id, creatures = [], npcIds = [], party = false, custom = [], combatName }) => {
      const homebrew = await library()
      const resolved = await resolveCreatures(homebrew, creatures)
      const list = npcIds.length ? await monsterList(homebrew) : []
      const { campaign } = await change(id, (c) => {
        const { settings } = c
        const npcs = npcIds.map((npcId) => {
          const npc = c.npcs.find((n) => n.id === npcId)
          if (!npc) throw new ToolError(`No NPC with id “${npcId}”. Use list_npcs.`)
          return npc
        })
        const base = c.combat.active ? c.combat : skirmish(combatName?.trim())
        const running = base.round > 0
        let combatants = [...base.combatants]
        const joined = []
        if (party) {
          const present = new Set(combatants.map((x) => x.partyId).filter(Boolean))
          const members = c.party.filter((p) => p.active !== false && !present.has(p.id)).map(partyCombatant)
          combatants.push(...members)
          joined.push(...members.map((m) => m.name))
        }
        for (const { monster, count } of resolved) {
          const created = withAutoInitiative(monsterCombatants(monster, count, settings.monsterHp, combatants), settings.autoRollInitiative)
          combatants = numberDuplicates([...combatants, ...created])
          joined.push(count > 1 ? `${count}× ${monster.name}` : monster.name)
        }
        for (const npc of npcs) {
          const summary = npc.statBlock && list.find((m) => m.index === npc.statBlock)
          combatants.push(...withAutoInitiative([npcCombatant(npc, summary, settings.monsterHp)], settings.autoRollInitiative))
          joined.push(npc.name)
        }
        for (const entry of custom) {
          const created = customCombatant({ name: entry.name.trim(), initBonus: entry.initiativeBonus ?? 0, ac: entry.ac ?? null, hp: entry.hp ?? null })
          combatants.push(...withAutoInitiative([created], settings.autoRollInitiative))
          joined.push(entry.name.trim())
        }
        if (!joined.length) throw new ToolError(party ? 'The whole party at the table is already in the fight.' : 'Nothing to add: give creatures, npcIds, party or custom.')
        const next = { ...c, combat: base }
        return withCombat(next, (cb) => ({ ...cb, combatants: running ? sortCombatants(combatants) : combatants }), running && `${joined.join(', ')} joined the battle`)
      })
      return combatState(campaign)
    },
  )

  tool(
    'set_initiative',
    {
      write: true,
      title: 'Set initiative',
      description: 'Records initiative totals the table rolled (players call theirs out). Once combat has begun, the order re-sorts.',
      inputSchema: z.object({
        campaignId,
        rolls: z.array(z.object({ combatantId: z.string(), initiative: z.number().int() })).min(1),
      }),
    },
    async ({ campaignId: id, rolls }) => {
      const { campaign } = await change(id, (c) => {
        const combat = requireCombat(c)
        rolls.forEach((r) => findCombatant(combat, r.combatantId))
        return withCombat(c, (cb) => {
          const combatants = cb.combatants.map((x) => {
            const r = rolls.find((roll) => roll.combatantId === x.id)
            return r ? { ...x, initiative: r.initiative } : x
          })
          return { ...cb, combatants: cb.round > 0 ? sortCombatants(combatants) : combatants }
        })
      })
      return combatState(campaign)
    },
  )

  tool(
    'roll_initiative',
    {
      write: true,
      title: 'Roll initiative for creatures',
      description: 'Rolls initiative for every creature and NPC that has none yet, as the Combat page’s roll button does. Players are never rolled for.',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const { campaign } = await change(id, (c) => {
        requireCombat(c)
        return withCombat(c, (cb) => ({
          ...cb,
          combatants: cb.combatants.map((x) => (x.kind === 'pc' || x.initiative !== null ? x : { ...x, initiative: rollInitiative(x) })),
        }))
      })
      return combatState(campaign)
    },
  )

  tool(
    'begin_combat',
    {
      write: true,
      title: 'Begin combat',
      description: 'Sorts the initiative order and starts round 1 with the first combatant’s turn. Anyone without initiative goes last, so check get_combat first and ask the players for theirs.',
      inputSchema: z.object({ campaignId }),
    },
    async ({ campaignId: id }) => {
      const { campaign } = await change(id, (c) => {
        const combat = requireCombat(c)
        if (combat.round > 0) throw new ToolError(`Combat has already begun (round ${combat.round}).`)
        if (!combat.combatants.length) throw new ToolError('No one is in the fight yet. Use add_to_combat.')
        return withCombat(
          c,
          (cb) => {
            const combatants = sortCombatants(cb.combatants)
            return { ...cb, combatants, round: 1, turnId: combatants.find((x) => !x.defeated)?.id || null }
          },
          'Round 1 — roll for initiative is done, combat begins!',
        )
      })
      return combatState(campaign)
    },
  )

  tool(
    'next_turn',
    {
      write: true,
      title: 'Next turn',
      description: 'Passes the turn to the next combatant (skipping the defeated), starting a new round when it wraps. Conditions with a duration tick down at the start of their owner’s turn. back: true goes to the previous turn instead.',
      inputSchema: z.object({ campaignId, back: z.boolean().optional() }),
    },
    async ({ campaignId: id, back = false }) => {
      const { campaign, result } = await change(id, (c) => {
        const { campaign: next, expired } = withTurnChanged(c, back)
        return { campaign: next, result: expired }
      })
      return { ...combatState(campaign, { logLines: 3 }), ...(result ? { conditionsEnded: result } : {}) }
    },
  )

  tool(
    'change_hp',
    {
      write: true,
      title: 'Damage or heal combatants',
      description:
        'Applies damage, healing or temporary HP to one or more combatants, as the Combat page’s HP dialog does. Temp HP absorbs damage first; creatures at 0 HP are defeated; player characters at 0 HP fall unconscious. Reports concentration saves needed.',
      inputSchema: z.object({
        campaignId,
        mode: z.enum(['damage', 'heal', 'temp']),
        amount: z.number().int().min(0),
        combatantIds: z.array(z.string()).min(1),
        halfDamageIds: z.array(z.string()).optional().describe('Of those, who takes half (e.g. made their save, or resistant)'),
      }),
    },
    async ({ campaignId: id, mode, amount, combatantIds, halfDamageIds = [] }) => {
      const { campaign, result } = await change(id, (c) => {
        const combat = requireCombat(c)
        combatantIds.forEach((cid) => findCombatant(combat, cid))
        const messages = []
        const concentration = []
        const updated = new Map()
        for (const x of combat.combatants) {
          if (!combatantIds.includes(x.id)) continue
          const value = halfDamageIds.includes(x.id) ? Math.floor(amount / 2) : amount
          if (mode === 'temp') updated.set(x.id, { ...x, tempHp: value })
          else if (mode === 'heal') {
            updated.set(x.id, applyHealing(x, value))
            messages.push(`${x.name} healed ${value}`)
          } else {
            const { combatant, concentrationDc } = applyDamage(x, value)
            updated.set(x.id, combatant)
            messages.push(`${x.name} took ${value} damage${combatant.defeated && !x.defeated ? ' and fell' : ''}`)
            if (concentrationDc) concentration.push(`${x.name}: concentration save DC ${concentrationDc}`)
          }
        }
        const next = withCombat(c, (cb) => ({ ...cb, combatants: cb.combatants.map((x) => updated.get(x.id) || x) }), ...messages)
        return { campaign: next, result: { concentration, untracked: [...updated.values()].filter((x) => x.hp === null).map((x) => x.name) } }
      })
      const state = combatState(campaign, { logLines: 0 })
      return {
        changed: state.order.filter((x) => combatantIds.includes(x.id)),
        ...(result.concentration.length ? { concentrationSaves: result.concentration } : {}),
        ...(result.untracked.length ? { note: `HP isn’t tracked in the app for ${result.untracked.join(', ')} (the player keeps it).` } : {}),
      }
    },
  )

  tool(
    'update_combatant',
    {
      write: true,
      title: 'Edit a combatant',
      description:
        'Changes a combatant: conditions (by name, with an optional duration in rounds), concentration, defeated, death saves, name, AC, HP, max HP, notes. Leave out what should stay the same. For damage and healing, change_hp is better.',
      inputSchema: z.object({
        campaignId,
        combatantId: z.string(),
        addConditions: z
          .array(z.object({ name: z.enum([...CONDITIONS, 'Concentrating']), rounds: z.number().int().min(1).optional().describe('How many rounds it lasts; leave out for until removed') }))
          .optional(),
        removeConditions: z.array(z.enum([...CONDITIONS, 'Concentrating'])).optional(),
        concentrating: z.boolean().optional(),
        defeated: z.boolean().optional(),
        deathSaves: z.object({ success: z.number().int().min(0).max(3), fail: z.number().int().min(0).max(3) }).optional(),
        name: z.string().min(1).optional(),
        ac: z.number().int().optional(),
        hp: z.number().int().min(0).optional(),
        maxHp: z.number().int().min(1).optional(),
        notes: z.string().optional(),
      }),
    },
    async ({ campaignId: id, combatantId, addConditions = [], removeConditions = [], ...patch }) => {
      // As in the app, "Concentrating" is the combatant's concentration flag, not a condition.
      const isConcentration = (name) => name === 'Concentrating'
      if (addConditions.some((a) => isConcentration(a.name))) patch.concentrating = true
      if (removeConditions.some(isConcentration)) patch.concentrating = false
      addConditions = addConditions.filter((a) => !isConcentration(a.name))
      const known = addConditions.length ? await srdConditions() : []
      const toAdd = addConditions.map((a) => {
        const match = known.find((k) => k.name.toLowerCase() === a.name.toLowerCase())
        if (!match) throw new ToolError(`“${a.name}” isn’t a condition. Conditions: ${known.map((k) => k.name).join(', ')}, Concentrating.`)
        return { index: match.index, name: match.name, rounds: a.rounds ?? null }
      })
      const { campaign } = await change(id, (c) => {
        const target = findCombatant(requireCombat(c), combatantId)
        const lines = []
        if (patch.concentrating !== undefined && patch.concentrating !== !!target.concentrating) {
          lines.push(patch.concentrating ? `${target.name} is concentrating` : `${target.name} is no longer concentrating`)
        }
        let conds = target.conditions.filter((x) => {
          const drop = removeConditions.some((r) => r.trim().toLowerCase() === x.name.toLowerCase() || r === x.index)
          if (drop) lines.push(`${target.name} is no longer ${x.name.toLowerCase()}`)
          return !drop
        })
        for (const cond of toAdd) {
          if (conds.some((x) => x.index === cond.index)) continue
          conds = [...conds, cond]
          lines.push(`${target.name} is ${cond.name.toLowerCase()}${cond.rounds ? ` (${cond.rounds} rounds)` : ''}`)
        }
        const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
        if (defined.maxHp !== undefined && target.hp === null) delete defined.maxHp
        const updated = { ...target, ...defined, conditions: conds }
        if (updated.hp !== null && updated.maxHp !== null) updated.hp = Math.min(updated.hp, updated.maxHp)
        return withCombat(c, (cb) => ({ ...cb, combatants: cb.combatants.map((x) => (x.id === combatantId ? updated : x)) }), ...lines)
      })
      return combatState(campaign, { logLines: 0 }).order.find((x) => x.id === combatantId)
    },
  )

  tool(
    'remove_combatant',
    {
      write: true,
      title: 'Remove a combatant',
      description: 'Takes a combatant out of the fight (fled, dismissed, added by mistake). Defeated combatants can stay; they’re skipped and count for XP.',
      inputSchema: z.object({ campaignId, combatantId: z.string() }),
    },
    async ({ campaignId: id, combatantId }) => {
      const { campaign } = await change(id, (c) => {
        const target = findCombatant(requireCombat(c), combatantId)
        return withCombat(
          c,
          (cb) => {
            let turnId = cb.turnId
            if (turnId === combatantId) turnId = nextTurn(cb).turnId
            return { ...cb, turnId: turnId === combatantId ? null : turnId, combatants: cb.combatants.filter((x) => x.id !== combatantId) }
          },
          `${target.name} left the battle`,
        )
      })
      return combatState(campaign, { logLines: 0 })
    },
  )

  tool(
    'end_combat',
    {
      write: true,
      title: 'End combat',
      description:
        'Ends the fight as the app’s “End combat” dialog does. By default it writes a summary to the journal, advances the clock by the campaign’s setting, marks roster NPCs who went down as dead, and awards XP for downed NPCs. Ask the DM first whether any downed NPC was only knocked out (spareNpcIds) or was an ally (noXpCombatantIds).',
      inputSchema: z.object({
        campaignId,
        writeSummary: z.boolean().optional().describe('Default true'),
        advanceClock: z.boolean().optional().describe('Default: the campaign’s “advance clock after combat” setting'),
        spareNpcIds: z.array(z.string()).optional().describe('Roster NPC ids (npcId) who were knocked out, not killed'),
        noXpCombatantIds: z.array(z.string()).optional().describe('Downed NPC combatants who were allies, so earn no XP'),
      }),
    },
    async ({ campaignId: id, writeSummary = true, advanceClock, spareNpcIds = [], noXpCombatantIds = [] }) => {
      const { result } = await change(id, (c) => {
        const combat = requireCombat(c)
        const useXp = c.settings.useXp !== false
        const downed = combat.combatants.filter((x) => x.kind === 'npc' && (x.defeated || x.hp === 0))
        const deaths = [...new Set(downed.map((x) => x.npcId).filter((nid) => nid && !spareNpcIds.includes(nid)))]
        const awards = useXp ? downed.filter((x) => x.xp > 0 && !noXpCombatantIds.includes(x.id)).map((x) => x.id) : []
        const defeated = combat.combatants.filter((x) => x.kind !== 'pc' && (x.defeated || x.hp === 0))
        const maxCr = Math.max(0, ...defeated.map((d) => d.cr || 0))
        const ended = withCombatEnded(c, { logIt: writeSummary, advanceClock: advanceClock ?? c.settings.advanceClockAfterCombat, deaths, awards })
        return {
          campaign: ended.campaign,
          result: {
            ended: combat.name || 'Combat',
            rounds: combat.round,
            defeated: ended.defeated,
            ...(useXp ? { xpTotal: ended.xp, xpEach: ended.xpEach } : {}),
            npcsDied: ended.died,
            lootSuggestion: defeated.length
              ? { tool: 'generate_loot', mode: 'individual', tier: treasureTier(maxCr), creatures: defeated.length, name: `Spoils: ${combat.name || 'combat'}` }
              : null,
          },
        }
      })
      return result
    },
  )
}
