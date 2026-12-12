/**
 * Cross-feature actions, so every page connects the same way:
 * monsters → encounters → combat → journal/loot, items → loot, NPCs → combat.
 */
import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useCampaign } from './CampaignContext'
import { useUi } from './UiContext'
import { emptyCombat, monsterCombatants, npcCombatant, numberDuplicates, partyCombatant, withAutoInitiative } from '../lib/combat'
import { toPileItem } from '../lib/loot'
import { uid } from '../lib/util'
import { restLinked } from '../lib/campaignApi'
import { withRest } from '../lib/campaignOps'

export function newEncounter(name = 'Untitled encounter') {
  return { id: uid(), name, monsters: [], notes: '', partyIds: null, createdAt: Date.now(), updatedAt: Date.now(), timesRun: 0 }
}

/** Slim copy of a monster summary stored inside encounters. */
function encounterMonster(monster, count = 1) {
  return {
    index: monster.index,
    name: monster.name,
    cr: monster.cr,
    xp: monster.xp,
    hp: monster.hp,
    hpRoll: monster.hpRoll,
    ac: monster.ac,
    dex: monster.dex,
    type: monster.type,
    image: monster.image,
    count,
  }
}

export function useActions() {
  const { campaign, update, addLog, takeLinkedCharacters } = useCampaign()
  const { toast } = useUi()
  const navigate = useNavigate()

  /** Adds a monster to the encounter currently open in the builder (creating one if needed). */
  /**
   * Adds a creature to an encounter.
   * target: { encounterId } for an existing encounter, or { newName } to create one.
   * The target becomes the encounter open in the builder.
   */
  const addMonsterToEncounter = useCallback(
    (monster, count = 1, target = {}) => {
      const existingTarget = target.encounterId && campaign.encounters.find((e) => e.id === target.encounterId)
      const created = existingTarget ? null : newEncounter(target.newName?.trim() || 'New encounter')
      const targetId = existingTarget ? existingTarget.id : created.id
      const targetName = existingTarget ? existingTarget.name : created.name
      update((c) => {
        let encounters = created ? [created, ...c.encounters] : c.encounters
        const activeId = targetId
        encounters = encounters.map((e) => {
          if (e.id !== activeId) return e
          const existing = e.monsters.find((m) => m.index === monster.index)
          const monsters = existing
            ? e.monsters.map((m) => (m.index === monster.index ? { ...m, count: m.count + count } : m))
            : [...e.monsters, encounterMonster(monster, count)]
          return { ...e, monsters, updatedAt: Date.now() }
        })
        return { ...c, encounters, activeEncounterId: activeId }
      })
      toast(`Added ${count > 1 ? `${count}× ` : ''}${monster.name} to “${targetName}”`, {
        tone: 'success',
        action: { label: 'Open', onClick: () => navigate('/encounters') },
      })
    },
    [campaign.encounters, update, toast, navigate],
  )

  /** Adds monsters straight into combat (starting a combat session if none is active). */
  const addMonsterToCombat = useCallback(
    (monster, count = 1) => {
      update((c) => {
        const combat = c.combat.active ? c.combat : { ...emptyCombat(), active: true, startedAt: Date.now(), name: 'Skirmish' }
        const created = withAutoInitiative(monsterCombatants(monster, count, c.settings.monsterHp, combat.combatants), c.settings.autoRollInitiative)
        return { ...c, combat: { ...combat, combatants: numberDuplicates([...combat.combatants, ...created]) } }
      })
      toast(`${count > 1 ? `${count}× ` : ''}${monster.name} joined the fight`, {
        tone: 'success',
        action: { label: 'Go to combat', onClick: () => navigate('/combat') },
      })
    },
    [update, toast, navigate],
  )

  /** Adds an NPC (with an optional SRD stat block) to combat. `savedToRoster`: they were just saved, too. */
  const addNpcToCombat = useCallback(
    (npc, statSummary, { savedToRoster = false } = {}) => {
      update((c) => {
        const combat = c.combat.active ? c.combat : { ...emptyCombat(), active: true, startedAt: Date.now(), name: 'Skirmish' }
        const combatant = npcCombatant(npc, statSummary, c.settings.monsterHp)
        return { ...c, combat: { ...combat, combatants: [...combat.combatants, ...withAutoInitiative([combatant], c.settings.autoRollInitiative)] } }
      })
      toast(savedToRoster ? `${npc.name} joined the fight and your roster` : `${npc.name} joined the fight`, { tone: 'success', action: { label: 'Go to combat', onClick: () => navigate('/combat') } })
    },
    [update, toast, navigate],
  )

  /**
   * Loads an encounter into the tracker with the party.
   * mode: "replace" starts fresh, "append" adds the monsters to the running fight.
   */
  const runEncounter = useCallback(
    (encounter, mode = 'replace') => {
      update((c) => {
        const base =
          mode === 'append' && c.combat.active
            ? c.combat
            : { ...emptyCombat(), active: true, startedAt: Date.now(), name: encounter.name, encounterId: encounter.id }
        let combatants = [...base.combatants]
        if (mode !== 'append' || !c.combat.active) {
          const members = c.party.filter((p) => p.active !== false && (!encounter.partyIds || encounter.partyIds.includes(p.id)))
          combatants.push(...members.map(partyCombatant))
        }
        for (const m of encounter.monsters) {
          combatants.push(...monsterCombatants(m, m.count, c.settings.monsterHp, combatants))
        }
        combatants = numberDuplicates(withAutoInitiative(combatants, c.settings.autoRollInitiative))
        return {
          ...c,
          combat: { ...base, combatants },
          encounters: c.encounters.map((e) => (e.id === encounter.id ? { ...e, timesRun: (e.timesRun || 0) + 1 } : e)),
        }
      })
      addLog({ type: 'combat', title: `Encounter: ${encounter.name}`, body: encounter.monsters.map((m) => `${m.count}× ${m.name}`).join(', '), encounterId: encounter.id })
      navigate('/combat')
    },
    [update, addLog, navigate],
  )

  /** Adds an item to the loot pile being edited on the Loot page. */
  const addItemToLoot = useCallback(
    (item) => {
      update((c) => {
        const draft = c.loot.draft || { id: uid(), name: 'Treasure', coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, items: [], createdAt: Date.now() }
        return { ...c, loot: { ...c.loot, draft: { ...draft, items: [...draft.items, toPileItem(item)] } } }
      })
      toast(`Added ${item.name} to the loot pile`, { tone: 'success', action: { label: 'Open loot', onClick: () => navigate('/loot') } })
    },
    [update, toast, navigate],
  )

  /**
   * A short or long rest (Party and Journal pages): the clock and journal (lib/campaignOps.js withRest),
   * and the players' linked characters at the table rest on their own sheets (worker/domain/players.js).
   */
  const rest = useCallback(
    async (kind) => {
      update((c) => withRest(c, kind))
      const linked = campaign.party.some((m) => m.tracking === 'linked' && m.active !== false)
      let failed = false
      if (linked) {
        try {
          takeLinkedCharacters((await restLinked(campaign.id, kind)).characters)
        } catch (error) {
          failed = true
          toast(`The rest was logged, but players’ sheets weren’t updated: ${error.message}`, { tone: 'danger', duration: 8000 })
        }
      }
      if (!failed) toast(kind === 'long' ? `Long rest taken: HP restored${linked ? ', players’ sheets too,' : ''} and 8 hours passed` : `Short rest: ${linked ? 'players’ short-rest uses are back and ' : ''}1 hour passed`, { tone: 'success' })
    },
    [campaign.id, campaign.party, update, takeLinkedCharacters, toast],
  )

  return { campaign, rest, addMonsterToEncounter, addMonsterToCombat, addNpcToCombat, runEncounter, addItemToLoot }
}
