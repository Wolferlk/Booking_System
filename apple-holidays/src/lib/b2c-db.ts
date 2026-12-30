/**
 * Aahaas B2C store DB client — production_live1 MySQL/MariaDB, STRICTLY READ-ONLY.
 *
 * This is the live customer-facing Aahaas database. Nothing in this file may ever
 * write to it: `b2cQuery()` runs every statement through {@link assertReadOnly} first, so
 * a stray INSERT/UPDATE/DELETE/DDL fails in our own process before it reaches the
 * wire. `multipleStatements` is left at its default (false) so a second statement
 * cannot be smuggled in through a parameter.
 *
 * Design mirrors `accounts-db.ts`: a fresh connection per query (no shared pool),
 * which avoids stale-connection problems under Next.js hot-reload and on Lambda,
 * and `query()` rather than `execute()` because prepared statements reject
 * `LIMIT ?` on this server.
 *
 * It happens to live on the SAME RDS host as our own ops DB, so the ops
 * credentials are reused with the schema name overridden.
 */
import mysql from 'mysql2/promise'
import { buildTransportJourney } from './transport-cost'
import type { TransportBookingRow, TransportJourney, TransportLegRow, TransportSeasonRow } from './transport-cost'
import { flightDateSpan, parseFlightBooking } from './b2c-flight'
import { cityFromAddress, cleanCity, looksLikeStreet, parseStayBlob, placeFromRatehawkRegion } from './b2c-hotel-place'

/** Hard ceiling so a stalled SSL negotiation can never hang a request forever. */
const CONN_TIMEOUT_MS = 15_000

/** Travel-only main categories: 3 Lifestyle, 4 Hotels, 5 Education, 6 Flights.
 *  1 Essential / 2 Non Essential are physical retail goods and are never bookings. */
export const TRAVEL_CATEGORY_IDS = [3, 4, 5, 6] as const

/** Lifestyle: `product_id` is a `tbl_lifestyle.lifestyle_id`. */
const LIFESTYLE_CATEGORY_ID = 3
/** Hotels: `product_id` is a `hotels.id` for Aahaas-contracted stays, 0 for Ratehawk / TBO. */
const HOTEL_CATEGORY_ID = 4

/** Flights. Sold worldwide, and — unlike every other category — routinely stored
 *  with no `service_date` at all. Such orders take their travel dates from the
 *  flight booking instead (see {@link fetchUndatedFlightHeaders}). */
export const FLIGHT_CATEGORY_ID = 6

/** Transport (the AI chauffeur planner). Not in `tbl_maincategory` and never in
 *  `checkouts_more_data`: the order line is a `tbl_checkouts` row whose
 *  `related_order_id` is an `ai_transport_booking.booking_id`, and the movements
 *  are that booking's `ai_transport_leg` rows. See {@link fetchOrderTransportLegs}. */
export const TRANSPORT_CATEGORY_ID = 7

/** How far back the full sweep looks, by booked date, for flight orders with no
 *  `service_date`. Airlines sell about 11 months ahead, so a year covers every
 *  ticket that can still be in the future. */
const UNDATED_FLIGHT_LOOKBACK_DAYS = 370

/**
 * SAME-ORDER VERSIONS (`DevelopmemtsCludeMds/order-versions-same-order.md`): an
 * amendment keeps the order id, and a line it took off stays in `tbl_checkouts`
 * (`removed_in_version` set) and in `checkouts_more_data`. Read naively, a rebooked
 * product counts twice and the old date stays in the trip's date range.
 *
 * Only the booking API's same-order lane sets that column, so filtering on it
 * changes nothing for any other order, and a store without the column reads
 * exactly as before.
 */
let lineVersionColumn: { at: number; present: boolean } | null = null

async function hasLineVersionColumn(): Promise<boolean> {
  const ttl = lineVersionColumn?.present ? 30 * 60_000 : 5 * 60_000
  if (lineVersionColumn && Date.now() - lineVersionColumn.at < ttl) return lineVersionColumn.present
  try {
    const rows = await b2cQuery<mysql.RowDataPacket & { n: number }>(
      `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tbl_checkouts' AND COLUMN_NAME = 'removed_in_version'`,
    )
    lineVersionColumn = { at: Date.now(), present: Number(rows[0]?.n ?? 0) > 0 }
    return lineVersionColumn.present
  } catch {
    return false   // not cached: the query this guards will report the real failure
  }
}

/**
 * `tbl_lifestyle_bookings.display_label` — the label the storefront showed for ONE
 * booked line, e.g. "Hotel to Gardens by the Bay & Singapore Flyer – Private
 * Transfer". A generic product ("Private One-Way Point-to-Point Transfer") is
 * booked once per movement, so the outbound and the return share every
 * `checkouts_more_data` field; this label is the only thing telling them apart.
 * Probed like {@link hasLineVersionColumn} so a store without it reads as before.
 */
let lifestyleLabelColumn: { at: number; present: boolean } | null = null

async function hasLifestyleLabelColumn(): Promise<boolean> {
  const ttl = lifestyleLabelColumn?.present ? 30 * 60_000 : 5 * 60_000
  if (lifestyleLabelColumn && Date.now() - lifestyleLabelColumn.at < ttl) return lifestyleLabelColumn.present
  try {
    const rows = await b2cQuery<mysql.RowDataPacket & { n: number }>(
      `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tbl_lifestyle_bookings' AND COLUMN_NAME = 'display_label'`,
    )
    lifestyleLabelColumn = { at: Date.now(), present: Number(rows[0]?.n ?? 0) > 0 }
    return lifestyleLabelColumn.present
  } catch {
    return false
  }
}

/**
 * `tbl_lifestyle_bookings.shared_ride` — 1 when the n8n gateway sold the line as
 * a shared (SIC / seat-in-coach) ride: no hotel pickup, the guest goes to the
 * shared pick-up point (aahaas_dev_backend migration 2026_12_15, see
 * n8n-project/docs/shared-ride-note.md). NULL = not shared, or booked before the
 * column existed. Probed like {@link hasLifestyleLabelColumn}.
 */
let lifestyleSharedRideColumn: { at: number; present: boolean } | null = null

async function hasLifestyleSharedRideColumn(): Promise<boolean> {
  const ttl = lifestyleSharedRideColumn?.present ? 30 * 60_000 : 5 * 60_000
  if (lifestyleSharedRideColumn && Date.now() - lifestyleSharedRideColumn.at < ttl) return lifestyleSharedRideColumn.present
  try {
    const rows = await b2cQuery<mysql.RowDataPacket & { n: number }>(
      `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tbl_lifestyle_bookings' AND COLUMN_NAME = 'shared_ride'`,
    )
    lifestyleSharedRideColumn = { at: Date.now(), present: Number(rows[0]?.n ?? 0) > 0 }
    return lifestyleSharedRideColumn.present
  } catch {
    return false
  }
}

/** Keeps `checkouts_more_data` rows of lines still on the order. `alias` is a constant at every call. */
async function liveLineClause(alias: string): Promise<string> {
  if (!(await hasLineVersionColumn())) return ''
  return `AND NOT EXISTS (SELECT 1 FROM tbl_checkouts rv WHERE rv.id = ${alias}.checkout_id AND rv.removed_in_version IS NOT NULL)`
}

/** Keeps flight bookings whose order line was not taken off by a version. */
async function liveFlightClause(alias: string): Promise<string> {
  if (!(await hasLineVersionColumn())) return ''
  return `AND NOT EXISTS (SELECT 1 FROM tbl_checkouts rv
                           WHERE rv.checkout_id = ${alias}.order_id AND rv.flight_id = ${alias}.id
                             AND rv.removed_in_version IS NOT NULL)`
}

/** Statements this client is willing to send. Anything else is a bug, not a query. */
const READ_ONLY_RE = /^\s*(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i

export class B2cWriteAttemptError extends Error {
  constructor(sql: string) {
    super(`Refused a non-read-only statement against the B2C database: ${sql.slice(0, 120)}`)
    this.name = 'B2cWriteAttemptError'
  }
}

/**
 * Throws unless `sql` is a single read-only statement. Rejecting `;` is what
 * makes the check meaningful — without it, "SELECT 1; DROP TABLE x" would pass.
 */
export function assertReadOnly(sql: string): void {
  if (!READ_ONLY_RE.test(sql)) throw new B2cWriteAttemptError(sql)
  // Allow a single trailing semicolon, but nothing after it.
  if (/;\s*\S/.test(sql)) throw new B2cWriteAttemptError(sql)
}

function getDbConfig() {
  return {
    host:     (process.env.DB_HOST ?? '').trim(),
    port:     Number((process.env.DB_PORT ?? '3306').trim()),
    // The one value that differs from the ops connection.
    database: (process.env.DB_DATABASE_B2C ?? 'production_live1').trim(),
    user:     (process.env.DB_USERNAME ?? '').trim(),
    password: (process.env.DB_PASSWORD ?? '').trim(),
    connectTimeout:    CONN_TIMEOUT_MS,
    enableKeepAlive:   false,
    supportBigNumbers: true,
    bigNumberStrings:  false,
    // DATE columns come back as 'YYYY-MM-DD' strings — no implicit timezone shift,
    // which matters because service_date is a calendar date, not an instant.
    dateStrings:       true,
    timezone:          'Z',
    multipleStatements: false,
    ssl: { rejectUnauthorized: false },
  }
}

export function isB2cConfigured(): boolean {
  const { host, user, database } = getDbConfig()
  return Boolean(host && user && database)
}

async function getConn(): Promise<mysql.Connection> {
  if (!isB2cConfigured()) {
    throw new Error('B2C database is not configured — set DB_HOST / DB_USERNAME / DB_DATABASE_B2C')
  }
  // connectTimeout alone is unreliable against RDS when SSL negotiation stalls.
  return await Promise.race([
    mysql.createConnection(getDbConfig()),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`B2C DB connection timed out after ${CONN_TIMEOUT_MS / 1000}s`)),
        CONN_TIMEOUT_MS,
      ),
    ),
  ])
}

/**
 * Run one read-only statement. Exported so other read-only B2C modules
 * (e.g. `b2c-hotels.ts`) share this guard rather than opening their own,
 * unguarded connection to the live store.
 */
export async function b2cQuery<T extends mysql.RowDataPacket>(sql: string, params: unknown[] = []): Promise<T[]> {
  assertReadOnly(sql)
  const conn = await getConn()
  try {
    const [rows] = await conn.query<T[]>(sql, params)
    return rows
  } finally {
    await conn.end().catch(() => { /* never mask the real error with a close failure */ })
  }
}

// ─── Row types ────────────────────────────────────────────────────────────────

export interface B2cOrderHeader extends mysql.RowDataPacket {
  order_id: number
  arrival: string          // 'YYYY-MM-DD' — MIN(service_date)
  departure: string        // 'YYYY-MM-DD' — MAX(service_date)
  productLines: number
  bookedDate: string | null
}

/** One storefront order, reduced to what the reconciliation report needs. */
export interface B2cBookedOrder extends mysql.RowDataPacket {
  order_id: number
  bookedDate: string | null
  serviceDate: string | null
  productLines: number
  /** Lines that carry a service date. Zero = the importer can never see this order. */
  datedLines: number
  /** Lines sold out of the Flights category (6). */
  flightLines: number
}

export interface B2cOrderProduct extends mysql.RowDataPacket {
  id: number
  order_id: number
  checkout_id: number
  category_id: number | null
  maincat_type: string | null
  product_id: number | null
  product_name: string | null
  vendor_name: string | null
  service_date: string | null
  time_slot: string | null
  service_location: string | null
  provider: string | null
  sku: string | null
  adult_quantity: number | null
  child_quantity: number | null
  quantity: number | null
  net_cost_amount: string | null
  adult_cost_amount: string | null
  child_cost_amount: string | null
  net_seling_amount: string | null
  net_total_amount: string | null
  discount_amount: string | null
  tax_amount: string | null
  base_currency: string | null
  paid_currency: string | null
  // Resolved product country (ISO alpha-2) and city: from tbl_lifestyle for
  // Lifestyle lines, from `hotels` / the booked stay for hotel lines.
  product_country: string | null
  product_city: string | null
  /** Hotel lines: `hotels.hotel_address`, or the booked stay's address (Ratehawk / TBO). */
  hotel_address?: string | null
  /**
   * What the storefront called this one booked line (`tbl_lifestyle_bookings.display_label`),
   * e.g. "Gardens by the Bay & Singapore Flyer to Hotel – Private Transfer". Null for
   * non-Lifestyle lines and stores without the column.
   */
  line_label?: string | null
  /**
   * `tbl_lifestyle_bookings.shared_ride`: 1 = sold as a shared (SIC) ride by the
   * n8n gateway. Null for non-Lifestyle lines, unflagged lines and older stores.
   */
  shared_ride?: number | null
  /** The booked package (`life_style_rates_packages`); see b2c-package. Null for non-Lifestyle lines. */
  package_name?: string | null
  package_type?: string | null
  /**
   * Set on the stand-in line of a TRANSPORT-ONLY order (see
   * fetchTransportOnlyLines): it carries the order's pax, currency and total for
   * the booking and P&L. Its legs already make the itinerary rows, so the mapper
   * adds no itinerary row for it.
   */
  transport_summary?: boolean
}

export interface B2cOrderCustomer extends mysql.RowDataPacket {
  order_id: number
  user_id: number | null
  total_amount: string | null
  paid_amount: string | null
  balance_amount: string | null
  discount_amount: string | null
  delivery_amount: string | null
  payment_status: string | null
  checkout_status: string | null
  checkout_date: string | null
  customer_name: string | null
  customer_email: string | null
  customer_phone: string | null
  customer_nationality: string | null
}

/**
 * A row of `aahaas_flight_bookingsv2` — the live flight table. Route, pax and
 * passenger names all live inside the two JSON blobs; see `b2c-flight.ts`.
 *
 * (The older `aahaas_flight_bookings` is dead: it stops at order ~8424 and stores
 * `adults` as a JSON passenger array rather than a count. Do not use it.)
 */
export interface B2cFlightBooking extends mysql.RowDataPacket {
  order_id: number
  /** Empty on current orders — the locator is in `pnr_number`. */
  pnr: string | null
  pnr_number?: string | null
  flight_provider: string | null
  requested_data: string | null
  response_data: string | null
}

/**
 * The traveller ids booked on one order line. `tbl_checkouts.related_order_id`
 * points into a different pre-booking table per main category (the same switch
 * the Aahaas admin's supplier voucher uses); each carries `travel_buddy_*_id`,
 * a comma list or JSON array of `aahaas_passenger_details.id`.
 */
export interface B2cOrderLineTravellers extends mysql.RowDataPacket {
  order_id: number
  line_id: number
  service_date: string | null
  adult_ids: string | null
  child_ids: string | null
}

/**
 * Names held on the booking rows themselves, per order line — what the Aahaas
 * admin prints under Traveler Details. Only the column for the line's own
 * category is filled; see {@link fetchOrderLineBookingNames}.
 */
export interface B2cOrderLineBookingNames extends mysql.RowDataPacket {
  order_id: number
  line_id: number
  service_date: string | null
  category_id: number | null
  /** Lifestyle: comma-separated full names. */
  ls_adults: string | null
  ls_children: string | null
  /** Education: the student. */
  student_name: string | null
  /** Hotels: `bookingdataset.paxDetails`, as JSON text. */
  hotel_pax: string | null
}

/**
 * One movement of a Transport (category 7) order line: a leg of the chauffeur
 * plan in `ai_transport_leg`, with its vehicle from `ai_transport_booking`.
 * A leg whose from and to labels are the same is a local run, e.g.
 * "Colombo Half Day City Tour".
 */
export interface B2cTransportLeg extends mysql.RowDataPacket {
  order_id: number
  /** `tbl_checkouts.id` of the transport line. */
  checkout_line_id: number
  transport_booking_id: number
  leg_id: number
  seq: number
  travel_date: string          // 'YYYY-MM-DD'
  depart_time: string | null   // 'HH:MM:SS'
  from_label: string
  to_label: string
  distance_km: string | null
  /** 'airport' | 'intercity' | 'local' | 'day_use' */
  kind: string
  /** 'none' | 'entrance' | 'wait' */
  stop_kind: string
  wait_hours: string | null
  transfer_basis: string | null   // 'private' | 'sic'
  vehicle_label: string | null
  vehicle_model: string | null
  supplier_name: string | null
}

/** A row of `aahaas_passenger_details` — the names typed in at checkout. */
export interface B2cPassengerDetail extends mysql.RowDataPacket {
  id: number
  passenger_title: string | null
  passenger_first_name: string | null
  passenger_last_name: string | null
}

// ─── Queries ──────────────────────────────────────────────────────────────────

const CATEGORY_LIST = TRAVEL_CATEGORY_IDS.join(',')

/**
 * Candidate orders: one row per Aahaas order that contains at least one TRAVEL
 * product with a future service date.
 *
 * `HAVING MIN(service_date) >= ?` is the "upcoming travels only" gate — an order
 * whose travel has already started is not something ops can still prepare for.
 *
 * Flight orders usually have no `service_date` at all, so the dated query alone
 * never sees them. They come from {@link fetchUndatedFlightHeaders}, which dates
 * them from the flight booking, and pass through the same upcoming gate.
 *
 * Pass `bookedFrom` to restrict to recently-placed orders (the nightly run); omit
 * it to sweep every upcoming order (backfill). It is a floor rather than an exact
 * day deliberately: the nightly job fires just after midnight and passes
 * *yesterday*, so the window spans the day that just ended plus the new one. That
 * makes a missed night self-healing, and re-importing is harmless because
 * persistence is idempotent on `bookingRef`.
 */
export async function fetchOrderHeaders(opts: {
  upcomingFrom: string          // 'YYYY-MM-DD'
  bookedFrom?: string | null    // 'YYYY-MM-DD' — inclusive floor on booked_date
  limit?: number
}): Promise<B2cOrderHeader[]> {
  const { upcomingFrom, bookedFrom = null, limit = 500 } = opts
  // LIMIT is inlined (not bound) because this server rejects `LIMIT ?`.
  const lim = Math.max(1, Math.min(Number(limit) || 500, 5000))
  const liveLines = await liveLineClause('m')
  const [dated, undated] = await Promise.all([
    b2cQuery<B2cOrderHeader>(
      `SELECT m.order_id                AS order_id,
              MIN(m.service_date)       AS arrival,
              MAX(m.service_date)       AS departure,
              COUNT(*)                  AS productLines,
              MIN(m.booked_date)        AS bookedDate
         FROM checkouts_more_data m
        WHERE m.order_id IS NOT NULL
          AND m.service_date IS NOT NULL
          AND m.category_id IN (${CATEGORY_LIST})
          ${liveLines}
          ${bookedFrom ? 'AND m.booked_date >= ?' : ''}
        GROUP BY m.order_id
       HAVING MIN(m.service_date) >= ?
        ORDER BY arrival ASC
        LIMIT ${lim}`,
      bookedFrom ? [bookedFrom, upcomingFrom] : [upcomingFrom],
    ),
    fetchUndatedFlightHeaders({ bookedFrom: bookedFrom ?? shiftDate(upcomingFrom, -UNDATED_FLIGHT_LOOKBACK_DAYS) }),
  ])

  // An undated-flight header covers every line of its order, so it replaces the
  // dated-only row for the same order.
  const byOrder = new Map(dated.map((h) => [Number(h.order_id), h]))
  for (const h of undated) {
    if (h.arrival >= upcomingFrom) byOrder.set(Number(h.order_id), h)
  }
  // Transport-only orders (never in checkouts_more_data). Optional: a failed
  // read costs those orders this run, never the import.
  const transportOnly = await fetchTransportOnlyHeaders({ upcomingFrom, bookedFrom, limit: lim }).catch((err) => {
    console.warn('[b2c-db] transport-only headers not read:', err instanceof Error ? err.message : err)
    return [] as B2cOrderHeader[]
  })
  for (const h of transportOnly) {
    if (!byOrder.has(Number(h.order_id))) byOrder.set(Number(h.order_id), h)
  }
  return Array.from(byOrder.values())
    .sort((a, b) => (a.arrival < b.arrival ? -1 : a.arrival > b.arrival ? 1 : Number(a.order_id) - Number(b.order_id)))
    .slice(0, lim)
}

/**
 * Headers for orders that hold a flight line with no `service_date`, dated from
 * the flight itself.
 *
 * Aahaas keeps a flight's travel date in `aahaas_flight_bookingsv2` (confirmed
 * PNR flights, else the search's `routes[].date`), and the storefront often
 * repeats it in the line's name, e.g. "CMB -> IXM (2026-11-10)". Either source
 * is used, together with any dated lines on the same order. An order that has
 * no date anywhere is left out, as before.
 *
 * Pass `orderId` for one order (any travel date), or `bookedFrom` to sweep by
 * booked date. No date floor here: callers apply their own.
 */
async function fetchUndatedFlightHeaders(opts: { bookedFrom?: string; orderId?: number }): Promise<B2cOrderHeader[]> {
  const scope = opts.orderId != null ? `AND order_id = ${sanitizeIds([opts.orderId])}` : 'AND booked_date >= ?'
  const liveLines = await liveLineClause('m')
  const liveUndated = await liveLineClause('u0')
  const rows = await b2cQuery<B2cOrderHeader & { undatedNames: string | null }>(
    `SELECT m.order_id                AS order_id,
            MIN(m.service_date)       AS arrival,
            MAX(m.service_date)       AS departure,
            COUNT(*)                  AS productLines,
            MIN(m.booked_date)        AS bookedDate,
            GROUP_CONCAT(CASE WHEN m.service_date IS NULL THEN m.product_name END SEPARATOR ' | ') AS undatedNames
       FROM checkouts_more_data m
       JOIN (SELECT DISTINCT order_id
               FROM checkouts_more_data u0
              WHERE order_id IS NOT NULL
                AND category_id = ${FLIGHT_CATEGORY_ID}
                AND service_date IS NULL
                ${liveUndated}
                ${scope}) u ON u.order_id = m.order_id
      WHERE m.category_id IN (${CATEGORY_LIST})
        ${liveLines}
      GROUP BY m.order_id`,
    opts.orderId != null ? [] : [opts.bookedFrom],
  )
  if (rows.length === 0) return []

  // Latest booking row per order: a re-priced or reissued flight leaves the
  // earlier attempts behind with their old dates.
  // Date fragments only — the full request/response blobs for a year of flight
  // orders were heavy enough to take down the overview/preview Lambda. If the
  // slim query fails for any reason, fall back to the dates in the line names.
  const spanByOrder = new Map<number, { first: string; last: string }>()
  try {
    const flightRows = await fetchFlightDateRows(rows.map((r) => Number(r.order_id)))
    for (const fr of flightRows) {
      const span = flightDateSpan(parseFlightBooking(fr))
      if (span) spanByOrder.set(Number(fr.order_id), span)
    }
  } catch (err) {
    console.error('[b2c-db] flight date lookup failed; using line names', err)
  }

  const headers: B2cOrderHeader[] = []
  for (const r of rows) {
    const { undatedNames, ...row } = r
    const dates = [row.arrival, row.departure].filter((d): d is string => Boolean(d))
    const span = spanByOrder.get(Number(row.order_id))
    if (span) dates.push(span.first, span.last)
    else dates.push(...datesInText(undatedNames))
    if (dates.length === 0) continue
    dates.sort()
    headers.push({ ...row, arrival: dates[0], departure: dates[dates.length - 1] } as B2cOrderHeader)
  }
  return headers
}

/** 'YYYY-MM-DD' dates written into free text, e.g. a flight line named "CMB -> IXM (2026-11-10)". */
function datesInText(text: string | null): string[] {
  if (!text) return []
  const out: string[] = []
  const re = /\b(20\d{2})-(\d{2})-(\d{2})\b/g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const d = new Date(`${m[0]}T00:00:00Z`)
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === m[0]) out.push(m[0])
  }
  return out
}

/** Calendar-day arithmetic on 'YYYY-MM-DD'. */
function shiftDate(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * The header for ONE order, whatever its travel date.
 *
 * {@link fetchOrderHeaders} floors on upcoming travel, which is right for the
 * importer but wrong for "Update booking": an order whose first service has
 * already started must still be refreshable. Same shape, same travel-category
 * filter, no date gate. Returns null when the order has no dated travel line.
 * A flight with no `service_date` is dated from the flight booking.
 */
export async function fetchOrderHeaderById(orderId: number): Promise<B2cOrderHeader | null> {
  const id = sanitizeIds([orderId])
  const [flightDated] = await fetchUndatedFlightHeaders({ orderId })
  if (flightDated) return flightDated
  const liveLines = await liveLineClause('m')
  const rows = await b2cQuery<B2cOrderHeader>(
    `SELECT m.order_id                AS order_id,
            MIN(m.service_date)       AS arrival,
            MAX(m.service_date)       AS departure,
            COUNT(*)                  AS productLines,
            MIN(m.booked_date)        AS bookedDate
       FROM checkouts_more_data m
      WHERE m.order_id = ${id}
        AND m.service_date IS NOT NULL
        AND m.category_id IN (${CATEGORY_LIST})
        ${liveLines}
      GROUP BY m.order_id`,
  )
  if (rows[0]) return rows[0]
  // A transport-only order is dated from its legs (see fetchTransportOnlyHeaders).
  const [transportOnly] = await fetchTransportOnlyHeaders({ orderId }).catch(() => [] as B2cOrderHeader[])
  return transportOnly ?? null
}

/**
 * Orders **placed** inside a date range, one row per order.
 *
 * `fetchOrderHeaders()` answers a different question — it is the importer's
 * "what is still coming?" query and floors on `service_date`, which would drop
 * an order booked yesterday for a trip that has already happened. The daily
 * reconciliation has to see every order the storefront took on the day,
 * whenever it travels, so this filters on `booked_date` alone.
 *
 * `booked_date` is a DATE column, so the range is inclusive at both ends and
 * needs no timezone arithmetic — a calendar day is a calendar day.
 */
export async function fetchOrdersBookedBetween(opts: {
  from: string            // 'YYYY-MM-DD' inclusive
  to: string              // 'YYYY-MM-DD' inclusive
  limit?: number
}): Promise<B2cBookedOrder[]> {
  const lim = Math.max(1, Math.min(Number(opts.limit) || 2000, 10000))
  const liveLines = await liveLineClause('m')
  return b2cQuery<B2cBookedOrder>(
    `SELECT m.order_id          AS order_id,
            MIN(m.booked_date)  AS bookedDate,
            MIN(m.service_date) AS serviceDate,
            COUNT(*)            AS productLines,
            SUM(m.service_date IS NOT NULL) AS datedLines,
            SUM(m.category_id = ${FLIGHT_CATEGORY_ID}) AS flightLines
       FROM checkouts_more_data m
      WHERE m.order_id IS NOT NULL
        AND m.booked_date IS NOT NULL
        AND m.category_id IN (${CATEGORY_LIST})
        ${liveLines}
        AND m.booked_date >= ? AND m.booked_date <= ?
      GROUP BY m.order_id
      ORDER BY m.order_id ASC
      LIMIT ${lim}`,
    [opts.from, opts.to],
  )
}

/**
 * Travel product lines for the given orders, with the product's country/city
 * resolved from `tbl_lifestyle` and the category name from `tbl_maincategory`.
 *
 * Both joins are LEFT: Flights carry `product_id = 0` and Ratehawk hotels carry
 * no product row at all, so an inner join would silently drop them.
 */
export async function fetchOrderProducts(orderIds: number[]): Promise<B2cOrderProduct[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const [liveLines, withLabel, withShared] = await Promise.all([
    liveLineClause('m'), hasLifestyleLabelColumn(), hasLifestyleSharedRideColumn(),
  ])
  // One booked line's own label (see hasLifestyleLabelColumn) and its shared-ride
  // flag (hasLifestyleSharedRideColumn). Both hops are primary keys, and the
  // category guard stops a hotel/education id colliding.
  const labelCol = withLabel ? 'lb.display_label AS line_label' : 'NULL AS line_label'
  const sharedCol = withShared ? 'lb.shared_ride AS shared_ride' : 'NULL AS shared_ride'
  // The package it was sold on is one more primary-key hop.
  const labelJoin = `LEFT JOIN tbl_checkouts          lc ON lc.id = m.checkout_id AND lc.main_category_id = 3
       LEFT JOIN tbl_lifestyle_bookings lb ON lb.lifestyle_booking_id = lc.related_order_id
       LEFT JOIN life_style_rates_packages lp ON lp.id = lb.lifestyle_package_rate_id`
  // `product_id` points at a different table per category: tbl_lifestyle for
  // Lifestyle, `hotels` for Aahaas-contracted hotels. Joining every line to
  // tbl_lifestyle gave hotel 592 (Eco Luxury, Hanoi) the place of lifestyle 592
  // ("Archery in Negombo", LK) and filed Vietnam order 16404 under Sri Lanka.
  const rows = await b2cQuery<B2cOrderProduct>(
    `SELECT m.id, m.order_id, m.checkout_id, m.category_id, mc.maincat_type,
            m.product_id, m.product_name, m.vendor_name,
            m.service_date, m.time_slot, m.service_location, m.provider, m.sku,
            m.adult_quantity, m.child_quantity, m.quantity,
            m.net_cost_amount, m.adult_cost_amount, m.child_cost_amount,
            m.net_seling_amount, m.net_total_amount,
            m.discount_amount, m.tax_amount,
            m.base_currency, m.paid_currency,
            COALESCE(l.country, h.country)      AS product_country,
            COALESCE(l.lifestyle_city, h.city)  AS product_city,
            h.hotel_address                     AS hotel_address,
            ${labelCol},
            ${sharedCol},
            lp.package_name, lp.package_type
       FROM checkouts_more_data m
       LEFT JOIN tbl_lifestyle    l  ON l.lifestyle_id = m.product_id
                                    AND m.category_id = ${LIFESTYLE_CATEGORY_ID}
       LEFT JOIN hotels           h  ON h.id = m.product_id
                                    AND m.category_id = ${HOTEL_CATEGORY_ID}
                                    AND m.product_id > 0
       LEFT JOIN tbl_maincategory mc ON mc.id          = m.category_id
       ${labelJoin}
      WHERE m.order_id IN (${ids})
        AND m.category_id IN (${CATEGORY_LIST})
        ${liveLines}
      ORDER BY m.order_id, m.service_date, m.id`,
  )
  // Transport-only orders (a chauffeur car and nothing else) have no
  // checkouts_more_data row at all — QA 19 Dec: TravelQuoteGPT Sri Lanka
  // orders 16626/16722/16760 never reached ops. Give them a stand-in line.
  const withLines = new Set(rows.map((r) => Number(r.order_id)))
  const bare = orderIds.map(Number).filter((id) => !withLines.has(id))
  const standIns = bare.length
    ? await fetchTransportOnlyLines(bare).catch((err) => {
        console.warn('[b2c-db] transport-only lines not read:', err instanceof Error ? err.message : err)
        return [] as B2cOrderProduct[]
      })
    : []
  return [...(await resolveHotelPlaces(rows)), ...standIns]
}

/** SQL for an order's live, non-cancelled Transport (category 7) line + legs. */
async function transportOnlyFrom(): Promise<string> {
  const liveLine = (await hasLineVersionColumn()) ? 'AND c.removed_in_version IS NULL' : ''
  return `FROM tbl_checkouts c
          JOIN tbl_checkout_ids     ci ON ci.id = c.checkout_id AND ci.deleted_at IS NULL
          JOIN ai_transport_booking b  ON b.booking_id = c.related_order_id
                                      AND b.deleted_at IS NULL AND b.booking_status <> 'cancelled'
          JOIN ai_transport_leg     l  ON l.booking_id = b.booking_id AND l.status <> 'stale'
         WHERE c.main_category_id = ${TRANSPORT_CATEGORY_ID}
           AND c.deleted_at IS NULL
           ${liveLine}
           AND NOT EXISTS (SELECT 1 FROM checkouts_more_data m
                            WHERE m.order_id = c.checkout_id
                              AND m.category_id IN (${CATEGORY_LIST})
                              ${await liveLineClause('m')})`
}

/**
 * Headers for TRANSPORT-ONLY orders, dated from their chauffeur legs. The
 * dated query reads checkouts_more_data, where a Transport line never appears,
 * so an order holding only a car (Travel Quote GPT "Sri Lanka Highlights":
 * driver + car, guest's own hotels) was invisible to the import, the watch and
 * Update Booking. Pass `orderId` for one order, else the import's floors.
 */
export async function fetchTransportOnlyHeaders(opts: {
  upcomingFrom?: string
  bookedFrom?: string | null
  orderId?: number
  limit?: number
}): Promise<B2cOrderHeader[]> {
  const params: string[] = []
  let scope = ''
  if (opts.orderId != null) scope = `AND c.checkout_id = ${sanitizeIds([opts.orderId])}`
  else {
    // A sweep never brings in an order the store has already cancelled
    // (Update Booking on that one order still reads it).
    scope = "AND COALESCE(ci.checkout_status, '') <> 'Cancelled'"
    if (opts.bookedFrom) { scope += ' AND ci.checkout_date >= ?'; params.push(opts.bookedFrom) }
  }
  const having = opts.orderId == null && opts.upcomingFrom ? 'HAVING MIN(l.travel_date) >= ?' : ''
  if (having) params.push(opts.upcomingFrom!)
  const lim = Math.max(1, Math.min(Number(opts.limit) || 500, 5000))
  return b2cQuery<B2cOrderHeader>(
    `SELECT c.checkout_id               AS order_id,
            MIN(l.travel_date)          AS arrival,
            MAX(l.travel_date)          AS departure,
            COUNT(DISTINCT c.id)        AS productLines,
            DATE(MIN(ci.checkout_date)) AS bookedDate
       ${await transportOnlyFrom()}
       ${scope}
      GROUP BY c.checkout_id
      ${having}
      ORDER BY arrival ASC
      LIMIT ${lim}`,
    params,
  )
}

/**
 * One stand-in product line per transport-only order, so the booking gets its
 * pax (ai_transport_booking adults/children), currency and selling total, and
 * the P&L a "Private transport — Car · Budget" line. Country is left to the
 * destination step, which reads the legs.
 */
export async function fetchTransportOnlyLines(orderIds: number[]): Promise<B2cOrderProduct[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const rows = await b2cQuery<mysql.RowDataPacket & {
    line_id: number; order_id: number; transfer_basis: string | null; vehicle_label: string | null
    supplier_name: string | null; adults: number | null; children: number | null
    total_price: string | null; line_currency: string | null; booking_currency: string | null; first_date: string | null
    places: string | null
  }>(
    `SELECT c.id AS line_id, c.checkout_id AS order_id, b.transfer_basis, b.vehicle_label, b.supplier_name,
            b.adults, b.children, c.total_price, c.currency AS line_currency, b.currency AS booking_currency,
            MIN(l.travel_date) AS first_date,
            GROUP_CONCAT(DISTINCT l.to_label ORDER BY l.travel_date, l.seq SEPARATOR ' · ') AS places
       ${await transportOnlyFrom()}
        AND c.checkout_id IN (${ids})
      GROUP BY c.id, c.checkout_id, b.transfer_basis, b.vehicle_label, b.supplier_name,
               b.adults, b.children, c.total_price, c.currency, b.currency
      ORDER BY c.checkout_id, c.id`,
  )
  return rows.map((r) => {
    const basis = String(r.transfer_basis ?? '').trim().toLowerCase()
    const kind = basis === 'shared' ? 'Shared transport' : basis === 'private' ? 'Private transport' : 'Transport'
    const vehicle = String(r.vehicle_label ?? '').replace(/[^\x20-\x7E]+/g, '·').replace(/\s+/g, ' ').trim()
    const total = r.total_price ?? null
    return {
      id: Number(r.line_id),
      order_id: Number(r.order_id),
      checkout_id: Number(r.line_id),
      category_id: TRANSPORT_CATEGORY_ID,
      maincat_type: 'Transport',
      product_id: null,
      product_name: `${kind}${vehicle ? ` — ${vehicle}` : ''}`,
      vendor_name: r.supplier_name ?? null,
      service_date: r.first_date ?? null,
      time_slot: null,
      // Where the car goes ("Kandy · Ella · Colombo") — lets the text rule and
      // the destination step place the order when no product names a country.
      service_location: String(r.places ?? '').replace(/\s+/g, ' ').trim().slice(0, 190) || null,
      provider: null,
      sku: null,
      adult_quantity: r.adults ?? null,
      child_quantity: r.children ?? null,
      quantity: 1,
      net_cost_amount: null,
      adult_cost_amount: null,
      child_cost_amount: null,
      net_seling_amount: total,
      net_total_amount: total,
      discount_amount: null,
      tax_amount: null,
      base_currency: (r.line_currency || r.booking_currency || null),
      paid_currency: null,
      product_country: null,
      product_city: null,
      line_label: null,
      shared_ride: basis === 'shared' ? 1 : null,
      transport_summary: true,
    } as unknown as B2cOrderProduct
  })
}

/**
 * The admin dashboard's product description (`tbl_lifestyle.lifestyle_description`,
 * HTML) for Lifestyle products, keyed by `lifestyle_id`.
 *
 * Its own query on purpose: `fetchOrderProducts` feeds the importer, the Update
 * Booking sync and placement, and none of them should carry a long TEXT column
 * they never read. Primary-key lookup, read-only; deleted products still answer
 * (a booked product keeps its text even after the store retires it).
 */
export async function fetchLifestyleDescriptions(lifestyleIds: number[]): Promise<Map<number, string>> {
  const ids = Array.from(new Set(lifestyleIds.filter((id) => Number.isInteger(id) && id > 0)))
  const out = new Map<number, string>()
  if (ids.length === 0) return out
  const rows = await b2cQuery<mysql.RowDataPacket & { lifestyle_id: number; lifestyle_description: string | null }>(
    `SELECT lifestyle_id, lifestyle_description
       FROM tbl_lifestyle
      WHERE lifestyle_id IN (${sanitizeIds(ids)})
      LIMIT ${ids.length}`,
  )
  for (const r of rows) {
    const text = String(r.lifestyle_description ?? '')
    if (text.trim()) out.set(Number(r.lifestyle_id), text)
  }
  return out
}

/**
 * The admin dashboard's description of Aahaas-contracted hotels
 * (`hotels.hotel_description`, HTML; the short `sub_description` when the long
 * one is empty), keyed by `hotels.id` — a hotel line's `product_id`.
 * Primary-key lookup, read-only; deleted hotels still answer.
 */
export async function fetchHotelDescriptions(hotelIds: number[]): Promise<Map<number, string>> {
  const ids = Array.from(new Set(hotelIds.filter((id) => Number.isInteger(id) && id > 0)))
  const out = new Map<number, string>()
  if (ids.length === 0) return out
  const rows = await b2cQuery<mysql.RowDataPacket & { id: number; hotel_description: string | null; sub_description: string | null }>(
    `SELECT id, hotel_description, sub_description
       FROM hotels
      WHERE id IN (${sanitizeIds(ids)})
      LIMIT ${ids.length}`,
  )
  for (const r of rows) {
    const long = String(r.hotel_description ?? '')
    const text = long.trim() ? long : String(r.sub_description ?? '')
    if (text.trim()) out.set(Number(r.id), text)
  }
  return out
}

/**
 * `ratehawk_hotels.description_struct` ([{ title, paragraphs[] }]) as simple
 * HTML — a heading per section, a paragraph per paragraph — so it goes through
 * the same HTML → text conversion as the admin's own descriptions.
 */
export function ratehawkDescriptionHtml(raw: unknown): string {
  let v: unknown = raw
  for (let i = 0; i < 2 && typeof v === 'string'; i++) {
    try { v = JSON.parse(v) } catch { return '' }
  }
  if (!Array.isArray(v)) return ''
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const parts: string[] = []
  for (const section of v as { title?: unknown; paragraphs?: unknown }[]) {
    if (!section || typeof section !== 'object') continue
    const paras = Array.isArray(section.paragraphs)
      ? section.paragraphs.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
      : []
    if (paras.length === 0) continue
    const title = typeof section.title === 'string' ? section.title.trim() : ''
    if (title) parts.push(`<h3>${esc(title)}</h3>`)
    for (const p of paras) parts.push(`<p>${esc(p.trim())}</p>`)
  }
  return parts.join('')
}

/**
 * Ratehawk hotel lines have no `hotels` row (`product_id = 0`): their text is
 * the supplier's `ratehawk_hotels.description_struct`, found through the booked
 * stay's `hid`. Keyed by the line's `checkout_id` (tbl_checkouts.id), as HTML.
 * Read-only and best effort — a failed lookup gives an empty map.
 */
export async function fetchRatehawkHotelDescriptions(checkoutLineIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  try {
    const blobs = await fetchHotelStayBlobs(checkoutLineIds)
    const hidOfLine = new Map<number, number>()
    for (const b of blobs) {
      const ds = parseStayBlob(b.bookingdataset)
      const hd = ds?.hotelMainRequest?.hotelData ?? {}
      if (!/ratehawk/i.test(String(b.provider ?? hd.provider ?? ''))) continue
      const hid = Number(ds?.hotelRatesRequest?.hid ?? hd.id)
      if (Number.isInteger(hid) && hid > 0) hidOfLine.set(Number(b.line_id), hid)
    }
    const hids = Array.from(new Set(Array.from(hidOfLine.values())))
    if (hids.length === 0) return out
    const rows = await b2cQuery<mysql.RowDataPacket & { hid: number; description_struct: unknown }>(
      `SELECT hid, description_struct FROM ratehawk_hotels WHERE hid IN (${sanitizeIds(hids)}) LIMIT ${hids.length * 2}`,
    )
    const htmlOfHid = new Map<number, string>()
    for (const r of rows) {
      const html = ratehawkDescriptionHtml(r.description_struct)
      if (html && !htmlOfHid.has(Number(r.hid))) htmlOfHid.set(Number(r.hid), html)
    }
    hidOfLine.forEach((hid, line) => {
      const html = htmlOfHid.get(hid)
      if (html) out.set(line, html)
    })
  } catch (err) {
    console.error('[b2c-db] ratehawk description lookup failed (non-fatal):', err instanceof Error ? err.message : err)
  }
  return out
}

/**
 * Give every hotel line a real country and city.
 *
 *  - A `hotels.city` that is a street ("88 Đường Bùi Thị Xuân") is replaced by
 *    the city named in the hotel's address.
 *  - A line with no product row (Ratehawk, TBO: `product_id = 0`) takes its
 *    place from the booked stay: `hotelData.country/city` when the supplier
 *    filled them, else `ratehawk_hotels.region` by the booked `hid`, else the
 *    city in the booked address ("k4/52 Dang Thuy Tram, Da Nang").
 *
 * Read-only and best effort: if the stay lookup fails the lines keep what the
 * main query gave them, exactly as before.
 */
async function resolveHotelPlaces(rows: B2cOrderProduct[]): Promise<B2cOrderProduct[]> {
  const hotels = rows.filter((r) => Number(r.category_id) === HOTEL_CATEGORY_ID)
  for (const r of hotels) {
    if (looksLikeStreet(r.product_city)) r.product_city = cityFromAddress(r.hotel_address)
  }

  const open = hotels.filter((r) => !r.product_country || !r.product_city)
  if (open.length === 0) return rows
  try {
    const blobs = await fetchHotelStayBlobs(open.map((r) => Number(r.checkout_id)))
    const stays = new Map<number, { hid: number | null; country: string | null; city: string | null; address: string | null }>()
    for (const b of blobs) {
      const ds = parseStayBlob(b.bookingdataset)
      const hd = ds?.hotelMainRequest?.hotelData ?? {}
      const ratehawk = /ratehawk/i.test(String(b.provider ?? hd.provider ?? ''))
      const hid = Number(ds?.hotelRatesRequest?.hid ?? (ratehawk ? hd.id : NaN))
      const iso = String(hd.countryCode ?? hd.country ?? '').trim()
      stays.set(Number(b.line_id), {
        hid: ratehawk && Number.isInteger(hid) && hid > 0 ? hid : null,
        country: /^[A-Za-z]{2}$/.test(iso) ? iso.toUpperCase() : null,
        city: cleanCity(hd.city),
        address: typeof hd.address === 'string' ? hd.address : null,
      })
    }

    const hids = Array.from(new Set(Array.from(stays.values()).map((s) => s.hid).filter((h): h is number => h !== null)))
    const regions = new Map<number, { city: string | null; country: string | null }>()
    if (hids.length > 0) {
      const rh = await b2cQuery<mysql.RowDataPacket & { hid: number; region: unknown }>(
        `SELECT hid, region FROM ratehawk_hotels WHERE hid IN (${sanitizeIds(hids)}) LIMIT ${hids.length * 2}`,
      )
      for (const row of rh) regions.set(Number(row.hid), placeFromRatehawkRegion(row.region))
    }

    for (const r of open) {
      const stay = stays.get(Number(r.checkout_id))
      if (!stay) continue
      const region = stay.hid !== null ? regions.get(stay.hid) : undefined
      r.product_country = r.product_country || stay.country || region?.country || null
      r.product_city = r.product_city || stay.city || region?.city || cityFromAddress(stay.address)
      r.hotel_address = r.hotel_address || stay.address
    }
  } catch (err) {
    console.error('[b2c-db] hotel place lookup failed (non-fatal):', err instanceof Error ? err.message : err)
  }
  return rows
}

/**
 * The chauffeur legs of every Transport (category 7) line on the given orders.
 *
 * Transport lines exist only in `tbl_checkouts` (no `checkouts_more_data` row),
 * so {@link fetchOrderProducts} never sees them and their airport pickups,
 * inter-city drives and city tours used to be missing from the itinerary and the
 * agenda. The line's `related_order_id` is the `ai_transport_booking`; its legs
 * carry the date, from/to and kind of every movement.
 *
 * The store leaves an ordered transport booking at `booking_status = 'quoted'`,
 * so only `cancelled`, deleted rows and `stale` legs are left out.
 */
export async function fetchOrderTransportLegs(orderIds: number[]): Promise<B2cTransportLeg[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const liveLine = (await hasLineVersionColumn()) ? 'AND c.removed_in_version IS NULL' : ''
  return b2cQuery<B2cTransportLeg>(
    `SELECT c.checkout_id       AS order_id,
            c.id                AS checkout_line_id,
            b.booking_id        AS transport_booking_id,
            l.leg_id, l.seq, l.travel_date, l.depart_time,
            l.from_label, l.to_label, l.distance_km,
            l.kind, l.stop_kind, l.wait_hours,
            b.transfer_basis, b.vehicle_label, b.vehicle_model, b.supplier_name
       FROM tbl_checkouts c
       JOIN ai_transport_booking b ON b.booking_id = c.related_order_id
       JOIN ai_transport_leg     l ON l.booking_id = b.booking_id
      WHERE c.checkout_id IN (${ids})
        AND c.main_category_id = ${TRANSPORT_CATEGORY_ID}
        AND c.deleted_at IS NULL
        AND b.deleted_at IS NULL
        AND b.booking_status <> 'cancelled'
        AND l.status <> 'stale'
        ${liveLine}
      ORDER BY c.checkout_id, l.travel_date, l.seq, l.leg_id`,
  )
}

/**
 * Order header + customer. The customer chain is
 * `tbl_checkout_ids.user_id` → `users.id` → `tbl_customer.customer_id`; every
 * hop is a LEFT JOIN so a deleted or missing user never drops the order.
 * Soft-deleted orders (`deleted_at`) are excluded.
 */
export async function fetchOrderCustomers(orderIds: number[]): Promise<B2cOrderCustomer[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  return b2cQuery<B2cOrderCustomer>(
    `SELECT ci.id              AS order_id,
            ci.user_id,
            ci.total_amount, ci.paid_amount, ci.balance_amount,
            ci.discount_amount, ci.delivery_amount,
            ci.payment_status, ci.checkout_status, ci.checkout_date,
            cu.customer_fname       AS customer_name,
            cu.customer_email       AS customer_email,
            cu.contact_number       AS customer_phone,
            cu.customer_nationality AS customer_nationality
       FROM tbl_checkout_ids ci
       LEFT JOIN users        u  ON u.id           = ci.user_id
       LEFT JOIN tbl_customer cu ON cu.customer_id = u.id
      WHERE ci.id IN (${ids})
        AND ci.deleted_at IS NULL`,
  )
}

/**
 * Flight bookings for the given orders. This is the only place a flight order's
 * destination, real pax counts and passenger names can come from —
 * `checkouts_more_data` stores flights with `product_id = 0`, a blank product name
 * and zero quantities.
 *
 * Ordered by `id` so that when an order was re-priced or re-booked (multiple rows
 * per order), the caller can take the latest attempt.
 */
export async function fetchFlightBookings(orderIds: number[]): Promise<B2cFlightBooking[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const liveFlights = await liveFlightClause('f')
  return b2cQuery<B2cFlightBooking>(
    `SELECT f.order_id, f.pnr, f.pnr_number, f.flight_provider, f.requested_data, f.response_data
       FROM aahaas_flight_bookingsv2 f
      WHERE f.order_id IN (${ids})
        ${liveFlights}
      ORDER BY f.order_id, f.id`,
  )
}

/** One store order seen through its `aahaas_flight_bookingsv2` rows (see below). */
export interface B2cB2bFlightFact extends mysql.RowDataPacket {
  order_id: number
  /** Flight rows booked through the B2B agent portal (`platform = 'b2b'`). */
  b2b_rows: number
  b2b_user_id: number | null
  /** Live order lines that are NOT flights (hotel, lifestyle, transport…). */
  other_lines: number
}

/**
 * B2B-portal flight facts for the given orders — the "special flight-only"
 * test (b2b-flight-only.ts). An order is listed only when it has at least one
 * flight row with `platform = 'b2b'`; `other_lines` counts the order's live,
 * non-deleted lines outside category 6, so a flight sold together with a hotel
 * or tour is never mistaken for a flight-only file.
 */
export async function fetchB2bFlightFacts(orderIds: number[]): Promise<B2cB2bFlightFact[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const removed = (await hasLineVersionColumn()) ? 'AND c.removed_in_version IS NULL' : ''
  return b2cQuery<B2cB2bFlightFact>(
    `SELECT f.order_id,
            COUNT(*)           AS b2b_rows,
            MAX(f.b2b_user_id) AS b2b_user_id,
            (SELECT COUNT(*) FROM tbl_checkouts c
              WHERE c.checkout_id = f.order_id
                AND c.main_category_id <> ${FLIGHT_CATEGORY_ID}
                AND c.deleted_at IS NULL
                ${removed}) AS other_lines
       FROM aahaas_flight_bookingsv2 f
      WHERE f.platform = 'b2b'
        AND f.order_id IN (${ids})
      GROUP BY f.order_id`,
  )
}

export interface B2cOrderLineMix extends mysql.RowDataPacket {
  order_id: number
  flight_lines: number
  other_lines: number
}

/**
 * Flight vs non-flight line counts per store order (live lines only), any
 * platform. An order with flight lines and no other lines is a flight-only
 * purchase: no hotel, tour or transfer for ops to run. Read-only.
 */
export async function fetchOrderLineMix(orderIds: number[]): Promise<B2cOrderLineMix[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const removed = (await hasLineVersionColumn()) ? 'AND c.removed_in_version IS NULL' : ''
  return b2cQuery<B2cOrderLineMix>(
    `SELECT c.checkout_id AS order_id,
            SUM(c.main_category_id =  ${FLIGHT_CATEGORY_ID}) AS flight_lines,
            SUM(c.main_category_id <> ${FLIGHT_CATEGORY_ID}) AS other_lines
       FROM tbl_checkouts c
      WHERE c.checkout_id IN (${ids})
        AND c.deleted_at IS NULL
        ${removed}
      GROUP BY c.checkout_id`,
  )
}

/**
 * Like {@link fetchFlightBookings}, but carries only what {@link flightDateSpan}
 * reads: `searchData.routes` and `data.fetchPnr.flights`, extracted server-side
 * and rewrapped in the original shape so {@link parseFlightBooking} is unchanged.
 * `JSON_VALID` guards keep a malformed blob from failing the whole query.
 */
async function fetchFlightDateRows(orderIds: number[]): Promise<B2cFlightBooking[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const liveFlights = await liveFlightClause('f')
  const rows = await b2cQuery<mysql.RowDataPacket & {
    order_id: number
    pnr: string | null
    flight_provider: string | null
    routes: unknown
    flights: unknown
  }>(
    `SELECT f.order_id, f.pnr, f.flight_provider,
            CASE WHEN JSON_VALID(f.requested_data) THEN JSON_EXTRACT(f.requested_data, '$.searchData.routes') END AS routes,
            CASE WHEN JSON_VALID(f.response_data)  THEN JSON_EXTRACT(f.response_data,  '$.data.fetchPnr.flights') END AS flights
       FROM aahaas_flight_bookingsv2 f
      WHERE f.order_id IN (${ids})
        ${liveFlights}
      ORDER BY f.order_id, f.id`,
  )
  // MariaDB returns the fragment as text, MySQL's JSON type as a parsed value.
  const asValue = (v: unknown): unknown => {
    if (typeof v !== 'string') return v ?? null
    try { return JSON.parse(v) } catch { return null }
  }
  return rows.map((r) => ({
    order_id: r.order_id,
    pnr: r.pnr,
    flight_provider: r.flight_provider,
    requested_data: JSON.stringify({ searchData: { routes: asValue(r.routes) } }),
    response_data: JSON.stringify({ data: { fetchPnr: { flights: asValue(r.flights) } } }),
  })) as B2cFlightBooking[]
}

/**
 * Where each main category keeps its pre-booking row (`tbl_checkouts.related_order_id`
 * points at `key`). The same switch the Aahaas admin's supplier voucher uses.
 */
const PREBOOKING_TABLES = [
  { alias: 'ls', table: 'tbl_lifestyle_bookings',  key: 'lifestyle_booking_id',   categories: [3] },
  { alias: 'hp', table: 'hotel_prebooking',        key: 'prebooking_id',          categories: [4] },
  { alias: 'ep', table: 'tbl_essentials_preorder', key: 'essential_pre_order_id', categories: [1, 2] },
  { alias: 'ed', table: 'edu_tbl_booking',         key: 'booking_id',             categories: [5] },
] as const

/**
 * Which pre-booking tables actually carry traveller columns on the live store.
 * The admin code reads `travel_buddy_*_id` null-safely, so it says nothing about
 * whether a column exists — and on production `tbl_essentials_preorder` has none.
 * Asking the schema keeps one table's drift from breaking the whole lookup.
 */
async function travellerColumns(): Promise<Map<string, { adult: boolean; child: boolean }>> {
  const rows = await b2cQuery<mysql.RowDataPacket & { table_name: string; column_name: string }>(
    `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME IN (${PREBOOKING_TABLES.map((t) => `'${t.table}'`).join(', ')})
        AND COLUMN_NAME IN ('travel_buddy_adult_id', 'travel_buddy_child_id')`,
  )
  const out = new Map<string, { adult: boolean; child: boolean }>()
  for (const r of rows) {
    const cols = out.get(r.table_name) ?? { adult: false, child: false }
    if (r.column_name === 'travel_buddy_adult_id') cols.adult = true
    if (r.column_name === 'travel_buddy_child_id') cols.child = true
    out.set(r.table_name, cols)
  }
  return out
}

/**
 * Traveller ids per order line, across every pre-booking table that has them.
 * Only one of the LEFT JOINs can match a given line because each is gated on its
 * category. Flights (6) are not here — their manifest lives in
 * `aahaas_flight_bookingsv2`.
 */
export async function fetchOrderLineTravellers(orderIds: number[]): Promise<B2cOrderLineTravellers[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const columns = await travellerColumns()
  const usable = PREBOOKING_TABLES.filter((t) => columns.get(t.table)?.adult)
  if (usable.length === 0) return []
  const liveLines = await liveLineClause('m')

  const pick = (col: 'adult' | 'child') => {
    const parts = usable
      .filter((t) => columns.get(t.table)?.[col])
      .map((t) => `${t.alias}.travel_buddy_${col}_id`)
    if (parts.length === 0) return 'NULL'
    return parts.length === 1 ? parts[0] : `COALESCE(${parts.join(', ')})`
  }
  const joins = usable
    .map((t) => `LEFT JOIN ${t.table} ${t.alias} ON c.main_category_id IN (${t.categories.join(', ')})
                                AND ${t.alias}.${t.key} = c.related_order_id`)
    .join('\n       ')

  return b2cQuery<B2cOrderLineTravellers>(
    `SELECT m.order_id, m.id AS line_id, m.service_date,
            ${pick('adult')} AS adult_ids,
            ${pick('child')} AS child_ids
       FROM checkouts_more_data m
       JOIN tbl_checkouts c ON c.id = m.checkout_id
       ${joins}
      WHERE m.order_id IN (${ids})
        ${liveLines}
      ORDER BY m.order_id, m.service_date, m.id`,
  )
}

/** Booking-row name columns that exist on the live store, "table.column". */
async function bookingNameColumns(): Promise<Set<string>> {
  const rows = await b2cQuery<mysql.RowDataPacket & { t: string; c: string }>(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND ((TABLE_NAME = 'tbl_lifestyle_bookings' AND COLUMN_NAME IN ('lifestyle_adult_details', 'lifestyle_children_details'))
          OR (TABLE_NAME = 'edu_tbl_booking'        AND COLUMN_NAME = 'student_name')
          OR (TABLE_NAME = 'hotel_prebooking'       AND COLUMN_NAME = 'bookingdataset'))`,
  )
  return new Set(rows.map((r) => `${r.t}.${r.c}`))
}

/**
 * Traveller names stored on the booking rows, per order line. Most checkouts
 * leave `aahaas_passenger_details` empty, but the lifestyle / education / hotel
 * booking keeps the names the customer typed — the same fields the Aahaas admin
 * and the accounts system's B2cTravellerService read. Flights are not here;
 * their manifest comes from `aahaas_flight_bookingsv2` (see b2c-flight.ts).
 *
 * Each booking table is joined only for its own category: `related_order_id`
 * is a different table's key per category, so an unfiltered join would hand a
 * hotel line somebody else's lifestyle travellers. Hotel payloads are large, so
 * only the `paxDetails` subtree comes back, and only from valid JSON.
 */
export async function fetchOrderLineBookingNames(orderIds: number[]): Promise<B2cOrderLineBookingNames[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const cols = await bookingNameColumns()
  const has = (c: string) => cols.has(c)
  const liveLines = await liveLineClause('m')

  const lsAdults   = has('tbl_lifestyle_bookings.lifestyle_adult_details')    ? 'ls.lifestyle_adult_details'    : 'NULL'
  const lsChildren = has('tbl_lifestyle_bookings.lifestyle_children_details') ? 'ls.lifestyle_children_details' : 'NULL'
  const student    = has('edu_tbl_booking.student_name')                      ? 'ed.student_name'               : 'NULL'
  const hotelPax   = has('hotel_prebooking.bookingdataset')
    ? `CASE WHEN JSON_VALID(hp.bookingdataset) THEN JSON_EXTRACT(hp.bookingdataset, '$.paxDetails') END`
    : 'NULL'

  return b2cQuery<B2cOrderLineBookingNames>(
    `SELECT m.order_id, m.id AS line_id, m.service_date, c.main_category_id AS category_id,
            ${lsAdults} AS ls_adults, ${lsChildren} AS ls_children,
            ${student} AS student_name, ${hotelPax} AS hotel_pax
       FROM checkouts_more_data m
       JOIN tbl_checkouts c ON c.id = m.checkout_id
       LEFT JOIN tbl_lifestyle_bookings ls ON c.main_category_id = 3 AND ls.lifestyle_booking_id = c.related_order_id
       LEFT JOIN hotel_prebooking       hp ON c.main_category_id = 4 AND hp.prebooking_id        = c.related_order_id
       LEFT JOIN edu_tbl_booking        ed ON c.main_category_id = 5 AND ed.booking_id           = c.related_order_id
      WHERE m.order_id IN (${ids})
        ${liveLines}
      ORDER BY m.order_id, m.service_date, m.id`,
  )
}

export async function fetchPassengerDetails(passengerIds: number[]): Promise<B2cPassengerDetail[]> {
  if (passengerIds.length === 0) return []
  const ids = sanitizeIds(passengerIds)
  return b2cQuery<B2cPassengerDetail>(
    `SELECT id, passenger_title, passenger_first_name, passenger_last_name
       FROM aahaas_passenger_details
      WHERE id IN (${ids})`,
  )
}

/**
 * One place the store recorded who an order is *for*, as opposed to the
 * account that placed it. `lead_passenger` is the raw JSON object when the
 * source keeps one; `name` / `email` / `phone` are plain cells.
 */
export interface B2cLeadSourceRow extends mysql.RowDataPacket {
  order_id: number
  source: 'confirmation' | 'payment-link' | 'flow-booking'
  lead_passenger: string | null
  name: string | null
  email: string | null
  phone: string | null
}

/** Column sets the lead sources need; probed once, since the tables belong to other apps. */
const LEAD_SOURCE_TABLES = {
  travel_ai_checkout_sessions: ['order_id', 'meta'],
  booking_payment_links: ['order_id', 'meta', 'customer_name', 'recipient'],
  ai_flow_booking: ['order_id', 'customer_name', 'customer_email', 'customer_phone'],
} as const

let leadSourceTables: { at: number; usable: Set<string> } | null = null

async function usableLeadSourceTables(): Promise<Set<string>> {
  if (leadSourceTables && Date.now() - leadSourceTables.at < 30 * 60_000) return leadSourceTables.usable
  const names = Object.keys(LEAD_SOURCE_TABLES)
  const rows = await b2cQuery<mysql.RowDataPacket & { t: string; c: string }>(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)`,
    [names],
  )
  const usable = new Set<string>()
  for (const [table, needed] of Object.entries(LEAD_SOURCE_TABLES)) {
    const have = new Set(rows.filter((r) => r.t === table).map((r) => String(r.c).toLowerCase()))
    if (needed.every((c) => have.has(c))) usable.add(table)
  }
  leadSourceTables = { at: Date.now(), usable }
  return usable
}

/**
 * Who each order was booked under, from the same three places AahaasFlow reads
 * (n8n-project `flow.lead.js`), newest row first within each source:
 *
 *   1. `travel_ai_checkout_sessions.meta.lead_passenger` — the console's Confirm panel
 *   2. `booking_payment_links` — `meta.lead_passenger`, else its `customer_name`
 *      (WhatsApp / social orders placed on the shared `admin6611` login)
 *   3. `ai_flow_booking` — AahaasFlow's own intake row
 *
 * Only the `lead_passenger` JSON path is lifted out — the blobs are never read
 * whole. A table that is missing (or lacks a column) is skipped, and one source
 * failing never hides the others. Which row wins is decided in
 * `b2c-confirmed-lead.ts`, not here.
 */
export async function fetchOrderLeadSources(orderIds: number[]): Promise<B2cLeadSourceRow[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const usable = await usableLeadSourceTables()
  const lp = (col: string) => `CASE WHEN JSON_VALID(${col}) THEN JSON_EXTRACT(${col}, '$.lead_passenger') END`

  const queries: Array<Promise<B2cLeadSourceRow[]>> = []
  if (usable.has('travel_ai_checkout_sessions')) {
    queries.push(b2cQuery<B2cLeadSourceRow>(
      `SELECT order_id, 'confirmation' AS source, ${lp('meta')} AS lead_passenger,
              NULL AS name, NULL AS email, NULL AS phone
         FROM travel_ai_checkout_sessions WHERE order_id IN (${ids}) ORDER BY id DESC`,
    ))
  }
  if (usable.has('booking_payment_links')) {
    queries.push(b2cQuery<B2cLeadSourceRow>(
      `SELECT order_id, 'payment-link' AS source, ${lp('meta')} AS lead_passenger,
              customer_name AS name, NULL AS email, recipient AS phone
         FROM booking_payment_links WHERE order_id IN (${ids}) ORDER BY id DESC`,
    ))
  }
  if (usable.has('ai_flow_booking')) {
    queries.push(b2cQuery<B2cLeadSourceRow>(
      `SELECT order_id, 'flow-booking' AS source, NULL AS lead_passenger,
              customer_name AS name, customer_email AS email, customer_phone AS phone
         FROM ai_flow_booking WHERE order_id IN (${ids})`,
    ))
  }

  const settled = await Promise.allSettled(queries)
  const rows: B2cLeadSourceRow[] = []
  for (const s of settled) {
    if (s.status === 'fulfilled') rows.push(...s.value)
    else console.error('[b2c-db] a lead-passenger source could not be read (non-fatal):', s.reason)
  }
  return rows
}

/**
 * Order ids are inlined rather than bound, so they must be provably numeric.
 * Anything non-integer is a programming error and throws rather than being
 * coerced — this is the one place SQL could otherwise be injected.
 */
/**
 * The booked stay behind each hotel line: `tbl_checkouts.related_order_id` →
 * `hotel_prebooking.bookingdataset` (dates, rooms, board, hotel), the same read
 * AahaasFlow's supplier voucher makes (n8n-project flow.ledger.js hotelStays).
 * Keyed by the `tbl_checkouts.id` a `checkouts_more_data.checkout_id` points at.
 * Read-only; at most 50 lines.
 */
export interface B2cHotelStayRow extends mysql.RowDataPacket {
  line_id: number
  provider: string | null
  bookingdataset: string | null
}

export async function fetchHotelStayBlobs(checkoutLineIds: number[]): Promise<B2cHotelStayRow[]> {
  const unique = Array.from(new Set(checkoutLineIds)).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50)
  if (unique.length === 0) return []
  return b2cQuery<B2cHotelStayRow>(
    `SELECT ch.id AS line_id, hp.provider, hp.bookingdataset
       FROM tbl_checkouts ch
       JOIN hotel_prebooking hp ON hp.prebooking_id = ch.related_order_id
      WHERE ch.id IN (${sanitizeIds(unique)}) AND ch.main_category_id = 4`,
  )
}

/**
 * The vehicle a customer bought on one B2C order line.
 *
 *  - Transport (category 7, the AI chauffeur planner): `ai_transport_booking`
 *    carries the vehicle outright — label ("Car"), model, count, private/SIC,
 *    budget category, chargeable km, supplier.
 *  - Lifestyle (category 3) transfers / tours: the storefront keeps the vehicle
 *    in the booked package's `life_style_rates_packages.package_type` ("Van 9
 *    seater", "4-seat (for 1 - 2 pax)"). `tbl_lifestyle_inventory.vehicle_type`
 *    is returned too but is mostly blank/"Non"/wrong — the caller decides.
 *    Non-vehicle package types ("Per Person") are filtered by the caller.
 *
 * Read-only; primary-key joins only.
 */
export interface B2cOrderVehicleRow extends mysql.RowDataPacket {
  order_id: number
  line_id: number
  source: 'transport' | 'lifestyle'
  service_date: string | null
  end_date: string | null
  product_name: string | null
  vehicle_label: string | null
  vehicle_model: string | null
  vehicle_count: number | null
  transfer_basis: string | null
  budget_category: string | null
  km_chargeable: string | null
  supplier_name: string | null
  package_name: string | null
  inventory_vehicle_type: string | null
  /** Transport: seats of the vehicle class (`ai_transport_vehicle.seat_capacity`). */
  seat_capacity?: number | null
  // Lifestyle: the booked package row, its hours and the party — see b2c-sold-lines.
  lifestyle_id?: number | null
  lifestyle_name?: string | null
  package_id?: number | null
  total_occupancy?: number | null
  max_adult_occupancy?: number | null
  pickup_time?: string | null
  adults?: number | null
  children?: number | null
  shared_ride?: number | null
}

export async function fetchOrderVehicles(orderIds: number[]): Promise<B2cOrderVehicleRow[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const [hasVersion, hasLabel, hasShared] = await Promise.all([
    hasLineVersionColumn(), hasLifestyleLabelColumn(), hasLifestyleSharedRideColumn(),
  ])
  const liveLine = hasVersion ? 'AND c.removed_in_version IS NULL' : ''
  const sharedCol = hasShared ? 'lb.shared_ride' : 'NULL'
  const productName = hasLabel ? 'COALESCE(lb.display_label, l.lifestyle_name)' : 'l.lifestyle_name'
  const [transport, lifestyle] = await Promise.all([
    b2cQuery<B2cOrderVehicleRow>(
      `SELECT c.checkout_id AS order_id, c.id AS line_id, 'transport' AS source,
              LEFT(b.travel_start_date, 10) AS service_date, LEFT(b.travel_end_date, 10) AS end_date,
              'Private vehicle with driver' AS product_name,
              b.vehicle_label, b.vehicle_model, b.vehicle_count, b.transfer_basis,
              b.budget_category, b.km_chargeable, b.supplier_name,
              NULL AS package_name, NULL AS inventory_vehicle_type, v.seat_capacity
         FROM tbl_checkouts c
         JOIN ai_transport_booking b ON b.booking_id = c.related_order_id
         LEFT JOIN ai_transport_vehicle v ON v.vehicle_id = b.vehicle_id
        WHERE c.checkout_id IN (${ids})
          AND c.main_category_id = ${TRANSPORT_CATEGORY_ID}
          AND c.deleted_at IS NULL
          AND b.deleted_at IS NULL
          AND b.booking_status <> 'cancelled'
          ${liveLine}
        ORDER BY c.checkout_id, b.travel_start_date, c.id
        LIMIT 200`,
    ),
    b2cQuery<B2cOrderVehicleRow>(
      `SELECT c.checkout_id AS order_id, c.id AS line_id, 'lifestyle' AS source,
              LEFT(lb.booking_date, 10) AS service_date, NULL AS end_date,
              ${productName} AS product_name,
              p.package_type AS vehicle_label, NULL AS vehicle_model, NULL AS vehicle_count,
              NULL AS transfer_basis, NULL AS budget_category, NULL AS km_chargeable, NULL AS supplier_name,
              p.package_name, i.vehicle_type AS inventory_vehicle_type,
              lb.lifestyle_id, l.lifestyle_name, p.id AS package_id,
              p.total_occupancy, p.max_adult_occupancy, i.pickup_time,
              lb.lifestyle_adult_count AS adults, lb.lifestyle_children_count AS children,
              ${sharedCol} AS shared_ride
         FROM tbl_checkouts c
         JOIN tbl_lifestyle_bookings lb ON lb.lifestyle_booking_id = c.related_order_id
         LEFT JOIN life_style_rates_packages p ON p.id = lb.lifestyle_package_rate_id
         LEFT JOIN tbl_lifestyle_inventory   i ON i.lifestyle_inventory_id = lb.lifestyle_inventory_id
         LEFT JOIN tbl_lifestyle             l ON l.lifestyle_id = lb.lifestyle_id
        WHERE c.checkout_id IN (${ids})
          AND c.main_category_id = ${LIFESTYLE_CATEGORY_ID}
          AND c.deleted_at IS NULL
          AND lb.deleted_at IS NULL
          ${liveLine}
        ORDER BY c.checkout_id, lb.booking_date, c.id
        LIMIT 200`,
    ),
  ])
  return [...transport, ...lifestyle]
}

/**
 * The days of the Travel Quote GPT version this order was placed from — its
 * picked packages, vehicles and remarks. Null when the order did not come from
 * a quotation. The version itself, never the latest draft: an amendment still
 * being worked on is not what was sold. Same order → version lookup as
 * {@link fetchQuotationTrips}. Read with `parseQuoteLines`. Read-only.
 */
export async function fetchOrderQuoteDays(orderId: number): Promise<unknown> {
  const id = sanitizeIds([orderId])
  const direct = await b2cQuery<mysql.RowDataPacket & { days: unknown }>(
    `SELECT JSON_EXTRACT(trip_snapshot, '$.days') AS days
       FROM tbl_future_travel_quotation
      WHERE confirmed_order_id = ${id} AND trip_snapshot IS NOT NULL AND JSON_VALID(trip_snapshot)
      ORDER BY version DESC
      LIMIT 1`,
  )
  if (direct.length) return direct[0].days
  // `cart_id` has no index on the register, so this step reads ids only, never
  // the snapshots; the one snapshot is then read by primary key.
  const viaCart = await b2cQuery<mysql.RowDataPacket & { id: number }>(
    `SELECT q.id
       FROM travel_ai_checkout_sessions s
       JOIN tbl_future_travel_quotation q ON q.cart_id = s.cart_id
      WHERE s.order_id = ${id}
      ORDER BY s.id DESC, q.version DESC
      LIMIT 1`,
  )
  if (!viaCart.length) return null
  const saved = await b2cQuery<mysql.RowDataPacket & { days: unknown }>(
    `SELECT JSON_EXTRACT(trip_snapshot, '$.days') AS days
       FROM tbl_future_travel_quotation
      WHERE id = ${sanitizeIds([Number(viaCart[0].id)])} AND trip_snapshot IS NOT NULL AND JSON_VALID(trip_snapshot)`,
  )
  return saved[0]?.days ?? null
}

/**
 * The chauffeur trip(s) on B2C orders with the full working behind the price:
 * the transport booking's charges, its legs and the season uplifts. Shaped by
 * {@link buildTransportJourney}. `day_plan` is never read (over 1 MB a booking).
 * Read-only.
 */
export async function fetchOrderTransportJourneys(orderIds: number[]): Promise<TransportJourney[]> {
  if (orderIds.length === 0) return []
  const ids = sanitizeIds(orderIds)
  const liveLine = (await hasLineVersionColumn()) ? 'AND c.removed_in_version IS NULL' : ''
  const bookings = await b2cQuery<TransportBookingRow & mysql.RowDataPacket>(
    `SELECT c.checkout_id AS order_id, b.booking_id, b.vehicle_label, b.vehicle_model, b.vehicle_count,
            b.transfer_basis, b.pax_charged, b.adults, b.children, b.currency,
            b.km_actual, b.km_chargeable, b.extra_km, b.rate_per_km_used, b.km_amount,
            b.wait_hours, b.wait_amount, b.bata_days, b.bata_amount, b.driver_nights, b.driver_amount,
            b.airport_runs, b.airport_amount, b.highway_drives, b.toll_amount, b.zone_flat_amount, b.night_amount,
            b.net_amount, b.tax_amount, b.margin_pct, b.margin_amount, b.total_amount,
            LEFT(b.travel_start_date, 10) AS travel_start_date, LEFT(b.travel_end_date, 10) AS travel_end_date
       FROM tbl_checkouts c
       JOIN ai_transport_booking b ON b.booking_id = c.related_order_id
      WHERE c.checkout_id IN (${ids})
        AND c.main_category_id = ${TRANSPORT_CATEGORY_ID}
        AND c.deleted_at IS NULL
        AND b.deleted_at IS NULL
        AND b.booking_status <> 'cancelled'
        ${liveLine}
      ORDER BY c.checkout_id, b.travel_start_date, c.id
      LIMIT 20`,
  )
  if (bookings.length === 0) return []
  const bookingIds = sanitizeIds(bookings.map((b) => Number(b.booking_id)))
  const [legs, seasons] = await Promise.all([
    b2cQuery<TransportLegRow & mysql.RowDataPacket>(
      `SELECT booking_id, seq, LEFT(travel_date, 10) AS travel_date, from_label, to_label,
              distance_km, zone_multiplier, zone_note, note
         FROM ai_transport_leg
        WHERE booking_id IN (${bookingIds}) AND status <> 'stale'
        ORDER BY booking_id, seq
        LIMIT 1000`,
    ),
    // Inactive ones too: an order may have been priced before a season was switched off.
    b2cQuery<TransportSeasonRow & mysql.RowDataPacket>(
      `SELECT label, LEFT(valid_from, 10) AS valid_from, LEFT(valid_to, 10) AS valid_to, uplift_type, uplift_value
         FROM ai_transport_season WHERE country_code = 'LK' LIMIT 50`,
    ).catch(() => [] as (TransportSeasonRow & mysql.RowDataPacket)[]),
  ])
  return bookings.map((b) => buildTransportJourney(b, legs.filter((l) => Number(l.booking_id) === Number(b.booking_id)), seasons))
}

function sanitizeIds(ids: number[]): string {
  const clean = ids.map((id) => {
    if (!Number.isInteger(id) || id <= 0) throw new Error(`Invalid B2C order id: ${String(id)}`)
    return String(id)
  })
  return clean.join(',')
}

// ─── Travel Quote GPT: the quotation's own trip ───────────────────────────────

/** One day of the saved quotation (`trip_snapshot.days[]`). */
export interface B2cQuoteTripDay {
  date: string
  city: string | null
  /** Planned lines on the day; 0 = a day with nothing booked (at leisure). */
  lines: number
}

/** The trip as the desk last saved it on Travel Quote GPT. */
export interface B2cQuoteTrip {
  quotationRef: string
  version: number
  start: string
  end: string
  days: B2cQuoteTripDay[]
  /**
   * Stays the customer books themselves ("Own arrangement" on Travel Quote GPT),
   * from the version confirmed (or paid) as THIS order when there is one, else
   * the latest saved version. A later unconfirmed draft must not move OPS
   * (AH518119: v9 = order 16947, v10 a draft saved two days later).
   */
  ownStays: B2cQuoteOwnStay[]
  /** The version `ownStays` came from. */
  ownStaysVersion: number
  /** True when `ownStays` is the version confirmed or paid as this order — only then may OPS rows be changed or removed. */
  ownStaysFromOrder: boolean
  /**
   * Every own-arrangement hotel name in any saved version of the quotation.
   * An OPS own-arrangement row with one of these names was put there from the
   * quotation; any other name was typed by a person and is never touched.
   */
  ownStayNamesEver: string[]
  /** Stays the company books (a `hotel` on the stay), same version as `ownStays`. */
  companyStays: B2cQuoteCompanyStay[]
  /** Every company-booked hotel name in any saved version of the quotation. */
  companyStayNamesEver: string[]
}

/** A stay the company books on Travel Quote GPT ("company assigned"). */
export interface B2cQuoteCompanyStay {
  name: string
  checkIn: string
  nights: number
}

function parseCompanyStays(raw: unknown): B2cQuoteCompanyStay[] {
  let stays: unknown = raw
  if (typeof raw === 'string') {
    try { stays = JSON.parse(raw) } catch { return [] }
  }
  if (!Array.isArray(stays)) return []
  const out: B2cQuoteCompanyStay[] = []
  for (const s of stays) {
    if (!s || typeof s !== 'object') continue
    const rec = s as Record<string, unknown>
    const hotel = rec.hotel && typeof rec.hotel === 'object' ? (rec.hotel as Record<string, unknown>) : null
    const name = typeof hotel?.name === 'string' ? hotel.name.trim() : ''
    const checkIn = ymd(rec.check_in)
    const nights = Math.trunc(Number(rec.nights))
    if (!name || !checkIn || !Number.isFinite(nights) || nights < 1) continue
    out.push({ name, checkIn, nights })
  }
  return out
}

/**
 * A stay marked "Customer's own arrangement" on Travel Quote GPT. It has no
 * rate and so no store line, so nothing else would ever put it on the booking
 * (16914 / AH519404 AMD5: erdtfghudtfy, Hanoi 01→04 Jan, never reached OPS).
 */
export interface B2cQuoteOwnStay {
  name: string
  city: string | null
  address: string | null
  checkIn: string
  nights: number
}

function parseOwnStays(raw: unknown): B2cQuoteOwnStay[] {
  let stays: unknown = raw
  if (typeof raw === 'string') {
    try { stays = JSON.parse(raw) } catch { return [] }
  }
  if (!Array.isArray(stays)) return []
  const out: B2cQuoteOwnStay[] = []
  for (const s of stays) {
    if (!s || typeof s !== 'object') continue
    const rec = s as Record<string, unknown>
    const own = rec.own_arrangement
    // A stay we book carries `hotel`; only the customer's own stays are lifted.
    if (!own || typeof own !== 'object' || (rec.hotel && typeof rec.hotel === 'object')) continue
    const o = own as Record<string, unknown>
    const name = typeof o.name === 'string' ? o.name.trim() : ''
    const checkIn = ymd(rec.check_in)
    const nights = Math.trunc(Number(rec.nights))
    if (!name || !checkIn || !Number.isFinite(nights) || nights < 1) continue
    const place = rec.place && typeof rec.place === 'object' ? (rec.place as Record<string, unknown>).name : null
    const address = typeof o.address === 'string' && o.address.trim() ? o.address.trim() : null
    out.push({
      name,
      city: typeof place === 'string' && place.trim() ? place.trim() : null,
      address,
      checkIn,
      nights,
    })
  }
  return out
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/

function ymd(v: unknown): string | null {
  const s = String(v ?? '').slice(0, 10)
  return YMD_RE.test(s) ? s : null
}

function parseTripDays(raw: unknown): B2cQuoteTripDay[] {
  let days: unknown = raw
  if (typeof raw === 'string') {
    try { days = JSON.parse(raw) } catch { return [] }
  }
  if (!Array.isArray(days)) return []
  const out: B2cQuoteTripDay[] = []
  for (const d of days) {
    if (!d || typeof d !== 'object') continue
    const rec = d as Record<string, unknown>
    const date = ymd(rec.date)
    if (!date) continue
    const city = rec.overnight && typeof rec.overnight === 'object'
      ? (rec.overnight as Record<string, unknown>).name
      : rec.city && typeof rec.city === 'object' ? (rec.city as Record<string, unknown>).name : null
    out.push({
      date,
      city: typeof city === 'string' && city.trim() ? city.trim() : null,
      lines: Array.isArray(rec.lines) ? rec.lines.length : 0,
    })
  }
  return out
}

/**
 * A flight the customer books themselves, typed on Travel Quote GPT (Flights
 * tab → "Own arrangement flights") or on the Flow order page. Kept in
 * `ai_order_additional_info` (n8n-project order-info.repository.js), filed under
 * the order and/or the quotation's portfolio — often only the portfolio
 * (AH520116 / 17019: order_id NULL), so the read joins both ways.
 */
export interface B2cOwnFlight {
  id: number
  direction: string | null
  airline: string | null
  flightNo: string
  date: string
  from: string | null
  to: string | null
  depTime: string | null
  arrTime: string | null
  pnr: string | null
  passengers: string | null
  /** Set when the desk removed it (rows are kept, hidden). */
  removedAt: string | null
  updatedAt: string | null
}

/** Order ids → every portfolio a quotation version confirmed / paid as one of them. */
async function portfoliosOfOrders(orderIds: number[]): Promise<string[]> {
  if (!orderIds.length) return []
  const ids = sanitizeIds(orderIds)
  const rows = await b2cQuery<mysql.RowDataPacket & { portfolio_id: string | null }>(
    `SELECT DISTINCT portfolio_id FROM tbl_future_travel_quotation
      WHERE portfolio_id IS NOT NULL AND (confirmed_order_id IN (${ids}) OR paid_order_id IN (${ids}))`,
  )
  return rows.map((r) => String(r.portfolio_id ?? '')).filter(Boolean)
}

function shapeOwnFlight(r: Record<string, unknown>): B2cOwnFlight | null {
  let d: Record<string, unknown> = {}
  try { d = typeof r.details === 'string' ? JSON.parse(r.details) : (r.details as Record<string, unknown>) ?? {} } catch { return null }
  const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const date = ymd(d.date) ?? ymd(r.service_date instanceof Date ? r.service_date.toISOString() : r.service_date)
  if (!date) return null
  const stamp = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null)
  return {
    id: Number(r.id),
    direction: txt(d.direction),
    airline: txt(d.airline),
    flightNo: (txt(d.flight_no) ?? 'TBA').toUpperCase(),
    date,
    from: txt(d.from_airport)?.toUpperCase() ?? null,
    to: txt(d.to_airport)?.toUpperCase() ?? null,
    depTime: txt(d.dep_time),
    arrTime: txt(d.arr_time),
    pnr: txt(d.pnr),
    passengers: txt(d.passengers),
    removedAt: stamp(r.removed_at),
    updatedAt: stamp(r.updated_at),
  }
}

/**
 * The customer's own flights for a booking's orders (pass the whole chain:
 * an amendment is a new order on the same portfolio). Removed ones included,
 * flagged `removedAt`. Read-only; a missing table or an error returns [].
 */
export async function fetchOwnFlights(orderIds: number[]): Promise<B2cOwnFlight[]> {
  const ids = Array.from(new Set(orderIds.filter((n) => Number.isInteger(n) && n > 0)))
  if (!ids.length) return []
  try {
    const portfolios = await portfoliosOfOrders(ids)
    const rows = await b2cQuery<mysql.RowDataPacket>(
      `SELECT id, order_id, portfolio_id, service_date, details, removed_at, updated_at
         FROM ai_order_additional_info
        WHERE kind = 'flight'
          AND (order_id IN (${sanitizeIds(ids)})${portfolios.length ? ' OR portfolio_id IN (?)' : ''})
        ORDER BY id
        LIMIT 200`,
      portfolios.length ? [portfolios] : [],
    )
    return rows.map((r) => shapeOwnFlight(r)).filter((f): f is B2cOwnFlight => !!f)
  } catch (err) {
    console.warn('[b2c-db] own flights not read:', err instanceof Error ? err.message : err)
    return []
  }
}

/**
 * Own-flight rows touched (added, edited, removed) since `since` (SQL datetime),
 * with every order id they belong to — the sweep's work list. Read-only.
 */
export async function fetchOwnFlightChanges(since: string, limit = 200): Promise<{ id: number; orderIds: number[]; touchedAt: string }[]> {
  const rows = await b2cQuery<mysql.RowDataPacket & { id: number; order_id: number | null; portfolio_id: string | null; touched: Date | string }>(
    `SELECT a.id, a.order_id, a.portfolio_id,
            DATE_FORMAT(GREATEST(a.updated_at, COALESCE(a.removed_at, a.updated_at)), '%Y-%m-%d %H:%i:%s') AS touched
       FROM ai_order_additional_info a
      WHERE a.kind = 'flight' AND GREATEST(a.updated_at, COALESCE(a.removed_at, a.updated_at)) >= ?
      ORDER BY GREATEST(a.updated_at, COALESCE(a.removed_at, a.updated_at)), a.id
      LIMIT ${Math.max(1, Math.min(500, Math.trunc(limit)))}`,
    [since],
  )
  if (!rows.length) return []
  const pids = Array.from(new Set(rows.map((r) => String(r.portfolio_id ?? '')).filter(Boolean)))
  const byPortfolio = new Map<string, number[]>()
  if (pids.length) {
    const q = await b2cQuery<mysql.RowDataPacket & { portfolio_id: string; confirmed_order_id: number | null; paid_order_id: number | null }>(
      `SELECT portfolio_id, confirmed_order_id, paid_order_id FROM tbl_future_travel_quotation
        WHERE portfolio_id IN (?) AND (confirmed_order_id IS NOT NULL OR paid_order_id IS NOT NULL)`,
      [pids],
    )
    for (const r of q) {
      const list = byPortfolio.get(String(r.portfolio_id)) ?? []
      for (const id of [Number(r.confirmed_order_id), Number(r.paid_order_id)]) if (Number.isInteger(id) && id > 0) list.push(id)
      byPortfolio.set(String(r.portfolio_id), list)
    }
  }
  return rows.map((r) => ({
    id: Number(r.id),
    orderIds: Array.from(new Set([
      ...(r.order_id ? [Number(r.order_id)] : []),
      ...(byPortfolio.get(String(r.portfolio_id ?? '')) ?? []),
    ])),
    // The register's own datetime text, never converted — it is handed back as the next watermark.
    touchedAt: String(r.touched).slice(0, 19),
  }))
}

/**
 * The trip each order was quoted for on Travel Quote GPT, keyed by order id.
 *
 * The store only knows dates of booked lines, so a day with nothing on it —
 * a day at leisure, the departure day — never reaches `MIN/MAX(service_date)`
 * (16914 / AH519404 AMD5: quoted 01→04 Jan, store lines 01→03 Jan). The
 * quotation register keeps the whole trip. Same lookup as the ERP's
 * `B2cQuotationTripDates`, so the booking and the invoice agree:
 *
 *   order → quotation_ref by `confirmed_order_id`, else through the checkout
 *   session's cart (`travel_ai_checkout_sessions.cart_id` = version `cart_id`)
 *   → the LATEST saved version of that quotation with a trip snapshot.
 *
 * Read-only; only the start/end dates and the days array are lifted out of
 * the snapshot. Orders not placed from a quotation are simply absent. Never
 * throws — an unreadable register returns what it has (or nothing).
 */
export async function fetchQuotationTrips(orderIds: number[]): Promise<Map<number, B2cQuoteTrip>> {
  const out = new Map<number, B2cQuoteTrip>()
  if (orderIds.length === 0) return out
  try {
    const ids = sanitizeIds(orderIds)
    const refs = new Map<number, string>()
    const direct = await b2cQuery<mysql.RowDataPacket & { order_id: number; quotation_ref: string }>(
      `SELECT confirmed_order_id AS order_id, quotation_ref
         FROM tbl_future_travel_quotation
        WHERE confirmed_order_id IN (${ids})
        ORDER BY version`,
    )
    for (const r of direct) if (r.quotation_ref) refs.set(Number(r.order_id), String(r.quotation_ref))

    const missing = orderIds.filter((id) => !refs.has(id))
    if (missing.length) {
      const viaCart = await b2cQuery<mysql.RowDataPacket & { order_id: number; quotation_ref: string }>(
        `SELECT s.order_id, q.quotation_ref
           FROM travel_ai_checkout_sessions s
           JOIN tbl_future_travel_quotation q ON q.cart_id = s.cart_id
          WHERE s.order_id IN (${sanitizeIds(missing)})
          ORDER BY s.id`,
      ).catch(() => [] as (mysql.RowDataPacket & { order_id: number; quotation_ref: string })[])
      for (const r of viaCart) if (r.quotation_ref) refs.set(Number(r.order_id), String(r.quotation_ref))
    }
    if (refs.size === 0) return out

    const refList = Array.from(new Set(refs.values()))
    const rows = await b2cQuery<mysql.RowDataPacket & {
      quotation_ref: string; version: number; start_date: string | null; end_date: string | null; days: unknown; stays: unknown
      confirmed_order_id: number | null; paid_order_id: number | null
    }>(
      `SELECT quotation_ref, version, confirmed_order_id, paid_order_id,
              JSON_UNQUOTE(JSON_EXTRACT(trip_snapshot, '$.trip.start_date')) AS start_date,
              JSON_UNQUOTE(JSON_EXTRACT(trip_snapshot, '$.trip.end_date'))   AS end_date,
              JSON_EXTRACT(trip_snapshot, '$.days') AS days,
              JSON_EXTRACT(trip_snapshot, '$.stays') AS stays
         FROM tbl_future_travel_quotation
        WHERE quotation_ref IN (?) AND trip_snapshot IS NOT NULL AND JSON_VALID(trip_snapshot)
        ORDER BY version`,
      [refList],
    )
    // ORDER BY version: the last row per quotation is its latest saved version.
    const latest = new Map<string, B2cQuoteTrip>()
    // Own stays of the version confirmed / paid as each order (last one wins).
    const byOrder = new Map<number, { version: number; ownStays: B2cQuoteOwnStay[]; companyStays: B2cQuoteCompanyStay[] }>()
    const namesEver = new Map<string, Set<string>>()
    const companyEver = new Map<string, Set<string>>()
    for (const r of rows) {
      const ref = String(r.quotation_ref)
      const ownStays = parseOwnStays(r.stays)
      const companyStays = parseCompanyStays(r.stays)
      const names = namesEver.get(ref) ?? new Set<string>()
      for (const s of ownStays) names.add(s.name)
      namesEver.set(ref, names)
      const comp = companyEver.get(ref) ?? new Set<string>()
      for (const s of companyStays) comp.add(s.name)
      companyEver.set(ref, comp)
      for (const id of [Number(r.confirmed_order_id), Number(r.paid_order_id)]) {
        if (Number.isInteger(id) && id > 0) byOrder.set(id, { version: Number(r.version), ownStays, companyStays })
      }
      const start = ymd(r.start_date)
      if (!start) continue
      const end = ymd(r.end_date) ?? start
      latest.set(ref, {
        quotationRef: ref,
        version: Number(r.version),
        start,
        end: end < start ? start : end,
        days: parseTripDays(r.days),
        ownStays,
        ownStaysVersion: Number(r.version),
        ownStaysFromOrder: false,
        ownStayNamesEver: [],
        companyStays,
        companyStayNamesEver: [],
      })
    }
    refs.forEach((ref, orderId) => {
      const trip = latest.get(ref)
      if (!trip) return
      const own = byOrder.get(orderId)
      out.set(orderId, {
        ...trip,
        ownStays: own ? own.ownStays : trip.ownStays,
        ownStaysVersion: own ? own.version : trip.version,
        ownStaysFromOrder: !!own,
        ownStayNamesEver: Array.from(namesEver.get(ref) ?? []),
        companyStays: own ? own.companyStays : trip.companyStays,
        companyStayNamesEver: Array.from(companyEver.get(ref) ?? []),
      })
    })
  } catch (err) {
    console.warn('[b2c-db] quotation trips not read (store dates used):', err instanceof Error ? err.message : err)
  }
  return out
}
