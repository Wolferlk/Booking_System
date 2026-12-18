/**
 * The agenda page's own "Download with all details" PDF, kept for automatic
 * sends — see src/lib/agenda-page-pdf.ts.
 *   GET                                   → PagePdfStatus
 *   GET ?file=1                           → the stored PDF itself (staff preview)
 *   POST (body: application/pdf bytes)    → store a copy the browser drew
 *        headers x-capture-trigger: open | confirm | manual
 *                x-doc-fingerprint: the status fingerprint read before drawing
 */
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { getUpload } from '@/lib/storage'
import {
  PAGE_PDF_MAX_BYTES, pagePdfStatus, readPagePdfRecord, savePagePdf, type PagePdfRecord,
} from '@/lib/agenda-page-pdf'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function staff(role: string | undefined | null): boolean {
  return !!role && role !== 'CLIENT'
}

export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session || !staff(session.user.role)) return buildApiError('Unauthorized', 401)

  if (req.nextUrl.searchParams.get('file') === '1') {
    const rec = await readPagePdfRecord(params.ref)
    const file = rec ? await getUpload(rec.path) : null
    if (!file) return buildApiError('No page copy stored for this booking', 404)
    return new NextResponse(new Uint8Array(file.buffer), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${params.ref}_agenda_page_copy.pdf"`,
        'Cache-Control': 'no-store',
      },
    })
  }
  return buildApiSuccess(await pagePdfStatus(params.ref))
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session || !staff(session.user.role)) return buildApiError('Unauthorized', 401)

  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > PAGE_PDF_MAX_BYTES) return buildApiError('The PDF is too large to keep', 413)
  const raw = req.headers.get('x-capture-trigger')
  const trigger: PagePdfRecord['trigger'] = raw === 'confirm' || raw === 'manual' ? raw : 'open'

  try {
    const buf = Buffer.from(await req.arrayBuffer())
    const by = session.user.name || session.user.email || 'Staff'
    await savePagePdf(params.ref, buf, by, trigger, req.headers.get('x-doc-fingerprint'))
    return buildApiSuccess(await pagePdfStatus(params.ref), 'Page copy saved')
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not save the page copy', 422)
  }
}
