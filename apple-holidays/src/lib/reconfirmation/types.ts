/**
 * Reconfirmation desk — shared vocabulary (client-safe: no Prisma, no I/O).
 *
 * The flow the desk runs for every tour, starting `leadDays` (7) before the
 * guest arrives:
 *
 *   1. AI call      The Traveller-Experience bot rings the guest with its
 *                   reconfirmation playbook. One try at each of `callTimes`
 *                   (default 09:00 → 13:00 → 18:00 guest local time, set in
 *                   Settings; 2026-12-12). A try that hits "the guest has not allowed WhatsApp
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
 * Reconfirmed by the AI call → NO final agenda goes out. When the booking has
 * a guest / agent email, a short "tour reconfirmed" email with the call summary
 * and transcript is sent instead (optional — no email, nothing is missing).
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
  | 'AWAITING_REPLY'    // WhatsApp reconfirm sent — waiting for the guest's "Yes" (waReplyReconfirm)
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
  | 'WHATSAPP_REPLY'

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
  /**
   * A "not approved" try the guest answered later by tapping Allow: it only
   * waited for the permission, so it does not count against `maxAttempts`
   * (approval-ring.ts, QA #22/#38).
   */
  waived?: boolean
}

/** Tries that count against `maxAttempts` — waived approval waits do not. */
export const countedTries = (attempts: CaseAttempt[]): number => attempts.filter(a => !a.waived).length

export interface CaseEvent {
  at: string
  by: string
  kind: 'open' | 'call' | 'result' | 'fallback' | 'done' | 'note' | 'pause' | 'resume' | 'exclude' | 'include' | 'reset' | 'error' | 'test' | 'fix' | 'attention'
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
  /** 'page' = the agenda page's own "Download with all details" PDF; 'system' = server-made (lib/agenda-page-pdf). */
  pdfSource?: 'page' | 'system'
  email: FallbackEmailResult | null
  whatsapp: FallbackWaResult[]
  tries: number
}

/** The "tour reconfirmed" email after an answered AI call (never the final agenda). */
export interface CallConfirmMail {
  at: string
  by: string
  ok: boolean
  to: string | null
  cc: string[]
  source: FallbackEmailResult['source']
  /** Why nothing was sent (no email address, test booking…) — final, not an error. */
  skipped?: string | null
  error?: string | null
  tries: number
  transcriptLines: number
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

/**
 * Why a case sits in "Needs attention". Set together with stage FAILED, and
 * cleared by itself once the missing piece is added (the engine re-checks every
 * tick, the page re-checks right after a save).
 */
export type AttentionCode =
  | 'NO_CONTACT'    // no guest/agent email and no WhatsApp number — nobody to send to
  | 'NO_AGENDA'     // no movement chart — nothing to attach
  | 'NOT_REACHED'   // sends were tried and every channel failed
  | 'NOT_CONFIRMED' // TE has not confirmed the agenda — no call / final agenda until it is
  | 'NEEDS_HUMAN'   // the guest answered the WhatsApp reconfirm with something other than "yes"
  | 'NO_REPLY'      // the guest did not answer the WhatsApp reconfirm in time

export interface CaseAttention {
  code: AttentionCode
  at: string
  /** Human list of what is missing, e.g. ['Guest email', 'WhatsApp number']. */
  missing: string[]
  text: string
}

/**
 * WhatsApp reply reconfirmation (Settings → waReplyReconfirm, default off).
 * The final agenda went on WhatsApp with "reply YES to reconfirm"; the case
 * waits for the answer: yes → DONE (WHATSAPP_REPLY), anything else / no answer
 * by `deadline` → Needs attention + a "human needed" Alert Auto Mail.
 */
export interface CaseWaReply {
  askedAt: string
  /** International digits the ask went to. */
  phones: string[]
  deadline: string
  state: 'waiting' | 'yes' | 'other' | 'none'
  /** The guest's reply that settled it. */
  reply?: { text: string; phone: string; at: string } | null
  /** The team alert email ("needs a human"). */
  alert?: { at: string; status: 'sent' | 'skipped' | 'error'; note: string | null } | null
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
  /** Why it needs a human (stage FAILED). Missing on older cases. */
  attention?: CaseAttention | null
  /** Set once the post-call "tour reconfirmed" email went (or was skipped). */
  confirmMail?: CallConfirmMail | null
  /** WhatsApp "reply YES" reconfirmation, when the setting is on. */
  waReply?: CaseWaReply | null
  /**
   * When the guest last tapped Allow on the WhatsApp call request after a try
   * that waited for it. A fresh Allow rings at once, even past the call times /
   * call window / last call day (engine ALLOW_RING_FRESH_MS).
   */
  allowedAt?: string | null
  events: CaseEvent[]
  updatedAt: string
}

// ─── Settings ────────────────────────────────────────────────────────────────

export interface ReconfirmSettings {
  /** Master switch for the automatic engine. Off = the page works by hand only. */
  enabled: boolean
  /** Days before arrival the desk opens a booking and the AI calls start. */
  leadDays: number
  /** Always callTimes.length: one try per call time. */
  maxAttempts: number
  /**
   * Guest-local "HH:MM" times the AI reconfirmation call rings at, in order
   * (default 09:00 → 13:00 → 18:00). Try 1 goes at the first time due after
   * the booking reaches the desk, the next try at the following time, and so
   * on into the next day. Reconfirmation calls only — the daily AI check-in
   * call keeps its own time (lib/te/call-defaults.ts).
   */
  callTimes: string[]
  /** Legacy (the old "every N minutes" gap); no longer used for timing. */
  gapMinutes: number
  /**
   * Guest-local hours the bot may ring in. Derived from callTimes (first time
   * → one hour after the last): a guest who taps Allow is rung only inside it.
   */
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
  /** (Automatic on) Build a missing movement chart with AI for bookings on the desk. */
  autoBuildAgenda: boolean
  /**
   * Guests get AI reconfirmation calls and the final-agenda email / WhatsApp
   * only once Travel Experience has confirmed the agenda (slide-to-confirm seal).
   */
  requireConfirmedAgenda: boolean
  /**
   * After the AI call reconfirms the tour: email the guest / agent a short
   * "tour reconfirmed" note with the call summary + transcript. Only when the
   * booking has an email address; no address = nothing sent, nothing flagged.
   */
  callConfirmEmail: boolean
  /**
   * WhatsApp backup when the AI call misses (not answered / call request not
   * approved / could not ring): the final agenda WhatsApp asks the guest to
   * reply YES. Yes → reconfirmed; any other reply or no reply within
   * `waReplyWaitHours` → Needs attention + "human needed" Alert Auto Mail.
   * Default OFF.
   */
  waReplyReconfirm: boolean
  waReplyWaitHours: number
  updatedAt?: string | null
  updatedBy?: string | null
}

/** Reconfirmation call times, guest-local: 1st 9 AM, 2nd 1 PM, 3rd 6 PM. */
export const DEFAULT_CALL_TIMES = ['09:00', '13:00', '18:00']
export const MAX_CALL_TIMES = 6

/** "9:00" / "09:00" / "9" → "09:00"; anything else → null. */
export function normaliseCallTime(v: unknown): string | null {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*$/.exec(String(v ?? ''))
  if (!m) return null
  const h = Number(m[1]); const min = Number(m[2] ?? 0)
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/** Valid, de-duplicated, sorted; the defaults when nothing valid is left. */
export function normaliseCallTimes(v: unknown): string[] {
  const list = Array.isArray(v) ? v.map(normaliseCallTime).filter((t): t is string => !!t) : []
  const out = Array.from(new Set(list)).sort().slice(0, MAX_CALL_TIMES)
  return out.length ? out : [...DEFAULT_CALL_TIMES]
}

const callHour = (t: string): number => Number(t.slice(0, 2)) + Number(t.slice(3, 5)) / 60

/** "13:00" → "1 PM", "09:30" → "9:30 AM". */
export function callTimeText(t: string): string {
  const h = Number(t.slice(0, 2)); const m = t.slice(3, 5)
  return `${h % 12 || 12}${m === '00' ? '' : `:${m}`} ${h < 12 ? 'AM' : 'PM'}`
}

/** The call window the times imply: first time's hour → one hour after the last. */
export function windowOfCallTimes(times: string[]): { windowStart: number; windowEnd: number } {
  const hours = times.map(callHour)
  const windowStart = Math.floor(Math.min(...hours))
  const windowEnd = Math.min(24, Math.ceil(Math.max(...hours)) + 1)
  return { windowStart, windowEnd: Math.max(windowEnd, windowStart + 1) }
}

/**
 * Every call-time instant (UTC ms, ascending) from `fromMs` to `toMs`
 * inclusive, in a guest at UTC+`offsetMin`.
 */
export function callSlotsBetween(fromMs: number, toMs: number, offsetMin: number, times: string[]): number[] {
  const out: number[] = []
  if (!(toMs >= fromMs)) return out
  const dayMs = 86_400_000
  const offMs = offsetMin * 60_000
  // guest-local midnight of the day before `fromMs` … the day of `toMs`
  let day = Math.floor((fromMs + offMs) / dayMs) * dayMs - dayMs
  const lastDay = Math.floor((toMs + offMs) / dayMs) * dayMs
  for (let guard = 0; day <= lastDay && guard < 400; guard++, day += dayMs) {
    for (const t of times) {
      const ms = day + callHour(t) * 3_600_000 - offMs
      if (ms >= fromMs && ms <= toMs) out.push(ms)
    }
  }
  return out.sort((a, b) => a - b)
}

/** The first call-time instant strictly after `afterMs`. */
export function nextCallSlot(afterMs: number, offsetMin: number, times: string[]): number {
  return callSlotsBetween(afterMs + 1, afterMs + 2 * 86_400_000, offsetMin, times)[0] ?? afterMs + 86_400_000
}

export const DEFAULT_SETTINGS: ReconfirmSettings = {
  enabled: false,
  leadDays: 7,
  maxAttempts: DEFAULT_CALL_TIMES.length,
  callTimes: [...DEFAULT_CALL_TIMES],
  gapMinutes: 120,
  windowStart: 9,
  windowEnd: 19,
  autoFallback: true,
  fallbackEmail: true,
  fallbackWhatsapp: true,
  ccEmails: [],
  countries: [],
  skipClientConfirmed: false,
  autoBuildAgenda: true,
  requireConfirmedAgenda: true,
  callConfirmEmail: true,
  waReplyReconfirm: false,
  waReplyWaitHours: 6,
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
  AWAITING_REPLY:   { label: 'Waiting for guest reply', short: 'WA reply', hint: 'WhatsApp reconfirm sent — waiting for the guest to reply YES', tone: 'teal' },
  DONE:             { label: 'Reconfirmed',        short: 'Done',       hint: 'Reconfirmed — see how', tone: 'emerald' },
  FAILED:           { label: 'Needs attention',    short: 'Attention',  hint: 'Missing email / WhatsApp / agenda, or the final agenda reached nobody — fix it on the booking', tone: 'rose' },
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
  WHATSAPP_REPLY:  { label: 'Guest replied YES on WhatsApp',    short: 'WA yes',        emoji: '👍', tone: 'emerald' },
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

export const ATTENTION_META: Record<AttentionCode, { label: string; hint: string }> = {
  NO_CONTACT:  { label: 'No email or WhatsApp', hint: 'There is no guest / agent email and no WhatsApp number, so the final agenda cannot go anywhere. Add one and it goes.' },
  NO_AGENDA:   { label: 'No agenda',            hint: 'The booking has no movement chart, so there is no agenda PDF to send. Generate it with AI or build it by hand.' },
  NOT_REACHED: { label: 'Sends failed',         hint: 'The email and WhatsApp sends were tried and failed. Check the numbers / addresses, or reconfirm by phone.' },
  NEEDS_HUMAN: { label: 'Guest replied — needs a human', hint: 'The guest answered the WhatsApp reconfirmation with something other than YES. Read the reply, call them and sort it out, then mark it reconfirmed.' },
  NO_REPLY:    { label: 'No reply on WhatsApp', hint: 'The guest did not reply YES to the WhatsApp reconfirmation in time. Call them or the agent and mark it reconfirmed.' },
  NOT_CONFIRMED: { label: 'Agenda not confirmed', hint: 'Travel Experience has not confirmed the agenda yet, so no AI call and no final agenda goes to the guest. Open the agenda, check it and slide "Confirm agenda" — it moves on by itself.' },
}

/** Something that stops the desk from reconfirming a booking on its own. */
export type Blocker = 'NO_AGENDA' | 'AGENDA_NOT_CONFIRMED' | 'NO_CALL_NUMBER' | 'NO_WRITTEN_CHANNEL' | 'CALLS_OFF'

export const BLOCKER_META: Record<Blocker, { label: string; short: string; hint: string; severity: 'hard' | 'soft' }> = {
  NO_AGENDA:          { label: 'Agenda not generated',      short: 'No agenda',     severity: 'hard', hint: 'Nothing to attach — generate the movement chart' },
  AGENDA_NOT_CONFIRMED: { label: 'Agenda not confirmed by TE', short: 'Not confirmed', severity: 'hard', hint: 'No AI call or final agenda goes until TE confirms the agenda' },
  NO_WRITTEN_CHANNEL: { label: 'No guest / agent email or WhatsApp', short: 'No email / WA', severity: 'hard', hint: 'The final agenda has nowhere to go — add an email or a WhatsApp number' },
  NO_CALL_NUMBER:     { label: 'No number for AI calls',    short: 'No call no.',   severity: 'soft', hint: 'The AI cannot ring — add the guest WhatsApp with its country code' },
  CALLS_OFF:          { label: 'AI calls switched off',     short: 'Calls off',     severity: 'soft', hint: 'AI calls are off for this booking — it goes straight to the final agenda' },
}

/** Everything the desk knows about reaching this booking — what the drawer edits. */
export interface ContactBook {
  guestEmail: string | null
  guestWhatsapp: string | null
  guestPhone: string | null
  agentName: string | null
  agentEmail: string | null
  agentWhatsapp: string | null
  agentPhone: string | null
  /** The agent's address from the Mail Box agent directory (used when the booking has none). */
  directoryEmail: string | null
  route: { messages: 'guest' | 'agent' | 'both'; calls: 'guest' | 'agent' }
  /** Where the final agenda would go right now. */
  emailTo: string | null
  emailSource: 'guest' | 'agent' | 'directory' | null
  waTargets: { who: 'guest' | 'agent'; phone: string }[]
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
    /** TE confirmed the agenda (seal). Null when the desk does not require it. */
    agendaConfirmed: boolean | null
    guestEmail: boolean
    agentEmail: boolean
    whatsapp: boolean
  }
  aiCapture: { outcome: string | null; summary: string | null; at: string } | null
  contacts: ContactBook
  blockers: Blocker[]
  attention: CaseAttention | null
  /** The AI agenda builder's last run for a booking with no chart. */
  agendaGen: { state: string; error: string | null; at: string | null } | null
  fallback: CaseFallback | null
  done: CaseDone | null
  confirmMail: CallConfirmMail | null
  lastEvent: CaseEvent | null
  hasCase: boolean
}

/** One booking the desk will ring tomorrow, with the planned try times. */
export interface ScheduledCall {
  ref: string
  guest: string
  country: string | null
  channel: 'B2B' | 'B2C'
  arrival: string
  /** D-number tomorrow (guest-local). */
  dMinus: number
  /** first = opens at D-7 tomorrow; retry = tries left over from today. */
  kind: 'first' | 'retry'
  /** Planned try instants (UTC ISO), inside the guest's call window. */
  tries: string[]
  /** Guest-local offset, minutes east of UTC — to print the guest's clock. */
  offsetMin: number
  triesDone: number
  /** Why the call will not ring by itself (agenda not confirmed, no number…). */
  held: string | null
}

export interface DayDone {
  ref: string
  guest: string
  country: string | null
  channel: 'B2B' | 'B2C'
  method: DoneMethod
  at: string
}

export interface BoardFocus {
  /** Colombo dates. */
  yesterday: string
  tomorrow: string
  scheduled: ScheduledCall[]
  doneYesterday: DayDone[]
  doneToday: DayDone[]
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
  /** Open bookings (in scope, not done) arriving within leadDays + 7 that are blocked. */
  blockers: Record<Blocker, number>
  /** Of those open bookings, how many have nothing blocking them. */
  readyCount: number
  openCount: number
  /** Refs to fix, most urgent first — the "Fix next" walk. */
  fixQueue: string[]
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
  focus: BoardFocus
  canManage: boolean
}
