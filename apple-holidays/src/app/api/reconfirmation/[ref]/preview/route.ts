/**
 * GET /api/reconfirmation/:ref/preview            → what would be sent: email
 *     subject + HTML, WhatsApp text, recipients (nothing is sent).
 * GET /api/reconfirmation/:ref/preview?pdf=1      → the final-agenda PDF itself
 *     (agenda with all details), inline.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { isInCountryScope } from '@/lib/country-detection'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { getCase, getSettings } from '@/lib/reconfirmation/store'
import {
  buildFallbackEmailHtml, buildFallbackPdf, buildFallbackWhatsappText, fallbackSubject, loadFallbackBooking,
  reconfirmTemplateStatus, resolveFallbackRecipients,
} from '@/lib/reconfirmation/fallback'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  const ref = decodeURIComponent(params.ref)
  const scope = await prisma.booking.findUnique({ where: { bookingRef: ref }, select: { operationCountry: true } })
  if (!scope || (viewer.countries && !viewer.countries.some(c => isInCountryScope(scope.operationCountry, c)))) {
    return buildApiError('Not found', 404)
  }
  const booking = await loadFallbackBooking(ref)
  if (!booking) return buildApiError('Not found', 404)

  if (req.nextUrl.searchParams.get('pdf') === '1') {
    if (!booking.tourAgenda?.items?.length) return buildApiError('No agenda on this booking yet', 404)
    const pdf = await buildFallbackPdf(booking)
    return new Response(new Uint8Array(pdf.buffer), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${pdf.filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  }

  const [c, settings, tpl] = await Promise.all([getCase(ref), getSettings(), reconfirmTemplateStatus().catch(() => null)])
  const reason = c?.reason ?? (c?.attempts.length ? 'NO_ANSWER' : 'MANUAL')
  const attempts = c?.attempts.length ?? 0
  const note = req.nextUrl.searchParams.get('note')
  const rcpt = await resolveFallbackRecipients(booking, settings.ccEmails)
  return buildApiSuccess({
    subject: fallbackSubject(booking),
    html: buildFallbackEmailHtml(booking, { reason, attempts, note }),
    whatsappText: buildFallbackWhatsappText(booking, reason, attempts),
    recipients: rcpt,
    agendaItems: booking.tourAgenda?.items?.length ?? 0,
    template: tpl,
  })
}
