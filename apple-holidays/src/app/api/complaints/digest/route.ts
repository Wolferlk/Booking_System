/**
 * GET  /api/complaints/digest?date=yyyy-mm-dd — the morning digest as HTML (preview).
 * POST /api/complaints/digest { mode: 'test', to: string[] } — test send to given addresses.
 * POST /api/complaints/digest { mode: 'send', date? }       — send to the configured recipients now.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { dateInTz, shiftDate } from '@/lib/reports/report-window'
import { normalizeEmails } from '@/lib/reports/report-schedules'
import { complaintError, complaintViewer } from '@/lib/complaints/session'
import { getComplaintSettings } from '@/lib/complaints/settings'
import { collectDigest, renderDigestHtml, sendComplaintDigest } from '@/lib/complaints/digest'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(req: NextRequest) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  try {
    const s = await getComplaintSettings()
    const raw = req.nextUrl.searchParams.get('date') ?? ''
    const date = DATE_RE.test(raw) ? raw : shiftDate(dateInTz(new Date(), s.digest.timezone), -1)
    const html = renderDigestHtml(await collectDigest(date, s), s)
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  } catch (err) {
    return complaintError(err, 'digest preview')
  }
}

export async function POST(req: NextRequest) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only TE and admins can send the digest', 403)
  const body = (await req.json().catch(() => ({}))) as { mode?: string; to?: unknown; date?: string }
  const date = body.date && DATE_RE.test(body.date) ? body.date : undefined
  try {
    if (body.mode === 'test') {
      const to = normalizeEmails(body.to)
      if (!to.length) return buildApiError('Enter an email address for the test')
      return buildApiSuccess(await sendComplaintDigest({ overrideTo: to, test: true, date }))
    }
    if (body.mode === 'send') return buildApiSuccess(await sendComplaintDigest({ date, force: true }))
    return buildApiError('Unknown mode')
  } catch (err) {
    return complaintError(err, 'digest send')
  }
}
