/**
 * How many times a feature, trait or feat can be used, read from its rules text, so its
 * tracker can sit beside it on the sheet. Pure; used by derive().
 *
 * featureUses(text, ctx) → { max, reset: 'short' | 'long', pool } | null
 *   ctx: { mod(ability), profBonus, classLevel(name) → level, level (character level) }
 *   pool: true for a pool of points (Lay on Hands' hit points) rather than a few uses.
 *
 * Understood: "a number of times equal to your Charisma modifier (a minimum of once)",
 * "… equal to your proficiency bonus", "you can use this feature twice", "Once you use this
 * feature, you can't use it again until you finish a long rest", "a pool of … equal to your
 * paladin level × 5", "you have N charges / luck points / uses". Anything else shows no tracker.
 */
import { ABILITIES, ABILITY_NAMES } from './character'

const WORDS = { once: 1, twice: 2, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }
const BY_NAME = Object.fromEntries(ABILITIES.map((a) => [ABILITY_NAMES[a].toLowerCase(), a]))

const resetOf = (text) => (/short or long rest|short rest/i.test(text) ? 'short' : /long rest/i.test(text) ? 'long' : null)

export function featureUses(rawText, ctx) {
  const text = String(Array.isArray(rawText) ? rawText.join(' ') : rawText || '').replace(/\s+/g, ' ')
  if (!text) return null
  const reset = resetOf(text)

  // A pool of points: "a pool of healing power … equal to your paladin level × 5"
  const pool = text.match(/pool of [^.]*?equal to (?:five times )?your (\w+) level(?: (?:×|x|times) (\d+))?/i)
  if (pool) {
    const times = pool[2] ? Number(pool[2]) : /five times your/i.test(pool[0]) ? 5 : 1
    const lv = ctx.classLevel(pool[1]) || ctx.level
    return { max: lv * times, reset: reset || 'long', pool: true }
  }

  if (!reset) return null // without a rest to come back on, it isn't a limited use

  const byMod = text.match(/(?:a )?number of times equal to (?:1 \+ )?your (strength|dexterity|constitution|intelligence|wisdom|charisma) modifier/i)
  if (byMod) {
    const n = ctx.mod(BY_NAME[byMod[1].toLowerCase()]) + (/equal to 1 \+ your/i.test(byMod[0]) ? 1 : 0)
    return { max: Math.max(1, n), reset }
  }
  if (/number of times equal to your proficiency bonus/i.test(text)) return { max: ctx.profBonus, reset }

  const times = text.match(/you can use (?:this feature|this trait|this ability|it|this feat) (once|twice|one|two|three|four|five|\d+)(?: times)?/i)
  if (times) return { max: WORDS[times[1].toLowerCase()] || Number(times[1]) || 1, reset }

  // "you have 3 luck points", "it has 5 charges", "you have two uses"
  const charges = text.match(/(?:has|have) (\d+|one|two|three|four|five|six) (?:[a-z]+ )?(?:charges|points|uses)\b/i)
  if (charges) return { max: WORDS[charges[1].toLowerCase()] || Number(charges[1]), reset }

  // "N times per long rest", "once per short or long rest", "twice between long rests"
  const per = text.match(/\b(once|twice|one|two|three|four|five|\d+)(?: times?)? (?:per|each|a|between) (?:short or long |short |long )?rests?\b/i)
  if (per) return { max: WORDS[per[1].toLowerCase()] || Number(per[1]) || 1, reset }
  if (/once you use (?:this feature|this trait|this ability|it|this feat|this power)[^.]*(?:can(?:'|’)?t|cannot|can not) (?:use|do) (?:it|so|this) again until you finish a/i.test(text)) return { max: 1, reset }
  // "Once used, it recharges on a short or long rest", "Once used, you regain the use when you finish a long rest"
  if (/once used,? [^.]*(?:recharges?|regain|again)\b/i.test(text)) return { max: 1, reset }
  // "It recharges when you finish a long rest" / "you regain the use of it after a short rest" (no count given: one use)
  if (/(?:recharges?|regain (?:the |all |any )?(?:expended )?uses?(?: of (?:it|this \w+))?) (?:on|after|at|when you finish) a (?:short or long|short|long) rest/i.test(text)) return { max: 1, reset }
  // "You must then finish a short or long rest to use your Channel Divinity again."
  if (/must (?:then )?finish a [^.]*rest (?:before you can |to )(?:use|cast) (?:it|this \w+|your [\w' ]+)(?: in this way)? again/i.test(text)) return { max: 1, reset }
  return null
}
