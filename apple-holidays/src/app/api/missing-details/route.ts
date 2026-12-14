/**
 * Tour Missing Details — the page's list. Read-only (SELECTs only).
 *
 * GET ?from&to  yyyy-mm-dd arrival window (default today … today + pageDays, D-11)
 *     ?q        ref / IS number / guest name across all dates (overrides the window)
 *
 * Every live booking in the window comes back (complete ones too, so the KPIs
 * can show coverage); the page filters. Country scope as the Reconfirmation desk.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { collectRows, todayIn } from '@/lib/missing-details/collect'
import { getMdConfig } from '@/lib/missing-details/store'
import { dayDiff, shiftDay, type MdListPayload } from '@/lib/missing-details/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const YMD = /^\d{4}-\d{2}-\d{2}$/
const MAX_RANGE = 62

export async function GET(req: NextRequest) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer

  const cfg = await getMdConfig()
  const sp = req.nextUrl.searchParams
  const today = todayIn(cfg.timezone)
  let from = sp.get('from') ?? ''
  let to = sp.get('to') ?? ''
  if (!YMD.test(from)) from = today
  if (!YMD.test(to)) to = shiftDay(from, cfg.pageDays)
  if (dayDiff(from, to) < 0) return buildApiError('"to" is before "from"')
  if (dayDiff(from, to) > MAX_RANGE) return buildApiError(`Pick at most ${MAX_RANGE} days`)

  try {
    const rows = await collectRows(cfg, { from, to, q: sp.get('q') ?? '', countries: viewer.countries })
    const payload: MdListPayload = {
      from, to, today, rows,
      config: {
        enabled: cfg.enabled, triggerDays: cfg.triggerDays, pageDays: cfg.pageDays, channels: cfg.channels,
        replyMode: cfg.replyAi.mode, replyAi: cfg.replyAi.enabled,
      },
      canManage: viewer.canManage,
    }
    return buildApiSuccess(payload)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not load the list', 500)
  }
}
