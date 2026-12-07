/**
 * Agenda Release for one booking — see src/lib/agenda-release/shared.ts.
 *   GET                          → { view, canSend }
 *   POST { action: 'send_now' }  → sends the CONFIRMED agenda now (email + WhatsApp)
 *
 * "Send now" refuses an unconfirmed agenda: confirmation is the release.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSealAgenda } from '@/lib/agenda-confirm'
import { releaseViewFor } from '@/lib/agenda-release/store'
import { deliverRelease } from '@/lib/agenda-release/engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const view = await releaseViewFor(params.ref)
  if (!view) return buildApiError('Booking not found', 404)
  return buildApiSuccess({ view, canSend: canSealAgenda(session.user.role) })
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!canSealAgenda(session.user.role)) return buildApiError('Only Travel Experience (or an admin) can release the agenda', 403)
  const body = await req.json().catch(() => ({})) as { action?: string }
  if (body.action !== 'send_now') return buildApiError('action must be send_now', 400)

  const by = session.user.name || session.user.email || 'Staff'
  const r = await deliverRelease(params.ref, 'send-now', by)
  const view = await releaseViewFor(params.ref)
  // 422 (not 5xx) so the proxy keeps the message that names the fix.
  if (!r.ok) return buildApiError(r.message, 422)
  return buildApiSuccess({ view, canSend: true }, r.message)
}
