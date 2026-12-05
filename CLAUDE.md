# Campaign Codex: notes for Claude

A Dungeon Master's toolkit for D&D 5e (2014 rules), built as a client-side React app. It began as Caleb's SWE 6100 final project. The class is finished and this copy is now a personal project to keep improving. Caleb is a working software engineer and an active DM. He knows React, TypeScript and Firebase, so explain decisions, not basics.

This folder was copied from the class repo (`OneDrive/Desktop/SWE 6100/f26-final-project-calebtgraves`). It is **not a git repository**: don't run git commands or suggest committing unless Caleb sets one up.

## Running it

A plain Vite project at the folder root:

- `npm install` installs dependencies (first time only).
- `npm run dev` starts the dev server on http://localhost:5173. Caleb usually has this running.
- `npm run build` writes the production build to `dist/`. It uses relative paths (`base: './'`), so it works from any static host.
- `npm run preview` serves the built `dist/` locally.

`docs/screenshots/` holds the images the README uses. The class template's scaffolding (jest tests, devcontainer, GitHub workflows, Express server, `client/` build folder, `app/` subfolder) has been removed, so ignore any old references to them.

## Ground rules from Caleb (follow these)

- **2014 5e rules**, using the SRD from dnd5eapi.co. He looked at Open5e, which has more third-party books, and decided not to switch.
- **Physical dice come first.** Every number can be typed in, and digital rolls are optional extras. He found a dice-mode switch unnecessary.
- **Never use native browser dialogs** (`alert`, `confirm`, `prompt`). Use `useUi().confirm(...)` and `useUi().promptText(...)`.
- **Everything listed is clickable.** Any item, stat block, spell, condition, NPC or loot entry shown anywhere opens its details through `useUi().openDetails({ type, ... })`, wrapped in the shared `<OpenTarget>` (hover highlight, gold title, eye icon). Be consistent: when he asks for a behaviour in one place, apply it everywhere the same pattern appears.
- **No made-up data.** Start empty and show empty states rather than inventing example campaigns or characters.
- **Modern, polished look**, with light and dark themes. The style descends from his old Character Creator app: oxblood, gold and parchment colours, Grenze fonts, and the gold corner ornaments.
- **Wording he chose:** "Creature" rather than "Monster" in combat and encounters; the compendium page is "Stat Blocks" (route `/stat-blocks`); NPC gender options are only Male and Female; "Use XP" can be turned off for milestone levelling.
- **When you change something, test it in the browser before saying it works** (see Testing), and be honest about anything you didn't verify.
- He's sometimes low on tokens and will say so. When he does, keep the work and the reply short.

## Architecture

- **Stack:** React 19, Vite 8 and react-router 7. Routing uses a hash data router (`createHashRouter` in `main.jsx`), so pages can block navigation with `useBlocker`. Icons come from lucide-react and Markdown from react-markdown with remark-gfm. There's no TypeScript and no CSS framework: plain CSS with custom properties.
- **Data:** everything lives in `localStorage`; there's no backend.
  - `codex:store:v1` holds `{ activeId, campaigns }`.
  - API responses are cached under `codex:api-cache:v1:*` for a week.
  - Campaign backups export and import as JSON.
- **State:**
  - **`state/CampaignContext.jsx`:**
    - `update(fn)` applies a function to the active campaign.
    - `addLog` writes to the journal; `advanceTime` moves the in-game clock.
    - `newCampaign()` defines the campaign shape, and `migrate()` fills in missing keys on old saves. **Any new campaign field must be added to both.**
  - **`state/UiContext.jsx`:**
    - Notifications: toasts, plus `confirm` and `promptText` dialogs.
    - The details panel: `openDetails` and `closeDetails`.
    - Dice: roll history, plus the roll popup pinned next to a clicked roll.
    - The theme.
    - A "leave guard": a page with unsaved work registers it, and campaign switching checks it before switching.
  - `state/useActions.js` holds cross-page actions: add to combat, run an encounter, add to loot.
  - `state/useMonsters.js` and `state/useSpells.js` merge the SRD lists with the campaign's homebrew. Always use `useMonsterList()` and `useSpellList()`, never `getMonsterList` or `getSpellList` directly, or homebrew disappears from that screen.
- **API (`lib/api.js`):** dnd5eapi.co `/api/2014`, with GraphQL for the big lists (monsters, items, spells, conditions, rules) and REST for details. `toMonsterSummary` and `toSpellSummary` turn any monster or spell (SRD or homebrew) into the flat list shape.
- **Pages are lazy-loaded, and each imports its own stylesheet** (`styles/<page>.css`). A style defined in one page's CSS only applies after that page has been visited. Anything used on more than one page belongs in `styles/components.css`. This has caused several bugs already.

## Main features (all working)

Dashboard, Combat tracker, Encounter builder (DMG XP budgets and random encounters), Party panel (each character tracked in the app or on the player's own sheet), NPC generator and roster, Journal with an in-world calendar, Loot generator with saved piles, Stat Blocks, Items, Reference (conditions, rules, spells), Campaign settings and App settings. `README.md` describes each in detail and is up to date.

Details that are easy to break:

- **NPCs:**
  - Every field can be locked or re-rolled, field by field or a whole section at once. Locks are saved on the NPC.
  - Alignment rolls are weighted by occupation.
  - An unsaved NPC asks to save or discard before you leave the page or switch campaigns (`useBlocker` plus the leave guard).
  - NPCs can be marked dead. Adding one to combat also saves it to the roster.
- **Combat:**
  - The HP dialog uses `NumberWheel`, a scroll-wheel number input you can also type into. Bigger numbers sit below; it follows the system's scroll direction, and dragging follows the pointer.
  - Beside it, a floating stat block highlights damage vulnerabilities, resistances and immunities (red / amber / amber, one yellow pulse).
  - Ending combat offers to mark downed NPCs dead and award XP.
  - Players' initiative is never rolled automatically, and party members have no initiative bonus field.
- **Homebrew:** stat blocks, spells and items. Use the **Add stat block**, **Add spell** and **Add homebrew item** buttons; each opens a form editor with a live preview and a **Copy & paste** option. The parsers are `lib/statblockParser.js`, `lib/spellParser.js` and `lib/itemParser.js`:
  - They read 2014 and 2024 layouts, table-style ability rows, and labels on their own lines.
  - They skip page clutter: ads, "Source:" lines, breadcrumbs and image file names.
  - Each returns `{ form, warnings }`. `formTo*` and `*ToForm` convert the form to the saved shape and back, and that round trip is lossless.
  - Homebrew stat blocks and spells are stored per campaign in `campaign.homebrew.{monsters, spells}`, in the SRD API's shape, with indexes prefixed `hb-`.
  - Homebrew items live in `campaign.loot.customItems`, which the loot generator rolls from.
- **Shared components worth reusing:**
  - `Autocomplete`: every dropdown in the app. It's strict unless you pass `allowCustom`, and its list floats above the page.
  - `ComboField`: a free-text autocomplete wrapper.
  - `Pickers`: the item and creature search boxes, which load results in pages as you scroll.
  - `Modal`: has an `aside` panel option.
  - `RollPopover`, `TagListEditor` (draggable chips that scroll sideways), `Masonry`, `Stepper` (hold to repeat), `ErrorBoundary`.

## Testing

There are no unit tests for the app. Verify changes in a real browser with throwaway Puppeteer scripts:

- Puppeteer isn't a project dependency. Install `puppeteer-core` in your scratchpad, not the project, and launch it with `executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe'` and `headless: true`. Puppeteer's own bundled browser wouldn't start on this machine.
- Keep the scripts in your scratchpad, not in the project. Run them against http://localhost:5173 when Caleb's dev server is up, or against `npm run preview` after a build.
- A typical script clears `localStorage`, creates a campaign on the welcome screen (`.welcome__input`), then drives the page.
- **Click like a user.** Use sidebar links (`a[href="#/npcs"]`) rather than `page.goto` with a hash, because `useBlocker` can't undo a back press to a history entry it didn't create.
- **Wait for loaded data.** Wait for the monster list (stat block fields say "Loading…" until it arrives), and for the right page's `.results-count` before reading it.
- To test the parsers on their own, bundle them with `npx esbuild <file> --bundle --format=esm --platform=node --outfile=<scratch>.mjs` and import the result in Node.
- Always run `npm run build` before reporting back.

## Environment gotchas

- **This folder is under OneDrive, and the Vite dev server sometimes misses file changes**, so Caleb ends up seeing old code. After editing, `touch` the changed files, and check `curl -s localhost:5173/src/<path>` serves the new code before testing or telling him something is done.
- **The shell is Git Bash on Windows.** Long `node -e "…"` one-liners full of backticks, `$`, `\b` or nested quotes get mangled, and complex `sed` commands can trip Claude Code's safety check. For multi-line or regex-heavy edits, use the Edit tool or write a small script file to the scratchpad and run that. Use Windows-style paths (`c:/Users/...`) when passing paths to tools like esbuild.
- **The app is client-only**, so other sites' pages can't be fetched (CORS). That's why homebrew comes in by paste rather than a direct "import from Roll20 or the wiki". Roll20 and dnd5e.wikidot were considered and rejected for legal reasons (terms of service, unlicensed content) and technical ones.

## Open ideas and loose ends

Mentioned or offered but not done. Check with Caleb before starting any.

- Homebrew is per campaign. Sharing it across campaigns was offered.
- Ally / Enemy marking on creatures and NPCs, for an "enemies left" count and to skip XP for allies automatically. Offered; the combat header currently says "N of M still standing".
- A player-side app that links to Party characters (placeholder text is already on the party form).
- Mythic and lair actions are pasted into the stat block notes; there's no structured place for them yet.
- Homebrew text boxes auto-grow using CSS `field-sizing: content`, which Firefox doesn't support yet.
- Not verified in a browser: editing or deleting a homebrew item from the Items page (it worked from the Loot page).
- A Firefox and mobile pass. Most testing has been in Chrome at 1440px wide or more.
