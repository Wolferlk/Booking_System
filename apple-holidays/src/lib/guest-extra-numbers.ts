/**
 * Extra guest WhatsApp numbers — a booking's guest can have more than one.
 *
 * The booking's own `contactWhatsapp` stays the MAIN number. Staff can add up
 * to MAX_EXTRA_NUMBERS more on the Guest / Tourist Contact card, and every one
 * of them gets everything the main number gets:
 *
 *   · automatic WhatsApp (daily plan, feedback request, tickets, portal link,
 *     QC send, reconfirmation final agenda) — guest-route.ts messageTargetsFor()
 *     adds them to the guest side, so every sender that loops it picks them up
 *   · the WhatsApp "Allow calls" request, sent when the number is added
 *   · AI calls — each extra number has its OWN registration on the call server
 *     (TE), booking_ref `<REF>~<slot>` (e.g. VN41108~2). TE keeps one phone and
 *     one call per day per registration, so a separate registration is what
 *     lets every number get its own daily call, reconfirm and post-tour call,
 *     with its own retries, approval check and captured result. The TE server
 *     needs no change: the registration is pushed with the main registration's
 *     snapshot and schedule settings.
 *
 * syncExtraCallServices() keeps those registrations in step with the main one
 * (same schedule, same active/paused state, paused when calls go to the agent
 * or are switched off, cancelled when the number is removed). It runs on save
 * and on the 5-minute customer-WhatsApp tick, so changes made anywhere else
 * (AI Calls panel, Agent Contact card, switches) follow within minutes.
 *
 * Storage: SystemSetting `guest_extra_wa:<REF>` →
 *   {"numbers":[{"phone":"94771234567","slot":2,"addedAt":"…","addedBy":"…"}],"nextSlot":3}
 * No schema change, no SQL. Slots are never reused, so a removed number's call
 * history is never inherited by a new one.
 */
import { prisma } from '@/lib/prisma'
import { checkPhone } from '@/lib/phone-intl'
import { normalizePhone, teGet, tePatch, tePost } from '@/lib/te/te-api'
import { markApproved, recordApprovalRequest } from '@/lib/te/call-approvals'
import { getGuestAutoSwitches } from '@/lib/guest-auto-switches'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'

export const EXTRA_WA_PREFIX = 'guest_extra_wa:'
export const MAX_EXTRA_NUMBERS = 4
const FIRST_SLOT = 2

export interface ExtraNumber {
  /** International digits, no "+" (same form as Booking.contactWhatsapp). */
  phone: string
  /** Fixed per number: its AI-call registration is `<REF>~<slot>`. */
  slot: number
  addedAt: string
  addedBy: string | null
}

interface Stored { numbers: ExtraNumber[]; nextSlot: number }

// guest-route.ts imports this module, so it is loaded lazily here (no import cycle).
const callsGoToAgent = async (ref: string) => (await import('@/lib/guest-route')).callsGoToAgent(ref)

const keyOf = (ref: string) => EXTRA_WA_PREFIX + ref.trim().toUpperCase()
const digitsOf = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')

// ─── TE refs ─────────────────────────────────────────────────────────────────

const EXTRA_REF_RE = /~(\d+)$/

/** The AI-call registration ref of an extra number: VN41108 + 2 → "VN41108~2". */
export const teExtraRef = (bookingRef: string, slot: number) => `${bookingRef}~${slot}`
/** "VN41108~2" → "VN41108"; a plain ref comes back unchanged. */
export const teBaseRef = (ref: string) => String(ref ?? '').replace(EXTRA_REF_RE, '')
export const isTeExtraRef = (ref: string | null | undefined) => EXTRA_REF_RE.test(String(ref ?? ''))

/**
 * Every AI-call registration ref of a booking: the main one plus each extra
 * number's (current and removed — removed ones still hold call history).
 */
export async function teRefsOf(bookingRef: string): Promise<string[]> {
  const extras = await prisma.tbl_te_service.findMany({
    where: { booking_ref: { startsWith: `${bookingRef}~` } },
    select: { booking_ref: true },
  }).catch(() => [])
  return [bookingRef, ...extras.map(e => e.booking_ref).filter(r => teBaseRef(r) === bookingRef)]
}

// ─── Storage ─────────────────────────────────────────────────────────────────

function parse(value: string | null | undefined): Stored {
  try {
    const j = JSON.parse(String(value ?? '')) as Partial<Stored>
    const numbers = (Array.isArray(j.numbers) ? j.numbers : [])
      .filter((n): n is ExtraNumber => !!n && typeof n.phone === 'string' && Number.isInteger(n.slot))
    const maxSlot = numbers.reduce((m, n) => Math.max(m, n.slot), FIRST_SLOT - 1)
    return { numbers, nextSlot: Math.max(Number(j.nextSlot) || FIRST_SLOT, maxSlot + 1) }
  } catch {
    return { numbers: [], nextSlot: FIRST_SLOT }
  }
}

async function readStored(bookingRef: string): Promise<Stored> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(bookingRef) } }).catch(() => null)
  return parse(row?.value)
}

export async function getExtraNumbers(bookingRef: string): Promise<ExtraNumber[]> {
  return (await readStored(bookingRef)).numbers
}

/** Just the digits, in order — what the message senders need. */
export async function getExtraNumberDigits(bookingRef: string): Promise<string[]> {
  return (await getExtraNumbers(bookingRef)).map(n => n.phone)
}

export interface SetExtraResult {
  numbers: ExtraNumber[]
  added: ExtraNumber[]
  removed: ExtraNumber[]
}

/**
 * Replace the booking's extra numbers. `phones` must already be validated
 * international digits. Duplicates and the main number are dropped. A number
 * that stays keeps its slot; a new one gets a fresh slot.
 */
export async function setExtraNumbers(
  bookingRef: string,
  phones: string[],
  opts: { mainDigits?: string | null; actor?: string | null } = {},
): Promise<SetExtraResult> {
  const prev = await readStored(bookingRef)
  const main = digitsOf(opts.mainDigits)
  const seen = new Set<string>(main ? [main] : [])
  const wanted: string[] = []
  for (const p of phones) {
    const d = digitsOf(p)
    if (!d || seen.has(d)) continue
    seen.add(d)
    wanted.push(d)
  }
  if (wanted.length > MAX_EXTRA_NUMBERS) wanted.length = MAX_EXTRA_NUMBERS

  let nextSlot = prev.nextSlot
  const now = new Date().toISOString()
  const numbers: ExtraNumber[] = wanted.map(d => {
    const kept = prev.numbers.find(n => n.phone === d)
    if (kept) return kept
    return { phone: d, slot: nextSlot++, addedAt: now, addedBy: opts.actor ?? null }
  })
  const added = numbers.filter(n => !prev.numbers.some(p => p.slot === n.slot))
  const removed = prev.numbers.filter(p => !numbers.some(n => n.slot === p.slot))

  const key = keyOf(bookingRef)
  if (numbers.length === 0 && prev.numbers.length === 0) return { numbers, added, removed }
  // An empty list is still stored (not deleted) so nextSlot is never reused.
  const value = JSON.stringify({ numbers, nextSlot } satisfies Stored)
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
  return { numbers, added, removed }
}

/** Bookings whose extra numbers include these digits (inbound WhatsApp → booking). */
export async function bookingRefsByExtraNumber(phone: string): Promise<string[]> {
  const d = digitsOf(phone)
  if (d.length < 7) return []
  const rows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: EXTRA_WA_PREFIX }, value: { contains: `"${d}"` } },
    select: { key: true, value: true },
    take: 20,
  }).catch(() => [])
  return rows
    .filter(r => parse(r.value).numbers.some(n => n.phone === d))
    .map(r => r.key.slice(EXTRA_WA_PREFIX.length))
}

/** Is `phone` one of this booking's extra guest numbers? */
export async function isExtraGuestNumber(bookingRef: string, phone: string): Promise<boolean> {
  const d = digitsOf(phone)
  return !!d && (await getExtraNumberDigits(bookingRef)).includes(d)
}

// ─── Allow-calls request ─────────────────────────────────────────────────────

export type ExtraApproval = 'allowed' | 'requested' | 'rate-limited' | 'failed' | 'skipped'

/**
 * Ask a newly added number to allow WhatsApp calls (the call server also asks
 * again before each call while it is not allowed). Never throws.
 */
export async function askExtraNumberToAllowCalls(p: {
  bookingRef: string; phone: string; name: string | null; actor: string
}): Promise<{ stage: ExtraApproval; detail?: string }> {
  try {
    if ((await getGuestAutoSwitches(p.bookingRef)).calls === false) return { stage: 'skipped', detail: 'AI calls are off for this booking' }
    if (await isTestBookingForGuestMessages(p.bookingRef)) return { stage: 'skipped', detail: 'test booking' }
    if (await callsGoToAgent(p.bookingRef)) return { stage: 'skipped', detail: 'AI calls go to the agent' }
    const state = await teGet<{ allowed?: boolean | null }>('approval', { to: p.phone }).catch(() => null)
    if (state?.allowed === true) {
      await markApproved(p.phone, undefined, p.bookingRef).catch(() => {})
      return { stage: 'allowed' }
    }
    const res = await tePost<{ already_allowed?: boolean; rate_limited?: boolean; message?: string }>('approval', {
      to: p.phone, name: p.name || 'Valued Customer',
    })
    await recordApprovalRequest({ phone: p.phone, bookingRef: p.bookingRef, actor: p.actor, alreadyApproved: !!res.already_allowed }).catch(() => {})
    if (res.already_allowed) return { stage: 'allowed' }
    return res.rate_limited ? { stage: 'rate-limited', detail: res.message } : { stage: 'requested' }
  } catch (err) {
    return { stage: 'failed', detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) }
  }
}

// ─── AI-call registrations ───────────────────────────────────────────────────

const LIVE = new Set(['active', 'paused'])

type MainService = NonNullable<Awaited<ReturnType<typeof prisma.tbl_te_service.findUnique>>>

/** The main registration's schedule, in the shape TE intake takes. */
function scheduleOf(m: MainService): Record<string, unknown> {
  const s: Record<string, unknown> = { mode: m.schedule_mode, call_time: m.call_time }
  if (m.retry_gap_min != null) s.retry_gap_min = m.retry_gap_min
  if (m.schedule_mode === 'interval') {
    if (m.interval_count != null) s.interval_count = m.interval_count
    if (m.interval_unit) s.interval_unit = m.interval_unit
    if (m.interval_start_at) s.start_at = m.interval_start_at.toISOString()
  }
  s.reconfirm = {
    enabled: !!m.reconfirm_enabled,
    ...(m.reconfirm_days_before != null && { days_before: m.reconfirm_days_before }),
    ...(m.reconfirm_call_time && { call_time: m.reconfirm_call_time }),
  }
  s.post_tour = {
    enabled: !!m.post_tour_enabled,
    ...(m.post_tour_days_after != null && { days_after: m.post_tour_days_after }),
    ...(m.post_tour_call_time && { call_time: m.post_tour_call_time }),
  }
  return s
}

export interface ExtraCallState {
  phone: string
  slot: number
  teRef: string
  /** TE registration status, or null when not registered (yet). */
  status: string | null
  /** Why it is not calling, when it is not. */
  note: string | null
}

export interface ExtraSyncResult {
  bookingRef: string
  /** Calls to the extra numbers are on (they follow the main registration). */
  calling: boolean
  reason: string | null
  numbers: ExtraCallState[]
  writes: number
  errors: string[]
}

const inFlight = new Map<string, Promise<ExtraSyncResult>>()

/**
 * Bring the booking's extra-number AI-call registrations in line with the
 * main one. Never throws. One run per booking at a time in this process.
 */
export function syncExtraCallServices(bookingRef: string): Promise<ExtraSyncResult> {
  const running = inFlight.get(bookingRef)
  if (running) return running
  const p = doSync(bookingRef).finally(() => inFlight.delete(bookingRef))
  inFlight.set(bookingRef, p)
  return p
}

async function doSync(bookingRef: string): Promise<ExtraSyncResult> {
  const out: ExtraSyncResult = { bookingRef, calling: false, reason: null, numbers: [], writes: 0, errors: [] }
  const fail = (m: string, err: unknown) => out.errors.push(`${m}: ${(err instanceof Error ? err.message : String(err)).slice(0, 200)}`)
  try {
    const [extras, booking, main, existing] = await Promise.all([
      getExtraNumbers(bookingRef),
      prisma.booking.findUnique({ where: { bookingRef }, select: { status: true, departureDate: true } }),
      prisma.tbl_te_service.findUnique({ where: { booking_ref: bookingRef } }),
      prisma.tbl_te_service.findMany({
        where: { booking_ref: { startsWith: `${bookingRef}~` } },
        select: { booking_ref: true, status: true, call_phone: true, updated_at: true },
      }),
    ])
    const byRef = new Map(existing.filter(s => teBaseRef(s.booking_ref) === bookingRef).map(s => [s.booking_ref, s]))

    // Should the extra numbers be called right now?
    const today = new Date().toISOString().slice(0, 10)
    let reason: string | null = null
    if (!booking) reason = 'booking not found'
    else if (booking.status === 'CANCELLED' || booking.status === 'PENDING_CANCELLATION') reason = 'booking is cancelled'
    else if (booking.departureDate.toISOString().slice(0, 10) < today) reason = 'trip is over'
    else if (!main) reason = 'main number is not registered on AI calls yet'
    else if (!LIVE.has(main.status)) reason = `AI calls are ${main.status} on the main number`
    else if ((await getGuestAutoSwitches(bookingRef)).calls === false) reason = 'AI calls are switched off for this booking'
    else if (await callsGoToAgent(bookingRef)) reason = 'AI calls go to the agent (Agent Contact card)'
    else if (await isTestBookingForGuestMessages(bookingRef)) reason = 'test booking'
    out.calling = reason === null
    out.reason = reason

    for (const e of extras) {
      const teRef = teExtraRef(bookingRef, e.slot)
      let svc = byRef.get(teRef) ?? null
      const state: ExtraCallState = { phone: e.phone, slot: e.slot, teRef, status: svc?.status ?? null, note: reason }
      out.numbers.push(state)

      if (!out.calling || !main) {
        // Not calling: stop a live extra registration, never create one.
        if (svc?.status === 'active') {
          try {
            const r = await tePatch<{ service?: { status?: string } | null }>(`services/${encodeURIComponent(teRef)}/status`, { status: 'paused' })
            out.writes++
            state.status = r?.service?.status ?? 'paused'
          } catch (err) { fail(`pause ${teRef}`, err) }
        }
        continue
      }

      const wrongPhone = svc ? normalizePhone(svc.call_phone) !== e.phone : false
      const stale = svc ? main.updated_at.getTime() > svc.updated_at.getTime() : false
      if (!svc || svc.status === 'cancelled' || wrongPhone || stale) {
        if (!main.snapshot) { state.note = 'main registration has no booking snapshot yet'; continue }
        try {
          const res = await tePost<{ ok?: boolean; message?: string; service?: { status?: string } | null }>('intake', {
            bookingRef: teRef, phone: e.phone, snapshot: main.snapshot, schedule: scheduleOf(main),
          })
          out.writes++
          if (res?.ok === false && !res.service) throw new Error(res.message ?? 'registration refused')
          svc = { booking_ref: teRef, status: res?.service?.status ?? 'active', call_phone: e.phone, updated_at: new Date() }
          state.status = svc.status
        } catch (err) { fail(`register ${teRef}`, err); state.note = 'could not register on the call server'; continue }
      }
      if (svc && svc.status !== main.status) {
        try {
          const r = await tePatch<{ service?: { status?: string } | null }>(`services/${encodeURIComponent(teRef)}/status`, { status: main.status })
          out.writes++
          state.status = r?.service?.status ?? main.status
        } catch (err) { fail(`set ${teRef} ${main.status}`, err) }
      }
      state.note = state.status === 'paused' ? 'paused, like the main number' : null
    }

    // Numbers taken off the booking: cancel their registrations.
    const keep = new Set(extras.map(e => teExtraRef(bookingRef, e.slot)))
    for (const [teRef, svc] of Array.from(byRef.entries())) {
      if (keep.has(teRef) || svc.status === 'cancelled' || svc.status === 'completed') continue
      try {
        await tePatch(`services/${encodeURIComponent(teRef)}/status`, { status: 'cancelled' })
        out.writes++
      } catch (err) { fail(`cancel ${teRef}`, err) }
    }
  } catch (err) {
    fail('sync', err)
  }
  if (out.errors.length) console.warn(`[extra-numbers] ${bookingRef}: ${out.errors.join(' · ')}`)
  return out
}

/** Read-only: the extra numbers and their AI-call registration states. */
export async function extraNumbersStatus(bookingRef: string): Promise<ExtraCallState[]> {
  const extras = await getExtraNumbers(bookingRef)
  if (!extras.length) return []
  const svcs = await prisma.tbl_te_service.findMany({
    where: { booking_ref: { in: extras.map(e => teExtraRef(bookingRef, e.slot)) } },
    select: { booking_ref: true, status: true },
  }).catch(() => [])
  const byRef = new Map(svcs.map(s => [s.booking_ref, s.status]))
  return extras.map(e => {
    const teRef = teExtraRef(bookingRef, e.slot)
    return { phone: e.phone, slot: e.slot, teRef, status: byRef.get(teRef) ?? null, note: null }
  })
}

// ─── Sweep ───────────────────────────────────────────────────────────────────

let sweeping = false

/**
 * Every booking with extra numbers (or a leftover live extra registration):
 * sync its registrations. Runs on the 5-minute customer-WhatsApp tick. Cheap
 * when nothing changed — reads only, no call-server writes.
 */
export async function runExtraNumbersSync(): Promise<{ bookings: number; writes: number; errors: number }> {
  const out = { bookings: 0, writes: 0, errors: 0 }
  if (sweeping) return out
  sweeping = true
  try {
    const rows = await prisma.systemSetting.findMany({
      where: { key: { startsWith: EXTRA_WA_PREFIX } },
      select: { key: true, value: true },
    })
    const refs = rows.filter(r => parse(r.value).numbers.length > 0).map(r => r.key.slice(EXTRA_WA_PREFIX.length))
    // A booking whose last extra number was removed may still have a live registration to cancel.
    const liveExtras = await prisma.tbl_te_service.findMany({
      where: { booking_ref: { contains: '~' }, status: { in: ['active', 'paused'] } },
      select: { booking_ref: true },
    }).catch(() => [])
    const all = Array.from(new Set([...refs, ...liveExtras.filter(s => isTeExtraRef(s.booking_ref)).map(s => teBaseRef(s.booking_ref))]))
    if (!all.length) return out

    // Keys are upper-cased; use the booking's own ref spelling. Skip long-finished trips.
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    const bookings = await prisma.booking.findMany({
      where: { bookingRef: { in: all }, departureDate: { gte: cutoff } },
      select: { bookingRef: true },
    })
    for (const b of bookings) {
      const r = await syncExtraCallServices(b.bookingRef)
      out.bookings++
      out.writes += r.writes
      out.errors += r.errors.length
    }
    if (out.writes || out.errors) console.log(`[extra-numbers] synced ${out.bookings} booking(s) · ${out.writes} call-server write(s) · ${out.errors} error(s)`)
  } finally {
    sweeping = false
  }
  return out
}

/** Validate raw input numbers (from the booking page) into digits, or an error. */
export function cleanExtraNumbers(raw: unknown, hint?: Parameters<typeof checkPhone>[1]): { digits: string[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: 'extraWhatsapp must be a list of numbers' }
  const digits: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const text = String(raw[i] ?? '').trim()
    if (!text) continue
    const c = checkPhone(text, hint)
    if (c.state !== 'valid') return { error: `Extra WhatsApp ${i + 1} (${text}): needs a valid number with its country code` }
    digits.push(c.digits)
  }
  if (digits.length > MAX_EXTRA_NUMBERS) return { error: `At most ${MAX_EXTRA_NUMBERS} extra WhatsApp numbers` }
  return { digits }
}
