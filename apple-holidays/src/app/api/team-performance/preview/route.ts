/**
 * GET /api/team-performance/preview?kind=&anchor=&from=&to=&country=&person=<key>
 * The email exactly as it would be sent, as HTML for the preview frame.
 * `person` renders that person's own report card instead of the team brief.
 */
import { NextRequest } from 'next/server'
import { requireAdmin, scopedCountry, windowFromQuery } from '@/lib/team-performance/access'
import { buildTeamReport } from '@/lib/team-performance/compute'
import { renderPersonEmail, renderTeamEmail } from '@/lib/team-performance/html'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  const sp = req.nextUrl.searchParams
  try {
    const report = await buildTeamReport({ window: await windowFromQuery(sp), country: scopedCountry(v, sp.get('country')) })
    const person = sp.get('person')
    let html: string
    if (person) {
      const r = person === 'top' ? report.people.find(p => p.actions > 0) : report.people.find(p => p.key === person || p.userId === person)
      if (!r) return new Response('<p style="font-family:sans-serif;color:#64748b;padding:24px">No activity for this person in the window.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      html = renderPersonEmail(report, r, { teamSize: report.people.filter(p => p.actions > 0).length }).html
    } else {
      html = renderTeamEmail(report, { details: sp.get('details') !== '0' }).html
    }
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  } catch (err) {
    return new Response(`<p style="font-family:sans-serif;color:#b91c1c;padding:24px">Could not build the preview: ${String(err instanceof Error ? err.message : err).replace(/</g, '&lt;')}</p>`, { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
}
