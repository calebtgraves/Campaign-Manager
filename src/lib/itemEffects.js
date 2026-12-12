/**
 * What a magic item does on a character sheet, read from its text (SRD and homebrew alike):
 *  - its base armor or weapon, from the type line: "Armor (scale mail)", "Armor (shield)",
 *    "Weapon (longsword)"; generic ones ("Armor (light, medium, or heavy)", "Weapon (any)")
 *    name the kinds the player picks from when equipping it;
 *  - "+1 bonus to AC", "+2 bonus to attack and damage rolls", "+1 bonus to … saving throws" (not ones
 *    that only count sometimes: "+2 bonus to AC against ranged attacks");
 *  - set scores: "Your Strength score is 19", "your Strength score changes to a 21".
 * enrichItem() gives an item summary those effects, plus its base item's numbers (armor, damage),
 * so inventoryItem() copies them onto the sheet and derive() applies them while it's equipped.
 */

const ABILITY_NAMES = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' }
const ARMOR_KINDS = ['light', 'medium', 'heavy']

const text = (v) => (Array.isArray(v) ? v.join('\n') : String(v || ''))
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()

/** The type line: the SRD's first description line, or a homebrew item's type field. */
export function typeLineOf(item) {
  if (item.type) return item.type
  if (Array.isArray(item.desc)) return item.desc[0] || ''
  if (item.subtitle) return item.subtitle
  return text(item.desc).split('\n')[0]
}

/** A mundane armor or weapon whose name matches a type line's "(scale mail)": also "crossbow, light" = "light crossbow". */
function findBase(name, gear, kind) {
  const want = norm(name)
  const wantSorted = want.split(' ').sort().join(' ')
  return gear.find((g) => {
    if (kind === 'armor' ? !g.armor && g.armorCategory !== 'Shield' : !g.damage) return false
    const n = norm(g.name)
    return n === want || n.split(' ').sort().join(' ') === wantSorted || n === `${want} armor`
  })
}

/**
 * The effects of one item: { kind: 'armor' | 'shield' | 'weapon' | null, baseName, choose: ['light', …] | 'weapon' | null,
 * ac, attack, damage, saves, scores: { str: 21 } }. Null for an item that does none of these.
 */
export function itemEffects(item) {
  const line = typeLineOf(item)
  const body = text(item.desc)
  const fx = { kind: null, baseName: null, choose: null, ac: 0, attack: 0, damage: 0, saves: 0, scores: {} }

  const typed = line.match(/^\s*(armor|weapon)\s*(?:\(([^)]*)\))?/i)
  const category = String(item.category || '').toLowerCase()
  const kindWord = typed?.[1].toLowerCase() || (category === 'armor' ? 'armor' : category === 'weapon' || category === 'weapons' ? 'weapon' : null)
  const inner = (typed?.[2] || '').toLowerCase().trim()
  if (kindWord === 'armor') {
    if (/\bshield\b/.test(inner) || /\bshield\b/i.test(item.name) && !inner) fx.kind = 'shield'
    else {
      fx.kind = 'armor'
      const kinds = ARMOR_KINDS.filter((k) => new RegExp(`\\b${k}\\b`).test(inner))
      const notHide = /but not hide/.test(inner)
      if (!inner || inner === 'any' || kinds.length) fx.choose = { kinds: kinds.length ? kinds : ARMOR_KINDS, notHide }
      else fx.baseName = inner
    }
  } else if (kindWord === 'weapon') {
    fx.kind = 'weapon'
    if (!inner || /\bany\b/.test(inner) || /\bor\b|,/.test(inner)) fx.choose = { weapons: inner && !/^any$/.test(inner) ? inner : 'any' }
    else fx.baseName = inner
  }

  const n = (re) => Number(body.match(re)?.[1] || 0)
  // "+1 bonus to AC" (armor, shields, rings, cloaks); a +N shield or armor's name alone ("Shield, +2") counts too.
  fx.ac = n(/\+(\d+) bonus to (?:your )?(?:AC|Armor Class)(?! against)/i) || (fx.kind === 'armor' || fx.kind === 'shield' ? Number(String(item.name).match(/\+(\d)/)?.[1] || 0) : 0)
  const weaponBonus = n(/\+(\d+) bonus to attack and damage rolls/i) || (fx.kind === 'weapon' ? Number(String(item.name).match(/\+(\d)/)?.[1] || 0) : 0)
  fx.attack = weaponBonus
  fx.damage = weaponBonus
  fx.saves = n(/\+(\d+) bonus to (?:AC and |Armor Class and )?(?:all )?saving throws(?! against| made against)/i)
  for (const m of body.matchAll(/your (strength|dexterity|constitution|intelligence|wisdom|charisma) score (?:is|becomes|changes to)(?: an?)? (\d+)/gi)) {
    fx.scores[ABILITY_NAMES[m[1].toLowerCase()]] = Number(m[2])
  }

  const any = fx.kind || fx.ac || fx.attack || fx.saves || Object.keys(fx.scores).length
  return any ? fx : null
}

/** A base armor or weapon's numbers, as inventoryItem copies them. */
export function baseFields(base) {
  if (!base) return {}
  if (base.armorCategory === 'Shield') return { armorCategory: 'Shield', armor: base.armor || { base: 2 } }
  if (base.armor) return { armor: base.armor, armorCategory: base.armorCategory, stealthDisadvantage: base.stealthDisadvantage || false }
  if (base.damage) return { damage: base.damage, weaponCategory: base.weaponCategory, weaponRange: base.weaponRange, properties: base.properties || [] }
  return {}
}

/** The mundane armor or weapons a generic magic item can be (for the "which armor?" pick). */
export function baseOptions(fx, gear) {
  if (!fx?.choose) return []
  if (fx.kind === 'armor') {
    return gear.filter((g) => g.armor && g.armorCategory !== 'Shield' && fx.choose.kinds.includes(String(g.armorCategory).toLowerCase()) && !(fx.choose.notHide && /hide/i.test(g.name)))
  }
  if (fx.kind === 'weapon') {
    const words = fx.choose.weapons === 'any' ? null : norm(fx.choose.weapons).split(' ')
    return gear.filter((g) => g.damage && (!words || words.some((w) => w.length > 3 && norm(g.name).includes(w.replace(/s$/, '')))))
  }
  return []
}

/** An item summary (SRD magic item or homebrew) with its effects and its base item's numbers. */
export function enrichItem(item, gear = []) {
  if (!item || item.armor || item.damage) return item // mundane armor and weapons already carry their numbers
  const fx = itemEffects(item)
  if (!fx) return item
  const base = fx.baseName ? findBase(fx.baseName, gear, fx.kind === 'weapon' ? 'weapon' : 'armor') : null
  const shield = fx.kind === 'shield' ? gear.find((g) => g.armorCategory === 'Shield') || { armorCategory: 'Shield', armor: { base: 2 } } : null
  return { ...item, effects: fx, ...baseFields(base || shield) }
}

/**
 * An inventory entry brought up to date with its item's effects (entries saved before effects
 * existed, or added by the AI): the same entry when there's nothing to add. itemList: the item
 * list (getItemList); homebrew: the library's items.
 */
export function refreshEntry(entry, itemList = [], homebrew = []) {
  if (entry.source === 'own' || entry.effects !== undefined || entry.armor || entry.damage) return entry
  const item = entry.source === 'custom' ? homebrew.find((h) => h.id === entry.index) : itemList.find((x) => x.index === entry.index && x.source === entry.source)
  if (!item) return entry
  const gear = itemList.filter((x) => x.source === 'mundane')
  const rich = entry.source === 'custom' ? enrichItem(item, gear) : item
  return { ...entry, effects: rich.effects || null, ...baseFields(rich.armor || rich.damage ? rich : null) }
}
