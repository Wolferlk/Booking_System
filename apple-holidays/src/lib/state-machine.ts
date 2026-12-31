import type { BookingStatus, UserRole } from '@prisma/client'

export type Transition = {
  from: BookingStatus | BookingStatus[]
  to: BookingStatus
  allowedRoles: UserRole[]
  label: string
  requiresNote?: boolean
  guard?: string
}

// All valid state transitions — Method 1: Manual Vietnam Credit-base Agents
//
// `GT_VN_USER` (Vietnam Ground — Limited) owns the operational stretch from
// TE_REVIEWED through to the D-3 customer message: driver allocation, QC1,
// tickets, QC2 and MSG_SENT_CUSTOMER. It deliberately holds none of the earlier
// booking-creation steps and none of the closing feedback/completion steps.
export const TRANSITIONS: Transition[] = [
  {
    from: 'DRAFT',
    to: 'BT_CONFIRMED',
    allowedRoles: ['BT_USER', 'SUPER_ADMIN',  'GT_TE_USER' ,'ULTRA_SUPER_ADMIN'],
    label: 'Confirm Booking',
  },
  {
    from: 'BT_CONFIRMED',
    to: 'GT_REVIEW',
    allowedRoles: ['BT_USER', 'TE_USER', 'SUPER_ADMIN', 'GT_TE_USER' , 'ULTRA_SUPER_ADMIN'],
    label: 'Submit to Travel Experience',
  },
  {
    from: 'GT_REVIEW',
    to: 'CHANGE_REQUESTED',
    allowedRoles: ['TE_USER', 'SUPER_ADMIN',  'GT_TE_USER' ,'ULTRA_SUPER_ADMIN'],
    label: 'Request Changes',
    requiresNote: true,
  },
  {
    from: 'CHANGE_REQUESTED',
    to: 'BT_CONFIRMED',
    allowedRoles: ['BT_USER', 'SUPER_ADMIN', 'GT_TE_USER' , 'ULTRA_SUPER_ADMIN'],
    label: 'Resubmit after Correction',
    requiresNote: true,
  },
  {
    from: 'GT_REVIEW',
    to: 'GT_VERIFIED',
    allowedRoles: ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Client Confirmed',
  },
  {
    from: 'GT_VERIFIED',
    to: 'OPERATIONS_READY',
    allowedRoles: ['GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER' , 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Mark Operations Ready',
  },
  {
    from: 'OPERATIONS_READY',
    to: 'CLIENT_LIVE',
    allowedRoles: ['GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER' , 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Open Client Portal',
  },
  {
    from: 'CLIENT_LIVE',
    to: 'IN_PROGRESS',
    allowedRoles: ['GT_USER', 'GT_VN_USER', 'GT_TE_USER' ,'TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Mark In Progress',
  },
  // ── Post-trip operations checklist ──────────────────────────────────────
  {
    from: 'IN_PROGRESS',
    to: 'TE_REVIEWED',
    allowedRoles: ['TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'TE Reviewed',
  },
  {
    from: 'TE_REVIEWED',
    to: 'DRIVER_ALLOCATED',
    allowedRoles: ['GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Driver Allocated',
  },
  {
    from: 'DRIVER_ALLOCATED',
    to: 'QC1_PASS',
    allowedRoles: ['TE_USER', 'GT_VN_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'QC1 Pass',
  },
  {
    from: 'QC1_PASS',
    to: 'TICKETS_ISSUED',
    allowedRoles: ['TE_USER', 'GT_VN_USER', 'GT_TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Tickets Issued (Activated)',
  },
  {
    from: 'TICKETS_ISSUED',
    to: 'QC2_PASS',
    allowedRoles: ['TE_USER', 'GT_VN_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'QC2 Pass',
  },
  {
    from: 'QC2_PASS',
    to: 'MSG_SENT_CUSTOMER',
    allowedRoles: ['TE_USER', 'GT_VN_USER', 'GT_TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Message Sent to Customer',
  },
  {
    from: 'MSG_SENT_CUSTOMER',
    to: 'FEEDBACK_DONE',
    allowedRoles: ['TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Feedback Done',
  },
  {
    from: 'FEEDBACK_DONE',
    to: 'COMPLETED',
    allowedRoles: ['TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'],
    label: 'Complete Trip',
  },
]

// Cancellation — allowed from any pre-completion state
export const CANCELLABLE_STATES: BookingStatus[] = [
  'DRAFT', 'BT_CONFIRMED', 'GT_REVIEW', 'CHANGE_REQUESTED',
  'GT_VERIFIED', 'AWAITING_PAYMENT_CONFIRM', 'OPERATIONS_READY', 'CLIENT_LIVE',
  'IN_PROGRESS', 'TE_REVIEWED', 'DRIVER_ALLOCATED', 'QC1_PASS',
  'TICKETS_ISSUED', 'QC2_PASS', 'MSG_SENT_CUSTOMER', 'FEEDBACK_DONE',
]

export const STATUS_LABELS: Record<BookingStatus, string> = {
  DRAFT: 'Draft',
  BT_CONFIRMED: 'Booking Confirmed',
  GT_REVIEW: 'Need Review by TE Team',
  CHANGE_REQUESTED: 'Changes Requested',
  GT_VERIFIED: 'Client Confirmed',
  AWAITING_PAYMENT_CONFIRM: 'Awaiting Payment',
  OPERATIONS_READY: 'Operations Ready',
  CLIENT_LIVE: 'Client Portal Live',
  IN_PROGRESS: 'In Progress',
  TE_REVIEWED: 'TE Reviewed',
  DRIVER_ALLOCATED: 'Driver Allocated',
  QC1_PASS: 'QC1 Pass',
  TICKETS_ISSUED: 'Tickets Issued',
  QC2_PASS: 'QC2 Pass',
  MSG_SENT_CUSTOMER: 'Message Sent to Customer',
  FEEDBACK_DONE: 'Feedback Done',
  COMPLETED: 'Completed',
  PENDING_CANCELLATION: 'Pending Approval — Accounts Team (Cancelling)',
  CANCELLED: 'Confirmed Cancellation',
  AMENDED: 'Amended',
}

export const STATUS_COLORS: Record<BookingStatus, string> = {
  DRAFT: 'bg-gray-100 text-gray-700',
  BT_CONFIRMED: 'bg-blue-100 text-blue-700',
  GT_REVIEW: 'bg-yellow-100 text-yellow-700',
  CHANGE_REQUESTED: 'bg-orange-100 text-orange-700',
  GT_VERIFIED: 'bg-teal-100 text-teal-700',
  AWAITING_PAYMENT_CONFIRM: 'bg-purple-100 text-purple-700',
  OPERATIONS_READY: 'bg-indigo-100 text-indigo-700',
  CLIENT_LIVE: 'bg-green-100 text-green-700',
  IN_PROGRESS: 'bg-emerald-100 text-emerald-700',
  TE_REVIEWED: 'bg-cyan-100 text-cyan-700',
  DRIVER_ALLOCATED: 'bg-sky-100 text-sky-700',
  QC1_PASS: 'bg-violet-100 text-violet-700',
  TICKETS_ISSUED: 'bg-fuchsia-100 text-fuchsia-700',
  QC2_PASS: 'bg-pink-100 text-pink-700',
  MSG_SENT_CUSTOMER: 'bg-rose-100 text-rose-700',
  FEEDBACK_DONE: 'bg-lime-100 text-lime-700',
  COMPLETED: 'bg-gray-100 text-gray-500',
  PENDING_CANCELLATION: 'bg-orange-100 text-orange-700',
  CANCELLED: 'bg-red-100 text-red-700',
  AMENDED: 'bg-amber-100 text-amber-700',
}

// ─── Post-travel derived status (display only) ────────────────────────────
// Once the departure date has passed the trip itself is over, even if the
// operational checklist was never walked through. From that point the badge
// reflects reality: the trip is complete and the only thing still outstanding
// is the guest's feedback form.
//
// This is a DISPLAY layer only — the stored BookingStatus is never changed, so
// every transition, RBAC gate and report keeps working off the real status.

export const POST_TRAVEL_PENDING_REVIEW_LABEL = 'Trip Completed & Pending Customer Review'
export const POST_TRAVEL_COMPLETED_LABEL = 'Trip Completed'

// Once the departure day is past, the workflow status no longer matters —
// DRAFT, IN_PROGRESS, half-finished checklists all read as a completed trip.
// The only exception is a cancellation: that trip never ran, so calling it
// "Trip Completed" would be factually wrong (and misleading for billing).
const POST_TRAVEL_LOCKED_STATES: BookingStatus[] = ['CANCELLED', 'PENDING_CANCELLATION']

/**
 * True once the whole departure day has passed in the viewer's local calendar.
 * A booking departing 06 Aug only flips on 07 Aug — never during the last day.
 */
export function hasTravelEnded(
  departureDate: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!departureDate) return false
  const d = departureDate instanceof Date ? departureDate : new Date(departureDate)
  if (Number.isNaN(d.getTime())) return false
  const endOfTravelDay = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999)
  return now.getTime() > endOfTravelDay.getTime()
}

export type DisplayStatus = {
  label: string
  color: string
  /** true when the label came from the post-travel rule rather than the stored status */
  derived: boolean
}

/**
 * The label + colour a booking's status badge should show.
 *
 * After the travel dates are over:
 *   - guest feedback filled (or already COMPLETED) → "Trip Completed"
 *   - otherwise                                    → "Trip Completed & Pending Customer Review"
 *
 * Before the trip ends — or when no departure date is supplied — the stored
 * status is shown unchanged.
 */
export function getDisplayStatus(
  status: BookingStatus,
  departureDate?: Date | string | null,
  hasCustomerReview = false,
  now: Date = new Date(),
): DisplayStatus {
  if (!POST_TRAVEL_LOCKED_STATES.includes(status) && hasTravelEnded(departureDate, now)) {
    return hasCustomerReview || status === 'COMPLETED'
      ? { label: POST_TRAVEL_COMPLETED_LABEL, color: 'bg-gray-100 text-gray-600', derived: true }
      : { label: POST_TRAVEL_PENDING_REVIEW_LABEL, color: 'bg-amber-100 text-amber-700', derived: true }
  }
  return {
    label: STATUS_LABELS[status] ?? String(status),
    color: STATUS_COLORS[status] ?? 'bg-gray-100 text-gray-600',
    derived: false,
  }
}

export function getAvailableTransitions(
  currentStatus: BookingStatus,
  role: UserRole,
): Transition[] {
  return TRANSITIONS.filter(t => {
    const fromMatch = Array.isArray(t.from)
      ? t.from.includes(currentStatus)
      : t.from === currentStatus
    return fromMatch && t.allowedRoles.includes(role)
  })
}

export function canTransition(
  from: BookingStatus,
  to: BookingStatus,
  role: UserRole,
): boolean {
  return TRANSITIONS.some(t => {
    const fromMatch = Array.isArray(t.from)
      ? t.from.includes(from)
      : t.from === from
    return fromMatch && t.to === to && t.allowedRoles.includes(role)
  })
}

// Booking lifecycle steps for the timeline UI
// hidden: true steps are tracked for step ordering but not shown in the progress bar
export const LIFECYCLE_STEPS: { status: BookingStatus; label: string; step: number; hidden?: boolean }[] = [
  { status: 'DRAFT',                    label: 'Draft',                 step: 1,  hidden: true },
  { status: 'BT_CONFIRMED',             label: 'Booking Creating',      step: 2 },
  { status: 'GT_REVIEW',                label: 'TE Reviewing',          step: 3 },
  { status: 'GT_VERIFIED',              label: 'Verified',              step: 4 },
  { status: 'AWAITING_PAYMENT_CONFIRM', label: 'P&L',                   step: 5 },
  { status: 'OPERATIONS_READY',         label: 'Ops Ready',             step: 6,  hidden: true },
  { status: 'CLIENT_LIVE',              label: 'Client Live',           step: 7,  hidden: true },
  { status: 'IN_PROGRESS',              label: 'In Progress',           step: 8,  hidden: true },
  { status: 'TE_REVIEWED',              label: 'TE Reviewed',           step: 9,  hidden: true },
  { status: 'DRIVER_ALLOCATED',         label: 'Drivers Allocated',     step: 10 },
  { status: 'QC1_PASS',                 label: 'QC1 Pass',              step: 11 },
  { status: 'TICKETS_ISSUED',           label: 'Tickets Added',         step: 12 },
  { status: 'QC2_PASS',                 label: 'QC2 Pass',              step: 13, hidden: true },
  { status: 'MSG_SENT_CUSTOMER',        label: 'Msg Sent',              step: 14 },
  { status: 'FEEDBACK_DONE',            label: 'Feedback getting Done', step: 15 },
  { status: 'COMPLETED',                label: 'Travel Completed',      step: 16 },
]

export function getCurrentStep(status: BookingStatus): number {
  return LIFECYCLE_STEPS.find(s => s.status === status)?.step ?? 0
}

/**
 * True once the client has confirmed: "Client Confirmed" and every step after
 * it. The QC check used a hand-written list that ended at In Progress, so a
 * booking taken on to QC2 Pass lost its QC pass (QA 31 Dec 2026). Cancelled and
 * amended files have no lifecycle step, so they are never "confirmed" here.
 */
export function isClientConfirmed(status: BookingStatus): boolean {
  return getCurrentStep(status) >= getCurrentStep('GT_VERIFIED')
}

// Statuses an incoming amendment must never overwrite — terminal or out-of-band.
const AMENDMENT_LOCKED_STATES: BookingStatus[] = ['CANCELLED', 'PENDING_CANCELLATION', 'COMPLETED', 'AMENDED']

// The booking lifecycle is forward-only: once a booking has advanced past
// review, an amended TC document must NOT drag it back to GT_REVIEW.
// This returns the status a booking should hold after an amendment:
//   - locked/terminal states are left untouched
//   - bookings still at/behind review are (re)set to GT_REVIEW for re-review
//   - bookings already past review keep their current status (never move back)
export function statusAfterAmendment(current: BookingStatus): BookingStatus {
  if (AMENDMENT_LOCKED_STATES.includes(current)) return current
  const reviewStep = getCurrentStep('GT_REVIEW')
  return getCurrentStep(current) < reviewStep ? 'GT_REVIEW' : current
}
