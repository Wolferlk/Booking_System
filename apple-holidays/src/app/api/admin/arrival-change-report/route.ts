/**
 * Settings → File Arrival Change Report (QA #41, lib/arrival-change-report).
 *
 *  GET                 settings + run history
 *  GET  ?preview=1     today's report as HTML (nothing is sent)
 *  GET  ?csv=1         today's change list as CSV
 *  POST { action: 'save', settings }   replace the settings
 *  POST { action: 'test', to }         send to these addresses only
 *  POST { action: 'send' }             send now to the saved recipients
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { logActivity } from '@/lib/activity'
import { normalizeEmails } from '@/lib/reports/report-schedules'
import { collectArrivalReport } from '@/lib/arrival-change-report/collect'
import { renderArrivalReportCsv, renderArrivalReportHtml } from '@/lib/arrival-change-report/render'
import { sendArrivalReport } from '@/lib/arrival-change-report/runner'
import {
  getArrivalReportSettings, saveArrivalReportSettings, type ArrivalReportSettings,
} from '@/lib/arrival-change-report/settings'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const ADMIN_ROLES = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

async function admin() {
  const session = await getServerSession(authOptions)
  if (!session || !ADMIN_ROLES.includes(session.user.role)) return null
  return session
}

export async function GET(req: NextRequest) {
  const session = await admin()
  if (!session) return buildApiError('Forbidden', 403)
  const s = await getArrivalReportSettings()
  const sp = req.nextUrl.searchParams
  try {
    if (sp.get('preview') === '1' || sp.get('csv') === '1') {
      const data = await collectArrivalReport(s)
      if (sp.get('csv') === '1') {
        return new Response(renderArrivalReportCsv(data), {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="file-arrival-changes-${data.today}.csv"`,
          },
        })
      }
      return new Response(renderArrivalReportHtml(data, { showQuietFiles: s.showQuietFiles }), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    }
    return buildApiSuccess({ settings: s })
  } catch (err) {
    console.error('[arrival-report] preview failed:', err)
    return buildApiError(err instanceof Error ? err.message : 'Preview failed', 500)
  }
}

export async function POST(req: NextRequest) {
  const session = await admin()
  if (!session) return buildApiError('Forbidden', 403)
  const body = await req.json().catch(() => null) as { action?: string; settings?: Partial<ArrivalReportSettings>; to?: unknown } | null
  if (!body) return buildApiError('Invalid request body')
  const by = session.user.name ?? session.user.email ?? null

  try {
    if (body.action === 'save') {
      const settings = await saveArrivalReportSettings(body.settings ?? {})
      await logActivity({
        userId: session.user.id, action: 'ARRIVAL_REPORT_SETTINGS', entityType: 'SystemSetting', entityId: 'arrival_change_report',
        details: { enabled: settings.enabled, time: `${settings.hour}:${settings.minute}`, to: settings.to, cc: settings.cc, arrivalDays: settings.arrivalDays, lookbackHours: settings.lookbackHours },
      }).catch(() => undefined)
      return buildApiSuccess({ settings }, 'File arrival report settings saved')
    }
    if (body.action === 'test') {
      const to = normalizeEmails(body.to)
      if (!to.length) return buildApiError('Enter an email address for the test')
      const result = await sendArrivalReport({ trigger: 'test', by, testTo: to })
      return result.status === 'error' ? buildApiError(result.reason ?? 'Send failed', 500) : buildApiSuccess({ result })
    }
    if (body.action === 'send') {
      const result = await sendArrivalReport({ trigger: 'manual', by })
      return result.status === 'error' ? buildApiError(result.reason ?? 'Send failed', 500) : buildApiSuccess({ result })
    }
    return buildApiError('Unknown action')
  } catch (err) {
    console.error('[arrival-report] action failed:', err)
    return buildApiError(err instanceof Error ? err.message : 'Failed', 500)
  }
}
