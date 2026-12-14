/**
 * The browsable D-7 amendment board — every booking amended inside D-7 (or on
 * tour, or finished in the last few days), acknowledged or not, with who took it.
 *
 * The alarm feed (`../route.ts`) empties itself as soon as a change is picked
 * up; this backs the permanent header icon so the week's late changes stay
 * reachable afterwards. Read-only — acknowledging still goes through
 * `POST /api/bookings/d7-amendments`.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { listD7Board, type D7Viewer } from '@/lib/d7-amendments'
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
    return buildApiSuccess(await listD7Board(viewerFrom(session)))
  } catch (err) {
    // Polled from the header on every page: degrade to an empty board.
    console.error('[GET /api/bookings/d7-amendments/board]', err)
    return buildApiSuccess({ rows: [], summary: { total: 0, outstanding: 0, critical: 0, onTour: 0 }, window: { from: '', to: '' } })
  }
}
