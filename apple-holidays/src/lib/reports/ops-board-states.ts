/**
 * The board's two derived check states, shared by the dashboard and the mail.
 *
 * Lived in `ops-board-parts.tsx` until the daily report started printing the
 * same cards; that file is a client component, so the rules moved here and are
 * re-exported from it. One definition means a booking can never read amber on
 * the board and green in the morning mail.
 */
import type { ReadinessState } from '@/lib/booking-readiness'
import type { OpsDayRow } from './ops-day-data'

/** `OpsDayRow.testFile.field` for a file on the test-booking register. */
export const TEST_REGISTER_FIELD = 'Test register'

/**
 * Reconfirmation is two independent signals and the board treats either one as
 * enough — a guest who has confirmed in writing does not also need a call, and a
 * completed pre-tour call reconfirms a booking whose status has not caught up.
 * Both signals in is the only fully-green state.
 */
export function reconfirmState(r: Pick<OpsDayRow, 'hotelOnly' | 'clientConfirmed' | 'preTourCall'> & Partial<Pick<OpsDayRow, 'deskReconfirm' | 'cancelled' | 'cancelPending' | 'reconfirmBreached' | 'reconfirmDelay' | 'status' | 'testFile'>>): ReadinessState {
  // Hotel Only (the row's flag also covers Flight Only) has no tour to run the
  // guest through, so neither signal is ever coming. N/A, not pending — the
  // desk must not be sent chasing it.
  if (r.hotelOnly) return 'NA'
  // DRAFT files are not live yet and register test files are not real guests:
  // the Reconfirmation desk and the daily report both leave them out, so the
  // board does too (they put the SL gauge at 104 vs 35 arrivals, 15 Dec 2026).
  if (r.status === 'DRAFT') return 'NA'
  if (r.testFile?.field === TEST_REGISTER_FIELD) return 'NA'
  // Cancelled, or a cancellation waiting on accounts: there is no guest to
  // reconfirm, so the file is out of every reconfirmation count — the same
  // rule as the daily report and the Reconfirmation desk (QA #8, 15 Dec 2026).
  if (r.cancelled || r.cancelPending) return 'NA'
  // The Reconfirmation desk's verdict is final: it closed the case only after
  // the guest (or agent) was reached by AI call, or by the final agenda on
  // WhatsApp / email when the calls could not work.
  if (r.deskReconfirm) return 'DONE'
  if (r.clientConfirmed && r.preTourCall) return 'DONE'
  if (r.clientConfirmed || r.preTourCall) return 'PARTIAL'
  // Past D-10 but the desk has recorded why ("Waiting for client confirmation",
  // "Flights not issued"…): amber, not "Not reconfirmed" red. The file is being
  // handled, the reason is the status. Only a breach with no reason stays red
  // (user, 15 Dec 2026).
  if (r.reconfirmBreached && r.reconfirmDelay) return 'PARTIAL'
  return 'PENDING'
}

/**
 * Amber on the row only because the desk recorded why it is late: no client
 * confirmation, no pre-tour call, not closed by the Reconfirmation desk.
 */
export function reconfirmReasonOnly(r: Parameters<typeof reconfirmState>[0]): boolean {
  return reconfirmState(r) === 'PARTIAL' && !r.clientConfirmed && !r.preTourCall
}

/**
 * The state a file COUNTS as on every reconfirmation total (board ring,
 * drill-down, daily mail, workbook). Same as `reconfirmState`, except that a
 * recorded delay reason alone counts as pending: the row keeps its amber chip,
 * but a reason is not a reconfirmation. On 31 Dec 2026 the D-7 tile read
 * 99/115 done when 30 were reconfirmed and 54 only had a reason typed in.
 */
export function reconfirmCountState(r: Parameters<typeof reconfirmState>[0]): ReadinessState {
  return reconfirmReasonOnly(r) ? 'PENDING' : reconfirmState(r)
}

/**
 * QC1 and QC2 as two separate ticks, both read off the one stage — the same
 * rule as `qcTick` in the board's `ops-board-parts.tsx`.
 */
export function qcRoundState(r: Pick<OpsDayRow, 'hotelOnly' | 'qc'>, round: 1 | 2): ReadinessState {
  if (r.hotelOnly) return 'NA'
  // Trip Journey verdict (same as the booking page) when the board has it.
  const pass = round === 1 ? r.qc.qc1Pass : r.qc.qc2Pass
  if (typeof pass === 'boolean') return pass ? 'DONE' : 'PENDING'
  if (r.qc.stage === 'QC2') return 'DONE'
  if (r.qc.stage === 'QC1') return round === 1 ? 'DONE' : 'PENDING'
  return 'PENDING'
}

/**
 * Tickets Sent, graded like the board's chip: every issued ticket sent is
 * DONE, some is PARTIAL, none is PENDING. Nothing issued yet (or no tickets on
 * the file at all) is NA — there is nothing to send.
 */
export function ticketsSentState(r: Pick<OpsDayRow, 'cancelled' | 'ticketSends'>): ReadinessState {
  const t = r.ticketSends
  if (r.cancelled || t.issued === 0) return 'NA'
  if (t.sent >= t.issued) return 'DONE'
  return t.sent > 0 ? 'PARTIAL' : 'PENDING'
}

/**
 * Driver Details (the daily plan): sent is DONE, scheduled / going out is
 * PARTIAL (on its way), missed is PENDING; off or not applicable is NA.
 */
export function driverBriefState(r: Pick<OpsDayRow, 'driverBrief'>): ReadinessState {
  switch (r.driverBrief.state) {
    case 'sent': return 'DONE'
    case 'scheduled':
    case 'sending': return 'PARTIAL'
    case 'missed': return 'PENDING'
    default: return 'NA'
  }
}

type CallScope = Pick<OpsDayRow, 'hotelOnly'>
  & Partial<Pick<OpsDayRow, 'flightOnly' | 'flightBooking' | 'callHotelOnly'>>

/**
 * Whether a WhatsApp call request counts for this file. Never for a flight
 * booking (Flight Only mark, or a B2C order that is only air tickets). A Hotel
 * Only file counts unless the board setting is switched off: those guests do
 * get the request, so leaving them out hid the ones not sent (30 Dec 2026).
 */
export function callApplies(r: CallScope): boolean {
  if (r.flightOnly || r.flightBooking) return false
  return !r.hotelOnly || r.callHotelOnly === true
}

export function callState(r: CallScope & Pick<OpsDayRow, 'call'>): ReadinessState {
  if (!callApplies(r)) return 'NA'
  switch (r.call.approval) {
    case 'approved':      return 'DONE'
    case 'pending':       return 'PARTIAL'
    case 'not_requested': return 'PENDING'
    default:              return 'NA'
  }
}
