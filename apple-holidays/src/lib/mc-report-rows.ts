/**
 * MC Report rows — the movement chart, loaded without a session.
 *
 * Moved out of `api/mc-report/route.ts` so the page and the automated MC
 * reports (lib/mc-auto-report) read exactly the same rows: the route keeps the
 * auth and country-scope decisions, this file does everything after them.
 * Read-only — nothing here writes.
 */
import { isTestText } from '@/lib/test-file'
import { prisma } from '@/lib/prisma'
import { countryScope } from '@/lib/country-detection'
import { resolveIsLeisure } from '@/lib/leisure-day'
import { resolveIsHotelOnly, resolveNoDriverNeeded } from '@/lib/driver-requirement'
import { loadTicketsControl } from '@/lib/tickets-control'
import { loadMovementTicketStats } from '@/lib/ticket-days'
import { loadMcDetails, loadBookingContext, type McBookingContext } from '@/lib/mc-details'
import { loadMcDone } from '@/lib/mc-done'
import { loadMcSuppliers } from '@/lib/mc-supplier'
import { testBookingWhere } from '@/lib/test-bookings'
import { markTourEdges, type McAgendaConfirm, type McFilterRow, type McReconfirm, type UnchartedTour } from '@/lib/mc-report-filters'
import { loadReconfirmMarks } from '@/lib/reconfirmation/desk-done'
import type { ReconfirmMark } from '@/lib/reconfirmation/desk-done-shared'
import { readAgendaSeals } from '@/lib/agenda-confirm'
import { needsAgendaConfirm } from '@/lib/agenda-confirmation/shared'
import type { Prisma } from '@prisma/client'

/**
 * Admin explicit narrowing: SINGAPORE / MALAYSIA match their own value PLUS any
 * legacy SINGAPORE_MALAYSIA bookings carrying the matching ref prefix.
 */
export function mcCountryWhere(country: string): Record<string, unknown> {
  if (country === 'SINGAPORE') {
    return { OR: [{ operationCountry: 'SINGAPORE' }, { operationCountry: 'SINGAPORE_MALAYSIA', bookingRef: { startsWith: 'SG' } }] }
  }
  if (country === 'MALAYSIA') {
    return { OR: [{ operationCountry: 'MALAYSIA' }, { operationCountry: 'SINGAPORE_MALAYSIA', bookingRef: { startsWith: 'MY' } }] }
  }
  if (country === 'SINGAPORE_MALAYSIA') {
    return { operationCountry: { in: countryScope(country)! } }
  }
  return { operationCountry: country }
}

/**
 * The cancellation-approval trail, on every charted row.
 *
 * A file whose cancellation is still sitting with accounts is the worst kind of
 * row on this chart: it looks like ordinary work, so drivers keep being
 * allocated against it, while somebody has already asked for it to be called
 * off. The chart cannot say that unless it carries who asked, when, and why —
 * so both queries select the same trail through this one shape.
 */
const CANCELLATION_SELECT = {
  cancelRequestedAt:    true,
  cancelledByName:      true,
  cancellationReason:   true,
  cancellationFeeTotal: true,
  cancelPrevStatus:     true,
  currency:             true,
  // Read only to flag test files (same rule as the Ops Board) — never sent on.
  cancelDecisionNote:   true,
  otherNote:            true,
  importantNotes:       true,
  clientRequest:        true,
  policyNotes:          true,
  tips:                 true,
  amendmentNote:        true,
} as const

/** Lead guest first; a file with no lead marked falls back to its first passenger. */
const LEAD_GUEST_SELECT = {
  passengers: {
    select:  { name: true, contact: true },
    orderBy: [{ isLead: 'desc' as const }, { id: 'asc' as const }],
    take:    1,
  },
} satisfies Prisma.BookingSelect

/**
 * The booking-level context a row carries (flights, meal preferences, special
 * requests, tour-level settlement figures) — see `loadBookingContext`. Flights
 * are narrowed to the row's own date plus the file's arrival and departure, so
 * a ten-day tour does not ship its whole flight list on every row.
 */
function contextFields(ctx: McBookingContext | undefined, date: string) {
  if (!ctx) return { flights: [], arrivalDate: null, departureDate: null, mealPrefs: [], bookingRequests: [], tourFigures: null }
  return {
    flights: ctx.flights.filter(f => f.date === date || f.direction !== 'INT'),
    arrivalDate:   ctx.arrivalDate,
    departureDate: ctx.departureDate,
    mealPrefs:       ctx.mealPrefs,
    bookingRequests: ctx.requests,
    tourFigures:     ctx.tour,
  }
}

/** Flattens that trail into the plain fields the chart rows carry. */
function cancellationFields(b: {
  cancelRequestedAt:    Date | null
  cancelledByName:      string | null
  cancellationReason:   string | null
  cancellationFeeTotal: unknown
  cancelPrevStatus:     string | null
  currency:             string | null
  cancelDecisionNote?:  string | null
  otherNote?:           string | null
  importantNotes?:      string | null
  clientRequest?:       string | null
  policyNotes?:         string | null
  tips?:                string | null
  amendmentNote?:       string | null
  passengers?:          { name: string | null }[]
}) {
  return {
    testFile: isTestText(
      b.passengers?.[0]?.name, b.cancellationReason, b.cancelDecisionNote, b.otherNote,
      b.importantNotes, b.clientRequest, b.policyNotes, b.tips, b.amendmentNote,
    ),
    cancelRequestedAt: b.cancelRequestedAt ? b.cancelRequestedAt.toISOString() : null,
    cancelRequestedBy: b.cancelledByName ?? null,
    cancelReason:      b.cancellationReason ?? null,
    cancelFeeTotal:    b.cancellationFeeTotal != null ? Number(b.cancellationFeeTotal) : null,
    cancelHeldAt:      b.cancelPrevStatus ?? null,
    currency:          b.currency ?? null,
  }
}

/**
 * The TE agenda confirmation mark for one booking — same scope rule as the daily
 * report tile, the Agenda Confirmation desk and the Ops Board gauge.
 */
function agendaMark(
  b: { bookingRef: string; status: string; cancelledAt?: Date | null; hotelOnly?: boolean | null; flightOnly?: boolean | null },
  seals: Map<string, { sealed: boolean }>,
): McAgendaConfirm {
  if (!needsAgendaConfirm(b)) return 'na'
  return seals.get(b.bookingRef.trim().toUpperCase())?.sealed ? 'confirmed' : 'pending'
}

/**
 * Guest reconfirmation for one booking — the Reconfirmation desk's verdict (AI
 * call, or the final agenda by WhatsApp / email when the calls could not work),
 * else a written-up TE call. Same scope as the agenda mark: Draft, cancelled,
 * Hotel / Flight Only need none.
 */
function reconfirmMark(
  b: { bookingRef: string; status: string; cancelledAt?: Date | null; hotelOnly?: boolean | null; flightOnly?: boolean | null },
  marks: Map<string, ReconfirmMark>,
): { reconfirm: McReconfirm; reconfirmHow: string | null } {
  if (!needsAgendaConfirm(b)) return { reconfirm: 'na', reconfirmHow: null }
  const m = marks.get(b.bookingRef.trim().toUpperCase())
  return { reconfirm: m?.state ?? 'pending', reconfirmHow: m?.how ?? null }
}

// Merges optional search + country + test-booking conditions into a single booking WHERE clause
function buildBookingWhere(
  search: string | null,
  countryWhere: Record<string, unknown> | undefined,
  testClause: Record<string, unknown> | null,
): Record<string, unknown> | undefined {
  const conditions: Record<string, unknown>[] = []
  if (countryWhere) conditions.push(countryWhere)
  if (testClause) conditions.push(testClause)
  if (search) conditions.push({
    OR: [
      { bookingRef:     { contains: search } },
      { isNumber:       { contains: search } },
      { agentBookingId: { contains: search } },
      { agent:          { contains: search } },
      { passengers:     { some: { name: { contains: search } } } },
      { passengers:     { some: { contact: { contains: search } } } },
      { contactPhone:   { contains: search } },
    ],
  })
  if (conditions.length === 0) return undefined
  if (conditions.length === 1) return conditions[0]
  return { AND: conditions }
}

/**
 * Hotel Only bookings, rendered as movement-chart rows.
 *
 * These files have no agenda by design (see `hotel-only.ts`), so a chart built
 * only from `agendaItem` would show nothing for them — and a guest sleeping in
 * Kandy tonight would be invisible on the one page operations reads to know who
 * is out there. The stays themselves are the movements, so each accommodation
 * becomes a row on its check-in date: same shape as a real chart row, marked so
 * the page can badge it rather than pretend a driver is missing.
 *
 * Deliberately never merged into the agenda query — a Hotel Only booking that
 * still carries a half-built agenda from before it was marked would otherwise
 * appear twice, once as a stay and once as movements nobody will drive.
 */
async function hotelOnlyRows(
  dateFilter: { gte?: Date; lte?: Date },
  bookingWhere: Record<string, unknown> | undefined,
  serviceType: string | null,
) {
  // The chart's Type filter is about transfers. Hotel Only carries none, so any
  // narrowing to a transfer type must exclude these rows rather than coerce them.
  if (serviceType && serviceType !== 'OWN_ARRANGEMENT') return []

  const stays = await prisma.accommodation.findMany({
    where: {
      ...(Object.keys(dateFilter).length > 0 ? { checkIn: dateFilter } : {}),
      // Cancelled files are charted like any other and badged as cancelled by
      // the page — the same way the agenda query below treats them. Hiding them
      // here would make a cancelled Hotel Only stay the one row that vanishes.
      booking: {
        ...(bookingWhere ?? {}),
        hotelOnly: true,
      },
    } as Prisma.AccommodationWhereInput,
    include: {
      booking: {
        select: {
          id: true,
          bookingRef: true, isNumber: true, agentBookingId: true,
          paxAdults: true, paxChildren: true, agent: true, contactPhone: true, contactWhatsapp: true, status: true,
          ...CANCELLATION_SELECT,
          ...LEAD_GUEST_SELECT,
        },
      },
    },
    orderBy: [{ checkIn: 'asc' }, { city: 'asc' }],
  })

  // Meal preferences and special requests apply to every destination — a
  // guest on a Hotel Only file still eats. Flights are waived on these files.
  const context = await loadBookingContext(
    Array.from(new Map(stays.map(s => [s.booking.id, { ...s.booking, operationCountry: null }])).values()),
  )

  return stays.map(s => {
    const nights = s.nights || Math.max(
      1, Math.round((s.checkOut.getTime() - s.checkIn.getTime()) / 86_400_000),
    )
    const out = s.checkOut.toISOString().slice(0, 10)
    return {
      id:             `hotel-only:${s.id}`,
      date:           s.checkIn.toISOString().slice(0, 10),
      vnCode:         s.booking.bookingRef,
      isNumber:       s.booking.isNumber       ?? null,
      agentBookingId: s.booking.agentBookingId ?? null,
      location:       s.city,
      paxAdults:      s.booking.paxAdults,
      paxChildren:    s.booking.paxChildren,
      fromPoint:      null,
      toPoint:        s.hotel,
      details:        [
        s.hotel,
        `${nights} night${nights === 1 ? '' : 's'} → ${out}`,
        s.roomType || null,
      ].filter(Boolean).join(' · '),
      mealPlan:       s.mealType ?? null,
      meetingTime:    null,
      // Nothing is driven, so the row reads as the guest's own arrangement — the
      // same service type the chart already uses for "we do not move this".
      serviceType:    'OWN_ARRANGEMENT' as const,
      isLeisure:      false,
      isHotelOnly:    true,
      /** The whole booking is Hotel Only, not just this movement. */
      isHotelOnlyBooking: true,
      /** Checkout date, so the chart can show the span without re-deriving it. */
      checkOut:       out,
      nights,
      vendor:         null,
      vendorName:     null,
      driverId:       null,
      vendorId:       null,
      driverPhotoUrl: null,
      driverName:     null,
      driverPhone:    null,
      vehicleType:    null,
      vehiclePlate:   null,
      driverRate:     null,
      rateCurrency:   null,
      // Nothing is driven and no agenda exists, so there is nobody to assign —
      // the chart uses these to keep the guide / tour-vendor cells empty.
      guideId:         null,
      guideName:       null,
      guidePhone:      null,
      tourVendorId:    null,
      tourVendorName:  null,
      tourVendorPhone: null,
      operationCountry: null,
      vehicleTypeHint: null,
      mcDetails:      null,
      done:           null,
      supplier:       null,
      ...contextFields(context.get(s.booking.id), s.checkIn.toISOString().slice(0, 10)),
      flights:        [],
      tourFigures:    null,
      leadGuest:      s.booking.passengers[0]?.name ?? null,
      leadGuestPhone: s.booking.passengers[0]?.contact?.trim() || s.booking.contactPhone?.trim() || null,
      guestWhatsapp:  s.booking.contactWhatsapp?.trim() || null,
      agent:          s.booking.agent ?? null,
      bookingStatus:  s.booking.status,
      ...cancellationFields(s.booking),
    }
  })
}

export interface McRowsQuery {
  dateFrom?: string | null
  dateTo?: string | null
  /** The server-side Tour Ref / IS / Agent ID search box. */
  search?: string | null
  serviceType?: string | null
  /** Booking WHERE for the country scope — decided by the caller. */
  countryWhere?: Record<string, unknown>
  tests?: 'exclude' | 'include' | 'only'
}

export interface McRowsResult {
  data: Record<string, unknown>[]
  uncharted: UnchartedTour[]
}

/** Every chart row for the window, plus the tours starting / ending with no row. */
export async function loadMcRows(q: McRowsQuery): Promise<McRowsResult> {
  const bookingCountryWhere = q.countryWhere
  const dateFrom = q.dateFrom || null
  const dateTo   = q.dateTo || null
  const search   = q.search || null
  const serviceType = q.serviceType || null

  const dateFilter: { gte?: Date; lte?: Date } = {}
  if (dateFrom) dateFilter.gte = new Date(dateFrom)
  if (dateTo) {
    const to = new Date(dateTo)
    to.setHours(23, 59, 59, 999)
    dateFilter.lte = to
  }

  /**
   * Test bookings — marked on the shared register in OPS or Accounts
   * (src/lib/test-bookings.ts) — are kept off the chart, the same as All
   * Bookings. `tests=include` / `tests=only` opt back in. Fail-open: if the
   * register cannot be read, nothing is hidden.
   */
  const tests = await testBookingWhere(q.tests ?? 'exclude')

  const bookingWhere = buildBookingWhere(search, bookingCountryWhere, tests.clause)

  // Hotel Only stays do not depend on the agenda query — start them alongside it.
  const hotelOnlyPromise = hotelOnlyRows(dateFilter, bookingWhere, serviceType)
  // Its error is re-thrown where it is awaited below; this only stops an
  // unhandled rejection if the agenda query fails first.
  hotelOnlyPromise.catch(() => {})

  const items = await prisma.agendaItem.findMany({
    where: {
      ...(Object.keys(dateFilter).length > 0 ? { date: dateFilter } : {}),
      ...(serviceType ? { serviceType: serviceType as never } : {}),
      agenda: {
        // Hotel Only files are represented by their stays instead — see
        // `hotelOnlyRows`. Excluding them here is what stops a booking marked
        // after its agenda was built from appearing on the chart twice.
        booking: { ...(bookingWhere ?? {}), hotelOnly: false },
      },
    },
    include: {
      agenda: {
        include: {
          booking: {
            select: {
              id:             true,
              bookingRef:     true,
              isNumber:       true,
              agentBookingId: true,
              paxAdults:      true,
              paxChildren:    true,
              agent:          true,
              contactPhone:   true,
              contactWhatsapp: true,
              status:         true,
              // Agenda-confirm scope (see agendaMark).
              flightOnly:     true,
              cancelledAt:    true,
              // Decides which partner columns the chart shows for this row.
              operationCountry: true,
              ...CANCELLATION_SELECT,
              ...LEAD_GUEST_SELECT,
            },
          },
        },
      },
      assignment: {
        include: {
          driver: {
            include: {
              vehicle: {
                include: { vendor: true },
              },
            },
          },
          vendor: {
            select: { id: true, name: true, phone: true },
          },
          // Guide / tour vendor run the movement alongside the driver — the
          // chart shows them in their own columns and assigns from there.
          guide:      { select: { id: true, name: true, phone: true, whatsappPhone: true } },
          tourVendor: { select: { id: true, name: true, phone: true, whatsappPhone: true } },
        },
      },
    },
    orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
  })

  // Tickets Control (a Vietnam-only note per movement), the MC Report desk
  // figures (every country) and the booking-level context — independent reads.
  const [ticketsControl, mcDetails, doneMarks, suppliers, context, ticketStats, seals, reconfirmMarks] = await Promise.all([
    loadTicketsControl(
      items.filter(i => i.agenda.booking.operationCountry === 'VIETNAM').map(i => i.id),
    ),
    loadMcDetails(items.map(i => i.id)),
    loadMcDone(items.map(i => i.id)),
    // The Accounts supplier (Suppliers Manage) each movement is paid to.
    loadMcSuppliers(items.map(i => i.id)),
    loadBookingContext(Array.from(new Map(items.map(i => [i.agenda.booking.id, i.agenda.booking])).values())),
    // Tickets placed on each movement (uploaded / total) and, per booking, the
    // tickets still on no movement — the chart's "Tickets" column. Never throws.
    loadMovementTicketStats(
      items.map(i => i.id),
      Array.from(new Set(items.map(i => i.agenda.booking.id))),
    ),
    // TE agenda seals — one system_settings read; never throws.
    readAgendaSeals(Array.from(new Set(items.map(i => i.agenda.booking.bookingRef)))),
    // Guest reconfirmation (desk verdict / logged call) — never throws.
    loadReconfirmMarks(Array.from(new Set(items.map(i => i.agenda.booking.bookingRef)))).catch(() => new Map<string, ReconfirmMark>()),
  ])

  const data: Record<string, unknown>[] = items.map(item => ({
    id:             item.id,
    date:           item.date.toISOString().slice(0, 10),
    vnCode:         item.agenda.booking.bookingRef,
    isNumber:       item.agenda.booking.isNumber       ?? null,
    agentBookingId: item.agenda.booking.agentBookingId ?? null,
    location:       item.location,
    paxAdults:      item.agenda.booking.paxAdults,
    paxChildren:    item.agenda.booking.paxChildren,
    fromPoint:      item.fromPoint ?? null,
    toPoint:        item.toPoint   ?? null,
    details:        item.details   ?? null,
    mealPlan:       item.mealPlan  ?? null,
    meetingTime:    item.meetingTime ?? null,
    serviceType:    item.serviceType,
    // Free day — shown as a "Leisure Day" marker instead of an empty driver cell.
    // Both flags on = No Driver Needed (a vendor covers it): not a leisure day,
    // but it keeps isHotelOnly so every "needs a driver" check skips it.
    isLeisure:      resolveIsLeisure(item) && !resolveNoDriverNeeded(item),
    // Accommodation / own transport — same "no driver needed" marker.
    isHotelOnly:    resolveIsHotelOnly(item),
    noDriverNeeded: resolveNoDriverNeeded(item),
    vendor:         item.assignment?.vendor?.name
                      ?? item.assignment?.vendorName
                      ?? item.assignment?.driver?.vehicle?.vendor?.name
                      ?? item.assignment?.driverName
                      ?? null,
    driverId:       item.assignment?.driverId ?? null,
    vendorId:       item.assignment?.vendorId ?? null,
    driverPhotoUrl: item.assignment?.driver?.photoUrl ?? null,
    driverName:     item.assignment?.driverName ?? item.assignment?.driver?.name ?? null,
    driverPhone:    item.assignment?.driverPhone ?? item.assignment?.driver?.phone ?? null,
    vehicleType:    item.assignment?.vehicleType  ?? null,
    vehiclePlate:   item.assignment?.vehiclePlate ?? null,
    // Kept apart from `vendor` above, which falls back to the driver's name for
    // display: the assign dialog needs the transport vendor's real name only.
    vendorName:     item.assignment?.vendor?.name ?? item.assignment?.vendorName ?? null,
    driverRate:     item.assignment?.driverRate != null ? Number(item.assignment.driverRate) : null,
    rateCurrency:   item.assignment?.rateCurrency ?? null,
    // A guide / tour vendor typed by hand has no directory record, so the stored
    // name wins and the linked record only fills the gaps.
    guideId:         item.assignment?.guideId ?? null,
    guideName:       item.assignment?.guideName ?? item.assignment?.guide?.name ?? null,
    guidePhone:      item.assignment?.guidePhone
                       ?? item.assignment?.guide?.whatsappPhone
                       ?? item.assignment?.guide?.phone
                       ?? null,
    tourVendorId:    item.assignment?.tourVendorId ?? null,
    tourVendorName:  item.assignment?.tourVendorName ?? item.assignment?.tourVendor?.name ?? null,
    tourVendorPhone: item.assignment?.tourVendorPhone
                       ?? item.assignment?.tourVendor?.whatsappPhone
                       ?? item.assignment?.tourVendor?.phone
                       ?? null,
    // Which partner kinds this row's country operates with is a Settings
    // question the page answers per row, so it needs the booking's country.
    operationCountry: item.agenda.booking.operationCountry ?? null,
    ticketsControl: ticketsControl[item.id] ?? null,
    tickets:        ticketStats.byItem[item.id] ?? null,
    unplacedTickets: ticketStats.unplacedByBooking[item.agenda.booking.id] ?? 0,
    mcDetails:      mcDetails[item.id] ?? null,
    done:           doneMarks[item.id] ?? null,
    supplier:       suppliers[item.id] ?? null,
    // What the Vehicle Type column shows when the movement itself carries none:
    // the assigned driver's registered vehicle, then (Sri Lanka) the booking's
    // allocation-board vehicle. Kept apart from `vehicleType`, which the assign
    // dialog edits and must stay the movement's own value.
    vehicleTypeHint: item.assignment?.driver?.vehicle?.type
                       ? { value: item.assignment.driver.vehicle.type, source: 'driver' }
                       : context.get(item.agenda.booking.id)?.allocationVehicleType
                         ? { value: context.get(item.agenda.booking.id)!.allocationVehicleType, source: 'allocation' }
                         : null,
    ...contextFields(context.get(item.agenda.booking.id), item.date.toISOString().slice(0, 10)),
    leadGuest:      item.agenda.booking.passengers[0]?.name ?? null,
    leadGuestPhone: item.agenda.booking.passengers[0]?.contact?.trim() || item.agenda.booking.contactPhone?.trim() || null,
    guestWhatsapp:  item.agenda.booking.contactWhatsapp?.trim() || null,
    agent:          item.agenda.booking.agent    ?? null,
    bookingStatus:  item.agenda.booking.status,
    agendaConfirm:  agendaMark({ ...item.agenda.booking, hotelOnly: false }, seals),
    ...reconfirmMark({ ...item.agenda.booking, hotelOnly: false }, reconfirmMarks),
    ...cancellationFields(item.agenda.booking),
    isHotelOnlyBooking: false,
    checkOut:       null,
    nights:         null,
  }))

  const hotelOnly = await hotelOnlyPromise

  // One chart, sorted as one list — a stay must sit on its date beside the
  // transfers happening the same day, not in a block of its own at the end.
  // A tour whose first (or last) day has no airport row still starts (ends)
  // that day: one of its rows stands in, so Arrivals / Departures count every
  // tour the Ops Board and All Bookings do. Skipped under a service-type filter,
  // which hides the very rows that decide it.
  const sortedRows = [...data, ...hotelOnly].sort((a, b) =>
    String(a.date).localeCompare(String(b.date))
    || String(a.vnCode).localeCompare(String(b.vnCode)),
  )
  const merged = serviceType ? sortedRows
    : markTourEdges(sortedRows as unknown as McFilterRow[]) as unknown as typeof sortedRows

  const uncharted = serviceType ? [] : await unchartedTours(dateFilter, bookingWhere, merged as unknown as { vnCode: string; date: string }[])
    .catch(err => { console.error('[mc-report] uncharted tours lookup failed:', err); return [] as UnchartedTour[] })

  // `data` stays the row array every caller reads; the extra list rides beside it.
  return { data: merged, uncharted }
}

/**
 * Bookings starting or ending in the window that have no chart row on that day
 * - most often no agenda at all yet. They have nothing to draw, but they are
 * tours starting / ending, so the page counts and lists them on the Arrivals /
 * Departures cards. Same booking scope as the chart (country, search, test
 * register); cancelled and text-marked test files are flagged, not dropped, so
 * the page's own toggles decide.
 */
async function unchartedTours(
  dateFilter: { gte?: Date; lte?: Date },
  bookingWhere: Record<string, unknown> | undefined,
  rows: { vnCode: string; date: string }[],
): Promise<UnchartedTour[]> {
  if (!dateFilter.gte && !dateFilter.lte) return []
  const bookings = await prisma.booking.findMany({
    where: {
      AND: [
        bookingWhere ?? {},
        { OR: [{ arrivalDate: dateFilter }, { departureDate: dateFilter }] },
      ],
    } as Prisma.BookingWhereInput,
    select: {
      bookingRef: true, isNumber: true, agent: true, status: true,
      hotelOnly: true, flightOnly: true, cancelledAt: true,
      arrivalDate: true, departureDate: true, paxAdults: true, paxChildren: true,
      tourAgenda: { select: { _count: { select: { items: true } } } },
      ...CANCELLATION_SELECT,
      ...LEAD_GUEST_SELECT,
    },
    take: 2000,
  })

  const [seals, reconfirmMarks] = await Promise.all([
    readAgendaSeals(bookings.map(b => b.bookingRef)),
    loadReconfirmMarks(bookings.map(b => b.bookingRef)).catch(() => new Map<string, ReconfirmMark>()),
  ])
  const charted = new Set(rows.map(r => `${r.vnCode}|${String(r.date).slice(0, 10)}`))
  const inWindow = (d: Date) =>
    (!dateFilter.gte || d >= dateFilter.gte) && (!dateFilter.lte || d <= dateFilter.lte)
  const day = (d: Date) => d.toISOString().slice(0, 10)

  const out: UnchartedTour[] = []
  for (const b of bookings) {
    const arrival = day(b.arrivalDate), departure = day(b.departureDate)
    const starts = inWindow(b.arrivalDate)   && !charted.has(`${b.bookingRef}|${arrival}`)
    const ends   = inWindow(b.departureDate) && !charted.has(`${b.bookingRef}|${departure}`)
    if (!starts && !ends) continue
    out.push({
      vnCode:        b.bookingRef,
      isNumber:      b.isNumber ?? null,
      leadGuest:     b.passengers[0]?.name ?? null,
      agent:         b.agent ?? null,
      arrivalDate:   arrival,
      departureDate: departure,
      paxAdults:     b.paxAdults,
      paxChildren:   b.paxChildren,
      bookingStatus: b.status,
      testFile:      cancellationFields(b).testFile,
      starts,
      ends,
      hasAgenda:     (b.tourAgenda?._count.items ?? 0) > 0,
      agendaConfirm: agendaMark(b, seals),
      ...reconfirmMark(b, reconfirmMarks),
    })
  }
  return out.sort((a, b) => a.vnCode.localeCompare(b.vnCode))
}
