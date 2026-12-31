/**
 * The time a guest document prints for one movement — one rule for every
 * document, so the agenda PDF and the Tour Confirmation can never disagree.
 *
 * VN43582 (26 Dec 2026): the Tour Confirmation only knew "meeting time", and a
 * shared (SIC) movement usually has a pickup window instead, so the guest got
 * two tour days with no time at all — next to an agenda PDF that had them.
 *
 *   free day at the hotel → no time (nobody collects the guest)
 *   shared transfer       → its window, "7:00 AM – 7:30 AM"
 *   anything else         → the meeting time, else a window if that is all there is
 *
 * Empty string when there is nothing to print.
 */
import { range12h, to12h } from '@/lib/clock-time'
import { detectLeisureDay, isGuestFreeDay } from '@/lib/leisure-day'
import { alignPickupText } from '@/lib/pickup-text'

export interface TimedMovement {
  serviceType?: string | null
  meetingTime?: string | null
  timeFrom?: string | null
  timeTo?: string | null
  location?: string | null
  fromPoint?: string | null
  toPoint?: string | null
  details?: string | null
  isLeisure?: boolean | null
  assignment?: unknown
}

const WHO = ['driverName', 'driverId', 'driver', 'vendorName', 'vendorId', 'vendor', 'guideName', 'tourVendorName', 'tourVendorId']
function somebodyIsOnIt(a: unknown): boolean {
  return !!a && typeof a === 'object' && WHO.some(k => Boolean((a as Record<string, unknown>)[k]))
}

/**
 * A free day, including one written as "hotel → city centre · Day at leisure at
 * the Hotel!". Generated charts store those as `isLeisure: false` with an 08:00
 * nobody chose, so the text decides here — unless somebody is allocated to the
 * row, or its details mention a transfer, pickup or driver.
 */
export function isFreeDayMovement(m: TimedMovement): boolean {
  if (isGuestFreeDay(m)) return true
  if (!m.details || somebodyIsOnIt(m.assignment)) return false
  return detectLeisureDay({ serviceType: m.serviceType, toPoint: m.details, details: m.details }, { broad: true })
}

/** The details a document prints: a pickup time written in them follows the meeting time. */
export function movementDetailsText(m: TimedMovement): string {
  return (alignPickupText(m) ?? '').trim()
}

export function movementTimeText(m: TimedMovement): string {
  if (isFreeDayMovement(m)) return ''
  const window = range12h(m.timeFrom, m.timeTo)
  if (m.serviceType === 'SIC_TRANSFER' && window) return window
  return m.meetingTime ? to12h(m.meetingTime) : window
}
