/**
 * Aahaas B2C order → ops Booking mapping.
 *
 * Pure functions only: no DB, no clock, no side effects. Everything the mapper
 * needs is passed in, which is what lets the dry-run script validate the mapping
 * against live orders without writing anything.
 *
 * The output shape deliberately mirrors what `as-booking-map.ts` produces for
 * AppleSystem quotations, so `b2c-import.ts` can persist it the same way.
 */
import {
  operationCountryFromAirportCode,
  operationCountryFromIso,
  operationCountryFromText,
} from './b2c-country'
import { describeRoute, flightDateSpan } from './b2c-flight'
import type { OperationCountry } from './country-detection'
import type { ParsedFlightBooking } from './b2c-flight'
import type { OrderTravellers } from './b2c-travellers'
import { firstConfirmedLead, looksLikeAccountName } from './b2c-confirmed-lead'
import type { ConfirmedLeadSource } from './b2c-confirmed-lead'
import type {
  B2cOrderCustomer,
  B2cOrderHeader,
  B2cOrderProduct,
  B2cQuoteTrip,
  B2cTransportLeg,
} from './b2c-db'

/**
 * Aahaas is our own storefront, not a third-party agent. Re-exported from
 * `booking-source.ts`, which is the single definition — that value doubles as the
 * B2C channel marker the list filter keys off.
 */
export { B2C_AGENT_NAME } from './booking-source'
import { PACKAGE_FACT, packageLabel } from '@/lib/b2c-package'
import { B2C_AGENT_NAME, isStaffEmail } from './booking-source'

/** `tbl_maincategory.id` for Flights — the one category with no product record. */
const FLIGHT_CATEGORY_ID = 6

export type PnlCategory =
  | 'HOTEL' | 'TICKETS' | 'GUIDES' | 'MEALS' | 'CRUISE'
  | 'WATER' | 'TRANSPORT' | 'TAX_FEES' | 'FLIGHT_TICKETS' | 'OTHER'

export type PaymentStatus = 'PENDING' | 'CONFIRMED'

export interface MappedB2cPnlLine {
  activity: string
  category: PnlCategory
  /** Selling price (revenue side) — `net_seling_amount`. */
  mmtRate: number
  sicRate: number
  pvtRatePP: number
  adEntrance: number
  chEntrance: number
  otherRate: number
  paymentStatus: PaymentStatus
  sortOrder: number
  notes: string
}

export interface MappedB2cItineraryItem {
  dayNo: number
  date: string
  title: string
  description: string | null
}

export interface MappedB2cBooking {
  bookingRef: string
  isNumber: string
  agent: string
  arrivalDate: string
  departureDate: string
  paxAdults: number
  paxChildren: number
  paxInfants: number
  quotedTotal: number | null
  currency: string
  /**
   * Null when the destination is known but outside the markets ops operates —
   * Aahaas sells flights worldwide. The order is still imported (it must appear in
   * the all-bookings list) but stays unscoped, so only ULTRA_SUPER_ADMIN and
   * country=ALL users see it. `tourDestination` carries the real destination.
   */
  operationCountry: OperationCountry | null
  contactEmail: string | null
  contactPhone: string | null
  contactCountry: string | null
  /**
   * The guest's own contact — never the shared desk account's address or phone
   * and never a staff inbox. Null where the store names no guest contact. This
   * is what may repair an existing booking or put a guest on automated calls;
   * `contactEmail` / `contactPhone` above can fall back to the account.
   */
  guestContact: { email: string | null; phone: string | null }
  tourDestination: string | null
  leadPassengerName: string | null
  itineraryItems: MappedB2cItineraryItem[]
  pnlLines: MappedB2cPnlLine[]
  /** Raw source figures, persisted to `PNL.isPnlData` for audit. */
  source: Record<string, unknown>
}

/**
 * Why an order could not be mapped — surfaced in the run summary, never guessed
 * around. Note an unsupported *destination* is not a skip reason: those orders are
 * imported with a null `operationCountry` so they still appear in the list.
 */
export type B2cSkipReason =
  | 'no-travel-products'
  | 'missing-dates'
  /** Replaced by a newer version of the same booking (see b2c-order-chain). */
  | 'superseded'

export type MapResult =
  | { ok: true; booking: MappedB2cBooking }
  | { ok: false; orderId: number; reason: B2cSkipReason; detail: string }

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** MySQL DECIMAL comes back as a string; treat unparseable/absent as 0. */
function num(v: string | number | null | undefined): number {
  if (v === null || v === undefined || v === '') return 0
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Whole days between two 'YYYY-MM-DD' dates, computed in UTC to dodge DST. */
function dayOffset(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / 86_400_000)
}

/**
 * Map an Aahaas main category (plus the product name, which is often more
 * specific than the category) onto an ops P&L category.
 */
export function toPnlCategory(maincat: string | null, productName: string | null): PnlCategory {
  const name = (productName ?? '').toLowerCase()
  const cat = (maincat ?? '').toLowerCase()

  if (cat.includes('flight')) return 'FLIGHT_TICKETS'
  if (cat.includes('hotel')) return 'HOTEL'

  // Product name beats the broad "Lifestyle" bucket, which covers everything.
  if (/\b(transfer|transport|taxi|cab|car|van|shuttle|pick\s*-?\s*up|drop)\b/.test(name)) return 'TRANSPORT'
  if (/\b(cruise|boat|yacht|sail|catamaran|ferry)\b/.test(name)) return 'CRUISE'
  if (/\b(dive|diving|snorkel|raft|kayak|surf|jet\s*ski|water\s*sport)\b/.test(name)) return 'WATER'
  if (/\b(lunch|dinner|breakfast|meal|restaurant|dining|buffet|high\s*tea)\b/.test(name)) return 'MEALS'
  if (/\b(guide|guiding|chauffeur\s*guide)\b/.test(name)) return 'GUIDES'
  if (/\b(tax|vat|fee|surcharge|levy)\b/.test(name)) return 'TAX_FEES'
  if (/\b(ticket|entrance|entry|admission|pass)\b/.test(name)) return 'TICKETS'

  if (cat.includes('lifestyle')) return 'TICKETS'
  return 'OTHER'
}

/**
 * Pax for the whole order.
 *
 * `MAX` across products, not `SUM`: one party of two booking three activities is
 * two people, not six, and pax multiplies every P&L line total.
 *
 * Flights are the exception — `checkouts_more_data` stores them with zero
 * quantities, so `aahaas_flight_bookings` is the only truthful source and its
 * counts win when the product rows say nothing.
 */
export function resolvePax(
  products: B2cOrderProduct[],
  flights: ParsedFlightBooking[],
): { paxAdults: number; paxChildren: number; paxInfants: number; paxSource: string } {
  const prodAdults = Math.max(0, ...products.map((p) => num(p.adult_quantity)))
  const prodChildren = Math.max(0, ...products.map((p) => num(p.child_quantity)))

  const flightAdults = Math.max(0, ...flights.map((f) => f.paxAdults), 0)
  const flightChildren = Math.max(0, ...flights.map((f) => f.paxChildren), 0)
  const flightInfants = Math.max(0, ...flights.map((f) => f.paxInfants), 0)

  if (prodAdults > 0 || prodChildren > 0) {
    // Product rows carry pax; still take the flight counts if they are larger,
    // since a mixed order's flight leg covers the whole party.
    return {
      paxAdults: Math.max(prodAdults, flightAdults),
      paxChildren: Math.max(prodChildren, flightChildren),
      paxInfants: flightInfants,
      paxSource: 'products',
    }
  }

  if (flightAdults > 0 || flightChildren > 0) {
    return {
      paxAdults: flightAdults,
      paxChildren: flightChildren,
      paxInfants: flightInfants,
      paxSource: 'flight-booking',
    }
  }

  // Nothing recorded pax. Default to a single adult rather than zero: a zero
  // headcount would silently collapse every computed P&L total to 0.
  return { paxAdults: 1, paxChildren: 0, paxInfants: 0, paxSource: 'defaulted' }
}

/** Store category of a hotel line. */
const HOTEL_CATEGORY = 4

/**
 * Country for the order, walking the confidence chain in `b2c-country.ts`.
 *
 * A null `country` does NOT mean "unknown" — it means "not a market ops operates".
 * `via` records which signal fired so a run can be audited, and
 * `destinationLabel` carries the destination even when it is unsupported, so a
 * Colombo→Tokyo ticket still shows "CMB → NRT" in the booking.
 */
export function resolveOrderCountry(
  products: B2cOrderProduct[],
  flights: ParsedFlightBooking[],
): { country: OperationCountry | null; via: string; destinationLabel: string | null } {
  // 0. Every line votes when they disagree. One line must not decide alone: a
  //    hotel's product_country can belong to an unrelated product with the same
  //    id, which filed a Kuala Lumpur trip (14881) under Sri Lanka / Kandy.
  const votes = new Map<OperationCountry, number>()
  const vote = (c: OperationCountry | null, weight: number) => {
    if (c) votes.set(c, (votes.get(c) ?? 0) + weight)
  }
  const textOf = (p: B2cOrderProduct) => operationCountryFromText(
    p.product_name, p.service_location, p.hotel_address,
  )
  for (const p of products) {
    vote(operationCountryFromIso(p.product_country), Number(p.category_id) === HOTEL_CATEGORY ? 1 : 2)
    vote(textOf(p), 2)
  }
  for (const f of flights) vote(operationCountryFromAirportCode(f.destinationCode), 2)
  const ranked = Array.from(votes.entries()).sort((a, b) => b[1] - a[1])
  if (ranked.length > 1 && ranked[0][1] > ranked[1][1]) {
    const country = ranked[0][0]
    const line = products.find((p) => p.product_city &&
      operationCountryFromIso(p.product_country) === country && (textOf(p) ?? country) === country)
    return { country, via: 'majority', destinationLabel: line?.product_city ?? null }
  }

  // 1. An explicit product country (Lifestyle / most Hotels).
  for (const p of products) {
    const c = operationCountryFromIso(p.product_country)
    if (c) return { country: c, via: 'product-country', destinationLabel: p.product_city ?? null }
  }

  // 2. A flight's destination airport — the only signal a flight-only order carries.
  for (const f of flights) {
    const c = operationCountryFromAirportCode(f.destinationCode)
    if (c) return { country: c, via: 'flight-airport', destinationLabel: describeRoute(f) }
  }

  // 3. Free text — Ratehawk hotels name the destination even without a product row.
  for (const p of products) {
    const c = operationCountryFromText(
      p.product_name, p.product_city, p.service_location, p.vendor_name,
    )
    if (c) return { country: c, via: 'text', destinationLabel: p.product_city ?? null }
  }

  // 4. Nothing maps to an ops market. Keep whatever destination we do know so the
  //    booking is still meaningful, and leave the country unset.
  for (const f of flights) {
    const label = describeRoute(f)
    if (label) return { country: null, via: 'unsupported-destination', destinationLabel: label }
  }

  return { country: null, via: 'none', destinationLabel: null }
}

/**
 * Cost side of a P&L line.
 *
 * Ops computes a line total as
 *   `(sic + pvtPP + other) × (adults + children) + adEntrance × adults + chEntrance × children`
 * so the mapping has to reproduce the true B2C cost *through that formula*,
 * using the booking-level pax the P&L will be evaluated with.
 *
 * Per-person entrance rates are used only when the line's own quantities match
 * the booking pax AND they reconcile with `net_cost_amount` — then the result is
 * both exact and keeps the adult/child split. Otherwise the cost is spread over
 * pax via `otherRate`, which works for any quantities but carries no split.
 *
 * The spread branch cannot always be exact: rate columns are `DECIMAL(10,2)`, so
 * a cost that does not divide evenly by pax loses up to half a cent per head
 * (a 234.52 hotel line over 5 pax stores 46.90 and recomputes to 234.50). The
 * residual is bounded by `0.005 × pax` and is a property of the schema, not a
 * mapping error — `notes` records the true source figures either way.
 */
export function mapCostToRates(
  product: B2cOrderProduct,
  paxAdults: number,
  paxChildren: number,
): { adEntrance: number; chEntrance: number; otherRate: number; basis: string } {
  const netCost = num(product.net_cost_amount)
  const totalPax = Math.max(1, paxAdults + paxChildren)

  const lineAdults = num(product.adult_quantity)
  const lineChildren = num(product.child_quantity)
  const adCost = num(product.adult_cost_amount)
  const chCost = num(product.child_cost_amount)

  const quantitiesMatchBooking = lineAdults === paxAdults && lineChildren === paxChildren
  const perPersonTotal = adCost * lineAdults + chCost * lineChildren
  // 1% tolerance absorbs the store's rounding of converted amounts.
  const reconciles = netCost > 0 && Math.abs(perPersonTotal - netCost) <= Math.max(0.01, netCost * 0.01)

  if (quantitiesMatchBooking && reconciles) {
    return { adEntrance: round2(adCost), chEntrance: round2(chCost), otherRate: 0, basis: 'per-person' }
  }

  return { adEntrance: 0, chEntrance: 0, otherRate: round2(netCost / totalPax), basis: 'spread-over-pax' }
}

/**
 * Whether the customer has actually paid, which decides whether Accounts still
 * needs to confirm each P&L line before Ground Team can purchase tickets.
 * `payment_status` is free text in the store, so the amounts are the primary
 * signal and the status string only ever *blocks* (a rejected payment is never
 * treated as paid).
 */
export function resolvePaymentStatus(customer: B2cOrderCustomer | undefined): PaymentStatus {
  if (!customer) return 'PENDING'
  const status = (customer.payment_status ?? '').trim().toLowerCase()
  if (status === 'rejected') return 'PENDING'

  const total = num(customer.total_amount)
  const paid = num(customer.paid_amount)
  const balance = num(customer.balance_amount)

  if (total > 0 && paid >= total - 0.01) return 'CONFIRMED'
  if (paid > 0 && balance <= 0.01) return 'CONFIRMED'
  if (status === 'approved' && paid > 0) return 'CONFIRMED'
  return 'PENDING'
}

// ─── Transport (category 7) legs ──────────────────────────────────────────────

const LEG_KIND_LABEL: Record<string, string> = {
  airport: 'Airport transfer',
  intercity: 'Inter-city transfer',
  local: 'Local transfer',
  day_use: 'Day use',
}

const sameLabel = (a: string, b: string) =>
  a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === b.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * One itinerary row per chauffeur leg, so the agenda generator sees every
 * movement the customer bought: "Private transfer: Sapphire Hotel to Pinnawala
 * Elephant Orphanage, Pinnawala". A leg that starts and ends at the same label
 * is a local run (a city tour) and keeps that label as its title, the way an
 * activity line does.
 *
 * Only stable store values go into the text — the Update Booking sync compares
 * rows by title and description.
 */
export function transportItineraryRows(legs: B2cTransportLeg[]): { date: string; title: string; description: string | null }[] {
  return legs
    .filter((l) => l.travel_date && (l.from_label?.trim() || l.to_label?.trim()))
    .map((l) => {
      const from = (l.from_label ?? '').trim()
      const to = (l.to_label ?? '').trim()
      const shared = (l.transfer_basis ?? '').toLowerCase() === 'sic'
      const basis = shared ? 'SIC' : 'Private'
      const local = !from || !to || sameLabel(from, to)
      const title = local
        ? `${from || to}${shared ? ' (SIC)' : ' (Private vehicle)'}`
        : `${basis} transfer: ${from} to ${to}`
      const km = num(l.distance_km)
      // The label usually already holds the model ("Van - High Roof · Premium").
      const label = l.vehicle_label?.trim() ?? ''
      const model = l.vehicle_model?.trim() ?? ''
      const vehicle = !model || label.toLowerCase().includes(model.toLowerCase()) ? label : !label ? model : `${label} (${model})`
      // The store tags some ordinary drives as 'airport'; only call it an
      // airport transfer when an end actually is one.
      const kind = l.kind === 'airport' && !/airport/i.test(`${from} ${to}`) ? 'intercity' : l.kind
      const bits = [
        'Transport',
        LEG_KIND_LABEL[kind] ?? null,
        vehicle ? `Vehicle: ${vehicle}` : null,
        l.depart_time ? `Time: ${String(l.depart_time).slice(0, 5)}` : null,
        km > 0 ? `${km.toFixed(0)} km` : null,
        l.stop_kind === 'wait' && num(l.wait_hours) > 0 ? `Wait ${num(l.wait_hours)} h` : null,
        l.supplier_name?.trim() ? `Supplier: ${l.supplier_name.trim()}` : null,
        `Aahaas transport #${l.transport_booking_id} leg ${l.seq}`,
      ].filter(Boolean)
      return { date: String(l.travel_date).slice(0, 10), title: title.slice(0, 1000), description: bits.join(' · ') }
    })
}

// ─── Per-line labels, outbound / return ───────────────────────────────────────

const normKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** "X to Y – Private Transfer" → { from: 'X', to: 'Y' }. Null when the label is not a route. */
export function splitRouteLabel(label: string): { from: string; to: string } | null {
  // Drop a trailing service qualifier: " – Private Transfer", " - SIC", "| Private".
  const core = label.replace(/\s*[–—|-]\s*(private|sic|shared|seat[\s-]*in[\s-]*coach)\b.*$/i, '').trim()
  const m = /^(.+?)\s+(?:to|→|->)\s+(.+)$/i.exec(core)
  if (!m) return null
  const from = m[1].trim()
  const to = m[2].trim()
  return from && to && normKey(from) !== normKey(to) ? { from, to } : null
}

const MOVEMENT_RE = /\b(transfer|transport|pick\s*-?\s*up|drop\s*-?\s*off|chauffeur)\b/i

/**
 * Make every movement on a day its own, recognisable itinerary row.
 *
 * The storefront sells a generic transfer product once per movement, so an
 * outbound and its return arrive as two rows with the same name, date and time.
 * Identical rows read as one to the agenda generator (and to anyone scanning the
 * itinerary), which is how a return transfer went missing from the agenda.
 *
 *  1. A row whose line label is a route that reverses an earlier row's route on
 *     the same date is marked "Return transfer" in its description.
 *  2. Rows that are still identical (no per-line label on the store) get a
 *     suffix: "(Outbound)" / "(Return)" for a pair of transfers, "(k of n)" for
 *     anything else. Order is the store's line order, so the outbound comes first.
 */
export function distinguishRepeatedRows<T extends { date: string; title: string; description: string | null }>(rows: T[]): T[] {
  const out = rows.map((r) => ({ ...r }))

  // 1 — reversed routes on the same date
  const routes = out.map((r) => splitRouteLabel(r.title))
  out.forEach((r, i) => {
    const route = routes[i]
    if (!route) return
    const outbound = out.findIndex((o, j) => j < i && o.date === r.date && routes[j]
      && normKey(routes[j]!.from) === normKey(route.to) && normKey(routes[j]!.to) === normKey(route.from))
    if (outbound < 0) return
    const note = `Return transfer (outbound: ${routes[outbound]!.from} → ${routes[outbound]!.to})`
    r.description = r.description ? `${note} · ${r.description}` : note
  })

  // 2 — rows that are still exact twins
  const groups = new Map<string, number[]>()
  out.forEach((r, i) => {
    const key = `${r.date}|${normKey(r.title)}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  })
  for (const idx of Array.from(groups.values())) {
    if (idx.length < 2) continue
    const pairOfMoves = idx.length === 2 && MOVEMENT_RE.test(out[idx[0]].title)
    idx.forEach((i, k) => {
      const tag = pairOfMoves ? (k === 0 ? 'Outbound' : 'Return') : `${k + 1} of ${idx.length}`
      out[i].title = `${out[i].title} (${tag})`.slice(0, 1000)
      if (pairOfMoves && k === 1) {
        const note = 'Return transfer — reverse of the outbound movement above'
        out[i].description = out[i].description ? `${note} · ${out[i].description}` : note
      }
    })
  }
  return out
}

/**
 * "Day at leisure" rows for the quoted days that have nothing on them.
 *
 * A Travel Quote GPT trip can hold a day with no product (16914 / AH519404:
 * Hanoi · Mon 04 Jan — At leisure). The store has no line for it, so without
 * this the booking's itinerary and agenda simply stop a day early. A day gets
 * a row only when the quotation planned nothing on it AND no booked line or
 * transfer falls on it; the title matches the agenda's leisure rule
 * (agenda-service-type LEISURE_TITLE_RE). Pure.
 */
export function quoteLeisureRows(
  trip: B2cQuoteTrip | null | undefined,
  booked: { date: string }[],
  arrival: string,
  departure: string,
): MappedB2cItineraryItem[] {
  if (!trip) return []
  const bookedDays = new Set(booked.map((r) => r.date))
  const seen = new Set<string>()
  const rows: MappedB2cItineraryItem[] = []
  for (const d of trip.days) {
    if (d.lines > 0 || bookedDays.has(d.date) || seen.has(d.date)) continue
    if (d.date < arrival || d.date > departure) continue
    seen.add(d.date)
    rows.push({
      dayNo: Math.max(1, dayOffset(arrival, d.date) + 1),
      date: d.date,
      title: d.city ? `Day at leisure in ${d.city}` : 'Day at leisure',
      description: `Free day — nothing booked (Travel Quote GPT ${trip.quotationRef} v${trip.version})`,
    })
  }
  return rows
}

// ─── Main mapping ─────────────────────────────────────────────────────────────

export function mapB2cOrder(input: {
  header: B2cOrderHeader
  products: B2cOrderProduct[]
  customer: B2cOrderCustomer | undefined
  flights: ParsedFlightBooking[]
  /** Names typed in at checkout; omitted when the lookup was unavailable. */
  travellers?: OrderTravellers
  /** Chauffeur legs of the order's Transport (category 7) lines. */
  transportLegs?: B2cTransportLeg[]
  /**
   * The trip as saved on Travel Quote GPT (b2c-db `fetchQuotationTrips`).
   * Widens the dates to the quoted trip and adds the quoted days that have
   * nothing booked as "Day at leisure" rows. Absent for store orders not
   * placed from a quotation.
   */
  quoteTrip?: B2cQuoteTrip | null
}): MapResult {
  const { header: storeHeader, products, customer, flights, travellers } = input
  const transportRows = transportItineraryRows(input.transportLegs ?? [])
  const orderId = Number(storeHeader.order_id)

  if (products.length === 0) {
    return { ok: false, orderId, reason: 'no-travel-products', detail: 'order has no travel-category lines' }
  }
  if (!storeHeader.arrival || !storeHeader.departure) {
    return { ok: false, orderId, reason: 'missing-dates', detail: 'no service_date on any line' }
  }

  // The header only knows `checkouts_more_data` dates. Transport often runs a
  // day past the last hotel/activity (the departure airport drop), so the trip
  // is widened to cover it.
  //
  // The quotation the desk built on Travel Quote GPT knows the whole trip,
  // including days with nothing booked (a day at leisure, the departure day),
  // which never reach the store's service dates — 16914 / AH519404 AMD5 was
  // quoted 01→04 Jan but its lines only cover 01→03 Jan. Widened only: a
  // booked line outside the quoted span still counts.
  const quoteTrip = input.quoteTrip ?? null
  const spanDates = [
    ...transportRows.map((r) => r.date),
    ...(quoteTrip ? [quoteTrip.start, quoteTrip.end] : []),
  ].sort()
  const header: B2cOrderHeader = spanDates.length === 0 ? storeHeader : {
    ...storeHeader,
    arrival: spanDates[0] < storeHeader.arrival ? spanDates[0] : storeHeader.arrival,
    departure: spanDates[spanDates.length - 1] > storeHeader.departure
      ? spanDates[spanDates.length - 1]
      : storeHeader.departure,
  } as B2cOrderHeader

  const { country, via: countryVia, destinationLabel } = resolveOrderCountry(products, flights)
  const { paxAdults, paxChildren, paxInfants, paxSource } = resolvePax(products, flights)
  const paymentStatus = resolvePaymentStatus(customer)

  // `net_total_amount` is already expressed in `base_currency`; `paid_currency`
  // is only what the customer was charged in, so it must not be used here.
  const currency =
    products.find((p) => p.base_currency)?.base_currency?.trim().toUpperCase() || 'USD'
  const quotedTotalRaw = products.reduce((sum, p) => sum + num(p.net_total_amount), 0)
  const quotedTotal = quotedTotalRaw > 0 ? round2(quotedTotalRaw) : null

  // Flight lines carry no product name, so their itinerary entry and P&L activity
  // are built from the parsed GDS data instead — route, PNR and airline.
  const flightForLine = (p: B2cOrderProduct): ParsedFlightBooking | undefined =>
    p.category_id === FLIGHT_CATEGORY_ID ? flights[0] : undefined

  const lineTitle = (p: B2cOrderProduct, i: number): string => {
    const name = (p.product_name ?? '').trim()
    if (name) return name.slice(0, 1000)
    const flight = flightForLine(p)
    const route = flight ? describeRoute(flight) : null
    if (route) return `Flight ${route}${flight?.pnr ? ` (PNR ${flight.pnr})` : ''}`.slice(0, 1000)
    return (p.sku && p.sku !== 'N/A' ? p.sku : p.maincat_type || `Line ${i + 1}`).slice(0, 1000)
  }

  // The storefront's own label for this one booked line, when it says more than
  // the product name — "Hotel to Gardens by the Bay & Singapore Flyer – Private
  // Transfer" rather than the generic point-to-point product both legs share.
  const lineLabel = (p: B2cOrderProduct): string | null => {
    const label = (p.line_label ?? '').replace(/\s+/g, ' ').trim()
    if (!label) return null
    return normKey(label) === normKey(p.product_name ?? '') ? null : label
  }

  // A transport-only order's stand-in line is there for pax / currency / P&L;
  // its legs (transportRows) already are the itinerary.
  const productItems: MappedB2cItineraryItem[] = products.filter((p) => !p.transport_summary).map((p, i) => {
    const flight = flightForLine(p)
    // Flight lines have no service_date; the ticket's own date is the real one.
    const date = p.service_date ?? (flight ? flightDateSpan(flight)?.first : null) ?? header.arrival
    const label = lineLabel(p)
    const pkg = packageLabel(p.package_name, p.package_type, p.product_name)
    const bits = [
      p.maincat_type,
      label && p.product_name?.trim() ? `Product: ${p.product_name.trim()}` : null,
      pkg ? `${PACKAGE_FACT} ${pkg}` : null,
      p.vendor_name ? `Vendor: ${p.vendor_name}` : null,
      p.time_slot ? `Time: ${p.time_slot}` : null,
      p.service_location ? `Location: ${p.service_location}` : null,
      flight?.pnr ? `PNR: ${flight.pnr}` : null,
      flight?.provider ? `GDS: ${flight.provider}` : null,
      p.provider && p.provider.toLowerCase() !== 'aahaas' && !flight ? `Supplier: ${p.provider}` : null,
    ].filter(Boolean)
    return {
      dayNo: Math.max(1, dayOffset(header.arrival, date) + 1),
      date,
      title: label ? label.slice(0, 1000) : lineTitle(p, i),
      description: bits.length > 0 ? bits.join(' · ') : null,
    }
  })

  // Transport legs slot in by date after the day's products (stable sort), so an
  // order without transport keeps exactly the rows it always had.
  const bookedRows: MappedB2cItineraryItem[] = [
    ...distinguishRepeatedRows(productItems),
    ...transportRows.map((r) => ({
      dayNo: Math.max(1, dayOffset(header.arrival, r.date) + 1),
      date: r.date,
      title: r.title,
      description: r.description,
    })),
  ]
  const itineraryItems: MappedB2cItineraryItem[] = [
    ...bookedRows,
    ...quoteLeisureRows(quoteTrip, bookedRows, header.arrival, header.departure),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))

  const pnlLines: MappedB2cPnlLine[] = products.map((p, i) => {
    const { adEntrance, chEntrance, otherRate, basis } = mapCostToRates(p, paxAdults, paxChildren)
    const netCost = num(p.net_cost_amount)
    const netSell = num(p.net_seling_amount)
    return {
      activity: lineTitle(p, i).slice(0, 500),
      category: toPnlCategory(p.maincat_type, p.product_name),
      mmtRate: round2(netSell),
      sicRate: 0,
      pvtRatePP: 0,
      adEntrance,
      chEntrance,
      otherRate,
      paymentStatus,
      sortOrder: i,
      notes: [
        `B2C line #${p.id} (checkout ${p.checkout_id})`,
        `cost ${netCost.toFixed(2)} / sell ${netSell.toFixed(2)} ${currency}`,
        `qty ad ${num(p.adult_quantity)} ch ${num(p.child_quantity)}`,
        `rate basis: ${basis}`,
      ].join(' · '),
    }
  })

  // Prefer a product city/location; fall back to the flight route so a
  // Colombo→Tokyo ticket still says where it is going.
  const lead = resolveLeadPassenger(flights, travellers, customer)
  const sharedAccount = looksLikeAccountName(customer?.customer_name)
  // Latest flight booking with a contact: a rebooking carries the current one.
  const ticketContact = [...flights].reverse().find((f) => f.contactEmail || f.contactPhone)

  const destination =
    products.map((p) => p.product_city || p.service_location).find((v) => v && v.trim()) ??
    destinationLabel ??
    null

  return {
    ok: true,
    booking: {
      // The Aahaas order id becomes both the booking ref and the IS number.
      bookingRef: String(orderId),
      isNumber: String(orderId),
      agent: B2C_AGENT_NAME,
      arrivalDate: header.arrival,
      departureDate: header.departure,
      paxAdults,
      paxChildren,
      paxInfants,
      quotedTotal,
      currency,
      operationCountry: country,
      // On the shared admin6611 login the account's address is the desk's own
      // inbox; the traveller's, when the desk gave one, is who to contact. A
      // flight's ticket contact is where the e-ticket went — the guest.
      contactEmail: firstGuestContact(
        sharedAccount
          ? [lead.email, ticketContact?.contactEmail, customer?.customer_email]
          : [customer?.customer_email, ticketContact?.contactEmail, lead.email],
        isStaffEmail,
      ),
      contactPhone: firstGuestContact(
        sharedAccount
          ? [lead.phone, ticketContact?.contactPhone, customer?.customer_phone]
          : [customer?.customer_phone, ticketContact?.contactPhone, lead.phone],
      ),
      contactCountry: customer?.customer_nationality?.trim() || null,
      guestContact: guestContactOf(flights, lead, customer),
      tourDestination: destination ? destination.trim().slice(0, 191) : null,
      leadPassengerName: lead.name,
      itineraryItems,
      pnlLines,
      source: {
        channel: 'AAHAAS_B2C',
        orderId,
        quotationTrip: quoteTrip
          ? { ref: quoteTrip.quotationRef, version: quoteTrip.version, start: quoteTrip.start, end: quoteTrip.end }
          : null,
        bookedDate: header.bookedDate,
        checkoutDate: customer?.checkout_date ?? null,
        checkoutStatus: customer?.checkout_status ?? null,
        paymentStatus: customer?.payment_status ?? null,
        orderTotal: customer?.total_amount ?? null,
        orderPaid: customer?.paid_amount ?? null,
        orderBalance: customer?.balance_amount ?? null,
        orderDiscount: customer?.discount_amount ?? null,
        orderDelivery: customer?.delivery_amount ?? null,
        currency,
        countryResolvedVia: countryVia,
        paxResolvedVia: paxSource,
        leadPassengerResolvedVia: lead.via,
        // Kept so a later rename in the store can be told from an ops edit: a
        // details change overwrites the store's own copy of the old name.
        leadPassengerName: lead.name,
        accountName: customer?.customer_name?.trim() || null,
        travellers: travellers?.adults ?? [],
        productLines: products.length,
        transportLegs: transportRows.length,
        transportBookings: Array.from(new Set((input.transportLegs ?? []).map((l) => Number(l.transport_booking_id)))),
        flightBookings: flights.length,
        flightRoutes: flights.map((f) => describeRoute(f)).filter(Boolean),
        flightPnrs: flights.map((f) => f.pnr).filter(Boolean),
      },
    },
  }
}

/**
 * The guest's own email and phone: the lead traveller's, then the latest
 * flight's ticket contact (where the e-ticket went). The store account's comes
 * first only when it is a real customer — on the shared desk login it is the
 * desk's. Never a staff inbox; null rather than a guess.
 */
export function guestContactOf(
  flights: ParsedFlightBooking[],
  lead: { email?: string | null; phone?: string | null },
  customer: B2cOrderCustomer | undefined,
): { email: string | null; phone: string | null } {
  const ownAccount = !looksLikeAccountName(customer?.customer_name)
  const ticket = [...flights].reverse().find((f) => f.contactEmail || f.contactPhone)
  const first = (values: (string | null | undefined)[], ok: (v: string) => boolean) =>
    values.map((v) => v?.trim()).find((v): v is string => Boolean(v && ok(v))) ?? null
  return {
    email: first(
      [...(ownAccount ? [customer?.customer_email] : []), lead.email, ticket?.contactEmail],
      (v) => v.includes('@') && !isStaffEmail(v),
    ),
    phone: first(
      [...(ownAccount ? [customer?.customer_phone] : []), lead.phone, ticket?.contactPhone],
      (v) => v.replace(/\D/g, '').length >= 8,
    ),
  }
}

/** Our own mailboxes — defined in `booking-source.ts` so client code can share it. */
export { isStaffEmail }

/**
 * First usable contact, in the caller's order of trust. Values `skip` rejects
 * (staff inboxes) are kept only as a last resort, so a booking still has
 * somewhere to write when the store has nothing better.
 */
function firstGuestContact(
  candidates: (string | null | undefined)[],
  skip: (value: string) => boolean = () => false,
): string | null {
  const values = candidates.map((v) => v?.trim()).filter((v): v is string => Boolean(v))
  return values.find((v) => !skip(v)) ?? values[0] ?? null
}

/**
 * The store account name is often a username ("admin6611"), so it is the last
 * resort. First comes who the order was booked under — the Confirm panel or the
 * payment link, exactly what AahaasFlow shows. Then the flight manifest (what is
 * on the ticket), then the travellers entered at checkout.
 */
export function resolveLeadPassenger(
  flights: ParsedFlightBooking[],
  travellers: OrderTravellers | undefined,
  customer: B2cOrderCustomer | undefined,
): {
  name: string | null
  via: ConfirmedLeadSource | 'flight-manifest' | 'checkout-travellers' | 'store-account' | 'none'
  email?: string | null
  phone?: string | null
} {
  const confirmed = firstConfirmedLead(travellers?.confirmedLeads, customer?.customer_name)
  if (confirmed) return { name: confirmed.name, via: confirmed.source, email: confirmed.email, phone: confirmed.phone }
  const fromFlight = flights.find((f) => f.leadPassengerName)?.leadPassengerName
  if (fromFlight) return { name: fromFlight, via: 'flight-manifest' }
  if (travellers?.leadName) return { name: travellers.leadName, via: 'checkout-travellers' }
  const account = customer?.customer_name?.trim()
  if (account) return { name: account, via: 'store-account' }
  return { name: null, via: 'none' }
}
