/**
 * Bulk "call request" (WhatsApp call-permission request) for the Operations Board.
 *
 * The board shows a booking's call request as "Not sent" when the approval
 * ledger (te/call-approvals.ts) has no send for its number: the request never
 * went out, or the send failed (a failed send is never written to the ledger).
 * This sends the same request the booking page's "Send Allow request" button
 * sends (autoEngageGuest with force), for many bookings at once.
 *
 * Each booking is re-checked here, because the board the desk is looking at may
 * be minutes old:
 *   · already accepted, or a request sent in the last 24 h → skipped
 *   · cancelled, trip over, test booking, AI calls OFF, no number with a country
 *     code → skipped by autoEngageGuest's own guards
 *   · B2B flight-only bookings → skipped (they get no automation by default; the
 *     booking page button still works for one-off sends)
 * At most MAX_BULK_CALL_REQUESTS per call, three at a time.
 */
import { prisma } from '@/lib/prisma'
import { autoEngageGuest } from '@/lib/guest-automation'
import { getApprovalEntry } from '@/lib/te/call-approvals'
import { callDigitsFor } from '@/lib/guest-route'
import { isB2bFlightOnly, FLIGHT_ONLY_SKIP } from '@/lib/b2b-flight-only'
import { isFlightBookingForCalls, FLIGHT_BOOKING_CALL_SKIP } from '@/lib/flight-booking-calls'
import { isInCountryScope } from '@/lib/country-detection'

export const MAX_BULK_CALL_REQUESTS = 40
const RECENT_SEND_MS = 24 * 60 * 60 * 1000
const PARALLEL = 3

export type BulkCallRequestStatus = 'sent' | 'already-allowed' | 'skipped' | 'failed'

export interface BulkCallRequestResult {
  bookingRef: string
  status: BulkCallRequestStatus
  /** Plain words for the desk. */
  detail: string
}

const APPROVAL_WORDS: Record<string, string> = {
  requested: 'Call request sent',
  'rate-limited': 'An earlier request is still waiting — Meta will not send a new one until the guest taps Allow on it',
  allowed: 'Guest already allows calls',
  failed: 'Could not send',
}

async function sendOne(ref: string, actor: string, scope: string | null): Promise<BulkCallRequestResult> {
  const out = (status: BulkCallRequestStatus, detail: string): BulkCallRequestResult => ({ bookingRef: ref, status, detail })
  const b = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: {
      bookingRef: true, operationCountry: true, status: true, cancelledAt: true,
      contactWhatsapp: true, agentWhatsapp: true, agentPhone: true,
    },
  })
  if (!b) return out('skipped', 'Booking not found')
  if (scope && scope !== 'ALL' && !isInCountryScope(b.operationCountry, scope)) return out('skipped', 'Outside your country')
  if (b.cancelledAt || b.status === 'CANCELLED' || b.status === 'PENDING_CANCELLATION') return out('skipped', 'Booking is cancelled')
  if (await isB2bFlightOnly(ref)) return out('skipped', FLIGHT_ONLY_SKIP)
  if (await isFlightBookingForCalls(ref)) return out('skipped', FLIGHT_BOOKING_CALL_SKIP)

  const phone = await callDigitsFor(ref, b)
  if (!phone) return out('skipped', 'No WhatsApp number with a country code')

  // The board may be stale: never double-send.
  const entry = await getApprovalEntry(phone).catch(() => null)
  if (entry?.approvedAt) return out('already-allowed', 'Guest already allows calls')
  if (entry?.requestedAt && Date.now() - Date.parse(entry.requestedAt) < RECENT_SEND_MS) {
    return out('skipped', `Already sent ${new Date(entry.requestedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' })} (Colombo)`)
  }

  const r = await autoEngageGuest({ bookingRef: ref, actor, trigger: 'manual', force: true })
    .catch(err => ({ status: 'skipped' as const, reason: err instanceof Error ? err.message : String(err), approval: undefined }))
  if (r.status === 'skipped') return out('skipped', r.reason ?? 'Skipped')
  const stage = r.approval ?? 'failed'
  if (stage === 'allowed') return out('already-allowed', APPROVAL_WORDS.allowed)
  if (stage === 'failed') return out('failed', APPROVAL_WORDS.failed)
  return out('sent', APPROVAL_WORDS[stage] ?? 'Call request sent')
}

export async function sendBulkCallRequests(p: {
  refs: string[]
  actor: string
  /** The user's country; null / 'ALL' = every country. */
  scope: string | null
}): Promise<BulkCallRequestResult[]> {
  const refs = Array.from(new Set(p.refs.map(r => String(r).trim()).filter(Boolean))).slice(0, MAX_BULK_CALL_REQUESTS)
  const results: BulkCallRequestResult[] = []
  for (let i = 0; i < refs.length; i += PARALLEL) {
    const batch = await Promise.all(refs.slice(i, i + PARALLEL).map(ref =>
      sendOne(ref, p.actor, p.scope).catch((err): BulkCallRequestResult => ({
        bookingRef: ref, status: 'failed', detail: (err instanceof Error ? err.message : String(err)).slice(0, 200),
      }))))
    results.push(...batch)
  }
  return results
}
