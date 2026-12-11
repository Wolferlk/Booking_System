/**
 * Reconfirmation desk — what the page shows. Read-only.
 *
 * Every booking arriving from yesterday to `leadDays + 7` days out, with its
 * case (if the desk has opened one), readiness for the automation, the AI-call
 * tries and how it was reconfirmed.
 *
 * Plus the "today" strip (`focus`): tomorrow's planned AI calls with their
 * times (the same window / gap / try rules the engine uses), and how many
 * tours were reconfirmed yesterday and today.
 */
import { prisma } from '@/lib/prisma'
import { bookingSourceOf } from '@/lib/booking-source'
import { guestAutoOffRefs } from '@/lib/guest-auto-switches'
import { parseStatus, KEY as AUTOGEN_KEY } from '@/lib/agenda-auto-generate'
import { sealedRefSet } from '@/lib/agenda-confirm'
import { approvalLookup, loadScopeFacts, outOfScope } from './engine'
import { assessReach, blockersOf, loadDirectory, loadExtras, loadRoutes } from './reach'
import {
  CASE_PREFIX, daysBetween, getEngineState, getSettings, listCases, localDate, localHour, localInstant, shiftDate, tzOffsetMin,
} from './store'
import {
  ATTENTION_META, BLOCKER_META, countedTries,
  type BoardPayload, type BoardRow, type BoardStage, type BoardStats, type Blocker, type CaseEvent, type DayDone, type DoneMethod,
  type ReconfirmCase, type ReconfirmSettings, type ScheduledCall,
} from './types'

const CANCELLED = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']

function paxText(a: number, c: number, i: number): string {
  return [a ? `${a}A` : '', c ? `${c}C` : '', i ? `${i}I` : ''].filter(Boolean).join(' ') || '—'
}

/**
 * The try instants the engine would place from `startMs` on: inside the
 * guest-local call window, `gapMinutes` apart, never after `untilMs` (the
 * evening before arrival — after that the case goes to the final agenda).
 */
function planTries(startMs: number, remaining: number, off: number, s: ReconfirmSettings, untilMs: number): number[] {
  const out: number[] = []
  let t = startMs
  for (let guard = 0; out.length < remaining && t < untilMs && guard < 60; guard++) {
    const at = new Date(t)
    const h = localHour(off, at)
    if (h < s.windowStart) { t = localInstant(localDate(off, at), s.windowStart, off).getTime(); continue }
    if (h >= s.windowEnd - 0.25) { t = localInstant(shiftDate(localDate(off, at), 1), s.windowStart, off).getTime(); continue }
    out.push(t)
    t += s.gapMinutes * 60_000
  }
  return out
}

/** Cases reconfirmed on the given Colombo dates (only rows touched since then are read). */
async function doneOn(dates: string[], countries: string[] | null): Promise<Map<string, DayDone[]>> {
  const out = new Map<string, DayDone[]>(dates.map(d => [d, []]))
  const first = dates.slice().sort()[0]
  const since = new Date(Date.parse(`${first}T00:00:00Z`) - 330 * 60_000)
  const rows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: CASE_PREFIX }, updatedAt: { gte: since } },
    select: { value: true },
  }).catch(() => [])
  const hits: { c: ReconfirmCase; date: string }[] = []
  for (const r of rows) {
    let c: ReconfirmCase | null = null
    try { c = JSON.parse(r.value) as ReconfirmCase } catch { continue }
    if (!c?.done || c.stage !== 'DONE') continue
    const date = localDate(330, new Date(c.done.at))
    if (out.has(date)) hits.push({ c, date })
  }
  if (!hits.length) return out
  const bookings = await prisma.booking.findMany({
    where: {
      bookingRef: { in: hits.map(h => h.c.ref) },
      ...(countries ? { operationCountry: { in: countries as never[] } } : {}),
    },
    select: { bookingRef: true, agent: true, operationCountry: true, passengers: { orderBy: [{ isLead: 'desc' }, { name: 'asc' }], take: 1, select: { name: true } } },
  })
  const byRef = new Map(bookings.map(b => [b.bookingRef, b]))
  for (const h of hits) {
    const b = byRef.get(h.c.ref)
    if (!b) continue // outside the viewer's countries
    out.get(h.date)!.push({
      ref: h.c.ref, guest: b.passengers[0]?.name ?? '—', country: b.operationCountry, channel: bookingSourceOf(b.agent),
      method: h.c.done!.method, at: h.c.done!.at,
    })
  }
  for (const list of Array.from(out.values())) list.sort((a, b) => b.at.localeCompare(a.at))
  return out
}

export async function buildBoard(opts: { countries: string[] | null; canManage: boolean }): Promise<BoardPayload> {
  const settings = await getSettings()
  const today = localDate(330)
  const from = shiftDate(today, -1)
  const to = shiftDate(today, Math.max(14, settings.leadDays + 7))

  const countryWhere = opts.countries
    ? { operationCountry: { in: opts.countries as never[] } }
    : {}
  const bookings = await prisma.booking.findMany({
    where: {
      arrivalDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
      status: { notIn: CANCELLED as never[] },
      cancelledAt: null,
      ...countryWhere,
    },
    select: {
      bookingRef: true, isNumber: true, agent: true, status: true, arrivalDate: true, departureDate: true,
      operationCountry: true, hotelOnly: true, flightOnly: true,
      contactWhatsapp: true, contactPhone: true, contactEmail: true,
      agentWhatsapp: true, agentPhone: true, agentEmail: true,
      paxAdults: true, paxChildren: true, paxInfants: true,
      passengers: { orderBy: [{ isLead: 'desc' }, { name: 'asc' }], take: 1, select: { name: true } },
      tourAgenda: { select: { _count: { select: { items: true } } } },
    },
    orderBy: [{ arrivalDate: 'asc' }, { bookingRef: 'asc' }],
    take: 1500,
  })
  const refs = bookings.map(b => b.bookingRef)

  const noChart = bookings.filter(b => !(b.tourAgenda?._count.items)).map(b => AUTOGEN_KEY(b.bookingRef))
  const [cases, facts, callsOff, services, captures, approval, engine, routes, dir, autogen, extras, sealed] = await Promise.all([
    listCases(refs),
    loadScopeFacts(),
    guestAutoOffRefs('calls').then(r => new Set(r)).catch(() => new Set<string>()),
    prisma.tbl_te_service.findMany({ where: { booking_ref: { in: refs } }, select: { booking_ref: true, status: true, call_phone: true } }).catch(() => []),
    prisma.tbl_te_reconfirmation.findMany({
      where: { booking_ref: { in: refs }, created_at: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      orderBy: { created_at: 'desc' }, select: { booking_ref: true, outcome: true, summary: true, created_at: true },
    }).catch(() => []),
    approvalLookup(),
    getEngineState(),
    loadRoutes(refs),
    loadDirectory(),
    noChart.length
      ? prisma.systemSetting.findMany({ where: { key: { in: noChart } } }).catch(() => [])
      : Promise.resolve([] as { key: string; value: string }[]),
    loadExtras(refs),
    settings.requireConfirmedAgenda ? sealedRefSet(refs) : Promise.resolve(null),
  ])
  const yesterday = shiftDate(today, -1)
  const doneDays = await doneOn([yesterday, today], opts.countries)
  const scheduled: ScheduledCall[] = []
  const nowMs = Date.now()
  const genByRef = new Map(autogen.map(r => [r.key.slice(AUTOGEN_KEY('').length), parseStatus(r.value)]))
  const svcByRef = new Map(services.map(s => [s.booking_ref, s]))
  const capByRef = new Map<string, (typeof captures)[number]>()
  for (const c of captures) if (!capByRef.has(c.booking_ref)) capByRef.set(c.booking_ref, c)

  const rows: BoardRow[] = []
  for (const b of bookings) {
    const off = tzOffsetMin(b.operationCountry, b.bookingRef)
    const arrival = b.arrivalDate.toISOString().slice(0, 10)
    const dMinus = daysBetween(localDate(off), arrival)
    const c = cases.get(b.bookingRef) ?? null
    const scope = outOfScope(b, facts, settings)
    const cap = capByRef.get(b.bookingRef) ?? null

    const svc = svcByRef.get(b.bookingRef)
    const reach = assessReach(b, routes.get(b.bookingRef), dir, { testBooking: facts.testRefs.has(b.bookingRef), extras: extras.get(b.bookingRef) })
    const phone = reach.callDigits
    const callsOn = !callsOff.has(b.bookingRef)
    const agendaItems = b.tourAgenda?._count.items ?? 0
    const confirmed = sealed ? sealed.has(b.bookingRef.trim().toUpperCase()) : null
    const blockers = blockersOf({ contacts: reach.contacts, callDigits: phone, agendaItems, callsOn, confirmed })
    const notConfirmed = blockers.includes('AGENDA_NOT_CONFIRMED')
    const anyAnswered = !!c?.attempts.some(a => a.result === 'answered') || !!cap
    const noWritten = blockers.includes('NO_WRITTEN_CHANNEL')

    let stage: BoardStage
    if (c) stage = c.stage
    else if (scope) stage = 'OUT_OF_SCOPE'
    else if (dMinus > settings.leadDays) stage = 'NOT_DUE'
    else stage = 'QUEUED'
    // Shown as Needs attention before the engine's next tick catches up:
    // waiting for the final agenda with no agenda / nobody to send to, or on
    // the desk with no way to reach anyone at all.
    if ((stage === 'FALLBACK_PENDING' && (noWritten || !agendaItems || notConfirmed)) ||
        ((stage === 'QUEUED' || stage === 'CALLING') && dMinus <= settings.leadDays && noWritten && (blockers.includes('NO_CALL_NUMBER') || !callsOn))) {
      stage = 'FAILED'
    }
    const gen = genByRef.get(b.bookingRef) ?? null

    // ── tomorrow's planned AI calls ──
    const ringing = !!c?.attempts.some(a => a.result === 'ringing')
    const tries = c ? countedTries(c.attempts) : 0
    if ((stage === 'NOT_DUE' || stage === 'QUEUED' || stage === 'CALLING' || (stage === 'FAILED' && !c)) && !ringing && tries < settings.maxAttempts && !scope) {
      const tomorrowLocal = shiftDate(localDate(off), 1)
      const opensMs = localInstant(shiftDate(arrival, -settings.leadDays), 0, off).getTime()
      const nextMs = c?.nextAttemptAt ? Date.parse(c.nextAttemptAt) : 0
      const start = Math.max(nowMs, nextMs, opensMs)
      const until = localInstant(shiftDate(arrival, -1), settings.windowEnd, off).getTime()
      const plan = planTries(start, settings.maxAttempts - tries, off, settings, until)
        .filter(t => localDate(off, new Date(t)) === tomorrowLocal)
      if (plan.length) {
        const held = !agendaItems ? 'No agenda — generate it first'
          : notConfirmed ? 'Agenda not confirmed by TE — call held'
          : !callsOn ? 'AI calls switched off — goes to the final agenda'
          : !phone ? 'No call number — goes to the final agenda'
          : null
        scheduled.push({
          ref: b.bookingRef, guest: b.passengers[0]?.name ?? '—', country: b.operationCountry, channel: bookingSourceOf(b.agent),
          arrival, dMinus: dMinus - 1, kind: tries ? 'retry' : 'first',
          tries: plan.map(t => new Date(t).toISOString()), offsetMin: off, triesDone: tries, held,
        })
      }
    }

    rows.push({
      ref: b.bookingRef,
      isNumber: b.isNumber,
      guest: b.passengers[0]?.name ?? '—',
      agent: b.agent,
      channel: bookingSourceOf(b.agent),
      country: b.operationCountry,
      status: b.status,
      arrival,
      departure: b.departureDate.toISOString().slice(0, 10),
      dMinus,
      pax: paxText(b.paxAdults, b.paxChildren, b.paxInfants),
      stage,
      scopeNote: scope,
      method: (c?.done?.method ?? null) as DoneMethod | null,
      reason: c?.reason ?? null,
      attempts: c?.attempts ?? [],
      maxAttempts: settings.maxAttempts,
      nextAttemptAt: c?.nextAttemptAt ?? null,
      ready: {
        phone,
        callsOn,
        teStatus: svc?.status ?? null,
        approval: approval(svc?.call_phone ?? phone, anyAnswered),
        agendaItems,
        agendaConfirmed: confirmed,
        guestEmail: reach.contacts.emailSource === 'guest',
        agentEmail: reach.contacts.emailSource === 'agent' || reach.contacts.emailSource === 'directory',
        whatsapp: reach.contacts.waTargets.length > 0,
      },
      aiCapture: cap ? { outcome: cap.outcome, summary: cap.summary, at: cap.created_at.toISOString() } : null,
      contacts: reach.contacts,
      blockers,
      attention: c?.attention ?? (stage === 'FAILED' && c?.stage !== 'FAILED'
        ? {
          code: noWritten ? 'NO_CONTACT' : !agendaItems ? 'NO_AGENDA' : 'NOT_CONFIRMED',
          at: new Date().toISOString(),
          missing: blockers.filter(x => BLOCKER_META[x].severity === 'hard').map(x => BLOCKER_META[x].label),
          text: ATTENTION_META[noWritten ? 'NO_CONTACT' : !agendaItems ? 'NO_AGENDA' : 'NOT_CONFIRMED'].hint,
        }
        : null),
      agendaGen: !agendaItems && gen ? { state: gen.state, error: gen.error ?? null, at: gen.finishedAt ?? gen.startedAt ?? null } : null,
      fallback: c?.fallback ?? null,
      done: c?.done ?? null,
      confirmMail: c?.confirmMail ?? null,
      lastEvent: c?.events[c.events.length - 1] ?? null,
      hasCase: !!c,
    })
  }

  // ── stats ──
  const byStage: Partial<Record<BoardStage, number>> = {}
  const byMethod: Partial<Record<DoneMethod, number>> = {}
  const runwayMap = new Map<string, BoardStats['runway'][number]>()
  let inWindow = 0, inWindowDone = 0, attemptsToday = 0, answeredToday = 0
  const blockerCounts: Record<Blocker, number> = { NO_AGENDA: 0, AGENDA_NOT_CONFIRMED: 0, NO_WRITTEN_CHANNEL: 0, NO_CALL_NUMBER: 0, CALLS_OFF: 0 }
  let openCount = 0, readyCount = 0
  const fixable: BoardRow[] = []
  const FIX_HORIZON = settings.leadDays + 7
  for (const r of rows) {
    const open = r.dMinus >= 0 && r.dMinus <= FIX_HORIZON && !['DONE', 'OUT_OF_SCOPE', 'EXCLUDED', 'EXPIRED'].includes(r.stage)
    if (open) {
      openCount++
      for (const x of r.blockers) blockerCounts[x]++
      const hard = r.blockers.some(x => BLOCKER_META[x].severity === 'hard') || r.blockers.includes('NO_CALL_NUMBER')
      if (hard) fixable.push(r)
      else readyCount++
    }
    byStage[r.stage] = (byStage[r.stage] ?? 0) + 1
    if (r.method) byMethod[r.method] = (byMethod[r.method] ?? 0) + 1
    if (r.stage !== 'OUT_OF_SCOPE' && r.stage !== 'EXCLUDED' && r.dMinus >= 0 && r.dMinus <= settings.leadDays) {
      inWindow++
      if (r.stage === 'DONE') inWindowDone++
    }
    for (const a of r.attempts) {
      if (a.at.slice(0, 10) === new Date().toISOString().slice(0, 10)) {
        attemptsToday++
        if (a.result === 'answered') answeredToday++
      }
    }
    if (r.dMinus >= 0) {
      const slot = runwayMap.get(r.arrival) ?? { date: r.arrival, dMinus: r.dMinus, counts: {}, total: 0 }
      slot.counts[r.stage] = (slot.counts[r.stage] ?? 0) + 1
      slot.total++
      runwayMap.set(r.arrival, slot)
    }
  }
  const runway: BoardStats['runway'] = []
  for (let d = 0; d <= Math.max(14, settings.leadDays + 7); d++) {
    const date = shiftDate(today, d)
    runway.push(runwayMap.get(date) ?? { date, dMinus: d, counts: {}, total: 0 })
  }

  const activity: (CaseEvent & { ref: string })[] = []
  for (const c of Array.from(cases.values())) for (const e of c.events.slice(-8)) activity.push({ ...e, ref: c.ref })
  activity.sort((a, b) => b.at.localeCompare(a.at))

  return {
    today,
    rows,
    stats: {
      total: rows.length, byStage, byMethod,
      rate: inWindow ? Math.round((inWindowDone / inWindow) * 100) : 0,
      inWindow, attemptsToday, answeredToday, runway,
      blockers: blockerCounts,
      openCount,
      readyCount,
      // Hard blockers first, then the closest arrival.
      fixQueue: fixable
        .sort((a, b) => Number(b.blockers.some(x => BLOCKER_META[x].severity === 'hard')) - Number(a.blockers.some(x => BLOCKER_META[x].severity === 'hard')) || a.dMinus - b.dMinus)
        .map(r => r.ref),
    },
    settings,
    engine: { lastTickAt: engine.lastTickAt, lastSummary: engine.lastSummary },
    activity: activity.slice(0, 40),
    focus: {
      yesterday,
      tomorrow: shiftDate(today, 1),
      scheduled: scheduled.sort((a, b) => a.tries[0].localeCompare(b.tries[0]) || a.ref.localeCompare(b.ref)),
      doneYesterday: doneDays.get(yesterday) ?? [],
      doneToday: doneDays.get(today) ?? [],
    },
    canManage: opts.canManage,
  }
}
