/**
 * On Ground tickets — bought at the venue by the Traveller Experience team.
 *
 * Some entrances are not issued from the office at all: the TE team on the
 * ground pays at the gate on the day. Chasing those through activation, a
 * portal, an Accounts approval and a receipt upload leaves them red on every
 * board for a ticket nobody in the office will ever buy.
 *
 * So On Ground is an explicit, per-ticket decision (`Ticket.onGround`) that:
 *   • sets the status to PURCHASED — every readiness, QC and report check that
 *     asks "is it bought?" reads it as done, with no special case anywhere;
 *   • skips the portal (G3) and Accounts approval (G4) gates — there is no
 *     portal to pay and nothing for Accounts to approve in advance;
 *   • is excluded from "issued but no ticket file" chases, the guest ticket
 *     WhatsApp and the printed ticket pack — there is no document to send.
 *
 * Refused while a portal booking is live on the Issue Desk, or while Accounts
 * has an open/paid approval: in both cases money is already moving for this
 * ticket through the office, and marking it on-ground would hide that.
 *
 * Pure and Prisma-free so the page and the API share the wording.
 */

export const ON_GROUND_LABEL = 'On Ground'
export const ON_GROUND_BY_TEAM = 'Traveller Experience team'

/** Approval states in which Accounts is already acting on this ticket. */
export const ON_GROUND_BLOCKING_APPROVALS = new Set(['pending', 'approved', 'paid'])

export interface OnGroundCandidate {
  status: string
  onGround?: boolean | null
  approvalStatus?: string | null
}

/**
 * Why this ticket cannot be marked On Ground right now, or null when it can.
 * The server checks the same rules (plus the live Issue Desk hold).
 */
export function onGroundBlocker(t: OnGroundCandidate): string | null {
  if (t.onGround) return 'Already marked On Ground'
  if (t.status !== 'DRAFT') return 'This ticket is already purchased'
  const a = (t.approvalStatus ?? '').toLowerCase()
  if (a === 'paid') return 'Accounts has already paid a portal for this ticket — purchase it normally'
  if (ON_GROUND_BLOCKING_APPROVALS.has(a)) return 'An Accounts approval is open for this ticket — withdraw it first'
  return null
}

/** The line written to the activity log when the mark changes. */
export function onGroundAuditNote(on: boolean, ticketType: string, note?: string | null): string {
  const head = on
    ? `"${ticketType}" marked On Ground — bought at the venue by the ${ON_GROUND_BY_TEAM}; status → PURCHASED`
    : `"${ticketType}" On Ground removed — back to DRAFT, to be issued from the office`
  return note?.trim() ? `${head} · ${note.trim()}` : head
}
