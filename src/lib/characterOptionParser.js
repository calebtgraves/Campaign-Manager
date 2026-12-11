/**
 * Reads a pasted race, subrace, class, subclass, background or feat (from a book, PDF, wiki or
 * notes) into the editor's form (lib/characterOptionForms.js). Like the other parsers it returns
 * { form, warnings }: it gets what it can, and everything can be checked and fixed afterwards.
 *
 * It looks for the usual 2014 layout: labelled lines ("Skill Proficiencies: …", "Hit Dice: …"),
 * "Name. Text" entries (racial traits), headings on their own line (class features), the class
 * table (rows starting "1st +2 …") and d-tables of personality traits, ideals, bonds and flaws.
 */
import { ABILITIES, ABILITY_NAMES } from './character'
import { featEffects } from './featEffects'
import { isJunkLine, normalizeText, toParagraphs } from './spellParser'
import { DEFAULT_ASI_LEVELS, emptyBackgroundForm, emptyClassForm, emptyFeatForm, emptyRaceForm, emptySubclassForm, SIZES } from './characterOptionForms'

const NUMBER_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }
const numberIn = (text) => {
  const m = String(text).match(/\b(\d+|an?|one|two|three|four|five|six)\b/i)
  return m ? Number(m[1]) || NUMBER_WORDS[m[1].toLowerCase()] || 0 : 0
}
const ABILITY_BY_NAME = Object.fromEntries(ABILITIES.flatMap((a) => [[ABILITY_NAMES[a].toLowerCase(), a], [a, a]]))
const abilityOf = (word) => ABILITY_BY_NAME[String(word).toLowerCase()] || ABILITY_BY_NAME[String(word).toLowerCase().slice(0, 3)]
const ORDINAL = /^(\d{1,2})(?:st|nd|rd|th)\b/i

function cleanLines(raw) {
  return normalizeText(raw)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => !isJunkLine(l))
}
const firstLine = (lines) => lines.find(Boolean) || ''
const paragraphs = (lines) => toParagraphs(lines).join('\n\n')

/** "Choose two from Arcana, History, and Insight" -> skill indexes found by name. */
const skillsIn = (text, rules) => rules.skills.filter((s) => new RegExp(`\\b${s.name}\\b`, 'i').test(text)).map((s) => s.index)
const languagesIn = (text, rules) => rules.languages.filter((l) => new RegExp(`\\b${l.name}\\b`, 'i').test(text)).map((l) => l.index)

/** "Strength 13 or higher" -> [{ ability: 'str', minimum: 13 }]. */
function prerequisitesIn(text) {
  const out = []
  for (const m of String(text).matchAll(/\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma|STR|DEX|CON|INT|WIS|CHA)\s*(?:score\s*(?:of)?\s*)?(\d{1,2})/gi)) out.push({ ability: abilityOf(m[1]), minimum: Number(m[2]) })
  return out
}

/**
 * Splits lines into labelled fields ("Label: value" or "Label. value") and the rest.
 * A field continues on following lines until a blank line or another label.
 */
function labelled(lines, labels, single = []) {
  const fields = {}
  const rest = []
  let current = null
  for (const line of lines) {
    const m = line.match(new RegExp(`^(${labels.join('|')})\\s*[:.]\\s*(.*)$`, 'i'))
    if (m) {
      current = labels.find((l) => new RegExp(`^${l}$`, 'i').test(m[1])) || m[1]
      fields[current] = m[2]
      if (single.includes(current)) current = null
      continue
    }
    if (!line) {
      current = null
      rest.push(line)
      continue
    }
    if (current && !/[.!?]$/.test(fields[current])) fields[current] += ` ${line}`
    else {
      current = null
      rest.push(line)
    }
  }
  return { fields, rest }
}

/** "Name. Text…" entries (racial traits, background features). */
function nameEntries(lines) {
  const entries = []
  const intro = []
  for (const line of lines) {
    const m = line.match(/^([A-Z][\w'’()\- ]{1,48}?)\.\s+(.+)$/)
    const titleish = m && m[1].split(/\s+/).length <= 6 && m[1].split(/\s+/).every((w) => /^[A-Z(]/.test(w) || /^(of|the|and|or|in|a|an|to|with|on|from|for)$/.test(w))
    if (titleish) entries.push({ name: m[1].trim(), lines: [m[2]] })
    else if (entries.length) entries[entries.length - 1].lines.push(line)
    else intro.push(line)
  }
  return { intro, entries: entries.map((e) => ({ name: e.name, desc: paragraphs(e.lines) })) }
}

/**
 * Headings on their own line followed by prose: class and subclass features.
 * A heading is short, Title Case and doesn't end a sentence.
 */
function headingSections(lines, isHeading = looksLikeHeading) {
  const sections = []
  const intro = []
  lines.forEach((line, i) => {
    const next = lines.slice(i + 1).find(Boolean) || ''
    if (line && isHeading(line) && next && !isHeading(next)) sections.push({ name: line.replace(/:$/, ''), lines: [] })
    else if (sections.length) sections[sections.length - 1].lines.push(line)
    else intro.push(line)
  })
  return { intro, sections: sections.map((s) => ({ name: s.name, desc: paragraphs(s.lines), text: s.lines.join(' '), lines: s.lines })) }
}
function looksLikeHeading(line) {
  const words = line.replace(/\([^)]*\)/g, '').trim().split(/\s+/)
  return line.length <= 48 && words.length <= 6 && !/[.,;!?]$/.test(line) && !ORDINAL.test(line) && words.every((w) => /^[A-Z0-9'’(-]/.test(w) || /^(of|the|and|or|in|a|an|to|with|on|from|for|at)$/.test(w))
}

/** "At 6th level" / "Starting at 3rd level" / "Beginning at 10th level" -> 6 / 3 / 10. */
const levelIn = (text) => Number(String(text).match(/\b(?:at|starting at|beginning at|when you reach|by)\s+(\d{1,2})(?:st|nd|rd|th)\s+level/i)?.[1] || 0)

/* ---------- feats ---------- */

function parseFeat(lines, rules) {
  const warnings = []
  const form = emptyFeatForm()
  form.name = firstLine(lines)
  const body = lines.slice(lines.indexOf(form.name) + 1)
  const { fields, rest } = labelled(body, ['Prerequisites?'], ['Prerequisites?'])
  const pre = fields['Prerequisites?'] || Object.entries(fields)[0]?.[1] || ''
  if (pre) {
    form.prerequisites = prerequisitesIn(pre)
    const other = pre.replace(/\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s*(\d{1,2})\s*(or higher)?/gi, '').replace(/^[\s,;]+|[\s,;]+$/g, '')
    if (other && !/^or$/i.test(other)) form.prerequisiteText = other.replace(/^or\s+/i, '')
  }
  form.desc = paragraphs(rest)
  if (!form.desc) warnings.push('No description found: add what the feat does.')
  // Spells picked from a class list (Magic Initiate): fill the editor's spell settings
  const fx = featEffects({ desc: form.desc })
  if (fx.abilities.choose) Object.assign(form, { abilityFrom: [...fx.abilities.choose.from], abilityAmount: fx.abilities.choose.amount })
  else if (Object.keys(fx.abilities.fixed).length === 1) Object.assign(form, { abilityFrom: Object.keys(fx.abilities.fixed), abilityAmount: Object.values(fx.abilities.fixed)[0] })
  if (fx.skills) form.skillCount = String(fx.skills)
  if (fx.expertise) form.expertiseCount = String(fx.expertise)
  const sc = fx.spellChoice
  const lists = sc ? sc.lists.filter((i) => !rules?.classes || rules.classes[i]) : []
  if (lists.length) Object.assign(form, { spellsMode: 'choose', spellLists: lists, spellPicks: sc.picks.map((p) => ({ ...p })) })
  return { form, warnings }
}

/* ---------- backgrounds ---------- */

/** Prose with "d8 Specialty" / "1 Blackmailer" roll tables turned into markdown tables. */
function withRollTables(lines) {
  const parts = []
  let text = []
  let rows = null
  const flush = () => {
    if (text.length) parts.push(paragraphs(text))
    text = []
  }
  for (const line of lines) {
    const head = line.match(/^(d\d+)\s+(.+)$/i)
    const row = rows && line.match(/^(\d+(?:[–-]\d+)?)[.)]?\s+(.+)$/)
    if (head) {
      flush()
      rows = [`| ${head[1]} | ${head[2]} |`, '| --- | --- |']
      parts.push(rows)
    } else if (row) rows.push(`| ${row[1]} | ${row[2]} |`)
    else {
      if (line) rows = null
      text.push(line)
    }
  }
  flush()
  return parts.map((x) => (Array.isArray(x) ? x.join('\n') : x)).filter(Boolean).join('\n\n')
}

const TABLE = /^d\d+\s+(Personality Traits?|Ideals?|Bonds?|Flaws?)\b/i

function parseBackground(lines, rules) {
  const warnings = []
  const form = emptyBackgroundForm()
  const title = firstLine(lines)
  form.name = title.replace(/^Background\s*:\s*/i, '').trim()
  let body = lines.slice(lines.indexOf(title) + 1)
  // A page's table of contents ("Fold", "Table of Contents", "Variants", "Spy"…) before the first prose.
  const toc = body.findIndex((l) => /^Table of Contents$/i.test(l))
  if (toc >= 0) {
    const end = body.findIndex((l, i) => i > toc && l && (!looksLikeHeading(l) || l.includes(':')))
    body = [...body.slice(0, toc).filter((l) => !/^Fold$/i.test(l)), ...body.slice(end < 0 ? body.length : end)]
  }
  // d-tables first: their rows start with a number.
  const tables = { personality: [], ideals: [], bonds: [], flaws: [] }
  const keyOf = (h) => (/personality/i.test(h) ? 'personality' : /ideal/i.test(h) ? 'ideals' : /bond/i.test(h) ? 'bonds' : 'flaws')
  const prose = []
  let table = null
  for (const line of body) {
    const head = line.match(TABLE)
    if (head) {
      table = keyOf(head[1])
      continue
    }
    if (table && /^\d+[.)]?\s+/.test(line)) tables[table].push(line.replace(/^\d+[.)]?\s+/, ''))
    // The next table's heading ("Ideals") on its own line is dropped, not added to the last row.
    else if (table && /^(Personality Traits?|Ideals?|Bonds?|Flaws?)$/i.test(line)) continue
    else if (table && line && tables[table].length && !/^(Feature|Suggested Characteristics)/i.test(line) && !TABLE.test(line) && !/[:]/.test(line.slice(0, 30))) tables[table][tables[table].length - 1] += ` ${line}`
    else {
      if (line) table = null
      prose.push(line)
    }
  }
  form.personality = tables.personality.join('\n')
  form.ideals = tables.ideals.join('\n')
  form.bonds = tables.bonds.join('\n')
  form.flaws = tables.flaws.join('\n')

  const { fields, rest } = labelled(prose, ['Skill Proficiencies', 'Tool Proficiencies', 'Languages', 'Equipment', 'Feature'], ['Feature'])
  if (fields['Skill Proficiencies']) form.skills = skillsIn(fields['Skill Proficiencies'], rules)
  else warnings.push('No skill proficiencies found.')
  if (fields['Tool Proficiencies'] && !/^none/i.test(fields['Tool Proficiencies'])) form.tools = fields['Tool Proficiencies'].replace(/\.$/, '')
  if (fields.Languages) form.languages = /choice/i.test(fields.Languages) ? numberIn(fields.Languages) : 0
  if (fields.Equipment) form.equipment = fields.Equipment.replace(/\.$/, '').replace(/,?\s*and\s+/g, ', ')
  // Feature: "Feature: Name" then its text, up to "Suggested Characteristics" or a d-table.
  const idx = rest.findIndex((l) => /^Suggested Characteristics/i.test(l))
  const before = idx < 0 ? rest : rest.slice(0, idx)
  if (fields.Feature) {
    form.featureName = fields.Feature.replace(/\.$/, '')
    // Text before the labelled lines is the background's description; after them, the feature's.
    const firstField = prose.findIndex((l) => /^(Skill Proficiencies|Tool Proficiencies|Languages|Equipment)s*:/i.test(l))
    const featureAt = prose.findIndex((l) => /^Features*:/i.test(l))
    form.desc = paragraphs(prose.slice(0, Math.max(0, firstField)))
    const tail = prose.slice(featureAt + 1)
    const end = tail.findIndex((l) => /^Suggested Characteristics/i.test(l) || TABLE.test(l))
    form.featureDesc = paragraphs(end < 0 ? tail : tail.slice(0, end))
  } else if (before.some((l) => /^Features?$/i.test(l))) {
    // Wiki layout: "Variants" (each a heading and text), then "Features" with one or more
    // headed features. The last feature is the background's; the others (a "Criminal Specialty"
    // to pick or roll) and the variants go in the description.
    const at = (re) => before.findIndex((l) => re.test(l))
    const featuresAt = at(/^Features?$/i)
    const variantsAt = at(/^Variants?$/i)
    const introEnd = [variantsAt, featuresAt].filter((i) => i >= 0)
    const intro = rest.slice(0, Math.min(...introEnd))
    const sectionsOf = (from, to) => headingSections(before.slice(from + 1, to), (l) => looksLikeHeading(l) && !/^\d/.test(l)).sections.filter((s) => s.text.trim())
    const variants = variantsAt >= 0 && variantsAt < featuresAt ? sectionsOf(variantsAt, featuresAt) : []
    const features = sectionsOf(featuresAt, before.length).map((s) => ({ ...s, desc: withRollTables(s.lines) }))
    const feature = features[features.length - 1]
    if (feature) {
      form.featureName = feature.name
      form.featureDesc = feature.desc
    } else warnings.push('No background feature found.')
    form.desc = [
      paragraphs(intro),
      ...features.slice(0, -1).map((s) => `**${s.name}.** ${s.desc}`),
      ...variants.map((s) => `**Variant: ${s.name}.** ${s.desc}`),
    ]
      .filter(Boolean)
      .join('\n\n')
  } else {
    const { intro, sections } = headingSections(before)
    const feature = sections.find((s) => /^Feature/i.test(s.name)) || sections[0]
    if (feature) {
      form.featureName = feature.name.replace(/^Feature:\s*/i, '')
      form.featureDesc = feature.desc
    } else warnings.push('No background feature found.')
    form.desc = paragraphs(intro)
  }
  if (!form.personality) warnings.push('No personality traits table found (d8 Personality Trait).')
  return { form, warnings }
}

/* ---------- races and subraces ---------- */

function parseRace(lines, rules, { subrace = false } = {}) {
  const warnings = []
  const form = emptyRaceForm()
  form.name = firstLine(lines)
  const body = lines.slice(lines.indexOf(form.name) + 1)
  const { intro, entries } = nameEntries(body)
  form.desc = paragraphs(intro)
  for (const e of entries) {
    const text = e.desc
    if (/^Ability Score (Increase|Improvement)/i.test(e.name)) {
      if (/each increase by 1|all increase by 1/i.test(text)) for (const a of ABILITIES) form.bonuses[a] = 1
      for (const m of text.matchAll(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) score (?:increases|increase) by (\d)/gi)) form.bonuses[abilityOf(m[1])] = Number(m[2])
      for (const m of text.matchAll(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma),? and (?:your )?(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) scores? (?:each )?increases? by (\d)/gi)) {
        form.bonuses[abilityOf(m[1])] = Number(m[3])
        form.bonuses[abilityOf(m[2])] = Number(m[3])
      }
      const free = text.match(/(one|two|three|\d) (?:other |different )?ability scores? of your choice (?:each )?increases? by 1/i)
      if (free) form.freeBonuses = numberIn(free[1])
      if (!ABILITIES.some((a) => form.bonuses[a]) && !form.freeBonuses) warnings.push('Couldn’t read the ability score increases: set them by hand.')
    } else if (/^Age$/i.test(e.name)) form.age = text
    else if (/^Alignment$/i.test(e.name)) form.alignment = text
    else if (/^Size$/i.test(e.name)) {
      form.sizeDesc = text
      form.size = SIZES.find((s) => new RegExp(`your size is ${s}`, 'i').test(text)) || form.size
    } else if (/^Speed$/i.test(e.name)) form.speed = Number(text.match(/(\d+)\s*feet/i)?.[1] || form.speed)
    else if (/^Languages$/i.test(e.name)) {
      form.languageDesc = text
      form.languages = languagesIn(text.split(/\.\s/)[0], rules)
      const extra = text.match(/(one|two|\d) (?:extra|other|additional) languages?/i)
      if (extra) form.extraLanguages = numberIn(extra[1])
    } else {
      const skill = text.match(/proficiency in the ([A-Z][a-z]+(?: [A-Z][a-z]+)?) skill/)
      if (skill) form.skills.push(...skillsIn(skill[1], rules))
      const anySkills = text.match(/proficiency in (one|two|three) skills? of your choice/i)
      if (anySkills) form.extraSkills = numberIn(anySkills[1])
      form.traits.push({ name: e.name, desc: text })
    }
  }
  if (!subrace && !entries.some((e) => /^Speed$/i.test(e.name))) warnings.push('No speed found: 30 feet assumed.')
  if (!subrace && !entries.some((e) => /^Size$/i.test(e.name))) warnings.push('No size found: Medium assumed.')
  if (subrace) form.speed = 30
  return { form, warnings }
}

/* ---------- classes ---------- */

const CLASS_LABELS = ['Hit Dice', 'Hit Points at 1st Level', 'Hit Points at Higher Levels', 'Armor', 'Weapons', 'Tools', 'Saving Throws', 'Skills']
const SUBCLASS_WORDS = /(Archetype|Tradition|College|Domain|Circle|Oath|Origin|Patron|Path|Conclave|Subclass|Order|School|Way)/i

/** Class table rows: "1st +2 Spellcasting, Arcane Recovery 3 2 — …" (tabs or spaces). */
const NONE = /^[—–-]?$/
const cellNumber = (c) => (/^\d+$/.test(String(c).trim()) ? Number(c) : 0)

/**
 * The class table, as rows of { level, features, cantrips, known, slots (9), pactSlots, pactLevel }.
 * A copied table keeps its tabs, so columns are read by their headings ("Cantrips Known",
 * "Infusions Known", "1st"…); without tabs, trailing numbers are taken as cantrips, spells known,
 * then slots, which is the usual order.
 */
function classTable(lines, raw) {
  const rawLines = String(raw || '').replace(/\r\n?/g, '\n').split('\n')
  const tabHead = rawLines.findIndex((l) => l.includes('\t') && /\bLevel\b/i.test(l) && /Features/i.test(l))
  const out = { rows: [], hasSlots: false, pact: false }
  const isRow = (l) => /^(\d{1,2})(?:st|nd|rd|th)\s+\+(\d)\b/i.test(l.trim())
  if (tabHead >= 0) {
    const cols = rawLines[tabHead].split('\t').map((c) => c.trim())
    const at = (re) => cols.findIndex((c) => re.test(c))
    const features = at(/^Features$/i)
    const cantrips = at(/Cantrips/i)
    const known = at(/^Spells Known/i)
    const slotCols = cols.map((c, i) => (/^\d(?:st|nd|rd|th)$/i.test(c) ? i : -1)).filter((i) => i >= 0)
    const pactCount = at(/^Spell Slots$/i)
    const pactLevel = at(/^Slot Level$/i)
    out.pact = pactLevel >= 0
    out.hasSlots = slotCols.length > 0 || out.pact
    for (const line of rawLines.filter(isRow)) {
      const cells = line.split('\t').map((c) => c.trim())
      const feat = cells[features >= 0 ? features : 2] || ''
      const slots = Array(9).fill(0)
      slotCols.forEach((i, n) => (slots[n] = cellNumber(cells[i])))
      if (out.pact) {
        const lv = Number(String(cells[pactLevel]).match(/\d/)?.[0] || 0)
        if (lv) slots[lv - 1] = cellNumber(cells[pactCount])
      }
      out.rows.push({
        level: Number(cells[0].match(/\d+/)[0]),
        features: NONE.test(feat) ? [] : feat.split(/,\s*/).map((f) => f.trim()).filter(Boolean),
        cantrips: cantrips >= 0 ? cellNumber(cells[cantrips]) : 0,
        known: known >= 0 ? cellNumber(cells[known]) : 0,
        slots,
      })
    }
    return out
  }
  // No tabs: "1st +2 Spellcasting, Hex Brew 3 2 2 — …"
  const head = lines.find((l) => /\bLevel\b/i.test(l) && /Proficiency|Prof\.?\s*Bonus|Features/i.test(l)) || ''
  const slotCount = (head.match(/\b\d(?:st|nd|rd|th)\b/gi) || []).length
  out.pact = /Slot Level/i.test(head)
  out.hasSlots = slotCount > 0
  for (const line of lines.filter(isRow)) {
    const m = line.match(/^(\d{1,2})(?:st|nd|rd|th)\s+\+\d\s+(.*)$/i)
    const tokens = (m?.[2] || '').split(/\s+/)
    const numbers = []
    while (tokens.length && /^(\d+|[—–-]|\d+d\d+|\+\d+|\d+(?:st|nd|rd|th))$/i.test(tokens[tokens.length - 1])) numbers.unshift(tokens.pop())
    const features = tokens.join(' ')
    const before = numbers.slice(0, Math.max(0, numbers.length - slotCount))
    let i = 0
    out.rows.push({
      level: Number(m[1]),
      features: !features || NONE.test(features) ? [] : features.split(/,\s*/).map((f) => f.trim()).filter(Boolean),
      cantrips: /Cantrips/i.test(head) ? cellNumber(before[i++]) : 0,
      known: /Spells Known/i.test(head) ? cellNumber(before[i++]) : 0,
      slots: [...numbers.slice(numbers.length - slotCount).map(cellNumber), ...Array(9).fill(0)].slice(0, 9),
    })
  }
  return out
}

/**
 * Subclass names from a "Specialty  Source" table under the subclass feature. Copied tables keep
 * their tabs; without them, rows are told apart by a sourcebook name after the subclass name.
 * Lines that only continue the source column (a second book, "Archived Unearthed Arcana") are skipped.
 */
const BOOKS = "(?:Player's Handbook|Tasha's|Xanathar's|Eberron|Unearthed Arcana|Sword Coast|Mythic Odysseys|Fizban's|Explorer's Guide|Guildmasters'|Van Richten's|Mordenkainen's|Dungeon Master's|Volo's|Strixhaven|Spelljammer|Planescape|Wildemount|Tal'Dorei|Book of Many Things|Bigby|Critical Role|Humblewood|Acquisitions)"
const NAME_BEFORE_BOOK = new RegExp(`^(.+?)\\s+${BOOKS}`, 'i')
const STARTS_WITH_BOOK = new RegExp(`^${BOOKS}`, 'i')

function subclassNamesIn(raw) {
  const rows = String(raw || '').replace(/\r\n?/g, '\n').split('\n')
  const head = rows.findIndex((l) => /^\s*[A-Z][\w ]*?\s+Source\s*$/.test(l))
  if (head < 0) return []
  const names = []
  for (const line of rows.slice(head + 1)) {
    if (!line.trim()) {
      if (names.length) break
      continue
    }
    if (/[.!?]$/.test(line.trim())) break
    const cells = line.split(/\t+/)
    const name = cells.length > 1 ? cells[0].trim() : line.trim().match(NAME_BEFORE_BOOK)?.[1]
    if (!name || /^Archived\b/i.test(name) || STARTS_WITH_BOOK.test(name)) continue
    if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name)
  }
  return names
}

function parseClass(lines, rules, raw) {
  const warnings = []
  const form = emptyClassForm()
  form.name = firstLine(lines)
  const body = lines.slice(lines.indexOf(form.name) + 1)
  const { fields } = labelled(body, CLASS_LABELS)
  const hd = String(fields['Hit Dice'] || '').match(/d(\d+)/)
  if (hd) form.hitDie = Number(hd[1])
  else warnings.push('No hit die found: d8 assumed.')
  const none = (t) => !t || /^none/i.test(t)
  if (!none(fields.Armor)) form.armor = fields.Armor.replace(/\.$/, '')
  if (!none(fields.Weapons)) form.weapons = fields.Weapons.replace(/\.$/, '')
  if (!none(fields.Tools)) form.tools = fields.Tools.replace(/\.$/, '')
  if (fields['Saving Throws']) form.saves = (fields['Saving Throws'].match(/Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma/gi) || []).map(abilityOf).slice(0, 2)
  else warnings.push('No saving throws found.')
  if (fields.Skills) {
    form.skillCount = numberIn(fields.Skills) || 2
    form.skillOptions = /\bany\b/i.test(fields.Skills) ? [] : skillsIn(fields.Skills, rules)
  }

  // Description: the prose between the name and the table or the first labelled line.
  const stop = body.findIndex((l) => /^(The \w+\s*(\t|Spell Slots)|Level\b|Class Features$|Hit Points$|Hit Dice\s*:)/i.test(l) || /^\d{1,2}(st|nd|rd|th)\s+\+\d/.test(l))
  form.desc = paragraphs(body.slice(0, stop < 0 ? 0 : stop).filter((l) => !/\bmulticlass/i.test(l)))

  // Starting equipment: "(a) a rapier or (b) a longsword" lines become choices, the rest fixed,
  // up to the next blank line.
  const eqStart = body.findIndex((l) => /^(Starting )?Equipment$/i.test(l))
  if (eqStart >= 0) {
    const fixed = []
    let id = 0
    for (const rawLine of body.slice(eqStart + 1)) {
      const line = rawLine.replace(/^[•*-]\s*/, '')
      if (!line) {
        if (fixed.length || form.equipmentChoices.length) break
        continue
      }
      if (/^(You start with|Alternatively)/i.test(line)) continue
      if (/\(a\)/i.test(line)) {
        const options = line
          .split(/\s*(?:,?\s*or\s*)?\([a-c]\)\s*/i)
          .map((s) => s.replace(/,\s*$/, '').trim())
          .filter(Boolean)
          .map((opt) => opt.split(/\s+and\s+/).map((name) => ({ index: name.toLowerCase().replace(/^(a|an|two|three|four|five|ten|twenty)\s+/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), name: name.replace(/^(a|an)\s+/i, ''), count: NUMBER_WORDS[name.split(' ')[0].toLowerCase()] || 1 })))
        form.equipmentChoices.push({ id: `equipment:${id++}`, label: line, choose: 1, options })
      } else if (line.length < 120 && !/[.!?:]$/.test(line)) fixed.push(line)
      else break
    }
    form.equipment = fixed.join(', ')
  }

  // The class table.
  const table = classTable(body, raw)
  if (!table.rows.length) warnings.push('No class table found (rows like “1st +2 …”): add features and their levels by hand.')
  for (const row of table.rows) {
    form.cantrips[row.level - 1] = row.cantrips
    form.known[row.level - 1] = row.known
  }
  if (table.rows.length && table.hasSlots) {
    // The table's own slots are kept; the caster type only matters for multiclassing.
    form.slots = Array.from({ length: 20 }, (_, i) => table.rows.find((r) => r.level === i + 1)?.slots || Array(9).fill(0))
    // Full casters outpace half casters: by level 3 they have 2nd-level slots (top slot > level / 4).
    const full = form.slots.some((s, i) => s.reduce((m, n, j) => (n ? j + 1 : m), 0) > Math.ceil((i + 1) / 4))
    form.casterType = table.pact ? 'pact' : full ? 'full' : 'half'
    form.castLevel = (table.rows.find((r) => r.slots.some(Boolean))?.level) || 1
  }
  form.asiLevels = table.rows.filter((r) => r.features.some((f) => /Ability Score Improvement/i.test(f))).map((r) => r.level)
  if (!form.asiLevels.length) form.asiLevels = [...DEFAULT_ASI_LEVELS]


  // Features: the table's names, found as headings in the text.
  const tableNames = new Map()
  for (const row of table.rows)
    for (const f of row.features) {
      const name = f.replace(/\s*\([^)]*\)$/, '').trim()
      if (!/Ability Score Improvement/i.test(name) && !/ feature$/i.test(name) && !tableNames.has(name.toLowerCase())) tableNames.set(name.toLowerCase(), { name, level: row.level })
    }
  const firstRow = body.findIndex((l) => /^\d{1,2}(?:st|nd|rd|th)\s+\+\d/i.test(l))
  const after = body.slice(Math.max(0, firstRow))
  // "Ability Score Improvement" is a heading too (so its text doesn't join the feature before it), then dropped.
  const isAsi = (line) => /^Ability Score Improvements?$/i.test(line.trim())
  const isFeatureHeading = (line) => isAsi(line) || tableNames.has(line.replace(/:$/, '').toLowerCase()) || (looksLikeHeading(line) && !/^(Class Features|Hit Points|Proficiencies|Equipment|Spellcasting Ability|Cantrips|Spell Slots)$/i.test(line) && !tableNames.size)
  const { sections } = headingSections(after.filter((l) => !/^(\d{1,2})(?:st|nd|rd|th)\s+\+\d/i.test(l)), isFeatureHeading)
  for (const s of sections) {
    if (isAsi(s.name)) continue
    const known = tableNames.get(s.name.toLowerCase())
    form.features.push({ name: s.name, level: known?.level || levelIn(s.text) || 1, desc: s.desc })
  }
  for (const { name, level } of tableNames.values()) if (!form.features.some((f) => f.name.toLowerCase() === name.toLowerCase())) form.features.push({ name, level, desc: '' })
  form.features.sort((a, b) => a.level - b.level)
  const missing = form.features.filter((f) => !f.desc).map((f) => f.name)
  if (missing.length) warnings.push(`No text found for ${missing.join(', ')}.`)

  // Subclass: the feature that picks it ("Arcane Tradition", "Bard College"). The table names it
  // in its "… feature" rows ("Arcane Tradition feature"); failing that, by the usual words.
  const markers = new Set(table.rows.flatMap((r) => r.features.filter((x) => / feature$/i.test(x)).map((x) => x.replace(/ feature$/i, '').toLowerCase())))
  const pick = form.features.find((f) => markers.has(f.name.toLowerCase())) || form.features.find((f) => SUBCLASS_WORDS.test(f.name) && f.level <= 3)
  if (pick) {
    form.subclassFlavor = pick.name
    form.subclassLevel = pick.level
    // A table of the subclasses ("Specialty  Source" / "Alchemist  Tasha's…") lists names to add;
    // it doesn't belong in the feature's text.
    form.subclassNames = subclassNamesIn(raw)
    if (form.subclassNames.length) pick.desc = pick.desc.split(/\n\n(?=[A-Z][\w ]* Source\b)/)[0]
  } else warnings.push('Couldn’t tell when the subclass is chosen: level 3 assumed.')

  // "You must have an Intelligence score of 13 or higher in order to multiclass…"
  const multi = body.find((l) => /\bmulticlass/i.test(l) && /\d{2}/.test(l))
  if (multi) {
    form.multiclass = prerequisitesIn(multi)
    form.multiclassAny = form.multiclass.length > 1 && /\d{2}\s*(?:or higher)?,?\s+or\s+/i.test(multi)
  }

  // Spellcasting: its ability, and whether spells are prepared.
  const spellcasting = form.features.find((f) => /^Spellcasting|^Pact Magic/i.test(f.name))
  if (spellcasting) {
    const ab = spellcasting.desc.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) is your spellcasting ability/i)
    if (ab) form.castAbility = abilityOf(ab[1])
    if (/prepare the list/i.test(spellcasting.desc)) form.prepares = /half your .* level/i.test(spellcasting.desc) ? 'half' : 'full'
    form.spellbook = /spellbook/i.test(spellcasting.desc)
    if (form.casterType === 'none') {
      form.casterType = 'full'
      warnings.push('Spellcasting found but no spell slot columns: full caster assumed.')
    }
  }
  return { form, warnings }
}

/* ---------- subclasses ---------- */

/**
 * A subclass's own spellcasting table ("Rogue Level  Cantrips Known  Spells Known  1st 2nd 3rd 4th"),
 * rows like "3rd  Mage Hand + 2  3  2 - - -" ("Mage Hand + 2" is three cantrips). Returns the 20 rows,
 * the level it starts at and the raw lines it took up, or null.
 */
function subclassCastTable(raw) {
  const rows = String(raw || '').replace(/\r\n?/g, '\n').split('\n')
  const head = rows.findIndex((l) => /\bLevel\b/i.test(l) && /\b1st\b/.test(l) && /Cantrips|Spells Known|\b1st\s+2nd\b/i.test(l))
  if (head < 0) return null
  const h = rows[head]
  const slotCount = (h.match(/\b\d(?:st|nd|rd|th)\b/g) || []).length
  const hasCantrips = /Cantrips/i.test(h)
  const hasKnown = /Spells Known/i.test(h)
  const table = Array.from({ length: 20 }, () => ({ cantrips: 0, known: 0, slots: Array(9).fill(0) }))
  const used = [h]
  if (head > 0 && /Spell|Slots/i.test(rows[head - 1]) && !/[.!?]\s*$/.test(rows[head - 1])) used.push(rows[head - 1])
  let first = 0
  for (const line of rows.slice(head + 1)) {
    const m = line.trim().match(/^(\d{1,2})(?:st|nd|rd|th)\s+(.*)$/i)
    if (!m || Number(m[1]) > 20 || /[a-z]{3,}\s*$/i.test(m[2])) {
      if (first) break
      continue
    }
    const level = Number(m[1])
    const cells = m[2].replace(/[A-Za-z][A-Za-z' ]*\+\s*(\d+)/g, (_, n) => String(Number(n) + 1)).trim().split(/\s+/).map((c) => cellNumber(c))
    const slots = cells.slice(cells.length - slotCount)
    const before = cells.slice(0, cells.length - slotCount)
    let i = 0
    table[level - 1] = { cantrips: hasCantrips ? before[i++] || 0 : 0, known: hasKnown ? before[i++] || 0 : 0, slots: [...slots, ...Array(9).fill(0)].slice(0, 9) }
    first ||= level
    used.push(line)
  }
  if (!first) return null
  // Levels past the table keep its last row.
  let last = table[first - 1]
  for (let i = first; i < 20; i++) table[i].slots.some(Boolean) || table[i].cantrips ? (last = table[i]) : (table[i] = { ...last, slots: [...last.slots] })
  return { table, first, used: new Set(used.map((l) => l.replace(/\s+/g, ' ').trim())) }
}

const SPELLCASTING_PARTS = /^(Cantrips|Spell Slots|Spells Known\b.*|Spellcasting Ability|Preparing and Casting Spells|Spellcasting Focus|Ritual Casting|Spell save DC\b.*|Spell attack modifier\b.*)$/i

function parseSubclass(lines, rules, raw) {
  const warnings = []
  const form = emptySubclassForm()
  const title = firstLine(lines)
  const cast = subclassCastTable(raw)
  const body = lines.slice(lines.indexOf(title) + 1).filter((l) => !cast?.used.has(l.replace(/\s+/g, ' ').trim()))
  // "Artificer: Armorer" -> the subclass is "Armorer", for the Artificer.
  const prefixed = title.match(/^([^:]{2,30}):\s*(.+)$/)
  form.name = prefixed ? prefixed[2].trim() : title
  // Bonus spells: rows like "1st bless, cure wounds" (under "Domain Spells", "Oath Spells"…).
  // The table's title and header row ("Armorer Spells" / "Artificer Level  Armorer Spells") are dropped.
  const spellRows = []
  const prose = []
  const isSpellHeader = (line) => /^(\w+ )?Level\b.*Spells$/i.test(line || '')
  body.forEach((line, i) => {
    const m = line.match(/^(\d{1,2})(?:st|nd|rd|th)\s+(?:level\s+)?([a-z][\w'’ ,/-]+)$/i)
    if (m && /,/.test(m[2]) && !/level/i.test(m[2])) spellRows.push(`${Number(m[1])}: ${m[2]}`)
    else if (isSpellHeader(line) || (/Spells$/i.test(line) && isSpellHeader(body[i + 1]))) return
    else prose.push(line)
  })
  form.spells = spellRows.join('\n')
  const { intro, sections } = headingSections(prose)
  form.desc = paragraphs(intro)
  let last = 1
  for (const s of sections) {
    if (/Spells$/i.test(s.name) && !s.desc.match(/[.!?]/)) continue
    // A spellcasting feature's parts ("Cantrips", "Spell Slots"…) stay inside it.
    const prev = form.features[form.features.length - 1]
    if (prev && /^Spellcasting$/i.test(prev.name) && SPELLCASTING_PARTS.test(s.name)) {
      prev.desc = `${prev.desc}\n\n${s.desc ? `**${s.name}.** ${s.desc}` : s.name}`
      continue
    }
    const level = levelIn(s.text) || last
    last = level
    form.features.push({ name: s.name, level, desc: s.desc })
  }
  if (!form.features.length) warnings.push('No features found: add them with their levels.')
  const all = body.join(' ')
  const cls = (prefixed && Object.values(rules.classes).find((k) => k.name.toLowerCase() === prefixed[1].trim().toLowerCase())) || Object.values(rules.classes).find((k) => new RegExp(`\\b${k.name}s?\\b`, 'i').test(all)) || Object.values(rules.classes).find((k) => k.subclassFlavor && new RegExp(`\\b${k.subclassFlavor}\\b`, 'i').test(all))
  if (cls) form.class = cls.index
  else warnings.push('Couldn’t tell which class this is for: pick it.')

  // Its own spellcasting (Arcane Trickster, Eldritch Knight): the table, ability and spell list.
  const spellcasting = form.features.find((f) => /^Spellcasting$/i.test(f.name))
  if (cast || (spellcasting && !cls?.spellcasting)) {
    form.casts = true
    if (cast) {
      form.castRows = cast.table
      form.castLevel = cast.first
    } else warnings.push('Spellcasting found but no spell slot table: the usual third-caster slots are used.')
    const text = spellcasting?.desc || all
    const ab = text.match(/(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) is your spellcasting ability/i)
    if (ab) form.castAbility = abilityOf(ab[1])
    const list = text.match(/\b([A-Za-z]+) spell list/i)?.[1]
    const listClass = list && Object.values(rules.classes).find((k) => k.name.toLowerCase() === list.toLowerCase())
    if (listClass) form.castList = listClass.index
    else warnings.push('Couldn’t tell which class’s spell list it uses: pick it.')
  }
  return { form, warnings }
}

export function parseOption(kind, raw, rules) {
  const lines = cleanLines(raw)
  if (kind === 'feats') return parseFeat(lines, rules)
  if (kind === 'backgrounds') return parseBackground(lines, rules)
  if (kind === 'races') return parseRace(lines, rules)
  if (kind === 'subraces') return parseRace(lines, rules, { subrace: true })
  if (kind === 'classes') return parseClass(lines, rules, raw)
  if (kind === 'subclasses') return parseSubclass(lines, rules, raw)
  throw new Error(`Unknown kind ${kind}`)
}
