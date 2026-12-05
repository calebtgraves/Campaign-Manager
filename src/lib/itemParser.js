/**
 * Reads a pasted item (D&D Beyond, Roll20, a wiki, a PDF or your notes) into the
 * campaign's homebrew item shape (the Loot page's homebrew pool).
 *
 *   parseItem(text) -> { form, warnings }
 *   formToItem(form, existing) -> item
 *   itemToForm(item) -> form
 *
 * Understands the usual second line, 2014 or 2024 style:
 *   "Weapon (any sword), rare (requires attunement)"
 *   "Wondrous item, uncommon (requires attunement by a wizard)"
 *   "Ring, Very Rare (Requires Attunement)"
 */
import { isJunkLine, normalizeText, toParagraphs } from './spellParser'
import { uid } from './util'

export const ITEM_RARITIES = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact']
export const ITEM_CATEGORIES = ['Armor', 'Weapon', 'Ammunition', 'Potion', 'Ring', 'Rod', 'Scroll', 'Staff', 'Wand', 'Wondrous Items', 'Adventuring Gear', 'Other']

export const EMPTY_ITEM_FORM = {
  name: '',
  kind: 'magic', // "magic" | "gear" | "trinket"
  category: 'Wondrous Items',
  type: '',
  rarity: 'Uncommon',
  attunement: false,
  attunementNote: '',
  valueGp: '',
  desc: '',
}

function categoryFor(type) {
  const t = type.toLowerCase()
  if (/^wondrous/.test(t)) return 'Wondrous Items'
  if (/^ammunition/.test(t)) return 'Ammunition'
  return ITEM_CATEGORIES.find((c) => t.startsWith(c.toLowerCase())) || (/armor|shield/.test(t) ? 'Armor' : /weapon|sword|axe|bow/.test(t) ? 'Weapon' : 'Other')
}

export function parseItem(raw) {
  const text = normalizeText(raw)
  const lines = text.split('\n').map((l) => (isJunkLine(l) ? '' : l.trim())) // clutter becomes blank lines
  const form = { ...EMPTY_ITEM_FORM }
  const warnings = []
  const nonEmpty = lines.map((l, i) => [l, i]).filter(([l]) => l)
  if (!nonEmpty.length) return { form, warnings: ['Nothing to read.'] }

  form.name = nonEmpty[0][0]
  const used = new Set([nonEmpty[0][1]])

  // The type / rarity / attunement line: one of the next few short lines naming a rarity.
  const rarityRe = /(very rare|uncommon|common|rare|legendary|artifact|rarity varies|varies)/i
  const typeEntry = nonEmpty.slice(1, 6).find(([l]) => l.length < 160 && rarityRe.test(l) && /,|\(/.test(l))
  if (typeEntry) {
    const [line, i] = typeEntry
    used.add(i)
    const rarity = line.match(rarityRe)[1].toLowerCase()
    form.rarity = ITEM_RARITIES.find((r) => r.toLowerCase() === rarity) || 'Rare'
    const att = line.match(/requires attunement(?:\s+(by [^)]+))?/i)
    form.attunement = !!att
    form.attunementNote = att?.[1]?.trim() || ''
    form.type = line.slice(0, line.toLowerCase().indexOf(rarity)).replace(/[,\s]+$/, '').trim()
    form.category = categoryFor(form.type)
    form.kind = 'magic'
  } else {
    warnings.push('No type / rarity line found (e.g. “Wondrous item, rare”). Treated as a magic item; check the rarity.')
  }

  // A "Cost" or "Value" line, if any (mostly for mundane gear).
  const value = text.match(/(?:^|\n)\s*(?:Cost|Value|Price)\s*:?\s*([\d,]+)\s*gp/i)
  if (value) form.valueGp = value[1].replace(/,/g, '')

  const rest = lines.filter((_, i) => !used.has(i)).filter((l) => !/^(Cost|Value|Price|Weight|Source|Tags)\s*:?\s/i.test(l))
  form.desc = toParagraphs(rest).join('\n\n')
  if (!form.desc) warnings.push('No description found.')
  return { form, warnings }
}

export function formToItem(form, existing = null) {
  const magic = form.kind === 'magic'
  return {
    ...(existing || {}),
    id: existing?.id || uid(),
    name: form.name.trim() || 'Unnamed item',
    kind: form.kind,
    category: magic ? form.category || 'Wondrous Items' : form.kind === 'gear' ? 'Adventuring Gear' : 'Trinket',
    type: form.type?.trim() || '',
    rarity: magic ? form.rarity : null,
    attunement: magic && !!form.attunement,
    attunementNote: magic && form.attunement ? form.attunementNote?.trim() || '' : '',
    valueGp: form.valueGp === '' || form.valueGp === null ? null : Number(form.valueGp),
    desc: form.desc || '',
  }
}

export function itemToForm(item) {
  return {
    ...EMPTY_ITEM_FORM,
    name: item.name || '',
    kind: item.kind || 'magic',
    category: item.category && ITEM_CATEGORIES.includes(item.category) ? item.category : 'Wondrous Items',
    type: item.type || '',
    rarity: item.rarity || 'Uncommon',
    attunement: !!item.attunement,
    attunementNote: item.attunementNote || '',
    valueGp: item.valueGp ?? '',
    desc: item.desc || '',
  }
}

/** The line under an item's name, e.g. "Weapon (any sword), rare (requires attunement by a paladin)". */
export function itemSubtitle(item) {
  if (item.kind !== 'magic') return item.type || (item.kind === 'trinket' ? 'Trinket' : 'Mundane item')
  const att = item.attunement ? ` (requires attunement${item.attunementNote ? ` ${item.attunementNote}` : ''})` : ''
  const type = item.type || (!item.category || item.category === 'Wondrous Items' ? 'Wondrous item' : item.category)
  return `${type}, ${(item.rarity || '').toLowerCase()}${att}`
}
