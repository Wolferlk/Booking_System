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
 *             tries (`callTimes`, default 09:00 / 13:00 / 18:00 guest time)
 *             and decides when to stop.
 *   open      (auto on) Bookings arriving within `leadDays` get a case.
 *   call      (auto on) Next try, at the next call time (callSlotDue) and
 *             inside the call window the times imply. The first try replaces the call
 *             server's automatic reconfirmation plan so the guest is never rung
 *             twice for the same thing.
 *   fallback  (auto on + autoFallback) Tries exhausted, call request never
 *             approved, the guest cannot be called, or the trip is about to
 *             start → final agenda by email + WhatsApp; the case closes with the
 *             channel that reached them. ONLY then — a tour the AI call
 *             reconfirmed never gets the final agenda.
 *   confirm   (auto on + callConfirmEmail) Answered call → "tour reconfirmed"
 *             email with the call summary + transcript, only when the booking
 *             has a guest / agent email (call-confirm.ts). No email = no send.
 *
 * With the master switch off the tick still observes, so a "Call now" pressed
 * on the page still gets its result written back — nothing goes out on its own.
 */
import { prisma } from '@/lib/prisma'
import { tePost } from '@/lib/te/te-api'
import { ensureServiceCallPhone } from '@/lib/te/register'
import { getApprovalLedger, resolveApprovalState } from '@/lib/te/call-approvals'
import { callDigitsFor } from '@/lib/guest-route'
import { guestAutoOffRefs, isGuestAutoOff } from '@/lib/guest-auto-switches'
import { autoEngageGuest } from '@/lib/guest-automation'
import { isTeExtraRef, teRefsOf } from '@/lib/guest-extra-numbers'
import { isTestBookingForGuestMessages, testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { autoGenerateAgenda, isAutoGenEnabled, mayStart, readAutoGenStatus } from '@/lib/agenda-auto-generate'
import { agendaSealFor, sealedRefSet } from '@/lib/agenda-confirm'
import { assessReach, blockersOf, loadDirectory, loadExtras, loadRoutes, missingWords, type DirectoryLookup } from './reach'
import {
  addEvent, daysBetween, getCase, getEngineState, getSettings, listCases, localDate, localHour, localInstant,
  newCase, saveCase, shiftDate, tzOffsetMin, writeEngineState,
} from './store'
import {
  buildFallbackPdf, loadFallbackBooking, reasonText, resolveFallbackRecipients, sendFallbackEmail, sendFallbackWhatsapp,
} from './fallback'
import { confirmMailDue, sendCallConfirmMail } from './call-confirm'
import { approvedSince } from './approval-ring'
import { isGuestReply, isYesReply, replySnippet } from './wa-reply'
import { sendReconfirmHumanMail } from '@/lib/alert-mail/send'
import {
  ATTENTION_META, BLOCKER_META, METHOD_META,
  type AttemptResult, type AttentionCode, type CaseStage, type ContactBook, type DoneMethod, type FallbackReason,
  type FallbackWaResult, type ReconfirmCase, type ReconfirmSettings, countedTries,
  callSlotsBetween, nextCallSlot,
} from './types'

/**
 * A call time is still rung this long after it passed (busy ticks, 5 calls
 * per tick, a short server restart); later than that it waits for the next one.
 */
const CALL_SLOT_GRACE_MS = 2 * 3_600_000

/**
 * Is a reconfirmation try due now? Each try goes at a call time (default
 * 09:00 / 13:00 / 18:00 guest time): the latest call time that has passed
 * (within the grace) must come after the last try — or, for the first try,
 * after the booking reached the desk, so a booking opened at 14:00 waits for
 * 18:00 rather than ringing straight away. A guest who tapped Allow after a
 * try that waited for it is rung at once (QA #22/#38).
 */
function callSlotDue(c: ReconfirmCase, settings: ReconfirmSettings, off: number, nowMs: number): boolean {
  const last = c.attempts[c.attempts.length - 1]
  if (last?.waived) return true
  const anchor = Date.parse(last?.at ?? c.openedAt) || 0
  const slots = callSlotsBetween(nowMs - CALL_SLOT_GRACE_MS, nowMs, off, settings.callTimes)
  const latest = slots[slots.length - 1]
  return latest !== undefined && latest > anchor
}

const ACTIVE: CaseStage[] = ['QUEUED', 'CALLING']
/**
 * Stages where a guest's Allow brings the reconfirmation call back: still
 * calling, calls stopped with the final agenda not sent yet, or the agenda
 * sent and waiting for the guest's WhatsApp YES.
 */
const ALLOW_RING_STAGES: CaseStage[] = ['QUEUED', 'CALLING', 'FALLBACK_PENDING', 'AWAITING_REPLY']
/**
 * An Allow this recent rings the reconfirmation call straight away, even when
 * the call times, the call window or the last call day have passed. An older
 * one (engine was down) waits for the normal call window.
 */
const ALLOW_RING_FRESH_MS = 60 * 60_000
const STALE_CALLING_MS = 10 * 60_000
const MAX_OPEN_PER_TICK = 80
const MAX_CALLS_PER_TICK = 5
const MAX_FALLBACKS_PER_TICK = 8
const FALLBACK_RETRY_MS = 30 * 60_000
const MAX_FALLBACK_TRIES = 3
const MAX_PLACE_ERRORS = 3
const MAX_AGENDA_BUILDS_PER_TICK = 2
const MAX_CONFIRM_MAILS_PER_TICK = 8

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
  /** Row of a guest's EXTRA WhatsApp number (<REF>~<slot>): can answer the case, never counts as a try. */
  extra: boolean
}

interface TeSnapshot {
  service: { id: bigint; status: string; callPhone: string | null } | null
  rows: TeRow[]
  capture: { outcome: string | null; summary: string | null; at: Date } | null
}

async function teSnapshot(ref: string, since: Date): Promise<TeSnapshot> {
  // The main registration plus one per extra guest WhatsApp number.
  const refs = await teRefsOf(ref)
  const services = await prisma.tbl_te_service.findMany({
    where: { booking_ref: { in: refs } }, select: { id: true, booking_ref: true, status: true, call_phone: true },
  }).catch(() => [])
  const service = services.find(s => s.booking_ref === ref) ?? null
  const extraIds = new Set(services.filter(s => isTeExtraRef(s.booking_ref)).map(s => s.id))
  const rows = service
    ? await prisma.tbl_te_call_schedule.findMany({
      where: { service_id: { in: services.map(s => s.id) }, phase: 'reconfirm' },
      select: { id: true, service_id: true, status: true, attempts: true, last_attempt_at: true, next_attempt_at: true, error: true, conversation_id: true },
      orderBy: { id: 'asc' },
    }).catch(() => [])
    : []
  const cap = await prisma.tbl_te_reconfirmation.findFirst({
    where: { booking_ref: { in: refs }, created_at: { gte: since } },
    orderBy: { created_at: 'desc' },
    select: { outcome: true, summary: true, created_at: true },
  }).catch(() => null)
  return {
    service: service ? { id: service.id, status: service.status, callPhone: service.call_phone } : null,
    rows: rows.map(r => ({
      id: String(r.id), status: r.status, attempts: r.attempts, lastAttemptAt: r.last_attempt_at,
      nextAttemptAt: r.next_attempt_at, error: r.error, conversationId: r.conversation_id,
      extra: extraIds.has(r.service_id),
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
    // Extra-number rows can answer the case (above) but are not counted as tries;
    // stop their server retries once a try settles, like the main number's.
    if (row.extra) {
      if (!answeredRow && !snap.capture && ['no_answer', 'failed'].includes(row.status) && row.nextAttemptAt) {
        await tePost(`schedule/${row.id}/skip`, {}).catch(() => {})
      }
      continue
    }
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
  c.attention = null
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

/**
 * Calls are over for this case. Normally → final agenda (toFallback). When the
 * final agenda already went and the guest's WhatsApp YES is still awaited (the
 * call only came back because the guest tapped Allow late), go back to waiting
 * for that YES — the agenda is not sent twice.
 */
function stopCalls(c: ReconfirmCase, reason: FallbackReason, by: string): void {
  if (c.waReply?.state === 'waiting' && c.fallback) {
    c.stage = 'AWAITING_REPLY'
    c.reason = reason
    c.nextAttemptAt = null
    addEvent(c, by, 'note', `AI call after the Allow did not reconfirm (${reasonText(reason)}) — final agenda already sent, waiting for the guest's WhatsApp YES again`)
    return
  }
  toFallback(c, reason, by)
}

// ─── Needs attention ─────────────────────────────────────────────────────────

/** Park the case in Needs attention with what is missing. Logs only on change. */
function flagAttention(c: ReconfirmCase, code: AttentionCode, missing: string[], by: string): void {
  const same = c.stage === 'FAILED' && c.attention?.code === code && c.attention.missing.join('|') === missing.join('|')
  c.stage = 'FAILED'
  c.nextAttemptAt = null
  c.attention = { code, at: same && c.attention ? c.attention.at : new Date().toISOString(), missing, text: ATTENTION_META[code].hint }
  if (!same) addEvent(c, by, 'attention', `Needs attention — ${ATTENTION_META[code].label}${missing.length ? `. Add: ${missing.join(' + ')}` : ''}`)
}

export interface ReachInfo {
  agendaItems: number
  /** TE confirmed the agenda. Null when the desk does not require it. */
  confirmed: boolean | null
  contacts: ContactBook
  callDigits: string | null
  callsOn: boolean
}

function targetsText(c: ContactBook): string {
  const parts: string[] = []
  if (c.emailTo) parts.push(`email ${c.emailTo}`)
  for (const t of c.waTargets) parts.push(`WhatsApp ${t.who} +${t.phone.replace(/\D/g, '')}`)
  return parts.join(' + ') || 'nobody'
}

/**
 * Keep "Needs attention" honest, both ways:
 *  • a case waiting for the final agenda with no agenda / nobody to send to
 *    goes to Needs attention (nothing is sent to our own inbox instead);
 *  • a case parked for a missing piece comes back by itself the moment the
 *    piece is there — the final agenda is then ready to go.
 */
/** Fallback reasons that only meant "could not ring" — a later fix puts the calls back on. */
const CANT_CALL_REASONS: FallbackReason[] = ['NO_PHONE', 'NOT_ENROLLED', 'CALLS_OFF']

/**
 * The desk skipped the AI calls because the guest could not be rung (no
 * WhatsApp number with a country code / not enrolled / calls off) and that is
 * fixed now → back to the calls instead of sending the final agenda (IS49696
 * 2026-12-14: number added 40 min after the desk opened, the final agenda went
 * and the call never did). Only while nobody has been reached and tries are left.
 */
function callsPossibleAgain(c: ReconfirmCase, info: ReachInfo, maxAttempts: number): boolean {
  if (!c.reason || !CANT_CALL_REASONS.includes(c.reason)) return false
  if (!info.callDigits || !info.callsOn) return false
  if (!info.agendaItems || info.confirmed === false) return false
  if (countedTries(c.attempts) >= maxAttempts) return false
  if (c.fallback && (c.fallback.whatsapp.some(w => w.ok) || (c.fallback.email?.ok && c.fallback.email.reachedClient))) return false
  if (c.stage === 'FALLBACK_PENDING') return true
  if (c.stage === 'FAILED') {
    const code = c.attention?.code
    return !code || code === 'NO_CONTACT' || code === 'NO_AGENDA' || code === 'NOT_CONFIRMED' || code === 'NOT_REACHED'
  }
  return false
}

function triage(c: ReconfirmCase, info: ReachInfo, by: string, maxAttempts = 3): boolean {
  if (callsPossibleAgain(c, info, maxAttempts)) {
    const was = c.reason ? reasonText(c.reason) : 'could not call'
    c.stage = c.attempts.length ? 'CALLING' : 'QUEUED'
    c.reason = null
    c.attention = null
    c.nextAttemptAt = null
    addEvent(c, by, 'fix', `AI calls back on (was: ${was}) — the guest can be rung on +${info.callDigits}; the reconfirmation call goes at the next call time`)
    return true
  }
  const noAgenda = !info.agendaItems
  const noContact = !info.contacts.emailTo && !info.contacts.waTargets.length
  // The guest gets nothing until TE has confirmed the agenda (slide-to-confirm).
  const notConfirmed = !noAgenda && info.confirmed === false
  const blocked = noAgenda || noContact || notConfirmed
  const missing = [
    ...(noAgenda ? ['Agenda (movement chart)'] : []),
    ...(noContact ? missingWords(info.contacts) : []),
    ...(notConfirmed ? ['Agenda confirmation by TE'] : []),
  ]
  const code: AttentionCode = noContact ? 'NO_CONTACT' : noAgenda ? 'NO_AGENDA' : 'NOT_CONFIRMED'

  if (c.stage === 'FAILED') {
    const parked = !c.attention || c.attention.code === 'NO_CONTACT' || c.attention.code === 'NO_AGENDA' || c.attention.code === 'NOT_CONFIRMED'
    if (!parked) return false
    if (blocked) {
      const before = JSON.stringify(c.attention ?? null)
      flagAttention(c, code, missing, by)
      return JSON.stringify(c.attention) !== before
    }
    if (!c.attention) return false // an old FAILED with everything in place: sends really failed — leave it to staff
    const was = ATTENTION_META[c.attention.code].label
    c.attention = null
    c.stage = 'FALLBACK_PENDING'
    if (!c.reason) c.reason = c.attempts.length ? reasonFromAttempts(c) : 'MANUAL'
    addEvent(c, by, 'fix', `Fixed (${was}) — the final agenda is ready to go to ${targetsText(info.contacts)}`)
    return true
  }
  if (c.stage === 'FALLBACK_PENDING' && blocked) {
    flagAttention(c, code, missing, by)
    return true
  }
  return false
}

type ReachRow = Parameters<typeof assessReach>[0] & { tourAgenda: { _count: { items: number } } | null }

function reachInfo(
  b: ReachRow, routes: Map<string, Parameters<typeof assessReach>[1]>, dir: DirectoryLookup, testRefs: Set<string>,
  callsOn: boolean, extras: Map<string, string[]>, confirmed: boolean | null = null,
): ReachInfo {
  const r = assessReach(b, routes.get(b.bookingRef), dir, { testBooking: testRefs.has(b.bookingRef), extras: extras.get(b.bookingRef) })
  return { agendaItems: b.tourAgenda?._count.items ?? 0, confirmed, contacts: r.contacts, callDigits: r.callDigits, callsOn }
}

/** One booking's reach, fresh from the database (page actions). */
async function reachOne(ref: string): Promise<ReachInfo | null> {
  const b = await prisma.booking.findUnique({ where: { bookingRef: ref }, select: BOOKING_SELECT })
  if (!b) return null
  const [dir, routes, isTest, off, extras, settings, seal] = await Promise.all([
    loadDirectory(),
    loadRoutes([ref]),
    isTestBookingForGuestMessages(ref).catch(() => false),
    isGuestAutoOff(ref, 'calls').catch(() => false),
    loadExtras([ref]),
    getSettings(),
    agendaSealFor(ref),
  ])
  return reachInfo(b, routes, dir, new Set(isTest ? [ref] : []), !off, extras, settings.requireConfirmedAgenda ? !!seal : null)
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
/** Shown on the case (and as the manual-call error) while the agenda waits for TE. */
export const CALL_HELD_TEXT = 'AI call held — Travel Experience has not confirmed the agenda yet. It rings once the agenda is confirmed.'

export async function placeAttempt(c: CaseExt, b: BookingLite, by: string): Promise<{ ok: boolean; reason?: FallbackReason; held?: boolean; message: string }> {
  // Guests are only called about an agenda TE has confirmed.
  if ((await getSettings()).requireConfirmedAgenda && !(await agendaSealFor(c.ref))) {
    return { ok: false, held: true, message: CALL_HELD_TEXT }
  }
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
  // The call server rings (and sends the Allow request to) ITS stored number. If
  // that is missing or not the booking's number — e.g. saved without the country
  // code, VN19872 — correct it before this try, or every request fails 131026.
  const phoneCheck = await ensureServiceCallPhone(c.ref, phone)
  if (phoneCheck === 'fixed') addEvent(c, by, 'note', `AI-call number corrected to +${phone} on the call server`)

  const n = c.attempts.length + 1
  const firstTry = c.placed.length === 0
  try {
    const res = await tePost<{ ok?: boolean; schedule_id?: number | string | null; approval_pending?: boolean; message?: string; error?: string }>(
      `services/${encodeURIComponent(c.ref)}/special-calls`,
      { kind: 'reconfirm', at: 'now', replaceAuto: firstTry },
    )
    if (res?.schedule_id != null) c.placed.push(String(res.schedule_id))
    c.placeErrors = 0
    // Ring the guest's extra WhatsApp numbers on the same try (their own registrations).
    for (const xref of (await teRefsOf(c.ref).catch(() => [c.ref])).filter(isTeExtraRef)) {
      const xs = await prisma.tbl_te_service.findUnique({ where: { booking_ref: xref }, select: { status: true } }).catch(() => null)
      if (xs?.status !== 'active') continue
      try {
        const xr = await tePost<{ schedule_id?: number | string | null }>(
          `services/${encodeURIComponent(xref)}/special-calls`,
          { kind: 'reconfirm', at: 'now', replaceAuto: firstTry },
        )
        if (xr?.schedule_id != null) c.placed.push(String(xr.schedule_id))
      } catch (err) {
        addEvent(c, by, 'error', `AI call try ${n} to extra number (${xref}) could not be placed: ${(err instanceof Error ? err.message : String(err)).slice(0, 160)}`)
      }
    }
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
  /** Staff picked one channel by hand ("Email now" / "WhatsApp now"): a missing target is an answer, not Needs attention. */
  manual?: boolean
}

export async function sendCaseFallback(c: CaseExt, settings: ReconfirmSettings, opts: FallbackSendOptions): Promise<{ ok: boolean; message: string }> {
  const booking = await loadFallbackBooking(c.ref)
  if (!booking) return { ok: false, message: 'Booking not found' }
  if (!(booking.tourAgenda?.items?.length)) {
    if (!opts.test) flagAttention(c, 'NO_AGENDA', ['Agenda (movement chart)'], opts.by)
    return { ok: false, message: 'Needs attention — this booking has no agenda yet. Generate the movement chart first.' }
  }
  // The final agenda only goes once TE has confirmed it. A staff test send
  // (to their own email / number) is allowed — it never reaches the guest.
  if (!opts.test && settings.requireConfirmedAgenda && !(await agendaSealFor(c.ref))) {
    flagAttention(c, 'NOT_CONFIRMED', ['Agenda confirmation by TE'], opts.by)
    return { ok: false, message: 'Needs attention — the agenda is not confirmed by Travel Experience yet. Confirm it on the agenda page and the final agenda goes by itself.' }
  }
  const reason: FallbackReason = c.reason ?? 'MANUAL'
  const attempts = c.attempts.length

  // Nobody to send to → Needs attention, and nothing goes to our own inbox
  // instead: a copy only we read reconfirms nobody.
  const rcpt = opts.test ? null : await resolveFallbackRecipients(booking, settings.ccEmails)
  if (rcpt) {
    const willEmail = settings.fallbackEmail && !!rcpt.email.to
    const willWa = settings.fallbackWhatsapp && rcpt.whatsapp.length > 0
    if (!willEmail && !willWa && opts.manual) {
      const what = settings.fallbackEmail && !settings.fallbackWhatsapp ? 'guest or agent email'
        : settings.fallbackWhatsapp && !settings.fallbackEmail ? (rcpt.testBooking ? 'WhatsApp (test booking — guest messages blocked)' : 'WhatsApp number')
        : 'guest / agent email or WhatsApp number'
      return { ok: false, message: `Nothing sent — this booking has no ${what}. Add it on the booking and try again.` }
    }
    if (!willEmail && !willWa) {
      const missing = [
        ...(rcpt.email.to ? [] : ['Guest or agent email']),
        ...(rcpt.whatsapp.length ? [] : [rcpt.testBooking ? 'WhatsApp (blocked: test booking)' : 'WhatsApp number']),
      ]
      flagAttention(c, 'NO_CONTACT', missing, opts.by)
      return { ok: false, message: `Needs attention — no guest / agent email and no WhatsApp number. Add ${missing.join(' or ')} and send again.` }
    }
  }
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

  if (!rcpt) return { ok: false, message: 'Nothing to send' }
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
      whatsapp.push(await sendFallbackWhatsapp({ booking, pdf, phone: t.phone, who: t.who, reason, attempts, senderName: opts.by, askReply: settings.waReplyReconfirm }))
    }
  }

  c.fallback = { at: now, by: opts.by, reason, pdfName: pdf.filename, pdfSource: pdf.source, email, whatsapp, tries: (c.fallback?.tries ?? 0) + 1 }
  const emailHit = !!email?.ok && email.reachedClient
  const waHit = whatsapp.some(w => w.ok)
  const summary = [
    email ? (email.ok ? `email → ${email.to}` : `email failed: ${email.error}`) : 'no email address',
    rcpt.testBooking ? 'WhatsApp skipped (test booking)' : whatsapp.length
      ? whatsapp.map(w => (w.ok ? `WhatsApp → ${w.who} ${w.phone} ✓` : `WhatsApp ${w.who} failed`)).join(', ')
      : 'no WhatsApp number',
  ].join(' · ')
  addEvent(c, opts.by, 'fallback', `Final agenda sent: ${summary}`)

  // WhatsApp reply reconfirm: delivered is not enough — wait for the guest's YES.
  if (waHit && settings.waReplyReconfirm) {
    const nowMs = Date.now()
    const off = tzOffsetMin(booking.operationCountry, c.ref)
    const tripStart = localInstant(c.arrival, 0, off).getTime()
    const deadline = Math.max(nowMs + 3_600_000, Math.min(nowMs + settings.waReplyWaitHours * 3_600_000, tripStart))
    c.stage = 'AWAITING_REPLY'
    c.nextAttemptAt = null
    c.attention = null
    c.waReply = {
      askedAt: now,
      phones: whatsapp.filter(w => w.ok).map(w => w.phone.replace(/\D/g, '')),
      deadline: new Date(deadline).toISOString(),
      state: 'waiting', reply: null, alert: null,
    }
    addEvent(c, opts.by, 'fallback', `Asked the guest to reply YES on WhatsApp — waiting until ${new Date(deadline + off * 60_000).toISOString().slice(5, 16).replace('T', ' ')} guest time`)
    return { ok: true, message: `${summary} · waiting for the guest to reply YES` }
  }

  if (emailHit || waHit) {
    const method: DoneMethod = emailHit && waHit ? 'EMAIL_WHATSAPP' : emailHit ? 'EMAIL' : 'WHATSAPP'
    closeDone(c, method, opts.by, { note: reasonText(reason) })
    return { ok: true, message: `${METHOD_META[method].label}. ${summary}` }
  }
  if (c.fallback.tries >= MAX_FALLBACK_TRIES) {
    flagAttention(c, 'NOT_REACHED', [], opts.by)
  } else {
    c.stage = 'FALLBACK_PENDING'
  }
  return { ok: false, message: `Nobody was reached. ${summary}` }
}

// ─── WhatsApp reply reconfirm ────────────────────────────────────────────────

const last9 = (v: string) => v.replace(/\D/g, '').slice(-9)

/**
 * Read the guest's answer to the "reply YES" WhatsApp. Runs every tick for a
 * case waiting on it, and for one flagged "no reply" (a late YES still closes
 * it). Returns true when the case changed.
 */
async function checkWaReply(c: ReconfirmCase, by: string, nowMs: number): Promise<boolean> {
  const w = c.waReply
  if (!w) return false
  const waiting = c.stage === 'AWAITING_REPLY'
  const lateYes = c.stage === 'FAILED' && c.attention?.code === 'NO_REPLY'
  if (!waiting && !lateYes) return false
  const keys = Array.from(new Set(w.phones.map(last9).filter(k => k.length === 9)))
  if (!keys.length) return false

  const rows = await prisma.whatsAppMessage.findMany({
    where: { direction: 'inbound', createdAt: { gt: new Date(w.askedAt) }, OR: keys.map(k => ({ phone: { endsWith: k } })) },
    orderBy: { createdAt: 'asc' },
    take: 20,
    select: { phone: true, body: true, createdAt: true },
  }).catch(() => [])
  const replies = rows.filter(r => isGuestReply(r.body))

  const yes = replies.find(r => isYesReply(r.body))
  if (yes) {
    w.state = 'yes'
    w.reply = { text: replySnippet(yes.body), phone: yes.phone, at: yes.createdAt.toISOString() }
    closeDone(c, 'WHATSAPP_REPLY', 'guest (WhatsApp)', { note: `"${replySnippet(yes.body, 80)}"` })
    return true
  }
  if (!waiting) return false

  if (replies.length) {
    const r = replies[0]
    w.state = 'other'
    w.reply = { text: replySnippet(r.body), phone: r.phone, at: r.createdAt.toISOString() }
    flagAttention(c, 'NEEDS_HUMAN', [], by)
    await alertHuman(c, by, `Guest replied on WhatsApp — not a clear YES`,
      `The AI call could not reconfirm ${c.ref}, so the final agenda went on WhatsApp asking the guest to reply YES. ` +
      `They replied (+${r.phone.replace(/\D/g, '')}, ${r.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC):\n\n"${replySnippet(r.body, 600)}"\n\n` +
      'Please read the chat, call the guest / agent and sort it out, then mark the booking reconfirmed on the Reconfirmation desk.')
    return true
  }
  if (nowMs >= Date.parse(w.deadline)) {
    w.state = 'none'
    flagAttention(c, 'NO_REPLY', [], by)
    await alertHuman(c, by, 'No reply to the WhatsApp reconfirmation',
      `The AI call could not reconfirm ${c.ref}${c.reason ? ` (${reasonText(c.reason).toLowerCase()})` : ''}, so the final agenda went on WhatsApp ` +
      `at ${w.askedAt.slice(0, 16).replace('T', ' ')} UTC asking the guest to reply YES. No reply came by ${w.deadline.slice(0, 16).replace('T', ' ')} UTC.\n\n` +
      'Please call the guest or the agent to reconfirm the tour, then mark it reconfirmed on the Reconfirmation desk. A late YES on WhatsApp still closes it by itself.')
    return true
  }
  return false
}

async function alertHuman(c: ReconfirmCase, by: string, title: string, message: string): Promise<void> {
  const r = await sendReconfirmHumanMail(c.ref, { title, message, by })
  if (c.waReply) c.waReply.alert = { at: new Date().toISOString(), status: r.status, note: r.reason ?? (r.to.length ? `to ${r.to.join(', ')}` : null) }
  addEvent(c, by, 'note', r.status === 'sent'
    ? `Human-needed email sent to ${[...r.to, ...r.cc].join(', ')}`
    : `Human-needed email not sent — ${r.reason ?? r.status}`)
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
  hotelOnly: true, flightOnly: true, agent: true,
  contactWhatsapp: true, contactPhone: true, contactEmail: true, agentWhatsapp: true, agentPhone: true, agentEmail: true,
  tourAgenda: { select: { _count: { select: { items: true } } } },
} as const

// ─── The tick ────────────────────────────────────────────────────────────────

export interface TickResult {
  enabled: boolean
  opened: number
  attention: number
  healed: number
  agendaBuilds: number
  observed: number
  called: number
  fallbacks: number
  confirmMails: number
  done: number
  errors: string[]
  skipped?: string
}

let busy = false

export async function runReconfirmEngine(opts: { by?: string; force?: boolean } = {}): Promise<TickResult> {
  const by = opts.by ?? 'engine'
  const settings = await getSettings()
  const out: TickResult = { enabled: settings.enabled, opened: 0, attention: 0, healed: 0, agendaBuilds: 0, observed: 0, called: 0, fallbacks: 0, confirmMails: 0, done: 0, errors: [] }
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
    const nowMs = now.getTime()
    const mailOn = settings.enabled && settings.callConfirmEmail
    const active = Array.from(cases.values()).filter(c =>
      ACTIVE.includes(c.stage) || c.stage === 'FALLBACK_PENDING' || c.stage === 'FAILED' || c.stage === 'AWAITING_REPLY' ||
      (mailOn && confirmMailDue(c, nowMs)))
    if (active.length) {
      const refs = active.map(c => c.ref)
      const [bookings, dir, routes, callsOffRefs, autoGenOn, extras, sealed] = await Promise.all([
        prisma.booking.findMany({ where: { bookingRef: { in: refs } }, select: BOOKING_SELECT }),
        loadDirectory(),
        loadRoutes(refs),
        guestAutoOffRefs('calls').then(r => new Set(r)).catch(() => new Set<string>()),
        isAutoGenEnabled().catch(() => false),
        loadExtras(refs),
        settings.requireConfirmedAgenda ? sealedRefSet(refs) : Promise.resolve(null),
      ])
      const confirmedOf = (ref: string): boolean | null => (sealed ? sealed.has(ref.trim().toUpperCase()) : null)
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
          } else {
            // Needs attention in / out — runs with Automatic off too.
            const info = reachInfo(b, routes, dir, facts.testRefs, !callsOffRefs.has(c.ref), extras, confirmedOf(c.ref))
            const stageBefore = c.stage
            if (triage(c, info, by, settings.maxAttempts)) {
              changed = true
              if (c.stage === 'FAILED' && stageBefore !== 'FAILED') out.attention++
              if (stageBefore === 'FAILED' && c.stage === 'FALLBACK_PENDING') out.healed++
            }
            // No agenda on a booking that is on the desk → build it with AI,
            // so it is there by the time the final agenda has to go.
            if (!info.agendaItems && settings.enabled && settings.autoBuildAgenda && autoGenOn &&
                out.agendaBuilds < MAX_AGENDA_BUILDS_PER_TICK && c.stage !== 'DONE') {
              const st = await readAutoGenStatus(c.ref).catch(() => null)
              if (mayStart(st, 'sweep')) {
                out.agendaBuilds++
                addEvent(c, by, 'fix', 'No agenda — building the movement chart with AI')
                changed = true
                void autoGenerateAgenda(c.ref, 'sweep').catch(err => console.error(`[reconfirmation] agenda build ${c.ref}:`, err))
              }
            }
          }
          // Guest tapped Allow after a try that waited for it → ring the
          // reconfirmation call now (QA #22/#38): the waiting tries don't count
          // and the gap is cleared. Also when the call times / call window /
          // last call day have passed, or the calls had already stopped for
          // "not approved" (final agenda pending or sent, waiting for YES).
          if (b && ALLOW_RING_STAGES.includes(c.stage) && !c.attempts.some(a => a.result === 'ringing')) {
            const lastTry = c.attempts[c.attempts.length - 1]
            if (lastTry?.result === 'not_approved' && !lastTry.waived) {
              const allowedAt = await approvedSince(c.ref, new Date(lastTry.at), [await callDigitsFor(c.ref, b).catch(() => null)])
              if (allowedAt) {
                const waiting = c.attempts.filter(a => a.result === 'not_approved' && !a.waived)
                for (const a of waiting) a.waived = true
                c.nextAttemptAt = null
                c.allowedAt = allowedAt.toISOString()
                const from = c.stage
                if (from === 'FALLBACK_PENDING' || from === 'AWAITING_REPLY') {
                  c.stage = 'CALLING'; c.reason = null; c.attention = null
                }
                const fresh = now.getTime() - allowedAt.getTime() <= ALLOW_RING_FRESH_MS
                addEvent(c, 'call approval', 'note',
                  `Guest allowed WhatsApp calls (${allowedAt.toISOString().slice(11, 16)} UTC) — ` +
                  `${!settings.enabled ? 'Automatic is off, press Call now'
                    : fresh ? 'the reconfirmation call goes now, even outside the call times'
                    : 'the reconfirmation call goes in the next call window'}` +
                  `${from === 'FALLBACK_PENDING' ? ' (final agenda held while it rings)' : from === 'AWAITING_REPLY' ? ' (final agenda already sent — a YES reply still closes it)' : ''}; ` +
                  `the ${waiting.length === 1 ? 'try' : `${waiting.length} tries`} that waited for the Allow ${waiting.length === 1 ? 'does' : 'do'} not count`)
                changed = true
              }
            }
          }
          if (b && ACTIVE.includes(c.stage)) {
            const ringing = c.attempts.some(a => a.result === 'ringing')
            const lastCallEnd = localInstant(shiftDate(c.arrival, -1), settings.windowEnd, off)
            const lastTry = c.attempts[c.attempts.length - 1]
            // A fresh Allow rings past the call window / last call day / try cap.
            const lateAllow = !ringing && !!lastTry?.waived && !!c.allowedAt &&
              now.getTime() - Date.parse(c.allowedAt) <= ALLOW_RING_FRESH_MS
            if (!ringing && !lateAllow && countedTries(c.attempts) >= settings.maxAttempts) {
              stopCalls(c, reasonFromAttempts(c), by); changed = true
            } else if (!ringing && !lateAllow && now >= lastCallEnd) {
              stopCalls(c, c.attempts.length ? reasonFromAttempts(c) : 'OUT_OF_TIME', by); changed = true
            } else if (settings.enabled && !ringing && out.called < MAX_CALLS_PER_TICK) {
              const h = localHour(off, now)
              const inWindow = lateAllow || (h >= settings.windowStart && h < settings.windowEnd - 0.25)
              // nextAttemptAt only holds back a retry after a failed placement
              // (30 min); the try times themselves come from the call times.
              const gapOk = (!c.nextAttemptAt || Date.parse(c.nextAttemptAt) <= now.getTime()) &&
                callSlotDue(c, settings, off, now.getTime())
              const due = daysBetween(todayLocal, c.arrival) <= settings.leadDays
              if (inWindow && gapOk && due && confirmedOf(c.ref) === false) {
                // Held: no call about an agenda TE has not confirmed. Logged once.
                const last = c.events[c.events.length - 1]
                if (last?.text !== CALL_HELD_TEXT) { addEvent(c, by, 'note', CALL_HELD_TEXT); changed = true }
              } else if (inWindow && gapOk && due) {
                const r = await placeAttempt(c, b, by)
                changed = true
                if (r.held) { /* confirmed state changed mid-tick — try again next tick */ }
                else if (r.reason) toFallback(c, r.reason, by)
                else {
                  if (r.ok) out.called++
                  c.nextAttemptAt = new Date(r.ok
                    ? nextCallSlot(now.getTime(), off, settings.callTimes)
                    : now.getTime() + 30 * 60_000).toISOString()
                  await observe(c, by) // pick up an instant "not approved"
                }
              }
            }
          }

          // WhatsApp reply reconfirm: the guest's YES closes it; anything else
          // or no answer by the deadline → Needs attention + alert mail.
          if (await checkWaReply(c, by, Date.now())) changed = true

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
          // Reconfirmed by the AI call → no final agenda; a short "tour
          // reconfirmed" email with the transcript, only if there is an email.
          if (mailOn && out.confirmMails < MAX_CONFIRM_MAILS_PER_TICK && confirmMailDue(c, Date.now())) {
            const r = await sendCallConfirmMail(c, settings, { by, wait: true })
            if (r) {
              changed = true
              if (r.ok) out.confirmMails++
              else if (!c.confirmMail?.skipped) out.errors.push(`${c.ref}: ${r.message}`)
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
    const summary = `opened ${out.opened} · observed ${out.observed} · called ${out.called} · fallback ${out.fallbacks}${out.confirmMails ? ` · ${out.confirmMails} call-confirm email(s)` : ''}${out.attention ? ` · ${out.attention} need attention` : ''}${out.healed ? ` · ${out.healed} fixed` : ''}${out.agendaBuilds ? ` · ${out.agendaBuilds} agenda build(s)` : ''}${out.errors.length ? ` · ${out.errors.length} error(s)` : ''}${settings.enabled ? '' : ' · auto OFF'}`
    await writeEngineState({ lastTickAt: new Date().toISOString(), lastSummary: summary, lockUntil: null }).catch(() => {})
  }
  return out
}

// ─── Manual actions ──────────────────────────────────────────────────────────

export type CaseAction =
  | { action: 'open' }
  | { action: 'call' }
  | { action: 'send_fallback'; note?: string | null; channels?: 'email' | 'whatsapp' | 'both' }
  | { action: 'retry' }
  | { action: 'mark_done'; method: DoneMethod; note?: string | null }
  | { action: 'pause' } | { action: 'resume' }
  | { action: 'exclude'; note?: string | null } | { action: 'include' }
  | { action: 'reset' }
  | { action: 'note'; text: string }
  | { action: 'test_send'; email?: string | null; phone?: string | null; note?: string | null }
  | { action: 'refresh' }
  | { action: 'recheck'; text?: string | null }
  | { action: 'send_confirm_mail'; testEmail?: string | null }

export class CaseActionError extends Error {}

export async function actOnCase(ref: string, act: CaseAction, by: string): Promise<{ case: ReconfirmCase | null; message: string }> {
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
      if (cc.stage === 'FALLBACK_PENDING' || cc.stage === 'FAILED' || cc.stage === 'AWAITING_REPLY') { cc.stage = 'CALLING'; cc.attention = null }
      const r = await placeAttempt(cc, b, by)
      if (r.reason) { toFallback(cc, r.reason, by); throw new CaseActionError(r.message) }
      if (!r.ok) throw new CaseActionError(r.message)
      // A desk "Call now" is a try; the next automatic one goes at the next call time.
      cc.nextAttemptAt = new Date(nextCallSlot(Date.now(), tzOffsetMin(b.operationCountry, ref), settings.callTimes)).toISOString()
      await observe(cc, by)
      message = `AI call placed — ${r.message}`
      break
    }
    case 'send_fallback':
    case 'retry': {
      const cc = await ensure()
      if (cc.stage === 'DONE') throw new CaseActionError('Already reconfirmed')
      // Retry = the channels that failed last time (both when nothing went yet).
      let ch: 'email' | 'whatsapp' | 'both' = act.action === 'send_fallback' ? (act.channels ?? 'both') : 'both'
      if (act.action === 'retry' && cc.fallback) {
        const emailFailed = !!cc.fallback.email && !cc.fallback.email.ok
        const waFailed = cc.fallback.whatsapp.some(w => !w.ok)
        ch = emailFailed && !waFailed ? 'email' : waFailed && !emailFailed ? 'whatsapp' : 'both'
      }
      const stageBefore = cc.stage
      const reasonBefore = cc.reason
      if (!cc.reason) cc.reason = cc.attempts.length ? reasonFromAttempts(cc) : 'MANUAL'
      if (cc.stage !== 'FALLBACK_PENDING') { cc.stage = 'FALLBACK_PENDING'; cc.nextAttemptAt = null }
      const r = await sendCaseFallback(cc, { ...settings, fallbackEmail: ch !== 'whatsapp', fallbackWhatsapp: ch !== 'email' }, { by, note: act.action === 'send_fallback' ? act.note : null, manual: ch !== 'both' })
      if (!r.ok) {
        // A one-channel send with nowhere to go changed nothing — put the case back.
        if (!cc.fallback || /^Nothing sent/.test(r.message)) { cc.stage = stageBefore; cc.reason = reasonBefore }
        await saveCase(cc)
        throw new CaseActionError(r.message)
      }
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
    case 'send_confirm_mail': {
      const cc = await ensure()
      if (cc.stage !== 'DONE' || cc.done?.method !== 'AI_CALL') throw new CaseActionError('Only for a tour reconfirmed by the AI call')
      const testEmail = act.testEmail?.trim() || null
      const r = await sendCallConfirmMail(cc, settings, { by, test: testEmail ? { email: testEmail } : undefined })
      if (!r || !r.ok) { await saveCase(cc); throw new CaseActionError(r?.message ?? 'Not sent') }
      message = r.message
      break
    }
    case 'refresh': {
      const cc = await ensure()
      await observe(cc, by)
      message = 'Refreshed from the call server'
      break
    }
    case 'recheck': {
      // After a contact / agenda fix on the page: log it, then move the case
      // in or out of Needs attention. Does not open a case on its own.
      const info = await reachOne(ref)
      if (!info) throw new CaseActionError('Booking not found')
      const blockers = blockersOf(info)
      const text = act.text?.trim()
      if (c && text) addEvent(c, by, 'fix', text)
      if (c) triage(c, info, by, settings.maxAttempts)
      const hard = blockers.filter(x => BLOCKER_META[x].severity === 'hard')
      message = hard.length
        ? `Still missing: ${hard.map(x => BLOCKER_META[x].label).join(' · ')}`
        : c?.stage === 'FALLBACK_PENDING'
          ? `All set — the final agenda can go to ${targetsText(info.contacts)}`
          : `Ready — reachable on ${targetsText(info.contacts)}`
      if (!c) return { case: null, message }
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
