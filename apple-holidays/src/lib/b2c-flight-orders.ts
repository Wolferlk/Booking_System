/**
 * B2C store orders that are flight tickets only — detected from the store's
 * order lines (flight lines, no hotel / tour / transfer lines), any platform:
 * a customer's own flight purchase and an agent-portal ticket alike.
 *
 * There is no trip to run on these, so the OPS Board leaves them out of the
 * WhatsApp call-request count (QA: "Call Request count should exclude flight
 * bookings"). Unlike the manual "Flight Only" mark (`flight-only.ts`) nothing
 * else on the row changes, and nothing is written anywhere.
 *
 * Read-only. Cached per order for 10 minutes. Fail-open: if the store cannot be
 * read, no booking is treated as a flight booking (the board counts exactly
 * what it counted before).
 */
import { fetchOrderLineMix } from '@/lib/b2c-db'
import { isB2cBooking } from '@/lib/booking-source'

const FRESH_MS = 10 * 60_000
const CHUNK = 400
const cache = new Map<number, { at: number; flightOnly: boolean }>()

const orderIdOf = (ref: string): number | null => {
  const t = ref.trim()
  if (!/^\d{1,10}$/.test(t)) return null
  const n = Number(t)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Upper-cased refs, of the B2C bookings given, whose store order is flight-only. Never throws. */
export async function loadB2cFlightOrders(bookings: { bookingRef: string; agent?: string | null }[]): Promise<Set<string>> {
  const out = new Set<string>()
  const now = Date.now()
  const byOrder = new Map<number, string>()
  for (const b of bookings) {
    if (!isB2cBooking(b.agent)) continue
    const id = orderIdOf(b.bookingRef)
    if (id) byOrder.set(id, b.bookingRef.trim().toUpperCase())
  }

  const missing: number[] = []
  for (const [id, ref] of Array.from(byOrder)) {
    const hit = cache.get(id)
    if (hit && now - hit.at < FRESH_MS) { if (hit.flightOnly) out.add(ref) } else missing.push(id)
  }

  try {
    for (let i = 0; i < missing.length; i += CHUNK) {
      const chunk = missing.slice(i, i + CHUNK)
      const rows = await fetchOrderLineMix(chunk)
      const seen = new Map(rows.map(r => [Number(r.order_id), r]))
      for (const id of chunk) {
        const r = seen.get(id)
        const flightOnly = !!r && Number(r.flight_lines) > 0 && Number(r.other_lines) === 0
        cache.set(id, { at: now, flightOnly })
        if (flightOnly) out.add(byOrder.get(id)!)
      }
    }
  } catch (err) {
    console.error('[b2c-flight-orders] store unreadable, treating no booking as flight-only:', err)
  }
  return out
}
