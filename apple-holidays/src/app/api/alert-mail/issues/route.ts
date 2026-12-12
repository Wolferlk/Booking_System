/**
 * Raise an issue on a booking (the "Raise issue" button) — any staff role.
 *
 *  GET   the custom issue types staff can raise (enabled ones), without addresses
 *  POST  { typeId, bookingRef, title, message?, severity?, extraCc? }
 *        → emails the type's To / CC (+ file handler) and writes a booking log
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { normalizeEmails } from '@/lib/reports/report-schedules'
import { logBookingEvent } from '@/lib/booking-logs'
import { getAlertMailSettings } from '@/lib/alert-mail/settings'
import { raiseIssueMail } from '@/lib/alert-mail/send'
import { SEVERITIES, type AlertSeverity } from '@/lib/alert-mail/types'

export const dynamic = 'force-dynamic'

async function staff() {
  const session = await getServerSession(authOptions)
  if (!session || session.user.role === 'CLIENT') return null
  return session
}

export async function GET() {
  const session = await staff()
  if (!session) return buildApiError('Forbidden', 403)
  const { types } = await getAlertMailSettings()
  return buildApiSuccess({
    types: types.filter(t => t.trigger === 'manual' && t.enabled).map(t => ({
      id: t.id, name: t.name, description: t.description, emoji: t.emoji, color: t.color,
      severity: t.severity, ready: t.to.length > 0, recipients: t.to.length + t.cc.length, ccFileHandler: t.ccFileHandler,
    })),
  })
}

export async function POST(req: NextRequest) {
  const session = await staff()
  if (!session) return buildApiError('Forbidden', 403)
  const body = await req.json().catch(() => null) as {
    typeId?: string; bookingRef?: string; title?: string; message?: string; severity?: string; extraCc?: unknown
  } | null
  const bookingRef = String(body?.bookingRef ?? '').trim()
  const title = String(body?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
  if (!body?.typeId || !bookingRef) return buildApiError('Pick an issue type and a booking')
  if (title.length < 3) return buildApiError('Write a short headline for the issue')
  const message = String(body.message ?? '').trim().slice(0, 3000) || null
  const severity = SEVERITIES.some(s => s.value === body.severity) ? body.severity as AlertSeverity : null
  const by = session.user.name ?? session.user.email ?? null

  try {
    const result = await raiseIssueMail({
      typeId: body.typeId, bookingRef, title, message, severity, by,
      extraCc: normalizeEmails(body.extraCc).slice(0, 10),
    })
    const typeName = (await getAlertMailSettings()).types.find(t => t.id === body.typeId)?.name ?? 'Issue'
    await logBookingEvent({
      bookingRef, section: 'overview', action: 'issue_raised', source: 'user',
      actor: { id: session.user.id, name: by },
      status: result.status === 'sent' ? 'ok' : 'failed',
      summary: `${typeName} raised: ${title}`,
      reason: result.status === 'sent'
        ? `Emailed ${[...result.to, ...result.cc].join(', ')}${message ? ` — ${message}` : ''}`
        : (result.reason ?? 'Email failed'),
    }).catch(() => undefined)
    if (result.status === 'error') return buildApiError(`Email failed: ${result.reason ?? 'unknown error'}`, 502)
    return buildApiSuccess({ result }, 'Issue raised')
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Failed', 400)
  }
}
