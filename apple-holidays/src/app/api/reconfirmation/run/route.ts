/** POST /api/reconfirmation/run — one engine tick now (admins). */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { runReconfirmEngine } from '@/lib/reconfirmation/engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST() {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only TE leads and admins can run the engine', 403)
  try {
    const r = await runReconfirmEngine({ by: viewer.name })
    if (r.skipped) return buildApiSuccess(r, `Skipped — ${r.skipped}`)
    return buildApiSuccess(r, `Opened ${r.opened} · checked ${r.observed} · called ${r.called} · final agenda sent ${r.fallbacks}${r.enabled ? '' : ' (automatic is OFF — results read only)'}`)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Run failed', 500)
  }
}
