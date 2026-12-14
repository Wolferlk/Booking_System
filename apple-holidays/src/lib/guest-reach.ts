/**
 * Guest Reach 360 — everything the system does to reach the people on one
 * booking, in one read (the "Expand" view of the Guest Autopilot panel).
 *
 *   numbers     every WhatsApp / phone number tied to the booking (guest main,
 *               guest extras, agent, guest phone, passenger contacts) with what
 *               it receives (auto messages / AI calls), its "Allow calls"
 *               permission, its AI-call registration and its message stats
 *   milestones  the pre-arrival countdown and after: D-7 reconfirmation,
 *               D-3 agenda email, D-1 first daily plan, the trip days,
 *               departure feedback, after-tour call
 *   messages    outbound automatic + desk messages and the guest's replies
 *   calls       every AI call (reconfirm, on-tour, after-tour; main + extra numbers)
 *   emails      agenda / reconfirmation emails the automations recorded
 *
 * Read-only: it sends nothing and writes nothing. Every source is optional —
 * a missing table or a bad row just leaves that part empty.
 */
import { prisma } from '@/lib/prisma'
import { briefingDayLabel } from '@/lib/whatsapp'
import { briefingTimezone } from '@/lib/customer-whatsapp-automation'
import { getContactReach } from '@/lib/contact-reach'
import { messageTargetsFor, callDigitsFor, type GuestRoute } from '@/lib/guest-route'
import { getExtraNumbers, teExtraRef } from '@/lib/guest-extra-numbers'
import { getApprovalEntry } from '@/lib/te/call-approvals'
import { getGuestAutoSwitches, getEngageJourney } from '@/lib/guest-auto-switches'
import { getCase, getSettings as getReconfirmSettings } from '@/lib/reconfirmation/store'
import { parseSender, normaliseStatus, type CategoryKey, type MsgStatus } from '@/lib/ai-messages/shared'
import { releaseViewFor } from '@/lib/agenda-release/store'

// Same values as lib/agenda-auto-send.ts — copied, not imported, so this read
// does not load the agenda mailer / PDF renderer.
const AGENDA_LEAD_DAYS = Number(process.env.AGENDA_AUTO_EMAIL_LEAD_DAYS ?? '3')
const SETTING_AGENDA_AUTO_EMAIL = 'auto_agenda_email_enabled'

// ─── Types (the client imports these as types only) ──────────────────────────

export type RoleKind = 'guest-main' | 'guest-extra' | 'agent' | 'guest-phone' | 'passenger'
export type ApprovalState = 'approved' | 'requested' | 'not_requested'
export type CallState = 'answered' | 'missed' | 'calling' | 'scheduled' | 'cancelled'
export type MilestoneState = 'done' | 'partial' | 'failed' | 'due' | 'upcoming' | 'skipped' | 'off'

export interface ReachNumber {
  key: string            // international digits
  roles: { kind: RoleKind; label: string }[]
  getsMessages: boolean
  getsCalls: boolean
  approval: { state: ApprovalState; requestedAt: string | null; approvedAt: string | null; requestedBy: string | null }
  aiService: { ref: string; status: string | null } | null
  stats: {
    sent: number; delivered: number; read: number; failed: number
    replies: number; lastOutAt: string | null; lastInAt: string | null; lastReply: string | null
  }
}

export interface ReachMessage {
  id: string
  at: string
  direction: 'out' | 'in'
  numberKey: string | null
  phone: string
  category: CategoryKey | 'reply'
  auto: boolean
  status: MsgStatus
  snippet: string
  staff: string | null
}

export interface ReachCall {
  id: string
  ref: string
  numberKey: string | null
  phase: 'reconfirm' | 'on-tour' | 'after-tour'
  dayNo: number | null
  date: string
  at: string | null
  state: CallState
  rawStatus: string
  attempts: number
  error: string | null
  sentiment: string | null
  summary: string | null
  issues: string | null
}

export interface ReachChannel { kind: 'call' | 'email' | 'whatsapp'; label: string; state: 'done' | 'failed' | 'pending' | 'skipped' }

export interface ReachMilestone {
  key: 'd7' | 'd3' | 'd1' | 'trip' | 'departure' | 'after'
  badge: string          // D-7 / D-3 …
  title: string
  date: string | null    // planned yyyy-mm-dd
  state: MilestoneState
  headline: string
  detail: string | null
  at: string | null
  channels: ReachChannel[]
}

export interface ReachEmail {
  kind: 'd3-agenda' | 'reconfirm-final'
  title: string
  at: string
  to: string | null
  cc: string[]
  ok: boolean
  detail: string | null
}

/** The D-7 reconfirmation case, for the 360 "do it now" buttons. */
export interface ReachReconfirm {
  hasCase: boolean
  stage: string | null
  tries: number
  maxTries: number
  /** A number the AI can ring, and AI calls on for this booking. */
  canCall: boolean
  /** Channels of the last final-agenda send that failed. */
  lastFailed: 'email' | 'whatsapp' | 'both' | null
  attention: string | null
  /** Settings → WhatsApp reply reconfirm. */
  waReplyOn: boolean
  waReply: { state: string; deadline: string; reply: string | null; alert: string | null } | null
}

export interface GuestReach {
  bookingRef: string
  today: string
  timezone: string
  arrival: string | null
  departure: string | null
  route: GuestRoute
  switches: { messages: boolean; calls: boolean }
  briefing: { enabled: boolean; time: string }
  contactEmail: string | null
  agentEmail: string | null
  numbers: ReachNumber[]
  milestones: ReachMilestone[]
  messages: ReachMessage[]
  calls: ReachCall[]
  emails: ReachEmail[]
  reconfirm: ReachReconfirm
  totals: {
    numbers: number; autoSent: number; read: number; failed: number; replies: number
    callsAnswered: number; callsPlaced: number; approved: number; approvalsAsked: number
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const DAY = 86_400_000
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (day: string, n: number) => ymd(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY))
const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')
function todayIn(tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()) } catch { return ymd(new Date()) }
}
/** Same number? Exact digits, or the same last 9 digits (one side stored without a country code). */
function sameNumber(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  return a.length >= 9 && b.length >= 9 && a.slice(-9) === b.slice(-9)
}

const CONNECTED = new Set(['answered', 'done', 'completed'])
const MISSED = new Set(['missed', 'failed', 'no_answer', 'busy', 'rejected', 'not_approved'])
const CALLING = new Set(['calling', 'in_progress', 'ringing'])
const CANCELLED = new Set(['cancelled', 'canceled', 'skipped', 'paused'])

function phaseOf(p: string | null | undefined): ReachCall['phase'] {
  const v = (p ?? '').toLowerCase()
  if (/post/.test(v)) return 'after-tour'
  if (/reconf|pre_tour/.test(v)) return 'reconfirm'
  return 'on-tour'
}

// ─── Build ───────────────────────────────────────────────────────────────────

export async function getGuestReach(bookingRef: string): Promise<GuestReach | null> {
  const booking = await prisma.booking.findUnique({
    where: { bookingRef },
    select: {
      bookingRef: true, status: true, operationCountry: true, arrivalDate: true, departureDate: true,
      contactWhatsapp: true, contactPhone: true, contactEmail: true,
      agentWhatsapp: true, agentPhone: true, agentEmail: true, agent: true,
      passengers: { select: { name: true, isLead: true, contact: true } },
      tourAgenda: { select: { _count: { select: { items: true } } } },
    },
  })
  if (!booking) return null

  const tz = briefingTimezone(booking.operationCountry, booking.bookingRef)
  const today = todayIn(tz)
  const arrival = booking.arrivalDate ? ymd(booking.arrivalDate) : null
  const departure = booking.departureDate ? ymd(booking.departureDate) : null

  const [reach, targets, callDigits, extras, switches, journey, rcase, d3Row, d3Toggle, release] = await Promise.all([
    getContactReach(booking),
    messageTargetsFor(bookingRef, booking).catch(() => []),
    callDigitsFor(bookingRef, booking).catch(() => null),
    getExtraNumbers(bookingRef).catch(() => []),
    getGuestAutoSwitches(bookingRef).catch(() => ({ messages: true, calls: true })),
    getEngageJourney(bookingRef).catch(() => null),
    getCase(bookingRef).catch(() => null),
    prisma.systemSetting.findUnique({ where: { key: `agenda_auto_sent_${bookingRef}` } }).catch(() => null),
    prisma.systemSetting.findUnique({ where: { key: SETTING_AGENDA_AUTO_EMAIL } }).catch(() => null),
    releaseViewFor(bookingRef).catch(() => null),
  ])
  const rSettings = await getReconfirmSettings().catch(() => null)

  // ── Numbers ──
  const numbers: ReachNumber[] = []
  const find = (d: string) => numbers.find(n => sameNumber(n.key, d))
  const addNumber = (raw: string | null | undefined, kind: RoleKind, label: string) => {
    const d = digits(raw)
    if (d.length < 6) return
    const hit = find(d)
    if (hit) { if (!hit.roles.some(r => r.kind === kind && r.label === label)) hit.roles.push({ kind, label }); return }
    numbers.push({
      key: d, roles: [{ kind, label }], getsMessages: false, getsCalls: false,
      approval: { state: 'not_requested', requestedAt: null, approvedAt: null, requestedBy: null },
      aiService: null,
      stats: { sent: 0, delivered: 0, read: 0, failed: 0, replies: 0, lastOutAt: null, lastInAt: null, lastReply: null },
    })
  }
  addNumber(booking.contactWhatsapp, 'guest-main', 'Guest WhatsApp')
  for (const x of extras) addNumber(x.phone, 'guest-extra', `Guest extra #${x.slot - 1}`)
  addNumber(booking.agentWhatsapp, 'agent', booking.agent ? `Agent · ${booking.agent}` : 'Agent WhatsApp')
  addNumber(booking.agentPhone, 'agent', 'Agent phone')
  addNumber(booking.contactPhone, 'guest-phone', 'Guest phone')
  for (const p of booking.passengers) {
    if (p.contact) addNumber(p.contact, 'passenger', p.isLead ? `Lead · ${p.name ?? ''}`.trim() : (p.name ?? 'Passenger'))
  }

  for (const t of targets) { const n = find(digits(t.phone)); if (n) n.getsMessages = switches.messages }
  if (callDigits) { const n = find(callDigits); if (n) n.getsCalls = switches.calls }

  // AI-call registrations: main ref + one per extra number.
  const teRefs = [bookingRef, ...extras.map(x => teExtraRef(bookingRef, x.slot))]
  const services = await prisma.tbl_te_service.findMany({
    where: { booking_ref: { in: teRefs } },
    select: { id: true, booking_ref: true, status: true, call_phone: true, customer_phone: true },
  }).catch(() => [])
  for (const s of services) {
    const d = digits(s.call_phone || s.customer_phone)
    const extra = extras.find(x => teExtraRef(bookingRef, x.slot) === s.booking_ref)
    const n = (extra && find(digits(extra.phone))) || (d ? find(d) : undefined)
    if (!n) continue
    n.aiService = { ref: s.booking_ref, status: s.status }
    if (['active'].includes(s.status.toLowerCase()) && switches.calls) n.getsCalls = true
  }

  // "Allow WhatsApp calls" permission, per number.
  await Promise.all(numbers.map(async n => {
    const e = await getApprovalEntry(n.key).catch(() => null)
    const journeyHere = journey && sameNumber(digits(journey.phone), n.key) ? journey : null
    const approvedAt = e?.approvedAt ?? journeyHere?.approval.allowedAt ?? null
    const requestedAt = e?.requestedAt ?? journeyHere?.approval.requestedAt ?? null
    n.approval = {
      state: approvedAt ? 'approved' : requestedAt ? 'requested' : 'not_requested',
      requestedAt: requestedAt ? new Date(requestedAt).toISOString() : null,
      approvedAt: approvedAt ? new Date(approvedAt).toISOString() : null,
      requestedBy: e?.requestedBy ?? journeyHere?.startedBy ?? null,
    }
  }))

  // ── Messages ──
  const variants = numbers.flatMap(n => [n.key, `+${n.key}`])
  const since = new Date(Date.parse(`${arrival ?? today}T00:00:00Z`) - 90 * DAY)
  const [own, inbound] = await Promise.all([
    prisma.whatsAppMessage.findMany({
      where: { bookingRef },
      select: { id: true, phone: true, direction: true, body: true, status: true, senderName: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 500,
    }).catch(() => []),
    variants.length
      ? prisma.whatsAppMessage.findMany({
          where: { phone: { in: variants }, direction: 'inbound', createdAt: { gte: since } },
          select: { id: true, phone: true, direction: true, body: true, status: true, senderName: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 200,
        }).catch(() => [])
      : Promise.resolve([]),
  ])
  const seen = new Set<string>()
  const messages: ReachMessage[] = []
  for (const m of [...own, ...inbound]) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    const out = m.direction !== 'inbound'
    const d = digits(m.phone)
    const n = find(d)
    const parsed = out ? parseSender(m.senderName) : null
    // Staff-only / driver copies are not guest reach.
    if (parsed && (parsed.audience === 'driver' || parsed.audience === 'staff' || parsed.category === 'group_chat')) continue
    messages.push({
      id: m.id,
      at: m.createdAt.toISOString(),
      direction: out ? 'out' : 'in',
      numberKey: n?.key ?? null,
      phone: d,
      category: parsed ? parsed.category : 'reply',
      auto: parsed ? parsed.category !== 'desk' : false,
      status: normaliseStatus(m.status),
      snippet: String(m.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 220),
      staff: parsed?.staff ?? null,
    })
    if (n) {
      const s = n.stats
      if (out) {
        const st = normaliseStatus(m.status)
        if (st === 'failed') s.failed++
        else { s.sent++; if (st === 'delivered') s.delivered++; if (st === 'read') { s.read++; s.delivered++ } }
        if (!s.lastOutAt || m.createdAt.toISOString() > s.lastOutAt) s.lastOutAt = m.createdAt.toISOString()
      } else {
        s.replies++
        if (!s.lastInAt || m.createdAt.toISOString() > s.lastInAt) {
          s.lastInAt = m.createdAt.toISOString()
          s.lastReply = String(m.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 140) || null
        }
      }
    }
  }
  messages.sort((a, b) => b.at.localeCompare(a.at))

  // ── Calls ──
  const svcById = new Map(services.map(s => [String(s.id), s]))
  const calls: ReachCall[] = []
  try {
    const [sched, fb] = await Promise.all([
      prisma.tbl_te_call_schedule.findMany({
        where: { booking_ref: { in: teRefs } },
        select: { id: true, service_id: true, booking_ref: true, call_date: true, day_no: true, status: true, attempts: true, phase: true, scheduled_at: true, last_attempt_at: true, error: true },
        orderBy: { call_date: 'asc' },
        take: 200,
      }),
      prisma.tbl_te_feedback.findMany({
        where: { booking_ref: { in: teRefs } },
        select: { schedule_id: true, sentiment: true, summary: true, issues: true },
        take: 200,
      }),
    ])
    const fbBy = new Map(fb.filter(f => f.schedule_id != null).map(f => [String(f.schedule_id), f]))
    for (const s of sched) {
      const f = fbBy.get(String(s.id))
      const st = s.status.toLowerCase()
      const date = ymd(s.call_date)
      const state: CallState =
        CONNECTED.has(st) || f ? 'answered'
        : MISSED.has(st) ? 'missed'
        : CALLING.has(st) ? 'calling'
        : CANCELLED.has(st) ? 'cancelled'
        : date < today ? 'missed' : 'scheduled'
      const svc = svcById.get(String(s.service_id))
      const extra = extras.find(x => teExtraRef(bookingRef, x.slot) === s.booking_ref)
      const n = extra ? find(digits(extra.phone)) : find(digits(svc?.call_phone || svc?.customer_phone))
      calls.push({
        id: String(s.id), ref: s.booking_ref, numberKey: n?.key ?? null,
        phase: phaseOf(s.phase), dayNo: phaseOf(s.phase) === 'on-tour' ? s.day_no : null,
        date, at: (s.last_attempt_at ?? s.scheduled_at)?.toISOString() ?? null,
        state, rawStatus: s.status, attempts: s.attempts, error: s.error,
        sentiment: f?.sentiment ?? null, summary: f?.summary?.trim() || null, issues: f?.issues?.trim() || null,
      })
    }
  } catch { /* AI-call tables not on this database */ }

  // ── Emails ──
  const emails: ReachEmail[] = []
  if (d3Row?.value) {
    emails.push({
      kind: 'd3-agenda', title: `D-${AGENDA_LEAD_DAYS} tour confirmation · agenda PDF`, at: d3Row.value,
      to: booking.contactEmail, cc: [], ok: true, detail: null,
    })
  }
  if (rcase?.fallback?.email) {
    const e = rcase.fallback.email
    emails.push({
      kind: 'reconfirm-final', title: 'D-7 final agenda (reconfirmation fallback)', at: rcase.fallback.at,
      to: e.to, cc: e.cc ?? [], ok: e.ok, detail: e.error ?? (e.source ? `to the ${e.source}` : null),
    })
  }

  // ── Milestones ──
  const milestones: ReachMilestone[] = []
  const past = (d: string | null) => !!d && d < today
  const isToday = (d: string | null) => !!d && d === today

  // D-7 — reconfirmation desk
  {
    const date = arrival ? addDays(arrival, -7) : null
    const rCalls = calls.filter(c => c.phase === 'reconfirm')
    const channels: ReachChannel[] = []
    let state: MilestoneState = past(date) || isToday(date) ? 'due' : 'upcoming'
    let headline = date ? 'Reconfirmation call opens on this day' : 'No arrival date'
    let detail: string | null = 'AI call up to 3 tries → if not reached, the final agenda goes by email + WhatsApp.'
    let at: string | null = null
    if (rcase) {
      const tries = rcase.attempts?.length ?? 0
      const answered = rcase.attempts?.some(a => a.result === 'answered')
      channels.push({ kind: 'call', label: `AI call · ${tries} ${tries === 1 ? 'try' : 'tries'}`, state: answered ? 'done' : tries ? 'failed' : 'pending' })
      if (rcase.fallback) {
        channels.push({ kind: 'email', label: rcase.fallback.email ? (rcase.fallback.email.ok ? `Email → ${rcase.fallback.email.to ?? ''}` : 'Email failed') : 'No email', state: rcase.fallback.email ? (rcase.fallback.email.ok ? 'done' : 'failed') : 'skipped' })
        const was = rcase.fallback.whatsapp ?? []
        channels.push({ kind: 'whatsapp', label: was.length ? `WhatsApp ×${was.filter(w => w.ok).length}/${was.length}` : 'No WhatsApp', state: was.some(w => w.ok) ? 'done' : was.length ? 'failed' : 'skipped' })
      }
      at = rcase.done?.at ?? rcase.fallback?.at ?? rcase.attempts?.[rcase.attempts.length - 1]?.at ?? rcase.openedAt
      switch (rcase.stage) {
        case 'DONE': state = 'done'; headline = `Reconfirmed · ${String(rcase.done?.method ?? '').replace(/_/g, ' ').toLowerCase()}`; detail = rcase.done?.summary ?? rcase.done?.note ?? null; break
        case 'CALLING': case 'QUEUED': state = 'due'; headline = rcase.stage === 'QUEUED' ? 'Opened · first call not placed yet' : `Calling · try ${tries} of 3`; break
        case 'FALLBACK_PENDING': state = 'partial'; headline = 'Calls exhausted · final agenda still to send'; break
        case 'AWAITING_REPLY': state = 'due'; headline = 'Asked on WhatsApp · waiting for the guest to reply YES'
          detail = rcase.waReply ? `Waiting until ${new Date(rcase.waReply.deadline).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz })}. YES = reconfirmed; any other reply or none → team email.` : detail
          break
        case 'FAILED': state = 'failed'; headline = 'Could not reach anyone · needs a human'; break
        case 'PAUSED': state = 'off'; headline = 'Paused by staff'; break
        case 'EXCLUDED': state = 'skipped'; headline = 'Taken off the reconfirmation desk'; break
        case 'EXPIRED': state = 'failed'; headline = 'Trip started before it was reconfirmed'; break
      }
      if (rcase.attention?.text) detail = rcase.attention.text
      if (rcase.waReply?.reply && (rcase.stage === 'FAILED' || rcase.stage === 'DONE')) detail = `Guest replied: "${rcase.waReply.reply.text}"${rcase.stage === 'FAILED' && rcase.attention?.text ? ` — ${rcase.attention.text}` : ''}`
    } else if (rCalls.length) {
      const ok = rCalls.some(c => c.state === 'answered')
      channels.push({ kind: 'call', label: `AI call · ${rCalls.length}`, state: ok ? 'done' : rCalls.some(c => c.state === 'missed') ? 'failed' : 'pending' })
      state = ok ? 'done' : state
      headline = ok ? 'Reconfirmed by AI call' : headline
    } else if (past(date)) {
      state = 'skipped'; headline = 'No reconfirmation case was opened'
    }
    milestones.push({ key: 'd7', badge: 'D-7', title: 'Reconfirmation', date, state, headline, detail, at, channels })
  }

  // D-3 — the CONFIRMED agenda (TE seal) by email + WhatsApp (lib/agenda-release).
  if (release) {
    const r = release
    const map: Record<string, MilestoneState> = {
      SENT: 'done', COVERED: 'done', PARTIAL: 'partial', FAILED: 'failed', MISSED: 'failed', HELD: 'failed',
      NO_CONTACT: 'failed', DUE: 'due', SCHEDULED: 'upcoming', AWAITING_CONFIRM: 'due', NO_AGENDA: 'due',
      OFF: 'off', NOT_APPLICABLE: 'skipped',
    }
    const ls = r.lastSend
    const channels: ReachChannel[] = ls
      ? [
          ...(ls.email ? [{ kind: 'email' as const, label: ls.email.ok ? `Email → ${ls.email.to ?? ''}` : 'Email failed', state: (ls.email.ok ? 'done' : 'failed') as ReachChannel['state'] }] : []),
          ...ls.whatsapp.map(w => ({ kind: 'whatsapp' as const, label: `WhatsApp ${w.who} +${w.phone}`, state: (w.ok ? 'done' : 'failed') as ReachChannel['state'] })),
        ]
      : [
          ...(r.recipients.email ? [{ kind: 'email' as const, label: `Email → ${r.recipients.email}`, state: 'pending' as ReachChannel['state'] }] : []),
          ...r.recipients.whatsapp.map(w => ({ kind: 'whatsapp' as const, label: `WhatsApp ${w.who} +${w.phone}`, state: 'pending' as ReachChannel['state'] })),
        ]
    milestones.push({
      key: 'd3', badge: `D-${r.settings.leadDays}`, title: 'Confirmed agenda', date: r.dueDate,
      state: map[r.state] ?? 'upcoming', headline: r.headline,
      detail: r.detail ?? 'Only an agenda TE has confirmed goes to the guest — email + WhatsApp.',
      at: ls?.at ?? d3Row?.value ?? null,
      channels,
    })
  } else {
    const date = arrival ? addDays(arrival, -AGENDA_LEAD_DAYS) : null
    milestones.push({
      key: 'd3', badge: `D-${AGENDA_LEAD_DAYS}`, title: 'Confirmed agenda', date,
      state: d3Toggle?.value === 'false' ? 'off' : d3Row?.value ? 'done' : 'upcoming',
      headline: d3Row?.value ? 'Agenda sent' : 'Goes once TE confirms the agenda',
      detail: 'Only an agenda TE has confirmed goes to the guest — email + WhatsApp.',
      at: d3Row?.value ?? null,
      channels: [],
    })
  }

  // D-1 — the Day 1 daily plan (sent the evening before when the send time is noon or later)
  {
    const sendsEve = Number(reach.briefing.time.slice(0, 2)) >= 12
    const date = arrival ? (sendsEve ? addDays(arrival, -1) : arrival) : null
    const label = arrival ? briefingDayLabel(`${arrival}T00:00:00.000Z`) : null
    const plans = label ? own.filter(m => m.direction !== 'inbound' && parseSender(m.senderName).category === 'daily_plan' && m.body?.includes(label)) : []
    const okPlans = plans.filter(p => normaliseStatus(p.status) !== 'failed')
    const read = okPlans.some(p => normaliseStatus(p.status) === 'read')
    let state: MilestoneState, headline: string
    if (!switches.messages || !reach.briefing.enabled) { state = 'off'; headline = 'Daily plans are switched off' }
    else if (okPlans.length) { state = 'done'; headline = `Day 1 plan sent to ${okPlans.length} number${okPlans.length === 1 ? '' : 's'}${read ? ' · read' : ''}` }
    else if (plans.length) { state = 'failed'; headline = 'Day 1 plan failed to send' }
    else if (past(date)) { state = 'failed'; headline = 'No Day 1 plan went out' }
    else { state = isToday(date) ? 'due' : 'upcoming'; headline = `Day 1 plan at ${reach.briefing.time} (${tz.split('/').pop()?.replace(/_/g, ' ')})` }
    milestones.push({
      key: 'd1', badge: sendsEve ? 'D-1' : 'D0', title: 'First daily plan', date, state, headline,
      detail: `WhatsApp to ${targets.length || 0} number${targets.length === 1 ? '' : 's'} on the message route.`,
      at: okPlans[0]?.createdAt.toISOString() ?? null,
      channels: [{ kind: 'whatsapp', label: 'Daily plan', state: okPlans.length ? 'done' : plans.length || past(date) ? 'failed' : 'pending' }],
    })
  }

  // Trip days — daily plans + on-tour calls
  {
    const plans = messages.filter(m => m.direction === 'out' && m.category === 'daily_plan')
    const tourCalls = calls.filter(c => c.phase === 'on-tour')
    const answered = tourCalls.filter(c => c.state === 'answered').length
    const nights = arrival && departure ? Math.round((Date.parse(departure) - Date.parse(arrival)) / DAY) : 0
    const state: MilestoneState = !arrival ? 'upcoming' : today < arrival ? 'upcoming' : departure && today > departure ? (plans.length ? 'done' : 'failed') : 'due'
    milestones.push({
      key: 'trip', badge: 'TRIP', title: `On tour · ${nights + 1} days`, date: arrival, state,
      headline: `${plans.filter(p => p.status !== 'failed').length} daily plans · ${answered}/${tourCalls.length} calls answered`,
      detail: null, at: null,
      channels: [
        { kind: 'whatsapp', label: `${plans.length} plans`, state: plans.length ? 'done' : 'pending' },
        { kind: 'call', label: `${answered}/${tourCalls.length} calls`, state: answered ? 'done' : tourCalls.some(c => c.state === 'missed') ? 'failed' : 'pending' },
      ],
    })
  }

  // Departure — feedback request
  {
    const fb = messages.filter(m => m.direction === 'out' && m.category === 'feedback')
    const ok = fb.filter(m => m.status !== 'failed')
    let state: MilestoneState, headline: string
    if (!switches.messages || !reach.feedback.enabled) { state = 'off'; headline = 'Feedback request switched off' }
    else if (ok.length) { state = 'done'; headline = `Feedback link sent${ok.some(m => m.status === 'read') ? ' · read' : ''}` }
    else if (fb.length) { state = 'failed'; headline = 'Feedback request failed' }
    else if (past(departure)) { state = 'failed'; headline = 'No feedback request went out' }
    else { state = isToday(departure) ? 'due' : 'upcoming'; headline = 'Feedback link on departure day' }
    milestones.push({
      key: 'departure', badge: 'DEP', title: 'Feedback request', date: departure, state, headline, detail: null,
      at: ok[0]?.at ?? null,
      channels: [{ kind: 'whatsapp', label: 'Feedback link', state: ok.length ? 'done' : fb.length || past(departure) ? 'failed' : 'pending' }],
    })
  }

  // After tour — post-tour AI call
  {
    const post = calls.filter(c => c.phase === 'after-tour')
    const c = post[post.length - 1]
    const state: MilestoneState = !c ? 'skipped' : c.state === 'answered' ? 'done' : c.state === 'missed' ? 'failed' : c.state === 'cancelled' ? 'off' : 'upcoming'
    milestones.push({
      key: 'after', badge: 'AFTER', title: 'After-tour call', date: c?.date ?? null, state,
      headline: !c ? 'No after-tour call scheduled' : c.state === 'answered' ? 'Guest answered' : c.state === 'missed' ? `Not answered · ${c.attempts} tries` : 'Scheduled',
      detail: c?.summary ?? null, at: c?.at ?? null,
      channels: [{ kind: 'call', label: 'AI call', state: !c ? 'skipped' : c.state === 'answered' ? 'done' : c.state === 'missed' ? 'failed' : 'pending' }],
    })
  }

  const outAuto = messages.filter(m => m.direction === 'out' && m.auto)
  return {
    bookingRef, today, timezone: tz, arrival, departure,
    route: reach.route,
    switches: { messages: switches.messages, calls: switches.calls },
    briefing: { enabled: reach.briefing.enabled, time: reach.briefing.time },
    contactEmail: booking.contactEmail, agentEmail: booking.agentEmail,
    numbers, milestones, messages, calls, emails,
    reconfirm: (() => {
      const fb = rcase?.fallback
      const emailFailed = !!fb?.email && !fb.email.ok
      const waFailed = !!fb?.whatsapp?.some(w => !w.ok) && !fb?.whatsapp?.some(w => w.ok)
      const w = rcase?.waReply
      return {
        hasCase: !!rcase,
        stage: rcase?.stage ?? null,
        tries: rcase?.attempts?.filter(a => !a.waived).length ?? 0,
        maxTries: rSettings?.maxAttempts ?? 3,
        canCall: !!callDigits && switches.calls,
        lastFailed: emailFailed && waFailed ? 'both' : emailFailed ? 'email' : waFailed ? 'whatsapp' : null,
        attention: rcase?.attention?.text ?? null,
        waReplyOn: !!rSettings?.waReplyReconfirm,
        waReply: w ? { state: w.state, deadline: w.deadline, reply: w.reply?.text ?? null, alert: w.alert ? `${w.alert.status}${w.alert.note ? ` — ${w.alert.note}` : ''}` : null } : null,
      }
    })(),
    totals: {
      numbers: numbers.length,
      autoSent: outAuto.filter(m => m.status !== 'failed').length,
      read: outAuto.filter(m => m.status === 'read').length,
      failed: outAuto.filter(m => m.status === 'failed').length,
      replies: messages.filter(m => m.direction === 'in').length,
      callsAnswered: calls.filter(c => c.state === 'answered').length,
      callsPlaced: calls.filter(c => c.state === 'answered' || c.state === 'missed' || c.attempts > 0).length,
      approved: numbers.filter(n => n.approval.state === 'approved').length,
      approvalsAsked: numbers.filter(n => n.approval.state !== 'not_requested').length,
    },
  }
}
