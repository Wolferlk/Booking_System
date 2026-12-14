/**
 * Agent ID / Sales Person / Guest — read AGAIN from the AI Quotation system
 * (Aahaas Flow) when OPS still has them blank.
 *
 * WHY THIS EXISTS (VN43915 / quotation 511633)
 *
 * A Small & Medium quote built in the n8n travel quote is confirmed into Apple
 * with no guest ("Aahaas Enquiry"), no sales person and no agency reference —
 * the desk fills those in on the AI Quotation side, usually AFTER the
 * confirmation, and that save is kept in Flow only ("Apple was not written
 * to"). OPS reads Flow at import (`withFlowParties`), but the import has
 * normally already happened by then (VN43915: imported 07:04, parties saved
 * 07:37), and nothing asked again — the daily update check only re-reads a
 * booking when APPLE changes, and Apple never does. Quotes made entirely in
 * Apple are not affected: Apple's own confirm screen carries all three.
 *
 * So when a booking page is opened and one of the three is still blank, ask
 * Flow again.
 *
 * Rules:
 *   - Fills BLANKS only. A value already on file — from Apple, from the import,
 *     or typed by somebody — is never replaced.
 *   - The lead guest is renamed only while it is still the n8n placeholder
 *     ("Aahaas Enquiry"). One passenger row, by primary key.
 *   - At most one Flow call per booking per REFRESH_EVERY_MS (per server
 *     process), and only for bookings that have a CNTL / quotation number.
 *   - Never throws. Flow down, slow or holding nothing = nothing changes.
 */

import { prisma } from '@/lib/prisma'
import { fetchFlowParties, flowGuestDisplay, quotationDigits } from '@/lib/flow-parties'
import { fillAsExtrasBlanks, type AsBookingExtras } from '@/lib/as-booking-extras'

const REFRESH_EVERY_MS = 10 * 60_000
const lastAsked = new Map<string, number>()

/** The guest n8n's Small & Medium payload sends when it has none ("Aahaas Enquiry", maybe titled). */
export function isPlaceholderGuest(name: string | null | undefined): boolean {
  const s = String(name ?? '').replace(/\s+/g, ' ').trim()
  return /^(?:(?:mr|mrs|ms|miss|mstr|master|dr)\.?\s+)?aahaas\s+enquiry$/i.test(s)
}

export interface PartiesRefreshInput {
  bookingRef: string
  cntlNumber: string | null | undefined
  extras: AsBookingExtras | null
  lead: { id: string; name: string | null } | null
}

export interface PartiesRefreshResult {
  /** The extras as stored after the fill, when they changed. */
  extras: AsBookingExtras | null
  /** The lead guest's new name, when it was replaced. */
  leadName: string | null
}

/** Is anything still blank that Flow could fill? Pure — no I/O. */
export function partiesNeedRefresh(input: PartiesRefreshInput): boolean {
  if (!quotationDigits(input.cntlNumber)) return false
  return !input.extras?.agentId || !input.extras?.salesPerson || isPlaceholderGuest(input.lead?.name)
}

export async function refreshBlankPartiesFromFlow(input: PartiesRefreshInput): Promise<PartiesRefreshResult | null> {
  try {
    if (!partiesNeedRefresh(input)) return null
    const now = Date.now()
    const prev = lastAsked.get(input.bookingRef) ?? 0
    if (now - prev < REFRESH_EVERY_MS) return null
    lastAsked.set(input.bookingRef, now)
    if (lastAsked.size > 5000) {
      lastAsked.forEach((at, ref) => { if (now - at > REFRESH_EVERY_MS) lastAsked.delete(ref) })
    }

    const flow = await fetchFlowParties([input.cntlNumber])
    if (!flow) return null

    const extras = (!input.extras?.agentId && flow.agentReference) || (!input.extras?.salesPerson && flow.salesPerson)
      ? await fillAsExtrasBlanks(input.bookingRef, {
        agentId: flow.agentReference,
        salesPerson: flow.salesPerson,
      })
      : null

    let leadName: string | null = null
    const guest = flowGuestDisplay(flow)
    if (guest && input.lead && isPlaceholderGuest(input.lead.name) && !isPlaceholderGuest(guest)) {
      // Re-read inside the write: only while the row still holds the placeholder.
      const res = await prisma.passenger.updateMany({
        where: { id: input.lead.id, name: input.lead.name ?? '' },
        data: { name: guest },
      })
      if (res.count === 1) leadName = guest
    }

    if (extras || leadName) {
      console.log(
        `[flow-parties] ${input.bookingRef}: blanks filled from AI Quotation —` +
        ` agentId=${extras?.agentId && !input.extras?.agentId ? 'yes' : 'no'}` +
        ` salesPerson=${extras?.salesPerson && !input.extras?.salesPerson ? 'yes' : 'no'}` +
        ` guest=${leadName ? 'yes' : 'no'}`,
      )
    }
    return extras || leadName ? { extras, leadName } : null
  } catch (err) {
    console.warn('[flow-parties] refresh skipped:', err instanceof Error ? err.message : err)
    return null
  }
}
