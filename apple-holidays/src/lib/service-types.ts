/**
 * The single list of movement service types offered on the agenda (MC) screen.
 *
 * `ServiceType` in the Prisma schema is the storage side of this; everything a
 * user reads — the agenda dropdown, the ground board chips, the Word/PDF
 * exports, the MC report — labels those values from here so a new type only has
 * to be added in one place.
 *
 * Two of the values predate the current list and are reused rather than
 * duplicated: `INTERNAL_TOUR` is "Ticket Only" and `ACCOMMODATION` is
 * "Hotel Only". Renaming them would have meant migrating live rows for no gain.
 */

export const SERVICE_TYPE_VALUES = [
  'SIC_TOUR',
  'PVT_TOUR',
  'PVT_TRANSFER',
  'PVT_TRANSFER_TICKET',
  'PVT_TRANSFER_SPA',
  'INTERNAL_TOUR',
  'ACCOMMODATION',
  'MEAL_COUPON',
  'PVT_TRANSFER_SIC_TOUR',
  'OWN_ARRANGEMENT',
  'SIC_TRANSFER',
  'PVT_TRANSFER_MEAL',
  'FLIGHT',
] as const

export type ServiceTypeValue = (typeof SERVICE_TYPE_VALUES)[number]

/** Full labels — the agenda dropdown, exports and guest-facing documents. */
export const SERVICE_TYPE_LABELS: Record<string, string> = {
  SIC_TOUR:              'SIC Tour',
  PVT_TOUR:              'Private Tour',
  PVT_TRANSFER:          'Private Transfer',
  PVT_TRANSFER_TICKET:   'Private Transfer + Ticket',
  PVT_TRANSFER_SPA:      'Private Transfer + Spa',
  INTERNAL_TOUR:         'Ticket Only',
  ACCOMMODATION:         'Hotel Only',
  MEAL_COUPON:           'Meal Coupon',
  PVT_TRANSFER_SIC_TOUR: 'Private Transfer + SIC Tour',
  OWN_ARRANGEMENT:       'Own Arrangement or Booked with another vendor',
  SIC_TRANSFER:          'SIC Transfer',
  PVT_TRANSFER_MEAL:     'Private Transfer + Meal',
  FLIGHT:                'Flight',
}

/**
 * Short labels for dense views — report tables, board chips, PDF columns.
 *
 * "PVT" was expanded to "Private Transfer" everywhere by request: the movement
 * chart is read by guests and drivers, not only by the desk that wrote it, and
 * the abbreviation meant nothing to either. The stored `ServiceType` values are
 * untouched — this is a label change only.
 */
export const SERVICE_TYPE_SHORT_LABELS: Record<string, string> = {
  SIC_TOUR:              'SIC Tour',
  PVT_TOUR:              'Private Tour',
  PVT_TRANSFER:          'Private Transfer',
  PVT_TRANSFER_TICKET:   'Private Transfer + Ticket',
  PVT_TRANSFER_SPA:      'Private Transfer + Spa',
  INTERNAL_TOUR:         'Ticket',
  ACCOMMODATION:         'Hotel',
  MEAL_COUPON:           'Meal',
  PVT_TRANSFER_SIC_TOUR: 'Private Transfer + SIC Tour',
  OWN_ARRANGEMENT:       'Own Arr.',
  SIC_TRANSFER:          'SIC Transfer',
  PVT_TRANSFER_MEAL:     'Private Transfer + Meal',
  FLIGHT:                'Flight',
}

export function serviceTypeLabel(value: string | null | undefined): string {
  if (!value) return ''
  const near = SERVICE_TYPE_LABELS[value] ? null : matchBuiltInServiceType(value)
  return SERVICE_TYPE_LABELS[value] ?? (near ? SERVICE_TYPE_LABELS[near] : value.replace(/_/g, ' '))
}

// ─── Near-misses of a built-in type ─────────────────────────────────────────
// QA 18 Dec 2026: "Own Arrangement or Booked with another vendo" (one letter
// short) was saved once as a custom type, then offered in the dropdown next to
// the real one and picked 40 times. A typed type that is a built-in label with
// a slip — a letter or two off, or cut short — is that built-in type.

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '')

function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (cur[j] < best) best = cur[j]
    }
    if (best > cap) return cap + 1
    prev = cur
  }
  return prev[b.length]
}

/**
 * The built-in code a typed service type stands for — exact code or label (any
 * case / spacing), or a near-miss of a long label: ≤ 2 letters off, or the
 * label cut short by ≤ 3 letters. Short labels ("Flight", "SIC Tour") only
 * match exactly, so a genuinely different custom type is never swallowed.
 */
export function matchBuiltInServiceType(raw: string | null | undefined): ServiceTypeValue | null {
  const t = squash(String(raw ?? ''))
  if (!t) return null
  for (const code of SERVICE_TYPE_VALUES) {
    if (squash(code) === t || squash(SERVICE_TYPE_LABELS[code] ?? '') === t) return code
  }
  for (const code of SERVICE_TYPE_VALUES) {
    const label = squash(SERVICE_TYPE_LABELS[code] ?? '')
    if (label.length < 15) continue
    if (label.startsWith(t) && label.length - t.length <= 3) return code
    if (editDistance(t, label, 2) <= 2) return code
  }
  return null
}

export function serviceTypeShortLabel(value: string | null | undefined): string {
  if (!value) return ''
  return SERVICE_TYPE_SHORT_LABELS[value] ?? serviceTypeLabel(value)
}

/**
 * Types that carry a private vehicle we book — everything prefixed PVT plus the
 * legacy `PVT_TRANSFER`. Used where the UI treats private movements as a group.
 */
export function isPrivateTransferType(value: string | null | undefined): boolean {
  return String(value ?? '').startsWith('PVT_')
}

/** Types that run on a seat-in-coach basis. */
export function isSicType(value: string | null | undefined): boolean {
  const v = String(value ?? '')
  return v === 'SIC_TRANSFER' || v === 'SIC_TOUR' || v === 'PVT_TRANSFER_SIC_TOUR'
}

/**
 * Custom service types — anything typed into the agenda's Service Type box that
 * is not one of the built-in values is stored as the typed text itself (the
 * column is VARCHAR since prisma/sql/2026-09-25-agenda-custom-service-types.sql).
 * Every label lookup above already falls back to the raw value, so a custom
 * type reads as typed everywhere it is shown.
 */
export const CUSTOM_SERVICE_TYPE_MAX = 64

export function isBuiltInServiceType(value: string | null | undefined): boolean {
  return (SERVICE_TYPE_VALUES as readonly string[]).includes(String(value ?? ''))
}

/**
 * Map what an operator typed (or an API sent) to the value we store: a built-in
 * code when the text is one of the codes or its label (any case), otherwise the
 * tidied text itself. Empty → null, so callers pick their own default.
 */
export function normaliseServiceType(raw: unknown): string | null {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  if (isBuiltInServiceType(text)) return text
  return matchBuiltInServiceType(text) ?? text.slice(0, CUSTOM_SERVICE_TYPE_MAX)
}
