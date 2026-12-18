/**
 * Guest automation — what happens once a guest WhatsApp number is assigned.
 *
 *   1. Ask permission    WhatsApp call-permission request to the guest (unless
 *                        they already allow calls from us).
 *   2. Register          Put the booking on AI calls (Traveller-Experience
 *                        `intake`, the booking page Register button's defaults).
 *   3. Remind            Not allowed yet? Up to two reminders, 24 h apart — a
 *                        fresh permission request, or, when Meta's request limit
 *                        is hit, a WhatsApp template text pointing the guest at
 *                        the earlier request.
 *   4. Settle            Allowed → done. Two reminders and another 24 h with no
 *                        answer → "no response" (shown on the booking; staff can
 *                        restart it).
 *
 * Every step contacts a real customer, so each is guarded:
 *   · per-booking switches (guest-auto-switches.ts) — calls OFF stops all of it
 *   · global switch `auto_guest_engage_on_assign_enabled = false` stops starts
 *   · booking not cancelled, trip not over, number valid with a country code
 *   · an AI-call service someone cancelled or completed is never revived,
 *     except one cancelled *with its number removed* (the panel's "cancel to
 *     re-register with a new number" path)
 *   · one journey per booking+number; saving the same number twice does nothing
 *   · reminders capped per sweep
 */
import { prisma } from '@/lib/prisma'
import { normalizePhone, teGet, tePatch, tePost } from '@/lib/te/te-api'
import { markApproved, recordApprovalRequest } from '@/lib/te/call-approvals'
import { deliverToGuest } from '@/lib/customer-whatsapp-automation'
import { normalisePhone } from '@/lib/whatsapp'
import { callsGoToAgent, pickCallDigits } from '@/lib/guest-route'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import { FLIGHT_ONLY_SKIP, isB2bFlightOnly } from '@/lib/b2b-flight-only'
import { isFlightBookingForCalls, FLIGHT_BOOKING_CALL_SKIP } from '@/lib/flight-booking-calls'
import {
  SETTING_ENGAGE_ON_ASSIGN, ENGAGE_PREFIX, getGuestAutoSwitches, writeGuestAutoSwitches, getEngageJourney,
  writeEngageJourney, openEngageJourneys,
  type GuestAutoKind, type GuestAutoSwitches, type GuestEngageJourney, type ApprovalStage,
} from '@/lib/guest-auto-switches'
import { DEFAULT_AI_CALL_TIME } from '@/lib/te/call-defaults'
import { ensureServiceCallPhone, registerOnAiCalls } from '@/lib/te/register'

const DAY_MS = 24 * 60 * 60 * 1000
export const MAX_REMINDERS = 2
const MAX_REMINDERS_PER_SWEEP = 15
/** How often an open journey re-asks Meta whether the guest has allowed calls. */
const LIVE_CHECK_EVERY_MS = 30 * 60 * 1000

/** Same plan the booking page's Register button sends by default. */
const DEFAULT_SCHEDULE = {
  mode: 'agenda',
  call_time: DEFAULT_AI_CALL_TIME,
  retry_gap_min: 15,
  reconfirm: { enabled: true, days_before: 5 },
  post_tour: { enabled: true, days_after: 3 },
}

const LIVE_CALL_STATES = new Set(['active', 'paused'])
const TAG_APPROVAL_REMINDER = '[CALL-APPROVAL-REMINDER]'

export interface EngageOutcome {
  status: 'started' | 'skipped' | 'already-running'
  reason?: string
  approval?: ApprovalStage
  registration?: GuestEngageJourney['registration']['state']
}

async function engageOnAssignEnabled(): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_ENGAGE_ON_ASSIGN } })
  return row?.value !== 'false'
}

const today = () => new Date().toISOString().slice(0, 10)

/** Ask the guest to allow calls, unless Meta says they already do. Never throws. */
async function askPermission(phone: string, name: string | null, bookingRef: string, actor: string): Promise<{ stage: ApprovalStage; detail?: string }> {
  try {
    const state = await teGet<{ allowed?: boolean | null }>('approval', { to: phone }).catch(() => null)
    if (state?.allowed === true) {
      await markApproved(phone, undefined, bookingRef).catch(() => {})
      return { stage: 'allowed' }
    }
    const res = await tePost<{ already_allowed?: boolean; rate_limited?: boolean; message?: string }>('approval', {
      to: phone, name: name || 'Valued Customer',
    })
    await recordApprovalRequest({ phone, bookingRef, actor, alreadyApproved: !!res.already_allowed }).catch(() => {})
    if (res.already_allowed) return { stage: 'allowed' }
    return res.rate_limited ? { stage: 'rate-limited', detail: res.message } : { stage: 'requested' }
  } catch (err) {
    return { stage: 'failed', detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) }
  }
}

/**
 * Start the journey for a booking's guest WhatsApp. Called after the number is
 * saved (booking PUT) and from the "Start now" button. `force` restarts a
 * finished or running journey for the same number.
 */
export async function autoEngageGuest(p: {
  bookingRef: string
  actor: string
  trigger: 'number-assigned' | 'manual' | 'calls-turned-on' | 'arrival-sweep'
  force?: boolean
  /** Only the booking page's own "Start now" button sets this: a deliberate
   *  staff start may still reach a flight booking. Everything else skips them. */
  allowFlightBooking?: boolean
}): Promise<EngageOutcome> {
  const skip = (reason: string): EngageOutcome => ({ status: 'skipped', reason })
  // Automatic starts (number saved, or the arrival catch-up sweep) obey the
  // global switch and the flight-only rule; staff-pressed starts do not.
  const automatic = p.trigger === 'number-assigned' || p.trigger === 'arrival-sweep'

  if (automatic && !(await engageOnAssignEnabled())) return skip('auto-engage on assign is switched off globally')
  const switches = await getGuestAutoSwitches(p.bookingRef)
  if (!switches.calls) return skip('AI calls are turned off for this booking')
  if (await isTestBookingForGuestMessages(p.bookingRef)) return skip('test booking — no WhatsApp to the guest')
  // Special B2B flight-only booking: never engaged automatically. Staff can
  // still start it by hand (Send Allow request / turning AI calls back on).
  if (automatic && await isB2bFlightOnly(p.bookingRef)) return skip(FLIGHT_ONLY_SKIP)
  // Any flight booking (manual Flight Only mark, B2B mark, B2C flight-only
  // store order): no call request goes out unless staff pressed Start on the
  // booking page itself (QA 18 Dec 2026).
  if (!p.allowFlightBooking && await isFlightBookingForCalls(p.bookingRef)) return skip(FLIGHT_BOOKING_CALL_SKIP)

  const b = await prisma.booking.findUnique({
    where: { bookingRef: p.bookingRef },
    select: {
      bookingRef: true, status: true, departureDate: true, contactWhatsapp: true,
      agentWhatsapp: true, agentPhone: true,
      passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
    },
  })
  if (!b) return skip('booking not found')
  if (b.status === 'CANCELLED' || b.status === 'PENDING_CANCELLATION') return skip('booking is cancelled')
  if (b.departureDate.toISOString().slice(0, 10) < today()) return skip('trip is over')

  // AI calls set to the agent (Agent Contact card) → ask / register the agent's number.
  const routed = await callsGoToAgent(b.bookingRef)
  const phone = pickCallDigits(b, routed)
  if (!phone) return skip(routed ? 'AI calls set to the agent, but the agent has no WhatsApp/phone with a country code' : 'no guest WhatsApp with a country code')

  const existing = await getEngageJourney(b.bookingRef)
  if (existing && existing.phone === phone && !p.force) {
    if (!existing.finished) return { status: 'already-running', approval: existing.approval.stage }
    if (existing.finished.outcome === 'allowed') return { status: 'already-running', approval: 'allowed' }
  }

  const name = b.passengers[0]?.name ?? null
  const now = new Date().toISOString()

  // 1. Permission first — the guest sees the Allow request before any call.
  const approval = await askPermission(phone, name, b.bookingRef, p.actor)

  // 2. Registration on the AI-call service.
  let registration: GuestEngageJourney['registration'] = { state: 'skipped', at: now }
  try {
    const svc = await prisma.tbl_te_service.findUnique({
      where: { booking_ref: b.bookingRef },
      select: { status: true, call_phone: true },
    })
    const revivable = svc?.status === 'cancelled' && !normalizePhone(svc.call_phone)
    if (svc && !revivable) {
      if (LIVE_CALL_STATES.has(svc.status)) await ensureServiceCallPhone(b.bookingRef, phone)
      registration = LIVE_CALL_STATES.has(svc.status)
        ? { state: 'existing', at: now, detail: `already on AI calls (${svc.status})` }
        : { state: 'skipped', at: now, detail: `service is ${svc.status} — left as staff set it` }
    } else {
      // Intake + one retry + make sure the call server dials THIS number.
      const reg = await registerOnAiCalls(b.bookingRef, phone, DEFAULT_SCHEDULE)
      if (revivable) await tePatch(`services/${encodeURIComponent(b.bookingRef)}/status`, { status: 'active' }).catch(() => {})
      registration = {
        state: 'registered', at: now,
        ...(reg.error || reg.phoneCheck !== 'ok'
          ? { detail: [reg.error && `intake error: ${reg.error.slice(0, 120)}`, reg.phoneCheck !== 'ok' && `call number ${reg.phoneCheck}`].filter(Boolean).join(' · ') }
          : {}),
      }
    }
  } catch (err) {
    registration = { state: 'failed', at: now, detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) }
  }

  await writeEngageJourney(b.bookingRef, {
    phone, startedAt: now, startedBy: p.actor, trigger: p.trigger,
    approval: {
      stage: approval.stage,
      requestedAt: approval.stage === 'requested' || approval.stage === 'rate-limited' ? now : null,
      allowedAt: approval.stage === 'allowed' ? now : null,
      lastCheckedAt: now,
      reminders: [],
      detail: approval.detail,
    },
    registration,
    ...(approval.stage === 'allowed' ? { finished: { outcome: 'allowed' as const, at: now } } : {}),
  })

  // The guest's extra WhatsApp numbers follow the main registration.
  if (registration.state === 'registered' || registration.state === 'existing') {
    await import('@/lib/guest-extra-numbers').then(m => m.syncExtraCallServices(b.bookingRef)).catch(() => {})
  }

  return { status: 'started', approval: approval.stage, registration: registration.state }
}

// ─── Arrival catch-up ────────────────────────────────────────────────────────

/**
 * The journey above only starts when staff SAVE a new number on the booking
 * page. A B2B booking whose guest WhatsApp came in with the booking itself
 * (Apple System / OneDrive / TC extraction) never had that save, so it was
 * never asked to allow calls nor registered for AI calls (VN41606, Dec 2026:
 * ~45 B2B arrivals in the next 14 days were in that state).
 *
 * This sweep starts the same journey for them as arrival nears:
 *   · B2B only — B2C orders have their own engage step (b2c-guest-engage.ts)
 *     that checks the number against the store, and is not bypassed here
 *   · trip starts today or within ENGAGE_LEAD_DAYS (not yet underway), not cancelled
 *   · the guest's own WhatsApp is on file
 *   · not yet known to the AI-call service at all (any tbl_te_service row,
 *     whatever its status, is staff's or TE's to manage) and no journey yet
 *   · guest-local daytime only, at most MAX_SWEEP_STARTS per run
 *   · every autoEngageGuest guard still applies (global switch, per-booking
 *     calls switch, test booking, flight-only, valid number with country code)
 *   · off with `auto_guest_engage_sweep_enabled = false`
 */
export const SETTING_ENGAGE_SWEEP = 'auto_guest_engage_sweep_enabled'
const ENGAGE_LEAD_DAYS = 10
const MAX_SWEEP_STARTS = 8
/** Bookings that skip (no valid number, calls off, test…) are re-checked each run; this bounds the work. */
const MAX_SWEEP_TRIES = 25
const SWEEP_HOURS = { from: 9, to: 20 }   // guest-local, [from, to)
const CANCELLED_STATUSES = ['CANCELLED', 'PENDING_CANCELLATION']
const B2C_AGENT_NAME = 'Aahaas B2C'

/** Minutes east of UTC for the guest's country (same rule as the reconfirmation desk). */
function guestOffsetMin(country: string | null, ref: string): number {
  if (country === 'VIETNAM' || /^VN/i.test(ref)) return 7 * 60
  if (country === 'SINGAPORE' || country === 'MALAYSIA' || country === 'SINGAPORE_MALAYSIA' || /^(SG|MY)/i.test(ref)) return 8 * 60
  return 330
}

export interface EngageSweepResult {
  candidates: number
  started: { bookingRef: string; approval?: ApprovalStage; registration?: string }[]
  skipped: { bookingRef: string; reason: string }[]
  waitingForDaytime: number
}

export async function runArrivalEngageSweep(opts: { dryRun?: boolean } = {}): Promise<EngageSweepResult> {
  const out: EngageSweepResult = { candidates: 0, started: [], skipped: [], waitingForDaytime: 0 }
  const sweepRow = await prisma.systemSetting.findUnique({ where: { key: SETTING_ENGAGE_SWEEP } })
  if (sweepRow?.value === 'false' || !(await engageOnAssignEnabled())) return out

  const now = new Date()
  const todayUtc = new Date(`${today()}T00:00:00.000Z`)
  const horizon = new Date(todayUtc.getTime() + (ENGAGE_LEAD_DAYS + 1) * DAY_MS)
  const due = await prisma.booking.findMany({
    where: {
      // Trips not started yet: a guest already mid-tour is left to staff.
      arrivalDate: { gte: todayUtc, lt: horizon },
      status: { notIn: CANCELLED_STATUSES as never[] },
      cancelledAt: null,
      // `agent <> X` alone would drop NULL agents (B2B bookings with no agent name).
      OR: [{ agent: null }, { agent: { not: B2C_AGENT_NAME } }],
      // The guest's own WhatsApp. Calls routed to the agent start when staff
      // set that route (guest-route-sync.ts), not here.
      AND: [{ contactWhatsapp: { not: null } }, { NOT: { contactWhatsapp: '' } }],
    },
    select: { bookingRef: true, operationCountry: true },
    orderBy: { arrivalDate: 'asc' },
  })
  if (due.length === 0) return out

  const refs = due.map(b => b.bookingRef)
  const [services, journeys] = await Promise.all([
    prisma.tbl_te_service.findMany({ where: { booking_ref: { in: refs } }, select: { booking_ref: true } }),
    prisma.systemSetting.findMany({ where: { key: { in: refs.map(r => ENGAGE_PREFIX + r.trim().toUpperCase()) } }, select: { key: true } }),
  ])
  const known = new Set([
    ...services.map(s => s.booking_ref.toUpperCase()),
    ...journeys.map(j => j.key.slice(ENGAGE_PREFIX.length)),
  ])

  let tries = 0
  for (const b of due) {
    if (known.has(b.bookingRef.trim().toUpperCase())) continue
    out.candidates++
    const local = new Date(now.getTime() + guestOffsetMin(b.operationCountry, b.bookingRef) * 60_000).getUTCHours()
    if (local < SWEEP_HOURS.from || local >= SWEEP_HOURS.to) { out.waitingForDaytime++; continue }
    if (opts.dryRun || out.started.length >= MAX_SWEEP_STARTS || tries >= MAX_SWEEP_TRIES) continue
    tries++

    const r = await autoEngageGuest({ bookingRef: b.bookingRef, actor: 'auto (arrival catch-up)', trigger: 'arrival-sweep' })
      .catch((err): EngageOutcome => ({ status: 'skipped', reason: err instanceof Error ? err.message : String(err) }))
    if (r.status === 'started') out.started.push({ bookingRef: b.bookingRef, approval: r.approval, registration: r.registration })
    else if (r.status === 'skipped') out.skipped.push({ bookingRef: b.bookingRef, reason: r.reason ?? 'skipped' })
  }
  if (out.started.length) {
    console.log(`[GuestEngageSweep] started ${out.started.length}: ${out.started.map(s => `${s.bookingRef}(${s.approval}/${s.registration})`).join(', ')}`)
  }
  return out
}

// ─── Reminders ───────────────────────────────────────────────────────────────

function reminderText(name: string | null, bookingRef: string, n: number): string {
  const hi = name ? `Hi ${name.split(' ')[0]}` : 'Hello'
  return n === 1
    ? `${hi} 👋 We sent you a request to allow WhatsApp calls for your trip (${bookingRef}). ` +
      `Please tap *Allow* on that message so our travel assistant can call you with your daily plan and quick checks during the trip. 🙏`
    : `${hi}, a gentle last reminder 🙂 Please tap *Allow* on our WhatsApp call request for trip ${bookingRef} — ` +
      `it lets us reach you quickly if anything changes on the day. Thank you!`
}

export interface ReminderSweepResult { checked: number; allowed: number; reminded: number; closed: number; errors: string[] }

/**
 * Scheduler sweep (every 5 min tick). Cheap when nothing is due: open journeys
 * only, a Meta permission lookup at most every 30 min per journey, and at most
 * MAX_REMINDERS_PER_SWEEP sends per run.
 */
export async function runGuestApprovalReminders(): Promise<ReminderSweepResult> {
  const out: ReminderSweepResult = { checked: 0, allowed: 0, reminded: 0, closed: 0, errors: [] }
  const open = await openEngageJourneys()
  if (open.length === 0) return out

  let sends = 0
  for (const { bookingRef, journey: j } of open) {
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const close = async (outcome: 'allowed' | 'no-response' | 'stopped', detail?: string) => {
      j.finished = { outcome, at: nowIso, detail }
      await writeEngageJourney(bookingRef, j)
      if (outcome === 'allowed') out.allowed++; else out.closed++
    }
    try {
      out.checked++
      const b = await prisma.booking.findUnique({
        where: { bookingRef },
        select: {
          status: true, departureDate: true, contactWhatsapp: true,
          agentWhatsapp: true, agentPhone: true,
          passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
        },
      })
      if (!b || b.status === 'CANCELLED' || b.status === 'PENDING_CANCELLATION') { await close('stopped', 'booking cancelled'); continue }
      if (b.departureDate.toISOString().slice(0, 10) < today()) { await close('stopped', 'trip is over'); continue }
      if (pickCallDigits(b, await callsGoToAgent(bookingRef)) !== j.phone) { await close('stopped', 'call number changed'); continue }
      if ((await getGuestAutoSwitches(bookingRef)).calls === false) { await close('stopped', 'AI calls turned off'); continue }
      if (j.approval.stage === 'failed' && !j.approval.requestedAt) { await close('stopped', 'approval request could not be sent'); continue }
      // Test booking: no reminders while marked (left open, so releasing the mark resumes them).
      if (await isTestBookingForGuestMessages(bookingRef)) continue

      // Has the guest tapped Allow since?
      const lastCheck = j.approval.lastCheckedAt ? Date.parse(j.approval.lastCheckedAt) : 0
      const lastReminder = j.approval.reminders[j.approval.reminders.length - 1]
      const lastSend = Date.parse(lastReminder?.at ?? j.approval.requestedAt ?? j.startedAt)
      const due = nowMs - lastSend >= DAY_MS
      if (due || nowMs - lastCheck >= LIVE_CHECK_EVERY_MS) {
        const live = await teGet<{ allowed?: boolean | null }>('approval', { to: j.phone }).catch(() => null)
        j.approval.lastCheckedAt = nowIso
        if (live?.allowed === true) {
          j.approval.stage = 'allowed'
          j.approval.allowedAt = nowIso
          await markApproved(j.phone, nowIso, bookingRef).catch(() => {})
          await close('allowed')
          continue
        }
        if (!due) { await writeEngageJourney(bookingRef, j); continue }
      } else continue

      // Due: remind, or give up after the last reminder had its 24 h.
      if (j.approval.reminders.length >= MAX_REMINDERS) { await close('no-response', `no Allow after ${MAX_REMINDERS} reminders`); continue }
      if (sends >= MAX_REMINDERS_PER_SWEEP) { await writeEngageJourney(bookingRef, j); continue }
      sends++

      const n = j.approval.reminders.length + 1
      const name = b.passengers[0]?.name ?? null
      // A fresh permission request carries its own Allow button — best. Meta
      // limits how often one can go out; then a template text points at the old one.
      let reminder: GuestEngageJourney['approval']['reminders'][number]
      const ask = await askPermission(j.phone, name, bookingRef, 'auto-reminder')
      if (ask.stage === 'allowed') {
        j.approval.stage = 'allowed'; j.approval.allowedAt = nowIso
        await close('allowed'); continue
      }
      if (ask.stage === 'requested') {
        reminder = { at: nowIso, via: 'approval-request', ok: true }
      } else {
        const text = reminderText(name, bookingRef, n)
        const sent = await deliverToGuest({ phone: j.phone, text, guestName: name, bookingRef, tag: TAG_APPROVAL_REMINDER })
        if (sent.ok) {
          await prisma.whatsAppMessage.create({
            data: {
              bookingRef, phone: normalisePhone(j.phone), direction: 'outbound', body: text,
              waMessageId: sent.waMessageId, status: 'sent', senderName: `${TAG_APPROVAL_REMINDER} ${name ?? 'Guest'}`,
            },
          }).catch(() => {})
        }
        reminder = { at: nowIso, via: 'template-text', ok: sent.ok, detail: sent.ok ? undefined : sent.reason }
      }
      j.approval.reminders.push(reminder)
      await writeEngageJourney(bookingRef, j)
      if (reminder.ok) out.reminded++
      else out.errors.push(`${bookingRef}: reminder ${n} failed${reminder.detail ? ` — ${reminder.detail}` : ''}`)
    } catch (err) {
      out.errors.push(`${bookingRef}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (out.reminded || out.allowed || out.closed || out.errors.length) {
    console.log(`[GuestApproval] checked ${out.checked} · allowed ${out.allowed} · reminded ${out.reminded} · closed ${out.closed} · errors ${out.errors.length}`)
  }
  return out
}

// ─── Switches with side effects ──────────────────────────────────────────────

/**
 * Flip a guest automation. OFF must already be OTP-verified by the caller.
 *   calls OFF → AI-call service paused, any running approval journey stopped
 *   calls ON  → a service we paused is resumed; with none, the journey starts
 *   messages  → state only; the sweeps read it (liveBookingWhere etc.)
 *   emails    → state only; guest-email-automation.ts reads it
 */
export async function setGuestAutomation(p: {
  bookingRef: string; kind: GuestAutoKind; on: boolean; actor: string; reason?: string | null
}): Promise<{ switches: GuestAutoSwitches; note?: string }> {
  const prev = await getGuestAutoSwitches(p.bookingRef)
  const next: GuestAutoSwitches = {
    ...prev, [p.kind]: p.on,
    changedBy: p.actor, changedAt: new Date().toISOString(), reason: p.reason?.trim() || null,
  }
  await writeGuestAutoSwitches(p.bookingRef, next)
  if (p.kind !== 'calls' || prev[p.kind] === p.on) return { switches: next }

  let note: string | undefined
  const svc = await prisma.tbl_te_service.findUnique({ where: { booking_ref: p.bookingRef }, select: { status: true } }).catch(() => null)
  if (!p.on) {
    if (svc?.status === 'active') {
      // TE answers 200 with { service: null } when it rejects a status, so only
      // its echoed status proves the pause (an older TE ignored 'paused').
      await tePatch<{ service?: { status?: string } | null }>(`services/${encodeURIComponent(p.bookingRef)}/status`, { status: 'paused' })
        .then((r) => { note = r?.service?.status === 'paused' ? 'AI-call service paused' : 'could not pause the AI-call service: TE did not accept "paused"' })
        .catch(err => { note = `could not pause the AI-call service: ${err instanceof Error ? err.message : err}` })
    }
    const j = await getEngageJourney(p.bookingRef)
    if (j && !j.finished) {
      j.finished = { outcome: 'stopped', at: new Date().toISOString(), detail: 'AI calls turned off' }
      await writeEngageJourney(p.bookingRef, j)
    }
  } else if (svc?.status === 'paused') {
    await tePatch(`services/${encodeURIComponent(p.bookingRef)}/status`, { status: 'active' })
      .then(() => { note = 'AI-call service resumed' })
      .catch(err => { note = `could not resume the AI-call service: ${err instanceof Error ? err.message : err}` })
  } else if (!svc) {
    const r = await autoEngageGuest({ bookingRef: p.bookingRef, actor: p.actor, trigger: 'calls-turned-on' })
    note = r.status === 'started' ? 'approval request sent and AI calls registered' : r.reason
  }
  // The guest's extra WhatsApp numbers are paused / resumed with the main number.
  await import('@/lib/guest-extra-numbers').then(m => m.syncExtraCallServices(p.bookingRef)).catch(() => {})
  return { switches: next, note }
}
