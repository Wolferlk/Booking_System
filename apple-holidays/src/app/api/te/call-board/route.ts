/**
 * AI Call Board — every scheduled AI call in a date window, with what happened.
 *
 * Powers the "Calls Overview" tab of the AI Call Bot (default view = yesterday).
 * Read-only: SELECTs against the voice service's tables in the ops database.
 *
 *   • tbl_te_call_schedule   — the backbone: one row per assigned call
 *   • tbl_te_feedback / tbl_te_reconfirmation / tbl_te_post_tour
 *                            — what an answered call captured (summary, verdict…)
 *   • tbl_te_important_alerts — complaints / urgent asks raised on the call
 *   • tbl_te_service, booking — customer name, phone, lead passenger, country
 *
 * Calls placed outside the schedule ("Call now", quick calls) carry no
 * schedule id; they are listed too when they happened inside the window.
 *
 * GET query params:
 *   from, to  — YYYY-MM-DD (inclusive, call date). Default: yesterday.
 *   tz        — timezone used for "yesterday" + unscheduled calls (default REPORT_TZ)
 *   country   — admin-only override (VIETNAM | SRILANKA | SINGAPORE | MALAYSIA | ALL)
 *   record    — `<kind>:<id>` → returns just that call's transcript (popup lazy-load)
 *
 * Each call carries `channel` (B2B / B2C from Booking.agent) — the board's
 * B2B / B2C switch filters on it client-side.
 *
 * Missed rows whose error is "awaiting call approval" / "no phone" were never
 * dialled — they come back as state `blocked`, not `missed`, so the board does
 * not overstate missed calls.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { countryScope } from '@/lib/country-detection'
import { classifyFeedback, type FeedbackClass } from '@/lib/te/feedback-class'
import { dateInTz, DEFAULT_REPORT_TZ, shiftDate } from '@/lib/reports/report-window'
import { loadFollowUps, type CallFollowUp } from '@/lib/te/call-followup'
import { bookingSourceOf, type BookingSource } from '@/lib/booking-source'
import { teBaseRef } from '@/lib/guest-extra-numbers'
import type { OperationCountry, UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const ALLOWED_ROLES: UserRole[] = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

const COUNTRY_PREFIX: Record<string, string> = { VIETNAM: 'VN', SRILANKA: 'IS', SINGAPORE: 'SG', MALAYSIA: 'MY' }

/** A window wider than this is refused — the board is a day/week view, not an archive. */
const MAX_DAYS = 62

type Kind = 'on_tour' | 'reconfirm' | 'post_tour'
export type BoardState = 'answered' | 'missed' | 'blocked' | 'retrying' | 'calling' | 'not_called' | 'skipped'

const CONNECTED = new Set(['answered', 'done', 'completed'])
const MISSED = new Set(['missed', 'failed', 'no_answer', 'busy', 'rejected'])
const CALLING = new Set(['calling', 'in_progress', 'ringing'])
const SKIPPED = new Set(['skipped', 'cancelled'])
const BLOCKED_ERR = /awaiting call approval|no phone/i

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const IN_CHUNK = 1500

const num = (v: bigint | number | null | undefined) => (v == null ? null : Number(v))
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)
const turns = (t: unknown) => (Array.isArray(t) ? t.length : typeof t === 'string' ? t.split('\n').filter(Boolean).length : 0)
const utcDay = (day: string) => new Date(`${day}T00:00:00.000Z`)

function kindOf(phase: string | null | undefined, dayNo?: number | null): Kind {
  const p = (phase ?? '').toLowerCase()
  if (['reconfirm', 'reconfirmation', 'pre_tour'].includes(p) || dayNo === 0) return 'reconfirm'
  if (['post_tour', 'posttour'].includes(p) || (dayNo != null && dayNo >= 9000)) return 'post_tour'
  return 'on_tour'
}

async function inChunks<K, T>(keys: K[], fn: (chunk: K[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < keys.length; i += IN_CHUNK) out.push(...await fn(keys.slice(i, i + IN_CHUNK)))
  return out
}

export interface BoardResult {
  uid: string
  kind: Kind
  at: string | null
  summary: string | null
  sentiment: string | null
  outcome: string | null
  rating: number | null
  detail: Record<string, unknown>
  verdict: FeedbackClass | null
  verdictReason: string | null
  turns: number
}

export interface BoardAlert { id: number; severity: string | null; category: string | null; status: string | null; title: string | null; quote: string | null }

export interface BoardCall {
  uid: string
  scheduleId: number | null
  serviceId: number | null
  bookingRef: string
  customerName: string | null
  leadName: string | null
  phone: string | null
  country: string | null
  /** Sales channel of the booking (agent = 'Aahaas B2C' → B2C, everything else B2B). */
  channel: BookingSource
  kind: Kind
  phase: string | null
  dayNo: number | null
  dayBrief: string | null
  callDate: string | null
  scheduledAt: string | null
  state: BoardState
  rawStatus: string
  attempts: number
  lastAttemptAt: string | null
  nextAttemptAt: string | null
  error: string | null
  conversationId: string | null
  unscheduled: boolean
  result: BoardResult | null
  alerts: BoardAlert[]
  /** Acknowledge / resolve state for an answered call (null = open / never touched). */
  followUp: CallFollowUp | null
}

// ── Transcript lazy-load for the summary popup ───────────────────────────────
async function transcriptFor(record: string) {
  const [kind, idStr] = record.split(':')
  if (!/^\d+$/.test(idStr ?? '')) return null
  const id = BigInt(idStr)
  const sel = { transcript: true, conversation_id: true, booking_ref: true } as const
  if (kind === 'on_tour') return prisma.tbl_te_feedback.findUnique({ where: { id }, select: sel })
  if (kind === 'reconfirm') return prisma.tbl_te_reconfirmation.findUnique({ where: { id }, select: sel })
  if (kind === 'post_tour') return prisma.tbl_te_post_tour.findUnique({ where: { id }, select: sel })
  return null
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!ALLOWED_ROLES.includes(role)) return buildApiError('Forbidden', 403)

  const sp = req.nextUrl.searchParams

  // ── Country scope → allowed ref prefixes ──────────────────────────────────
  const userCountry = session.user.country as OperationCountry | undefined
  const countryOverride = sp.get('country') as OperationCountry | null
  const effectiveCountry = canSeeAllCountries(role, userCountry ?? 'ALL')
    ? (countryOverride && countryOverride !== 'ALL' ? countryOverride : null)
    : (userCountry || null)
  const scoped = countryScope(effectiveCountry)
  const prefixes = scoped ? scoped.map(c => COUNTRY_PREFIX[c]).filter(Boolean) : null
  const refAllowed = (ref: string) => !prefixes || prefixes.some(p => ref.toUpperCase().startsWith(p))

  // ── Popup transcript ──────────────────────────────────────────────────────
  const record = sp.get('record')
  if (record) {
    const row = await transcriptFor(record)
    if (!row || !refAllowed(row.booking_ref)) return buildApiError('Call not found', 404)
    return buildApiSuccess({ transcript: row.transcript ?? null, conversationId: row.conversation_id })
  }

  // ── Window ────────────────────────────────────────────────────────────────
  const tz = sp.get('tz') || DEFAULT_REPORT_TZ
  const today = dateInTz(new Date(), tz)
  let from = DAY_RE.test(sp.get('from') ?? '') ? sp.get('from')! : shiftDate(today, -1)
  let to = DAY_RE.test(sp.get('to') ?? '') ? sp.get('to')! : from
  if (to < from) [from, to] = [to, from]
  if (shiftDate(from, MAX_DAYS - 1) < to) return buildApiError(`Pick a window of ${MAX_DAYS} days or less.`)

  const refWhere = prefixes && prefixes.length
    ? { OR: prefixes.map(p => ({ booking_ref: { startsWith: p } })) }
    : {}

  // ── Schedule rows in the window ───────────────────────────────────────────
  const schedRows = await prisma.tbl_te_call_schedule.findMany({
    where: { call_date: { gte: utcDay(from), lte: utcDay(to) }, ...refWhere },
    select: {
      id: true, service_id: true, booking_ref: true, call_date: true, scheduled_at: true, day_no: true,
      phase: true, day_brief: true, status: true, attempts: true, last_attempt_at: true, next_attempt_at: true,
      conversation_id: true, error: true,
    },
    orderBy: [{ scheduled_at: 'asc' }, { id: 'asc' }],
  })

  const scheduleIds = schedRows.map(r => r.id)

  // Unscheduled calls (Call now / quick calls) placed inside the window. A local
  // day can start up to 14h either side of UTC midnight — read wider, trim on tz.
  const wideFrom = utcDay(shiftDate(from, -1))
  const wideTo = utcDay(shiftDate(to, 2))
  const inWindow = (d: Date) => { const day = dateInTz(d, tz); return day >= from && day <= to }
  const unscheduledWhere = { schedule_id: null, created_at: { gte: wideFrom, lt: wideTo }, ...refWhere }

  const FB = {
    id: true, service_id: true, schedule_id: true, booking_ref: true, conversation_id: true, created_at: true,
    sentiment: true, summary: true, raw: true, transcript: true,
    highlights: true, issues: true, hotel_ok: true, meals_ok: true, driver_ok: true, vehicle_ok: true,
  } as const
  const RC = {
    id: true, service_id: true, schedule_id: true, booking_ref: true, conversation_id: true, created_at: true,
    sentiment: true, summary: true, raw: true, transcript: true, outcome: true,
    dates_ok: true, flight_ok: true, pax_ok: true, contact_ok: true, requested_change: true, special_requests: true, notes: true,
  } as const
  const PT = {
    id: true, service_id: true, schedule_id: true, booking_ref: true, conversation_id: true, created_at: true,
    sentiment: true, summary: true, raw: true, transcript: true, outcome: true, rating: true,
    reached_home_safely: true, would_recommend: true, best_moment: true, improvements: true, comment: true,
  } as const

  const [fbA, fbB, rcA, rcB, ptA, ptB] = await Promise.all([
    inChunks(scheduleIds, c => prisma.tbl_te_feedback.findMany({ where: { schedule_id: { in: c } }, select: FB })),
    prisma.tbl_te_feedback.findMany({ where: unscheduledWhere, select: FB, take: 500 }),
    inChunks(scheduleIds, c => prisma.tbl_te_reconfirmation.findMany({ where: { schedule_id: { in: c } }, select: RC })),
    prisma.tbl_te_reconfirmation.findMany({ where: unscheduledWhere, select: RC, take: 500 }),
    inChunks(scheduleIds, c => prisma.tbl_te_post_tour.findMany({ where: { schedule_id: { in: c } }, select: PT })),
    prisma.tbl_te_post_tour.findMany({ where: unscheduledWhere, select: PT, take: 500 }),
  ])

  // ── Results → one shape, verdict computed (raw/transcript not sent on) ────
  type Rec = BoardResult & { scheduleId: string | null; serviceId: number; bookingRef: string; conversationId: string | null; createdAt: Date }
  const verdict = (kind: Kind, r: { sentiment: string | null; outcome: string | null; rating: number | null; raw: unknown; transcript: unknown }, detail: Record<string, unknown>) => {
    try {
      const v = classifyFeedback({ kind, sentiment: r.sentiment, outcome: r.outcome, rating: r.rating, detail, raw: r.raw, transcriptTurns: turns(r.transcript), alerts: [] })
      return { verdict: v.cls, verdictReason: v.reason }
    } catch { return { verdict: null, verdictReason: null } }
  }
  const base = (r: { id: bigint; service_id: bigint; schedule_id: bigint | null; booking_ref: string; conversation_id: string | null; created_at: Date; sentiment: string | null; summary: string | null; transcript: unknown }) => ({
    scheduleId: r.schedule_id != null ? String(r.schedule_id) : null,
    serviceId: Number(r.service_id),
    // A guest's extra WhatsApp number has its own registration (<REF>~<slot>): show it as its booking.
    bookingRef: teBaseRef(r.booking_ref).toUpperCase(),
    conversationId: r.conversation_id,
    createdAt: r.created_at,
    at: iso(r.created_at),
    sentiment: r.sentiment,
    summary: r.summary,
    turns: turns(r.transcript),
  })

  const recs: Rec[] = [
    ...[...fbA, ...fbB.filter(r => inWindow(r.created_at))].map((r): Rec => {
      const detail = { highlights: r.highlights, issues: r.issues, hotel_ok: r.hotel_ok, meals_ok: r.meals_ok, driver_ok: r.driver_ok, vehicle_ok: r.vehicle_ok }
      return { ...base(r), uid: `on_tour:${r.id}`, kind: 'on_tour', outcome: null, rating: null, detail, ...verdict('on_tour', { ...r, outcome: null, rating: null }, detail) }
    }),
    ...[...rcA, ...rcB.filter(r => inWindow(r.created_at))].map((r): Rec => {
      const detail = { dates_ok: r.dates_ok, flight_ok: r.flight_ok, pax_ok: r.pax_ok, contact_ok: r.contact_ok, requested_change: r.requested_change, special_requests: r.special_requests, notes: r.notes }
      return { ...base(r), uid: `reconfirm:${r.id}`, kind: 'reconfirm', outcome: r.outcome, rating: null, detail, ...verdict('reconfirm', { ...r, rating: null }, detail) }
    }),
    ...[...ptA, ...ptB.filter(r => inWindow(r.created_at))].map((r): Rec => {
      const detail = { reached_home_safely: r.reached_home_safely, would_recommend: r.would_recommend, best_moment: r.best_moment, improvements: r.improvements, comment: r.comment }
      return { ...base(r), uid: `post_tour:${r.id}`, kind: 'post_tour', outcome: r.outcome, rating: r.rating, detail, ...verdict('post_tour', r, detail) }
    }),
  ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())

  const recBySchedule = new Map<string, Rec>()
  for (const r of recs) if (r.scheduleId) recBySchedule.set(r.scheduleId, r)   // latest wins
  const unscheduledRecs = recs.filter(r => !r.scheduleId)

  // ── Enrichment: service (name/phone), booking (lead/country), alerts ──────
  const serviceIds = Array.from(new Set([...schedRows.map(r => r.service_id), ...unscheduledRecs.map(r => BigInt(r.serviceId))]))
  const refs = Array.from(new Set([...schedRows.map(r => teBaseRef(r.booking_ref)), ...unscheduledRecs.map(r => r.bookingRef)]))
  const convIds = Array.from(new Set(unscheduledRecs.map(r => r.conversationId).filter((v): v is string => !!v)))

  const [services, bookings, alertsBySched, alertsByConv] = await Promise.all([
    inChunks(serviceIds, c => prisma.tbl_te_service.findMany({
      where: { id: { in: c } },
      select: { id: true, customer_name: true, call_phone: true, customer_phone: true },
    })),
    inChunks(refs, c => prisma.booking.findMany({
      where: { bookingRef: { in: c } },
      select: { bookingRef: true, operationCountry: true, agent: true, passengers: { where: { isLead: true }, take: 1, select: { name: true } } },
    })),
    inChunks(scheduleIds, c => prisma.tbl_te_important_alerts.findMany({
      where: { schedule_id: { in: c } },
      select: { id: true, schedule_id: true, conversation_id: true, severity: true, category: true, status: true, title: true, customer_quote: true },
    })),
    convIds.length
      ? prisma.tbl_te_important_alerts.findMany({
          where: { schedule_id: null, conversation_id: { in: convIds } },
          select: { id: true, schedule_id: true, conversation_id: true, severity: true, category: true, status: true, title: true, customer_quote: true },
        })
      : Promise.resolve([]),
  ])

  const svc = new Map(services.map(s => [String(s.id), s]))
  const bk = new Map(bookings.map(b => [b.bookingRef.toUpperCase(), { country: b.operationCountry as string | null, lead: b.passengers[0]?.name ?? null, channel: bookingSourceOf(b.agent) }]))
  const toAlert = (a: (typeof alertsBySched)[number]): BoardAlert => ({
    id: Number(a.id), severity: a.severity, category: a.category, status: a.status, title: a.title, quote: a.customer_quote,
  })
  const alertMap = new Map<string, BoardAlert[]>()
  for (const a of alertsBySched) { const k = `s${a.schedule_id}`; alertMap.set(k, [...(alertMap.get(k) ?? []), toAlert(a)]) }
  for (const a of alertsByConv) { const k = `c${a.conversation_id}`; alertMap.set(k, [...(alertMap.get(k) ?? []), toAlert(a)]) }

  const who = (serviceId: bigint | number, ref: string) => {
    const s = svc.get(String(serviceId))
    const b = bk.get(teBaseRef(ref).toUpperCase())
    return {
      customerName: s?.customer_name ?? null,
      phone: s?.call_phone ?? s?.customer_phone ?? null,
      leadName: b?.lead ?? null,
      country: b?.country ?? null,
      channel: b?.channel ?? ('B2B' as BookingSource),
    }
  }
  const publicResult = (r: Rec): BoardResult => ({
    uid: r.uid, kind: r.kind, at: r.at, summary: r.summary, sentiment: r.sentiment, outcome: r.outcome,
    rating: r.rating, detail: r.detail, verdict: r.verdict, verdictReason: r.verdictReason, turns: r.turns,
  })

  // ── Rows ──────────────────────────────────────────────────────────────────
  const calls: BoardCall[] = schedRows.map(s => {
    const status = s.status.toLowerCase()
    const rec = recBySchedule.get(String(s.id)) ?? null
    let state: BoardState
    if (rec || CONNECTED.has(status)) state = 'answered'
    else if (CALLING.has(status)) state = 'calling'
    else if (MISSED.has(status)) state = 'missed'
    else if (SKIPPED.has(status)) state = 'skipped'
    else if (s.attempts > 0) state = 'retrying'
    else state = 'not_called'
    if ((state === 'missed' || state === 'retrying' || state === 'not_called') && s.error && BLOCKED_ERR.test(s.error)) state = 'blocked'

    return {
      uid: `s${s.id}`,
      scheduleId: Number(s.id),
      serviceId: Number(s.service_id),
      bookingRef: teBaseRef(s.booking_ref).toUpperCase(),
      ...who(s.service_id, s.booking_ref),
      kind: kindOf(s.phase, s.day_no),
      phase: s.phase,
      dayNo: s.day_no,
      dayBrief: s.day_brief,
      callDate: s.call_date.toISOString().slice(0, 10),
      scheduledAt: iso(s.scheduled_at),
      state,
      rawStatus: s.status,
      attempts: s.attempts,
      lastAttemptAt: iso(s.last_attempt_at),
      nextAttemptAt: iso(s.next_attempt_at),
      error: s.error,
      conversationId: s.conversation_id ?? rec?.conversationId ?? null,
      unscheduled: false,
      result: rec ? publicResult(rec) : null,
      alerts: alertMap.get(`s${s.id}`) ?? [],
      followUp: null,
    }
  })

  for (const r of unscheduledRecs) {
    calls.push({
      uid: `u${r.uid}`,
      scheduleId: null,
      serviceId: r.serviceId,
      bookingRef: r.bookingRef,
      ...who(r.serviceId, r.bookingRef),
      kind: r.kind,
      phase: null,
      dayNo: null,
      dayBrief: null,
      callDate: r.at ? dateInTz(r.createdAt, tz) : null,
      scheduledAt: r.at,
      state: 'answered',
      rawStatus: 'answered',
      attempts: 1,
      lastAttemptAt: r.at,
      nextAttemptAt: null,
      error: null,
      conversationId: r.conversationId,
      unscheduled: true,
      result: publicResult(r),
      alerts: r.conversationId ? alertMap.get(`c${r.conversationId}`) ?? [] : [],
      followUp: null,
    })
  }

  // ── Acknowledge / resolve state (own table; board still loads if it is missing) ──
  let followUpReady = false
  try {
    const fu = await loadFollowUps(calls.map(c => c.result?.uid).filter((k): k is string => !!k))
    followUpReady = fu.ready
    for (const c of calls) if (c.result) c.followUp = fu.map.get(c.result.uid) ?? null
  } catch (err) {
    console.error('[call-board] follow-ups not loaded:', err)
  }

  return buildApiSuccess({
    window: { from, to, today, tz, yesterday: shiftDate(today, -1) },
    calls,
    followUpReady,
    generatedAt: new Date().toISOString(),
  })
}
