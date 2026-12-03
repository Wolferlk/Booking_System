import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import {
  DAILY_UPDATE_ROLES, parseDailyUpdateQuery, fetchDailyUpdateRows, sortDailyUpdateRows,
  countCreatedToday,
} from '@/lib/daily-update'
import { buildDailyUpdatePdf, DAILY_UPDATE_PDF_ROWS } from '@/lib/daily-update-pdf'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (!DAILY_UPDATE_ROLES.includes(role)) return buildApiError('Forbidden', 403)

  const scope = {
    role,
    country:   (session.user as { country?: string }).country,
    countries: (session.user as { countries?: string[] }).countries,
  }

  const q = parseDailyUpdateQuery(req.nextUrl.searchParams)
  const now = new Date()

  let rows: Awaited<ReturnType<typeof fetchDailyUpdateRows>>
  let bookedToday: number
  try {
    // Capped below the sheet's own limit: a PDF is a printout, and 800 rows is
    // already 30-odd pages of it.
    ;[rows, bookedToday] = await Promise.all([
      fetchDailyUpdateRows(q, scope, DAILY_UPDATE_PDF_ROWS, now).then(r => sortDailyUpdateRows(r, q)),
      countCreatedToday(q, scope, now),
    ])
  } catch (error) {
    console.error('[daily-update/export-pdf]', error)
    return buildApiError(error instanceof Error ? error.message : 'Failed to load the daily update sheet', 500)
  }

  try {
    const pdf = await buildDailyUpdatePdf(rows, q, now, {
      generatedBy: session.user.name ?? null,
      bookedToday,
    })
    const stamp = now.toISOString().slice(0, 10)

    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="daily-update-${stamp}.pdf"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (error) {
    // The data loaded, so this is Chromium: missing, the wrong CPU (x64 payload
    // on an arm64 host), or failed to start. 503 tells the page to make the
    // same PDF in the user's browser from the HTML sheet instead.
    console.error('[daily-update/export-pdf] no PDF engine:', error instanceof Error ? error.message : error)
    return buildApiError('PDF rendering is unavailable on this server', 503)
  }
}
