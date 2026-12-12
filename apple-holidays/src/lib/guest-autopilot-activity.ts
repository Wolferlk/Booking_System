/**
 * Guest Autopilot — what actually went out to the guest, day by day.
 *
 *   • Daily trip plans — the [DAILY-BRIEFING] WhatsApp per trip day, with its
 *     delivery tick (sent → delivered → read, or failed).
 *   • AI calls — the on-tour call schedule per day, with the call result and
 *     the mood / summary captured on a connected call.
 *   • Emails — the daily-plan email copy per day (when guest emails are on).
 *   • Before tour (`pre`) — every automatic WhatsApp before arrival (portal,
 *     booking docs, tickets, confirmed agenda, Allow reminders, QC …), the
 *     reconfirmation AI calls and the agenda / reconfirmation / portal emails.
 *   • After tour (`post`) — the feedback invite, anything sent after
 *     departure, the after-tour AI call and the feedback email.
 *
 * Read-only. Every source is optional: a database without the AI-call tables
 * reports calls as unavailable, a missing setting just leaves that part empty.
 */
import { prisma } from '@/lib/prisma'
import { briefingDayLabel } from '@/lib/whatsapp'
import { TAG_DAILY_BRIEFING, briefingTimezone } from '@/lib/customer-whatsapp-automation'
import { parseSender, normaliseStatus, CATEGORY_META } from '@/lib/ai-messages/shared'
import { teRefsOf } from '@/lib/guest-extra-numbers'
import { guestEmailLedger } from '@/lib/guest-email-automation'
import { getCase } from '@/lib/reconfirmation/store'
import { releaseViewFor } from '@/lib/agenda-release/store'

export type PlanState = 'read' | 'delivered' | 'sent' | 'failed' | 'missed' | 'today' | 'upcoming'
export type CallState = 'answered' | 'missed' | 'calling' | 'scheduled' | 'none' | 'upcoming'
export type MailState = 'sent' | 'failed'

export interface ActivityDay {
  date: string        // yyyy-mm-dd
  dayNo: number
  plan: { state: PlanState; at: string | null }
  call: {
    state: CallState
    at: string | null
    attempts: number
    sentiment: string | null
    summary: string | null
    issues: string | null
  }
  /** The daily-plan email copy for this day, when one was recorded. */
  mail: { state: MailState; at: string | null; to: string | null } | null
}

export interface ExtraCall {
  phase: string
  date: string
  state: CallState
  at: string | null
  sentiment: string | null
  summary: string | null
}

/** One automatic touch before or after the trip. */
export type TouchKind = 'message' | 'call' | 'email'
export type TouchState = 'read' | 'delivered' | 'sent' | 'failed' | 'answered' | 'missed' | 'calling' | 'scheduled' | 'cancelled'
export interface PhaseTouch {
  kind: TouchKind
  label: string
  date: string            // yyyy-mm-dd, guest local
  at: string | null       // when it happened / is planned
  state: TouchState
  /** Messages: numbers it went to that day. Calls: tries. Emails: 1. */
  count: number
  detail: string | null
  sentiment: string | null
}

export interface GuestActivity {
  today: string
  days: ActivityDay[]
  extras: ExtraCall[]
  pre: PhaseTouch[]
  post: PhaseTouch[]
  callsAvailable: boolean
  stats: {
    plansSent: number
    plansRead: number
    plansFailed: number
    callsAnswered: number
    callsDue: number
    mood: 'positive' | 'neutral' | 'negative' | null
  }
  lastCall: { date: string; dayNo: number | null; label?: string; sentiment: string | null; summary: string; issues: string | null } | null
}

const CONNECTED = new Set(['answered', 'done', 'completed'])
const MISSED = new Set(['missed', 'failed', 'no_answer', 'busy', 'rejected', 'not_approved'])
const CALLING = new Set(['calling', 'in_progress', 'ringing'])
const CANCELLED = new Set(['cancelled', 'canceled', 'skipped', 'paused'])
const PRE_PHASES = new Set(['reconfirm', 'pre_tour', 'reconfirmation'])
const POST_PHASES = new Set(['post_tour', 'posttour', 'post'])
const MAX_DAYS = 31

/** Message categories that are not guest reach (or are already shown per day). */
const SKIP_CATEGORIES = new Set(['daily_plan', 'daily_plan_test', 'desk', 'group_chat', 'agent_digest', 'complaint_alert'])
const TAG_LABEL: Record<string, string> = {
  'PORTAL-WELCOME': 'Trip portal welcome',
  'PORTAL-REMINDER': 'Trip portal reminder',
  'CALL-APPROVAL-REMINDER': 'Allow-calls reminder',
  'AGENDA-D3': 'Confirmed agenda',
  'RECONFIRM': 'Final agenda (reconfirm)',
  'FEEDBACK-REQUEST': 'Feedback invite',
  'QC1': 'QC1 confirmation',
  'QC2': 'QC2 confirmation',
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)
function addDays(day: string, n: number): string {
  return ymd(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000))
}
function todayIn(tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()) } catch { return ymd(new Date()) }
}
function dayIn(d: Date, tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d) } catch { return ymd(d) }
}
function moodOf(s: string | null | undefined): 'positive' | 'neutral' | 'negative' | null {
  const v = (s ?? '').toLowerCase()
  if (!v) return null
  if (/pos|happy|good|great/.test(v)) return 'positive'
  if (/neg|bad|unhappy|angry|poor/.test(v)) return 'negative'
  return 'neutral'
}
const PLAN_RANK: Record<string, number> = { failed: 0, sent: 1, 'sent-queued': 1, delivered: 2, read: 3 }
const TOUCH_RANK: Record<TouchState, number> = {
  read: 9, answered: 9, delivered: 8, sent: 7, calling: 6, scheduled: 5, missed: 2, failed: 1, cancelled: 0,
}
export const bestTouch = (a: TouchState, b: TouchState): TouchState => (TOUCH_RANK[b] > TOUCH_RANK[a] ? b : a)

export async function guestActivity(booking: {
  bookingRef: string
  operationCountry: string | null
  arrivalDate: Date | null
  departureDate: Date | null
}): Promise<GuestActivity | null> {
  if (!booking.arrivalDate || !booking.departureDate) return null
  const ref = booking.bookingRef
  const arrival = ymd(booking.arrivalDate)
  const departure = ymd(booking.departureDate)
  const tz = briefingTimezone(booking.operationCountry as never, ref)
  const today = todayIn(tz)

  const dates: string[] = []
  for (let d = arrival; d <= departure && dates.length < MAX_DAYS; d = addDays(d, 1)) dates.push(d)

  const [outbound, teRefs, ledger, rcase, release, d3Row] = await Promise.all([
    prisma.whatsAppMessage.findMany({
      where: { bookingRef: ref, direction: 'outbound' },
      select: { body: true, status: true, senderName: true, createdAt: true, phone: true },
      orderBy: { createdAt: 'asc' },
      take: 600,
    }).catch(() => []),
    teRefsOf(ref).catch(() => [ref]),
    guestEmailLedger(ref).catch(() => []),
    getCase(ref).catch(() => null),
    releaseViewFor(ref).catch(() => null),
    prisma.systemSetting.findUnique({ where: { key: `agenda_auto_sent_${ref}` } }).catch(() => null),
  ])

  // ── Daily plans ──
  const msgs = outbound.filter(m => m.senderName?.startsWith(TAG_DAILY_BRIEFING))

  // ── AI calls (main registration + extra numbers) ──
  type Sched = { id: bigint; booking_ref: string; call_date: Date; day_no: number; status: string; attempts: number; phase: string | null; scheduled_at: Date | null; last_attempt_at: Date | null; error: string | null }
  type Result = { sentiment: string | null; summary: string | null; issues: string | null; rating?: number | null }
  let sched: Sched[] = []
  let callsAvailable = true
  const fb = new Map<string, Result>()
  try {
    sched = await prisma.tbl_te_call_schedule.findMany({
      where: { booking_ref: { in: teRefs } },
      select: { id: true, booking_ref: true, call_date: true, day_no: true, status: true, attempts: true, phase: true, scheduled_at: true, last_attempt_at: true, error: true },
      orderBy: { call_date: 'asc' },
      take: 200,
    })
    const rows = await prisma.tbl_te_feedback.findMany({
      where: { booking_ref: { in: teRefs } },
      select: { schedule_id: true, sentiment: true, summary: true, issues: true },
      orderBy: { created_at: 'asc' },
      take: 200,
    })
    for (const r of rows) if (r.schedule_id != null) fb.set(String(r.schedule_id), { sentiment: r.sentiment, summary: r.summary, issues: r.issues })
  } catch {
    callsAvailable = false
  }
  // Reconfirmation / after-tour captures live in their own tables.
  if (callsAvailable && sched.length) {
    const [rc, pt] = await Promise.all([
      prisma.tbl_te_reconfirmation.findMany({
        where: { booking_ref: { in: teRefs } },
        select: { schedule_id: true, sentiment: true, summary: true, requested_change: true },
        take: 100,
      }).catch(() => []),
      prisma.tbl_te_post_tour.findMany({
        where: { booking_ref: { in: teRefs } },
        select: { schedule_id: true, sentiment: true, summary: true, improvements: true, rating: true },
        take: 100,
      }).catch(() => []),
    ])
    for (const r of rc) if (r.schedule_id != null) fb.set(String(r.schedule_id), { sentiment: r.sentiment, summary: r.summary, issues: r.requested_change })
    for (const r of pt) if (r.schedule_id != null) fb.set(String(r.schedule_id), { sentiment: r.sentiment, summary: r.summary, issues: r.improvements, rating: r.rating })
  }

  const callStateOf = (s: Sched | undefined, date: string): CallState => {
    if (!s) return date > today ? 'upcoming' : 'none'
    const st = s.status.toLowerCase()
    if (CONNECTED.has(st) || fb.has(String(s.id))) return 'answered'
    if (MISSED.has(st)) return 'missed'
    if (CALLING.has(st)) return 'calling'
    return date < today ? 'missed' : 'scheduled'
  }

  // ── Emails ──
  const dailyMail = new Map<string, ActivityDay['mail']>()
  for (const e of ledger) {
    const m = /^daily:(\d{4}-\d{2}-\d{2})$/.exec(e.key)
    if (m) dailyMail.set(m[1], { state: e.ok ? 'sent' : 'failed', at: e.at, to: e.to })
  }

  const phaseLow = (s: Sched) => (s.phase ?? '').toLowerCase()
  const onTour = sched.filter(s => s.booking_ref === ref && !PRE_PHASES.has(phaseLow(s)) && !POST_PHASES.has(phaseLow(s)))
  const days: ActivityDay[] = dates.map((date, i) => {
    const label = briefingDayLabel(`${date}T00:00:00.000Z`)
    const hits = msgs.filter(m => m.body?.includes(label))
    const best = hits.sort((a, b) => (PLAN_RANK[b.status] ?? 1) - (PLAN_RANK[a.status] ?? 1))[0]
    const planState: PlanState = best
      ? (best.status === 'read' ? 'read' : best.status === 'delivered' ? 'delivered' : best.status === 'failed' ? 'failed' : 'sent')
      : date < today ? 'missed' : date === today ? 'today' : 'upcoming'

    const s = onTour.find(x => ymd(x.call_date) === date)
    const f = s ? fb.get(String(s.id)) : undefined
    return {
      date, dayNo: i + 1,
      plan: { state: planState, at: best?.createdAt.toISOString() ?? null },
      call: {
        state: callStateOf(s, date),
        at: (s?.last_attempt_at ?? s?.scheduled_at)?.toISOString() ?? null,
        attempts: s?.attempts ?? 0,
        sentiment: f?.sentiment ?? null,
        summary: f?.summary?.trim() || null,
        issues: f?.issues?.trim() || null,
      },
      mail: dailyMail.get(date) ?? null,
    }
  })

  // ── Before / after tour ──
  const pre: PhaseTouch[] = []
  const post: PhaseTouch[] = []
  const sideOf = (day: string): 'pre' | 'post' | null => (day < arrival ? 'pre' : day > departure ? 'post' : null)
  const push = (side: 'pre' | 'post' | null, t: PhaseTouch) => { if (side) (side === 'pre' ? pre : post).push(t) }

  // WhatsApp: one row per kind per day, folding the numbers it went to.
  const grouped = new Map<string, { side: 'pre' | 'post'; t: PhaseTouch; phones: Set<string> }>()
  for (const m of outbound) {
    const p = parseSender(m.senderName)
    if (SKIP_CATEGORIES.has(p.category)) continue
    if (p.audience === 'driver' || p.audience === 'staff' || p.audience === 'group') continue
    const day = dayIn(m.createdAt, tz)
    const side = p.category === 'feedback' ? 'post' : sideOf(day)
    if (!side) continue
    const ns = normaliseStatus(m.status)
    const state: TouchState = ns === 'read' || ns === 'delivered' || ns === 'sent' || ns === 'failed' ? ns
      : ns === 'scheduled' || ns === 'held' ? 'scheduled' : 'failed'
    const label = (p.tag && TAG_LABEL[p.tag]) || CATEGORY_META[p.category].label
    const key = `${side}|${label}|${day}`
    const g = grouped.get(key)
    if (g) {
      g.t.state = bestTouch(g.t.state, state)
      g.t.at = m.createdAt.toISOString()
      g.phones.add(String(m.phone ?? '').replace(/\D/g, '').slice(-9))
      g.t.count = g.phones.size
    } else {
      grouped.set(key, {
        side, phones: new Set([String(m.phone ?? '').replace(/\D/g, '').slice(-9)]),
        t: { kind: 'message', label, date: day, at: m.createdAt.toISOString(), state, count: 1, detail: null, sentiment: null },
      })
    }
  }
  grouped.forEach(g => push(g.side, g.t))

  // AI calls: reconfirmation (before) and after-tour (after), every number.
  const extras: ExtraCall[] = []
  for (const s of sched) {
    const ph = phaseLow(s)
    const side = PRE_PHASES.has(ph) ? 'pre' : POST_PHASES.has(ph) ? 'post' : null
    if (!side) continue
    const date = ymd(s.call_date)
    const f = fb.get(String(s.id))
    const st = s.status.toLowerCase()
    const cs = callStateOf(s, date)
    const state: TouchState = cs === 'answered' ? 'answered'
      : CANCELLED.has(st) ? 'cancelled'
      : cs === 'calling' ? 'calling' : cs === 'scheduled' ? 'scheduled' : 'missed'
    const at = (s.last_attempt_at ?? s.scheduled_at)?.toISOString() ?? null
    const extraNo = s.booking_ref !== ref ? ' · extra number' : ''
    const rating = f?.rating != null ? `Rated ${f.rating}/5. ` : ''
    push(side, {
      kind: 'call', label: `${side === 'pre' ? 'Reconfirmation call' : 'After-tour call'}${extraNo}`,
      date, at, state, count: s.attempts,
      detail: (rating + (f?.summary?.trim() ?? '')).trim() || (state === 'missed' ? s.error : null) || null,
      sentiment: f?.sentiment ?? null,
    })
    if (s.booking_ref === ref) {
      extras.push({
        phase: side === 'post' ? 'After tour' : 'Reconfirm',
        date, state: cs, at, sentiment: f?.sentiment ?? null, summary: f?.summary?.trim() || null,
      })
    }
  }

  // Emails: guest-email copies (portal / feedback / other), the confirmed
  // agenda, and the reconfirmation desk's mails.
  const mailDay = (iso: string) => dayIn(new Date(iso), tz)
  for (const e of ledger) {
    if (e.key.startsWith('daily:')) {
      const d = e.key.slice(6)
      if (dates.includes(d)) continue // shown in its day column
    }
    const label = e.key === 'feedback' ? 'Feedback email'
      : e.key.startsWith('portal:') ? `Trip portal email (${e.key.slice(7)})`
      : e.key.startsWith('daily:') ? `Daily plan email · ${e.key.slice(6)}`
      : `Email · ${e.key}`
    const side = e.key === 'feedback' ? 'post' : (sideOf(mailDay(e.at)) ?? (e.key.startsWith('portal:') ? 'pre' : null))
    push(side, {
      kind: 'email', label, date: mailDay(e.at), at: e.at, state: e.ok ? 'sent' : 'failed', count: 1,
      detail: e.ok ? (e.to ? `to ${e.to}` : null) : (e.error ?? 'failed'), sentiment: null,
    })
  }
  const ls = release?.lastSend ?? null
  if (ls?.email) {
    push('pre', {
      kind: 'email', label: 'Confirmed agenda email', date: mailDay(ls.at), at: ls.at,
      state: ls.email.ok ? 'sent' : 'failed', count: 1,
      detail: ls.email.ok ? (ls.email.to ? `to ${ls.email.to}` : null) : (ls.email.error ?? 'failed'), sentiment: null,
    })
  } else if (d3Row?.value && !Number.isNaN(Date.parse(d3Row.value))) {
    push('pre', { kind: 'email', label: 'Agenda email (D-3)', date: mailDay(d3Row.value), at: d3Row.value, state: 'sent', count: 1, detail: null, sentiment: null })
  }
  if (rcase?.fallback?.email) {
    const e = rcase.fallback.email
    push('pre', {
      kind: 'email', label: 'Final agenda email (reconfirm)', date: mailDay(rcase.fallback.at), at: rcase.fallback.at,
      state: e.ok ? 'sent' : 'failed', count: 1, detail: e.ok ? (e.to ? `to ${e.to}` : null) : (e.error ?? 'failed'), sentiment: null,
    })
  }
  if (rcase?.confirmMail && !rcase.confirmMail.skipped) {
    const e = rcase.confirmMail
    push('pre', {
      kind: 'email', label: 'Tour reconfirmed email', date: mailDay(e.at), at: e.at,
      state: e.ok ? 'sent' : 'failed', count: 1, detail: e.ok ? (e.to ? `to ${e.to}` : null) : (e.error ?? 'failed'), sentiment: null,
    })
  }

  const byTime = (a: PhaseTouch, b: PhaseTouch) => (a.at ?? a.date).localeCompare(b.at ?? b.date)
  pre.sort(byTime)
  post.sort(byTime)

  // ── Stats (every phase counts towards the AI-call tile) ──
  const answered = days.filter(d => d.call.state === 'answered')
  const sideCalls = [...pre, ...post].filter(t => t.kind === 'call')
  const answeredAll: { date: string; dayNo: number | null; label?: string; sentiment: string | null; summary: string | null; issues: string | null }[] = [
    ...answered.map(d => ({ date: d.date, dayNo: d.dayNo, sentiment: d.call.sentiment, summary: d.call.summary, issues: d.call.issues })),
    ...sideCalls.filter(t => t.state === 'answered').map(t => ({ date: t.date, dayNo: null, label: t.label, sentiment: t.sentiment, summary: t.detail, issues: null })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  const moods = answeredAll.map(c => moodOf(c.sentiment)).filter(Boolean)
  const lastAnswered = [...answeredAll].reverse().find(c => c.summary)
  return {
    today, days, extras, pre, post, callsAvailable,
    stats: {
      plansSent: days.filter(d => ['sent', 'delivered', 'read'].includes(d.plan.state)).length,
      plansRead: days.filter(d => d.plan.state === 'read').length,
      plansFailed: days.filter(d => d.plan.state === 'failed').length,
      callsAnswered: answeredAll.length,
      callsDue: days.filter(d => d.date <= today && d.call.state !== 'none').length
        + sideCalls.filter(t => t.date <= today && t.state !== 'cancelled' && t.state !== 'scheduled').length,
      mood: moods.length ? moods[moods.length - 1]! : null,
    },
    lastCall: lastAnswered
      ? { date: lastAnswered.date, dayNo: lastAnswered.dayNo, label: lastAnswered.label, sentiment: lastAnswered.sentiment, summary: lastAnswered.summary!, issues: lastAnswered.issues }
      : null,
  }
}
