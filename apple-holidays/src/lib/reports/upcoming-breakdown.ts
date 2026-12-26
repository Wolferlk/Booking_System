/**
 * The report's "Upcoming" count, split the way the All Bookings result bar
 * splits it (`breakdown=1` in api/bookings/route.ts), so the two can be read
 * side by side: arrival from tomorrow, test files, replaced B2C versions and
 * B2B Agent Portal flights left out, cancelled files shown but not counted as
 * active.
 *
 * Pure: the caller reads the rows and the three ref lists.
 */
import type { BookingStatus } from '@prisma/client'
import { STATUS_LABELS } from '@/lib/state-machine'
import { isB2cBooking } from '@/lib/booking-source'
import { inSelectedCountries, isCancelledStatus, resolveCountry, UNASSIGNED, labelFor } from './booking-lines'

export interface UpcomingBreakdownRow {
  key: string
  label: string
  /** What All Bookings shows for this chip (cancelled files included). */
  all: number
  active: number
  /** Cancelled or waiting for accounts to approve the cancellation. */
  cancelled: number
}

export interface UpcomingBreakdown {
  /** The big number on All Bookings with "arrival from tomorrow" set. */
  all: number
  active: number
  cancelled: number
  pendingCancel: number
  byStatus: UpcomingBreakdownRow[]
  byCountry: UpcomingBreakdownRow[]
  byChannel: UpcomingBreakdownRow[]
  /** Hotel only / flight only / activity only marks; empty ones are dropped. */
  marks: UpcomingBreakdownRow[]
}

export interface UpcomingLeftOut {
  tests: number
  replaced: number
  /** Flights agents bought on the store's flight portal. */
  portal?: number
  /** False when the test register could not be read, so tests may be counted. */
  testsChecked?: boolean
}

export interface UpcomingRow {
  bookingRef: string
  agent: string | null
  status: string
  operationCountry: string | null
  tourDestination: string | null
  hotelOnly: boolean
  flightOnly: boolean
  activityOnly: boolean
}

export function splitUpcoming<T extends UpcomingRow>(
  rows: T[],
  hide: { tests: Set<string>; portal: Set<string>; replaced: Set<string>; testsChecked: boolean },
  countries: string[],
): { active: T[]; breakdown: UpcomingBreakdown; leftOut: UpcomingLeftOut } {
  const leftOut = { tests: 0, replaced: 0, portal: 0, testsChecked: hide.testsChecked }
  const countryOf = (r: T) => resolveCountry(r.operationCountry, r.bookingRef, r.tourDestination)

  const listed = rows.filter(r => {
    if (!inSelectedCountries(countryOf(r), countries)) return false
    if (hide.replaced.has(r.bookingRef)) { leftOut.replaced++; return false }
    if (hide.tests.has(r.bookingRef)) { leftOut.tests++; return false }
    if (hide.portal.has(r.bookingRef)) { leftOut.portal++; return false }
    return true
  })

  const tally = (picked: T[], key: string, label: string): UpcomingBreakdownRow => {
    const cancelled = picked.filter(r => isCancelledStatus(r.status)).length
    return { key, label, all: picked.length, active: picked.length - cancelled, cancelled }
  }
  const groupBy = (keyOf: (r: T) => string, label: (key: string) => string) => {
    const groups = new Map<string, T[]>()
    for (const r of listed) {
      const key = keyOf(r)
      const group = groups.get(key)
      if (group) group.push(r)
      else groups.set(key, [r])
    }
    return Array.from(groups, ([key, picked]) => tally(picked, key, label(key))).sort((a, b) => b.all - a.all)
  }

  const active = listed.filter(r => !isCancelledStatus(r.status))
  return {
    active,
    leftOut,
    breakdown: {
      all: listed.length,
      active: active.length,
      cancelled: listed.filter(r => r.status === 'CANCELLED').length,
      pendingCancel: listed.filter(r => r.status === 'PENDING_CANCELLATION').length,
      byStatus: groupBy(r => r.status, k => STATUS_LABELS[k as BookingStatus] ?? k.replace(/_/g, ' ')),
      byCountry: groupBy(countryOf, k => (k === UNASSIGNED ? 'No country' : labelFor(k))),
      byChannel: groupBy(r => (isB2cBooking(r.agent) ? 'B2C' : 'B2B'), k => k),
      marks: [
        tally(listed.filter(r => r.hotelOnly), 'hotelOnly', 'Hotel only'),
        tally(listed.filter(r => r.flightOnly), 'flightOnly', 'Flight only'),
        tally(listed.filter(r => r.activityOnly), 'activityOnly', 'Activity only'),
      ].filter(m => m.all > 0),
    },
  }
}
