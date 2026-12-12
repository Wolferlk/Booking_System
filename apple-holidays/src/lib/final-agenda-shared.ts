/**
 * Activity Check → Final Agenda — shared vocabulary (client-safe: no Prisma, no I/O).
 *
 * The register of every tour's "final agenda" — the written fallback the
 * Reconfirmation desk sends (email + WhatsApp, agenda PDF with all details and
 * the FINAL_AGENDA_NOTICE) when the AI reconfirmation calls cannot reach the
 * guest. Read-only: the tab never sends, edits or opens anything. Working a
 * booking stays on /dashboard/te/reconfirmation.
 */
import type { CaseStage, DoneMethod, FallbackReason } from '@/lib/reconfirmation/types'

export { FINAL_AGENDA_NOTICE, METHOD_META, REASON_META, STAGE_META } from '@/lib/reconfirmation/types'

// ─── Query ────────────────────────────────────────────────────────────────────

/** Which date the From → To window is matched against. */
export type DateBasis = 'arrival' | 'departure' | 'created' | 'sent' | 'travelling'

export const DATE_BASIS_META: Record<DateBasis, { label: string; hint: string }> = {
  arrival:    { label: 'Arrival',     hint: 'Tour start date in the window' },
  departure:  { label: 'Departure',   hint: 'Tour end date in the window' },
  created:    { label: 'Created',     hint: 'File created in OPS in the window' },
  sent:       { label: 'Final agenda sent', hint: 'The final agenda went out in the window' },
  travelling: { label: 'On tour',     hint: 'Guest is on tour at any point in the window' },
}

export const DATE_BASES = Object.keys(DATE_BASIS_META) as DateBasis[]

/** Longest window one request may cover (days). */
export const MAX_WINDOW_DAYS = 400
/** Bookings one request may return. */
export const MAX_ROWS = 4000

// ─── Status ──────────────────────────────────────────────────────────────────

/**
 * One word per tour for "where is its final agenda". Derived from the
 * reconfirmation case — the case's own stage plus what the send did.
 */
export type FaStatus =
  | 'REACHED'        // final agenda sent and a guest / agent channel accepted it
  | 'NOT_REACHED'    // final agenda tried, every channel failed
  | 'DUE'            // AI calls exhausted — final agenda waiting to go
  | 'ATTENTION'      // cannot go: no contact / no agenda / agenda not confirmed
  | 'IN_CALLS'       // still on AI reconfirmation calls
  | 'CALL_OK'        // reconfirmed by the AI call — no final agenda needed
  | 'OTHER_OK'       // reconfirmed by staff / agent / reply — no final agenda
  | 'STOPPED'        // paused, excluded or the trip started first
  | 'NOT_OPENED'     // the desk has not opened this tour yet

export const FA_STATUS_META: Record<FaStatus, { label: string; short: string; hint: string; tone: Tone; group: 'sent' | 'pending' | 'reconfirmed' | 'other' }> = {
  REACHED:     { label: 'Final agenda delivered', short: 'Delivered',  hint: 'Sent, and at least one guest / agent email or WhatsApp accepted it', tone: 'emerald', group: 'sent' },
  NOT_REACHED: { label: 'Sent — reached nobody',  short: 'Not reached', hint: 'The final agenda was tried, but every email / WhatsApp failed', tone: 'rose', group: 'sent' },
  DUE:         { label: 'Final agenda due',       short: 'Due',        hint: 'The AI calls are used up — the final agenda is waiting to go', tone: 'amber', group: 'pending' },
  ATTENTION:   { label: 'Needs attention',        short: 'Attention',  hint: 'Cannot go yet — missing contact, agenda or the TE agenda seal', tone: 'rose', group: 'pending' },
  IN_CALLS:    { label: 'On AI calls',            short: 'Calling',    hint: 'Still inside the AI reconfirmation tries', tone: 'violet', group: 'pending' },
  CALL_OK:     { label: 'Reconfirmed by AI call', short: 'AI call',    hint: 'The guest answered — no final agenda needed', tone: 'sky', group: 'reconfirmed' },
  OTHER_OK:    { label: 'Reconfirmed otherwise',  short: 'Staff / agent', hint: 'Reconfirmed by staff, the agent or a guest reply — no final agenda', tone: 'teal', group: 'reconfirmed' },
  STOPPED:     { label: 'Paused / excluded',      short: 'Stopped',    hint: 'Paused, taken off the desk, or the trip started first', tone: 'slate', group: 'other' },
  NOT_OPENED:  { label: 'Not on the desk yet',    short: 'Not opened', hint: 'The Reconfirmation desk has not opened this tour (not due, out of scope or Automatic off)', tone: 'zinc', group: 'other' },
}

export const FA_STATUSES = Object.keys(FA_STATUS_META) as FaStatus[]

export type Tone = 'emerald' | 'rose' | 'amber' | 'violet' | 'sky' | 'teal' | 'slate' | 'zinc' | 'indigo'

/** What the "Show" switch means. */
export type ShowScope = 'sent' | 'desk' | 'all'

export const SHOW_META: Record<ShowScope, { label: string; hint: string }> = {
  sent: { label: 'Final agendas sent', hint: 'Only tours whose final agenda went out (delivered or not reached)' },
  desk: { label: 'On the desk', hint: 'Every tour the Reconfirmation desk opened' },
  all:  { label: 'All files', hint: 'Every live file in the window, opened or not' },
}

// ─── Row ─────────────────────────────────────────────────────────────────────

export interface FaWhatsapp {
  who: 'guest' | 'agent' | 'test'
  phone: string
  ok: boolean
  via: string | null
  error: string | null
}

export interface FaRow {
  ref: string
  isNumber: string | null
  cntlNumber: string | null
  agentBookingId: string | null
  guest: string
  agent: string | null
  channel: 'B2B' | 'B2C'
  fileHandler: string | null
  country: string | null
  bookingStatus: string
  test: boolean
  arrival: string
  departure: string
  created: string
  nights: number
  pax: string
  totalPax: number
  /** Arrival minus today (guest-local), negative once the trip started. */
  dMinus: number
  agendaItems: number
  /** Hotel Only / Flight Only / Activity Only booking mark. */
  mark: ServiceMark | null
  /** Booking status has reached "Client Confirmed" (GT_VERIFIED) or beyond. */
  clientConfirmed: boolean
  /** The guest was reached on a call: TE pre-tour call, AI call answered, or staff phone. */
  called: boolean
  calledAt: string | null
  calledVia: 'TE call' | 'AI call' | 'Staff phone' | null
  /** The pending reason the desk recorded (booking_reconfirm_delays), if any. */
  delay: FaDelay | null

  status: FaStatus
  caseStage: CaseStage | null
  openedAt: string | null

  /** AI calls before the final agenda. */
  tries: number
  answeredTries: number
  lastTry: string | null

  /** The final agenda send (null when it never went). */
  sentAt: string | null
  sentBy: string | null
  sentDate: string | null
  /** Days between the send and arrival (positive = before the tour). */
  sentLeadDays: number | null
  reason: FallbackReason | null
  pdfName: string | null
  sendTries: number
  emailTo: string | null
  emailCc: string[]
  emailOk: boolean | null
  emailReachedClient: boolean | null
  emailSource: string | null
  emailError: string | null
  whatsapp: FaWhatsapp[]
  waSent: number
  waFailed: number
  /** "Email + WhatsApp", "Email", "WhatsApp", "—". */
  deliveredBy: string

  doneMethod: DoneMethod | null
  doneAt: string | null
  doneBy: string | null
  attention: string | null
  lastEvent: { at: string; by: string; text: string } | null
}

export interface FaDelay {
  reason: string
  label: string
  note: string | null
  recordedBy: string | null
  recordedAt: string
  /** Untouched for 3+ days — needs refreshing. */
  stale: boolean
}

export interface FaPayload {
  rows: FaRow[]
  basis: DateBasis
  from: string
  to: string
  today: string
  truncated: boolean
  generatedAt: string
  handlers: string[]
  agents: string[]
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export const COUNTRY_LABEL: Record<string, string> = {
  VIETNAM: 'Vietnam', SRILANKA: 'Sri Lanka', SINGAPORE: 'Singapore', MALAYSIA: 'Malaysia',
  SINGAPORE_MALAYSIA: 'Singapore / Malaysia',
}

export const countryLabel = (c: string | null | undefined) => (c ? COUNTRY_LABEL[c] ?? c : '—')

/** Country chips: SG and MY fold into one group like the sidebar does. */
export const countryGroup = (c: string | null | undefined): string =>
  c === 'SINGAPORE' || c === 'MALAYSIA' || c === 'SINGAPORE_MALAYSIA' ? 'SG_MY' : c ?? 'UNKNOWN'

export const COUNTRY_GROUPS: { key: string; label: string; flag: string }[] = [
  { key: 'VIETNAM', label: 'Vietnam', flag: '🇻🇳' },
  { key: 'SRILANKA', label: 'Sri Lanka', flag: '🇱🇰' },
  { key: 'SG_MY', label: 'SG / MY', flag: '🇸🇬' },
]

/** The date a row is placed on for the chosen basis. */
export function basisDate(r: FaRow, basis: DateBasis): string {
  switch (basis) {
    case 'departure': return r.departure
    case 'created': return r.created
    case 'sent': return r.sentDate ?? r.arrival
    default: return r.arrival
  }
}

export const isSent = (r: FaRow) => r.status === 'REACHED' || r.status === 'NOT_REACHED'

export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

// ─── D-7 check ───────────────────────────────────────────────────────────────

export type ServiceMark = 'HOTEL_ONLY' | 'FLIGHT_ONLY' | 'ACTIVITY_ONLY'

export const MARK_META: Record<ServiceMark, { label: string; short: string; tone: Tone }> = {
  HOTEL_ONLY: { label: 'Hotel Only', short: 'Hotel', tone: 'amber' },
  FLIGHT_ONLY: { label: 'Flight Only', short: 'Flight', tone: 'sky' },
  ACTIVITY_ONLY: { label: 'Activity Only', short: 'Activity', tone: 'violet' },
}

/**
 * One bucket per file for the D-7 count, so the numbers always add up to the
 * total: Hotel Only and Flight Only need no guest reconfirmation; every other
 * file (Activity Only included) is reconfirmed by client confirmation and / or
 * a call, or it is still waiting.
 */
export type D7Class = 'CONFIRMED_CALLED' | 'CONFIRMED_ONLY' | 'CALLED_ONLY' | 'WAITING' | 'HOTEL_ONLY' | 'FLIGHT_ONLY'

export const D7_META: Record<D7Class, { label: string; hint: string; tone: Tone }> = {
  CONFIRMED_CALLED: { label: 'Client confirmed + called', hint: 'Status reached Client Confirmed and the guest was reached on a call', tone: 'emerald' },
  CONFIRMED_ONLY:   { label: 'Client confirmed, not called', hint: 'Status reached Client Confirmed — no call logged yet', tone: 'teal' },
  CALLED_ONLY:      { label: 'Called, status not confirmed', hint: 'Guest reached on a call, but the booking status has not reached Client Confirmed', tone: 'sky' },
  WAITING:          { label: 'Waiting for client confirmation', hint: 'Not client confirmed and no call — pending; a reason should be recorded', tone: 'rose' },
  HOTEL_ONLY:       { label: 'Hotel Only', hint: 'No tour to reconfirm', tone: 'amber' },
  FLIGHT_ONLY:      { label: 'Flight Only', hint: 'No tour to reconfirm', tone: 'sky' },
}

export const D7_CLASSES = Object.keys(D7_META) as D7Class[]

export function d7ClassOf(r: FaRow): D7Class {
  if (r.mark === 'HOTEL_ONLY') return 'HOTEL_ONLY'
  if (r.mark === 'FLIGHT_ONLY') return 'FLIGHT_ONLY'
  if (r.clientConfirmed && r.called) return 'CONFIRMED_CALLED'
  if (r.clientConfirmed) return 'CONFIRMED_ONLY'
  if (r.called) return 'CALLED_ONLY'
  return 'WAITING'
}

export const isPendingD7 = (r: FaRow) => d7ClassOf(r) === 'WAITING'
