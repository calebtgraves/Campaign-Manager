/**
 * Character options (the Character Options page and the builder's "Add a race / class…" editors):
 * races, subraces, classes, subclasses, backgrounds and feats from the SRD and homebrew, plus
 * expanded spell lists, and the DM's review of players' homebrew in a campaign.
 *
 * Homebrew is saved through the same forms as the app's editor (lib/characterOptionForms.js):
 * pasted text read by the app's parser (lib/characterOptionParser.js), fields, or both (fields
 * win), then fromForm, so an entry saved here is exactly one saved in the app.
 */
import { z } from 'zod'
import {
  backgroundFromForm,
  backgroundToForm,
  CASTER_TYPES,
  classFromForm,
  classToForm,
  emptyBackgroundForm,
  emptyClassForm,
  emptyFeatForm,
  emptyRaceForm,
  emptySubclassForm,
  featFromForm,
  featToForm,
  HIT_DICE,
  parseItems,
  PREPARE_TYPES,
  raceFromForm,
  raceToForm,
  SIZES,
  subclassFromForm,
  subclassToForm,
  similarOption,
} from '../../../src/lib/characterOptionForms'
import { parseOption } from '../../../src/lib/characterOptionParser'
import {
  backgroundDetails,
  backgroundSummary,
  classDetails,
  classSummary,
  featDetails,
  featSummary,
  raceDetails,
  raceSummary,
  subclassDetails,
  subraceDetails,
} from '../../../src/lib/characterOptions'
import { ABILITIES } from '../../../src/lib/character'
import { SECTION_NOUNS } from '../../../src/lib/library'
import { homebrewRequests, reviewHomebrew } from '../../domain/homebrewReview'
import { abilitySchema, languageSchema, optionKindSchema, playerLibrary, rulesFor, skillSchema, sourceOf, spellsFor, textView } from '../characterShared'
import { campaignId, ToolError } from '../shared'

/* ---------- the forms, per kind ---------- */

const KIND = {
  races: { empty: emptyRaceForm, toForm: (e, rules, o) => raceToForm(e, rules, o), fromForm: (f, rules, existing) => raceFromForm(f, rules, existing) },
  subraces: { empty: emptyRaceForm, toForm: (e, rules, o) => raceToForm(e, rules, o), fromForm: (f, rules, existing) => raceFromForm(f, rules, existing, { subrace: true }) },
  classes: { empty: emptyClassForm, toForm: (e, rules, o) => classToForm(e, rules, o), fromForm: (f, rules, existing, spellIndex) => classFromForm(f, rules, existing, spellIndex) },
  subclasses: { empty: emptySubclassForm, toForm: (e, rules, o) => subclassToForm(e, rules, o), fromForm: (f, rules, existing, spellIndex) => subclassFromForm(f, rules, existing, spellIndex) },
  backgrounds: { empty: emptyBackgroundForm, toForm: (e) => backgroundToForm(e), fromForm: (f, rules, existing) => backgroundFromForm(f, rules, existing) },
  feats: { empty: emptyFeatForm, toForm: (e) => featToForm(e), fromForm: (f, rules, existing) => featFromForm(f, existing) },
}

/** Every entry of a kind the user can see (SRD, theirs, shared), by index. Subraces and subclasses come from their parents. */
function entriesOf(kind, rules) {
  if (kind === 'subraces') return rules.list.races.flatMap((r) => (r.subraces || []).map((s) => ({ ...s, race: s.race || r.index })))
  if (kind === 'subclasses') return rules.list.classes.flatMap((k) => (k.subclasses || []).map((s) => ({ ...s, class: s.class || k.index })))
  return rules.list[kind]
}

const findEntry = (kind, rules, index) => entriesOf(kind, rules).find((e) => e.index === index) || null

function detailsOf(kind, entry, rules) {
  if (kind === 'races') return raceDetails(entry, rules)
  if (kind === 'subraces') return subraceDetails(entry, rules.races[entry.race] || { name: 'a race that isn’t available' }, rules)
  if (kind === 'classes') return classDetails(entry, rules)
  if (kind === 'subclasses') return subclassDetails(entry, rules.classes[entry.class] || { name: 'a class that isn’t available' }, rules)
  if (kind === 'backgrounds') return backgroundDetails(entry)
  return featDetails(entry)
}

function rowOf(kind, e, rules) {
  const base = { index: e.index, name: e.name, source: sourceOf(e) }
  if (kind === 'races') return { ...base, summary: raceSummary(e), ...(e.subraces?.length ? { subraces: e.subraces.map((s) => ({ index: s.index, name: s.name })) } : {}) }
  if (kind === 'subraces') return { ...base, race: rules.races[e.race]?.name || e.race, raceIndex: e.race }
  if (kind === 'classes') return { ...base, summary: classSummary(e), subclassFlavor: e.subclassFlavor, subclassLevel: e.subclassLevel, subclasses: (e.subclasses || []).map((s) => ({ index: s.index, name: s.name })) }
  if (kind === 'subclasses') return { ...base, class: rules.classes[e.class]?.name || e.class, classIndex: e.class }
  if (kind === 'backgrounds') return { ...base, summary: backgroundSummary(e) }
  return { ...base, summary: featSummary(e) }
}

/* ---------- field schemas (what the app's editor offers) ---------- */

const str = (d) => z.string().optional().describe(d)
const int = (d, min = 0, max = 99) => z.number().int().min(min).max(max).optional().describe(d)
const entryList = (what, withLevel) =>
  z
    .array(
      z.object({
        name: z.string().min(1),
        ...(withLevel ? { level: z.number().int().min(1).max(20) } : {}),
        desc: z.string().describe('Its rules text (Markdown); paragraphs separated by blank lines. The sheet reads limited uses ("once per long rest", "Once you use this trait, you can’t use it again until you finish a short or long rest", "a number of times equal to your Wisdom modifier") and, for homebrew, proficiencies ("You are proficient in Stealth") from it'),
        usesMax: z.number().int().min(0).max(99).optional().describe('Uses before it resets, when the text doesn’t say clearly (0 = no tracker); leave out to read the text'),
        usesReset: z.enum(['short', 'long']).optional().describe('When its uses come back (with usesMax)'),
      }),
    )
    .optional()
    .describe(`All its ${what}, replacing the current list. Entries keep their identity by name, so trackers on characters' sheets carry over.`)
const prerequisites = z.array(z.object({ ability: abilitySchema, minimum: z.number().int().min(1).max(30) })).optional()
const equipmentChoices = z
  .array(z.object({ label: z.string().describe('e.g. "(a) a rapier or (b) a shortsword"'), options: z.array(z.string()).min(2).describe('Each option as item text, e.g. "a rapier", "leather armor, longbow and 20 arrows"') }))
  .optional()
  .describe('Starting equipment choices, replacing the current ones')

const raceFields = {
  desc: str('Description (Markdown)'),
  speed: int('Walking speed in feet', 0, 120),
  size: z.enum(SIZES).optional(),
  bonuses: z.object(Object.fromEntries(ABILITIES.map((a) => [a, z.number().int().min(-4).max(4).optional()]))).optional().describe('Fixed ability score increases, e.g. { "dex": 2, "int": 1 }; replaces the current set'),
  freeBonuses: int('How many other ability scores of the player’s choice get +1 (half-elf: 2)', 0, 6),
  languages: z.array(languageSchema).optional().describe('Languages it always gives'),
  extraLanguages: int('Extra languages of the player’s choice', 0, 6),
  languageDesc: str('The Languages paragraph'),
  skills: z.array(skillSchema).optional().describe('Skill proficiencies it always gives'),
  extraSkills: int('Skill proficiencies of the player’s choice', 0, 6),
  traits: entryList('traits'),
}
const raceSchema = z
  .object({
    name: str('Name'),
    ...raceFields,
    age: str('The Age paragraph'),
    alignment: str('The Alignment paragraph'),
    sizeDesc: str('The Size paragraph'),
  })
  .describe('Race fields, as in the app’s editor')
const subraceSchema = z
  .object({ name: str('Name'), race: str('The index of the race it belongs to (SRD or homebrew), from list_character_options'), desc: raceFields.desc, bonuses: raceFields.bonuses, freeBonuses: raceFields.freeBonuses, languages: raceFields.languages, extraLanguages: raceFields.extraLanguages, skills: raceFields.skills, extraSkills: raceFields.extraSkills, traits: raceFields.traits })
  .describe('Subrace fields, as in the app’s editor. Its traits add to the race’s.')

const twentyInts = (d) => z.array(z.number().int().min(0).max(99)).length(20).optional().describe(`${d}: 20 numbers, one per class level`)
const classSchema = z
  .object({
    name: str('Name'),
    desc: str('Description (Markdown)'),
    hitDie: z.union(HIT_DICE.map((n) => z.literal(n))).optional().describe('6, 8, 10 or 12'),
    saves: z.array(abilitySchema).max(2).optional().describe('Saving throw proficiencies (two)'),
    armor: str('Armor proficiencies, comma-separated, e.g. "Light armor, Medium armor, Shields"'),
    weapons: str('Weapon proficiencies, comma-separated, e.g. "Simple weapons, Martial weapons"'),
    tools: str('Tool proficiencies, comma-separated'),
    skillCount: int('How many skills the player picks', 0, 8),
    skillOptions: z.array(skillSchema).optional().describe('The skills to pick from; empty = any skill'),
    equipment: str('Equipment it always gives, e.g. "an explorer’s pack, 4 javelins"'),
    equipmentChoices,
    casterType: z.enum(CASTER_TYPES.map((c) => c.value)).optional().describe('none, full (like a wizard), half (like a paladin) or pact (like a warlock); sets the usual slot table'),
    castAbility: abilitySchema.optional().describe('Spellcasting ability'),
    castLevel: int('The class level it starts casting at', 1, 20),
    prepares: z.enum(PREPARE_TYPES.map((p) => p.value)).optional().describe('none (knows a set number of spells), full (prepares ability mod + level), half (ability mod + half level)'),
    spellbook: z.boolean().optional().describe('Keeps a spellbook like a wizard'),
    cantrips: twentyInts('Cantrips known'),
    known: twentyInts('Spells known (0 for classes that prepare)'),
    slots: z.array(z.array(z.number().int().min(0).max(9)).length(9)).length(20).optional().describe('A custom slot table: 20 rows (class levels) of 9 numbers (slots per spell level). Leave out for the caster type’s usual table'),
    subclassFlavor: str('What its subclasses are called, e.g. "Martial Archetype"'),
    subclassLevel: int('The level it picks a subclass at', 1, 20),
    asiLevels: z.array(z.number().int().min(1).max(20)).optional().describe('Ability Score Improvement levels; usually [4, 8, 12, 16, 19]'),
    multiclass: prerequisites.describe('Multiclassing prerequisites'),
    multiclassAny: z.boolean().optional().describe('Any one of the prerequisites is enough (rather than all)'),
    features: entryList('class features, each with the level it’s gained at', true),
    subclassNames: z.array(z.string().min(1)).optional().describe('Subclasses to add as empty homebrew subclasses when saving (fill them in with save_homebrew_subclass)'),
    spellList: z.array(z.string().min(1)).optional().describe('Its spell list: spell names (SRD or homebrew), replacing the current list. Spells that name the class are on it too'),
  })
  .describe('Class fields, as in the app’s editor')

const subclassSchema = z
  .object({
    name: str('Name'),
    class: str('The index of the class it belongs to (SRD or homebrew)'),
    flavor: str('What it is, e.g. "Sacred Oath"; defaults to the class’s subclass name'),
    desc: str('Description (Markdown)'),
    features: entryList('features, each with the class level it’s gained at', true),
    spells: z
      .array(z.object({ level: z.number().int().min(1).max(20).describe('The class level they come at'), spells: z.array(z.string().min(1)).min(1).describe('Spell names') }))
      .optional()
      .describe('Always-prepared spells (domain / oath spells), replacing the current ones'),
    casts: z.boolean().optional().describe('Brings its own spellcasting (Eldritch Knight, Arcane Trickster: a third caster)'),
    castAbility: abilitySchema.optional(),
    castList: str('The class index whose spell list it uses, e.g. "wizard"'),
    castLevel: int('The class level it starts casting at', 1, 20),
  })
  .describe('Subclass fields, as in the app’s editor')

const backgroundSchema = z
  .object({
    name: str('Name'),
    desc: str('Description (Markdown)'),
    skills: z.array(skillSchema).optional().describe('Skill proficiencies (usually two)'),
    tools: str('Tool proficiencies, comma-separated'),
    languages: int('Languages of the player’s choice', 0, 6),
    equipment: str('Its equipment, e.g. "a holy symbol, a prayer book, 5 sticks of incense, 15 gp"'),
    equipmentChoices,
    featureName: str('The background feature’s name'),
    featureDesc: str('What the feature does'),
    personality: str('Suggested personality traits, one per line'),
    ideals: str('Suggested ideals, one per line, each optionally ending "(Lawful, Good)"'),
    bonds: str('Suggested bonds, one per line'),
    flaws: str('Suggested flaws, one per line'),
  })
  .describe('Background fields, as in the app’s editor')

const featSchema = z
  .object({
    name: str('Name'),
    desc: str('Its rules text. The sheet reads ability increases, speed, initiative, hit points, passive scores, saves, skills, languages, armor and limited uses from it'),
    prerequisites: prerequisites.describe('Ability score prerequisites'),
    prerequisiteText: str('Any other prerequisite, e.g. "Proficiency with medium armor"'),
    usesMax: int('Uses before it resets, if the text doesn’t say clearly (0 = no tracker)', 0, 99),
    usesReset: z.enum(['short', 'long']).optional().describe('When its uses come back'),
    abilityFrom: z.array(abilitySchema).optional().describe('Ability score increase: one ability (fixed) or several (the player picks one). Wins over the text'),
    abilityAmount: int('How much that increase is', 1, 2),
    skillCount: int('Skill proficiencies of the player’s choice', 0, 6),
    expertiseCount: int('Expertise picks', 0, 6),
    spells: z.array(z.string().min(1)).optional().describe('Spells it always gives (names), e.g. Fey Touched’s Misty Step. Replaces any spell choice'),
    spellLists: z.array(z.string()).optional().describe('For a spell choice like Magic Initiate: the class indexes whose lists the player picks from'),
    spellPicks: z.array(z.object({ level: z.number().int().min(0).max(9).describe('0 = cantrips'), count: z.number().int().min(1).max(6) })).optional().describe('For a spell choice: how many spells of each level'),
  })
  .describe('Feat fields, as in the app’s editor')

/* ---------- fields into the form ---------- */

/** Keeps the index of traits / features the entry already has (matched by name), so ids stay stable. */
const keepIndexes = (list, before = []) => list.map((e) => {
  const old = before.find((b) => b.index && b.name.toLowerCase() === e.name.trim().toLowerCase() && (b.level === undefined || e.level === undefined || Number(b.level) === e.level))
  return { ...(old ? { index: old.index } : {}), name: e.name, desc: e.desc, ...(e.level !== undefined ? { level: e.level } : {}), usesMax: e.usesMax !== undefined ? String(e.usesMax) : '', usesReset: e.usesReset || '' }
})

function applyFields(kind, form, fields, { rules, spells }) {
  const f = { ...form }
  const warnings = []
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === undefined) continue
    if (key === 'traits' || key === 'features') f[key] = keepIndexes(value, form[key])
    else if (key === 'bonuses') f.bonuses = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0, ...value }
    else if (key === 'equipmentChoices') f.equipmentChoices = value.map((c, i) => ({ id: `equipment:${i}`, label: c.label, choose: 1, options: c.options.map(parseItems) }))
    else if (kind === 'classes' && key === 'spellList') {
      const missing = value.filter((n) => !spells.find(n))
      if (missing.length) warnings.push(`Not found as spells (kept by name; add them with save_spell to make them usable): ${missing.join(', ')}`)
      f.spellList = value.join('\n')
    } else if (kind === 'subclasses' && key === 'spells') {
      const missing = value.flatMap((g) => g.spells).filter((n) => !spells.find(n))
      if (missing.length) warnings.push(`Not found as spells (kept by name; add them with save_spell): ${missing.join(', ')}`)
      f.spells = value.map((g) => `${g.level}: ${g.spells.join(', ')}`).join('\n')
    } else if (kind === 'feats' && key === 'spells') {
      f.spells = value.map((n) => {
        const s = spells.need(n)
        return { index: s.index, name: s.name, level: s.level }
      })
      f.spellsMode = value.length ? 'fixed' : 'none'
    } else if (kind === 'feats' && key === 'spellLists') {
      const bad = value.filter((i) => !rules.classes[i])
      if (bad.length) throw new ToolError(`Unknown class index: ${bad.join(', ')}. Use list_character_options with kind "classes".`)
      f.spellLists = value
      f.spellsMode = value.length ? 'choose' : f.spells?.length ? 'fixed' : 'none'
    } else if (key === 'castList' || key === 'class' || key === 'race') {
      if (key !== 'race' && value && !rules.classes[value]) throw new ToolError(`Unknown class “${value}”. Use list_character_options with kind "classes".`)
      if (key === 'race' && !rules.races[value]) throw new ToolError(`Unknown race “${value}”. Use list_character_options with kind "races".`)
      f[key] = value
    } else if (typeof value === 'number' && ['usesMax', 'skillCount', 'expertiseCount'].includes(key) && kind === 'feats') f[key] = String(value)
    else f[key] = value
  }
  return { form: f, warnings }
}

const optionSaveTool = (kind, schema) => ({ kind, schema })

export default function register(ctx) {
  const { tool, changeLibrary, db, userId } = ctx

  tool(
    'list_character_options',
    {
      title: 'List character options',
      description:
        'Races, subraces, classes, subclasses, backgrounds and feats a character can take: the SRD, the user’s homebrew, and homebrew their DMs share with them. Returns indexes for the character tools and get_character_option.',
      inputSchema: z.object({ kind: optionKindSchema.optional().describe('Default: all six'), query: z.string().optional().describe('Part of the name'), homebrewOnly: z.boolean().optional() }),
    },
    async ({ kind, query, homebrewOnly }) => {
      const { library } = await playerLibrary(ctx)
      const rules = await rulesFor(ctx, library)
      const q = query?.trim().toLowerCase()
      const out = {}
      for (const k of kind ? [kind] : Object.keys(KIND)) {
        out[k] = entriesOf(k, rules)
          .filter((e) => (!q || e.name.toLowerCase().includes(q)) && (!homebrewOnly || e.homebrew))
          .map((e) => rowOf(k, e, rules))
      }
      return out
    },
  )

  tool(
    'get_character_option',
    {
      title: 'Read a character option',
      description:
        'The full rules text of a race, subrace, class (with its class table and features), subclass, background or feat. For the user’s own homebrew it also returns `fields`: the editor’s current values, the shape the save_homebrew_* tools take.',
      inputSchema: z.object({ kind: optionKindSchema, index: z.string() }),
    },
    async ({ kind, index }) => {
      const { library } = await playerLibrary(ctx)
      const rules = await rulesFor(ctx, library)
      const entry = findEntry(kind, rules, index)
      if (!entry) throw new ToolError(`No ${SECTION_NOUNS[kind][0]} “${index}”. Use list_character_options.`)
      const own = entry.homebrew && !entry.shared
      return { index: entry.index, kind, source: sourceOf(entry), ...textView(detailsOf(kind, entry, rules)), ...(own ? { fields: KIND[kind].toForm(entry, rules) } : {}) }
    },
  )

  const saves = [
    optionSaveTool('races', raceSchema),
    optionSaveTool('subraces', subraceSchema),
    optionSaveTool('classes', classSchema),
    optionSaveTool('subclasses', subclassSchema),
    optionSaveTool('backgrounds', backgroundSchema),
    optionSaveTool('feats', featSchema),
  ]
  for (const { kind, schema } of saves) {
    const [one, many] = SECTION_NOUNS[kind]
    const parent = kind === 'subraces' ? 'race' : kind === 'subclasses' ? 'class' : null
    tool(
      `save_homebrew_${one}`,
      {
        write: true,
        title: `Save a homebrew ${one}`,
        description:
          `Adds a homebrew ${one} to the user’s library (usable by all their characters, and shared with their players if they’re a DM and the campaign shares ${many}), or edits one of theirs given its index. ` +
          `Give pasted text (read by the app’s parser), fields, or both: fields override the text. When editing, fields left out stay as they are; pasted text replaces the entry’s fields. ` +
          `copyFrom starts a new one from a copy of any ${one} (SRD or homebrew). ${parent ? `A ${one} must name its ${parent} (fields.${parent}). ` : ''}` +
          (kind === 'classes' ? 'Listing subclassNames adds empty subclasses to fill in. ' : '') +
          'Returns the saved entry’s summary and any parser warnings: check them, and read it back with get_character_option.',
        inputSchema: z.object({
          index: z.string().optional().describe(`One of the user’s homebrew ${many} ("hb-…") to edit`),
          copyFrom: z.string().optional().describe(`A ${one}’s index to start a new one from`),
          text: z.string().optional().describe(`A whole ${one} as copied from a page or PDF`),
          fields: schema.optional(),
          evenIfSimilar: z.boolean().optional().describe(`Add a new ${one} even though one of the user’s own has the same or a very similar name (normally refused, to avoid duplicates)`),
        }),
      },
      async ({ index, copyFrom, text, fields, evenIfSimilar }) => {
        if (!index && !text && !fields?.name && !copyFrom) throw new ToolError(`Give the ${one}’s text, fields with at least a name, or copyFrom.`)
        const { library, merge } = await playerLibrary(ctx)
        const spells = await spellsFor(library)
        const spellIndex = (name) => spells.find(name)?.index || null
        const { result } = await changeLibrary(async (own) => {
          // Rules with the latest of the user's own library (the shared part doesn't change here).
          const rules = await rulesFor(ctx, merge(own))
          const existing = index ? own[kind].find((e) => e.index === index) : null
          if (index && !existing) throw new ToolError(`No homebrew ${one} “${index}” of yours. Use list_character_options with homebrewOnly (DM homebrew can’t be edited; copy it with copyFrom).`)
          let form
          if (existing) form = KIND[kind].toForm(existing, rules)
          else if (copyFrom) {
            const source = findEntry(kind, rules, copyFrom)
            if (!source) throw new ToolError(`No ${one} “${copyFrom}” to copy. Use list_character_options.`)
            const copied = KIND[kind].toForm(source, rules, { copy: true })
            form = { ...copied, name: `${copied.name} (copy)` }
          } else form = KIND[kind].empty()
          let warnings = []
          if (text) {
            const parsed = parseOption(kind, text, rules)
            warnings = parsed.warnings
            // As the app's paste: the text replaces the form, keeping the parent and name it doesn't give.
            form = {
              ...parsed.form,
              name: parsed.form.name || form.name,
              ...(parent && (existing || !parsed.form[parent]) ? { [parent]: existing ? form[parent] : parsed.form[parent] || form[parent] } : {}),
              ...(kind === 'subclasses' && existing && !parsed.form.flavor ? { flavor: form.flavor } : {}),
              ...(kind === 'classes' && !parsed.form.spellList && form.spellList ? { spellList: form.spellList } : {}),
            }
          }
          const applied = applyFields(kind, form, fields, { rules, spells })
          form = applied.form
          warnings = [...warnings, ...applied.warnings]
          if (!String(form.name || '').trim()) throw new ToolError(`The ${one} needs a name.`)
          if (parent && !form[parent]) throw new ToolError(`Say which ${parent} this ${one} belongs to (fields.${parent}).`)
          const entry = KIND[kind].fromForm(form, rules, existing, spellIndex)
          // A new one that looks like one the user already has: most likely a duplicate (e.g. the
          // empty subclass a class's subclassNames added, which should be filled in by its index).
          const similar = !existing && !evenIfSimilar ? similarOption(kind, own[kind], entry) : null
          if (similar) {
            const what = `“${similar.entry.name}” (${similar.entry.index})${similar.empty ? ', still empty (added from its class’s subclassNames)' : ''}`
            throw new ToolError(`The user already has a homebrew ${one} ${what}${parent ? ` for the same ${parent}` : ''}. To fill it in or change it, call save_homebrew_${one} again with index: "${similar.entry.index}". To add a separate ${one} anyway, pass evenIfSimilar: true.`)
          }
          const list = existing ? own[kind].map((e) => (e.index === entry.index ? entry : e)) : [...own[kind], entry]
          let next = { ...own, [kind]: list }
          // A class's listed subclasses become homebrew subclasses of it (skipping names it already has).
          const added = []
          if (kind === 'classes') {
            const have = new Set(own.subclasses.filter((x) => x.class === entry.index).map((x) => x.name.toLowerCase()))
            for (const n of (form.subclassNames || []).filter((x) => !have.has(x.toLowerCase()))) {
              const sub = subclassFromForm({ ...emptySubclassForm(), name: n, class: entry.index, flavor: entry.subclassFlavor }, rules)
              added.push({ index: sub.index, name: sub.name })
              next = { ...next, subclasses: [...next.subclasses, sub] }
            }
          }
          const after = await rulesFor(ctx, merge(next))
          const saved = findEntry(kind, after, entry.index) || entry
          return {
            library: next,
            result: { saved: rowOf(kind, saved, after), ...(added.length ? { subclassesAdded: added, next: 'These subclasses are empty: fill each one in with save_homebrew_subclass and its index (not a new subclass).' } : {}), ...(warnings.length ? { warnings } : {}) },
          }
        })
        return result
      },
    )
  }

  tool(
    'delete_homebrew_option',
    {
      write: true,
      destructive: true,
      title: 'Delete a homebrew character option',
      description:
        'Deletes one of the user’s homebrew races, subraces, classes, subclasses, backgrounds or feats. Characters built with it keep their choices, but their sheets can’t work out what it gave them until something else is picked. Confirm with the user first.',
      inputSchema: z.object({ kind: optionKindSchema, index: z.string().describe('The homebrew index ("hb-…")') }),
    },
    async ({ kind, index }) => {
      const { result } = await changeLibrary((own) => {
        const entry = own[kind].find((e) => e.index === index)
        if (!entry) throw new ToolError(`No homebrew ${SECTION_NOUNS[kind][0]} “${index}” of yours. Use list_character_options with homebrewOnly.`)
        const orphans = kind === 'classes' ? own.subclasses.filter((s) => s.class === index).map((s) => s.name) : kind === 'races' ? own.subraces.filter((s) => s.race === index).map((s) => s.name) : []
        return {
          library: { ...own, [kind]: own[kind].filter((e) => e !== entry) },
          result: { deleted: entry.name, ...(orphans.length ? { note: `Its ${kind === 'classes' ? 'subclasses' : 'subraces'} (${orphans.join(', ')}) are still in the library but have nothing to belong to; delete them too if they’re no longer wanted.` } : {}) },
        }
      })
      return result
    },
  )

  /* ---------- expanded spell lists ---------- */

  tool(
    'get_expanded_spells',
    {
      title: 'Read expanded spell lists',
      description:
        'Spells added to classes’ spell lists (Tasha’s-style expanded spells, or the user’s own), which always count as on that class’s list. Includes those from DMs who share spells. Give a class index for one class.',
      inputSchema: z.object({ class: z.string().optional().describe('A class index, e.g. "wizard"') }),
    },
    async ({ class: classIndex }) => {
      const { library } = await playerLibrary(ctx)
      const lists = library.spellLists.filter((l) => !classIndex || l.class === classIndex)
      return lists.map((l) => ({ class: l.class, className: l.className, source: l.shared ? sourceOf(l) : 'yours', spells: l.spells.map((s) => s.name) }))
    },
  )

  tool(
    'set_expanded_spells',
    {
      write: true,
      title: 'Change a class’s expanded spells',
      description:
        'Adds spells to a class’s spell list (SRD or homebrew class), removes them, or replaces the whole addition, in the user’s own library. The spells then show as expanded spells for that class in the builder. Every spell must exist (search_spells; save_spell adds a homebrew one).',
      inputSchema: z.object({
        class: z.string().describe('The class index'),
        add: z.array(z.string()).optional().describe('Spell names or indexes to add'),
        remove: z.array(z.string()).optional().describe('Spell names or indexes to take off'),
        replace: z.array(z.string()).optional().describe('The whole list of added spells (instead of add / remove); [] clears it'),
      }),
    },
    async ({ class: classIndex, add = [], remove = [], replace }) => {
      const { library } = await playerLibrary(ctx)
      const rules = await rulesFor(ctx, library)
      const k = rules.classes[classIndex]
      if (!k) throw new ToolError(`Unknown class “${classIndex}”. Use list_character_options with kind "classes".`)
      const spells = await spellsFor({ ...library, spellLists: [] }) // without additions, as the app's editor
      const ref = (s) => ({ index: s.index, name: s.name })
      const { result } = await changeLibrary((own) => {
        const entry = own.spellLists.find((l) => l.class === classIndex)
        let list = replace ? replace.map((n) => ref(spells.need(n))) : [...(entry?.spells || [])]
        if (!replace) {
          for (const n of add) {
            const s = spells.need(n)
            if (!list.some((x) => x.index === s.index)) list.push(ref(s))
          }
          for (const n of remove) {
            const s = spells.find(n)
            list = list.filter((x) => x.index !== (s?.index ?? n) && x.name.toLowerCase() !== String(n).toLowerCase())
          }
        }
        const rest = own.spellLists.filter((l) => l !== entry)
        const spellLists = list.length ? [...rest, { index: `list-${classIndex}`, class: classIndex, className: k.name, spells: list, homebrew: true }] : rest
        return { library: { ...own, spellLists }, result: { class: k.name, expandedSpells: list.map((s) => s.name) } }
      })
      return result
    },
  )

  /* ---------- the DM's review of players' homebrew ---------- */

  tool(
    'list_homebrew_requests',
    {
      title: 'List players’ homebrew to review',
      description:
        'For a campaign the user runs as DM: homebrew from players’ own libraries that their characters use (races, classes, feats, spells, items…), with the DM’s decision on each (pending, approved, declined). Approved homebrew is shared with everyone in the campaign; declined stays on the character but is marked in red. Edited entries ask again.',
      inputSchema: z.object({ campaignId, status: z.enum(['pending', 'approved', 'declined']).optional() }),
    },
    async ({ campaignId: id, status }) => {
      const { requests } = await homebrewRequests(db, userId, id)
      return requests
        .filter((r) => !status || r.status === status)
        .map((r) => ({
          playerUserId: r.userId,
          player: r.playerName,
          character: r.characterName,
          section: r.section,
          what: SECTION_NOUNS[r.section]?.[0] || r.section,
          key: r.key,
          name: r.name,
          status: r.status,
          ...(r.changed ? { note: 'Changed since you approved it' } : {}),
          entry: r.entry,
        }))
    },
  )

  tool(
    'review_homebrew_request',
    {
      write: true,
      title: 'Approve or decline a player’s homebrew',
      description: 'For a campaign the user runs: approves (shares it with everyone in the campaign) or declines one piece of a player’s homebrew, from list_homebrew_requests. Declining something approved takes the approval back. Ask the DM first.',
      inputSchema: z.object({
        campaignId,
        playerUserId: z.string().describe('From list_homebrew_requests'),
        section: z.enum(['races', 'subraces', 'classes', 'subclasses', 'backgrounds', 'feats', 'spells', 'spellLists', 'items']),
        key: z.string().describe('From list_homebrew_requests'),
        decision: z.enum(['approve', 'decline']),
      }),
    },
    async ({ campaignId: id, playerUserId, section, key, decision }) => reviewHomebrew(db, userId, id, { userId: playerUserId, section, key, decision }),
  )
}
