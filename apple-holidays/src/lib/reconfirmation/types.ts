/**
 * Reconfirmation desk — shared vocabulary (client-safe: no Prisma, no I/O).
 *
 * The flow the desk runs for every tour, starting `leadDays` (7) before the
 * guest arrives:
 *
 *   1. AI call      The Traveller-Experience bot rings the guest with its
 *                   reconfirmation playbook. Up to `maxAttempts` (3) tries,
 *                   `gapMinutes` apart, only inside the guest's local call
 *                   window. A try that hits "the guest has not allowed WhatsApp
 *                   calls" counts as a try — the bot re-sends the Allow request
 *                   each time.
 *   2. Fallback     Third try missed / call request never approved / the guest
 *                   cannot be called at all → the final agenda goes out in
 *                   writing: an email with the agenda PDF (all details) and a
 *                   WhatsApp message carrying the same PDF, both with the
 *                   "final agenda — ground team not responsible" notice.
 *   3. Done         The case closes with HOW it was reconfirmed: AI call,
 *                   email, WhatsApp, email + WhatsApp, or by hand.
 *
 * Case state lives in `system_settings` (`reconfirm_case:<REF>`), so the feature
 * needs no new table and no SQL before it can run.
 */

// ─── Stages ───────────────────────────────────────────────────────────────────

/** Stored on the case. */
export type CaseStage =
  | 'QUEUED'            // opened, no call placed yet
  | 'CALLING'           // AI calls in progress
  | 'FALLBACK_PENDING'  // calls exhausted — final agenda still to be sent
  | 'DONE'              // reconfirmed
  | 'FAILED'            // fallback could not reach anyone — needs a human
  | 'PAUSED'            // staff paused the automation for this booking
  | 'EXCLUDED'          // staff took it off the desk (or it was cancelled)
  | 'EXPIRED'           // the trip started before anything worked

/** What the board shows — the stored stage plus two derived ones. */
export type BoardStage = CaseStage | 'NOT_DUE' | 'OUT_OF_SCOPE'

export type DoneMethod =
  | 'AI_CALL'
  | 'EMAIL'
  | 'WHATSAPP'
  | 'EMAIL_WHATSAPP'
  | 'MANUAL_PHONE'
  | 'MANUAL_EMAIL'
  | 'MANUAL_WHATSAPP'
  | 'AGENT'

export type FallbackReason =
  | 'NO_ANSWER'       // rang, nobody picked up
  | 'NOT_APPROVED'    // guest never tapped Allow on the WhatsApp call request
  | 'CALL_FAILED'     // the call server could not place it
  | 'NO_PHONE'        // no WhatsApp number with a country code
  | 'CALLS_OFF'       // AI calls switched off / service paused for this booking
  | 'NOT_ENROLLED'    // could not be registered on AI calls
  | 'OUT_OF_TIME'     // the trip is about to start
  | 'MANUAL'          // staff sent it by hand

export type AttemptResult = 'ringing' | 'answered' | 'no_answer' | 'not_approved' | 'failed' | 'missed'

export interface CaseAttempt {
  n: number
  at: string
  scheduleId: string
  result: AttemptResult
  detail?: string | null
}

export interface CaseEvent {
  at: string
  by: string
  kind: 'open' | 'call' | 'result' | 'fallback' | 'done' | 'note' | 'pause' | 'resume' | 'exclude' | 'include' | 'reset' | 'error' | 'test'
  text: string
}

export interface FallbackEmailResult {
  ok: boolean
  /** The address really reached a guest or agent (not just our own inbox). */
  reachedClient: boolean
  to: string | null
  cc: string[]
  source: 'guest' | 'agent' | 'directory' | 'internal' | null
  error?: string | null
}

export interface FallbackWaResult {
  who: 'guest' | 'agent' | 'test'
  phone: string
  ok: boolean
  via: 'reconfirm_template' | 'free_text' | 'booking_template' | null
  waMessageId?: string | null
  error?: string | null
}

export interface CaseFallback {
  at: string
  by: string
  reason: FallbackReason
  pdfName: string | null
  email: FallbackEmailResult | null
  whatsapp: FallbackWaResult[]
  tries: number
}

export interface CaseDone {
  method: DoneMethod
  at: string
  by: string
  note?: string | null
  /** From the AI call capture, when there was one. */
  outcome?: string | null
  summary?: string | null
}

export interface ReconfirmCase {
  v: 1
  ref: string
  arrival: string
  openedAt: string
  openedBy: string
  stage: CaseStage
  /** Set when stage was PAUSED — where to go back to. */
  pausedFrom?: CaseStage | null
  attempts: CaseAttempt[]
  /** scheduleId → attempts already counted on that TE row. */
  rows: Record<string, number>
  /** TE schedule rows OPS itself placed for this case. */
  placed: string[]
  nextAttemptAt: string | null
  reason: FallbackReason | null
  fallback: CaseFallback | null
  done: CaseDone | null
  events: CaseEvent[]
  updatedAt: string
}

// ─── Settings ────────────────────────────────────────────────────────────────

export interface ReconfirmSettings {
  /** Master switch for the automatic engine. Off = the page works by hand only. */
  enabled: boolean
  /** Days before arrival the desk opens a booking and the AI calls start. */
  leadDays: number
  maxAttempts: number
  /** Minutes between AI-call tries. */
  gapMinutes: number
  /** Guest-local hours the bot may ring in. */
  windowStart: number
  windowEnd: number
  /** Send the final agenda by itself once the calls are exhausted. */
  autoFallback: boolean
  fallbackEmail: boolean
  fallbackWhatsapp: boolean
  /** Always copied on the final-agenda email (ops team, boss…). */
  ccEmails: string[]
  /** Countries the engine works. Empty = all. */
  countries: string[]
  /** Treat "Client Confirmed" booking status as already reconfirmed. */
  skipClientConfirmed: boolean
  updatedAt?: string | null
  updatedBy?: string | null
}

export const DEFAULT_SETTINGS: ReconfirmSettings = {
  enabled: false,
  leadDays: 7,
  maxAttempts: 3,
  gapMinutes: 120,
  windowStart: 9,
  windowEnd: 19,
  autoFallback: true,
  fallbackEmail: true,
  fallbackWhatsapp: true,
  ccEmails: [],
  countries: [],
  skipClientConfirmed: false,
}

// ─── The notice ───────────────────────────────────────────────────────────────

/** The exact wording ops asked for — used in the email and the WhatsApp text. */
export const FINAL_AGENDA_NOTICE = [
  'Kindly note that this is the final agenda, and all services will be carried out as per the confirmed schedule.',
  'Please be advised that if any on-ground services cannot be reconfirmed due to the agent or guest being unreachable or not answering calls, the ground team will not be held responsible for any resulting service failures or missed arrangements.',
  'Your cooperation and understanding are highly appreciated.',
] as const

// ─── Labels / styles ─────────────────────────────────────────────────────────

export const STAGE_META: Record<BoardStage, { label: string; short: string; hint: string; tone: string }> = {
  NOT_DUE:          { label: 'Not due yet',        short: 'Upcoming',   hint: 'Arrives later than the reconfirmation window — the desk opens it automatically', tone: 'slate' },
  QUEUED:           { label: 'Queued',             short: 'Queued',     hint: 'Inside the window — the first AI call goes at the next call-window slot', tone: 'sky' },
  CALLING:          { label: 'AI calling',         short: 'Calling',    hint: 'AI reconfirmation calls in progress', tone: 'violet' },
  FALLBACK_PENDING: { label: 'Send final agenda',  short: 'Fallback',   hint: 'Calls exhausted — the final agenda has to go by email + WhatsApp', tone: 'amber' },
  DONE:             { label: 'Reconfirmed',        short: 'Done',       hint: 'Reconfirmed — see how', tone: 'emerald' },
  FAILED:           { label: 'Needs attention',    short: 'Attention',  hint: 'The final agenda could not reach the guest or agent — call or mail by hand', tone: 'rose' },
  PAUSED:           { label: 'Paused',             short: 'Paused',     hint: 'Automation paused by staff for this booking', tone: 'zinc' },
  EXCLUDED:         { label: 'Excluded',           short: 'Excluded',   hint: 'Taken off the reconfirmation desk', tone: 'zinc' },
  EXPIRED:          { label: 'Trip started',       short: 'Expired',    hint: 'The trip started before the booking was reconfirmed', tone: 'rose' },
  OUT_OF_SCOPE:     { label: 'Not required',       short: 'N/A',        hint: 'Hotel Only / Flight Only / test booking — no reconfirmation needed', tone: 'zinc' },
}

export const METHOD_META: Record<DoneMethod, { label: string; short: string; emoji: string; tone: string }> = {
  AI_CALL:         { label: 'Reconfirmed by AI call',           short: 'AI call',       emoji: '🤖', tone: 'violet' },
  EMAIL:           { label: 'Reconfirmed by email',             short: 'Email',         emoji: '✉️', tone: 'sky' },
  WHATSAPP:        { label: 'Reconfirmed by WhatsApp message',  short: 'WhatsApp',      emoji: '💬', tone: 'emerald' },
  EMAIL_WHATSAPP:  { label: 'Reconfirmed by email + WhatsApp',  short: 'Email + WA',    emoji: '📨', tone: 'teal' },
  MANUAL_PHONE:    { label: 'Reconfirmed by phone (staff)',     short: 'Phone (staff)', emoji: '📞', tone: 'indigo' },
  MANUAL_EMAIL:    { label: 'Guest replied by email',           short: 'Email reply',   emoji: '📧', tone: 'sky' },
  MANUAL_WHATSAPP: { label: 'Guest replied on WhatsApp',        short: 'WA reply',      emoji: '✅', tone: 'emerald' },
  AGENT:           { label: 'Agent reconfirmed',                short: 'Agent',         emoji: '🤝', tone: 'amber' },
}

export const REASON_META: Record<FallbackReason, string> = {
  NO_ANSWER:    'No answer after the AI-call tries',
  NOT_APPROVED: 'WhatsApp call request not approved by the guest',
  CALL_FAILED:  'The call server could not place the calls',
  NO_PHONE:     'No WhatsApp number with a country code',
  CALLS_OFF:    'AI calls are switched off for this booking',
  NOT_ENROLLED: 'Could not be registered on AI calls',
  OUT_OF_TIME:  'Trip starts soon — no time left to call',
  MANUAL:       'Sent by staff',
}

export const ATTEMPT_META: Record<AttemptResult, { label: string; dot: string }> = {
  ringing:      { label: 'Ringing…',              dot: 'bg-sky-400 animate-pulse' },
  answered:     { label: 'Answered',              dot: 'bg-emerald-500' },
  no_answer:    { label: 'No answer',             dot: 'bg-amber-400' },
  not_approved: { label: 'Call not approved',     dot: 'bg-fuchsia-500' },
  failed:       { label: 'Call failed',           dot: 'bg-rose-500' },
  missed:       { label: 'Missed (window over)',  dot: 'bg-orange-500' },
}

/** Manual "mark reconfirmed" choices. */
export const MANUAL_METHODS: DoneMethod[] = ['MANUAL_PHONE', 'MANUAL_WHATSAPP', 'MANUAL_EMAIL', 'AGENT']

// ─── Board row ───────────────────────────────────────────────────────────────

export interface BoardRow {
  ref: string
  isNumber: string | null
  guest: string
  agent: string | null
  channel: 'B2B' | 'B2C'
  country: string | null
  status: string
  arrival: string
  departure: string
  /** Days from today (guest-local) to arrival. */
  dMinus: number
  pax: string
  stage: BoardStage
  scopeNote: string | null
  method: DoneMethod | null
  reason: FallbackReason | null
  attempts: CaseAttempt[]
  maxAttempts: number
  nextAttemptAt: string | null
  /** Readiness for the automation. */
  ready: {
    phone: string | null
    callsOn: boolean
    teStatus: string | null
    approval: 'approved' | 'pending' | 'not_requested'
    agendaItems: number
    guestEmail: boolean
    agentEmail: boolean
    whatsapp: boolean
  }
  aiCapture: { outcome: string | null; summary: string | null; at: string } | null
  fallback: CaseFallback | null
  done: CaseDone | null
  lastEvent: CaseEvent | null
  hasCase: boolean
}

export interface BoardStats {
  total: number
  byStage: Partial<Record<BoardStage, number>>
  byMethod: Partial<Record<DoneMethod, number>>
  /** In-window bookings (D-leadDays … D-0) that are reconfirmed, as %. */
  rate: number
  inWindow: number
  attemptsToday: number
  answeredToday: number
  /** Arrival day → stage counts, for the runway. */
  runway: { date: string; dMinus: number; counts: Partial<Record<BoardStage, number>>; total: number }[]
}

export interface BoardPayload {
  today: string
  rows: BoardRow[]
  stats: BoardStats
  settings: ReconfirmSettings
  engine: { lastTickAt: string | null; lastSummary: string | null }
  activity: (CaseEvent & { ref: string })[]
  canManage: boolean
}
