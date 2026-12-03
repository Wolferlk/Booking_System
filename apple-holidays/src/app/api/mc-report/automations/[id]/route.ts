import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { AutoError, canEditAutomation, deleteAutomation, getAutomation } from '@/lib/mc-auto-report/store'
import { sendAutomation } from '@/lib/mc-auto-report/runner'
import { normalizeEmails, normalizePhones } from '@/lib/mc-auto-report/types'
import { autoSession } from '../session'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * POST — send it now.
 *   { mode: 'test', emails?, phones? } → only to the given test addresses
 *     (default: your own email). Never touches the saved recipients.
 *   { mode: 'now' } → the real send, to every saved recipient. Owner / admin only.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { s, error } = await autoSession()
  if (error) return error
  const a = await getAutomation(params.id)
  if (!a) return buildApiError('Automation not found', 404)

  const body = await req.json().catch(() => ({})) as { mode?: string; emails?: unknown; phones?: unknown }
  if (body.mode === 'now') {
    if (!canEditAutomation(a, s!.actor)) return buildApiError('Only the owner (or an admin) can send this to its recipients', 403)
    const r = await sendAutomation(a, { trigger: 'manual', by: s!.actor.name })
    return r.status === 'error'
      ? buildApiError(r.reason ?? 'Send failed', 502)
      : buildApiSuccess(r, r.status === 'skipped' ? `Skipped — ${r.reason}` : 'Sent')
  }

  const emails = body.emails !== undefined ? normalizeEmails(body.emails) : s!.email ? [s!.email] : []
  const phones = normalizePhones(body.phones ?? [])
  if (!emails.length && !phones.length) return buildApiError('Add an email or WhatsApp number to send the test to')
  const r = await sendAutomation(a, { trigger: 'test', by: s!.actor.name, testEmails: emails, testPhones: phones, record: false })
  return r.status === 'error'
    ? buildApiError(r.reason ?? 'Test send failed', 502)
    : buildApiSuccess(r, `Test sent${emails.length ? ` to ${emails.join(', ')}` : ''}`)
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { s, error } = await autoSession()
  if (error) return error
  try {
    await deleteAutomation(params.id, s!.actor)
    return buildApiSuccess({ deleted: true })
  } catch (err) {
    if (err instanceof AutoError) return buildApiError(err.message, err.status)
    console.error('[mc-automations] delete failed', err)
    return buildApiError('Could not delete the automation', 500)
  }
}
