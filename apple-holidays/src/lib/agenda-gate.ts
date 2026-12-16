/**
 * Agenda Gate — guest contact only after Travel Experience confirms the agenda.
 *
 * One Settings card (Settings → "Guest contact only after agenda confirmed")
 * that says, per channel, whether the guest may be contacted before TE slides
 * "Confirm agenda" (the seal in lib/agenda-confirm.ts):
 *
 *   Confirmed agenda PDF (WhatsApp + email, D-3)   always gated — lib/agenda-release
 *   Reconfirmation AI calls + final-agenda mail    reconfirm_settings.requireConfirmedAgenda
 *   Daily trip plan WhatsApp                      dailyWhatsapp   (this file)
 *   Daily trip plan email copy                    dailyEmail      (this file)
 *   AI calls from the call server (on-tour, and   tourCalls       (this file) — the
 *     its own reconfirm / after-tour plan)                         booking's TE service is
 *                                                                  paused until the seal
 *
 * `fromArrival`: the gate only applies to trips arriving on/after this date, so
 * guests already on tour when a switch is turned on are not cut off mid-trip.
 * Set to today the first time a switch is turned on; editable.
 *
 * MASTER — Reconfirmation settings → "Only after TE confirms the agenda"
 * (reconfirm_settings.requireConfirmedAgenda). When it is ON, the whole Guest
 * Autopilot of a booking waits for the seal, whatever the switches here say:
 * every call-server AI call, the daily trip plan (WhatsApp + email) and the
 * D-3 "Ready to travel?" trip-page message. `getEffectiveGate()` is what the
 * senders read. Not gated on purpose: the trip-page Welcome (about the
 * booking, not the agenda), the "Allow calls" request + its reminders (needed
 * so calls can ring once confirmed) and the departure-day feedback invite.
 *
 * Storage: system_settings only — `agenda_gate_settings` and, per booking we
 * paused, `agenda_gate_call:<REF>`. No table, no SQL. Every switch is OFF by
 * default, so with nothing saved behaviour is exactly as before.
 */
import { prisma } from '@/lib/prisma'
import { SEAL_KEY_PREFIX } from '@/lib/agenda-confirm'
import { getGuestAutoSwitches } from '@/lib/guest-auto-switches'
import { logBookingEvent } from '@/lib/booking-logs'
import { tePatch } from '@/lib/te/te-api'
import { getSettings as getReconfirmSettings } from '@/lib/reconfirmation/store'

export const GATE_SETTINGS_KEY = 'agenda_gate_settings'
export const GATE_CALL_PREFIX = 'agenda_gate_call:'
const GATE_ENGINE_KEY = 'agenda_gate_engine'

export interface AgendaGateSettings {
  dailyWhatsapp: boolean
  dailyEmail: boolean
  tourCalls: boolean
  /** YYYY-MM-DD — only trips arriving on/after this date are gated. Null = all. */
  fromArrival: string | null
  updatedAt?: string | null
  updatedBy?: string | null
}

export const DEFAULT_GATE_SETTINGS: AgendaGateSettings = {
  dailyWhatsapp: false, dailyEmail: false, tourCalls: false, fromArrival: null,
}

/** The reason text the daily-plan sweep reports when it holds a send. */
export const GATE_HELD_REASON = 'Held — the agenda is not confirmed by Travel Experience yet'

const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10)
const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

function parse<T>(v: string | null | undefined): T | null {
  if (!v) return null
  try { return JSON.parse(v) as T } catch { return null }
}

export async function getAgendaGate(): Promise<AgendaGateSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: GATE_SETTINGS_KEY } }).catch(() => null)
  const r = parse<Partial<AgendaGateSettings>>(row?.value) ?? {}
  return {
    dailyWhatsapp: r.dailyWhatsapp === true,
    dailyEmail: r.dailyEmail === true,
    tourCalls: r.tourCalls === true,
    fromArrival: isYmd(r.fromArrival) ? r.fromArrival : null,
    updatedAt: r.updatedAt ?? null,
    updatedBy: r.updatedBy ?? null,
  }
}

export async function saveAgendaGate(patch: Partial<AgendaGateSettings>, by: string): Promise<AgendaGateSettings> {
  const prev = await getAgendaGate()
  const next: AgendaGateSettings = {
    dailyWhatsapp: typeof patch.dailyWhatsapp === 'boolean' ? patch.dailyWhatsapp : prev.dailyWhatsapp,
    dailyEmail: typeof patch.dailyEmail === 'boolean' ? patch.dailyEmail : prev.dailyEmail,
    tourCalls: typeof patch.tourCalls === 'boolean' ? patch.tourCalls : prev.tourCalls,
    fromArrival: patch.fromArrival === null ? null : isYmd(patch.fromArrival) ? patch.fromArrival : prev.fromArrival,
    updatedAt: new Date().toISOString(),
    updatedBy: by,
  }
  // First switch turned on with no start date → from today, so trips already
  // running keep their messages and calls.
  const anyOn = next.dailyWhatsapp || next.dailyEmail || next.tourCalls
  if (anyOn && !next.fromArrival && patch.fromArrival !== null) next.fromArrival = ymd(new Date())
  const value = JSON.stringify(next)
  await prisma.systemSetting.upsert({ where: { key: GATE_SETTINGS_KEY }, update: { value }, create: { key: GATE_SETTINGS_KEY, value } })
  return next
}

export interface EffectiveGate extends AgendaGateSettings {
  /** D-3 "Ready to travel?" trip-page WhatsApp/email — only gated by the master switch. */
  tripPageReminder: boolean
  /** Reconfirmation → "Only after TE confirms the agenda" is ON (it forces every channel on). */
  master: boolean
}

/**
 * What the senders obey: this card's own switches, each forced ON while the
 * Reconfirmation master switch is ON. With the master on and no start date
 * saved, only trips not yet arrived are gated, so guests already on tour are
 * never cut off.
 */
export async function getEffectiveGate(): Promise<EffectiveGate> {
  const [g, rc] = await Promise.all([getAgendaGate(), getReconfirmSettings()])
  const master = rc.requireConfirmedAgenda === true
  return {
    ...g,
    dailyWhatsapp: g.dailyWhatsapp || master,
    dailyEmail: g.dailyEmail || master,
    tourCalls: g.tourCalls || master,
    tripPageReminder: master,
    fromArrival: g.fromArrival ?? (master ? ymd(new Date()) : null),
    master,
  }
}

/** The master switch was just turned on: pin the start date to today if none is set. */
export async function pinGateStartIfUnset(by: string): Promise<void> {
  const g = await getAgendaGate()
  if (!g.fromArrival) await saveAgendaGate({ fromArrival: ymd(new Date()) }, by)
}

const inScope = (arrival: Date | string | null | undefined, g: AgendaGateSettings) =>
  !g.fromArrival || (!!arrival && ymd(arrival) >= g.fromArrival)

/**
 * Seal state read strictly: throws on a DB error (callers must not treat a
 * failed read as "not confirmed" and pause or hold everything).
 */
async function sealedStrict(refs: string[]): Promise<Set<string>> {
  const keys = Array.from(new Set(refs.filter(Boolean).map(r => `${SEAL_KEY_PREFIX}${r.trim().toUpperCase()}`)))
  if (!keys.length) return new Set()
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } })
  return new Set(rows
    .filter(r => parse<{ sealed?: boolean }>(r.value)?.sealed === true)
    .map(r => r.key.slice(SEAL_KEY_PREFIX.length)))
}

/**
 * Daily trip plan: which automatic channels must wait for the seal.
 * Fail-open on a read error (the plan goes, as it did before this gate).
 */
export async function dailyPlanHeld(bookingRef: string, arrival: Date | string | null | undefined): Promise<{ whatsapp: boolean; email: boolean }> {
  try {
    const g = await getEffectiveGate()
    if ((!g.dailyWhatsapp && !g.dailyEmail) || !inScope(arrival, g)) return { whatsapp: false, email: false }
    const sealed = (await sealedStrict([bookingRef])).has(bookingRef.trim().toUpperCase())
    if (sealed) return { whatsapp: false, email: false }
    return { whatsapp: g.dailyWhatsapp, email: g.dailyEmail }
  } catch (err) {
    console.warn('[agenda-gate] daily plan check failed (sending as before):', err instanceof Error ? err.message : err)
    return { whatsapp: false, email: false }
  }
}

/**
 * D-3 "Ready to travel?" trip-page message (WhatsApp + email copy): held while
 * the master switch is ON and the agenda is not confirmed. Fail-open like the
 * daily plan.
 */
export async function tripPageReminderHeld(bookingRef: string, arrival: Date | string | null | undefined): Promise<boolean> {
  try {
    const g = await getEffectiveGate()
    if (!g.tripPageReminder || !inScope(arrival, g)) return false
    return !(await sealedStrict([bookingRef])).has(bookingRef.trim().toUpperCase())
  } catch (err) {
    console.warn('[agenda-gate] trip-page reminder check failed (sending as before):', err instanceof Error ? err.message : err)
    return false
  }
}

/** Refs (upper-case) that have a TE seal — for sweeps that pick up held bookings once confirmed. */
export async function sealedRefs(refs: string[]): Promise<Set<string>> {
  return sealedStrict(refs).catch(() => new Set<string>())
}

// ─── Call server: pause until confirmed ──────────────────────────────────────

interface CallMark { pausedAt: string; by: string }

const MAX_CHANGES_PER_TICK = 20
/** Trips this many days out are covered — the call server's reconfirm plan rings from D-5. */
const AHEAD_DAYS = 10
const CANCELLED = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']

async function setServiceStatus(ref: string, status: 'paused' | 'active'): Promise<boolean> {
  // TE answers 200 with { service: null } when it rejects a status — only the echo proves it.
  const r = await tePatch<{ service?: { status?: string } | null }>(`services/${encodeURIComponent(ref)}/status`, { status })
  const ok = r?.service?.status === status
  if (ok) await import('@/lib/guest-extra-numbers').then(m => m.syncExtraCallServices(ref)).catch(() => {})
  return ok
}

async function resumeOne(ref: string, why: string): Promise<'resumed' | 'kept' | 'failed'> {
  const markKey = GATE_CALL_PREFIX + ref.trim().toUpperCase()
  const svc = await prisma.tbl_te_service.findUnique({ where: { booking_ref: ref }, select: { status: true } }).catch(() => null)
  // Staff turned AI calls off for this booking meanwhile → it stays paused, but it is no longer ours.
  const callsOn = (await getGuestAutoSwitches(ref)).calls
  if (svc?.status === 'paused' && callsOn) {
    const ok = await setServiceStatus(ref, 'active').catch(() => false)
    if (!ok) return 'failed'
  }
  await prisma.systemSetting.deleteMany({ where: { key: markKey } })
  await logBookingEvent({
    bookingRef: ref, section: 'agenda', action: 'gate_calls_resumed', source: 'system', status: 'ok',
    summary: `AI calls resumed — ${why}`,
  }).catch(() => {})
  return svc?.status === 'paused' && callsOn ? 'resumed' : 'kept'
}

export interface CallGateTick { enabled: boolean; checked: number; paused: number; resumed: number; failed: number; errors: string[]; skipped?: string }

let busy = false

/**
 * Every 10 min. Gate ON: an in-scope upcoming / running trip whose agenda is not
 * confirmed has its AI-call service paused (and remembered); once confirmed, the
 * services we paused are resumed. Gate OFF: everything we paused is resumed.
 * A service staff paused themselves is never touched.
 */
export async function runAgendaCallGate(): Promise<CallGateTick> {
  const g = await getEffectiveGate()
  const out: CallGateTick = { enabled: g.tourCalls, checked: 0, paused: 0, resumed: 0, failed: 0, errors: [] }
  if (busy) return { ...out, skipped: 'a tick is already running' }
  busy = true
  try {
    const marks = await prisma.systemSetting.findMany({ where: { key: { startsWith: GATE_CALL_PREFIX } }, select: { key: true } })
    const ours = new Set(marks.map(m => m.key.slice(GATE_CALL_PREFIX.length)))
    let changes = 0

    if (!g.tourCalls) {
      for (const ref of Array.from(ours)) {
        if (changes >= MAX_CHANGES_PER_TICK) break
        changes++
        const r = await resumeOne(ref, 'the "calls only after agenda confirmed" switch was turned off').catch(e => { out.errors.push(`${ref}: ${e instanceof Error ? e.message : e}`); return 'failed' as const })
        if (r === 'resumed') out.resumed++
        else if (r === 'failed') out.failed++
      }
      return out
    }

    const today = ymd(new Date())
    const ahead = ymd(new Date(Date.now() + AHEAD_DAYS * 86_400_000))
    const from = g.fromArrival && g.fromArrival > '1970-01-01' ? g.fromArrival : '1970-01-01'
    const bookings = await prisma.booking.findMany({
      where: {
        arrivalDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${ahead}T23:59:59.999Z`) },
        departureDate: { gte: new Date(`${today}T00:00:00.000Z`) },
        status: { notIn: CANCELLED as never[] },
        cancelledAt: null,
      },
      select: { bookingRef: true },
      take: 2000,
    })
    const refs = bookings.map(b => b.bookingRef)
    // Services we paused for trips that left the window (cancelled, departed…) are handed back too.
    for (const r of Array.from(ours)) if (!refs.some(x => x.toUpperCase() === r)) refs.push(r)
    out.checked = refs.length
    if (!refs.length) return out

    const [sealed, services] = await Promise.all([
      sealedStrict(refs), // throws on a DB error → whole tick skipped, nothing paused
      prisma.tbl_te_service.findMany({ where: { booking_ref: { in: refs } }, select: { booking_ref: true, status: true } }),
    ])
    const svcOf = new Map(services.map(s => [s.booking_ref.toUpperCase(), s.status]))
    const inWindow = new Set(bookings.map(b => b.bookingRef.toUpperCase()))

    for (const ref of refs) {
      if (changes >= MAX_CHANGES_PER_TICK) break
      const key = ref.toUpperCase()
      const isOurs = ours.has(key)
      const confirmed = sealed.has(key)
      try {
        if (isOurs && (confirmed || !inWindow.has(key))) {
          changes++
          const r = await resumeOne(ref, confirmed ? 'the agenda is confirmed by Travel Experience' : 'the trip is no longer upcoming')
          if (r === 'resumed') out.resumed++
          else if (r === 'failed') out.failed++
        } else if (!isOurs && !confirmed && inWindow.has(key) && svcOf.get(key) === 'active') {
          changes++
          const ok = await setServiceStatus(ref, 'paused')
          if (!ok) { out.failed++; out.errors.push(`${ref}: call server did not accept "paused"`); continue }
          const mark: CallMark = { pausedAt: new Date().toISOString(), by: 'agenda-gate' }
          const markKey = GATE_CALL_PREFIX + key
          await prisma.systemSetting.upsert({ where: { key: markKey }, update: { value: JSON.stringify(mark) }, create: { key: markKey, value: JSON.stringify(mark) } })
          await logBookingEvent({
            bookingRef: ref, section: 'agenda', action: 'gate_calls_paused', source: 'system', status: 'skipped',
            summary: 'AI calls paused — the agenda is not confirmed by Travel Experience yet; they resume when it is confirmed',
          }).catch(() => {})
          out.paused++
        }
      } catch (err) {
        out.failed++
        out.errors.push(`${ref}: ${err instanceof Error ? err.message : err}`)
      }
    }
    return out
  } finally {
    busy = false
    const summary = `${g.tourCalls ? 'ON' : 'OFF'} · checked ${out.checked} · paused ${out.paused} · resumed ${out.resumed}${out.failed ? ` · ${out.failed} failed` : ''}`
    const value = JSON.stringify({ lastTickAt: new Date().toISOString(), lastSummary: summary, errors: out.errors.slice(0, 5) })
    await prisma.systemSetting.upsert({ where: { key: GATE_ENGINE_KEY }, update: { value }, create: { key: GATE_ENGINE_KEY, value } }).catch(() => {})
  }
}

/** Right after TE confirms: give the booking its calls back now instead of at the next tick. */
export function resumeCallsAfterConfirm(ref: string): void {
  const key = GATE_CALL_PREFIX + ref.trim().toUpperCase()
  void prisma.systemSetting.findUnique({ where: { key } })
    .then(row => (row ? resumeOne(ref, 'the agenda is confirmed by Travel Experience') : null))
    .catch(err => console.error(`[agenda-gate] resume ${ref}:`, err instanceof Error ? err.message : err))
}

export async function readCallGateEngine(): Promise<{ lastTickAt: string | null; lastSummary: string | null; pausedNow: number }> {
  const [row, pausedNow] = await Promise.all([
    prisma.systemSetting.findUnique({ where: { key: GATE_ENGINE_KEY } }).catch(() => null),
    prisma.systemSetting.count({ where: { key: { startsWith: GATE_CALL_PREFIX } } }).catch(() => 0),
  ])
  const v = parse<{ lastTickAt?: string; lastSummary?: string }>(row?.value) ?? {}
  return { lastTickAt: v.lastTickAt ?? null, lastSummary: v.lastSummary ?? null, pausedNow }
}
