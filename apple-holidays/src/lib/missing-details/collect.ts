/**
 * Tour Missing Details — reads. SELECTs only.
 *
 * Loads every live booking arriving in a window, works out what each is
 * missing (shared.ts → detectMissing) and joins the outreach state. Used by the
 * dashboard page, the daily round and the per-booking actions.
 */
import { prisma } from '@/lib/prisma'
import { bookingSourceOf } from '@/lib/booking-source'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { EXTRA_WA_PREFIX } from '@/lib/guest-extra-numbers'
import {
  dayDiff, detectMissing, emailsIn, stageOf, ymd,
  type MdRow, type MissingDetailsConfig, type OutreachState,
} from './shared'
import { getOutreachStates } from './store'

const DEAD_STATUSES = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']

export const MD_BOOKING_SELECT = {
  id: true, bookingRef: true, isNumber: true, status: true, operationCountry: true,
  agent: true, agentEmail: true, agentPhone: true, agentWhatsapp: true, fileHandler: true,
  tourDestination: true, arrivalDate: true, departureDate: true,
  paxAdults: true, paxChildren: true, paxInfants: true,
  contactEmail: true, contactPhone: true, contactWhatsapp: true, contactCountry: true,
  hotelOnly: true, flightOnly: true, activityOnly: true,
  passengers: { where: { isLead: true }, take: 1, select: { name: true, nationality: true } },
  flights: { select: { id: true, flightNo: true, date: true, fromApt: true, toApt: true, depTime: true, arrTime: true, airline: true } },
  accommodations: {
    orderBy: { checkIn: 'asc' as const },
    select: {
      id: true, city: true, hotel: true, checkIn: true, checkOut: true, ownArrangement: true,
      roomType: true, mealType: true, address: true, contact: true,
    },
  },
} as const

export type MdBooking = NonNullable<Awaited<ReturnType<typeof loadMdBooking>>>

export async function loadMdBooking(ref: string) {
  return prisma.booking.findUnique({ where: { bookingRef: ref }, select: MD_BOOKING_SELECT })
}

/** The guest's extra WhatsApp numbers for many bookings, one query. */
async function extraNumbersFor(refs: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!refs.length) return out
  const rows = await prisma.systemSetting.findMany({
    where: { key: { in: refs.map(r => EXTRA_WA_PREFIX + r.toUpperCase()) } },
  }).catch(() => [])
  for (const r of rows) {
    try {
      const j = JSON.parse(r.value) as { numbers?: { phone?: string }[] }
      out.set(r.key.slice(EXTRA_WA_PREFIX.length), (j.numbers ?? []).map(n => String(n.phone ?? '')).filter(Boolean))
    } catch { /* unreadable row = no extras */ }
  }
  return out
}

export function extraNumbersOf(ref: string): Promise<string[]> {
  return extraNumbersFor([ref]).then(m => m.get(ref.toUpperCase()) ?? [])
}

export function detectFor(b: MdBooking, cfg: MissingDetailsConfig, extra: string[] = []) {
  return detectMissing({
    arrivalDate: b.arrivalDate,
    departureDate: b.departureDate,
    contactEmail: b.contactEmail,
    contactPhone: b.contactPhone,
    contactWhatsapp: b.contactWhatsapp,
    hotelOnly: b.hotelOnly,
    flightOnly: b.flightOnly,
    activityOnly: b.activityOnly,
    flights: b.flights,
    accommodations: b.accommodations,
    extraNumbers: extra,
  }, cfg.checks, cfg.flightRule)
}

export function toRow(b: MdBooking, today: string, cfg: MissingDetailsConfig, extra: string[], state: OutreachState | null, isTest: boolean): MdRow {
  const { missing, waived } = detectFor(b, cfg, extra)
  const arrival = ymd(b.arrivalDate)
  const guestPhone = [b.contactWhatsapp, b.contactPhone, ...extra].find(v => String(v ?? '').replace(/\D/g, '').length >= 7) ?? null
  return {
    bookingRef: b.bookingRef,
    isNumber: b.isNumber,
    status: b.status,
    country: b.operationCountry,
    agent: b.agent,
    source: bookingSourceOf(b.agent),
    fileHandler: b.fileHandler,
    leadName: b.passengers[0]?.name ?? null,
    pax: (b.paxAdults ?? 0) + (b.paxChildren ?? 0) + (b.paxInfants ?? 0),
    destination: b.tourDestination,
    arrival,
    departure: ymd(b.departureDate),
    daysToGo: dayDiff(today, arrival),
    marks: { hotelOnly: !!b.hotelOnly, flightOnly: !!b.flightOnly, activityOnly: !!b.activityOnly, test: isTest },
    contacts: {
      guestEmails: emailsIn(b.contactEmail),
      guestPhone,
      agentEmail: emailsIn(b.agentEmail)[0] ?? null,
      agentPhone: b.agentWhatsapp || b.agentPhone || null,
    },
    missing,
    waived,
    flightsOnFile: b.flights.length,
    outreach: {
      stage: stageOf(state, missing.length),
      mails: state?.mails ?? 0,
      reminders: state?.reminders ?? 0,
      whatsapps: state?.whatsapps ?? 0,
      uploads: state?.uploads ?? 0,
      replies: state?.replies ?? 0,
      pendingSuggestions: state?.suggestions.filter(s => s.status === 'pending').length ?? 0,
      firstSentAt: state?.firstSentAt ?? null,
      lastSentAt: state?.lastSentAt ?? null,
      paused: state?.paused ?? false,
      resolvedAt: state?.resolvedAt ?? null,
    },
  }
}

export interface CollectOptions {
  from: string
  to: string
  /** Free text: ref / IS number / guest name. Overrides the window. */
  q?: string
  countries?: string[] | null
}

/** Today in the settings' timezone, as yyyy-mm-dd. */
export function todayIn(timeZone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

export async function collectRows(cfg: MissingDetailsConfig, opts: CollectOptions): Promise<MdRow[]> {
  const today = todayIn(cfg.timezone)
  const countryWhere = opts.countries ? { operationCountry: { in: opts.countries as never[] } } : {}
  const q = (opts.q ?? '').trim()
  const where = q.length >= 2
    ? {
      status: { notIn: DEAD_STATUSES as never[] },
      ...countryWhere,
      OR: [
        { bookingRef: { contains: q } },
        { isNumber: { contains: q } },
        { passengers: { some: { name: { contains: q } } } },
      ],
    }
    : {
      status: { notIn: DEAD_STATUSES as never[] },
      ...countryWhere,
      arrivalDate: { gte: new Date(`${opts.from}T00:00:00.000Z`), lte: new Date(`${opts.to}T23:59:59.999Z`) },
    }

  const bookings = await prisma.booking.findMany({
    where,
    select: MD_BOOKING_SELECT,
    orderBy: { arrivalDate: 'asc' },
    take: q ? 80 : 2000,
  })
  const refs = bookings.map(b => b.bookingRef)
  const [states, extras, tests] = await Promise.all([
    getOutreachStates(refs),
    extraNumbersFor(refs),
    testBookingGuestBlockRefs().catch(() => [] as string[]),
  ])
  const testSet = new Set(tests.map(t => t.toUpperCase()))
  return bookings.map(b => {
    const key = b.bookingRef.toUpperCase()
    return toRow(b, today, cfg, extras.get(key) ?? [], states.get(key) ?? null, testSet.has(key))
  })
}
