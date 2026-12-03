/**
 * Keep AI calls on whichever number the booking's automations use: the guest's
 * WhatsApp, or the agent's when the booking is routed to its agent
 * (see guest-route.ts).
 *
 * Called after a contact save and after the route switch flips. Only acts
 * when that number actually changed: it re-points a live AI-call service
 * (only when the service was following the old number; see syncAiCallsPhone),
 * then runs the usual "number assigned" engage step (call-permission request
 * plus registration), under all of that step's own guards. Never throws: the
 * save has already succeeded.
 */
import { syncAiCallsPhone, type AiCallSync } from '@/lib/contact-reach'
import { autoEngageGuest, type EngageOutcome } from '@/lib/guest-automation'
import { pickCallDigits, type RouteContacts } from '@/lib/guest-route'

export interface CallNumberFollow {
  from: string | null
  to: string | null
  aiCallsSync: AiCallSync | null
  guestEngage: EngageOutcome | null
}

export async function followCallNumber(p: {
  bookingRef: string
  before: RouteContacts
  after: RouteContacts
  routedBefore: boolean
  routedAfter: boolean
  actor: string
}): Promise<CallNumberFollow> {
  const from = pickCallDigits(p.before, p.routedBefore)
  const to = pickCallDigits(p.after, p.routedAfter)
  if (!to || to === from) return { from, to, aiCallsSync: null, guestEngage: null }

  const aiCallsSync = await syncAiCallsPhone({
    bookingRef: p.bookingRef,
    nextDigits: to,
    // The numbers the service may have been following until now.
    previous: p.routedBefore
      ? [p.before.agentWhatsapp, p.before.agentPhone]
      : [p.before.contactWhatsapp, p.before.contactPhone],
  })
  const guestEngage = await autoEngageGuest({
    bookingRef: p.bookingRef,
    actor: p.actor,
    trigger: 'number-assigned',
  }).catch((err): EngageOutcome => ({ status: 'skipped', reason: err instanceof Error ? err.message : String(err) }))

  return { from, to, aiCallsSync, guestEngage }
}
