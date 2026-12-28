/**
 * WHICH PACKAGE A STORE LINE WAS SOLD ON — "Premium ticket", "Indian dinner",
 * "Non Peak" (user, 28 Dec 2026: the package picked in TravelQuoteGPT never
 * reached OPS, so nobody could tell a Premium ticket from the normal one).
 *
 * The store keeps it in `life_style_rates_packages`, in either of two columns:
 *   package_name "Premium ticket" / package_type "Per Pax"
 *   package_name "Package Type"   / package_type "Non Peak"
 * so both are read and the words that say nothing are dropped.
 *
 * It travels as a "Package: …" fact in ticket notes and itinerary
 * descriptions. Pure and client-safe.
 */
export const PACKAGE_FACT = 'Package:'

const SEP = ' · '

/** Words that name no choice: column headings, how it is charged, a head count. */
const GENERIC_RE = new RegExp(
  '^(?:' + [
    '(?:package|vehicle|visa|ticket)s?(?: (?:type|name))?',
    '(?:per|1) (?:person|pax|package|adult|child|unit)',
    'regular|standard|private|activity|visit|meal|adult|child|default|basic package|n ?a|non|null',
    'entrance(?: tickets?)?|admission(?: tickets?)?',
    '\\d+ ?(?:pax|persons?|people)',
  ].join('|') + ')$',
)

const key = (v: string) => v.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f\u1e00-\u1eff]+/g, ' ').trim()

/** "Peak - Per Person" → "Peak"; "Tea Explorer Package: Per Pax" → "Tea Explorer Package". */
function clean(raw: string | null | undefined): string | null {
  const v = String(raw ?? '')
    .replace(/·/g, '-')                                  // the notes separator
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*[-–:,(]*\s*\bper (?:person|pax)\b\s*\)?$/i, '')
    .replace(/^[\s\-–:,]+|[\s\-–:,]+$/g, '')
  return v && !GENERIC_RE.test(key(v)) ? v : null
}

/** What to show for a booked package, or null when it says nothing beyond the product name. */
export function packageLabel(
  packageName: string | null | undefined,
  packageType: string | null | undefined,
  productName?: string | null,
): string | null {
  const product = ` ${key(productName ?? '')} `
  const out: string[] = []
  for (const v of [clean(packageName), clean(packageType)]) {
    if (!v || product.includes(` ${key(v)} `)) continue    // the product name says it already
    if (out.some((o) => ` ${key(o)} `.includes(` ${key(v)} `))) continue
    out.push(v)
  }
  return out.length ? out.join(' / ').slice(0, 160) : null
}

/** The package written in ticket notes or an itinerary description. */
export function packageInNotes(notes: string | null | undefined): string | null {
  const part = String(notes ?? '').split(SEP).map((p) => p.trim()).find((p) => p.startsWith(PACKAGE_FACT))
  return part ? part.slice(PACKAGE_FACT.length).trim() || null : null
}

/** The same text without its package fact. */
export function withoutPackage(text: string | null | undefined): string {
  return String(text ?? '').split(SEP).filter((p) => !p.trim().toLowerCase().startsWith(PACKAGE_FACT.toLowerCase())).join(SEP)
}
