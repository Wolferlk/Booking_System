/**
 * D-7 amendment alert feed — the header popup (components/layout/d7-amendment-alert.tsx).
 *
 * `GET`  — bookings arriving within 7 days (or on tour) with an amendment
 *          nobody has acknowledged. Polled every minute, so it degrades to
 *          "no alerts" on failure.
 * `POST` — acknowledge `bookingRef`, `bookingRefs` or `all` (the caller's own
 *          feed only). Loud on failure.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { acknowledgeD7, listD7Amendments, type D7Viewer } from '@/lib/d7-amendments'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

function viewerFrom(session: unknown): D7Viewer {
  const user = (session as { user?: { role?: string; country?: string; countries?: string[] } } | null)?.user
  return { role: user?.role as UserRole, country: user?.country ?? null, countries: user?.countries ?? null }
}

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  try {
    return buildApiSuccess(await listD7Amendments(viewerFrom(session)))
  } catch (err) {
    console.error('[GET /api/bookings/d7-amendments]', err)
    return buildApiSuccess({ alerts: [], today: '', truncated: false })
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const viewer = viewerFrom(session)
  if (viewer.role === 'CLIENT') return buildApiError('Forbidden', 403)
  try {
    const body = await req.json().catch(() => ({} as Record<string, unknown>))
    const note = typeof body.note === 'string' ? body.note : null
    const refs: string[] | 'all' | null =
      body.all === true ? 'all'
        : Array.isArray(body.bookingRefs) ? body.bookingRefs.map(String)
        : typeof body.bookingRef === 'string' ? [body.bookingRef]
        : null
    if (!refs) return buildApiError('bookingRef, bookingRefs or all is required')
    const user = session.user as { name?: string | null }
    const result = await acknowledgeD7(refs, { name: user.name }, viewer, note)
    return buildApiSuccess(result, `${result.acknowledged.length} amended booking${result.acknowledged.length === 1 ? '' : 's'} acknowledged`)
  } catch (err) {
    console.error('[POST /api/bookings/d7-amendments]', err)
    return buildApiError(`Could not save the acknowledgement: ${err instanceof Error ? err.message : String(err)}`, 500)
  }
}
