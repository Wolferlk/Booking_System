import { buildApiError } from '@/lib/utils'
import { requireMailbox, bookingOutOfScope, type MailboxActor } from '@/lib/mailbox/guard'
import { bookingEmails, loadThreadBooking, type ThreadBooking, type ThreadEmail } from './server'

/**
 * Preamble shared by every /api/bookings/[ref]/mail-thread route: Mail Box
 * access, the booking, the same country scope every booking read applies, and
 * the ERP emails that belong to it (which also decides which email ids may be
 * opened or replied to — an id from another booking is a 404).
 */
export async function threadContext(ref: string): Promise<
  | { error: Response }
  | { actor: MailboxActor; booking: ThreadBooking; emails: ThreadEmail[]; erpError: string | null }
> {
  const gate = await requireMailbox('use')
  if ('error' in gate) return { error: gate.error }

  const booking = await loadThreadBooking(ref)
  if (!booking) return { error: buildApiError('Booking not found', 404) }
  if (bookingOutOfScope(gate.actor, booking.operationCountry)) return { error: buildApiError('Forbidden', 403) }

  let emails: ThreadEmail[] = []
  let erpError: string | null = null
  try {
    emails = await bookingEmails(booking.bookingRef, booking.cntlNumber)
  } catch (err) {
    console.error('[mail-thread] ERP read failed', err instanceof Error ? err.message : err)
    erpError = 'The ERP database could not be reached — try again in a minute.'
  }
  return { actor: gate.actor, booking, emails, erpError }
}
