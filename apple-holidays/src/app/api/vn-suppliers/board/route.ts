/**
 * GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&q=   every VN service in the window and its lane:
 * need supplier · to request · waiting · confirmed · declined → reassign. Read-only.
 * Default window: yesterday → +45 days. At most 120 days.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { loadBoard } from '@/lib/vn-services/board'

export const dynamic = 'force-dynamic'

const DAY = 86_400_000
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const isYmd = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

export async function GET(req: NextRequest) {
  const g = await vnDeskGuard('agenda:read')
  if ('error' in g) return g.error
  const sp = req.nextUrl.searchParams
  const from = isYmd(sp.get('from')) ? sp.get('from')! : ymd(new Date(Date.now() - DAY))
  let to = isYmd(sp.get('to')) ? sp.get('to')! : ymd(new Date(Date.now() + 45 * DAY))
  if (to < from) return buildApiError('"To" is before "From"')
  if (Date.parse(to) - Date.parse(from) > 120 * DAY) to = ymd(new Date(Date.parse(from) + 120 * DAY))
  try {
    return buildApiSuccess({ ...(await loadBoard({ from, to, q: sp.get('q') ?? '' })), canEdit: g.canEdit })
  } catch (err) {
    console.error('[vn-suppliers board] failed:', err)
    return buildApiError('Could not load the board', 500)
  }
}
