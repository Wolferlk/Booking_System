/**
 * Activity Only bookings: tours, activities and transfers, with no hotel and no
 * flights.
 *
 * It sits next to Hotel Only (`hotel-only.ts`) and Flight Only
 * (`flight-only.ts`), but it waives much less. The guest arranges their own stay
 * and travel, while operations still runs the ground: agenda, drivers, tickets,
 * client reconfirmation and QC all still apply. Only the hotel and flight parts
 * of the file stop being chased.
 *
 * It is an explicit operator decision, recorded on `Booking.activityOnly`. It is
 * never on together with Hotel Only or Flight Only, and the APIs refuse that.
 *
 * Pure and Prisma-free: server routes and client components both import it.
 */
import type { OpsModule } from '@/lib/flight-only'

/** Badge text, kept in one place so no screen invents its own wording. */
export const ACTIVITY_ONLY_LABEL = 'Activity Only'
export const ACTIVITY_ONLY_SHORT = 'AO'

export type ActivityOnlyModule = Extract<OpsModule, 'accommodation' | 'flights'>

export interface ActivityWaivedModule {
  key: ActivityOnlyModule
  label: string
  why: string
  icon: string
}

/** Everything Activity Only switches off. The confirm dialog lists these. */
export const ACTIVITY_ONLY_WAIVED: ActivityWaivedModule[] = [
  { key: 'accommodation', label: 'Hotels & hotel reconfirmation', icon: '🏨', why: 'No stay is sold — the guest arranges their own accommodation' },
  { key: 'flights',       label: 'Flights',                       icon: '✈️', why: 'The guest arranges their own travel' },
]

const WAIVED_KEYS = new Set<OpsModule>(ACTIVITY_ONLY_WAIVED.map(m => m.key))

export interface ActivityOnlyCandidate {
  activityOnly?: boolean | null
}

/** Is this booking Activity Only? Set by an operator, never guessed from the data. */
export function isActivityOnlyBooking(b: ActivityOnlyCandidate | null | undefined): boolean {
  return b?.activityOnly === true
}

/** Does Activity Only waive `module` on this booking? */
export function activityOnlyWaives(
  b: ActivityOnlyCandidate | null | undefined,
  module: OpsModule,
): boolean {
  return isActivityOnlyBooking(b) && WAIVED_KEYS.has(module)
}

/** Tailwind classes for the badge. Violet, so it differs from Hotel (amber) and Flight (sky). */
export const ACTIVITY_ONLY_BADGE_CLASS =
  'bg-violet-50 text-violet-800 border-violet-300'

/** The audit note written to `StatusEvent` when the flag is toggled. */
export function activityOnlyAuditNote(on: boolean, reason?: string | null): string {
  const head = on
    ? 'Marked as Activity Only booking — hotels, hotel reconfirmation and flights waived'
    : 'Activity Only removed — hotels and flights apply again'
  const tail = reason?.trim() ? ` · ${reason.trim()}` : ''
  return `${head}${tail}`
}
