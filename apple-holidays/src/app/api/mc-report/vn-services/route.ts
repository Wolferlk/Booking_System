/**
 * MC Report → VN Services column. Read-only.
 *
 *   GET ?refs=A,B,C   services on each movement of these Vietnam bookings
 *
 * Bookings outside Vietnam or outside the user's country scope are skipped.
 * Adding / editing goes through /api/bookings/[ref]/vn-services, like the agenda.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { getVnSettings } from '@/lib/vn-services/settings'
import { loadServicesForRefs } from '@/lib/vn-services/server'

export const dynamic = 'force-dynamic'

const MAX_REFS = 400

export async function GET(req: NextRequest) {
  const g = await vnDeskGuard('agenda:read')
  if ('error' in g) return g.error

  const refs = Array.from(new Set(
    (req.nextUrl.searchParams.get('refs') ?? '').split(',').map(r => r.trim()).filter(Boolean),
  )).slice(0, MAX_REFS)
  if (!refs.length) return buildApiSuccess({ installed: true, switchedOn: true, byItem: {} })

  try {
    const settings = await getVnSettings()
    if (!settings.enabled) return buildApiSuccess({ installed: true, switchedOn: false, byItem: {} })

    const bookings = await prisma.booking.findMany({
      where: { bookingRef: { in: refs } },
      select: { bookingRef: true, operationCountry: true },
    })
    const vn = bookings
      .filter(b => b.operationCountry === 'VIETNAM' || (!b.operationCountry && /^VN/i.test(b.bookingRef)))
      .map(b => b.bookingRef)

    const { installed, byItem } = await loadServicesForRefs(vn)
    return buildApiSuccess({ installed, switchedOn: true, byItem })
  } catch (err) {
    console.error('[mc-report vn-services GET] failed:', err)
    return buildApiError('Could not load VN services', 500)
  }
}
