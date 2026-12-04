/**
 * GET  /api/complaints/wa-status — can the complaint WhatsApps actually reach
 *      people? Alert-template status at Meta + each configured number's 24 h window.
 * POST /api/complaints/wa-status — submit the alert template to Meta for review
 *      (TE / admins). Approval is Meta's; once APPROVED, alerts use it automatically.
 */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { createMetaTemplate } from '@/lib/whatsapp'
import { complaintViewer } from '@/lib/complaints/session'
import { getComplaintSettings } from '@/lib/complaints/settings'
import {
  alertTemplateStatus, COMPLAINT_ALERT_TEMPLATE_DEF, forgetTemplateCache, numberReach,
} from '@/lib/complaints/wa'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  const fresh = new URL(req.url).searchParams.get('fresh') === '1'
  const s = await getComplaintSettings()

  const owners = new Map<string, string[]>()
  const add = (p: string, who: string) => owners.set(p, [...(owners.get(p) ?? []), who])
  for (const t of s.teams) for (const p of t.whatsapp) add(p, t.name)
  for (const p of s.digest.whatsapp) add(p, 'Morning digest')

  const [template, reach] = await Promise.all([
    alertTemplateStatus(fresh).catch(err => ({
      name: COMPLAINT_ALERT_TEMPLATE_DEF.name, status: null, language: null, body: COMPLAINT_ALERT_TEMPLATE_DEF.bodyText,
      usable: false, error: err instanceof Error ? err.message : String(err),
    })),
    numberReach(Array.from(owners.keys())),
  ])
  return buildApiSuccess({
    template,
    numbers: reach.map(r => ({ ...r, usedBy: owners.get(r.phone) ?? [] })),
  })
}

export async function POST() {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only TE and admins can submit WhatsApp templates', 403)
  const cur = await alertTemplateStatus(true).catch(() => null)
  if (cur?.status && cur.status !== 'REJECTED') {
    return buildApiError(`Template ${cur.name} is already on the account (${cur.status}).`, 409)
  }
  try {
    const created = await createMetaTemplate(COMPLAINT_ALERT_TEMPLATE_DEF)
    forgetTemplateCache()
    return buildApiSuccess(created, `Template ${created.name} submitted to Meta (${created.status})`)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Template submission failed', 400)
  }
}
