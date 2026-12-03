/**
 * GET /api/complaints/settings — teams, auto alerts, morning digest, WhatsApp AI detector.
 * PUT /api/complaints/settings — save (TE / admins only).
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reportSenderAddress } from '@/lib/reports/report-mailer'
import { complaintError, complaintViewer } from '@/lib/complaints/session'
import { getComplaintSettings, saveComplaintSettings } from '@/lib/complaints/settings'
import { digestRecipients } from '@/lib/complaints/digest'

export const dynamic = 'force-dynamic'

export async function GET() {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  const settings = await getComplaintSettings()
  return buildApiSuccess({
    settings,
    canManage: viewer.canManage,
    sender: reportSenderAddress(),
    digestReach: digestRecipients(settings),
    waTemplate: process.env.COMPLAINT_ALERT_WA_TEMPLATE?.trim() || null,
  })
}

export async function PUT(req: NextRequest) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only TE and admins can change complaint settings', 403)
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return buildApiError('Invalid request')
  try {
    const settings = await saveComplaintSettings(body as Record<string, unknown>, viewer.name)
    return buildApiSuccess({ settings, digestReach: digestRecipients(settings) })
  } catch (err) {
    return complaintError(err, 'settings')
  }
}
