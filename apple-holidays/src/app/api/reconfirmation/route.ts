/**
 * GET /api/reconfirmation — the Reconfirmation desk board: every booking
 * arriving from yesterday to a couple of weeks out, its case, AI-call tries,
 * how it was reconfirmed, stats and the activity feed. Read-only.
 */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { buildBoard } from '@/lib/reconfirmation/board'

export const dynamic = 'force-dynamic'

export async function GET() {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  try {
    return buildApiSuccess(await buildBoard({ countries: viewer.countries, canManage: viewer.canManage }))
  } catch (err) {
    console.error('[reconfirmation] board:', err)
    return buildApiError(err instanceof Error ? err.message.slice(0, 300) : 'Could not load the board', 500)
  }
}
