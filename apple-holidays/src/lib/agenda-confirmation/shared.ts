/**
 * Agenda Confirmation desk — shapes shared by the API and the page.
 *
 * The desk is a read model over things that already exist: the TE seal
 * (lib/agenda-confirm.ts), the D-3 release (lib/agenda-release), WhatsApp
 * messages and AI calls. It stores nothing of its own.
 */
import type { ReleaseState, Tone } from '@/lib/agenda-release/shared'

/** How far ahead the queue looks by default — the D-10 window. */
export const DEFAULT_AHEAD_DAYS = 10
/**
 * The look-ahead the daily report's "Agenda confirms" tile counts: arrivals
 * tomorrow through today + 7 (today's arrivals are already landing).
 */
export const AGENDA_CONFIRM_AHEAD_DAYS = 7

/**
 * Statuses with no agenda to confirm: not live yet (DRAFT) or cancelled /
 * waiting on a cancellation. The same set the D-3 release and the
 * reconfirmation engines skip.
 */
export const AGENDA_CONFIRM_SKIP_STATUSES: readonly string[] = ['DRAFT', 'CANCELLED', 'PENDING_CANCELLATION']

/**
 * Whether a booking counts on any "agenda confirmed X of Y" figure — the
 * daily report tile, this desk's header, the Ops Board gauge and the MC
 * Report tile all use this one rule so they show the same number.
 */
export function needsAgendaConfirm(b: {
  status: string
  cancelledAt?: Date | string | null
  hotelOnly?: boolean | null
  flightOnly?: boolean | null
}): boolean {
  if (AGENDA_CONFIRM_SKIP_STATUSES.includes(b.status)) return false
  if (b.cancelledAt) return false
  return !b.hotelOnly && !b.flightOnly
}

/** Last-minute files created within this many hours are pulled in even outside the window. */
export const RECENT_HOURS = 72
/** Longest date range one request may ask for. */
export const MAX_RANGE_DAYS = 62

export interface QueueRow {
  ref: string
  isNumber: string | null
  guest: string
  agent: string | null
  channel: 'B2B' | 'B2C'
  country: string | null
  status: string
  cancelled: boolean
  arrival: string            // yyyy-mm-dd
  departure: string          // yyyy-mm-dd
  nights: number
  /** Days from guest-local today to arrival (0 = arrives today). */
  dMinus: number
  pax: string
  paxTotal: number
  createdAt: string
  /** Arrival − created, in days (the D-4 last-minute rule). */
  leadDays: number
  lastMinute: boolean
  /** Created in the last 24 hours. */
  isNew: boolean
  hotelOnly: boolean
  flightOnly: boolean
  isTest: boolean
  fileHandler: string | null
  destination: string | null
  agendaItems: number
  agendaUpdatedAt: string | null
  /** AI auto-generation state while the chart is still empty. */
  agendaGen: string | null
  sealed: { by: string | null; at: string | null } | null
  /** Booking changes since the agenda was confirmed that nobody has reviewed yet. */
  amendedOpen?: number
  release: { state: ReleaseState; short: string; tone: Tone; headline: string; dueDate: string }
  messages: { out: number; in: number; lastAt: string | null }
  calls: { placed: number; answered: number }
}

export interface QueuePayload {
  rows: QueueRow[]
  today: string
  from: string
  to: string
  mode: 'window' | 'search'
  canSeal: boolean
  generatedAt: string
}

// ─── Derived, client-side ────────────────────────────────────────────────────

export type QueueStage = 'confirmed' | 'needs' | 'no_agenda' | 'not_needed' | 'cancelled'

export function stageOf(r: QueueRow): QueueStage {
  if (r.cancelled) return 'cancelled'
  if (r.sealed) return 'confirmed'
  if (r.hotelOnly || r.flightOnly) return 'not_needed'
  if (!r.agendaItems) return 'no_agenda'
  return 'needs'
}

/** Not confirmed and the D-3 release is already reached or close — first in line. */
export function isUrgent(r: QueueRow): boolean {
  const s = stageOf(r)
  return (s === 'needs' || s === 'no_agenda') && r.dMinus <= 3
}

export const STAGE_META: Record<QueueStage, { label: string; dot: string; chip: string }> = {
  confirmed:  { label: 'Confirmed',      dot: 'bg-emerald-500', chip: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  needs:      { label: 'Needs confirm',  dot: 'bg-amber-500',   chip: 'bg-amber-50 text-amber-800 ring-amber-200' },
  no_agenda:  { label: 'No agenda',      dot: 'bg-rose-500',    chip: 'bg-rose-50 text-rose-700 ring-rose-200' },
  not_needed: { label: 'No agenda needed', dot: 'bg-slate-300', chip: 'bg-slate-50 text-slate-500 ring-slate-200' },
  cancelled:  { label: 'Cancelled',      dot: 'bg-zinc-300',    chip: 'bg-zinc-50 text-zinc-500 ring-zinc-200' },
}

export const COUNTRY_SHORT: Record<string, string> = {
  VIETNAM: 'VN', SRILANKA: 'SL', SINGAPORE_MALAYSIA: 'SG/MY', SINGAPORE: 'SG', MALAYSIA: 'MY',
}

export function dLabel(d: number): string {
  if (d === 0) return 'Today'
  if (d === 1) return 'Tomorrow'
  if (d < 0) return `${-d}d in`
  return `D-${d}`
}
