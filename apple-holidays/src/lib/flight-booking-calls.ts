/**
 * Is this booking a flight booking, for WhatsApp call requests / AI calls?
 *
 * QA 18 Dec 2026: "call request no need to go to flight booking". A flight
 * ticket has no tour to call the guest about, so no call request is sent and
 * the OPS Board does not count one. Three ways a booking is a flight booking —
 * the same three the board's `flightBooking` / `hotelOnly` flags cover:
 *   1. the manual "Flight Only" mark on the booking (`Booking.flightOnly`);
 *   2. the special B2B flight-only mark (`b2b-flight-only.ts`);
 *   3. a B2C store order whose lines are flights only (`b2c-flight-orders.ts`).
 *
 * Read-only, never throws. Fail-open: if a source cannot be read the booking
 * is NOT treated as a flight booking (behaviour stays as before).
 */
import { prisma } from '@/lib/prisma'
import { isB2bFlightOnly } from '@/lib/b2b-flight-only'
import { loadB2cFlightOrders } from '@/lib/b2c-flight-orders'

export const FLIGHT_BOOKING_CALL_SKIP = 'Flight booking (air tickets only) — no WhatsApp call request or AI call'

export async function isFlightBookingForCalls(bookingRef: string): Promise<boolean> {
  try {
    if (await isB2bFlightOnly(bookingRef)) return true
    const b = await prisma.booking.findUnique({
      where: { bookingRef },
      select: { bookingRef: true, flightOnly: true, agent: true },
    })
    if (!b) return false
    if (b.flightOnly) return true
    const flights = await loadB2cFlightOrders([{ bookingRef: b.bookingRef, agent: b.agent }])
    return flights.has(b.bookingRef.trim().toUpperCase())
  } catch (err) {
    console.error('[flight-booking-calls] check failed, treating as not a flight booking:', err)
    return false
  }
}
