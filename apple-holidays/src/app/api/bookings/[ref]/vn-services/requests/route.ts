/**
 * Supplier booking requests for a Vietnam booking's movement services.
 *
 *   GET                                     requests + answers + email replies (+ AI reading)
 *   POST { action: 'compose', providerName, serviceIds, note }
 *                                           the email as it would go, editable (nothing sent)
 *   POST { action: 'send', providerName, serviceIds, to, cc, note, subject?, bodyHtml? }
 *                                           emails the supplier — only when staff press Send
 *   POST { action: 'apply-ai', requestId }  accept the AI's reading of the supplier's reply
 *   POST { action: 'recheck', requestId }   read the mailbox + AI again now
 *   POST { action: 'answer', requestId, answers[] }
 *                                           staff record the supplier's answer (phone call etc.)
 *   POST { action: 'reassign', serviceId, providerName, contactName?, contactPhone?, contactEmail? }
 *                                           move a part to another supplier (back to Planned)
 *   POST { action: 'cancel', serviceIds, reason?, notify? }
 *                                           cancel parts; requested / confirmed ones are cancelled
 *                                           with their supplier by email first (in their thread)
 *
 * Compose / send go into the supplier's existing thread on this booking when
 * there is one (more services or a reminder, same confirm link); newThread: true
 * starts a new one.
 *
 * See src/lib/vn-services/requests.ts.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { isAssignLocked, assignLockMessage } from '@/lib/booking-assign-lock'
import { vnServicesGuard } from '@/lib/vn-services/guard'
import { isMissingTable } from '@/lib/vn-services/server'
import {
  applyAnswers, cancelServices, composeRequest, loadRequests, reassignService, sendSupplierRequest, staffRequestAction, withThreads,
  type PartAnswerInput,
} from '@/lib/vn-services/requests'

export const dynamic = 'force-dynamic'

const NOT_INSTALLED =
  'Supplier emails are not set up on this database yet — run prisma/sql/apply-vn-agenda-services.sh. Nothing was sent.'

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await vnServicesGuard(params.ref, 'agenda:read')
  if ('error' in g) return g.error
  try {
    return buildApiSuccess(await loadRequests(g.booking.bookingRef))
  } catch (err) {
    console.error('[vn-services requests GET] failed:', err)
    return buildApiError('Could not load supplier requests', 500)
  }
}

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const list = (v: unknown) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/)).map(x => String(x).trim()).filter(Boolean)

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await vnServicesGuard(params.ref, 'agenda:edit')
  if ('error' in g) return g.error
  const ref = g.booking.bookingRef

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const action = String(body.action ?? '')

  try {
    if (action === 'compose' || action === 'send' || action === 'preview') {
      const providerName = str(body.providerName, 191)
      if (!providerName) return buildApiError('The supplier has no name — set it on the service first')
      const serviceIds = Array.isArray(body.serviceIds) ? body.serviceIds.filter((x): x is string => typeof x === 'string').slice(0, 50) : []
      if (!serviceIds.length) return buildApiError('Pick at least one service')
      const note = String(body.note ?? '').trim().slice(0, 2000) || null
      const newThread = body.newThread === true

      if (action !== 'send') {
        return buildApiSuccess(await composeRequest({ bookingRef: ref, providerName, serviceIds, note, senderName: g.actor.name ?? null, newThread }))
      }
      if (isAssignLocked(g.booking.status)) return buildApiError(assignLockMessage(g.booking.status, ref), 409)
      const res = await sendSupplierRequest({
        bookingRef: ref, providerName, serviceIds, to: list(body.to), cc: list(body.cc), note,
        subject: typeof body.subject === 'string' ? body.subject : null,
        bodyHtml: typeof body.bodyHtml === 'string' ? body.bodyHtml : null,
        newThread,
        actor: g.actor,
      })
      if (!res.ok) return buildApiError(res.error, 400)
      return buildApiSuccess(res.request, res.inThread
        ? `${res.mode === 'ADD' ? 'More services' : 'Reminder'} sent to ${providerName} in the same email thread`
        : `Email sent to ${providerName}`)
    }

    if (action === 'cancel') {
      const serviceIds = Array.isArray(body.serviceIds) ? body.serviceIds.filter((x): x is string => typeof x === 'string').slice(0, 60) : []
      if (!serviceIds.length) return buildApiError('Pick at least one service to cancel')
      const res = await cancelServices({
        bookingRef: ref, serviceIds, notify: body.notify !== false,
        reason: String(body.reason ?? '').trim().slice(0, 1000) || null,
        actor: g.actor,
      })
      if (!res.cancelled.length && res.held.length) {
        return buildApiError(`Nothing cancelled — ${res.held.map(h => `${h.provider}: ${h.why}`).join('; ')}`, 400)
      }
      const told = res.emailed.map(e => `${e.provider}${e.inThread ? ' (same thread)' : ''}`).join(', ')
      return buildApiSuccess(res, [
        `${res.cancelled.length} cancelled`,
        told ? `supplier emailed: ${told}` : null,
        res.held.length ? `NOT cancelled: ${res.held.map(h => `${h.provider} — ${h.why}`).join('; ')}` : null,
      ].filter(Boolean).join(' · '))
    }

    if (action === 'apply-ai' || action === 'recheck') {
      const out = await staffRequestAction(ref, str(body.requestId, 64), action, g.actor)
      if (!out) return buildApiError(action === 'apply-ai' ? 'There is no AI reading to apply' : 'Request not found', 404)
      return buildApiSuccess(out, action === 'apply-ai' ? 'AI reading applied' : 'Checked the mailbox again')
    }

    if (action === 'answer') {
      const r = await prisma.agendaServiceRequest.findFirst({ where: { id: str(body.requestId, 64), bookingRef: ref } })
      if (!r) return buildApiError('Request not found', 404)
      const answers: PartAnswerInput[] = (Array.isArray(body.answers) ? body.answers : [])
        .map(a => a as Record<string, unknown>)
        .filter(a => typeof a.serviceId === 'string' && (a.answer === 'CONFIRMED' || a.answer === 'DECLINED'))
        .map(a => ({ serviceId: a.serviceId as string, answer: a.answer as PartAnswerInput['answer'], ref: str(a.ref, 191) || null, note: String(a.note ?? '').trim().slice(0, 1000) || null }))
      if (!answers.length) return buildApiError('Pick Confirmed or Declined for at least one part')
      await applyAnswers(r, answers, g.actor.name ?? 'Staff', 'staff', g.actor)
      const fresh = await prisma.agendaServiceRequest.findUniqueOrThrow({ where: { id: r.id } })
      return buildApiSuccess((await withThreads([fresh]))[0], 'Answer saved')
    }

    if (action === 'reassign') {
      if (isAssignLocked(g.booking.status)) return buildApiError(assignLockMessage(g.booking.status, ref), 409)
      const providerName = str(body.providerName, 191)
      if (!providerName) return buildApiError('Pick the new supplier')
      const svc = await reassignService(ref, str(body.serviceId, 64), {
        providerName,
        contactName: str(body.contactName, 191) || null,
        contactPhone: str(body.contactPhone, 64) || null,
        contactEmail: str(body.contactEmail, 191) || null,
      }, g.actor)
      if (!svc) return buildApiError('Service not found', 404)
      return buildApiSuccess(svc, `Moved to ${providerName} — send them a request`)
    }

    return buildApiError('Unknown action')
  } catch (err) {
    if (isMissingTable(err)) return buildApiError(NOT_INSTALLED, 503)
    console.error('[vn-services requests POST] failed:', err)
    return buildApiError(action === 'send' ? 'Could not send the supplier email' : 'Could not complete that', 500)
  }
}
