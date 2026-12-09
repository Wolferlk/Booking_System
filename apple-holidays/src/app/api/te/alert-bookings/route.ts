/**
 * Booking facts for the AI Call Bot → Alerts tab filters. The alerts feed comes
 * from the TE service and only carries booking_ref, so country / agent / channel
 * are looked up here. Read-only.
 *
 * GET ?refs=VN1,IS2,VN41108~2  →  { [ref]: { country, agent, channel, arrival, departure } }
 * Extra-number refs ("VN41108~2") resolve to their base booking.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { detectCountryFromRef } from '@/lib/country-detection'
import { B2C_AGENT_NAME as B2C_AGENT } from '@/lib/booking-source'

export const dynamic = 'force-dynamic'

const ALLOWED_ROLES = ['TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']
const baseRef = (r: string) => r.trim().toUpperCase().replace(/~\d+$/, '')

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!ALLOWED_ROLES.includes(session.user.role)) return buildApiError('Forbidden', 403)

  const asked = (req.nextUrl.searchParams.get('refs') ?? '')
    .split(',').map(s => s.trim()).filter(Boolean).slice(0, 1000)
  if (!asked.length) return buildApiSuccess({})

  const bases = Array.from(new Set(asked.map(baseRef)))
  const rows = await prisma.booking.findMany({
    where: { bookingRef: { in: bases } },
    select: { bookingRef: true, operationCountry: true, agent: true, arrivalDate: true, departureDate: true },
  })
  const byRef = new Map(rows.map(r => [r.bookingRef.toUpperCase(), r]))

  const out: Record<string, {
    country: string | null; agent: string | null; channel: 'B2B' | 'B2C'
    arrival: string | null; departure: string | null
  }> = {}
  for (const ref of asked) {
    const b = byRef.get(baseRef(ref))
    const agent = b?.agent?.trim() || null
    out[ref] = {
      country:   (b?.operationCountry as string | undefined) ?? detectCountryFromRef(baseRef(ref)),
      agent,
      channel:   agent === B2C_AGENT ? 'B2C' : 'B2B',
      arrival:   b?.arrivalDate ? b.arrivalDate.toISOString().slice(0, 10) : null,
      departure: b?.departureDate ? b.departureDate.toISOString().slice(0, 10) : null,
    }
  }
  return buildApiSuccess(out)
}
