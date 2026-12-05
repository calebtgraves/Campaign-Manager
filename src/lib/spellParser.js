/**
 * Reads a pasted spell (D&D Beyond, Roll20, a wiki, a PDF or your notes) into the
 * SRD API's spell shape, so homebrew spells work wherever SRD spells do.
 *
 *   parseSpell(text) -> { form, warnings }   editor fields
 *   formToSpell(form) -> spell                API-shaped spell
 *   spellToForm(spell) -> form                to edit a saved one
 *
 * 2014: "3rd-level evocation", "Evocation cantrip", "Casting Time: 1 action", "At Higher Levels."
 * 2024: "Level 3 Evocation (Sorcerer, Wizard)", "Evocation Cantrip (…)", "Using a Higher-Level Spell Slot."
 * D&D Beyond pages that put each label on its own line ("Level" / "3rd") work too.
 */
import { uid } from './util'

export const SCHOOLS = ['Abjuration', 'Conjuration', 'Divination', 'Enchantment', 'Evocation', 'Illusion', 'Necromancy', 'Transmutation']
export const LEVEL_NAMES = ['Cantrip', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th']

export const EMPTY_SPELL_FORM = {
  name: '',
  level: '1st',
  school: 'Evocation',
  castingTime: '1 action',
  ritual: false,
  range: '',
  components: 'V, S',
  material: '',
  duration: 'Instantaneous',
  concentration: false,
  classes: '',
  description: '',
  higherLevel: '',
}

/** Web page clutter in copied text: ad slots, source/tag lines, breadcrumbs, image file names. */
export function isJunkLine(line) {
  const l = line.trim()
  return /^(ad|ads|advertisement|sponsored)$/i.test(l) || /^(source|sources|tags|available for)\s*:/i.test(l) || /»|›/.test(l) || /\.(jpe?g|png|gif|webp)$/i.test(l)
}

export function normalizeText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[−‒–—](?=\s*\d)/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
}

/**
 * Lines of prose into paragraphs. Blank lines always split; otherwise a line that ends a
 * sentence (or a list item / table row) ends its paragraph and a line that doesn't is a
 * PDF wrap that continues on the next.
 */
export function toParagraphs(lines) {
  const out = []
  let cur = ''
  const flush = () => {
    if (cur.trim()) out.push(cur.trim())
    cur = ''
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      flush()
      continue
    }
    const listy = /^([-*•]|\d+\.|\|)/.test(line)
    if (listy) {
      flush()
      out.push(line.replace(/^•\s*/, '- '))
      continue
    }
    cur += (cur ? ' ' : '') + line
    if (/[.!?:)"]$/.test(line)) flush()
  }
  flush()
  return out
}

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

const LABEL = /^(Casting Time|Range(?:\/Area)?|Components|Duration|Level|School|Classes|Spell Lists?|Attack\/Save|Damage\/Effect|Damage Type)\s*:?\s*(.*)$/i

export function parseSpell(raw) {
  const text = normalizeText(raw)
  const lines = text.split('\n').map((l) => (isJunkLine(l) ? '' : l.trim())) // clutter becomes blank lines
  const form = { ...EMPTY_SPELL_FORM, range: '', components: '', duration: '', castingTime: '' }
  const warnings = []
  const used = new Set() // line indexes consumed by headers

  // Label: value, "Label value" or the label alone with its value on the next line.
  const labelled = {}
  lines.forEach((line, i) => {
    const m = line.match(LABEL)
    if (!m) return
    const key = m[1].toLowerCase().replace(/\/area$/, '').replace(/^spell lists?$/, 'classes')
    let value = m[2].replace(/^[.:]\s*/, '').trim() // "Spell Lists. Wizard" -> "Wizard"
    used.add(i)
    if (!value) {
      const next = lines.slice(i + 1).findIndex(Boolean)
      if (next >= 0) {
        value = lines[i + 1 + next]
        used.add(i + 1 + next)
      }
    }
    if (!(key in labelled)) labelled[key] = value
  })

  // Name: first line that isn't a label or the level line.
  const nameIndex = lines.findIndex((l, i) => l && !used.has(i))
  form.name = nameIndex >= 0 ? lines[nameIndex] : ''
  if (nameIndex >= 0) used.add(nameIndex)
  if (!form.name) warnings.push('No name found.')

  // Level and school
  let level = null
  let school = null
  let classesFromLevelLine = ''
  const schoolRe = SCHOOLS.join('|')
  lines.forEach((line, i) => {
    if (level !== null || used.has(i) && i !== nameIndex) return
    let m
    if ((m = line.match(new RegExp(`^(\\d)(?:st|nd|rd|th)[- ]level\\s+(${schoolRe})\\b(.*)$`, 'i')))) {
      level = Number(m[1])
      school = m[2]
      if (/ritual/i.test(m[3])) form.ritual = true
    } else if ((m = line.match(new RegExp(`^Level\\s+(\\d)\\s+(${schoolRe})\\b(?:\\s*\\(([^)]*)\\))?`, 'i')))) {
      level = Number(m[1])
      school = m[2]
      classesFromLevelLine = m[3] || ''
    } else if ((m = line.match(new RegExp(`^(${schoolRe})\\s+cantrip\\b(?:\\s*\\(([^)]*)\\))?`, 'i')))) {
      level = 0
      school = m[1]
      classesFromLevelLine = m[2] || ''
    } else if ((m = line.match(new RegExp(`^(\\d)(?:st|nd|rd|th)\\s+level\\s+(${schoolRe})\\b`, 'i')))) {
      level = Number(m[1])
      school = m[2]
    } else return
    used.add(i)
  })
  if (level === null && labelled.level) {
    const t = labelled.level
    level = /cantrip/i.test(t) ? 0 : Number((t.match(/\d/) || [])[0] ?? NaN)
    if (Number.isNaN(level)) level = null
  }
  if (!school && labelled.school) school = SCHOOLS.find((s) => labelled.school.toLowerCase().startsWith(s.toLowerCase())) || labelled.school
  if (level === null) warnings.push('No spell level found (set to 1st).')
  else form.level = LEVEL_NAMES[level]
  if (school) form.school = school.charAt(0).toUpperCase() + school.slice(1).toLowerCase()
  else warnings.push('No school found.')

  // The usual fields
  form.castingTime = labelled['casting time'] || ''
  if (/ritual/i.test(form.castingTime)) {
    form.ritual = true
    form.castingTime = form.castingTime.replace(/\s*(or\s+)?\(?ritual\)?/i, '').trim()
  }
  form.range = labelled.range || ''
  const comps = labelled.components || ''
  const mat = comps.match(/\(([^)]+)\)/)
  form.material = mat ? mat[1].trim() : ''
  form.components = comps.replace(/\s*\([^)]*\)/, '').replace(/\*$/, '').trim()
  const dur = labelled.duration || ''
  form.concentration = /concentration/i.test(dur)
  form.duration = dur.replace(/^concentration,?\s*/i, '').replace(/^\w/, (c) => c.toUpperCase())
  form.classes = (labelled.classes || classesFromLevelLine).replace(/\.$/, '')
  for (const [k, label] of [
    ['castingTime', 'casting time'],
    ['range', 'range'],
    ['components', 'components'],
    ['duration', 'duration'],
  ])
    if (!form[k]) warnings.push(`No ${label} found.`)

  // Description: everything else; higher-level text goes to its own field.
  const rest = lines.filter((_, i) => !used.has(i))
  const paragraphs = toParagraphs(rest).filter((p) => !/^(Source|Tags|Available For)\b/i.test(p))
  const desc = []
  const higher = []
  let inHigher = false
  for (const p of paragraphs) {
    const m = p.match(/^(At Higher Levels|Using a Higher-Level Spell Slot|Cantrip Upgrade)\.?\s*(.*)$/i)
    if (m) {
      inHigher = true
      if (m[2]) higher.push(m[2])
      continue
    }
    const lists = p.match(/^Spell Lists?\.\s*(.+)$/i)
    if (lists) {
      if (!form.classes) form.classes = lists[1].replace(/\(.*?\)/g, '').replace(/\.$/, '').trim()
      continue
    }
    ;(inHigher ? higher : desc).push(p)
  }
  form.description = desc.join('\n\n')
  form.higherLevel = higher.join('\n\n')
  if (!form.description) warnings.push('No description found.')
  return { form, warnings }
}

export function formToSpell(form, existing = null) {
  const level = Math.max(0, LEVEL_NAMES.indexOf(form.level))
  const components = String(form.components || '')
    .toUpperCase()
    .split(/[\s,]+/)
    .filter((c) => ['V', 'S', 'M'].includes(c))
  const name = form.name.trim() || 'Unnamed spell'
  return {
    index: existing?.index || `hb-${slug(name) || 'spell'}-${uid().slice(0, 6)}`,
    name,
    homebrew: true,
    level,
    school: { name: form.school?.trim() || 'Evocation' },
    casting_time: form.castingTime?.trim() || '1 action',
    ritual: !!form.ritual,
    range: form.range?.trim() || 'Self',
    components: components.length ? components : ['V'],
    material: components.includes('M') ? form.material?.trim() || undefined : undefined,
    duration: form.duration?.trim() || 'Instantaneous',
    concentration: !!form.concentration,
    classes: String(form.classes || '')
      .split(/[,;]/)
      .map((c) => c.trim())
      .filter(Boolean)
      .map((n) => ({ name: n.replace(/\b\w/g, (c) => c.toUpperCase()) })),
    desc: String(form.description || '')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean),
    higher_level: String(form.higherLevel || '')
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean),
    createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
  }
}

export function spellToForm(s) {
  return {
    ...EMPTY_SPELL_FORM,
    name: s.name || '',
    level: LEVEL_NAMES[s.level ?? 1],
    school: s.school?.name || s.school || 'Evocation',
    castingTime: s.casting_time || '',
    ritual: !!s.ritual,
    range: s.range || '',
    components: (s.components || []).join(', '),
    material: s.material || '',
    duration: s.duration || '',
    concentration: !!s.concentration,
    classes: (s.classes || []).map((c) => c.name || c).join(', '),
    description: (s.desc || []).join('\n\n'),
    higherLevel: (s.higher_level || []).join('\n\n'),
  }
}
