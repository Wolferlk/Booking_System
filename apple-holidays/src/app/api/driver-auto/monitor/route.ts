/**
 * GET /api/driver-auto/monitor — the monitor side of Driver-Auto. Read-only.
 *
 *   ?country=SRILANKA        fleet map: every app driver's position and what they are doing
 *   ?party=d-<id>|v-<id>     one driver / vendor: app usage, requests, trips, messages
 *   ?booking=<IS no. / ref>  one booking: its movements, drivers, and where they are now
 *   ?track=<dayId>           GPS route of one driver-day
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireDaStaff } from '@/lib/driver-auto/api-auth'
import { bookingNow, fleetLive, partyDetail, track } from '@/lib/driver-auto/monitor'
import { partnerServes } from '@/lib/driver-auto/server'
import { isDaCountry } from '@/lib/driver-auto/shared'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const staff = await requireDaStaff()
  if ('error' in staff) return buildApiError(staff.error, staff.status)
  const sp = req.nextUrl.searchParams

  try {
    const dayId = sp.get('track')
    if (dayId) {
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(dayId)) return buildApiError('Invalid day', 400)
      return buildApiSuccess({ points: await track(dayId) })
    }

    const party = sp.get('party')
    if (party) {
      const d = await partyDetail(party)
      if (!d) return buildApiError('Driver / vendor not found', 404)
      // Same country scope as the board.
      if (d.profile.country && !staff.countries.some(c => partnerServes(d.profile.country, c))) {
        return buildApiError('This driver is outside your account scope', 403)
      }
      return buildApiSuccess(d)
    }

    const booking = sp.get('booking')
    if (booking) {
      const r = await bookingNow(booking, staff.countries)
      if (!r) return buildApiError(`No booking found for "${booking.trim().slice(0, 40)}"`, 404)
      return buildApiSuccess(r)
    }

    const country = sp.get('country') ?? staff.countries[0]
    if (!isDaCountry(country)) return buildApiError('Unknown country', 400)
    if (!staff.countries.includes(country)) return buildApiError('This country is outside your account scope', 403)
    return buildApiSuccess(await fleetLive(country))
  } catch (err) {
    console.error('[driver-auto monitor]', err)
    return buildApiError(err instanceof Error ? err.message : 'Failed to load monitor', 500)
  }
}
