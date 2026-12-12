/**
 * Activity Check → Final Agenda — the register. Read-only.
 *
 * Joins every booking in the date window (arrival / departure / created / on
 * tour / final-agenda-sent basis) with its Reconfirmation-desk case
 * (`system_settings` → `reconfirm_case:<REF>`) and flattens what the final
 * agenda send did: when, why, to whom, by which channel, and whether it reached
 * a guest or agent.
 *
 * Only `findMany` is issued here — no write path exists in this feature.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { bookingSourceOf } from '@/lib/booking-source'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { countryClause, type SessionScope } from '@/lib/activity-check'
import { CASE_PREFIX, daysBetween, localDate, tzOffsetMin } from '@/lib/reconfirmation/store'
import { countedTries, type ReconfirmCase } from '@/lib/reconfirmation/types'
import { computeReadiness } from '@/lib/booking-readiness'
import { loadReconfirmDelays, type ReconfirmDelay } from '@/lib/reconfirm-delay'
import {
  DATE_BASES, MAX_ROWS, MAX_WINDOW_DAYS, shiftDay,
  type DateBasis, type FaPayload, type FaRow, type FaStatus,
} from '@/lib/final-agenda-shared'

const HIDDEN_STATUSES = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']
const COLOMBO = 330
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

export interface FaQuery {
  basis: DateBasis
  from: string
  to: string
  country: string
  includeCancelled: boolean
}

export type FaScope = SessionScope

export function parseFaQuery(sp: URLSearchParams): FaQuery {
  const today = localDate(COLOMBO)
  const basis = (DATE_BASES as string[]).includes(sp.get('basis') ?? '') ? (sp.get('basis') as DateBasis) : 'arrival'
  let from = ISO_DAY.test(sp.get('from') ?? '') ? sp.get('from')! : shiftDay(today, -7)
  let to = ISO_DAY.test(sp.get('to') ?? '') ? sp.get('to')! : shiftDay(today, 14)
  if (to < from) [from, to] = [to, from]
  if (daysBetween(from, to) > MAX_WINDOW_DAYS) to = shiftDay(from, MAX_WINDOW_DAYS)
  return {
    basis, from, to,
    country: (sp.get('country') ?? '').trim().toUpperCase(),
    includeCancelled: sp.get('cancelled') === '1',
  }
}

/** Colombo-day window as UTC instants (created / sent are real timestamps). */
function colomboWindow(from: string, to: string): { gte: Date; lte: Date } {
  return {
    gte: new Date(Date.parse(`${from}T00:00:00Z`) - COLOMBO * 60_000),
    lte: new Date(Date.parse(`${to}T23:59:59.999Z`) - COLOMBO * 60_000),
  }
}

/** Calendar-day window (arrival / departure are stored as dates at 00:00Z). */
const dayWindow = (from: string, to: string) => ({
  gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`),
})

function parseCase(v: string): ReconfirmCase | null {
  try {
    const c = JSON.parse(v) as ReconfirmCase
    return c?.ref ? c : null
  } catch { return null }
}

async function casesFor(refs: string[]): Promise<Map<string, ReconfirmCase>> {
  const out = new Map<string, ReconfirmCase>()
  for (let i = 0; i < refs.length; i += 800) {
    const keys = refs.slice(i, i + 800).map(r => CASE_PREFIX + r)
    const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } }, select: { value: true } })
    for (const r of rows) { const c = parseCase(r.value); if (c) out.set(c.ref, c) }
  }
  return out
}

/** Cases whose final agenda went out inside the window. */
async function casesSentIn(from: string, to: string): Promise<Map<string, ReconfirmCase>> {
  const win = colomboWindow(from, to)
  // A case is rewritten when its fallback goes, so updatedAt ≥ fallback.at.
  const rows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: CASE_PREFIX }, updatedAt: { gte: win.gte } },
    select: { value: true },
  })
  const out = new Map<string, ReconfirmCase>()
  for (const r of rows) {
    const c = parseCase(r.value)
    if (!c?.fallback?.at) continue
    const at = Date.parse(c.fallback.at)
    if (at >= win.gte.getTime() && at <= win.lte.getTime()) out.set(c.ref, c)
  }
  return out
}

function statusOf(c: ReconfirmCase | null): FaStatus {
  if (!c) return 'NOT_OPENED'
  const fb = c.fallback
  if (fb) {
    const reached = (!!fb.email?.ok && !!fb.email?.reachedClient) || (fb.whatsapp ?? []).some(w => w.ok && w.who !== 'test')
    return reached ? 'REACHED' : 'NOT_REACHED'
  }
  switch (c.stage) {
    case 'DONE': return c.done?.method === 'AI_CALL' ? 'CALL_OK' : 'OTHER_OK'
    case 'FALLBACK_PENDING': return 'DUE'
    case 'FAILED': return 'ATTENTION'
    case 'QUEUED': case 'CALLING': return 'IN_CALLS'
    default: return 'STOPPED'
  }
}

/** Latest TE pre-tour reconfirmation call per booking (the ops board's "called" signal). */
async function teCallsFor(refs: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>()
  for (let i = 0; i < refs.length; i += 800) {
    const rows = await prisma.tbl_te_reconfirmation.findMany({
      where: { booking_ref: { in: refs.slice(i, i + 800) } },
      select: { booking_ref: true, created_at: true },
    }).catch(() => [] as { booking_ref: string; created_at: Date }[])
    for (const r of rows) {
      const prev = out.get(r.booking_ref)
      if (!prev || r.created_at > prev) out.set(r.booking_ref, r.created_at)
    }
  }
  return out
}

async function delaysFor(refs: string[]): Promise<Map<string, ReconfirmDelay>> {
  const out = new Map<string, ReconfirmDelay>()
  for (let i = 0; i < refs.length; i += 800) {
    const part = await loadReconfirmDelays(refs.slice(i, i + 800))
    part.forEach((v, k) => out.set(k, v))
  }
  return out
}

const paxText = (a: number, c: number, i: number) =>
  [a ? `${a}A` : '', c ? `${c}C` : '', i ? `${i}I` : ''].filter(Boolean).join(' ') || '—'

export async function buildFinalAgendaRegister(q: FaQuery, scope: FaScope): Promise<FaPayload> {
  const today = localDate(COLOMBO)
  const and: Prisma.BookingWhereInput[] = []
  const country = countryClause(scope, q.country)
  if (country) and.push(country)

  let sentCases: Map<string, ReconfirmCase> | null = null
  if (q.basis === 'sent') {
    sentCases = await casesSentIn(q.from, q.to)
    and.push({ bookingRef: { in: Array.from(sentCases.keys()) } })
  } else if (q.basis === 'arrival') and.push({ arrivalDate: dayWindow(q.from, q.to) })
  else if (q.basis === 'departure') and.push({ departureDate: dayWindow(q.from, q.to) })
  else if (q.basis === 'created') and.push({ createdAt: colomboWindow(q.from, q.to) })
  else {
    and.push({ arrivalDate: { lte: new Date(`${q.to}T23:59:59.999Z`) } })
    and.push({ departureDate: { gte: new Date(`${q.from}T00:00:00.000Z`) } })
  }

  const bookings = await prisma.booking.findMany({
    where: { AND: and },
    select: {
      bookingRef: true, isNumber: true, cntlNumber: true, agentBookingId: true, agent: true, fileHandler: true,
      status: true, cancelledAt: true, arrivalDate: true, departureDate: true, createdAt: true, operationCountry: true,
      paxAdults: true, paxChildren: true, paxInfants: true,
      hotelOnly: true, flightOnly: true, activityOnly: true,
      passengers: { orderBy: [{ isLead: 'desc' }, { name: 'asc' }], take: 1, select: { name: true } },
      tourAgenda: { select: { _count: { select: { items: true } } } },
    },
    orderBy: [{ arrivalDate: 'asc' }, { bookingRef: 'asc' }],
    take: MAX_ROWS + 1,
  })
  const truncated = bookings.length > MAX_ROWS
  const list = bookings.slice(0, MAX_ROWS)

  const refs = list.map(b => b.bookingRef)
  const [cases, testRefs, teCalls, delays] = await Promise.all([
    sentCases ?? casesFor(refs),
    testBookingGuestBlockRefs().then(r => new Set(r)).catch(() => new Set<string>()),
    teCallsFor(refs),
    delaysFor(refs),
  ])

  const rows: FaRow[] = []
  for (const b of list) {
    const c = cases.get(b.bookingRef) ?? null
    const hidden = HIDDEN_STATUSES.includes(b.status) || !!b.cancelledAt
    // A cancelled file stays in the register when its final agenda already went.
    if (hidden && !q.includeCancelled && !c?.fallback) continue

    const off = tzOffsetMin(b.operationCountry, b.bookingRef)
    const arrival = b.arrivalDate.toISOString().slice(0, 10)
    const departure = b.departureDate.toISOString().slice(0, 10)
    const fb = c?.fallback ?? null
    const wa = (fb?.whatsapp ?? []).map(w => ({ who: w.who, phone: w.phone, ok: w.ok, via: w.via, error: w.error ?? null }))
    const waSent = wa.filter(w => w.ok && w.who !== 'test').length
    const emailReached = fb?.email ? !!fb.email.reachedClient && fb.email.ok : false
    const sentDate = fb?.at ? localDate(COLOMBO, new Date(fb.at)) : null
    const status = statusOf(c)
    const last = c?.events[c.events.length - 1] ?? null
    // Same two signals as the ops board / D-10 rule: status reached Client
    // Confirmed, or the guest was reached on a call (TE pre-tour call logged,
    // the AI reconfirmation call answered, or staff rang and marked it).
    const clientConfirmed = computeReadiness({ status: b.status }).client.state === 'DONE'
    const teCall = teCalls.get(b.bookingRef) ?? null
    const answered = c?.attempts.filter(a => a.result === 'answered').slice(-1)[0] ?? null
    const phoneDone = c?.done && (c.done.method === 'AI_CALL' || c.done.method === 'MANUAL_PHONE') ? c.done : null
    const calledAt = teCall?.toISOString() ?? answered?.at ?? phoneDone?.at ?? null
    const calledVia = teCall ? 'TE call' : answered || phoneDone?.method === 'AI_CALL' ? 'AI call' : phoneDone ? 'Staff phone' : null
    const delay = delays.get(b.bookingRef) ?? null

    rows.push({
      ref: b.bookingRef,
      isNumber: b.isNumber,
      cntlNumber: b.cntlNumber,
      agentBookingId: b.agentBookingId,
      guest: b.passengers[0]?.name ?? '—',
      agent: b.agent,
      channel: bookingSourceOf(b.agent),
      fileHandler: b.fileHandler?.trim() || null,
      country: b.operationCountry,
      bookingStatus: hidden && b.cancelledAt ? 'CANCELLED' : b.status,
      test: testRefs.has(b.bookingRef),
      arrival,
      departure,
      created: localDate(COLOMBO, b.createdAt),
      nights: Math.max(0, daysBetween(arrival, departure)),
      pax: paxText(b.paxAdults, b.paxChildren, b.paxInfants),
      totalPax: b.paxAdults + b.paxChildren + b.paxInfants,
      dMinus: daysBetween(localDate(off), arrival),
      agendaItems: b.tourAgenda?._count.items ?? 0,
      mark: b.hotelOnly ? 'HOTEL_ONLY' : b.flightOnly ? 'FLIGHT_ONLY' : b.activityOnly ? 'ACTIVITY_ONLY' : null,
      clientConfirmed,
      called: !!calledVia,
      calledAt,
      calledVia,
      delay: delay ? {
        reason: delay.reason, label: delay.reasonLabel, note: delay.note,
        recordedBy: delay.recordedBy, recordedAt: delay.recordedAt, stale: delay.stale,
      } : null,

      status,
      caseStage: c?.stage ?? null,
      openedAt: c?.openedAt ?? null,
      tries: c ? countedTries(c.attempts) : 0,
      answeredTries: c ? c.attempts.filter(a => a.result === 'answered').length : 0,
      lastTry: c?.attempts.length ? c.attempts[c.attempts.length - 1].at : null,

      sentAt: fb?.at ?? null,
      sentBy: fb?.by ?? null,
      sentDate,
      sentLeadDays: sentDate ? daysBetween(sentDate, arrival) : null,
      reason: fb?.reason ?? c?.reason ?? null,
      pdfName: fb?.pdfName ?? null,
      sendTries: fb?.tries ?? 0,
      emailTo: fb?.email?.to ?? null,
      emailCc: fb?.email?.cc ?? [],
      emailOk: fb?.email ? fb.email.ok : null,
      emailReachedClient: fb?.email ? !!fb.email.reachedClient : null,
      emailSource: fb?.email?.source ?? null,
      emailError: fb?.email?.error ?? null,
      whatsapp: wa,
      waSent,
      waFailed: wa.filter(w => !w.ok).length,
      deliveredBy: emailReached && waSent ? 'Email + WhatsApp' : emailReached ? 'Email' : waSent ? 'WhatsApp' : '—',

      doneMethod: c?.done?.method ?? null,
      doneAt: c?.done?.at ?? null,
      doneBy: c?.done?.by ?? null,
      attention: c?.attention?.text ?? null,
      lastEvent: last ? { at: last.at, by: last.by, text: last.text } : null,
    })
  }

  const uniq = (xs: (string | null)[]) => Array.from(new Set(xs.filter((x): x is string => !!x))).sort((a, b) => a.localeCompare(b))
  return {
    rows,
    basis: q.basis,
    from: q.from,
    to: q.to,
    today,
    truncated,
    generatedAt: new Date().toISOString(),
    handlers: uniq(rows.map(r => r.fileHandler)),
    agents: uniq(rows.map(r => r.agent)),
  }
}
