/**
 * Settings → Alert Auto Mail (lib/alert-mail). Admins only.
 *
 *  GET                         issue types + send log
 *  GET  ?preview=<typeId>      sample email as HTML (nothing is sent)
 *  POST { action: 'save', settings }        replace the issue types
 *  POST { action: 'test', typeId, to }      sample email to these addresses only
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { logActivity } from '@/lib/activity'
import { normalizeEmails } from '@/lib/reports/report-schedules'
import { getAlertMailSettings, listAlertMailLog, saveAlertMailSettings } from '@/lib/alert-mail/settings'
import { previewAlertMail, sendAlertTest } from '@/lib/alert-mail/send'
import type { AlertMailSettings } from '@/lib/alert-mail/types'

export const dynamic = 'force-dynamic'

const ADMIN_ROLES = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

async function admin() {
  const session = await getServerSession(authOptions)
  if (!session || !ADMIN_ROLES.includes(session.user.role)) return null
  return session
}

export async function GET(req: NextRequest) {
  const session = await admin()
  if (!session) return buildApiError('Forbidden', 403)
  const previewId = req.nextUrl.searchParams.get('preview')
  if (previewId) {
    const p = await previewAlertMail(previewId)
    if (!p) return buildApiError('Unknown issue type', 404)
    return new Response(p.html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
  const [settings, log] = await Promise.all([getAlertMailSettings(), listAlertMailLog()])
  return buildApiSuccess({ settings, log })
}

export async function POST(req: NextRequest) {
  const session = await admin()
  if (!session) return buildApiError('Forbidden', 403)
  const body = await req.json().catch(() => null) as
    { action?: string; settings?: Partial<AlertMailSettings>; typeId?: string; to?: unknown } | null
  if (!body) return buildApiError('Invalid request body')
  const by = session.user.name ?? session.user.email ?? null

  try {
    if (body.action === 'save') {
      const settings = await saveAlertMailSettings(body.settings ?? {})
      await logActivity({
        userId: session.user.id, action: 'ALERT_MAIL_SETTINGS', entityType: 'SystemSetting', entityId: 'alert_auto_mail',
        details: { types: settings.types.map(t => ({ id: t.id, name: t.name, enabled: t.enabled, to: t.to, cc: t.cc })) },
      }).catch(() => undefined)
      return buildApiSuccess({ settings }, 'Alert Auto Mail saved')
    }
    if (body.action === 'test') {
      const to = normalizeEmails(body.to)
      if (!to.length) return buildApiError('Enter an email address for the test')
      const result = await sendAlertTest(String(body.typeId ?? ''), to, by)
      return result.status === 'error' ? buildApiError(result.reason ?? 'Send failed', 500) : buildApiSuccess({ result })
    }
    return buildApiError('Unknown action')
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Failed', 500)
  }
}
