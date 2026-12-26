/**
 * Special B2B flight-only bookings — storage + detection (no side effects).
 *
 * An Aahaas store order booked through the B2B AGENT PORTAL is a flight ticket
 * an agent bought for their own client: `aahaas_flight_bookingsv2.platform =
 * 'b2b'`, and the order has no hotel / tour / transport lines. It is imported
 * like any B2C order, but there is no trip for ops to run, and the WhatsApp on
 * file is usually the agent's own number (the same few numbers repeat across
 * dozens of these orders). So the guest automations — daily plans, feedback,
 * portal/ticket WhatsApp, the call-permission request, AI calls and the guest
 * emails (since 26 Dec 2026) — must not run for them.
 *
 * Enforcement is the per-booking Guest Autopilot switches (guest-auto-switches.ts),
 * which every sender already honours; `b2b-flight-only-apply.ts` turns them all OFF
 * once when a booking is first found to be flight-only. This module only keeps
 * the mark, so it is safe to import from anywhere (no WhatsApp/call imports).
 *
 *   b2b_flight_only:<REF>   { flightOnly, orderId, b2bUserId, otherLines, checkedAt, switchedOff?, emailsOffAt? }
 *
 * Written once per booking. Staff can still turn the switches back on by hand;
 * because the mark exists, the sweep never turns them off again.
 */
import { prisma } from '@/lib/prisma'
import { fetchB2bFlightFacts } from '@/lib/b2c-db'

export const FLIGHT_ONLY_PREFIX = 'b2b_flight_only:'
export const FLIGHT_ONLY_ACTOR = 'auto (B2B flight-only)'
export const FLIGHT_ONLY_REASON = 'Special B2B flight-only booking (agent portal) — no automatic guest WhatsApp, AI calls or emails'
/** Shown wherever a send is skipped for this reason. */
export const FLIGHT_ONLY_SKIP = 'Special B2B flight-only booking — no automatic WhatsApp or AI calls'

export interface FlightOnlyMark {
  flightOnly: boolean
  orderId: number
  b2bUserId: number | null
  /** Non-flight lines on the order when checked (0 for a flight-only file). */
  otherLines: number
  checkedAt: string
  /** Set when the switches were turned off because of this mark. */
  switchedOff?: { at: string; notes: string[] }
  /**
   * When the Guest email switch was handled. Marks from before 26 Dec 2026 have
   * none: the sweep turns email off for them once, then sets this.
   */
  emailsOffAt?: string
}

export type FlightOnlyFact = Omit<FlightOnlyMark, 'checkedAt' | 'switchedOff' | 'emailsOffAt'>

const keyOf = (ref: string) => ref.trim().toUpperCase()

function parse(v: string | null | undefined): FlightOnlyMark | null {
  if (!v) return null
  try { return JSON.parse(v) as FlightOnlyMark } catch { return null }
}

export async function getFlightOnlyMark(bookingRef: string): Promise<FlightOnlyMark | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: FLIGHT_ONLY_PREFIX + keyOf(bookingRef) } })
  return parse(row?.value)
}

/** True when this booking is marked as a special B2B flight-only booking. Never throws. */
export async function isB2bFlightOnly(bookingRef: string): Promise<boolean> {
  try {
    return (await getFlightOnlyMark(bookingRef))?.flightOnly === true
  } catch {
    return false
  }
}

/** Marks for these refs (or all of them), keyed by upper-cased ref. */
export async function getFlightOnlyMarks(refs?: string[]): Promise<Map<string, FlightOnlyMark>> {
  const where = refs
    ? { key: { in: refs.map((r) => FLIGHT_ONLY_PREFIX + keyOf(r)) } }
    : { key: { startsWith: FLIGHT_ONLY_PREFIX } }
  if (refs && refs.length === 0) return new Map()
  const rows = await prisma.systemSetting.findMany({ where })
  const out = new Map<string, FlightOnlyMark>()
  for (const r of rows) {
    const m = parse(r.value)
    if (m) out.set(r.key.slice(FLIGHT_ONLY_PREFIX.length), m)
  }
  return out
}

export async function writeFlightOnlyMark(bookingRef: string, mark: FlightOnlyMark): Promise<void> {
  const key = FLIGHT_ONLY_PREFIX + keyOf(bookingRef)
  const value = JSON.stringify(mark)
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
}

/** The store order id behind a B2C booking ref ("16482" → 16482), or null. */
export function orderIdOf(bookingRef: string): number | null {
  const t = bookingRef.trim()
  if (!/^\d{1,10}$/.test(t)) return null
  const n = Number(t)
  return Number.isInteger(n) && n > 0 ? n : null
}

const CHUNK = 400

/**
 * Ask the store (read-only) which of these B2C refs are B2B flight-only.
 * Every ref with a numeric order id gets an answer; refs without one are left
 * out. Throws when the store cannot be read — callers decide what that means.
 */
export async function detectFlightOnly(bookingRefs: string[]): Promise<Map<string, FlightOnlyFact>> {
  const byOrder = new Map<number, string>()
  for (const ref of bookingRefs) {
    const id = orderIdOf(ref)
    if (id) byOrder.set(id, keyOf(ref))
  }
  const ids = Array.from(byOrder.keys())
  const out = new Map<string, FlightOnlyFact>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK)
    const facts = await fetchB2bFlightFacts(chunk)
    const seen = new Map(facts.map((f) => [Number(f.order_id), f]))
    for (const id of chunk) {
      const f = seen.get(id)
      const otherLines = Number(f?.other_lines ?? 0)
      out.set(byOrder.get(id)!, {
        flightOnly: !!f && Number(f.b2b_rows) > 0 && otherLines === 0,
        orderId: id,
        b2bUserId: f?.b2b_user_id != null ? Number(f.b2b_user_id) : null,
        otherLines,
      })
    }
  }
  return out
}
