/**
 * Trip Journey — server side: gathers every signal `computeJourney()` needs,
 * for one booking or a whole board, in a fixed number of batched reads.
 *
 * Reads only, apart from the two small writers at the bottom (manual marks and
 * settings), which touch `system_settings` rows this feature owns:
 *   journey_marks:<REF>   { confirmed?, reconfirmed?, agendaSent?, portalSent? }
 *   journey_settings      JourneySettings
 * No new table, no schema change, nothing a `db push` could drop.
 *
 * Where each step's proof comes from:
 *   Confirmed     earliest real staff action — booking_event_logs (source user),
 *                 status_events (a real transition), activity_logs (edits; the
 *                 Apple System full sync excluded), a desk WhatsApp reply — never
 *                 the automation account. Or the manual mark.
 *   Reconfirmed   Reconfirmation desk case DONE, a TE AI reconfirmation call
 *                 captured as confirmed, the classic Client Confirmed status
 *                 (weak, switchable), or the manual mark.
 *   Agenda sent   [BOOKING-DOCS] / [RECONFIRM] / [TRIP-ITINERARY] / QC2 Auto-Send
 *                 WhatsApp, the D-3 agenda email (agenda_auto_sent_<REF>), or mark.
 *   Portal sent   [PORTAL-WELCOME] / [PORTAL-REMINDER] WhatsApp, or the mark.
 *   Daily plan    [DAILY-BRIEFING] WhatsApp, per local day.
 *   Feedback      guest feedback form, or feedback recorded by staff.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getAutomationUserId } from '@/lib/as-booking-import'
import { getCurrentStep } from '@/lib/state-machine'
import { listCases } from '@/lib/reconfirmation/store'
import type { DoneMethod, ReconfirmCase } from '@/lib/reconfirmation/types'
import { testBookingRefs } from '@/lib/test-bookings'
import {
  computeJourney, normaliseJourneySettings,
  type Evidence, type JourneyInput, type JourneySettings, type MarkKind, type TripJourney,
} from '@/lib/trip-journey'

export const MARKS_PREFIX = 'journey_marks:'
export const SETTINGS_KEY = 'journey_settings'

const CHUNK = 800
const chunks = <T,>(list: T[]): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

async function safe<T>(p: Promise<T>, fallback: T, what: string): Promise<T> {
  try { return await p } catch (err) {
    console.warn(`[trip-journey] ${what} skipped:`, err instanceof Error ? err.message.slice(0, 200) : err)
    return fallback
  }
}

const parse = <T,>(v: string | null | undefined): T | null => {
  if (!v) return null
  try { return JSON.parse(v) as T } catch { return null }
}

/** Same zones the Reconfirmation desk uses: VN +7, SG/MY +8, Sri Lanka +5:30. */
export function tzOffsetFor(country: string | null | undefined, ref: string): number {
  const c = country ?? ''
  if (c === 'VIETNAM' || /^VN/i.test(ref)) return 7 * 60
  if (c === 'SINGAPORE' || c === 'MALAYSIA' || c === 'SINGAPORE_MALAYSIA' || /^(SG|MY)/i.test(ref)) return 8 * 60
  return 330
}

const localDay = (offsetMin: number, at: Date) => new Date(at.getTime() + offsetMin * 60_000).toISOString().slice(0, 10)

// ─── Marks + settings ─────────────────────────────────────────────────────────

export interface JourneyMark { by: string; at: string; how: string; note?: string | null }
export type JourneyMarks = Partial<Record<MarkKind, JourneyMark>>

export async function getJourneySettings(): Promise<JourneySettings> {
  const row = await safe(prisma.systemSetting.findUnique({ where: { key: SETTINGS_KEY } }), null, 'settings')
  return normaliseJourneySettings(parse<Partial<JourneySettings>>(row?.value))
}

export async function saveJourneySettings(next: Partial<JourneySettings>): Promise<JourneySettings> {
  const merged = normaliseJourneySettings({ ...(await getJourneySettings()), ...next })
  const value = JSON.stringify(merged)
  await prisma.systemSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value }, update: { value } })
  return merged
}

export async function getMarks(ref: string): Promise<JourneyMarks> {
  const row = await prisma.systemSetting.findUnique({ where: { key: MARKS_PREFIX + ref } })
  return parse<JourneyMarks>(row?.value) ?? {}
}

/** Set (mark) or clear (null) one manual mark. Only this booking's own row is touched. */
export async function setMark(ref: string, kind: MarkKind, mark: JourneyMark | null): Promise<JourneyMarks> {
  const key = MARKS_PREFIX + ref
  const marks = await getMarks(ref)
  if (mark) marks[kind] = mark
  else delete marks[kind]
  if (Object.keys(marks).length === 0) {
    await prisma.systemSetting.deleteMany({ where: { key } })
  } else {
    const value = JSON.stringify(marks)
    await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
  }
  return marks
}

// ─── Signals ──────────────────────────────────────────────────────────────────

const BOOKING_SELECT = {
  id: true, bookingRef: true, status: true, arrivalDate: true, departureDate: true, createdAt: true,
  operationCountry: true, hotelOnly: true, flightOnly: true, noTickets: true, qcPassedAt: true, cancelledAt: true,
  tourAgenda: {
    select: {
      items: {
        select: {
          serviceType: true, isLeisure: true, isHotelOnly: true,
          assignment: { select: { driverId: true, vendorId: true, tourVendorId: true, driverName: true, vendorName: true, tourVendorName: true } },
        },
      },
    },
  },
  slDriverAllocation: { select: { driverId: true, vendorId: true, vehicleType: true } },
  tickets: { select: { activated: true, status: true } },
  guestFeedback: { select: { submittedAt: true, clientName: true } },
  customerFeedback: { select: { createdAt: true } },
} satisfies Prisma.BookingSelect

type JourneyBookingRow = Prisma.BookingGetPayload<{ select: typeof BOOKING_SELECT }>

interface FirstRow { ref: string; at: Date; actor: string | null; what: string | null; src: string }

/** Statuses that mean the classic "Client Confirmed" was reached. */
const CLASSIC_RECONFIRMED = (() => {
  const from = getCurrentStep('GT_VERIFIED')
  return ['GT_VERIFIED', 'AWAITING_PAYMENT_CONFIRM', 'OPERATIONS_READY', 'CLIENT_LIVE', 'IN_PROGRESS', 'TE_REVIEWED',
    'DRIVER_ALLOCATED', 'QC1_PASS', 'TICKETS_ISSUED', 'QC2_PASS', 'MSG_SENT_CUSTOMER', 'FEEDBACK_DONE', 'COMPLETED']
    .filter(s => getCurrentStep(s as never) >= from || s === 'COMPLETED')
})()

const RECONFIRM_METHOD_LABEL: Record<DoneMethod, string> = {
  AI_CALL: 'AI call',
  EMAIL: 'Final agenda · email',
  WHATSAPP: 'Final agenda · WhatsApp',
  EMAIL_WHATSAPP: 'Final agenda · email + WhatsApp',
  MANUAL_PHONE: 'By hand · phone',
  MANUAL_EMAIL: 'By hand · email',
  MANUAL_WHATSAPP: 'By hand · WhatsApp',
  AGENT: 'Via the agent',
  WHATSAPP_REPLY: 'Guest replied YES on WhatsApp',
}

const AI_RECONFIRMED = new Set(['confirmed', 'all_good', 'changes_requested'])
const NOT_DELIVERED = ['failed', 'held', 'retried', 'pending']

/** Earliest real staff action per booking, across every place history lives. */
async function firstStaffActions(rows: { id: string; bookingRef: string }[], automationId: string | null): Promise<Map<string, FirstRow>> {
  const out = new Map<string, FirstRow>()
  const keep = (r: FirstRow) => {
    const prev = out.get(r.ref)
    if (!prev || r.at < prev.at) out.set(r.ref, r)
  }
  const auto = automationId ?? '__none__'

  for (const part of chunks(rows)) {
    const refs = part.map(r => r.bookingRef)
    const ids = part.map(r => r.id)
    const [events, statuses, activity, desk] = await Promise.all([
      safe(prisma.$queryRaw<{ ref: string; at: Date; actor: string | null; what: string | null }[]>`
        SELECT t.bookingRef AS ref, t.createdAt AS at, t.actorName AS actor, t.summary AS what FROM (
          SELECT bookingRef, createdAt, actorName, summary,
                 ROW_NUMBER() OVER (PARTITION BY bookingRef ORDER BY createdAt) AS rn
          FROM booking_event_logs
          WHERE bookingRef IN (${Prisma.join(refs)}) AND source = 'user'
            AND actorId IS NOT NULL AND actorId <> ${auto}
        ) t WHERE t.rn = 1`, [], 'event logs'),
      safe(prisma.$queryRaw<{ ref: string; at: Date; actor: string | null; what: string | null }[]>`
        SELECT b.bookingRef AS ref, t.createdAt AS at, u.name AS actor, CONCAT('Status → ', t.toState) AS what FROM (
          SELECT bookingId, actorId, toState, createdAt,
                 ROW_NUMBER() OVER (PARTITION BY bookingId ORDER BY createdAt) AS rn
          FROM status_events
          WHERE bookingId IN (${Prisma.join(ids)}) AND fromState IS NOT NULL AND actorId <> ${auto}
        ) t JOIN bookings b ON b.id = t.bookingId LEFT JOIN users u ON u.id = t.actorId
        WHERE t.rn = 1`, [], 'status events'),
      safe(prisma.$queryRaw<{ ref: string; at: Date; actor: string | null; what: string | null }[]>`
        SELECT t.entityId AS ref, t.createdAt AS at, u.name AS actor, t.action AS what FROM (
          SELECT entityId, userId, action, createdAt,
                 ROW_NUMBER() OVER (PARTITION BY entityId ORDER BY createdAt) AS rn
          FROM activity_logs
          WHERE entityType = 'Booking' AND entityId IN (${Prisma.join(refs)}) AND userId <> ${auto}
            AND action NOT IN ('BOOKING_CREATED', 'BOOKING_DELETED')
            AND (details IS NULL OR details NOT LIKE '%as_full_sync%')
        ) t LEFT JOIN users u ON u.id = t.userId WHERE t.rn = 1`, [], 'activity logs'),
      safe(prisma.$queryRaw<{ ref: string; at: Date; actor: string | null; what: string | null }[]>`
        SELECT t.bookingRef AS ref, t.createdAt AS at, t.senderName AS actor, 'WhatsApp reply' AS what FROM (
          SELECT bookingRef, createdAt, senderName,
                 ROW_NUMBER() OVER (PARTITION BY bookingRef ORDER BY createdAt) AS rn
          FROM whatsapp_messages
          WHERE bookingRef IN (${Prisma.join(refs)}) AND direction = 'outbound'
            AND senderName IS NOT NULL AND senderName <> ''
            AND senderName NOT LIKE '[%' AND senderName NOT LIKE 'QC%Auto-Send%' AND senderName NOT LIKE 'TEST by%'
        ) t WHERE t.rn = 1`, [], 'desk replies'),
    ])
    for (const r of events) keep({ ref: r.ref, at: new Date(r.at), actor: r.actor, what: r.what, src: 'Booking edit' })
    for (const r of statuses) keep({ ref: r.ref, at: new Date(r.at), actor: r.actor, what: r.what, src: 'Workflow' })
    for (const r of activity) keep({ ref: r.ref, at: new Date(r.at), actor: r.actor, what: r.what, src: 'Booking edit' })
    for (const r of desk) keep({ ref: r.ref, at: new Date(r.at), actor: r.actor, what: r.what, src: 'WhatsApp' })
  }
  return out
}

/** Earliest classic "Client Confirmed"-or-later status event per booking. */
async function classicConfirms(rows: { id: string; bookingRef: string }[]): Promise<Map<string, { at: Date; actor: string | null }>> {
  const out = new Map<string, { at: Date; actor: string | null }>()
  for (const part of chunks(rows)) {
    const res = await safe(prisma.$queryRaw<{ ref: string; at: Date; actor: string | null }[]>`
      SELECT b.bookingRef AS ref, t.createdAt AS at, u.name AS actor FROM (
        SELECT bookingId, actorId, createdAt,
               ROW_NUMBER() OVER (PARTITION BY bookingId ORDER BY createdAt) AS rn
        FROM status_events
        WHERE bookingId IN (${Prisma.join(part.map(r => r.id))}) AND toState IN (${Prisma.join(CLASSIC_RECONFIRMED)})
      ) t JOIN bookings b ON b.id = t.bookingId LEFT JOIN users u ON u.id = t.actorId
      WHERE t.rn = 1`, [], 'classic confirms')
    for (const r of res) out.set(r.ref, { at: new Date(r.at), actor: r.actor })
  }
  return out
}

type WaRow = { bookingRef: string; senderName: string | null; createdAt: Date }

async function guestSends(refs: string[]): Promise<WaRow[]> {
  const out: WaRow[] = []
  for (const part of chunks(refs)) {
    out.push(...await safe(prisma.whatsAppMessage.findMany({
      where: {
        bookingRef: { in: part },
        direction: 'outbound',
        status: { notIn: NOT_DELIVERED },
        OR: [
          { senderName: { startsWith: '[BOOKING-DOCS]' } },
          { senderName: { startsWith: '[RECONFIRM]' } },
          { senderName: { startsWith: '[TRIP-ITINERARY]' } },
          { senderName: { startsWith: 'QC2 Auto-Send' } },
          { senderName: { startsWith: '[PORTAL-WELCOME]' } },
          { senderName: { startsWith: '[PORTAL-REMINDER]' } },
          { senderName: { startsWith: '[DAILY-BRIEFING]' } },
        ],
      },
      select: { bookingRef: true, senderName: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }), [] as WaRow[], 'whatsapp sends'))
  }
  return out
}

const isTestSend = (s: string) => /\bTEST by\b|\bCopy\b/.test(s)

/** Build the journey for these bookings. Bookings must come from `journeyBookings()`. */
async function buildJourneys(bookings: JourneyBookingRow[], now = new Date()): Promise<Map<string, TripJourney>> {
  const out = new Map<string, TripJourney>()
  if (!bookings.length) return out
  const refs = bookings.map(b => b.bookingRef)
  const idRows = bookings.map(b => ({ id: b.id, bookingRef: b.bookingRef }))

  const automationId = await safe(getAutomationUserId(), null as string | null, 'automation user')
  const [settings, first, classic, cases, aiCalls, sends, settingRows, tests] = await Promise.all([
    getJourneySettings(),
    firstStaffActions(idRows, automationId),
    classicConfirms(idRows),
    safe(listCases(refs), new Map<string, ReconfirmCase>(), 'reconfirm cases'),
    safe(prisma.tbl_te_reconfirmation.findMany({
      where: { booking_ref: { in: refs }, outcome: { in: Array.from(AI_RECONFIRMED) } },
      orderBy: { created_at: 'desc' },
      select: { booking_ref: true, outcome: true, requested_change: true, summary: true, created_at: true },
    }), [], 'AI reconfirm calls'),
    guestSends(refs),
    safe(prisma.systemSetting.findMany({
      where: { key: { in: [...refs.map(r => MARKS_PREFIX + r), ...refs.map(r => `agenda_auto_sent_${r}`)] } },
    }), [], 'marks'),
    safe(testBookingRefs(), { refs: [] as string[], checked: false }, 'test register'),
  ])

  const testSet = new Set(tests.refs)
  const marksBy = new Map<string, JourneyMarks>()
  const agendaEmailBy = new Map<string, string>()
  for (const r of settingRows) {
    if (r.key.startsWith(MARKS_PREFIX)) marksBy.set(r.key.slice(MARKS_PREFIX.length), parse<JourneyMarks>(r.value) ?? {})
    else agendaEmailBy.set(r.key.slice('agenda_auto_sent_'.length), r.value)
  }
  const aiBy = new Map<string, (typeof aiCalls)[number][]>()
  for (const c of aiCalls) aiBy.set(c.booking_ref, [...(aiBy.get(c.booking_ref) ?? []), c])
  const sendsBy = new Map<string, WaRow[]>()
  for (const m of sends) sendsBy.set(m.bookingRef, [...(sendsBy.get(m.bookingRef) ?? []), m])

  for (const b of bookings) {
    const ref = b.bookingRef
    const off = tzOffsetFor(b.operationCountry, ref)
    const marks = marksBy.get(ref) ?? {}
    const markEv = (k: MarkKind): Evidence[] => {
      const m = marks[k]
      return m ? [{ at: m.at, by: m.by, how: m.how || 'By hand', detail: m.note ?? null, manual: true }] : []
    }

    const f = first.get(ref)
    const firstAction: Evidence | null = f
      ? { at: f.at.toISOString(), by: f.actor, how: `First action · ${f.src}`, detail: f.what }
      : null

    // Reconfirmed
    const reconfirm: Evidence[] = [...markEv('reconfirmed')]
    const c = cases.get(ref)
    if (c?.stage === 'DONE' && c.done) {
      reconfirm.push({ at: c.done.at, by: c.done.by, how: RECONFIRM_METHOD_LABEL[c.done.method] ?? c.done.method, detail: c.done.note ?? c.done.summary ?? null })
    }
    let reconfirmChanges: string | null = null
    for (const a of aiBy.get(ref) ?? []) {
      reconfirm.push({ at: a.created_at.toISOString(), by: 'AI caller', how: 'AI call', detail: a.summary ?? null })
      if (a.outcome === 'changes_requested' && !reconfirmChanges) reconfirmChanges = (a.requested_change || a.summary || 'see the call summary').slice(0, 200)
    }
    const cl = classic.get(ref)
    if (cl || CLASSIC_RECONFIRMED.includes(b.status)) {
      reconfirm.push({
        at: (cl?.at ?? b.createdAt).toISOString(), by: cl?.actor ?? null,
        how: 'Client Confirmed (classic workflow)', weak: true,
      })
    }

    // WhatsApp sends
    const agendaSent: JourneyInput['agendaSent'] = markEv('agendaSent').map(e => ({ ...e, channel: 'whatsapp' as const }))
    const portalSent: Evidence[] = [...markEv('portalSent')]
    const dailyDays = new Set<string>()
    for (const m of sendsBy.get(ref) ?? []) {
      const s = m.senderName ?? ''
      if (isTestSend(s)) continue
      const at = m.createdAt.toISOString()
      if (s.startsWith('[DAILY-BRIEFING]')) dailyDays.add(localDay(off, m.createdAt))
      else if (s.startsWith('[PORTAL-')) portalSent.push({ at, by: null, how: s.startsWith('[PORTAL-WELCOME]') ? 'WhatsApp · portal welcome' : 'WhatsApp · portal reminder' })
      else {
        const how = s.startsWith('[RECONFIRM]') ? 'WhatsApp · final agenda'
          : s.startsWith('QC2') ? 'WhatsApp · QC2 full details'
            : s.startsWith('[TRIP-ITINERARY]') ? 'WhatsApp · itinerary'
              : 'WhatsApp · tour details PDF'
        const who = s.replace(/^\[[^\]]+\]\s*/, '').split(' · ')[0].trim()
        agendaSent.push({ at, by: who && !/^guest$/i.test(who) ? who : null, how, channel: 'whatsapp' })
      }
    }
    const mailed = agendaEmailBy.get(ref)
    if (mailed) agendaSent.push({ at: /^\d{4}-/.test(mailed) ? mailed : b.createdAt.toISOString(), by: 'Automatic D-3', how: 'Email · tour confirmation', channel: 'email' })

    const feedback: Evidence | null = b.guestFeedback
      ? { at: b.guestFeedback.submittedAt.toISOString(), by: b.guestFeedback.clientName ?? 'Guest', how: 'Guest feedback form' }
      : b.customerFeedback
        ? { at: b.customerFeedback.createdAt.toISOString(), by: null, how: 'Feedback recorded by staff' }
        : null

    const input: JourneyInput = {
      bookingRef: ref,
      status: b.status,
      qcPassedAt: b.qcPassedAt,
      hotelOnly: b.hotelOnly,
      flightOnly: b.flightOnly,
      noTickets: b.noTickets,
      tourAgenda: b.tourAgenda,
      slDriverAllocation: b.slDriverAllocation,
      tickets: b.tickets,
      arrival: b.arrivalDate.toISOString().slice(0, 10),
      departure: b.departureDate.toISOString().slice(0, 10),
      createdAt: b.createdAt.toISOString(),
      today: localDay(off, now),
      now: now.toISOString(),
      cancelled: b.status === 'CANCELLED' || !!b.cancelledAt,
      cancelling: b.status === 'PENDING_CANCELLATION',
      firstAction,
      confirmedMarks: markEv('confirmed'),
      reconfirm,
      reconfirmChanges,
      agendaSent,
      portalSent,
      dailyPlanDays: Array.from(dailyDays),
      feedback,
      isTest: testSet.has(ref),
    }
    out.set(ref, computeJourney(input, settings))
  }
  return out
}

export async function journeyFor(ref: string): Promise<TripJourney | null> {
  const b = await prisma.booking.findUnique({ where: { bookingRef: ref }, select: BOOKING_SELECT })
  if (!b) return null
  return (await buildJourneys([b])).get(ref) ?? null
}

/**
 * Journeys for a list of refs in one go — the Operations Board reads its QC1 /
 * QC2 ticks from here so they match the booking page's Trip Journey.
 */
export async function journeysForRefs(refs: string[]): Promise<Map<string, TripJourney>> {
  const unique = Array.from(new Set(refs))
  if (!unique.length) return new Map()
  const rows: JourneyBookingRow[] = []
  for (const part of chunks(unique)) {
    rows.push(...await prisma.booking.findMany({ where: { bookingRef: { in: part } }, select: BOOKING_SELECT }))
  }
  return buildJourneys(rows)
}

// ─── Board ────────────────────────────────────────────────────────────────────

export interface JourneyBoardRow {
  ref: string
  isNumber: string | null
  agent: string | null
  country: string | null
  lead: string | null
  arrival: string
  departure: string
  journey: TripJourney
}

export async function journeyBoard(opts: {
  from: string
  to: string
  countries: string[] | null
  includeCancelled?: boolean
  limit?: number
}): Promise<{ rows: JourneyBoardRow[]; truncated: boolean }> {
  const limit = Math.min(Math.max(opts.limit ?? 2500, 1), 4000)
  const where: Prisma.BookingWhereInput = {
    // Overlaps the window: arrives before it ends, leaves after it starts.
    arrivalDate: { lte: new Date(`${opts.to}T23:59:59.999Z`) },
    departureDate: { gte: new Date(`${opts.from}T00:00:00.000Z`) },
    ...(opts.includeCancelled ? {} : { status: { notIn: ['CANCELLED'] }, cancelledAt: null }),
    ...(opts.countries ? { operationCountry: { in: opts.countries as never[] } } : {}),
  }
  const rows = await prisma.booking.findMany({
    where,
    select: {
      ...BOOKING_SELECT,
      isNumber: true, agent: true,
      passengers: { orderBy: [{ isLead: 'desc' }, { name: 'asc' }], take: 1, select: { name: true } },
    },
    orderBy: [{ arrivalDate: 'asc' }, { bookingRef: 'asc' }],
    take: limit + 1,
  })
  const truncated = rows.length > limit
  const list = rows.slice(0, limit)
  const journeys = await buildJourneys(list)
  return {
    truncated,
    rows: list.map(b => ({
      ref: b.bookingRef,
      isNumber: b.isNumber ?? null,
      agent: b.agent ?? null,
      country: b.operationCountry ?? null,
      lead: b.passengers[0]?.name ?? null,
      arrival: b.arrivalDate.toISOString().slice(0, 10),
      departure: b.departureDate.toISOString().slice(0, 10),
      journey: journeys.get(b.bookingRef)!,
    })).filter(r => !!r.journey),
  }
}
