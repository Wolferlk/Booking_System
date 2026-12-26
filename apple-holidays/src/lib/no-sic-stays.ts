/**
 * Hotel stays with no SIC pickup — marked per booking, on the agenda page
 * (QA #24, reworked 2026-12-16 to the flow the boss asked for).
 *
 * The desk marks one of THIS booking's hotel stays "No SIC pickup". Every agenda
 * line at that stay then stops offering "SIC Tour" / "SIC Transfer"; "Private
 * Transfer + SIC Tour" stays, because that is how a guest from such a hotel
 * still joins the shared tour. Replaces the global Settings → "Hotels with no
 * SIC" list (lib/no-sic-hotels.ts), which is no longer read.
 *
 * Stored in one `system_settings` row per booking (key `agenda_no_sic_{ref}`),
 * so there is no schema change. A stay is identified by its normalised hotel
 * name + check-in date, not the accommodation row id: an amendment rewrites the
 * accommodation rows wholesale, and the mark should survive that as long as the
 * stay itself is unchanged. Marking never changes an agenda line by itself; the
 * "Switch" buttons only change the draft, and the operator presses Save.
 *
 * Pure — shared by the API route and the agenda page.
 */
import { normalizeHotelName } from './hotel-match'
import { namesHotel } from './no-sic-hotels'

export { SIC_PICKUP_TYPES, isSicPickupType } from './no-sic-hotels'

export const NO_SIC_STAYS_PREFIX = 'agenda_no_sic_'
export const noSicStaysSettingKey = (bookingRef: string) => `${NO_SIC_STAYS_PREFIX}${bookingRef}`

export interface StayLike {
  hotel: string
  checkIn: string
  checkOut: string
  city?: string | null
}

export interface MovementLike {
  date: string
  fromPoint?: string | null
  toPoint?: string | null
}

export interface NoSicStayMark {
  /** stayKeyOf(stay) — normalised hotel + check-in date. */
  key: string
  hotel: string
  checkIn: string   // YYYY-MM-DD
  checkOut: string  // YYYY-MM-DD
  /** Optional reason, e.g. "outside Old Quarter pickup zone". */
  note: string
  /** Who marked it (name or email) and when (ISO). */
  by: string
  at: string
  /** Not marked here: the hotel is on the Agenda Settings list (lib/agenda-settings.ts). Never stored. */
  fromList?: boolean
}

const day = (s: string | null | undefined) => String(s ?? '').slice(0, 10)
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** One stay's identity across amendments. */
export function stayKeyOf(s: { hotel: string; checkIn: string }): string {
  return `${normalizeHotelName(s.hotel)}::${day(s.checkIn)}`
}

export function parseNoSicStays(raw: string | null | undefined): NoSicStayMark[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw) as { stays?: unknown } | null
    const list = Array.isArray(v?.stays) ? (v!.stays as Record<string, unknown>[]) : []
    const seen = new Set<string>()
    const out: NoSicStayMark[] = []
    for (const m of list) {
      const hotel = str(m?.hotel)
      const checkIn = day(str(m?.checkIn, 30))
      if (!hotel || !checkIn) continue
      const key = stayKeyOf({ hotel, checkIn })
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        key, hotel, checkIn,
        checkOut: day(str(m?.checkOut, 30)),
        note: str(m?.note, 300),
        by: str(m?.by, 120),
        at: str(m?.at, 40),
      })
    }
    return out.slice(0, 60)
  } catch {
    return []
  }
}

export const serializeNoSicStays = (marks: NoSicStayMark[]) => JSON.stringify({ stays: marks })

/** Marks whose stay is no longer on the booking (hotel or check-in changed by an amendment). */
export function orphanMarks(marks: NoSicStayMark[], stays: StayLike[]): NoSicStayMark[] {
  const live = new Set(stays.map(stayKeyOf))
  return marks.filter(m => !live.has(m.key))
}

export interface NoSicMatch {
  stay: StayLike
  mark: NoSicStayMark
}

/**
 * The marked stay this agenda line is at, or null.
 *
 * 1. Its From / To point names one of the booking's hotels within that stay's
 *    dates (check-in to check-out, both days included). The route then decides:
 *    a marked hotel there → no SIC; an unmarked one → SIC is fine. A SIC coach
 *    can neither pick up nor drop off at a hotel outside its zone.
 * 2. Otherwise, the hotel the guest sleeps in that day (check-in ≤ day <
 *    check-out), else the one checking out that day.
 */
export function noSicStayFor(row: MovementLike, stays: StayLike[], marks: NoSicStayMark[]): NoSicMatch | null {
  if (!marks.length || !stays.length) return null
  const byKey = new Map(marks.map(m => [m.key, m]))
  for (const s of staysForRow(row, stays)) {
    const mark = byKey.get(stayKeyOf(s))
    if (mark) return { stay: s, mark }
  }
  return null
}

/**
 * The stays an agenda line is "at", by the rules above: every hotel its route
 * names (a transfer A → B is at both), else the one the guest sleeps in.
 */
export function staysForRow<S extends StayLike>(row: MovementLike, stays: S[]): S[] {
  const d = day(row.date)
  if (!d || !stays.length) return []
  const route = [row.fromPoint, row.toPoint].filter((t): t is string => !!t && !!t.trim())
  const named = route.length
    ? stays.filter(s => day(s.checkIn) <= d && d <= day(s.checkOut) && route.some(t => namesHotel(s.hotel, t)))
    : []
  if (named.length) return named
  const staying = stays.find(s => day(s.checkIn) <= d && d < day(s.checkOut))
    ?? stays.find(s => day(s.checkOut) === d)
  return staying ? [staying] : []
}

/**
 * What a SIC line becomes at a hotel with no SIC pickup: the guest is driven
 * privately to join the shared tour, or the shared transfer becomes private.
 */
const SWAP: Record<string, string> = {
  SIC_TOUR: 'PVT_TRANSFER_SIC_TOUR',
  SIC_TRANSFER: 'PVT_TRANSFER',
}
export const noSicSwapFor = (serviceType: string | null | undefined): string | null =>
  SWAP[String(serviceType ?? '')] ?? null
