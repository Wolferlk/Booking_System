/**
 * GET /api/complaints?from=yyyy-mm-dd&to=yyyy-mm-dd&source=&status=&severity=&team=&q=
 *
 * Complaints raised in the window (default: today, Asia/Colombo), the window's
 * stats, and what is still open from before it. `ready: false` until the
 * ops_complaints tables exist.
 */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { DEFAULT_REPORT_TZ, dateInTz, shiftDate, zonedDayStart } from '@/lib/reports/report-window'
import { complaintError, complaintViewer } from '@/lib/complaints/session'
import { computeStats, isMissingComplaintsTable, listCarriedOpen, listComplaints } from '@/lib/complaints/store'
import { getComplaintSettings } from '@/lib/complaints/settings'
import {
  COMPLAINT_SOURCES, type ComplaintSeverity, type ComplaintSource, type ComplaintStatus,
} from '@/lib/complaints/types'

export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(req: NextRequest) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  const sp = req.nextUrl.searchParams
  const tz = DEFAULT_REPORT_TZ
  const today = dateInTz(new Date(), tz)
  let from = DATE_RE.test(sp.get('from') ?? '') ? sp.get('from')! : today
  let to = DATE_RE.test(sp.get('to') ?? '') ? sp.get('to')! : from
  if (from > to) [from, to] = [to, from]
  if (from < shiftDate(to, -92)) from = shiftDate(to, -92)

  const source = COMPLAINT_SOURCES.includes(sp.get('source') as ComplaintSource) ? (sp.get('source') as ComplaintSource) : null
  const statusRaw = sp.get('status')
  const status = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'ACTIVE'].includes(statusRaw ?? '') ? (statusRaw as ComplaintStatus | 'ACTIVE') : null
  const severity = ['high', 'medium', 'low'].includes(sp.get('severity') ?? '') ? (sp.get('severity') as ComplaintSeverity) : null

  const settings = await getComplaintSettings()
  const teams = settings.teams.map(t => ({ id: t.id, name: t.name, color: t.color }))

  try {
    const filters = {
      start: zonedDayStart(from, tz),
      end: zonedDayStart(shiftDate(to, 1), tz),
      source, status, severity,
      team: sp.get('team') || null,
      q: sp.get('q')?.slice(0, 80) || null,
      countries: viewer.countries,
    }
    // Stats always describe the whole window for the viewer's scope, whatever chip is picked.
    const [items, all, carried] = await Promise.all([
      listComplaints(filters),
      listComplaints({ start: filters.start, end: filters.end, countries: viewer.countries }, 2000),
      listCarriedOpen({ start: filters.start, end: filters.end, countries: viewer.countries }, 100),
    ])
    return buildApiSuccess({
      ready: true,
      from, to, today, timezone: tz,
      items,
      carried,
      stats: computeStats(all, carried.length, tz),
      teams,
      canManage: viewer.canManage,
      autoAlert: settings.autoAlert.enabled,
      digest: { enabled: settings.digest.enabled, hour: settings.digest.hour, minute: settings.digest.minute },
    })
  } catch (err) {
    if (isMissingComplaintsTable(err)) {
      return buildApiSuccess({ ready: false, from, to, today, timezone: tz, items: [], carried: [], stats: null, teams, canManage: viewer.canManage })
    }
    return complaintError(err, 'list')
  }
}
