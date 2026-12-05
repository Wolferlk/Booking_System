/**
 * GET  /api/reconfirmation/template — status of the final-agenda WhatsApp
 *      template at Meta (APPROVED / PENDING / … / not registered) + its body.
 * POST — submit it to Meta for review (admins). Until approved, WhatsApp falls
 *      back to free text inside the 24 h window, else the booking-documents
 *      template with a short form of the notice.
 */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { createMetaTemplate, uploadTemplateHeaderHandle } from '@/lib/whatsapp'
import { sampleBookingDetailsPdf } from '@/lib/booking-details-template'
import {
  RECONFIRM_TEMPLATE_BODY, RECONFIRM_TEMPLATE_EXAMPLES, RECONFIRM_TEMPLATE_FOOTER, RECONFIRM_TEMPLATE_LANG,
  RECONFIRM_TEMPLATE_NAME, forgetReconfirmTemplateCache, reconfirmTemplateStatus,
} from '@/lib/reconfirmation/fallback'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: Request) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  const fresh = new URL(req.url).searchParams.get('fresh') === '1'
  const st = await reconfirmTemplateStatus(fresh)
  return buildApiSuccess({ ...st, language: RECONFIRM_TEMPLATE_LANG, body: RECONFIRM_TEMPLATE_BODY, footer: RECONFIRM_TEMPLATE_FOOTER })
}

export async function POST() {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only TE leads and admins can register templates', 403)
  try {
    const headerHandle = await uploadTemplateHeaderHandle(await sampleBookingDetailsPdf(), 'FinalAgenda-sample.pdf')
    const created = await createMetaTemplate({
      name: RECONFIRM_TEMPLATE_NAME,
      category: 'UTILITY',
      language: RECONFIRM_TEMPLATE_LANG,
      bodyText: RECONFIRM_TEMPLATE_BODY,
      bodyExamples: RECONFIRM_TEMPLATE_EXAMPLES,
      headerFormat: 'DOCUMENT',
      headerHandle,
      footerText: RECONFIRM_TEMPLATE_FOOTER,
    })
    forgetReconfirmTemplateCache()
    return buildApiSuccess(created, `Template "${created.name}" submitted to Meta (status ${created.status})`)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Template submit failed', 500)
  }
}
