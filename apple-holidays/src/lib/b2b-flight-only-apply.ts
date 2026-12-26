/**
 * Special B2B flight-only bookings — turning the guest automations off.
 *
 * Detection and the mark live in `b2b-flight-only.ts`. This module acts on it:
 * the first time a B2C booking is found to be flight-only, all three Guest
 * Autopilot switches are turned OFF through the same `setGuestAutomation` the booking
 * page uses, so:
 *   · messages OFF → daily plans, feedback, portal/ticket WhatsApp and every
 *                    sweep skip it (liveBookingWhere / isGuestAutoOff)
 *   · calls OFF    → an active AI-call service is paused and any running
 *                    Allow-request reminders are stopped
 *   · emails OFF   → no email copy of the daily plan, feedback, trip page or tickets
 * The panel then shows "Turned off by auto (B2B flight-only)". Each booking is
 * handled once (the mark), so a switch staff turn back on stays on.
 *
 * Kept apart from b2b-flight-only.ts because guest-automation.ts pulls in the
 * WhatsApp senders, which read the mark — importing it there would be a cycle.
 */
import { prisma } from '@/lib/prisma'
import { B2C_AGENT_NAME } from '@/lib/booking-source'
import { setGuestAutomation } from '@/lib/guest-automation'
import { getGuestAutoSwitches } from '@/lib/guest-auto-switches'
import { tePatch } from '@/lib/te/te-api'
import {
  FLIGHT_ONLY_ACTOR, FLIGHT_ONLY_REASON, detectFlightOnly, getFlightOnlyMarks, writeFlightOnlyMark,
  type FlightOnlyMark,
} from '@/lib/b2b-flight-only'

export interface FlightOnlyMarkResult {
  /** Refs that are flight-only (already marked or found now). Upper-cased. */
  flightOnly: string[]
  /** Refs that could not be checked (store unreadable). Upper-cased. */
  unknown: string[]
  /** Found flight-only in this call (switched off unless a preview). */
  newlyMarked: { bookingRef: string; notes: string[] }[]
  /** Checked now and found NOT flight-only. */
  newlyCleared: string[]
  error?: string
}

/**
 * Classify these B2C refs and, with `apply`, mark them and switch the guest
 * automations off for the flight-only ones. Refs already marked are answered
 * from the mark and never touched again. Never throws: a store failure leaves
 * the unchecked refs in `unknown`, which callers treat as "do not engage yet".
 */
export async function markB2bFlightOnly(refs: string[], opts: { apply: boolean }): Promise<FlightOnlyMarkResult> {
  const out: FlightOnlyMarkResult = { flightOnly: [], unknown: [], newlyMarked: [], newlyCleared: [] }
  const keys = Array.from(new Set(refs.map((r) => r.trim().toUpperCase()).filter(Boolean)))
  if (keys.length === 0) return out

  let marks
  try {
    marks = await getFlightOnlyMarks(keys)
  } catch (err) {
    out.unknown = keys
    out.error = `flight-only marks unreadable: ${err instanceof Error ? err.message : String(err)}`
    return out
  }
  for (const [ref, m] of Array.from(marks.entries())) if (m.flightOnly) out.flightOnly.push(ref)

  const todo = keys.filter((k) => !marks.has(k))
  if (todo.length === 0) return out

  let facts
  try {
    facts = await detectFlightOnly(todo)
  } catch (err) {
    out.unknown.push(...todo)
    out.error = `B2B flight check failed: ${err instanceof Error ? err.message : String(err)}`
    return out
  }

  for (const ref of todo) {
    const fact = facts.get(ref)
    if (!fact) continue // not a store order id — nothing to decide
    const now = new Date().toISOString()
    if (!fact.flightOnly) {
      if (opts.apply) await writeFlightOnlyMark(ref, { ...fact, checkedAt: now }).catch(() => {})
      out.newlyCleared.push(ref)
      continue
    }
    out.flightOnly.push(ref)
    if (!opts.apply) { out.newlyMarked.push({ bookingRef: ref, notes: [] }); continue }
    try {
      const notes: string[] = []
      for (const kind of ['messages', 'calls', 'emails'] as const) {
        const r = await setGuestAutomation({ bookingRef: ref, kind, on: false, actor: FLIGHT_ONLY_ACTOR, reason: FLIGHT_ONLY_REASON })
        if (r.note) notes.push(r.note)
      }
      // Mark last: if switching failed, the next run tries again.
      const at = new Date().toISOString()
      await writeFlightOnlyMark(ref, { ...fact, checkedAt: now, switchedOff: { at, notes }, emailsOffAt: at })
      out.newlyMarked.push({ bookingRef: ref, notes })
    } catch (err) {
      out.error = `${ref}: could not switch off guest automation: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  return out
}

// ─── Keep their AI calls paused ──────────────────────────────────────────────

const MAX_PAUSES_PER_SWEEP = 150

/**
 * Flight-only bookings whose Auto AI calls switch is OFF but whose AI-call
 * service is still `active` get the pause sent again. Before the TE service
 * accepted 'paused' it answered 200 and changed nothing, so the first sweep's
 * pauses (2026-11-30) never took effect. Bookings staff switched back ON are
 * left alone. Idempotent; never throws.
 */
async function enforcePausedCalls(marks: Map<string, FlightOnlyMark>): Promise<{ paused: number; failed: number }> {
  const out = { paused: 0, failed: 0 }
  try {
    const refs = Array.from(marks.entries()).filter(([, m]) => m.flightOnly).map(([ref]) => ref)
    if (refs.length === 0) return out
    const active = await prisma.tbl_te_service.findMany({
      where: { booking_ref: { in: refs }, status: 'active' },
      select: { booking_ref: true },
    })
    for (const { booking_ref: ref } of active.slice(0, MAX_PAUSES_PER_SWEEP)) {
      if ((await getGuestAutoSwitches(ref)).calls) continue // staff turned calls back on
      const res = await tePatch<{ service?: { status?: string } | null }>(
        `services/${encodeURIComponent(ref)}/status`, { status: 'paused' },
      ).catch(() => null)
      if (res?.service?.status === 'paused') out.paused++
      else out.failed++
    }
  } catch (err) {
    console.error('[B2bFlightOnly] pause enforcement failed:', err instanceof Error ? err.message : err)
  }
  return out
}

// ─── Guest email, for bookings marked before it was part of the rule ─────────

const MAX_EMAIL_OFF_PER_SWEEP = 400

/**
 * Turn Guest email OFF once on flight-only bookings marked before email was
 * covered. A booking whose switches staff changed by hand is left as they set
 * it. Either way the mark gets `emailsOffAt`, so a switch staff turn back on
 * later stays on. Never throws; a booking that fails is tried again next sweep.
 */
async function switchOffOlderEmails(marks: Map<string, FlightOnlyMark>): Promise<{ off: number; kept: number; failed: number }> {
  const out = { off: 0, kept: 0, failed: 0 }
  const todo = Array.from(marks.entries()).filter(([, m]) => m.flightOnly && !m.emailsOffAt).slice(0, MAX_EMAIL_OFF_PER_SWEEP)
  for (const [ref, mark] of todo) {
    try {
      const cur = await getGuestAutoSwitches(ref)
      const byStaff = !!cur.changedBy && cur.changedBy !== FLIGHT_ONLY_ACTOR
      if (cur.emails && !byStaff) {
        await setGuestAutomation({ bookingRef: ref, kind: 'emails', on: false, actor: FLIGHT_ONLY_ACTOR, reason: FLIGHT_ONLY_REASON })
        out.off++
      } else out.kept++
      await writeFlightOnlyMark(ref, { ...mark, emailsOffAt: new Date().toISOString() })
    } catch {
      out.failed++
    }
  }
  return out
}

// ─── Backfill sweep ──────────────────────────────────────────────────────────

const SWEEP_EVERY_MS = 30 * 60 * 1000
const SWEEP_LIMIT = 300
let lastSweepAt = 0
let sweeping = false

/**
 * Upcoming B2C bookings imported before this check existed (or missed by it):
 * classify the unmarked ones and switch the flight-only ones off. Runs at most
 * every 30 min per process, {@link SWEEP_LIMIT} bookings at a time. Never throws.
 */
export async function sweepB2bFlightOnly(opts: { apply: boolean; force?: boolean }): Promise<FlightOnlyMarkResult | null> {
  if (sweeping) return null
  if (!opts.force && Date.now() - lastSweepAt < SWEEP_EVERY_MS) return null
  sweeping = true
  try {
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
    const [bookings, marks] = await Promise.all([
      prisma.booking.findMany({
        where: { agent: B2C_AGENT_NAME, departureDate: { gte: today } },
        select: { bookingRef: true },
        orderBy: { departureDate: 'asc' },
      }),
      getFlightOnlyMarks(),
    ])
    const todo = bookings.map((b) => b.bookingRef.trim().toUpperCase()).filter((r) => !marks.has(r)).slice(0, SWEEP_LIMIT)
    const r = await markB2bFlightOnly(todo, { apply: opts.apply })
    if (opts.apply) {
      const e = await switchOffOlderEmails(marks)
      if (e.off || e.failed) console.log(`[B2bFlightOnly] guest email turned off ${e.off} · left as staff set it ${e.kept} · failed ${e.failed}`)
      const p = await enforcePausedCalls(marks)
      if (p.paused || p.failed) console.log(`[B2bFlightOnly] AI-call services paused ${p.paused} · not accepted ${p.failed}`)
    }
    if (opts.apply && !r.error) lastSweepAt = Date.now()
    if (r.newlyMarked.length || r.error) {
      console.log(`[B2bFlightOnly] checked ${todo.length} · flight-only ${r.newlyMarked.length}` +
        (r.newlyMarked.length ? ` (${r.newlyMarked.map((m) => m.bookingRef).join(', ')})` : '') +
        (r.error ? ` · ${r.error}` : ''))
    }
    return r
  } catch (err) {
    console.error('[B2bFlightOnly] sweep failed:', err instanceof Error ? err.message : err)
    return null
  } finally {
    sweeping = false
  }
}
