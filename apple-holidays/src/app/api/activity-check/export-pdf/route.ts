/**
 * Activity Check → PDF, printed from the HTML report through Chromium.
 *
 * When the host has no usable Chromium the caller is told so explicitly rather
 * than shown a stack trace: the HTML download is the same document and needs no
 * browser on the server, so the UI offers that instead.
 */

import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { ACTIVITY_CHECK_ROLES, ACTIVITY_CHECK_PDF_ROWS, parseActivityCheckQuery, fetchActivityRows } from '@/lib/activity-check'
import { parseColumns } from '@/lib/activity-check-columns'
import { buildActivityCheckPdf } from '@/lib/activity-check-pdf'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (!ACTIVITY_CHECK_ROLES.includes(role)) return buildApiError('Forbidden', 403)

  const scope = {
    role,
    country:   (session.user as { country?: string }).country,
    countries: (session.user as { countries?: string[] }).countries,
  }

  const now = new Date()
  const q = parseActivityCheckQuery(req.nextUrl.searchParams, now)
  const columns = parseColumns(req.nextUrl.searchParams.get('cols'))
  const portrait = req.nextUrl.searchParams.get('orientation') === 'portrait'

  let loaded: Awaited<ReturnType<typeof fetchActivityRows>>
  try {
    // Capped below the sheet's limit: a PDF is a printout, and 1200 rows is
    // already a thick document.
    loaded = await fetchActivityRows(q, scope, { now, rowCap: ACTIVITY_CHECK_PDF_ROWS })
  } catch (error) {
    console.error('[activity-check/export-pdf]', error)
    return buildApiError(error instanceof Error ? error.message : 'Failed to load the activity report', 500)
  }
  const { rows, truncated } = loaded

  try {
    const pdf = await buildActivityCheckPdf(rows, q, columns, now, {
      generatedBy: session.user.name ?? null,
      truncated,
      landscape: !portrait,
    })

    const slug = q.terms.join('-').replace(/[^a-zA-Z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 50)
    const name = `activity-check${slug ? `-${slug.toLowerCase()}` : ''}-${now.toISOString().slice(0, 10)}.pdf`

    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (error) {
    // The data loaded, so this is Chromium: missing, the wrong CPU (x64 payload
    // on the arm64 host), or failed to start/print. 503 tells the page to make
    // the same PDF in the user's browser from the HTML report instead.
    console.error('[activity-check/export-pdf] no PDF engine:', error instanceof Error ? error.message : error)
    return buildApiError('PDF rendering is unavailable on this server', 503)
  }
}
