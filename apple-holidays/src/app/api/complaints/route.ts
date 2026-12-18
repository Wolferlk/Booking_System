/**
 * GET /api/complaints?from=yyyy-mm-dd&to=yyyy-mm-dd&source=&status=&severity=&team=&country=&q=
 *
 * tests=include adds complaints on test-register bookings (hidden by default); testCount
 * says how many the window holds either way.
 *
 * country (VIETNAM | SRILANKA | SGMY | NONE) narrows the whole page — list, stats and
 * carried-over — inside the viewer's own country scope. byCountry counts ignore it.
 *
 * Complaints raised in the window (default: today, Asia/Colombo), the window's
 * stats, and what is still open from before it. `ready: false` until the
 * ops_complaints tables exist.
 *
 * 2026-12-18:
 *  - A window that ends today also lists every complaint raised before it that
 *    is still not resolved (`pendingMerged`), so a pending complaint shows under
 *    the current day instead of only under the day it was raised. `windowStart`
 *    lets the board tag those "Pending since …"; `carried` is then empty.
 *  - range=all: every complaint, no date limit (from/to ignored).
 *  - kind=request: the "Guest requests" section (AI WhatsApp asks: change,
 *    arrange, send…) instead of complaints. `kindCounts` gives both totals for
 *    the switch; `requestsReady` is false until the kind column exists.
 */
import { NextRequest } from 'next/server'
import { buildApiSuccess } from '@/lib/utils'
import { DEFAULT_REPORT_TZ, dateInTz, shiftDate, zonedDayStart } from '@/lib/reports/report-window'
import { complaintError, complaintViewer } from '@/lib/complaints/session'
import { computeStats, hasKindColumn, isMissingComplaintsTable, listCarriedOpen, listComplaints } from '@/lib/complaints/store'
import { getComplaintSettings } from '@/lib/complaints/settings'
import {
  COMPLAINT_COUNTRY_PICKS, COMPLAINT_SOURCES, countryPickOf, type ComplaintCountryPick, type ComplaintSeverity, type ComplaintSource, type ComplaintStatus,
} from '@/lib/complaints/types'

export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
/** "All" on the board: before the hub existed (2026-12-03). */
const ALL_DATES_FROM = '2026-01-01'

export async function GET(req: NextRequest) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  const sp = req.nextUrl.searchParams
  const tz = DEFAULT_REPORT_TZ
  const today = dateInTz(new Date(), tz)
  const allDates = sp.get('range') === 'all'
  let from = allDates ? ALL_DATES_FROM : DATE_RE.test(sp.get('from') ?? '') ? sp.get('from')! : today
  let to = allDates ? today : DATE_RE.test(sp.get('to') ?? '') ? sp.get('to')! : from
  if (from > to) [from, to] = [to, from]
  if (!allDates && from < shiftDate(to, -92)) from = shiftDate(to, -92)
  // Pending complaints from earlier days belong to the current day too.
  const withPending = !allDates && to >= today

  const source = COMPLAINT_SOURCES.includes(sp.get('source') as ComplaintSource) ? (sp.get('source') as ComplaintSource) : null
  const statusRaw = sp.get('status')
  const status = ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'ACTIVE'].includes(statusRaw ?? '') ? (statusRaw as ComplaintStatus | 'ACTIVE') : null
  const severity = ['high', 'medium', 'low'].includes(sp.get('severity') ?? '') ? (sp.get('severity') as ComplaintSeverity) : null
  const pick = COMPLAINT_COUNTRY_PICKS.find(p => p.id === sp.get('country'))
  const pickCountry = !pick ? null : pick.id === 'NONE' ? ('NONE' as const) : pick.stored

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
      pickCountry,
      tests: (sp.get('tests') === 'include' ? 'include' : 'exclude') as 'include' | 'exclude',
      withPending,
      kind: (sp.get('kind') === 'request' ? 'request' : 'complaint') as 'request' | 'complaint',
    }
    // Stats describe the whole window for the viewer's scope and picked country, whatever chip is picked.
    const tests = filters.tests
    const kind = filters.kind
    const requestsReady = await hasKindColumn()
    const [items, everyCountry, carried, testItems, otherKind] = await Promise.all([
      listComplaints(filters, allDates || withPending ? 2000 : 500),
      // Country chip counts match the board (pending from earlier days included).
      listComplaints({ start: filters.start, end: filters.end, countries: viewer.countries, tests, withPending, kind }, allDates ? 5000 : 2000),
      // Merged into the board → no separate "still open from earlier days" list.
      withPending || allDates
        ? Promise.resolve([])
        : listCarriedOpen({ start: filters.start, end: filters.end, countries: viewer.countries, pickCountry, tests, kind }, 100),
      listComplaints({ start: filters.start, end: filters.end, countries: viewer.countries, pickCountry, tests: 'only', withPending, kind }, 2000),
      // The other section's count, for the Complaints / Guest requests switch.
      requestsReady
        ? listComplaints({ start: filters.start, end: filters.end, countries: viewer.countries, pickCountry, tests, withPending,
            kind: kind === 'request' ? 'complaint' : 'request' }, allDates ? 5000 : 2000)
        : Promise.resolve([]),
    ])
    const byCountry: Record<ComplaintCountryPick, number> = { VIETNAM: 0, SRILANKA: 0, SGMY: 0, NONE: 0 }
    for (const c of everyCountry) byCountry[countryPickOf(c.country)]++
    const startMs = filters.start.getTime()
    const isPending = (c: { raisedAt: string }) => Date.parse(c.raisedAt) < startMs
    const picked = pick ? everyCountry.filter(c => countryPickOf(c.country) === pick.id) : everyCountry
    // Hero stats describe complaints RAISED in the window; the pending ones are counted apart.
    const all = picked.filter(c => !isPending(c))
    const pendingCount = picked.length - all.length
    return buildApiSuccess({
      ready: true,
      from, to, today, timezone: tz,
      allDates,
      windowStart: filters.start.toISOString(),
      pendingMerged: withPending,
      pendingCount,
      kind,
      requestsReady,
      kindCounts: kind === 'request'
        ? { complaint: otherKind.length, request: picked.length }
        : { complaint: picked.length, request: otherKind.length },
      items,
      carried,
      stats: computeStats(all, carried.length || pendingCount, tz),
      byCountry,
      testCount: testItems.length,
      showTests: tests === 'include',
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
