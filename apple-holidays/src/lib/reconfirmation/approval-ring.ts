/**
 * Guest taps "Allow" on the WhatsApp call request → the reconfirmation call
 * goes right away (QA #22 / #38, 2026-12-11).
 *
 * Before: a reconfirmation try that hit a number without call permission sent
 * the Allow request and ended "awaiting call approval". When the guest then
 * tapped Allow nothing reacted to it — the call waited for the next planned
 * try (the desk's next call time; the call server's own retry gap, 40 min, or
 * the next day once its per-row cap was used up), and the waiting try still
 * counted as one of the tries, so a guest who allowed on the last try got the
 * final agenda instead of a call.
 *
 * Two paths, depending on who runs the guest's reconfirmation:
 *
 *  - Desk case open (QUEUED / CALLING): the desk engine checks, every tick,
 *    `approvedSince()` for a case whose last try was "not approved". On a yes
 *    the waiting tries are marked `waived` (they no longer count) and the gap
 *    is cleared, so the same tick rings, even outside the call window. Nothing here
 *    touches the case — the engine owns it.
 *  - No open desk case: the call server's own reconfirm row is still waiting
 *    for approval. `ringReconfirmAfterApproval()` — called by the inbox sync the
 *    moment an answer settles as approved — dials that row now with the same
 *    guards the desk uses: trip within the desk's lead days, not reconfirmed
 *    yet, not cancelled / test, calls on for the booking, agenda confirmed
 *    (when the desk setting asks for it).
 *
 * 2026-12-18: the Allow rings the call even when the right time has passed —
 * outside the call window, after the last call time / last call day, or after
 * the desk already stopped calling for "not approved" (final agenda pending, or
 * sent and waiting for the guest's YES). Only an Allow older than 60 min (the
 * engine was down) waits for the normal call window.
 */
import { prisma } from '@/lib/prisma'
import { checkLivePermissions } from '@/lib/te/call-approvals'
import { normalizePhone, tePost } from '@/lib/te/te-api'
import { isGuestAutoOff } from '@/lib/guest-auto-switches'
import { teBaseRef, teRefsOf } from '@/lib/guest-extra-numbers'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import { agendaSealFor } from '@/lib/agenda-confirm'
import { daysBetween, getCase, getSettings, localDate, tzOffsetMin } from './store'

/** Same labels the inbox sync writes for a call-request answer (kept in step by hand: no import cycle). */
const APPROVED_BODY = '✅ Approved WhatsApp call request'
const ANSWERED_BODY = '📞 Answered the WhatsApp call request'

const APPROVAL_ERROR_RE = /approv/i
const CANCELLED = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']
/** A server row older than this is not "the try the guest just answered". */
const ROW_FRESH_MS = 3 * 86_400_000
/** One ring per row per window, whichever of the many inbox syncs sees the answer first. */
const RUNG_TTL_MS = 15 * 60_000
const rung = new Map<string, number>()

const last9 = (p: string | null | undefined) => normalizePhone(p).slice(-9)

/**
 * When the guest allowed WhatsApp calls after `since`: the time of their
 * approved answer in the chat, or null. A stand-in "Answered…" row counts once
 * Meta's live permission says allowed.
 */
export async function approvedSince(ref: string, since: Date, extraPhones: (string | null | undefined)[] = []): Promise<Date | null> {
  const refs = await teRefsOf(ref).catch(() => [ref])
  const svcs = await prisma.tbl_te_service.findMany({
    where: { booking_ref: { in: refs } }, select: { call_phone: true, customer_phone: true },
  }).catch(() => [])
  const phones = Array.from(new Set(
    [...svcs.flatMap(s => [s.call_phone, s.customer_phone]), ...extraPhones]
      .map(p => normalizePhone(p)).filter(p => p.length >= 8),
  ))
  if (!phones.length) return null
  const rows = await prisma.whatsAppMessage.findMany({
    where: { direction: 'inbound', body: { in: [APPROVED_BODY, ANSWERED_BODY] }, createdAt: { gt: since }, phone: { in: phones } },
    select: { phone: true, body: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
    take: 10,
  }).catch(() => [])
  const approved = rows.find(r => r.body === APPROVED_BODY)
  if (approved) return approved.createdAt
  const answered = rows.filter(r => r.body === ANSWERED_BODY)
  if (!answered.length) return null
  const live = await checkLivePermissions(answered.map(r => ({ phone: r.phone, bookingRef: ref }))).catch(() => new Map<string, boolean>())
  return answered.find(r => live.get(normalizePhone(r.phone)) === true)?.createdAt ?? null
}

/**
 * The inbox just settled these numbers' call-request answers as approved: dial
 * any reconfirmation the call server is holding for that approval. Never throws.
 */
export async function ringReconfirmAfterApproval(phones: string[]): Promise<void> {
  try {
    const keys = Array.from(new Set(phones.map(last9).filter(k => k.length === 9)))
    if (!keys.length) return
    const settings = await getSettings()
    const candidates = await prisma.tbl_te_service.findMany({
      where: { status: 'active', OR: keys.flatMap(k => [{ call_phone: { endsWith: k } }, { customer_phone: { endsWith: k } }]) },
      select: { id: true, booking_ref: true, call_phone: true, customer_phone: true },
      take: 20,
    })
    const services = candidates.filter(s => keys.includes(last9(s.call_phone || s.customer_phone)))
    const now = new Date()
    for (const svc of services) {
      const ref = teBaseRef(svc.booking_ref)
      const tag = `[reconfirm-approval] ${svc.booking_ref}`
      try {
        const rows = await prisma.tbl_te_call_schedule.findMany({
          where: {
            service_id: svc.id, phase: 'reconfirm', status: 'no_answer',
            last_attempt_at: { gte: new Date(now.getTime() - ROW_FRESH_MS) },
          },
          select: { id: true, error: true, last_attempt_at: true },
          orderBy: { id: 'desc' },
          take: 3,
        })
        const row = rows.find(r => APPROVAL_ERROR_RE.test(r.error ?? ''))
        if (!row) continue
        const rowKey = String(row.id)
        if ((rung.get(rowKey) ?? 0) > Date.now()) continue

        // A desk case decides for itself: open, final agenda pending or waiting
        // for the YES → its tick rings within ~2 min (approvedSince, even past
        // the call times); paused / done → no call from here.
        // Only a booking staff took off the desk is back on the server's plan.
        const c = await getCase(ref)
        if (c && c.stage !== 'EXCLUDED') continue

        const b = await prisma.booking.findUnique({
          where: { bookingRef: ref },
          select: { status: true, cancelledAt: true, arrivalDate: true, operationCountry: true },
        })
        if (!b || CANCELLED.includes(b.status) || b.cancelledAt) continue
        if (await isTestBookingForGuestMessages(ref).catch(() => true)) continue
        if (await isGuestAutoOff(ref, 'calls').catch(() => true)) continue

        const off = tzOffsetMin(b.operationCountry, ref)
        const d = daysBetween(localDate(off, now), b.arrivalDate.toISOString().slice(0, 10))
        if (d < 0 || d > settings.leadDays) continue
        // No call-window check: the guest just tapped Allow, so the call goes
        // now even when the call times / window have passed (2026-12-18).
        const refs = await teRefsOf(ref).catch(() => [ref])
        const done = await prisma.tbl_te_reconfirmation.findFirst({
          where: { booking_ref: { in: refs }, created_at: { gte: new Date(b.arrivalDate.getTime() - 21 * 86_400_000) } },
          select: { id: true },
        }).catch(() => null)
        if (done) continue
        if (settings.requireConfirmedAgenda && !(await agendaSealFor(ref))) {
          console.info(`${tag}: guest allowed calls, call held — agenda not confirmed by TE yet`)
          continue
        }

        rung.set(rowKey, Date.now() + RUNG_TTL_MS)
        // force: the tries that only waited for the Allow must not block the
        // real call, whatever the time.
        await tePost(`schedule/${rowKey}/call`, { force: true })
        console.info(`${tag}: guest allowed WhatsApp calls — reconfirmation call placed now (row ${rowKey})`)
      } catch (err) {
        console.error(`${tag}: ring after approval failed:`, err instanceof Error ? err.message : err)
      }
    }
    for (const [k, until] of Array.from(rung)) if (until <= Date.now()) rung.delete(k)
  } catch (err) {
    console.error('[reconfirm-approval] failed:', err instanceof Error ? err.message : err)
  }
}
