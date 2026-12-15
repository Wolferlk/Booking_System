/**
 * Who may switch guest automation, and the OTP target for turning it OFF.
 * Shared by /api/verification/request (issues the code) and
 * /api/bookings/[ref]/guest-automation (spends it) so both derive the same target.
 */
import { bookingTarget } from '@/lib/action-verification'
import type { GuestAutoKind } from '@/lib/guest-auto-switches'

/** Same desks that run the guest WhatsApp panel and AI calls (client-safe list). */
export { GUEST_AUTOMATION_ROLES } from '@/lib/guest-automation-roles'

export function guestAutomationKinds(raw: unknown): GuestAutoKind[] {
  const list = Array.isArray(raw) ? raw : [raw]
  const kinds = list.filter((k): k is GuestAutoKind => k === 'messages' || k === 'calls' || k === 'emails')
  return Array.from(new Set(kinds)).sort()
}

export function guestAutomationTarget(bookingRef: string, kinds: GuestAutoKind[]): string {
  return `${bookingTarget(bookingRef)}:guest-auto-off:${[...kinds].sort().join('+')}`
}
