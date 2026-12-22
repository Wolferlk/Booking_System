/**
 * Trip Journey — the booking flow the desk actually works to, worked out from
 * what really happened rather than from buttons somebody remembered to press.
 *
 *   1. Booking Confirmed   the first real action a staff member takes on the
 *                          booking (an edit, an agenda change, a driver, a
 *                          message, a status click …) confirms it, and that
 *                          person is recorded as "Confirmed by".
 *   2. Reconfirmed         the guest was reconfirmed: AI call, the final-agenda
 *                          email / WhatsApp from the Reconfirmation desk, the
 *                          classic "Client Confirmed" click, or marked by hand.
 *   3. QC1 Pass            drivers allocated + reconfirmed + the agenda has
 *                          reached the guest (automatic send or by hand).
 *   4. QC2 Pass            every ticket purchased (or the booking sells none).
 *   5. Ready for Trip      the client-portal link went out on WhatsApp.
 *   6. On Ground · Day N   the trip is running; the daily plan is tracked per day.
 *   7. Feedback Done       the guest feedback form is filled.
 *   8. Trip Completed      the departure day has passed (existing rule).
 *
 * ── Why a derived layer and not new BookingStatus values ────────────────────
 * The stored `BookingStatus` (state-machine.ts) drives buttons, reports, the
 * QC auto-sends and a dozen filters. Adding enum values means a schema change
 * on the live database, and moving thousands of stored statuses means writes
 * that fire the old status side effects. This layer is computed on read, so it
 * is right for every booking — old ones included — the moment it ships, and the
 * classic workflow keeps working exactly as before underneath it.
 *
 * Pure: no Prisma, no I/O. `trip-journey-server.ts` gathers the signals.
 */
import { computeReadiness, type BookingReadiness, type QcStage, type ReadinessBooking } from '@/lib/booking-readiness'
import { waives } from '@/lib/hotel-only'
import { flightOnlyWaives } from '@/lib/flight-only'

// ─── Vocabulary ───────────────────────────────────────────────────────────────

export type GateKey =
  | 'confirmed' | 'reconfirmed' | 'qc1' | 'qc2' | 'ready'
  | 'onGround' | 'feedback' | 'completed'

export type StageKey =
  | 'DRAFT' | 'CONFIRMED' | 'RECONFIRMED' | 'QC1' | 'QC2' | 'READY'
  | 'ON_GROUND' | 'FEEDBACK_DONE' | 'TRIP_COMPLETED' | 'PENDING_REVIEW'
  | 'CANCELLING' | 'CANCELLED'

export const STAGE_ORDER: StageKey[] = [
  'DRAFT', 'CONFIRMED', 'RECONFIRMED', 'QC1', 'QC2', 'READY',
  'ON_GROUND', 'FEEDBACK_DONE', 'PENDING_REVIEW', 'TRIP_COMPLETED', 'CANCELLING', 'CANCELLED',
]

export const STAGE_META: Record<StageKey, { label: string; short: string; chip: string; dot: string; emoji: string }> = {
  DRAFT:          { label: 'Draft',                     short: 'Draft',        emoji: '📝', chip: 'bg-slate-100 text-slate-700 border-slate-300',       dot: 'bg-slate-400' },
  CONFIRMED:      { label: 'Booking Confirmed',         short: 'Confirmed',    emoji: '✅', chip: 'bg-blue-50 text-blue-700 border-blue-200',           dot: 'bg-blue-500' },
  RECONFIRMED:    { label: 'Reconfirmed',               short: 'Reconfirmed',  emoji: '📞', chip: 'bg-violet-50 text-violet-700 border-violet-200',     dot: 'bg-violet-500' },
  QC1:            { label: 'QC1 Pass',                  short: 'QC1',          emoji: '🛡️', chip: 'bg-indigo-50 text-indigo-700 border-indigo-200',     dot: 'bg-indigo-500' },
  QC2:            { label: 'QC2 Pass',                  short: 'QC2',          emoji: '🎟️', chip: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200',  dot: 'bg-fuchsia-500' },
  READY:          { label: 'Ready for Trip',            short: 'Ready',        emoji: '🧳', chip: 'bg-emerald-50 text-emerald-700 border-emerald-200',  dot: 'bg-emerald-500' },
  ON_GROUND:      { label: 'On Ground',                 short: 'On ground',    emoji: '🚐', chip: 'bg-sky-50 text-sky-700 border-sky-200',              dot: 'bg-sky-500' },
  FEEDBACK_DONE:  { label: 'Feedback Done',             short: 'Feedback',     emoji: '⭐', chip: 'bg-amber-50 text-amber-700 border-amber-200',        dot: 'bg-amber-500' },
  PENDING_REVIEW: { label: 'Trip Completed & Pending Customer Review', short: 'Pending review', emoji: '⏳', chip: 'bg-amber-50 text-amber-800 border-amber-300', dot: 'bg-amber-400' },
  TRIP_COMPLETED: { label: 'Trip Completed',            short: 'Completed',    emoji: '🏁', chip: 'bg-gray-100 text-gray-600 border-gray-300',          dot: 'bg-gray-500' },
  CANCELLING:     { label: 'Cancelling',                short: 'Cancelling',   emoji: '⚠️', chip: 'bg-orange-50 text-orange-700 border-orange-200',     dot: 'bg-orange-500' },
  CANCELLED:      { label: 'Cancelled',                 short: 'Cancelled',    emoji: '✖️', chip: 'bg-red-50 text-red-700 border-red-200',              dot: 'bg-red-500' },
}

export function isStageKey(v: unknown): v is StageKey {
  return typeof v === 'string' && (STAGE_ORDER as string[]).includes(v)
}

/** Which manual marks exist, and what each one proves. */
export type MarkKind = 'confirmed' | 'reconfirmed' | 'agendaSent' | 'portalSent'

export const MARK_LABELS: Record<MarkKind, string> = {
  confirmed: 'Booking confirmed',
  reconfirmed: 'Reconfirmed with the guest',
  agendaSent: 'Agenda sent to the guest',
  portalSent: 'Client portal sent to the guest',
}

export function isMarkKind(v: unknown): v is MarkKind {
  return typeof v === 'string' && v in MARK_LABELS
}

/** One piece of proof that a step happened. */
export interface Evidence {
  at: string
  /** Person or automation that did it, when known. */
  by: string | null
  /** How, in a few words: "AI call", "WhatsApp", "Email", "By hand · phone". */
  how: string
  detail?: string | null
  /** Manual marks can be undone; automatic proof cannot. */
  manual?: boolean
  /** Weaker proof — the classic workflow click, not a real contact. */
  weak?: boolean
}

export interface JourneySettings {
  /** Gate due dates, in days before arrival (local). */
  reconfirmDueDays: number
  qc1DueDays: number
  qc2DueDays: number
  readyDueDays: number
  /** Hours after the booking arrives in OPS by which someone should have touched it. */
  confirmDueHours: number
  /** The classic "Client Confirmed" status (GT_VERIFIED or later) counts as reconfirmed. */
  classicStatusCountsAsReconfirmed: boolean
  /** An agenda email (not only WhatsApp) counts as "agenda sent". */
  agendaEmailCounts: boolean
}

export const DEFAULT_JOURNEY_SETTINGS: JourneySettings = {
  reconfirmDueDays: 3,
  qc1DueDays: 2,
  qc2DueDays: 2,
  readyDueDays: 1,
  confirmDueHours: 24,
  classicStatusCountsAsReconfirmed: true,
  agendaEmailCounts: true,
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt
}

export function normaliseJourneySettings(raw: Partial<JourneySettings> | null | undefined): JourneySettings {
  const r = raw ?? {}
  const d = DEFAULT_JOURNEY_SETTINGS
  return {
    reconfirmDueDays: clampInt(r.reconfirmDueDays, 0, 30, d.reconfirmDueDays),
    qc1DueDays: clampInt(r.qc1DueDays, 0, 30, d.qc1DueDays),
    qc2DueDays: clampInt(r.qc2DueDays, 0, 30, d.qc2DueDays),
    readyDueDays: clampInt(r.readyDueDays, 0, 30, d.readyDueDays),
    confirmDueHours: clampInt(r.confirmDueHours, 1, 24 * 14, d.confirmDueHours),
    classicStatusCountsAsReconfirmed: typeof r.classicStatusCountsAsReconfirmed === 'boolean' ? r.classicStatusCountsAsReconfirmed : d.classicStatusCountsAsReconfirmed,
    agendaEmailCounts: typeof r.agendaEmailCounts === 'boolean' ? r.agendaEmailCounts : d.agendaEmailCounts,
  }
}

// ─── Input ────────────────────────────────────────────────────────────────────

export interface JourneyInput extends ReadinessBooking {
  bookingRef: string
  /** yyyy-mm-dd (the stored calendar date). */
  arrival: string
  departure: string
  /** When the booking reached OPS. */
  createdAt: string
  /** The guest's local calendar day, yyyy-mm-dd. */
  today: string
  /** Now, ISO — for the hour-based "confirm within" check. */
  now: string
  cancelled: boolean
  cancelling: boolean
  /** First real staff action — the auto "Booking Confirmed". */
  firstAction: Evidence | null
  confirmedMarks: Evidence[]
  reconfirm: Evidence[]
  /** The guest raised changes on the reconfirmation call. */
  reconfirmChanges?: string | null
  agendaSent: (Evidence & { channel: 'whatsapp' | 'email' })[]
  portalSent: Evidence[]
  /** Local days (yyyy-mm-dd) a daily plan WhatsApp went out. */
  dailyPlanDays: string[]
  feedback: Evidence | null
  isTest?: boolean
}

// ─── Output ───────────────────────────────────────────────────────────────────

export type GateState =
  | 'done'      // passed, in order
  | 'met'       // its own conditions are met but an earlier gate is still open
  | 'open'      // still to do
  | 'late'      // still to do and past its due date
  | 'na'        // does not apply (Hotel Only / Flight Only …)
  | 'active'    // happening now (on ground)
  | 'upcoming'  // a date-driven gate that has not come round yet
  | 'missed'    // the trip moved past it without it ever happening

export interface GateRequirement {
  key: string
  label: string
  ok: boolean
  na?: boolean
  detail: string
}

export interface JourneyGate {
  key: GateKey
  label: string
  state: GateState
  /** One-line summary. */
  summary: string
  evidence: Evidence[]
  requirements: GateRequirement[]
  /** yyyy-mm-dd (or ISO for confirmed) it should be done by. */
  due: string | null
  /** Where to go to move it on. */
  href: string | null
  /** Which manual mark closes it, when one does. */
  mark: MarkKind | null
}

export interface OnGroundInfo {
  day: number
  days: number
  /** Every trip day so far and whether its daily plan went out. */
  daily: { date: string; day: number; sent: boolean; today: boolean }[]
  sentToday: boolean
}

export interface TripJourney {
  bookingRef: string
  stage: StageKey
  stageLabel: string
  /** Index into `gates` of the gate the booking is working on, -1 when finished. */
  focus: number
  gates: JourneyGate[]
  /** The next thing to do, in a sentence. */
  next: { text: string; href: string | null; mark: MarkKind | null } | null
  warnings: string[]
  onGround: OnGroundInfo | null
  confirmedBy: Evidence | null
  daysToArrival: number
  /** Gates past their due date. */
  lateCount: number
  hotelOnly: boolean
  flightOnly: boolean
  isTest: boolean
}

// ─── Date helpers (pure, yyyy-mm-dd) ─────────────────────────────────────────

const DAY_MS = 86_400_000

export function dayDiff(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

const earliest = <T extends { at: string }>(list: T[]): T | null =>
  list.length ? [...list].sort((a, b) => a.at.localeCompare(b.at))[0] : null

const latest = <T extends { at: string }>(list: T[]): T | null =>
  list.length ? [...list].sort((a, b) => b.at.localeCompare(a.at))[0] : null

const fmtDay = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`)
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
}

// ─── QC for boards and reports ──────────────────────────────────────────────

/**
 * A QC readiness cell from the journey's QC1 / QC2 gates — the verdict the
 * booking page shows — for the Ops Board and the daily / weekly report mails,
 * which used to read the stored status ladder (QC1_PASS / QC2_PASS) instead.
 * A gate counts as passed when `done`, or `met` (its own checks are all in, only
 * an earlier step is still open). `na` (Hotel / Flight Only) returns null so the
 * caller keeps its own N/A.
 */
export function qcFromJourney(j: TripJourney | null | undefined): BookingReadiness['qc'] | null {
  if (!j) return null
  const g1 = j.gates.find(g => g.key === 'qc1')
  const g2 = j.gates.find(g => g.key === 'qc2')
  if (!g1 || !g2 || g1.state === 'na' || g2.state === 'na') return null
  const passed = (s: GateState) => s === 'done' || s === 'met'
  const qc1Pass = passed(g1.state)
  const qc2Pass = passed(g2.state)
  const both = qc1Pass && qc2Pass
  const stage: QcStage = both ? 'QC2' : qc1Pass ? 'QC1' : 'NONE'
  const missing = (g: JourneyGate) => g.requirements.filter(r => !r.ok).map(r => r.label.toLowerCase()).join(', ')
  return {
    stage, qc1Pass, qc2Pass,
    state: both ? 'DONE' : qc1Pass || qc2Pass ? 'PARTIAL' : 'PENDING',
    short: both ? 'QC2 pass' : qc1Pass ? 'QC1 pass' : qc2Pass ? 'QC2 only' : 'Not passed',
    detail: [
      `QC1 ${qc1Pass ? 'pass' : `pending — missing ${missing(g1) || 'an earlier step'}`}`,
      `QC2 ${qc2Pass ? 'pass' : `pending — ${g2.summary}`}`,
    ].join(' · '),
    done: (qc1Pass ? 1 : 0) + (qc2Pass ? 1 : 0),
    required: 2,
  }
}

/**
 * Just the two QC ticks, for screens that only need pass / not pass (the
 * booking page's Operation Checklist). null when there is no journey or QC does
 * not apply, so the caller keeps its own rule.
 */
export function qcPassFromJourney(j: TripJourney | null | undefined): { qc1: boolean; qc2: boolean } | null {
  const qc = qcFromJourney(j)
  return qc ? { qc1: !!qc.qc1Pass, qc2: !!qc.qc2Pass } : null
}

/** Put the journey's QC verdict onto a readiness result, keeping `outstanding` in step. */
export function applyJourneyQc(readiness: BookingReadiness, j: TripJourney | null | undefined): void {
  const qc = qcFromJourney(j)
  if (!qc) return
  readiness.qc = qc
  const open = qc.state === 'PENDING' || qc.state === 'PARTIAL'
  readiness.outstanding = [...readiness.outstanding.filter(o => o !== 'QC'), ...(open ? ['QC'] : [])]
}

// ─── The rules ────────────────────────────────────────────────────────────────

export function computeJourney(input: JourneyInput, settingsIn?: Partial<JourneySettings> | null): TripJourney {
  const s = normaliseJourneySettings(settingsIn)
  const ref = input.bookingRef
  const readiness = computeReadiness(input)
  const today = input.today
  const daysToArrival = dayDiff(today, input.arrival)
  const tripDays = Math.max(1, dayDiff(input.arrival, input.departure) + 1)
  const started = daysToArrival <= 0
  const ended = dayDiff(input.departure, today) > 0
  const onGroundNow = started && !ended
  const due = (daysBefore: number) => shiftDay(input.arrival, -daysBefore)
  const isPastDue = (d: string | null) => !!d && !started && today > d

  const reconfirmNa = waives(input, 'clientReconfirm') || flightOnlyWaives(input, 'clientReconfirm')
  const agendaNa = waives(input, 'agenda') || flightOnlyWaives(input, 'agenda')
  const qcNa = waives(input, 'qc') || flightOnlyWaives(input, 'qc')

  // ── 1. Booking Confirmed ──
  const confirmProof = earliest([...input.confirmedMarks, ...(input.firstAction ? [input.firstAction] : [])])
  const confirmDueIso = new Date(Date.parse(input.createdAt) + s.confirmDueHours * 3_600_000).toISOString()
  const confirmedOk = !!confirmProof

  // ── 2. Reconfirmed ──
  const reconfirmProof = input.reconfirm.filter(e => s.classicStatusCountsAsReconfirmed || !e.weak)
  const reconfirmedOk = reconfirmNa || reconfirmProof.length > 0

  // ── 3. QC1: drivers + reconfirmed + agenda sent ──
  const agendaProof = input.agendaSent.filter(e => s.agendaEmailCounts || e.channel === 'whatsapp')
  const driversOk = readiness.driver.state === 'DONE' || readiness.driver.state === 'NA'
  const agendaOk = agendaNa || agendaProof.length > 0
  const qc1Reqs: GateRequirement[] = [
    {
      key: 'drivers', label: 'Drivers allocated', ok: driversOk, na: readiness.driver.state === 'NA',
      detail: readiness.driver.detail,
    },
    {
      key: 'reconfirmed', label: 'Reconfirmed', ok: reconfirmedOk, na: reconfirmNa,
      detail: reconfirmNa ? 'Not needed on this booking' : reconfirmedOk ? 'Reconfirmed with the guest' : 'Not reconfirmed yet',
    },
    {
      key: 'agenda', label: 'Agenda sent to guest', ok: agendaOk, na: agendaNa,
      detail: agendaNa ? 'No agenda on this booking'
        : agendaOk ? `Sent by ${latest(agendaProof)!.how}`
          : 'The agenda has not reached the guest yet (automatic send, or send it on WhatsApp and mark it)',
    },
  ]
  const qc1Own = qcNa || qc1Reqs.every(r => r.ok)

  // ── 4. QC2: tickets purchased ──
  const ticketsOk = readiness.tickets.state === 'DONE' || readiness.tickets.state === 'NA'
  const qc2Reqs: GateRequirement[] = [{
    key: 'tickets', label: 'Tickets purchased', ok: ticketsOk, na: readiness.tickets.state === 'NA',
    detail: readiness.tickets.state === 'NA' ? 'No tickets on this booking' : readiness.tickets.detail,
  }]
  const qc2Own = qcNa || ticketsOk

  // ── 5. Ready for Trip: portal link on WhatsApp ──
  const readyOwn = input.portalSent.length > 0

  // ── 6. On ground ──
  const daily = onGroundNow || ended
    ? Array.from({ length: Math.min(tripDays, Math.max(0, dayDiff(input.arrival, ended ? input.departure : today) + 1)) }, (_, i) => {
      const date = shiftDay(input.arrival, i)
      return { date, day: i + 1, sent: input.dailyPlanDays.includes(date), today: date === today }
    })
    : []
  const onGround: OnGroundInfo | null = onGroundNow
    ? { day: dayDiff(input.arrival, today) + 1, days: tripDays, daily, sentToday: input.dailyPlanDays.includes(today) }
    : null

  // ── Gates, in order ──
  const gates: JourneyGate[] = []
  let chainOpen = false // an earlier pre-trip gate is still open
  const push = (g: Omit<JourneyGate, 'state'> & { own: boolean; na?: boolean; dueDay?: string | null; dueIso?: string | null }) => {
    let state: GateState
    if (g.na) state = 'na'
    else if (g.own) state = chainOpen ? 'met' : 'done'
    else if (started) state = 'missed'
    else state = (g.dueDay ? isPastDue(g.dueDay) : g.dueIso ? input.now > g.dueIso : false) ? 'late' : 'open'
    if (state !== 'done' && state !== 'na') chainOpen = true
    const { own: _o, na: _n, dueDay: _d, dueIso: _i, ...rest } = g
    gates.push({ ...rest, state })
  }

  push({
    key: 'confirmed', label: 'Booking Confirmed', own: confirmedOk, dueIso: confirmDueIso,
    summary: confirmProof
      ? `By ${confirmProof.by ?? 'staff'} · ${confirmProof.how}`
      : 'Waiting for the first staff action on this booking',
    evidence: confirmProof ? [confirmProof] : [], requirements: [], due: confirmDueIso,
    href: null, mark: confirmedOk ? null : 'confirmed',
  })
  push({
    key: 'reconfirmed', label: 'Reconfirmed', own: reconfirmedOk, na: reconfirmNa, dueDay: due(s.reconfirmDueDays),
    summary: reconfirmNa ? 'Not needed — no tour to run through'
      : reconfirmProof.length ? `${latest(reconfirmProof)!.how}${latest(reconfirmProof)!.by ? ` · ${latest(reconfirmProof)!.by}` : ''}`
        : 'AI call, final-agenda email / WhatsApp, or reconfirm by hand',
    evidence: [...reconfirmProof].sort((a, b) => b.at.localeCompare(a.at)), requirements: [], due: due(s.reconfirmDueDays),
    href: `/dashboard/te/reconfirmation?ref=${encodeURIComponent(ref)}`, mark: reconfirmedOk ? null : 'reconfirmed',
  })
  push({
    key: 'qc1', label: 'QC1 Pass', own: qc1Own, na: qcNa, dueDay: due(s.qc1DueDays),
    summary: qcNa ? 'QC does not apply to this booking'
      : qc1Own ? 'Drivers, reconfirmation and agenda all done'
        : `Missing: ${qc1Reqs.filter(r => !r.ok).map(r => r.label.toLowerCase()).join(', ')}`,
    evidence: agendaProof.slice().sort((a, b) => b.at.localeCompare(a.at)), requirements: qc1Reqs, due: due(s.qc1DueDays),
    href: !driversOk ? `/dashboard/bookings/${encodeURIComponent(ref)}/agenda` : null,
    mark: !agendaOk ? 'agendaSent' : null,
  })
  push({
    key: 'qc2', label: 'QC2 Pass', own: qc2Own, na: qcNa, dueDay: due(s.qc2DueDays),
    summary: qcNa ? 'QC does not apply to this booking' : qc2Reqs[0].detail,
    evidence: [], requirements: qc2Reqs, due: due(s.qc2DueDays),
    href: ticketsOk ? null : `/dashboard/bookings/${encodeURIComponent(ref)}/tickets`, mark: null,
  })
  push({
    key: 'ready', label: 'Ready for Trip', own: readyOwn, dueDay: due(s.readyDueDays),
    summary: readyOwn ? `Client portal sent · ${latest(input.portalSent)!.how}` : 'Client portal link not sent on WhatsApp yet',
    evidence: [...input.portalSent].sort((a, b) => b.at.localeCompare(a.at)), requirements: [], due: due(s.readyDueDays),
    href: null, mark: readyOwn ? null : 'portalSent',
  })

  // Date-driven gates: never 'late', never blocked by the chain.
  const sentDays = daily.filter(d => d.sent).length
  gates.push({
    key: 'onGround', label: onGround ? `On Ground · Day ${onGround.day} of ${onGround.days}` : 'On Ground',
    state: onGroundNow ? 'active' : ended ? 'done' : 'upcoming',
    summary: onGroundNow
      ? `Daily plan ${onGround!.sentToday ? 'sent today' : 'NOT sent today'} · ${sentDays}/${daily.length} day${daily.length === 1 ? '' : 's'} so far`
      : ended ? `Trip ran ${fmtDay(input.arrival)} – ${fmtDay(input.departure)} · daily plan ${sentDays}/${daily.length} days`
        : `Starts ${fmtDay(input.arrival)} · ${tripDays} day${tripDays === 1 ? '' : 's'}`,
    evidence: [], requirements: [], due: input.arrival, href: null, mark: null,
  })
  gates.push({
    key: 'feedback', label: 'Feedback Done',
    state: input.feedback ? 'done' : ended ? 'late' : onGroundNow ? 'open' : 'upcoming',
    summary: input.feedback ? `${input.feedback.how}${input.feedback.by ? ` · ${input.feedback.by}` : ''}` : 'Guest feedback form not filled yet',
    evidence: input.feedback ? [input.feedback] : [], requirements: [], due: input.departure, href: null, mark: null,
  })
  gates.push({
    key: 'completed', label: 'Trip Completed',
    state: ended ? 'done' : 'upcoming',
    summary: ended ? (input.feedback ? 'Trip completed and reviewed' : 'Trip completed — waiting for the guest review') : `After ${fmtDay(input.departure)}`,
    evidence: [], requirements: [], due: shiftDay(input.departure, 1), href: null, mark: null,
  })

  // ── Current stage ──
  const preTrip: [GateKey, StageKey][] = [
    ['confirmed', 'CONFIRMED'], ['reconfirmed', 'RECONFIRMED'], ['qc1', 'QC1'], ['qc2', 'QC2'], ['ready', 'READY'],
  ]
  let stage: StageKey = 'DRAFT'
  for (const [k, st] of preTrip) {
    const g = gates.find(x => x.key === k)!
    if (g.state === 'done' || g.state === 'na') stage = st
    else break
  }
  if (input.cancelled) stage = 'CANCELLED'
  else if (input.cancelling) stage = 'CANCELLING'
  else if (ended) stage = input.feedback ? 'TRIP_COMPLETED' : 'PENDING_REVIEW'
  else if (onGroundNow) stage = input.feedback ? 'FEEDBACK_DONE' : 'ON_GROUND'

  const stageLabel = stage === 'ON_GROUND' && onGround
    ? `On Ground · Day ${onGround.day} of ${onGround.days}`
    : STAGE_META[stage].label

  // ── Warnings ──
  const warnings: string[] = []
  if (!input.cancelled && !input.cancelling) {
    if (started) {
      const missed = gates.filter(g => g.state === 'missed').map(g => g.label)
      if (missed.length) warnings.push(`Trip started without: ${missed.join(', ')}`)
      if (onGround && !onGround.sentToday) warnings.push(`Day ${onGround.day}: today's daily plan has not gone out on WhatsApp`)
    }
    if (input.reconfirmChanges) warnings.push(`Guest asked for changes on the reconfirmation call: ${input.reconfirmChanges}`)
    if (!started && daysToArrival <= 3 && stage !== 'READY') warnings.push(`Arrives in ${daysToArrival} day${daysToArrival === 1 ? '' : 's'} and is not Ready for Trip yet`)
  }

  // ── Next action ──
  const focus = input.cancelled || input.cancelling ? -1 : gates.findIndex(g => g.state === 'open' || g.state === 'late' || g.state === 'active' || (g.state === 'missed'))
  let next: TripJourney['next'] = null
  if (focus >= 0 && !input.cancelled) {
    const g = gates[focus]
    const missingReq = g.requirements.find(r => !r.ok)
    const text = g.key === 'confirmed' ? 'Any action by a staff member confirms it — or press Confirm booking'
      : g.key === 'reconfirmed' ? 'Reconfirm the guest — AI call / final agenda on the Reconfirmation desk, or mark it done by hand'
        : g.key === 'qc1' ? (missingReq?.key === 'drivers' ? 'Allocate the drivers on the movement chart'
          : missingReq?.key === 'reconfirmed' ? 'Finish reconfirmation first'
            : 'Send the agenda to the guest on WhatsApp, then mark it sent')
          : g.key === 'qc2' ? 'Purchase the outstanding tickets'
            : g.key === 'ready' ? 'Send the client-portal link to the guest on WhatsApp'
              : g.key === 'onGround' ? (onGround?.sentToday ? 'Trip running — daily plan sent today' : "Send today's daily plan")
                : g.key === 'feedback' ? 'Get the guest to fill in the feedback form'
                  : g.summary
    const href = g.key === 'qc1' && missingReq?.key === 'reconfirmed' ? gates[1].href : g.href
    next = { text, href, mark: g.mark }
  }

  return {
    bookingRef: ref,
    stage,
    stageLabel,
    focus,
    gates,
    next,
    warnings,
    onGround,
    confirmedBy: confirmProof,
    daysToArrival,
    lateCount: gates.filter(g => g.state === 'late').length,
    hotelOnly: input.hotelOnly === true,
    flightOnly: input.flightOnly === true,
    isTest: input.isTest === true,
  }
}
