/**
 * The MCP server: tools an AI assistant can call to work with the signed-in
 * DM's campaigns, and their own player characters and homebrew. Built fresh for each request (stateless) for one user.
 *
 * Every tool goes through the domain layer (worker/domain), so access checks
 * and section versioning are the same as for the app. Changes use the shared
 * operations in src/lib (campaignOps, combat, loot, the homebrew parsers), so
 * they look exactly like edits made in the app. The open app picks them up
 * within a few seconds (it polls while visible, and checks on focus).
 *
 * The tools live in worker/mcp/tools, one module per part of the app. Each
 * exports register(ctx); see `ctx` below.
 *
 * Scopes: campaigns:read for the read tools; the write tools are only
 * registered when the user also granted campaigns:write.
 */
import { McpServer } from '@modelcontextprotocol/server'
import { DomainError, loadCampaign, mutateCampaign } from '../domain/campaigns'
import { pokeMember } from '../live'
import { loadLibrary, mutateLibrary } from '../domain/library'
import { ToolError } from './shared'
import { withLinkedParty } from '../../src/lib/party'
import registerCampaigns from './tools/campaigns'
import registerCharacterOptions from './tools/characterOptions'
import registerCharacters from './tools/characters'
import registerCombat from './tools/combat'
import registerCompendium from './tools/compendium'
import registerEncounters from './tools/encounters'
import registerFactions from './tools/factions'
import registerHomebrew from './tools/homebrew'
import registerJournal from './tools/journal'
import registerLocations from './tools/locations'
import registerLoot from './tools/loot'
import registerNpcs from './tools/npcs'
import registerParty from './tools/party'

export const SCOPES = { read: 'campaigns:read', write: 'campaigns:write' }

const INSTRUCTIONS = `Campaign Codex is a Dungeon Master's toolkit for D&D 5e (2014 rules, SRD). These tools read and change the signed-in DM's campaigns: party, NPCs, locations (countries, regions, cities, towns) and where the party is, weather, journal and in-game calendar, encounters, combat tracker and loot. Every campaign is set in one of the DM's worlds; the world holds the calendar's layout, seasons and moons, shared by its campaigns, while each campaign keeps its own date and everything else. Homebrew stat blocks, spells and items live in the DM's library and work in every campaign. Compendium tools look up SRD and homebrew stat blocks, spells and items, plus conditions and rules.
Start with list_campaigns to get a campaignId; almost every other tool needs one. get_campaign_overview gives a quick summary.
Inputs with a fixed set of options list them; use only those values and types. Look things up rather than guessing ids: stat blocks, spells and items have indexes or ids from the search tools; party members, NPCs, encounters, combatants and loot piles have ids from their list tools.
The DM rolls physical dice at the table, so ask for their rolls (initiative, damage) when it matters; the app's own rolls (initiative for creatures, loot, NPCs, random encounters) are used where the app would roll.
NPCs are rolled from the app's tables (generate_npc), never invented, unless the DM asks you to write one with create_npc.
The user may also be a player: their own player characters (list_characters) are built as in the app's character builder. create_character makes a blank one; then set its race, class, ability scores and background, make the choices those open (get_character_choices, make_character_choices, set_ability_score_improvement), starting equipment, spells and details. The app works every number out from the choices, so don't type numbers over (set_character_overrides) unless the player asks. Homebrew races, subraces, classes, subclasses, backgrounds and feats are saved with the save_homebrew_* tools (pasted text and/or fields) and work for every character; DMs' shared homebrew shows up for the players in their campaigns.
Changes appear in the user's open app within a few seconds.`

/* ---------- result helpers ---------- */

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] })
const failure = (message) => ({ content: [{ type: 'text', text: message }], isError: true })

export function buildMcpServer({ env, origin, userId, scopes }) {
  const db = env.DB
  const canWrite = scopes.includes(SCOPES.write)
  const server = new McpServer({ name: 'campaign-codex', version: '0.3.0' }, { instructions: INSTRUCTIONS })

  /**
   * Registers a tool whose handler returns plain data; errors become readable tool errors.
   * write: needs campaigns:write. destructive: deletes something (clients usually ask first).
   */
  const tool = (name, { write = false, destructive = false, ...config }, handler) => {
    if (write && !canWrite) return
    server.registerTool(
      name,
      { ...config, annotations: { readOnlyHint: !write, destructiveHint: destructive, openWorldHint: false, ...config.annotations } },
      async (args) => {
        try {
          const out = await handler(args ?? {})
          if (write) await pokeMember(env, db, userId) // open apps on the campaign look now (worker/live)
          return text(out)
        } catch (error) {
          if (error instanceof DomainError || error instanceof ToolError) return failure(error.message)
          console.error(`MCP tool ${name} failed`, error)
          return failure('Something went wrong on the server.')
        }
      },
    )
  }

  const ctx = {
    env,
    origin,
    db,
    userId,
    tool,
    /** The migrated campaign, if the user can open it. */
    // For reading, linked party members show their sheet's live numbers (as in the app); changes use the stored party.
    read: async (id) => {
      const { campaign, characters } = await loadCampaign(db, userId, id)
      return { ...campaign, party: withLinkedParty(campaign.party, characters) }
    },
    /**
     * Changes a campaign: fn(campaign) returns the next campaign, or { campaign, result }.
     * fn may run more than once if someone else saves at the same moment; only the last
     * run is saved, and its result returned, so rolls inside fn are fine.
     */
    change: (id, fn) => mutateCampaign(db, userId, id, fn),
    /** The user's homebrew library { monsters, spells, items }, shared by all their campaigns. */
    library: async () => (await loadLibrary(db, userId)).library,
    /** Changes the library: fn(library) returns the next library, or { library, result }. Same retry rules as change. */
    changeLibrary: (fn) => mutateLibrary(db, userId, fn),
  }

  registerCampaigns(ctx)
  registerParty(ctx)
  registerNpcs(ctx)
  registerLocations(ctx)
  registerFactions(ctx)
  registerJournal(ctx)
  registerEncounters(ctx)
  registerCombat(ctx)
  registerLoot(ctx)
  registerHomebrew(ctx)
  registerCompendium(ctx)
  registerCharacters(ctx)
  registerCharacterOptions(ctx)

  return server
}
