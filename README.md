# Campaign Codex — a Dungeon Master’s toolkit

**Campaign Codex** is a client-side web app for Dungeon Masters running *Dungeons & Dragons* 5th Edition (2014 rules). It replaces the stack of browser tabs, index cards and scrap paper behind the DM screen with one app. You plan encounters against your real party and run combat with initiative, HP and conditions. You can also roll NPCs and loot, keep a session journal with an in-world calendar, and look up monsters, items, spells and rules.

It started as the DM half of a D&D character creator I began a few years ago. The visual style keeps that project’s oxblood leather, gold-leaf ornaments and parchment, rebuilt as a modern dark interface.

![Campaign Codex dashboard](docs/screenshots/dashboard.png)

---

## Features

### At the table
- **Combat tracker.** Initiative order, rounds and turns, HP with temp HP (damage and healing are picked on a scroll wheel you can also type into, beside a floating stat block with damage vulnerabilities, resistances and immunities highlighted), conditions with optional round durations, concentration-check reminders (DC = half the damage, minimum 10), death saves, a battle log and keyboard shortcuts (`N`/`Space` next turn, `P` previous, `D`/`H` damage/heal, `?` help). Roster NPCs can join from the combat page with their stat blocks (when combat ends, each downed NPC can be marked dead and, optionally, award XP), and column labels sit above the turn order. The active monster’s full stat block appears beside the turn order. Damage can have a type: each target's resistances, immunities and vulnerabilities come from its stat block (with a "magical, silvered or adamantine" switch for the usual nonmagical-weapon defences) and can be clicked to change, e.g. for a player's racial resistance. The dialog opens on the creature you clicked; its Area damage button lists everyone to hit several targets at once (All / Creatures / back to just one), any target can take half on a save (halved again if resistant), each shows its HP after the hit before you apply it, and the battle log says the type and why ("took 3 fire damage (saved, resistant)").
- **Encounter builder.** Builds encounters with the DMG XP thresholds and monster-count multipliers, balanced against your actual party (or a custom size and level). A live difficulty meter shows Easy / Medium / Hard / Deadly. A **random encounter** generator searches monster combinations that land in the difficulty you pick. One click sends the encounter to the combat tracker, either as a new fight or added to the one in progress.
- **Works with real dice too.** Stat-block attack bonuses and damage dice are click-to-roll, and the result pops up right beside what you clicked until you dismiss it or click elsewhere, but every number (initiative, HP, damage) can also be typed in. Monster initiative is rolled automatically by default; turn that off in Campaign settings if you roll it at the table.
- **Dice tray** (`R`). Build dice pools, type any notation (`2d6+3`, `4d6kh3`, `2d20kl1`), roll with advantage/disadvantage, and see a timestamped history. Natural 20s and natural 1s are highlighted. Rolls made with real dice can be logged into the same history.

### Your world
- **Party panel.** Tracking is optional for each character. Every character has an AC. By default a character is *player-tracked* (the player uses a physical sheet or another app), or the DM can also track their HP and passives in the app. Players who join with a character from the player side are *linked*: their numbers come from their sheet, and their HP stays theirs to track. Shows passive Perception/Insight/Investigation for the whole party. Short and long rests restore HP and advance the clock; for linked characters they also reach the sheet (a long rest restores HP, spell slots, uses and half their hit dice). Conditions the DM puts on a linked character in combat show on the player's sheet.
- **NPC generator.** Table-driven, no AI. It draws from a JSON data set I wrote and published with the app. Every field (name, race, occupation, voice, mannerism, ideal, bond, flaw, secret, stat block…) can be edited by hand, locked, or re-rolled on its own, both before and after the NPC is saved. Each section of the card can also be locked or re-rolled as a whole (individual locks are respected), and locks are saved with the NPC. Alignment rolls fit the occupation (no lawful good pickpockets), and a locked alignment steers the occupation roll. Each NPC links to an SRD stat block so they can join combat instantly. Saved NPCs go into a searchable roster with notes, and can be marked dead (logged in the journal). An unsaved NPC is never lost by accident: closing it, opening another, leaving the page or switching campaigns first asks whether to save or discard it.
- **Loot generator.** Individual and hoard treasure modeled on the DMG tables. You can set the CR tier, scale coins, change the magic item rarity odds and categories, add gems, art objects and trinkets, and roll from a **homebrew item pool**. Locked items stay through a re-roll, and any single item can be re-rolled. Ending a combat can jump straight to loot pre-set for that fight. Each campaign picks the coins it uses (say, gold only, or no electrum); coins it doesn’t use are converted into ones it does, so treasure keeps its value. Spell scrolls come with a random spell of their level, which you can change or re-roll. Click any treasure entry to see its details. **Awarding** opens a screen where everything starts in the **party loot**; drag items onto the players who joined with a character (or use each item's arrow), type in or evenly split their coins, and nothing reaches anyone until you award it. The party loot card shows what nobody has taken yet, lets you give or remove things, and lists recent moves.
- **Locations and weather.** Countries, regions, cities and towns, each nested inside the one above it (cities sit in regions or straight in a country; towns in regions; places inside a city are suburbs). Write one up or roll it from the location tables, with names built from syllables and word pieces. A rolled country comes with its regions, cities and towns, and every roll fits the others: the government decides who rules (a queen, a high priest, or a council of archmages with no single ruler) and what culture, faith, troubles and secrets make sense; the capital is one of its own cities; exports come from its regions; regions' climates fit the country; place names, landmarks and leaders fit the terrain and coast. Named rulers and leaders can be made into roster NPCs with one click; like NPCs, every field can be edited, locked or re-rolled, and unsaved places ask before they're lost. An atlas shows the whole tree. Each region has a climate (polar to tropical, plus underground), elevation, coast and hemisphere, rolled to fit its terrain. Mark where the party is (logged in the journal as travel) and the top bar shows the weather there right now: the day's temperatures, sky, rain or snow and wind for the season, following on from the days before, change hour by hour (cool mornings and warm afternoons, rain that comes and goes, a thunderstorm in the afternoon, morning fog, wind that drops at night). Its panel shows the day every three hours, the effects at the table at that hour (extreme cold and heat, strong wind, heavy precipitation, fog, snow and ice) and the next three days, and you can re-roll a day or set it yourself. °F or °C in Campaign settings. Seasons follow your world's calendar, whatever its length: in World settings, drag the season strip under the months to move the coldest day of the year (by default about three weeks into the year, as with January); the warmest falls half a year later, and the southern hemisphere is flipped.

- **Factions.** Guilds, cults, noble houses, knightly orders, mercenary companies, spy networks and more, with subfactions (a guild's crews, a cult's cells, a house's branches) nested inside them. Write one up or roll it from the faction tables: its kind decides which goals, methods, resources, secrets, names and leaders fit, and a subfaction follows the faction it belongs to. Like NPCs and locations, every field can be edited, locked or re-rolled. Each faction links to its headquarters and the places it's active in, its members (roster NPCs; its leader can be made into one with a click) and its allies and rivals (kept on both sides). It tracks its standing, from -100 to +100, with each character; the party's standing is their average, and a change for the party changes everyone's by the same amount. Every change is logged in the journal with the reason. NPCs and places show the factions they belong to or host.

- **Journal and calendar.** An in-world clock and calendar. The calendar belongs to the campaign's world: it starts as the real-world January–December calendar, and in World settings you can rename months, change their lengths and set your own weekdays. The clock has quick time advances; "Set exact date" picks a date and time on your world's own calendar. There's also a session log. Under the month view, the world's moons show their phases for any day you click (or today). Entries are stamped with both the real date and the in-game date. Combat summaries, loot awards, rests, new NPCs, the party's travels and changes in faction standing are logged automatically.

### Compendium
- **Stat Blocks.** All 334 SRD monster and NPC stat blocks, filterable by CR range, type, size, alignment, movement, damage immunity/resistance/vulnerability and legendary actions. Pages load more results as you scroll, and stat blocks open in a side panel. "Encounter" asks which encounter to add the creature to, or starts a new one. **Homebrew stat blocks:** paste a stat block from anywhere (D&D Beyond, Roll20, a wiki, a PDF; 2014 or 2024 layout) and a parser fills in an editable form with a live preview, or write one from scratch. Homebrew stat blocks, spells and items go in your **homebrew library**, shared by all your campaigns, and work everywhere SRD content does: encounters, combat, NPC stat blocks, loot, clickable rolls. Campaign backups include the library, and importing one adds its homebrew to yours.
- **Items.** SRD equipment, magic items and your homebrew, filterable by category, rarity, attunement, weapon and armor properties, and max cost. Any item can be added to the current loot pile.
- **Reference.** Conditions, the full SRD rules tree and a spell finder (filter by level, class, school, concentration, ritual).

### Player side (in progress)
- A **DM / Player switch** at the top of the sidebar moves between running your campaigns and playing your characters. The app opens on whichever side you used last. The player side never shows NPCs, locations, factions or anything else that's for the DM.
- **Characters** belong to the player, not a campaign: keep a roster of as many as you like, each able to play in one campaign at a time.
- **Character builder.** Built right on the sheet: each part opens its step, parts still to choose are outlined in gold, and a "Next" bar walks you through what is left. Seven steps, in any order: race (and subrace), class (level, subclass, multiclassing with prerequisite notes, hit points by average or typed-in rolls), ability scores (standard array, point buy, rolled or typed in, plus racial bonuses and Ability Score Improvements or feats), background (the SRD's Acolyte or one of your own), starting equipment, spells (cantrips, spells known, prepared or in the spellbook) and details (alignment, looks, personality with your background's tables, backstory). Every choice the rules ask for (skills, languages, fighting styles, expertise, racial cantrips, draconic ancestry…) is asked where it belongs, and every race, class, trait, feature and spell opens in the details panel.
- **Character Options** (on both sides): every race, class, background and feat as reference cards, with subraces and subclasses, the full class table and every feature by level. The player side also gets Reference (conditions, rules and spells).
- **Homebrew character options.** Add races, subraces (to any race), classes, subclasses (to any class), backgrounds and feats: paste one from anywhere and it's read into a form, start from a copy of an existing one, or fill the form in from nothing, with the finished rules text beside it. They're kept in your homebrew library and the builder offers them like the SRD's.
- **Character sheet.** Works everything out from the build: ability scores and saves, skills (with expertise and Jack of All Trades), AC (armor, shield, unarmored defense), HP, initiative, speed, passives, attacks for equipped weapons, spell save DC and attack, spell slots (including the multiclass table and pact magic) and class resources. **Edit numbers** turns every number into an input to type your own; it is marked and can be reset (ability modifiers too). Clicking a save or skill circle marks proficiency by hand (and, for skills, expertise on a second click). Like a paper sheet, you can also write in what the rules don't cover: an item that's just a name, a feature of your own (with a tracker if it has uses), or a spell from another list or over your count (allowed, and marked on the sheet). Trackers for HP and temp HP, hit dice, death saves, spell slots and class resources, and a Conditions box (rests are left to the DM: in a campaign, the DM's short and long rests reach the sheet). In a campaign, the sheet's campaign panel shows the **party loot** to take from, and every item and the coins have a Give button (to the party loot or another player). **Player settings** chooses whether ability boxes show the score or the modifier big. Clicking a number rolls it (optional: physical dice come first).

### Campaign management
- Multiple campaigns, each with its own party, encounters, NPCs, places, factions, loot, journal and date. A first visit opens a welcome screen where you name your first campaign or import a backup; nothing is created until you ask.
- **Worlds.** Several campaigns can be set in one world and share its calendar and seasons; each keeps its own date. Every account starts with one world on the real-world calendar, and new campaigns go in it. Once you have more than one, starting a campaign asks which world it's set in (or makes a new one). A campaign can move to another world from its Campaign settings, keeping its date.
- **Three settings pages.** *Campaign settings* holds everything that belongs to one campaign: name, the world it's set in, table rules (including a "Use XP" switch for milestone levelling, which hides XP totals and awards while keeping encounter difficulty), export and delete. *World settings* holds what the campaign's world shares: its name, calendar, seasons and moons (as many as you like, each with its own name, cycle length in days and phase names, starting with the real Moon), plus your other worlds. *App settings* covers the whole app: theme, the campaign list, importing backups, and the SRD cache.
- **Type-to-search dropdowns.** Every dropdown is an autocomplete: type to filter, arrow keys and Enter to pick. Fields that allow homebrew (NPC and character race, class, occupation) accept anything you type; the rest only accept an option from their list.
- Campaigns are saved to your account (sign in with email and password, or Google) as you work. Export a campaign as a JSON backup from its Campaign settings and import it from App settings. Campaigns saved in the browser before accounts existed are offered for import on first sign-in.
- **Light and dark themes.** Toggle from the top bar, or pick Light / Dark / System in App settings. Light mode switches the whole app, navigation included, to warm parchment. The dashboard banner keeps its oxblood leather in both themes.

| Light mode | |
| --- | --- |
| ![Dashboard in light mode](docs/screenshots/dashboard-light.png) | ![Combat in light mode](docs/screenshots/combat-light.png) |

| Combat tracker | Encounter builder |
| --- | --- |
| ![Combat](docs/screenshots/combat.png) | ![Encounters](docs/screenshots/encounters.png) |
| **Stat Blocks compendium** | **NPC generator** |
| ![Monsters](docs/screenshots/monsters.png) | ![NPCs](docs/screenshots/npcs.png) |
| **Loot generator** | **Party** |
| ![Loot](docs/screenshots/loot.png) | ![Party](docs/screenshots/party.png) |

---

## Data sources

| Source | Used for |
| --- | --- |
| [D&D 5e SRD API](https://www.dnd5eapi.co) (`/api/2014`, `/graphql/2014`) | Monsters, equipment, magic items, spells, conditions, rules, races and classes. Bulk lists come from the GraphQL endpoint in a single request each, so the compendium pages can filter in the browser. Details come from the REST endpoints. Responses are cached in memory and in `localStorage` for a week. |
| [`public/data/location-tables.json`](public/data/location-tables.json) | My own JSON data set for the location generator: name pieces, governments, cultures, landmarks, dangers and resources by terrain, settlement details, troubles and secrets. |
| [`public/data/npc-tables.json`](public/data/npc-tables.json) | My own JSON data set for the NPC generator and plot hooks: name syllables per race, occupations (each mapped to an SRD stat block), traits, ideals, bonds, flaws, secrets. |
| [`public/data/treasure-tables.json`](public/data/treasure-tables.json) | My own JSON data set of gems, art objects and trinkets for the loot generator. |

Both JSON data sets are published with the site and loaded with `fetch()` at runtime. All monster, item, spell and rule content is from the System Reference Document 5.1 under the OGL / CC-BY-4.0.

---

## Connecting an AI assistant (MCP)

The app is also an MCP server at `/mcp`, so assistants such as Claude or ChatGPT can do nearly everything you can in the app: manage campaigns, their settings, their worlds and calendar; the party, rests and HP; NPCs (rolled from the same tables as the NPCs page); locations, where the party is and the weather; the journal and in-game clock; encounters (built, rated or rolled at random) and running them; the full combat tracker (initiative, turns, damage and healing, conditions, ending combat with XP); loot (rolled from the DMG-style tables or written by hand, then awarded to the party loot or straight to players); and homebrew stat blocks, spells and items (pasted text goes through the app's own parsers). On the player side it can build and level your characters step by step (race, class, scores, background, every choice, equipment, spells, details), track their HP and uses, join campaigns, and write homebrew races, subraces, classes, subclasses, backgrounds and feats; DMs can review their players' homebrew. It can also look up SRD stat blocks, spells, items, conditions and rules, and roll dice. Every change goes through the same code as the app, and inputs with fixed options (gender, alignment, CR, conditions…) only accept those values. Add `https://<your-app>/mcp` as a custom connector; you'll be asked to sign in and approve access, and you can grant read-only access by unticking "Make changes".

## Project structure

```
public/data/             Published JSON data sets (NPC, location and treasure tables)
src/
├─ lib/                  Pure logic: api, dice, rules, loot, npc, calendar, combat, parsers
├─ state/                Auth gate, campaign store and homebrew library (saved to the server), UI services, cross-feature actions
├─ components/           Layout, dice tray, stat block, pickers, editors, shared UI
├─ pages/                One file per screen
└─ styles/               Design tokens + component and page styles
worker/                  Cloudflare Worker: auth, /api/campaigns, /api/library, MCP server + OAuth, domain layer
migrations/              D1 (SQLite) schema migrations
docs/screenshots/        README images
```

## Running locally

```bash
npm install        # first time only
npx wrangler d1 migrations apply campaign-manager-db --local   # create the local database
npm run dev        # app + Worker with hot reload (http://localhost:5173)
npm run build      # production build into dist/
npm run preview    # build, then serve it in the Workers runtime
npm run deploy     # build and deploy to Cloudflare
```

Local secrets go in `.dev.vars` (`BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).

## Roadmap

- **Player side.** The roster, builder and sheet are in. Homebrew character options are in. Characters can join a campaign's party; conditions, rests and party loot flow between the DM's side and the player's, live: changes show up on the other side within a moment, you can see who has the campaign open, and players send their initiative from their sheet.
