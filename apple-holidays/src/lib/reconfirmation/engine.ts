/**
 * Reconfirmation desk — the engine.
 *
 * One tick (every 2 min from the in-process scheduler, or "Run now"):
 *
 *   observe   For every open case, read the AI-call service's `reconfirm` rows
 *             (`tbl_te_call_schedule`) and captures (`tbl_te_reconfirmation`).
 *             Every bump of a row's `attempts` is one try — whoever dialled it.
 *             An answered call / a capture closes the case as "AI call". A try
 *             that ended unanswered is SKIPPED on the call server at once, so
 *             the server's own retry loop cannot ring a 4th time: OPS paces the
 *             tries (`gapMinutes`) and decides when to stop.
 *   open      (auto on) Bookings arriving within `leadDays` get a case.
 *   call      (auto on) Next try, when the gap has passed and the guest's local
 *             clock is inside the call window. The first try replaces the call
 *             server's automatic reconfirmation plan so the guest is never rung
 *             twice for the same thing.
 *   fallback  (auto on + autoFallback) Tries exhausted, call request never
 *             approved, the guest cannot be called, or the trip is about to
 *             start → final agenda by email + WhatsApp; the case closes with the
 *             channel that reached them.
 *
 * With the master switch off the tick still observes, so a "Call now" pressed
 * on the page still gets its result written back — nothing goes out on its own.
 */
import { prisma } from '@/lib/prisma'
import { tePost } from '@/lib/te/te-api'
import { getApprovalLedger, resolveApprovalState } from '@/lib/te/call-approvals'
import { callDigitsFor } from '@/lib/guest-route'
import { isGuestAutoOff } from '@/lib/guest-auto-switches'
import { autoEngageGuest } from '@/lib/guest-automation'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import {
  addEvent, daysBetween, getCase, getEngineState, getSettings, listCases, localDate, localHour, localInstant,
  newCase, saveCase, shiftDate, tzOffsetMin, writeEngineState,
} from './store'
import {
  buildFallbackPdf, loadFallbackBooking, reasonText, resolveFallbackRecipients, sendFallbackEmail, sendFallbackWhatsapp,
} from './fallback'
import {
  METHOD_META,
  type AttemptResult, type CaseStage, type DoneMethod, type FallbackReason, type FallbackWaResult,
  type ReconfirmCase, type ReconfirmSettings,
} from './types'

const ACTIVE: CaseStage[] = ['QUEUED', 'CALLING']
const STALE_CALLING_MS = 10 * 60_000
const MAX_OPEN_PER_TICK = 80
const MAX_CALLS_PER_TICK = 5
const MAX_FALLBACKS_PER_TICK = 8
const FALLBACK_RETRY_MS = 30 * 60_000
const MAX_FALLBACK_TRIES = 3
const MAX_PLACE_ERRORS = 3

const CANCELLED = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']
const CLIENT_CONFIRMED_STATUSES = new Set([
  'GT_VERIFIED', 'AWAITING_PAYMENT_CONFIRM', 'OPERATIONS_READY', 'CLIENT_LIVE', 'IN_PROGRESS', 'TE_REVIEWED',
  'DRIVER_ALLOCATED', 'QC1_PASS', 'TICKETS_ISSUED', 'QC2_PASS', 'MSG_SENT_CUSTOMER', 'FEEDBACK_DONE', 'COMPLETED',
])

type CaseExt = ReconfirmCase & { placeErrors?: number }

// ─── TE reads (same database) ────────────────────────────────────────────────

interface TeRow {
  id: string
  status: string
  attempts: number
  lastAttemptAt: Date | null
  nextAttemptAt: Date | null
  error: string | null
  conversationId: string | null
}

interface TeSnapshot {
  service: { id: bigint; status: string; callPhone: string | null } | null
  rows: TeRow[]
  capture: { outcome: string | null; summary: string | null; at: Date } | null
}

async function teSnapshot(ref: string, since: Date): Promise<TeSnapshot> {
  const service = await prisma.tbl_te_service.findUnique({
    where: { booking_ref: ref }, select: { id: true, status: true, call_phone: true },
  }).catch(() => null)
  const rows = service
    ? await prisma.tbl_te_call_schedule.findMany({
      where: { service_id: service.id, phase: 'reconfirm' },
      select: { id: true, status: true, attempts: true, last_attempt_at: true, next_attempt_at: true, error: true, conversation_id: true },
      orderBy: { id: 'asc' },
    }).catch(() => [])
    : []
  const cap = await prisma.tbl_te_reconfirmation.findFirst({
    where: { booking_ref: ref, created_at: { gte: since } },
    orderBy: { created_at: 'desc' },
    select: { outcome: true, summary: true, created_at: true },
  }).catch(() => null)
  return {
    service: service ? { id: service.id, status: service.status, callPhone: service.call_phone } : null,
    rows: rows.map(r => ({
      id: String(r.id), status: r.status, attempts: r.attempts, lastAttemptAt: r.last_attempt_at,
      nextAttemptAt: r.next_attempt_at, error: r.error, conversationId: r.conversation_id,
    })),
    capture: cap ? { outcome: cap.outcome, summary: cap.summary, at: cap.created_at } : null,
  }
}

function classify(row: TeRow, now = Date.now()): AttemptResult {
  const s = row.status
  if (s === 'answered' || s === 'done') return 'answered'
  if (s === 'calling') {
    const at = row.lastAttemptAt?.getTime() ?? 0
    return now - at > STALE_CALLING_MS ? 'no_answer' : 'ringing'
  }
  if (/approv/i.test(row.error ?? '')) return 'not_approved'
  if (s === 'failed') return 'failed'
  if (s === 'missed') return 'missed'
  return 'no_answer'
}

// ─── Observe ─────────────────────────────────────────────────────────────────

/**
 * Pull the call server's truth into the case. Returns true when the case
 * changed. Skips rows that ended unanswered so the server stops retrying them.
 */
async function observe(c: CaseExt, by: string): Promise<boolean> {
  if (!ACTIVE.includes(c.stage) && c.stage !== 'FALLBACK_PENDING') return false
  const opened = new Date(c.openedAt)
  const snap = await teSnapshot(c.ref, new Date(opened.getTime() - 60 * 60_000))
  let changed = false

  // A capture or an answered row closes it — the AI call reconfirmed the trip.
  const answeredRow = snap.rows.find(r =>
    (r.status === 'answered' || r.status === 'done') &&
    (c.placed.includes(r.id) || (r.lastAttemptAt && r.lastAttemptAt >= opened)))

  for (const row of snap.rows) {
    const relevant = c.placed.includes(row.id) || (row.lastAttemptAt != null && row.lastAttemptAt >= opened)
    if (!relevant) continue
    const seen = c.rows[row.id] ?? 0
    const result = classify(row)
    if (row.attempts > seen) {
      for (let i = seen; i < row.attempts; i++) {
        const last = i === row.attempts - 1
        c.attempts.push({
          n: c.attempts.length + 1,
          at: (row.lastAttemptAt ?? new Date()).toISOString(),
          scheduleId: row.id,
          result: last ? result : 'no_answer',
          detail: last ? row.error : null,
        })
        addEvent(c, 'AI call', 'result', `Try ${c.attempts.length}: ${result === 'ringing' ? 'ringing…' : result.replace('_', ' ')}${last && row.error ? ` (${row.error})` : ''}`)
      }
      c.rows[row.id] = row.attempts
      changed = true
    } else {
      // Settle a try that was still ringing at the last look.
      for (const a of c.attempts) {
        if (a.scheduleId === row.id && a.result === 'ringing' && result !== 'ringing') {
          a.result = result
          a.detail = row.error
          addEvent(c, 'AI call', 'result', `Try ${a.n}: ${result.replace('_', ' ')}${row.error ? ` (${row.error})` : ''}`)
          changed = true
        }
      }
    }
    // Stop the call server's own retry loop on a try that ended unanswered.
    if (!answeredRow && !snap.capture && ['no_answer', 'failed'].includes(row.status) && row.nextAttemptAt) {
      try {
        await tePost(`schedule/${row.id}/skip`, {})
      } catch (err) {
        addEvent(c, by, 'error', `Could not stop the server retry on call ${row.id}: ${err instanceof Error ? err.message : err}`)
        changed = true
      }
    }
  }

  if (snap.capture || answeredRow) {
    for (const a of c.attempts) if (a.result === 'ringing') a.result = 'answered'
    closeDone(c, 'AI_CALL', 'AI call', {
      outcome: snap.capture?.outcome ?? 'answered',
      summary: snap.capture?.summary ?? null,
      note: snap.capture ? null : 'Guest answered the AI reconfirmation call',
    })
    return true
  }
  if (c.stage === 'QUEUED' && c.attempts.length) { c.stage = 'CALLING'; changed = true }
  return changed
}

function closeDone(c: ReconfirmCase, method: DoneMethod, by: string, extra: { note?: string | null; outcome?: string | null; summary?: string | null } = {}): void {
  c.stage = 'DONE'
  c.nextAttemptAt = null
  c.done = { method, at: new Date().toISOString(), by, note: extra.note ?? null, outcome: extra.outcome ?? null, summary: extra.summary ?? null }
  addEvent(c, by, 'done', `${METHOD_META[method].label}${extra.note ? ` — ${extra.note}` : ''}`)
}

function reasonFromAttempts(c: ReconfirmCase): FallbackReason {
  const settled = c.attempts.filter(a => a.result !== 'ringing')
  if (!settled.length) return 'NO_ANSWER'
  if (settled.every(a => a.result === 'not_approved') || settled[settled.length - 1].result === 'not_approved') return 'NOT_APPROVED'
  if (settled.every(a => a.result === 'failed')) return 'CALL_FAILED'
  return 'NO_ANSWER'
}

function toFallback(c: ReconfirmCase, reason: FallbackReason, by: string): void {
  if (c.stage === 'FALLBACK_PENDING' || c.stage === 'DONE') return
  c.stage = 'FALLBACK_PENDING'
  c.reason = reason
  c.nextAttemptAt = null
  addEvent(c, by, 'fallback', `AI calls stopped — ${reasonText(reason)}. Final agenda to go by email + WhatsApp.`)
}

// ─── Call ────────────────────────────────────────────────────────────────────

type BookingLite = {
  bookingRef: string
  operationCountry: string | null
  contactWhatsapp: string | null
  contactPhone: string | null
  agentWhatsapp: string | null
  agentPhone: string | null
}

/**
 * Place the next AI try. Returns a fallback reason when the guest cannot be
 * called at all (the caller moves the case to the written fallback).
 */
export async function placeAttempt(c: CaseExt, b: BookingLite, by: string): Promise<{ ok: boolean; reason?: FallbackReason; message: string }> {
  if (await isGuestAutoOff(c.ref, 'calls').catch(() => false)) return { ok: false, reason: 'CALLS_OFF', message: 'AI calls are switched off for this booking' }
  const phone = await callDigitsFor(c.ref, b).catch(() => null)
  if (!phone) return { ok: false, reason: 'NO_PHONE', message: 'No WhatsApp number with a country code for AI calls' }

  let svc = await prisma.tbl_te_service.findUnique({ where: { booking_ref: c.ref }, select: { status: true, call_phone: true } }).catch(() => null)
  if (!svc || (svc.status === 'cancelled' && !svc.call_phone)) {
    const r = await autoEngageGuest({ bookingRef: c.ref, actor: by, trigger: 'manual' }).catch(err => ({ status: 'skipped' as const, reason: String(err) }))
    addEvent(c, by, 'note', `Registered on AI calls: ${r.status}${'reason' in r && r.reason ? ` — ${r.reason}` : ''}`)
    svc = await prisma.tbl_te_service.findUnique({ where: { booking_ref: c.ref }, select: { status: true, call_phone: true } }).catch(() => null)
    if (!svc) return { ok: false, reason: 'NOT_ENROLLED', message: 'Could not register the booking on AI calls' }
  }
  if (svc.status !== 'active') return { ok: false, reason: 'CALLS_OFF', message: `AI-call service is ${svc.status}` }

  const n = c.attempts.length + 1
  try {
    const res = await tePost<{ ok?: boolean; schedule_id?: number | string | null; approval_pending?: boolean; message?: string; error?: string }>(
      `services/${encodeURIComponent(c.ref)}/special-calls`,
      { kind: 'reconfirm', at: 'now', replaceAuto: c.placed.length === 0 },
    )
    if (res?.schedule_id != null) c.placed.push(String(res.schedule_id))
    c.placeErrors = 0
    const msg = res?.approval_pending
      ? 'guest has not allowed WhatsApp calls yet — the Allow request was re-sent'
      : res?.ok === false ? (res.message || res.error || 'not placed') : 'ringing'
    addEvent(c, by, 'call', `AI call try ${n} placed — ${msg}`)
    if (c.stage === 'QUEUED') c.stage = 'CALLING'
    return { ok: true, message: msg }
  } catch (err) {
    c.placeErrors = (c.placeErrors ?? 0) + 1
    const m = err instanceof Error ? err.message : String(err)
    addEvent(c, by, 'error', `AI call try ${n} could not be placed: ${m.slice(0, 200)}`)
    if (c.placeErrors >= MAX_PLACE_ERRORS) return { ok: false, reason: 'CALL_FAILED', message: m }
    return { ok: false, message: m }
  }
}

// ─── Fallback ────────────────────────────────────────────────────────────────

export interface FallbackSendOptions {
  by: string
  note?: string | null
  /** Staff test: send only to these, never touch the case stage. */
  test?: { email?: string | null; phone?: string | null }
}

export async function sendCaseFallback(c: CaseExt, settings: ReconfirmSettings, opts: FallbackSendOptions): Promise<{ ok: boolean; message: string }> {
  const booking = await loadFallbackBooking(c.ref)
  if (!booking) return { ok: false, message: 'Booking not found' }
  if (!(booking.tourAgenda?.items?.length)) {
    if (!opts.test) {
      c.stage = 'FAILED'
      addEvent(c, opts.by, 'error', 'No movement chart (agenda) on this booking — build it, then send the final agenda')
    }
    return { ok: false, message: 'This booking has no agenda yet — build the movement chart first' }
  }
  const reason: FallbackReason = c.reason ?? 'MANUAL'
  const attempts = c.attempts.length
  const pdf = await buildFallbackPdf(booking)

  // ── Staff test copy ──
  if (opts.test) {
    const parts: string[] = []
    if (opts.test.email) {
      try {
        await sendFallbackEmail({ booking, pdf, to: opts.test.email, cc: [], reason, attempts, note: opts.note, subjectPrefix: '[TEST] ' })
        parts.push(`email → ${opts.test.email} ✓`)
      } catch (err) { parts.push(`email failed: ${err instanceof Error ? err.message : err}`) }
    }
    if (opts.test.phone) {
      const r = await sendFallbackWhatsapp({ booking, pdf, phone: opts.test.phone, who: 'test', reason, attempts, senderName: `TEST by ${opts.by}` })
      parts.push(r.ok ? `WhatsApp → ${r.phone} ✓ (${r.via})` : `WhatsApp failed: ${r.error}`)
    }
    addEvent(c, opts.by, 'test', `Test copy: ${parts.join(' · ') || 'nothing to send'}`)
    return { ok: parts.some(p => p.includes('✓')), message: parts.join(' · ') || 'Give an email or a WhatsApp number' }
  }

  const rcpt = await resolveFallbackRecipients(booking, settings.ccEmails)
  const now = new Date().toISOString()
  let email: NonNullable<ReconfirmCase['fallback']>['email'] = null
  if (settings.fallbackEmail && rcpt.email.to) {
    try {
      await sendFallbackEmail({ booking, pdf, to: rcpt.email.to, cc: rcpt.email.cc, reason, attempts, note: opts.note })
      email = { ok: true, reachedClient: rcpt.email.reachesClient, to: rcpt.email.to, cc: rcpt.email.cc, source: rcpt.email.source }
    } catch (err) {
      email = { ok: false, reachedClient: false, to: rcpt.email.to, cc: rcpt.email.cc, source: rcpt.email.source, error: (err instanceof Error ? err.message : String(err)).slice(0, 300) }
    }
  }
  const whatsapp: FallbackWaResult[] = []
  if (settings.fallbackWhatsapp) {
    for (const t of rcpt.whatsapp) {
      whatsapp.push(await sendFallbackWhatsapp({ booking, pdf, phone: t.phone, who: t.who, reason, attempts, senderName: opts.by }))
    }
  }

  c.fallback = { at: now, by: opts.by, reason, pdfName: pdf.filename, email, whatsapp, tries: (c.fallback?.tries ?? 0) + 1 }
  const emailHit = !!email?.ok && email.reachedClient
  const waHit = whatsapp.some(w => w.ok)
  const summary = [
    email ? (email.ok ? `email → ${email.to}${email.reachedClient ? '' : ' (internal inbox only — no guest/agent address)'}` : `email failed: ${email.error}`) : 'no email address',
    rcpt.testBooking ? 'WhatsApp skipped (test booking)' : whatsapp.length
      ? whatsapp.map(w => (w.ok ? `WhatsApp → ${w.who} ${w.phone} ✓` : `WhatsApp ${w.who} failed`)).join(', ')
      : 'no WhatsApp number',
  ].join(' · ')
  addEvent(c, opts.by, 'fallback', `Final agenda sent: ${summary}`)

  if (emailHit || waHit) {
    const method: DoneMethod = emailHit && waHit ? 'EMAIL_WHATSAPP' : emailHit ? 'EMAIL' : 'WHATSAPP'
    closeDone(c, method, opts.by, { note: reasonText(reason) })
    return { ok: true, message: `${METHOD_META[method].label}. ${summary}` }
  }
  c.stage = c.fallback.tries >= MAX_FALLBACK_TRIES ? 'FAILED' : 'FALLBACK_PENDING'
  if (c.stage === 'FAILED') addEvent(c, opts.by, 'error', 'Final agenda reached nobody — reconfirm by hand')
  return { ok: false, message: `Nobody was reached. ${summary}` }
}

// ─── Scope ───────────────────────────────────────────────────────────────────

export interface ScopeFacts {
  testRefs: Set<string>
  b2bFlightOnly: Set<string>
}

export async function loadScopeFacts(): Promise<ScopeFacts> {
  const [testRefs, marks] = await Promise.all([
    testBookingGuestBlockRefs().catch(() => [] as string[]),
    prisma.systemSetting.findMany({ where: { key: { startsWith: 'b2b_flight_only:' } }, select: { key: true } }).catch(() => []),
  ])
  return {
    testRefs: new Set(testRefs),
    b2bFlightOnly: new Set(marks.map(m => m.key.slice('b2b_flight_only:'.length))),
  }
}

export function outOfScope(
  b: { bookingRef: string; hotelOnly: boolean; flightOnly: boolean; status: string; operationCountry: string | null },
  facts: ScopeFacts,
  settings: ReconfirmSettings,
): string | null {
  if (b.hotelOnly) return 'Hotel Only — no tour to reconfirm'
  if (b.flightOnly) return 'Flight Only — no tour to reconfirm'
  if (facts.b2bFlightOnly.has(b.bookingRef)) return 'B2B flight-only booking'
  if (facts.testRefs.has(b.bookingRef)) return 'Test booking'
  if (settings.countries.length && b.operationCountry) {
    const c = b.operationCountry
    const allowed = settings.countries.some(x => x === c || (x === 'SINGAPORE_MALAYSIA' && (c === 'SINGAPORE' || c === 'MALAYSIA')) || ((x === 'SINGAPORE' || x === 'MALAYSIA') && c === 'SINGAPORE_MALAYSIA'))
    if (!allowed) return 'Country not on the reconfirmation desk (Settings)'
  }
  if (settings.skipClientConfirmed && CLIENT_CONFIRMED_STATUSES.has(b.status)) return 'Client Confirmed status — counted as reconfirmed (Settings)'
  return null
}

const BOOKING_SELECT = {
  bookingRef: true, status: true, cancelledAt: true, arrivalDate: true, operationCountry: true,
  hotelOnly: true, flightOnly: true,
  contactWhatsapp: true, contactPhone: true, agentWhatsapp: true, agentPhone: true,
} as const

// ─── The tick ────────────────────────────────────────────────────────────────

export interface TickResult {
  enabled: boolean
  opened: number
  observed: number
  called: number
  fallbacks: number
  done: number
  errors: string[]
  skipped?: string
}

let busy = false

export async function runReconfirmEngine(opts: { by?: string; force?: boolean } = {}): Promise<TickResult> {
  const by = opts.by ?? 'engine'
  const settings = await getSettings()
  const out: TickResult = { enabled: settings.enabled, opened: 0, observed: 0, called: 0, fallbacks: 0, done: 0, errors: [] }
  if (busy) return { ...out, skipped: 'a tick is already running' }

  // Cross-instance guard: a second server (or a laptop with the live .env)
  // must not run the same tick at the same time.
  const state = await getEngineState()
  if (!opts.force && state.lockUntil && Date.parse(state.lockUntil) > Date.now()) return { ...out, skipped: 'locked by another run' }
  busy = true
  await writeEngineState({ ...state, lockUntil: new Date(Date.now() + 5 * 60_000).toISOString() }).catch(() => {})

  try {
    const now = new Date()
    const facts = await loadScopeFacts()
    const cases = await listCases()

    // ── open ──
    if (settings.enabled) {
      const lo = new Date(`${shiftDate(now.toISOString().slice(0, 10), -1)}T00:00:00.000Z`)
      const hi = new Date(`${shiftDate(now.toISOString().slice(0, 10), settings.leadDays + 1)}T23:59:59.999Z`)
      const due = await prisma.booking.findMany({
        where: { arrivalDate: { gte: lo, lte: hi }, status: { notIn: CANCELLED as never[] }, cancelledAt: null },
        select: BOOKING_SELECT,
        orderBy: { arrivalDate: 'asc' },
      })
      for (const b of due) {
        if (out.opened >= MAX_OPEN_PER_TICK) break
        if (cases.has(b.bookingRef)) continue
        if (outOfScope(b, facts, settings)) continue
        const off = tzOffsetMin(b.operationCountry, b.bookingRef)
        const arrival = b.arrivalDate.toISOString().slice(0, 10)
        const d = daysBetween(localDate(off, now), arrival)
        if (d < 1 || d > settings.leadDays) continue
        const c = newCase(b.bookingRef, arrival, by)
        // Already reconfirmed by an AI call before the desk opened (e.g. the call
        // server's own reconfirmation plan)?
        const prior = await prisma.tbl_te_reconfirmation.findFirst({
          where: { booking_ref: b.bookingRef, created_at: { gte: new Date(Date.parse(`${arrival}T00:00:00Z`) - 21 * 86_400_000) } },
          orderBy: { created_at: 'desc' }, select: { outcome: true, summary: true },
        }).catch(() => null)
        if (prior) {
          closeDone(c, 'AI_CALL', 'AI call', { outcome: prior.outcome, summary: prior.summary, note: 'Reconfirmed by an AI call before the desk opened' })
        } else {
          // Baseline: tries already on the server's rows are not ours to count.
          const snap = await teSnapshot(b.bookingRef, now)
          for (const r of snap.rows) c.rows[r.id] = r.attempts
        }
        await saveCase(c)
        cases.set(c.ref, c)
        out.opened++
      }
    }

    // ── observe + act ──
    const active = Array.from(cases.values()).filter(c => ACTIVE.includes(c.stage) || c.stage === 'FALLBACK_PENDING')
    if (active.length) {
      const bookings = await prisma.booking.findMany({
        where: { bookingRef: { in: active.map(c => c.ref) } },
        select: BOOKING_SELECT,
      })
      const byRef = new Map(bookings.map(b => [b.bookingRef, b]))
      let fallbacks = 0

      for (const c of active as CaseExt[]) {
        try {
          let changed = await observe(c, by)
          out.observed++
          const b = byRef.get(c.ref)
          const off = tzOffsetMin(b?.operationCountry ?? null, c.ref)
          const todayLocal = localDate(off, now)

          if (!b || CANCELLED.includes(b.status) || b.cancelledAt) {
            c.stage = 'EXCLUDED'; addEvent(c, by, 'exclude', 'Booking cancelled — taken off the desk'); changed = true
          } else if (c.stage !== 'DONE' && todayLocal > c.arrival) {
            c.stage = 'EXPIRED'; addEvent(c, by, 'error', 'Trip started before it was reconfirmed'); changed = true
          } else if (ACTIVE.includes(c.stage)) {
            const ringing = c.attempts.some(a => a.result === 'ringing')
            const lastCallEnd = localInstant(shiftDate(c.arrival, -1), settings.windowEnd, off)
            if (!ringing && c.attempts.length >= settings.maxAttempts) {
              toFallback(c, reasonFromAttempts(c), by); changed = true
            } else if (!ringing && now >= lastCallEnd) {
              toFallback(c, c.attempts.length ? reasonFromAttempts(c) : 'OUT_OF_TIME', by); changed = true
            } else if (settings.enabled && !ringing && out.called < MAX_CALLS_PER_TICK) {
              const h = localHour(off, now)
              const inWindow = h >= settings.windowStart && h < settings.windowEnd - 0.25
              const gapOk = !c.nextAttemptAt || Date.parse(c.nextAttemptAt) <= now.getTime()
              if (inWindow && gapOk) {
                const r = await placeAttempt(c, b, by)
                changed = true
                if (r.reason) toFallback(c, r.reason, by)
                else {
                  if (r.ok) out.called++
                  c.nextAttemptAt = new Date(now.getTime() + (r.ok ? settings.gapMinutes : 30) * 60_000).toISOString()
                  await observe(c, by) // pick up an instant "not approved"
                }
              }
            }
          }

          if (c.stage === 'FALLBACK_PENDING' && settings.enabled && settings.autoFallback && fallbacks < MAX_FALLBACKS_PER_TICK) {
            const lastTry = c.fallback?.at ? Date.parse(c.fallback.at) : 0
            if (now.getTime() - lastTry >= FALLBACK_RETRY_MS) {
              fallbacks++
              const r = await sendCaseFallback(c, settings, { by })
              out.fallbacks++
              if (!r.ok) out.errors.push(`${c.ref}: ${r.message}`)
              changed = true
            }
          }
          if (c.stage === 'DONE') out.done++
          if (changed) await saveCase(c)
        } catch (err) {
          out.errors.push(`${c.ref}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    }
  } finally {
    busy = false
    const summary = `opened ${out.opened} · observed ${out.observed} · called ${out.called} · fallback ${out.fallbacks}${out.errors.length ? ` · ${out.errors.length} error(s)` : ''}${settings.enabled ? '' : ' · auto OFF'}`
    await writeEngineState({ lastTickAt: new Date().toISOString(), lastSummary: summary, lockUntil: null }).catch(() => {})
  }
  return out
}

// ─── Manual actions ──────────────────────────────────────────────────────────

export type CaseAction =
  | { action: 'open' }
  | { action: 'call' }
  | { action: 'send_fallback'; note?: string | null }
  | { action: 'mark_done'; method: DoneMethod; note?: string | null }
  | { action: 'pause' } | { action: 'resume' }
  | { action: 'exclude'; note?: string | null } | { action: 'include' }
  | { action: 'reset' }
  | { action: 'note'; text: string }
  | { action: 'test_send'; email?: string | null; phone?: string | null; note?: string | null }
  | { action: 'refresh' }

export class CaseActionError extends Error {}

export async function actOnCase(ref: string, act: CaseAction, by: string): Promise<{ case: ReconfirmCase; message: string }> {
  const settings = await getSettings()
  const b = await prisma.booking.findUnique({ where: { bookingRef: ref }, select: BOOKING_SELECT })
  if (!b) throw new CaseActionError('Booking not found')
  const arrival = b.arrivalDate.toISOString().slice(0, 10)

  let c = (await getCase(ref)) as CaseExt | null
  const ensure = async (): Promise<CaseExt> => {
    if (c) return c
    c = newCase(ref, arrival, by) as CaseExt
    const snap = await teSnapshot(ref, new Date())
    for (const r of snap.rows) c.rows[r.id] = r.attempts
    return c
  }
  let message = 'Done'

  switch (act.action) {
    case 'open': {
      if (c && !['EXCLUDED', 'EXPIRED'].includes(c.stage)) throw new CaseActionError('Already on the desk')
      c = null
      await ensure()
      message = 'Opened on the reconfirmation desk'
      break
    }
    case 'call': {
      const cc = await ensure()
      if (['DONE', 'EXCLUDED'].includes(cc.stage)) throw new CaseActionError(`This booking is ${cc.stage.toLowerCase()} — reset it first`)
      if (cc.attempts.some(a => a.result === 'ringing')) throw new CaseActionError('A call is ringing right now — wait for it to finish')
      if (cc.stage === 'PAUSED') { cc.stage = cc.pausedFrom ?? 'QUEUED'; cc.pausedFrom = null }
      if (cc.stage === 'FALLBACK_PENDING' || cc.stage === 'FAILED') cc.stage = 'CALLING'
      const r = await placeAttempt(cc, b, by)
      if (r.reason) { toFallback(cc, r.reason, by); throw new CaseActionError(r.message) }
      if (!r.ok) throw new CaseActionError(r.message)
      cc.nextAttemptAt = new Date(Date.now() + settings.gapMinutes * 60_000).toISOString()
      await observe(cc, by)
      message = `AI call placed — ${r.message}`
      break
    }
    case 'send_fallback': {
      const cc = await ensure()
      if (cc.stage === 'DONE') throw new CaseActionError('Already reconfirmed')
      if (!cc.reason) cc.reason = cc.attempts.length ? reasonFromAttempts(cc) : 'MANUAL'
      if (cc.stage !== 'FALLBACK_PENDING') { cc.stage = 'FALLBACK_PENDING'; cc.nextAttemptAt = null }
      const r = await sendCaseFallback(cc, { ...settings, fallbackEmail: true, fallbackWhatsapp: true }, { by, note: act.note })
      if (!r.ok) { await saveCase(cc); throw new CaseActionError(r.message) }
      message = r.message
      break
    }
    case 'mark_done': {
      const cc = await ensure()
      if (!METHOD_META[act.method]) throw new CaseActionError('Pick how it was reconfirmed')
      closeDone(cc, act.method, by, { note: act.note?.trim() || null })
      message = METHOD_META[act.method].label
      break
    }
    case 'pause': {
      const cc = await ensure()
      if (cc.stage === 'PAUSED') break
      cc.pausedFrom = cc.stage; cc.stage = 'PAUSED'
      addEvent(cc, by, 'pause', 'Automation paused')
      message = 'Paused — no calls or messages go out until resumed'
      break
    }
    case 'resume': {
      const cc = await ensure()
      cc.stage = cc.pausedFrom && cc.pausedFrom !== 'PAUSED' ? cc.pausedFrom : 'QUEUED'
      cc.pausedFrom = null
      addEvent(cc, by, 'resume', 'Automation resumed')
      message = 'Resumed'
      break
    }
    case 'exclude': {
      const cc = await ensure()
      cc.stage = 'EXCLUDED'; cc.nextAttemptAt = null
      addEvent(cc, by, 'exclude', `Excluded${act.note?.trim() ? ` — ${act.note.trim()}` : ''}`)
      message = 'Taken off the desk'
      break
    }
    case 'include': {
      const cc = await ensure()
      cc.stage = cc.done ? 'DONE' : cc.attempts.length ? 'CALLING' : 'QUEUED'
      addEvent(cc, by, 'include', 'Back on the desk')
      message = 'Back on the desk'
      break
    }
    case 'reset': {
      const old = c
      c = newCase(ref, arrival, by) as CaseExt
      const snap = await teSnapshot(ref, new Date())
      for (const r of snap.rows) c.rows[r.id] = r.attempts
      if (old) c.events = [...old.events.slice(-20)]
      addEvent(c, by, 'reset', 'Case reset — tries start again from 0')
      message = 'Reset — the AI tries start again'
      break
    }
    case 'note': {
      const cc = await ensure()
      if (!act.text?.trim()) throw new CaseActionError('Write a note')
      addEvent(cc, by, 'note', act.text.trim())
      message = 'Note added'
      break
    }
    case 'test_send': {
      const cc = await ensure()
      if (!act.email?.trim() && !act.phone?.trim()) throw new CaseActionError('Give your email or WhatsApp number for the test copy')
      const r = await sendCaseFallback(cc, settings, { by, note: act.note, test: { email: act.email?.trim() || null, phone: act.phone?.trim() || null } })
      message = r.message
      if (!r.ok) { await saveCase(cc); throw new CaseActionError(r.message) }
      break
    }
    case 'refresh': {
      const cc = await ensure()
      await observe(cc, by)
      message = 'Refreshed from the call server'
      break
    }
  }
  await saveCase(c!)
  return { case: c!, message }
}

/** Approval state per number, for the board (ledger + connected calls). */
export async function approvalLookup(): Promise<(phone: string | null, connected: boolean) => 'approved' | 'pending' | 'not_requested'> {
  const ledger = await getApprovalLedger().catch(() => ({} as Awaited<ReturnType<typeof getApprovalLedger>>))
  return (phone, connected) => resolveApprovalState(phone ? ledger[phone.replace(/\D/g, '')] : undefined, connected)
}
