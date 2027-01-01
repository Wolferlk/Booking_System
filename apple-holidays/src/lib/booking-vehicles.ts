/**
 * "Vehicle & Driver" for one booking — what was SOLD and who is DRIVING it.
 *
 *   Quoted vehicle   AppleSystem bookings: the quotation's
 *                    `transport.vehicle.vehicle_type` code (an
 *                    `apple_vehicle_rate` id, e.g. 981) resolved to its name and
 *                    pax band — see as-vehicle-catalog.ts.
 *                    Aahaas B2C bookings: the store order's vehicles —
 *                    `ai_transport_booking` (chauffeur planner) and the vehicle
 *                    a lifestyle transfer was sold on (`package_type`).
 *   Assigned crew    OPS's own records: every agenda movement's Assignment
 *                    (driver, phone, vehicle type, plate, vendor, guide), plus
 *                    the Sri Lanka whole-tour driver allocation.
 *
 * The AppleSystem quoted vehicle is read from OPS (`booking_quoted_vehicles`,
 * saved at import / re-sync). The only write is that one row, for a booking
 * imported before it was captured. Everything else is read-only: Prisma reads,
 * AppleSystem GETs/quote reads, and the guarded B2C `b2cQuery` (SELECT-only).
 * Each part fails on its own and the rest of the card still renders.
 */
import { prisma } from './prisma'
import { withAsDeadline } from './applesystem'
import { fetchQuoteForRef, ASLookupError } from './as-quote-lookup'
import { resolveAsVehicle } from './as-vehicle-catalog'
import { quotedVehicleOf } from './as-booking-map'
import {
  getStoredQuotedVehicle, upsertQuotedVehicle, quotedVehicleRow, countryIdFor, type StoredQuotedVehicle,
} from './booking-quoted-vehicle-store'
import { isB2cOriginBooking } from './b2c-booking-sync'
import { resolveLiveOrderId } from './b2c-order-chain'
import {
  fetchOrderQuoteDays, fetchOrderTransportJourneys, fetchOrderVehicles, isB2cConfigured, type B2cOrderVehicleRow,
} from './b2c-db'
import { buildSoldLines, parseQuoteLines, type GuestTripDetails, type QuoteLine, type SoldLine } from './b2c-sold-lines'
import { withoutCosts, type TransportJourney } from './transport-cost'

export interface QuotedVehicle {
  source: 'applesystem' | 'b2c-transport' | 'b2c-lifestyle'
  /** AppleSystem vehicle code (apple_vehicle_rate id) — "981". */
  code: string | null
  /** Vehicle name — "Van (F/R)", "Car", "Van 9 seater". */
  name: string | null
  /** Full display line — "Van (F/R) (4 - 4)". */
  label: string
  /** AppleSystem apple_vehicle_type id behind the code. */
  typeId: number | null
  paxMin: number | null
  paxMax: number | null
  model: string | null
  count: number | null
  /** 'private' | 'sic' */
  basis: string | null
  /** budget / standard / premium / deluxe / luxury */
  category: string | null
  supplier: string | null
  product: string | null
  date: string | null
  endDate: string | null
  distanceKm: number | null
  /** Was the code found in the vehicle catalogue? */
  resolved: boolean
  /** Aahaas: seats of the vehicle sold (each, when several). */
  seats?: number | null
  /** Aahaas transfer: the vehicle with its seats in one phrase, "Regular (4 seats)". */
  fullLabel?: string | null
  /** The store names no real vehicle, only "Regular" / "Private": staff screens only. */
  unnamed?: boolean
  /** Hours the rate runs, "08:00-09:00". Not a pickup time. */
  hours?: string | null
  /** Picked by a person on Travel Quote GPT. */
  byHand?: boolean
  /** What the store order was booked on, when the quotation picked another. */
  bookedAs?: string | null
  /** Money — only filled for users who may read the P&L. */
  rates?: {
    /** As quoted, in the quote currency (converted by Apple). */
    quoteCurrency: string | null
    perKm: number | null
    bata: number | null
    paging: number | null
    /** Apple's own catalogue figures, in Apple's currency (LKR for SL). */
    catalogueCurrency: string | null
    cataloguePerKm: number | null
    catalogueBata: number | null
  }
}

export interface AssignedCrew {
  source: 'agenda' | 'sl-allocation'
  driverName: string | null
  driverPhone: string | null
  vehicleType: string | null
  vehiclePlate: string | null
  vehicleModel: string | null
  vehicleCapacity: number | null
  vendorName: string | null
  guideName: string | null
  guidePhone: string | null
  movements: number
  firstDate: string | null
  lastDate: string | null
  isEmergency?: boolean
}

export interface BookingVehicleSummary {
  bookingRef: string
  channel: 'applesystem' | 'b2c' | 'other'
  quoted: QuotedVehicle[]
  crew: AssignedCrew[]
  /** Agenda movements that need a driver, and how many have one. */
  movementsNeedingDriver: number
  movementsWithDriver: number
  /** B2C chauffeur trips: the road day by day, and (P&L readers only) the cost working. */
  journeys: TransportJourney[]
  /** Non-fatal problems reading a source, for a small footnote. */
  notes: string[]
}

// ── helpers ──────────────────────────────────────────────────────────────────
type Rec = Record<string, unknown>
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || String(v).trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const text = (v: unknown): string | null => {
  const s = String(v ?? '').trim()
  return s ? s : null
}
const ymd = (d: Date | string | null | undefined): string | null => {
  if (!d) return null
  const s = d instanceof Date ? d.toISOString() : String(d)
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}

/** Apple-imported ref: VN… / IS… / SG… / MY… + digits. */
const APPLE_REF = /^(VN|IS|SG|MY)\s*\d+/i

// ── AppleSystem quoted vehicle ───────────────────────────────────────────────
// Saved in OPS (booking_quoted_vehicles) when the booking is created / re-synced.
// Bookings imported before that are read from the quote once and saved, so
// each booking goes to AppleSystem at most once (or when Refresh is pressed).
const QUOTE_TTL_MS = 10 * 60 * 1000
const appleCache = new Map<string, { at: number; value: { vehicle: QuotedVehicle | null; note: string | null } }>()

function fromStored(s: StoredQuotedVehicle): QuotedVehicle {
  return {
    source: 'applesystem',
    code: s.vehicleCode,
    name: s.vehicleName,
    label: s.label,
    typeId: s.typeId,
    paxMin: s.paxMin,
    paxMax: s.paxMax,
    model: null,
    count: null,
    basis: null,
    category: null,
    supplier: null,
    product: null,
    date: null,
    endDate: null,
    distanceKm: s.distanceKm,
    resolved: s.resolved,
    rates: {
      quoteCurrency: s.quoteCurrency,
      perKm: s.ratePerKm,
      bata: s.bata,
      paging: s.paging,
      catalogueCurrency: s.catalogueCurrency,
      cataloguePerKm: s.cataloguePerKm,
      catalogueBata: s.catalogueBata,
    },
  }
}

async function appleQuotedVehicle(
  bookingRef: string,
  lookupRef: string,
  operationCountry: string | null,
  refresh: boolean,
): Promise<{ vehicle: QuotedVehicle | null; note: string | null }> {
  // 1. What OPS saved at import / last sync.
  if (!refresh) {
    const stored = await getStoredQuotedVehicle(bookingRef)
    if (stored?.resolved) return { vehicle: fromStored(stored), note: null }
    if (stored) {
      // Saved with the bare code (catalogue was slow) — name it now.
      const cat = await withAsDeadline({ budgetMs: 20_000, timeoutMs: 8_000 }, () =>
        resolveAsVehicle(stored.countryId, stored.vehicleCode)).catch(() => null)
      if (!cat) {
        return { vehicle: fromStored(stored), note: `Vehicle code ${stored.vehicleCode} could not be named from the AppleSystem catalogue right now.` }
      }
      const row = quotedVehicleRow(bookingRef, {
        code: stored.vehicleCode, countryId: stored.countryId, quoteCurrency: stored.quoteCurrency,
        perKm: stored.ratePerKm, bata: stored.bata, paging: stored.paging,
        catalogueCurrency: stored.catalogueCurrency, distanceKm: stored.distanceKm,
      }, cat, { countryId: stored.countryId, quotationNo: stored.quotationNo, revision: stored.revision })
      await upsertQuotedVehicle(row)
      return { vehicle: fromStored({ ...row, updatedAt: new Date() }), note: null }
    }
  }

  // 2. Not saved yet (imported before this was captured) or Refresh — read the quote.
  const key = lookupRef.toUpperCase().replace(/\s+/g, '')
  const hit = appleCache.get(key)
  if (!refresh && hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.value

  let value: { vehicle: QuotedVehicle | null; note: string | null }
  try {
    const { row, quote } = await withAsDeadline({ budgetMs: 25_000, timeoutMs: 12_000 }, () => fetchQuoteForRef(lookupRef))
    const v = quotedVehicleOf(quote as unknown as Record<string, unknown>)
    if (!v) {
      value = { vehicle: null, note: null }
    } else {
      const countryId = text(row.country) ?? countryIdFor(v, operationCountry)
      const cat = await withAsDeadline({ budgetMs: 20_000, timeoutMs: 8_000 }, () => resolveAsVehicle(countryId, v.code))
      const stored = quotedVehicleRow(bookingRef, v, cat, {
        countryId,
        quotationNo: text(row.quotation_no),
        revision: num(obj(quote).revision),
      })
      if (stored.catalogueCurrency == null && countryId === '62') stored.catalogueCurrency = 'LKR'
      // Save it so the next view reads OPS, not AppleSystem.
      await upsertQuotedVehicle(stored)
      value = {
        vehicle: fromStored({ ...stored, updatedAt: new Date() }),
        note: cat ? null : `Vehicle code ${v.code} could not be named from the AppleSystem catalogue right now.`,
      }
    }
  } catch (err) {
    value = {
      vehicle: null,
      note: err instanceof ASLookupError
        ? err.message
        : `AppleSystem quote could not be read: ${(err as Error)?.message ?? 'unknown error'}`,
    }
    // Don't pin a transient failure for the full TTL.
    appleCache.set(key, { at: Date.now() - QUOTE_TTL_MS + 60_000, value })
    return value
  }
  appleCache.set(key, { at: Date.now(), value })
  return value
}

// ── B2C sold vehicles ────────────────────────────────────────────────────────
const vehicleRowCache = new Map<number, { at: number; value: B2cOrderVehicleRow[] }>()
async function vehicleRowsForOrder(orderId: number, refresh = false): Promise<B2cOrderVehicleRow[]> {
  const hit = vehicleRowCache.get(orderId)
  if (!refresh && hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.value
  const value = await fetchOrderVehicles([orderId])
  vehicleRowCache.set(orderId, { at: Date.now(), value })
  return value
}

const quoteLineCache = new Map<number, { at: number; value: QuoteLine[] }>()
/** The lines of the quotation version behind an order; [] when there is none or it cannot be read. */
async function quoteLinesForOrder(orderId: number, refresh = false): Promise<QuoteLine[]> {
  const hit = quoteLineCache.get(orderId)
  if (!refresh && hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.value
  try {
    const value = parseQuoteLines(await fetchOrderQuoteDays(orderId))
    quoteLineCache.set(orderId, { at: Date.now(), value })
    return value
  } catch (err) {
    console.warn(`[booking-vehicles] quotation of order ${orderId} not read:`, err instanceof Error ? err.message : err)
    return []
  }
}

const lifestyleRows = (rows: B2cOrderVehicleRow[]) => rows.filter((r) => r.source === 'lifestyle')

function transportVehicles(rows: B2cOrderVehicleRow[]): QuotedVehicle[] {
  return rows.filter((r) => r.source === 'transport').map((r) => {
    const name = text(r.vehicle_label)
    return {
      source: 'b2c-transport' as const,
      code: null,
      name,
      label: [r.vehicle_count && Number(r.vehicle_count) > 1 ? `${r.vehicle_count} ×` : null, name ?? 'Vehicle', text(r.vehicle_model) ? `· ${text(r.vehicle_model)}` : null]
        .filter(Boolean).join(' '),
      typeId: null, paxMin: null, paxMax: null,
      model: text(r.vehicle_model),
      count: num(r.vehicle_count),
      basis: text(r.transfer_basis),
      category: text(r.budget_category),
      supplier: text(r.supplier_name),
      product: text(r.product_name),
      date: ymd(r.service_date),
      endDate: ymd(r.end_date),
      distanceKm: num(r.km_chargeable),
      resolved: !!name,
      seats: num(r.seat_capacity) || null,
    }
  })
}

/** The lifestyle lines sold with a vehicle (transfers, private tours). */
function lifestyleVehicles(lines: SoldLine[]): QuotedVehicle[] {
  return lines.flatMap((l) => l.vehicle && l.vehicleName ? [{
    source: 'b2c-lifestyle' as const,
    code: null,
    name: l.vehicleName,
    label: l.vehicleName,
    fullLabel: l.vehicle,
    typeId: null, paxMin: null, paxMax: null,
    model: null,
    count: l.vehicleCount,
    basis: l.titles.some((t) => /\bsic\b/i.test(t)) ? 'sic' : l.titles.some((t) => /private|\bpvt\b/i.test(t)) ? 'private' : null,
    category: null,
    supplier: null,
    product: l.titles[0] ?? null,
    date: l.date,
    endDate: null,
    distanceKm: null,
    resolved: true,
    seats: l.seats,
    unnamed: !l.vehicleNamed,
    hours: l.hours,
    byHand: l.byHand,
    bookedAs: l.bookedAs,
  }] : [])
}

async function b2cQuotedVehicles(orderId: number, refresh = false): Promise<QuotedVehicle[]> {
  const rows = await vehicleRowsForOrder(orderId, refresh)
  return [...transportVehicles(rows), ...lifestyleVehicles(buildSoldLines(lifestyleRows(rows)))]
}

/** Every line of an Aahaas order with what it was sold as. [] for other bookings. Never a price. */
export async function getBookingSoldLines(
  booking: { id: string; bookingRef: string; isNumber: string | null; agent: string | null },
): Promise<SoldLine[]> {
  if (!isB2cConfigured() || !(await isB2cOriginBooking(booking.id, booking.agent).catch(() => false))) return []
  const base = Number(/^\d+$/.test(booking.bookingRef) ? booking.bookingRef : booking.isNumber)
  if (!Number.isInteger(base) || base <= 0) return []
  const { liveOrderId } = await resolveLiveOrderId(base)
  const [rows, quote] = await Promise.all([vehicleRowsForOrder(liveOrderId), quoteLinesForOrder(liveOrderId)])
  return buildSoldLines(lifestyleRows(rows), quote)
}

// ── OPS assignments ──────────────────────────────────────────────────────────
type ItemRow = {
  date: Date
  isLeisure: boolean | null
  isHotelOnly: boolean | null
  assignment: {
    driverId: string | null
    driverName: string | null
    driverPhone: string | null
    vehicleType: string | null
    vehiclePlate: string | null
    vendorName: string | null
    guideName: string | null
    guidePhone: string | null
    driver: { name: string; phone: string; vehicle: { type: string; plateNo: string; brand: string | null; model: string | null; capacity: number } | null } | null
    vendor: { name: string } | null
  } | null
}

function crewFromAgenda(items: ItemRow[]): AssignedCrew[] {
  const groups = new Map<string, AssignedCrew>()
  for (const it of items) {
    const a = it.assignment
    if (!a) continue
    const driverName = text(a.driverName) ?? text(a.driver?.name)
    const plate = text(a.vehiclePlate) ?? text(a.driver?.vehicle?.plateNo)
    const guideName = text(a.guideName)
    if (!driverName && !plate && !text(a.vehicleType) && !guideName) continue
    const key = [a.driverId ?? driverName?.toLowerCase() ?? '', plate?.toUpperCase() ?? '', guideName?.toLowerCase() ?? ''].join('|')
    const date = ymd(it.date)
    const g = groups.get(key)
    if (g) {
      g.movements++
      if (date && (!g.firstDate || date < g.firstDate)) g.firstDate = date
      if (date && (!g.lastDate || date > g.lastDate)) g.lastDate = date
      g.vehicleType ??= text(a.vehicleType) ?? text(a.driver?.vehicle?.type)
      g.driverPhone ??= text(a.driverPhone) ?? text(a.driver?.phone)
      g.vendorName ??= text(a.vendorName) ?? text(a.vendor?.name)
      g.guidePhone ??= text(a.guidePhone)
      continue
    }
    const veh = a.driver?.vehicle
    groups.set(key, {
      source: 'agenda',
      driverName,
      driverPhone: text(a.driverPhone) ?? text(a.driver?.phone),
      vehicleType: text(a.vehicleType) ?? text(veh?.type),
      vehiclePlate: plate,
      vehicleModel: veh ? text([veh.brand, veh.model].filter(Boolean).join(' ')) : null,
      vehicleCapacity: veh?.capacity ?? null,
      vendorName: text(a.vendorName) ?? text(a.vendor?.name),
      guideName,
      guidePhone: text(a.guidePhone),
      movements: 1,
      firstDate: date,
      lastDate: date,
    })
  }
  return Array.from(groups.values()).sort((x, y) => (x.firstDate ?? '').localeCompare(y.firstDate ?? ''))
}

// ── entry point ──────────────────────────────────────────────────────────────
export async function getBookingVehicleSummary(
  bookingRef: string,
  opts: { includeRates: boolean; includeCosts?: boolean; refresh?: boolean },
): Promise<BookingVehicleSummary | null> {
  const booking = await prisma.booking.findUnique({
    where: { bookingRef },
    select: {
      id: true, bookingRef: true, isNumber: true, agent: true, operationCountry: true,
      tourAgenda: {
        select: {
          items: {
            orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
            select: {
              date: true, isLeisure: true, isHotelOnly: true,
              assignment: {
                select: {
                  driverId: true, driverName: true, driverPhone: true, vehicleType: true, vehiclePlate: true,
                  vendorName: true, guideName: true, guidePhone: true,
                  driver: { select: { name: true, phone: true, vehicle: { select: { type: true, plateNo: true, brand: true, model: true, capacity: true } } } },
                  vendor: { select: { name: true } },
                },
              },
            },
          },
        },
      },
      slDriverAllocation: {
        select: {
          vehicleType: true, isEmergency: true, updatedAt: true,
          driver: { select: { name: true, phone: true, vehicle: { select: { type: true, plateNo: true, brand: true, model: true, capacity: true } } } },
          vendor: { select: { name: true } },
        },
      },
    },
  })
  if (!booking) return null

  const notes: string[] = []
  const items = (booking.tourAgenda?.items ?? []) as ItemRow[]
  const crew = crewFromAgenda(items)

  const sl = booking.slDriverAllocation
  if (sl && (sl.driver || sl.vehicleType || sl.vendor)) {
    const veh = sl.driver?.vehicle
    const name = text(sl.driver?.name)
    // Skip if the same driver is already listed from the agenda.
    if (!name || !crew.some(c => c.driverName?.toLowerCase() === name.toLowerCase())) {
      crew.unshift({
        source: 'sl-allocation',
        driverName: name,
        driverPhone: text(sl.driver?.phone),
        vehicleType: text(sl.vehicleType) ?? text(veh?.type),
        vehiclePlate: text(veh?.plateNo),
        vehicleModel: veh ? text([veh.brand, veh.model].filter(Boolean).join(' ')) : null,
        vehicleCapacity: veh?.capacity ?? null,
        vendorName: text(sl.vendor?.name),
        guideName: null,
        guidePhone: null,
        movements: 0,
        firstDate: null,
        lastDate: null,
        isEmergency: sl.isEmergency,
      })
    }
  }

  const needing = items.filter(i => i.isLeisure !== true && i.isHotelOnly !== true)
  const withDriver = needing.filter(i => !!(i.assignment && (i.assignment.driverId || text(i.assignment.driverName))))

  // Channel + sold vehicle.
  const sold = await soldVehiclesFor(booking, !!opts.refresh)
  notes.push(...sold.notes)

  // This card also shows what the quotation picked (chosen by hand, another seat count).
  if (sold.liveOrderId && sold.quoted.some(v => v.source === 'b2c-lifestyle')) {
    try {
      const [rows, quote] = await Promise.all([vehicleRowsForOrder(sold.liveOrderId), quoteLinesForOrder(sold.liveOrderId, !!opts.refresh)])
      sold.quoted = [
        ...sold.quoted.filter(v => v.source !== 'b2c-lifestyle'),
        ...lifestyleVehicles(buildSoldLines(lifestyleRows(rows), quote)),
      ]
    } catch (err) {
      console.error('[booking-vehicles] quotation vehicles', err)
    }
  }

  // Copies, never the cached objects — the cache serves users with P&L access too.
  const shown = sold.quoted.map(({ rates, ...rest }) => (opts.includeRates && rates ? { ...rest, rates: { ...rates } } : rest))

  // The chauffeur trip behind a B2C vehicle. Only this card asks for it, not the
  // allocation board; a failed read leaves the rest of the card as it was.
  let journeys: TransportJourney[] = []
  if (sold.liveOrderId && sold.quoted.some(v => v.source === 'b2c-transport')) {
    try {
      const all = await journeysForOrder(sold.liveOrderId, !!opts.refresh)
      journeys = opts.includeCosts ? all : all.map(withoutCosts)
    } catch (err) {
      console.error('[booking-vehicles] transport journey', err)
      notes.push('The trip route and cost could not be read from the Aahaas store right now.')
    }
  }

  return {
    bookingRef: booking.bookingRef,
    channel: sold.channel,
    journeys,
    quoted: shown,
    crew,
    movementsNeedingDriver: needing.length,
    movementsWithDriver: withDriver.length,
    notes,
  }
}

// ── Sold vehicle only (no crew) ──────────────────────────────────────────────
// Shared by the booking card above, the Sri Lanka Driver Allocation board,
// the agenda page and the guest Tour Confirmation PDF.

type SoldVehicleBooking = {
  id: string
  bookingRef: string
  isNumber: string | null
  agent: string | null
  operationCountry: string | null
}

/** B2C store vehicles change rarely; the board asks for many bookings at once. */
const b2cCache = new Map<number, { at: number; value: QuotedVehicle[]; liveOrderId: number }>()

const journeyCache = new Map<number, { at: number; value: TransportJourney[] }>()
/** A store order's chauffeur trips, WITH costs: strip them before they leave the server. */
async function journeysForOrder(orderId: number, refresh = false): Promise<TransportJourney[]> {
  const hit = journeyCache.get(orderId)
  if (!refresh && hit && Date.now() - hit.at < QUOTE_TTL_MS) return hit.value
  const value = await fetchOrderTransportJourneys([orderId])
  journeyCache.set(orderId, { at: Date.now(), value })
  return value
}

async function soldVehiclesFor(
  booking: SoldVehicleBooking,
  refresh: boolean,
): Promise<{ channel: BookingVehicleSummary['channel']; quoted: QuotedVehicle[]; notes: string[]; liveOrderId?: number }> {
  const notes: string[] = []
  const quoted: QuotedVehicle[] = []
  const isB2c = await isB2cOriginBooking(booking.id, booking.agent).catch(() => false)

  if (isB2c) {
    let live: number | undefined
    const base = Number(/^\d+$/.test(booking.bookingRef) ? booking.bookingRef : booking.isNumber)
    if (!Number.isInteger(base) || base <= 0) {
      notes.push('Cannot tell which Aahaas store order this booking came from.')
    } else if (!isB2cConfigured()) {
      notes.push('The Aahaas store database is not configured on this server.')
    } else {
      const hit = b2cCache.get(base)
      if (!refresh && hit && Date.now() - hit.at < QUOTE_TTL_MS) {
        quoted.push(...hit.value)
        live = hit.liveOrderId
      } else {
        try {
          const { liveOrderId } = await resolveLiveOrderId(base)
          const value = await b2cQuotedVehicles(liveOrderId, refresh)
          b2cCache.set(base, { at: Date.now(), value, liveOrderId })
          live = liveOrderId
          quoted.push(...value)
        } catch (err) {
          notes.push(`Aahaas store vehicles could not be read: ${(err as Error)?.message ?? 'unknown error'}`)
        }
      }
    }
    return { channel: 'b2c', quoted, notes, liveOrderId: live }
  }

  const lookupRef = (booking.isNumber || '').trim() || booking.bookingRef
  if (!APPLE_REF.test(lookupRef)) return { channel: 'other', quoted, notes }
  const { vehicle, note } = await appleQuotedVehicle(booking.bookingRef, lookupRef, booking.operationCountry ?? null, refresh)
  if (vehicle) quoted.push(vehicle)
  if (note) notes.push(note)
  return { channel: 'applesystem', quoted, notes }
}

export interface SoldVehicles {
  bookingRef: string
  channel: BookingVehicleSummary['channel']
  /** Never carries rates. */
  quoted: QuotedVehicle[]
  notes: string[]
}

/**
 * The vehicle each booking was sold / quoted on — no crew, never rates.
 * Read-only apart from the same one-row `booking_quoted_vehicles` save the
 * booking card does. Bookings are read a few at a time so a long list does not
 * flood AppleSystem or the store; one booking failing never fails the rest.
 */
export async function getSoldVehiclesForRefs(refs: string[], opts: { concurrency?: number } = {}): Promise<SoldVehicles[]> {
  const unique = Array.from(new Set(refs.map(r => String(r ?? '').trim()).filter(Boolean)))
  if (!unique.length) return []
  const bookings = await prisma.booking.findMany({
    where: { bookingRef: { in: unique } },
    select: { id: true, bookingRef: true, isNumber: true, agent: true, operationCountry: true },
  })
  const out: SoldVehicles[] = []
  let next = 0
  const worker = async () => {
    while (next < bookings.length) {
      const b = bookings[next++]
      try {
        const sold = await soldVehiclesFor(b, false)
        out.push({ bookingRef: b.bookingRef, channel: sold.channel, quoted: sold.quoted.filter(v => !v.unnamed).map(({ rates: _r, ...rest }) => rest), notes: sold.notes })
      } catch (err) {
        out.push({ bookingRef: b.bookingRef, channel: 'other', quoted: [], notes: [`Vehicle could not be read: ${(err as Error)?.message ?? 'unknown error'}`] })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 4, bookings.length)) }, worker))
  return out
}

/** Last good answer per booking, so a store or AppleSystem hiccup does not drop details from a document. */
const lastTripDetails = new Map<string, GuestTripDetails>()

async function readTripDetails(bookingRef: string): Promise<GuestTripDetails> {
  const empty: GuestTripDetails = { vehicles: [], lines: [] }
  const booking = await prisma.booking.findUnique({
    where: { bookingRef },
    select: { id: true, bookingRef: true, isNumber: true, agent: true, operationCountry: true, hotelOnly: true },
  })
  if (!booking) return empty
  const sold = booking.hotelOnly ? { channel: null, quoted: [], notes: [] } : await soldVehiclesFor(booking, false)
  if (!sold.quoted.length && sold.notes.length) throw new Error(sold.notes[0])
  const lines = sold.channel === 'applesystem' ? [] : await getBookingSoldLines(booking)

  // Where quotation and order disagree, same rule as `soldDocText`: the vehicle the quotation picked.
  const quoted: QuotedVehicle[] = sold.channel === 'b2c'
    ? [...sold.quoted.filter(v => v.source === 'b2c-transport'), ...lifestyleVehicles(lines.filter(l => !l.bookedAs || l.vehiclePicked))]
    : sold.quoted
  const names = new Map<string, string>()
  for (const v of quoted) {
    if (!v.resolved || v.unnamed) continue
    const name = (v.source === 'applesystem' ? v.name ?? v.label
      : v.fullLabel ?? (v.seats ? `${v.label} (${v.seats} seats${(v.count ?? 1) > 1 ? ' each' : ''})` : v.label)).trim()
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name)
  }
  return { vehicles: Array.from(names.values()).slice(0, 4), lines }
}

/**
 * Vehicle(s) and package details for every booking / agenda document: PDF,
 * Word, print page and automatic sends. Never a code, rate or bata. Render the
 * lines with `soldDocText`, which leaves out what is internal.
 * Never throws; gives up after `timeoutMs` so a slow source never holds a
 * document, and then answers with the last good details if there are any.
 */
export async function guestTripDetails(bookingRef: string, timeoutMs = 12_000): Promise<GuestTripDetails> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const work = readTripDetails(bookingRef)
    .then(value => { lastTripDetails.set(bookingRef, value); return value })
    .catch(err => {
      console.warn(`[booking-vehicles] document details of ${bookingRef}:`, err instanceof Error ? err.message : err)
      return null
    })
  const giveUp = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs) })
  const value = await Promise.race([work, giveUp])
  if (timer) clearTimeout(timer)
  return value ?? lastTripDetails.get(bookingRef) ?? { vehicles: [], lines: [] }
}
