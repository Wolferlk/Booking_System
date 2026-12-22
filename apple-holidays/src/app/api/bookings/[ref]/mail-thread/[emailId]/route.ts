/**
 * GET /api/bookings/[ref]/mail-thread/[emailId]
 *
 * One email of the booking's thread: its stored HTML (shown in a sandboxed
 * frame), what could be read out of it (flights, hotels, day programme) and
 * how that compares with the booking in OPS. Read-only.
 */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { threadContext } from '@/lib/booking-mail-thread/guard'
import { checkBooking, extractMailFacts, readEmail } from '@/lib/booking-mail-thread/server'
import { normFlightNo, sameHotel } from '@/lib/booking-mail-thread/facts'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: { ref: string; emailId: string } }) {
  const ctx = await threadContext(params.ref)
  if ('error' in ctx) return ctx.error
  if (ctx.erpError) return buildApiError(ctx.erpError, 503)

  const id = Number(params.emailId)
  if (!ctx.emails.some(e => e.id === id)) return buildApiError('That email does not belong to this booking', 404)

  const email = await readEmail(id).catch(() => null)
  if (!email) return buildApiError('The email could not be read', 404)

  const facts = extractMailFacts(email.html)
  const b = ctx.booking
  const opsFlights = new Set(b.flights.map(f => normFlightNo(f.flightNo)))

  return buildApiSuccess({
    email,
    facts: {
      ...facts,
      flights: facts.flights.map(f => ({ ...f, onBooking: opsFlights.has(normFlightNo(f.no)) })),
      hotels: facts.hotels.map(h => ({ ...h, onBooking: b.accommodations.some(a => sameHotel(h.name, a.hotel)) })),
    },
    checks: checkBooking(b, email, facts),
  })
}
