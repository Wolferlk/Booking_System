/**
 * Team Performance — the catalogue of what we count per person.
 *
 * Isomorphic: the page, the email, the Excel file and the collector all read
 * this one list, so a metric is named, grouped and weighted in exactly one place.
 *
 * Fair scoring
 * ────────────
 * Points are `weight × counted`, where `counted` is capped per booking per day
 * (`capPerBooking`). Ten saves on one movement chart are one piece of work
 * done carefully, not ten pieces of work; a status chain clicked through in
 * one go (GT_REVIEW → … → IN_PROGRESS) is one booking moved forward. The raw
 * count is still shown everywhere, so nothing is hidden — only the score is
 * protected from bursts.
 */

export const METRIC_GROUPS = [
  { id: 'agenda', label: 'Movement chart', color: '#4f46e5' },
  { id: 'booking', label: 'Booking work', color: '#0f766e' },
  { id: 'comms', label: 'Guest & supplier comms', color: '#0284c7' },
  { id: 'care', label: 'Service recovery', color: '#e11d48' },
] as const
export type MetricGroup = (typeof METRIC_GROUPS)[number]['id']

export interface MetricDef {
  key: MetricKey
  label: string
  /** Short label for chips and table headers. */
  short: string
  group: MetricGroup
  /** Default points per counted action (overridable in Settings). */
  points: number
  /** At most this many actions per booking per day earn points. 0 = no cap. */
  capPerBooking: number
  /** Emoji used by the email and the chips. */
  emoji: string
  /** Where it comes from, shown in the ⓘ "how is this counted" panel. */
  source: string
}

export const METRIC_KEYS = [
  'agendaConfirm', 'allocation', 'agendaSave', 'agendaEdit', 'amendReview', 'serviceRequest', 'deallocation',
  'bookingAdvance', 'bookingCreate', 'bookingEdit', 'mcDone', 'tickets', 'payments',
  'confirmationSend', 'driverDocs', 'waMessage', 'waChat', 'email', 'guestContact', 'driverBrief',
  'complaintAck', 'complaintResolve', 'callFollowUp', 'hotelReconfirm', 'reservation',
] as const
export type MetricKey = (typeof METRIC_KEYS)[number]

export const METRICS: MetricDef[] = [
  // ── Movement chart
  { key: 'agendaConfirm', label: 'Agenda confirmations', short: 'Confirms', group: 'agenda', points: 6, capPerBooking: 1, emoji: '✅', source: 'Movement chart slid to "Confirmed" (Booking Logs → agenda · confirmed).' },
  { key: 'allocation', label: 'Driver / vendor allocations', short: 'Allocations', group: 'agenda', points: 2, capPerBooking: 30, emoji: '🚐', source: 'Driver, vehicle vendor, guide or tour vendor put on a movement (agenda · assigned).' },
  { key: 'agendaSave', label: 'Agenda saves', short: 'Saves', group: 'agenda', points: 2, capPerBooking: 2, emoji: '💾', source: 'Movement chart saved or created by a person (agenda · saved / created).' },
  { key: 'agendaEdit', label: 'Agenda edits', short: 'Edits', group: 'agenda', points: 0.5, capPerBooking: 6, emoji: '✏️', source: 'Single movement rows changed (agenda · updated / edited / added).' },
  { key: 'amendReview', label: 'Amendments reviewed', short: 'Amend', group: 'agenda', points: 4, capPerBooking: 1, emoji: '🔁', source: 'Changes after confirmation reviewed or re-confirmed.' },
  { key: 'serviceRequest', label: 'Supplier service requests', short: 'Svc req', group: 'agenda', points: 2, capPerBooking: 4, emoji: '📨', source: 'VN agenda service requests added, emailed or updated.' },
  { key: 'deallocation', label: 'Allocations removed', short: 'Unassign', group: 'agenda', points: 0, capPerBooking: 0, emoji: '↩️', source: 'Driver / vendor taken off a movement. Shown for context, earns no points.' },

  // ── Booking work
  { key: 'bookingAdvance', label: 'Bookings moved forward', short: 'Advanced', group: 'booking', points: 3, capPerBooking: 1, emoji: '⏩', source: 'Workflow status changes. A chain of steps on one booking in one day counts once.' },
  { key: 'bookingCreate', label: 'Bookings created', short: 'Created', group: 'booking', points: 3, capPerBooking: 1, emoji: '🆕', source: 'Bookings created by hand (activity log BOOKING_CREATED).' },
  { key: 'bookingEdit', label: 'Booking detail edits', short: 'Details', group: 'booking', points: 0.5, capPerBooking: 6, emoji: '🗂️', source: 'Flights, hotels, passengers, guest contact and overview edits (Booking Logs).' },
  { key: 'mcDone', label: 'MC rows marked done', short: 'MC done', group: 'booking', points: 1, capPerBooking: 0, emoji: '☑️', source: 'MC Report rows ticked done.' },
  { key: 'tickets', label: 'Tickets booked / purchased', short: 'Tickets', group: 'booking', points: 4, capPerBooking: 0, emoji: '🎟️', source: 'Ticket portal bookings and ticket purchases.' },
  { key: 'payments', label: 'Payments processed', short: 'Payments', group: 'booking', points: 2, capPerBooking: 0, emoji: '💳', source: 'Payments recorded with this person as processor.' },

  // ── Comms
  { key: 'confirmationSend', label: 'Confirmation / docs sends', short: 'Conf. sends', group: 'comms', points: 3, capPerBooking: 2, emoji: '📤', source: 'Booking documents sent to the guest or agent on WhatsApp by this person.' },
  { key: 'driverDocs', label: 'Driver docs sent', short: 'Driver docs', group: 'comms', points: 1.5, capPerBooking: 3, emoji: '🧾', source: 'Booking / settlement documents sent to drivers.' },
  { key: 'waMessage', label: 'WhatsApp messages', short: 'WA msgs', group: 'comms', points: 0.3, capPerBooking: 0, emoji: '💬', source: 'WhatsApp messages typed and sent by this person (inbox, Temp desk, groups).' },
  { key: 'waChat', label: 'WhatsApp chats handled', short: 'Chats', group: 'comms', points: 2, capPerBooking: 0, emoji: '🗨️', source: 'Different guests / numbers this person wrote to that day.' },
  { key: 'email', label: 'Emails sent', short: 'Emails', group: 'comms', points: 2, capPerBooking: 0, emoji: '✉️', source: 'Mails sent from OPS mail threads.' },
  { key: 'guestContact', label: 'Guest contacts logged', short: 'Contacts', group: 'comms', points: 2, capPerBooking: 0, emoji: '📞', source: 'Calls / contacts logged on a booking.' },
  { key: 'driverBrief', label: 'Driver briefings done', short: 'Briefs', group: 'comms', points: 3, capPerBooking: 1, emoji: '🧑‍✈️', source: 'Driver briefings completed.' },

  // ── Service recovery
  { key: 'complaintAck', label: 'Complaints acknowledged', short: 'Acks', group: 'care', points: 2, capPerBooking: 0, emoji: '👀', source: 'Complaints hub · acknowledged.' },
  { key: 'complaintResolve', label: 'Complaints resolved', short: 'Resolved', group: 'care', points: 8, capPerBooking: 0, emoji: '🛟', source: 'Complaints hub · resolved.' },
  { key: 'callFollowUp', label: 'AI-call follow-ups', short: 'Call f/up', group: 'care', points: 4, capPerBooking: 0, emoji: '☎️', source: 'Bad AI calls acknowledged or resolved.' },
  { key: 'hotelReconfirm', label: 'Hotel reconfirmation steps', short: 'Hotel rec.', group: 'care', points: 2, capPerBooking: 0, emoji: '🏨', source: 'Hotel reconfirmation desk actions.' },
  { key: 'reservation', label: 'Reservation actions', short: 'Reserv.', group: 'care', points: 2, capPerBooking: 0, emoji: '🛎️', source: 'Reservation team actions on hotel stays.' },
]

export const METRIC: Record<MetricKey, MetricDef> = Object.fromEntries(METRICS.map(m => [m.key, m])) as Record<MetricKey, MetricDef>

/** Headline metrics shown as columns on the leaderboard and in the email. */
export const HEADLINE: MetricKey[] = [
  'agendaConfirm', 'allocation', 'agendaSave', 'agendaEdit', 'bookingAdvance', 'confirmationSend', 'waChat', 'complaintResolve',
]

export const emptyCounts = (): Record<MetricKey, number> =>
  Object.fromEntries(METRIC_KEYS.map(k => [k, 0])) as Record<MetricKey, number>

export function groupOf(key: MetricKey) {
  return METRIC_GROUPS.find(g => g.id === METRIC[key].group)!
}

/** 1–5 stars from the score's ratio to the team's median active score. */
export function starsFor(score: number, median: number): number {
  if (score <= 0) return 0
  if (median <= 0) return 3
  const r = score / median
  if (r >= 1.6) return 5
  if (r >= 1.15) return 4
  if (r >= 0.75) return 3
  if (r >= 0.4) return 2
  return 1
}

export const STAR_WORD = ['No activity', 'Light day', 'Below team pace', 'On team pace', 'Strong', 'Outstanding']

export function fmtMinutes(min: number): string {
  if (!min) return '0m'
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}
