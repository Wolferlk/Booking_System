import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { refsByAgentRef } from '@/lib/booking-agent-ref-search'
import { buildApiError, buildApiSuccess, getCancellationDeadline } from '@/lib/utils'
import { hasPermission, canSeeAllCountries } from '@/lib/rbac'
import { detectCountryFromBookingIdentifiers, countryScope, userCountryScope, isInCountryScope } from '@/lib/country-detection'
import { isTripState, tripStateWhere } from '@/lib/trip-state'
import { bookingListSourceWhere, flightPortalRefs, hiddenPortalRefs, renamedStoreRefs } from '@/lib/b2c-flight-portal'
import { isQuickFilter, quickFilterWhere } from '@/lib/booking-quick-filters'
import { explicitDateRange, isBookingDateFilter, periodDateRange } from '@/lib/booking-date-window'
import { fetchDetailedPnlAvailability, normaliseRef } from '@/lib/detailed-pnl'
import { b2cInvoiceAliases, fetchInvoicePaymentSummaries, type InvoicePaymentSummary } from '@/lib/accounts-invoice-db'
import { cohortBookingRefs } from '@/lib/reports/created-reconcile'
import { testBookingWhere } from '@/lib/test-bookings'
import { allSealedRefs, readAgendaSeals, type AgendaSeal } from '@/lib/agenda-confirm'
import { amendedBookings } from '@/lib/amended-bookings'
import { isAmendedFilter, type AmendedReason } from '@/lib/amended-bookings-shared'
import { EXTRA_WA_PREFIX } from '@/lib/guest-extra-numbers'
import { getVersionLinks, versionListContext } from '@/lib/b2c-version-links'
import {
  dateInTz, shiftDay, refsUpdatedBetween, refsNeedingReview,
  latestUpdatesFor, getPendingUpdates, refsWithConflicts,
} from '@/lib/as-update-log'
import type { UserRole } from '@prisma/client'
import type { OperationCountry } from '@/lib/country-detection'

export const dynamic = 'force-dynamic'

/**
 * How many bookings the Detailed P&L filter will consider in one pass. Sized
 * well above the whole book so the filter is exhaustive in practice, while
 * still bounding the query if the data ever grows past expectation.
 */
const DETAILED_PNL_SCAN_CAP = 20_000

/** `yyyy-mm-dd`, the only spelling the report cohort window is accepted in. */
const COHORT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * How long the *decorative* Detailed P&L lookup may take before the list gives
 * up on it.
 *
 * The Accounts DB opens a fresh connection per query and allows itself 15
 * seconds to do it. That ceiling is fine for a page whose whole purpose is the
 * costing sheet, and completely wrong here: this is the bookings list, the most
 * opened screen in the system, and an icon is not worth making it wait. Past
 * the budget the field comes back `null` — "unknown" — and the list says so.
 *
 * The *filter* path has no budget: there, the answer is the query, and a slow
 * truthful result beats a fast wrong one.
 */
const DETAILED_PNL_DECORATE_BUDGET_MS = 4_000

/**
 * The same budget for the invoice payment column. It reads two indexed columns
 * on `generated_invoices` for the refs on one page, so it is the cheaper of the
 * two lookups; it gets the same ceiling because it runs on the same screen and
 * the two together must not add up to a wait anyone notices.
 */
const INVOICE_PAYMENT_DECORATE_BUDGET_MS = 4_000

function withBudget<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} exceeded ${ms}ms`)), ms).unref?.(),
    ),
  ])
}

/**
 * Space-insensitive lookup for ref-type columns (isNumber, bookingRef, agentBookingId).
 * "IS 48638" and "IS48638" are treated as identical — spaces are stripped from both the
 * stored value and the search term before matching, so it works regardless of which side
 * happens to carry the space. Returns the bookingRefs of any matches.
 */
async function refsMatchingSpaceInsensitive(term: string): Promise<string[]> {
  const norm = term.replace(/\s+/g, '')
  if (!norm) return []
  // Escape LIKE wildcards so a literal % or _ in the term isn't treated as a pattern.
  const like = `%${norm.replace(/[\\%_]/g, c => `\\${c}`)}%`
  const rows = await prisma.$queryRaw<{ bookingRef: string }[]>`
    SELECT bookingRef FROM bookings
    WHERE REPLACE(isNumber, ' ', '')       LIKE ${like}
       OR REPLACE(bookingRef, ' ', '')     LIKE ${like}
       OR REPLACE(agentBookingId, ' ', '') LIKE ${like}
    LIMIT 500
  `
  // Plus the agent's own ID (NL…), kept off the booking row — see booking-agent-ref-search.ts.
  return [...rows.map(r => r.bookingRef), ...(await refsByAgentRef(term))]
}

/**
 * Guest mobile-number lookup. Numbers are stored in mixed formats
 * ("+84 912 345 678", "0912345678", "84912345678"), so both sides are reduced
 * to digits and matched on the last 9 — the national number without country
 * code or trunk 0. Searches the guest's main WhatsApp/phone, each passenger's
 * contact and the guest's extra WhatsApp numbers. Only runs when the term looks
 * like a phone number (digits and + - ( ) . spaces, at least 7 digits).
 */
function phoneSearchKey(term: string | null | undefined): string | null {
  const t = String(term ?? '').trim()
  if (!/^[\d\s+\-().]+$/.test(t)) return null
  const digits = t.replace(/\D/g, '')
  if (digits.length < 7) return null
  return digits.length > 9 ? digits.slice(-9) : digits
}

const stripPhoneSql = (col: string) =>
  `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(${col}, ''), ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', '')`

/** Agent mobile-number lookup (Booking.agentPhone / agentWhatsapp), same matching as the guest one. */
async function refsMatchingAgentPhone(term: string): Promise<string[]> {
  const key = phoneSearchKey(term)
  if (!key) return []
  const like = `%${key}%`
  const rows = await prisma.$queryRawUnsafe<{ bookingRef: string }[]>(
    `SELECT bookingRef FROM bookings
      WHERE ${stripPhoneSql('agentPhone')} LIKE ? OR ${stripPhoneSql('agentWhatsapp')} LIKE ?
      LIMIT 500`, like, like)
  return Array.from(new Set(rows.map(r => r.bookingRef)))
}

/** Which of a booking's numbers matched a deep-search phone term — the "Matched in" column. */
type PhoneHit = { side: 'guest' | 'agent'; label: string; number: string }
function phoneHitsFor(
  b: { contactWhatsapp?: string | null; contactPhone?: string | null; agentPhone?: string | null; agentWhatsapp?: string | null
       passengers?: { name?: string | null; contact?: string | null }[] },
  key: string,
  extras: string[],
): PhoneHit[] {
  const hit = (v: string | null | undefined) => !!v && v.replace(/\D/g, '').includes(key)
  const out: PhoneHit[] = []
  if (hit(b.contactWhatsapp)) out.push({ side: 'guest', label: 'Guest WhatsApp', number: b.contactWhatsapp! })
  if (hit(b.contactPhone) && b.contactPhone !== b.contactWhatsapp) out.push({ side: 'guest', label: 'Guest phone', number: b.contactPhone! })
  for (const p of b.passengers ?? []) if (hit(p.contact)) out.push({ side: 'guest', label: p.name ? `Pax ${p.name}` : 'Passenger', number: p.contact! })
  for (const n of extras) if (hit(n)) out.push({ side: 'guest', label: 'Guest extra no.', number: n })
  if (hit(b.agentWhatsapp)) out.push({ side: 'agent', label: 'Agent WhatsApp', number: b.agentWhatsapp! })
  if (hit(b.agentPhone) && b.agentPhone !== b.agentWhatsapp) out.push({ side: 'agent', label: 'Agent phone', number: b.agentPhone! })
  return out
}

async function refsMatchingPhone(term: string): Promise<string[]> {
  const key = phoneSearchKey(term)
  if (!key) return []
  const like = `%${key}%`
  const strip = stripPhoneSql
  const [onBooking, onPassenger, extras] = await Promise.all([
    prisma.$queryRawUnsafe<{ bookingRef: string }[]>(
      `SELECT bookingRef FROM bookings
        WHERE ${strip('contactWhatsapp')} LIKE ? OR ${strip('contactPhone')} LIKE ?
        LIMIT 200`, like, like),
    prisma.$queryRawUnsafe<{ bookingRef: string }[]>(
      `SELECT b.bookingRef FROM passengers p JOIN bookings b ON b.id = p.bookingId
        WHERE ${strip('p.contact')} LIKE ?
        LIMIT 200`, like),
    // Extra numbers are stored as plain international digits inside a JSON value.
    prisma.systemSetting.findMany({
      where: { key: { startsWith: EXTRA_WA_PREFIX }, value: { contains: key } },
      select: { key: true },
      take: 200,
    }).catch(() => []),
  ])
  return Array.from(new Set([
    ...onBooking.map(r => r.bookingRef),
    ...onPassenger.map(r => r.bookingRef),
    ...extras.map(r => r.key.slice(EXTRA_WA_PREFIX.length)),
  ]))
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const { searchParams } = req.nextUrl
  const status = searchParams.get('status')
  const search = searchParams.get('search')
  const refSearch = searchParams.get('refSearch')           // IS number / VN ref / agent ID
  const contentSearch = searchParams.get('contentSearch')   // deep search in agenda/booking details
  const dateFrom = searchParams.get('dateFrom')     // range start (column chosen by dateField)
  const dateTo   = searchParams.get('dateTo')       // range end   (column chosen by dateField)
  const page  = parseInt(searchParams.get('page')  ?? '1')
  const limit = Math.min(parseInt(searchParams.get('limit') ?? '50'), 200)
  const dateFilter = searchParams.get('dateFilter') ?? ''
  // Sales channel filter: B2B (agent bookings), B2C (customer store orders) or
  // B2C_PORTAL (flights agents bought on the store's flight portal).
  const source = searchParams.get('source')
  // Which date column the period pills AND the explicit range apply to (arrival vs created)
  const dateField = searchParams.get('dateField') === 'createdAt' ? 'createdAt' : 'arrivalDate'
  const rawSortBy = searchParams.get('sortBy') ?? 'arrivalDate'
  const sortDir = searchParams.get('sortDir') === 'asc' ? ('asc' as const) : ('desc' as const)

  const ALLOWED_SORT = ['arrivalDate', 'departureDate', 'createdAt', 'updatedAt'] as const
  type SortField = typeof ALLOWED_SORT[number]
  const sortBy: SortField = (ALLOWED_SORT as readonly string[]).includes(rawSortBy)
    ? (rawSortBy as SortField)
    : 'arrivalDate'

  const role = session.user.role as UserRole
  const userCountry = (session.user as any).country as string | undefined
  const userCountries = (session.user as any).countries as string[] | undefined
  const countryOverride = searchParams.get('country')

  const andClauses: Record<string, unknown>[] = []

  if (role === 'CLIENT') {
    andClauses.push({ clientUserId: session.user.id })
  } else if (!canSeeAllCountries(role, userCountry as any)) {
    // Country-scoped users (including multi-country) only see their assigned scope.
    const scope = userCountryScope(userCountry, userCountries)
    if (scope) andClauses.push({ operationCountry: { in: scope } })
  } else if (countryOverride && countryOverride !== 'ALL') {
    // Admin explicit filter: SINGAPORE / MALAYSIA stay EXACT so each shows on its own;
    // only the legacy combined value expands to the whole SG/MY group.
    if (countryOverride === 'SINGAPORE_MALAYSIA') {
      andClauses.push({ operationCountry: { in: countryScope(countryOverride)! } })
    } else {
      andClauses.push({ operationCountry: countryOverride })
    }
  }

  // Who-may-see-what only (client / country scope) — the "out of" figure the
  // result bar measures the filtered count against.
  const scopeClauses = [...andClauses]

  const sourceClause = await bookingListSourceWhere(source)
  if (sourceClause) andClauses.push(sourceClause)

  // Agent filter — repeatable (?agent=A&agent=B). Exact name; MySQL collation
  // makes it case-insensitive, so "30 Sundays" and "30 SUNDAYS" are one agent.
  const agents = searchParams.getAll('agent').map(a => a.trim()).filter(Boolean)
  if (agents.length) andClauses.push({ agent: { in: agents } })

  // The status param accepts the two derived post-travel states alongside real
  // BookingStatus values — they are split out and translated into date/feedback
  // conditions, since they exist nowhere in the status column.
  const requestedStates = status ? status.split(',').filter(Boolean) : []
  const tripStates = requestedStates.filter(isTripState)
  const statuses = requestedStates.filter(s => !isTripState(s))

  if (tripStates.length > 0) {
    const now = new Date()
    const fragments = tripStates.map(s => tripStateWhere(s, now))
    andClauses.push(fragments.length === 1 ? fragments[0] : { OR: fragments })
  }

  if (statuses.length > 0) {
    andClauses.push(statuses.length === 1 ? { status: statuses[0] } : { status: { in: statuses } })
  }

  // Cancelled bookings are kept out of every list by default. Only the full
  // bookings list (which asks for them explicitly, and shades them red) and an
  // explicit status=CANCELLED filter bring them back.
  const includeCancelled = searchParams.get('includeCancelled') === '1'
  if (!includeCancelled && !statuses.includes('CANCELLED')) {
    andClauses.push({ status: { not: 'CANCELLED' } })
  }

  /**
   * Aahaas B2C store versions (b2c-version-links). A booking replaced by a newer
   * version is hidden from the list unless it is searched for — and searching
   * any order of a chain brings back every booking of it, so "15726" shows the
   * replaced booking AND the active 15833 beside it. `showReplaced=1` lists them all.
   */
  const versionCtx = await versionListContext(search || refSearch).catch(() => ({ supersededRefs: [] as string[], chainRefsForSearch: [] as string[] }))
  const showReplaced = searchParams.get('showReplaced') === '1'
  if (!search && !refSearch && !showReplaced && versionCtx.supersededRefs.length > 0) {
    andClauses.push({ bookingRef: { notIn: versionCtx.supersededRefs } })
  }

  if (search) {
    const [refMatches, phoneMatches] = await Promise.all([
      refsMatchingSpaceInsensitive(search),
      refsMatchingPhone(search).catch(() => [] as string[]),
    ])
    andClauses.push({
      OR: [
        ...(phoneMatches.length ? [{ bookingRef: { in: phoneMatches } }] : []),
        { bookingRef:     { contains: search } },
        { agent:          { contains: search } },
        { fileHandler:    { contains: search } },
        { isNumber:       { contains: search } },
        { agentBookingId: { contains: search } },
        { passengers: { some: { name: { contains: search } } } },
        ...(refMatches.length ? [{ bookingRef: { in: refMatches } }] : []),
        ...(versionCtx.chainRefsForSearch.length ? [{ bookingRef: { in: versionCtx.chainRefsForSearch } }] : []),
      ],
    })
  }

  // Deep content search — searches inside flights, hotels, itinerary, agenda items
  // A phone-like term also finds guest and/or agent mobile numbers (phoneSide=guest|agent narrows it).
  const deepPhoneKey = contentSearch ? phoneSearchKey(contentSearch) : null
  const phoneSideRaw = searchParams.get('phoneSide')
  const phoneSide: 'guest' | 'agent' | null = phoneSideRaw === 'guest' || phoneSideRaw === 'agent' ? phoneSideRaw : null
  if (contentSearch && deepPhoneKey && phoneSide) {
    // Side picked: only that side's numbers count — no text matching.
    const refs = await (phoneSide === 'guest' ? refsMatchingPhone(contentSearch) : refsMatchingAgentPhone(contentSearch))
      .catch(() => [] as string[])
    andClauses.push({ bookingRef: { in: refs } })
  } else if (contentSearch) {
    const [refMatches, guestPhoneRefs, agentPhoneRefs] = await Promise.all([
      refsMatchingSpaceInsensitive(contentSearch),
      deepPhoneKey ? refsMatchingPhone(contentSearch).catch(() => [] as string[]) : Promise.resolve([] as string[]),
      deepPhoneKey ? refsMatchingAgentPhone(contentSearch).catch(() => [] as string[]) : Promise.resolve([] as string[]),
    ])
    const phoneRefs = Array.from(new Set([...guestPhoneRefs, ...agentPhoneRefs]))
    andClauses.push({
      OR: [
        ...(phoneRefs.length ? [{ bookingRef: { in: phoneRefs } }] : []),
        ...(refMatches.length ? [{ bookingRef: { in: refMatches } }] : []),
        { bookingRef:     { contains: contentSearch } },
        { agent:          { contains: contentSearch } },
        { isNumber:       { contains: contentSearch } },
        { agentBookingId: { contains: contentSearch } },
        { passengers:     { some: { name: { contains: contentSearch } } } },
        { flights:        { some: { OR: [
          { flightNo: { contains: contentSearch } },
          { airline:  { contains: contentSearch } },
          { fromApt:  { contains: contentSearch } },
          { toApt:    { contains: contentSearch } },
        ] } } },
        { accommodations: { some: { OR: [
          { hotel: { contains: contentSearch } },
          { city:  { contains: contentSearch } },
        ] } } },
        { itineraryItems: { some: { OR: [
          { title:       { contains: contentSearch } },
          { description: { contains: contentSearch } },
        ] } } },
        { tourAgenda: { is: { items: { some: { OR: [
          { location:  { contains: contentSearch } },
          { fromPoint: { contains: contentSearch } },
          { toPoint:   { contains: contentSearch } },
          { details:   { contains: contentSearch } },
        ] } } } } },
      ],
    })
  }

  // Ref / IS number / agent ID dedicated search
  if (refSearch) {
    const refMatches = await refsMatchingSpaceInsensitive(refSearch)
    andClauses.push({
      OR: [
        { bookingRef:     { contains: refSearch } },
        { isNumber:       { contains: refSearch } },
        { agentBookingId: { contains: refSearch } },
        ...(refMatches.length ? [{ bookingRef: { in: refMatches } }] : []),
        ...(versionCtx.chainRefsForSearch.length ? [{ bookingRef: { in: versionCtx.chainRefsForSearch } }] : []),
      ],
    })
  }

  // Explicit date range on the chosen date column (arrivalDate or createdAt).
  // Created dates are bounded on operations-timezone days so this list counts
  // the same bookings the daily report does — see `booking-date-window.ts`.
  if (dateFrom || dateTo) {
    const range = explicitDateRange(dateField, dateFrom, dateTo)
    if (range) andClauses.push({ [dateField]: range })
  }

  // Date period filter applied to the chosen date column (arrivalDate or createdAt)
  if (dateFilter && isBookingDateFilter(dateFilter)) {
    andClauses.push({ [dateField]: periodDateRange(dateField, dateFilter) })
  }

  // Operational quick filter (on ground / arriving today / …) from the stat cards.
  const quick = searchParams.get('quick')
  if (quick && isQuickFilter(quick)) {
    andClauses.push(quickFilterWhere(quick) as Record<string, unknown>)
  }

  // Hotel Only — accommodation-only bookings. See `src/lib/hotel-only.ts`.
  const hotelOnlyParam = searchParams.get('hotelOnly')
  if (hotelOnlyParam === '1') andClauses.push({ hotelOnly: true })
  else if (hotelOnlyParam === '0') andClauses.push({ hotelOnly: false })

  // Flight Only — air-tickets-only bookings. See `src/lib/flight-only.ts`.
  const flightOnlyParam = searchParams.get('flightOnly')
  if (flightOnlyParam === '1') andClauses.push({ flightOnly: true })
  else if (flightOnlyParam === '0') andClauses.push({ flightOnly: false })

  // Activity Only — activities, no hotels or flights. See `src/lib/activity-only.ts`.
  const activityOnlyParam = searchParams.get('activityOnly')
  if (activityOnlyParam === '1') andClauses.push({ activityOnly: true })
  else if (activityOnlyParam === '0') andClauses.push({ activityOnly: false })

  /**
   * Detailed P&L filter — "only bookings that have a costing sheet".
   *
   * The sheets live in the Accounts database, keyed by IS number, so this
   * cannot be a column on the Prisma query. It is resolved in three steps, and
   * only when the switch is actually on:
   *
   *   1. run the filter set so far, selecting nothing but the identifiers;
   *   2. ask the Accounts DB which of those identifiers have a stored payload;
   *   3. narrow the real (paginated) query to the refs that matched.
   *
   * Done before pagination on purpose — filtering the returned page instead
   * would give short pages and a total that disagreed with them.
   *
   * `DETAILED_PNL_SCAN_CAP` bounds step 1. It is far above the whole book, so
   * in practice every booking is considered; if a deployment ever exceeded it
   * the response says so rather than quietly filtering a subset.
   */
  const detailedPnlParam = searchParams.get('detailedPnl')
  const wantsDetailedPnl = detailedPnlParam === '1' || detailedPnlParam === '0'
  let detailedPnlTruncated = false

  if (wantsDetailedPnl) {
    const scope: Record<string, unknown> = andClauses.length > 0 ? { AND: [...andClauses] } : {}
    const candidates = await prisma.booking.findMany({
      where: scope,
      select: { bookingRef: true, isNumber: true },
      take: DETAILED_PNL_SCAN_CAP + 1,
    })
    detailedPnlTruncated = candidates.length > DETAILED_PNL_SCAN_CAP
    const scanned = detailedPnlTruncated ? candidates.slice(0, DETAILED_PNL_SCAN_CAP) : candidates

    let available = new Set<string>()
    try {
      available = await fetchDetailedPnlAvailability(
        scanned.flatMap(c => [c.isNumber, c.bookingRef].filter((v): v is string => !!v)),
      )
    } catch (err) {
      // The Accounts DB being down is a connectivity problem, not an answer.
      // Saying "no booking has a P&L" would be a confident lie.
      console.error('[bookings] Detailed P&L availability lookup failed:', err)
      return buildApiError('Could not reach the Accounts database to check Detailed P&L availability', 503)
    }

    const has = (c: { bookingRef: string; isNumber: string | null }) =>
      available.has(normaliseRef(c.isNumber)) || available.has(normaliseRef(c.bookingRef))
    const wanted = detailedPnlParam === '1'
    const refs = scanned.filter(c => has(c) === wanted).map(c => c.bookingRef)

    // An empty list must still filter — `{ in: [] }` matches nothing, which is
    // the correct answer, where omitting the clause would show everything.
    andClauses.push({ bookingRef: { in: refs } })
  }

  /**
   * Report cohort filter — "show me the bookings behind the daily report's
   * figure", asked for from the count-check panel on the bookings list.
   *
   * It is not a date range on this database: the window belongs to the accounts
   * ledger, and the population is the confirmations AppleSystem raised inside
   * it, wherever their `createdAt` happens to fall. So it resolves upstream to
   * a ref set and narrows on that — the same shape as the Detailed P&L filter
   * above, and for the same reason.
   *
   * The whole point of the filter is to show rows the window's own date filter
   * would exclude, so a caller that sets it must not also send a created-date
   * filter; the list clears one when it applies the other.
   */
  const cohortFrom = searchParams.get('cohortFrom')
  const cohortTo   = searchParams.get('cohortTo')

  if (cohortFrom || cohortTo) {
    if (session.user.role === 'CLIENT') return buildApiError('Forbidden', 403)
    if (!cohortFrom || !cohortTo || !COHORT_DATE_RE.test(cohortFrom) || !COHORT_DATE_RE.test(cohortTo)) {
      return buildApiError('The report cohort needs a from and to date (yyyy-mm-dd)', 400)
    }
    const [cFrom, cTo] = cohortFrom <= cohortTo ? [cohortFrom, cohortTo] : [cohortTo, cohortFrom]

    let cohort
    try {
      cohort = await cohortBookingRefs(cFrom, cTo)
    } catch (err) {
      console.error('[bookings] Report cohort lookup failed:', err)
      return buildApiError('Could not reach the Accounts ledger to open the daily report’s bookings', 503)
    }
    // An unreadable ledger is not "the report had no bookings". Filtering to
    // nothing would say exactly that, so it declines instead.
    if (!cohort.available) {
      return buildApiError(cohort.error ?? 'The Accounts ledger could not be read, so the daily report’s bookings cannot be listed', 503)
    }
    andClauses.push({ bookingRef: { in: cohort.refs } })
  }

  /**
   * "Updated from AppleSystem" filter — bookings whose content was refreshed
   * from the API (daily upcoming check, pre-arrival, parity check or manual
   * Fetch Data from API) on the given day(s), or that are waiting for a person
   * to review an update. Resolved from the update log (`as-update-log.ts`) to a
   * ref set, the same shape as the Detailed P&L filter. Read-only.
   *
   *   asUpdated=today | yesterday | 7d | review
   */
  const asUpdated = searchParams.get('asUpdated')
  if (asUpdated === 'today' || asUpdated === 'yesterday' || asUpdated === '7d' || asUpdated === 'review') {
    if (session.user.role === 'CLIENT') return buildApiError('Forbidden', 403)
    let refs: string[]
    try {
      if (asUpdated === 'review') {
        refs = await refsNeedingReview()
      } else {
        const today = dateInTz()
        const [from, to] =
          asUpdated === 'today' ? [today, today]
            : asUpdated === '7d' ? [shiftDay(today, -6), today]
            : [shiftDay(today, -1), shiftDay(today, -1)]
        refs = await refsUpdatedBetween(from, to)
      }
    } catch (err) {
      console.error('[bookings] AS update log lookup failed:', err)
      return buildApiError('Could not read the AppleSystem update log', 503)
    }
    // An empty list must still filter — `{ in: [] }` correctly matches nothing.
    andClauses.push({ bookingRef: { in: refs } })
  }

  /**
   * Agenda confirmed — the TE "slide to confirm" seal (agenda-confirm.ts).
   *   agendaConfirm=confirmed | pending (has an agenda, not sealed) | none (no agenda yet)
   * Resolved to a ref set from the seal rows. A failed read is an error, never
   * a silently unfiltered list.
   */
  const agendaConfirm = searchParams.get('agendaConfirm')
  if (agendaConfirm === 'confirmed' || agendaConfirm === 'pending' || agendaConfirm === 'none') {
    if (session.user.role === 'CLIENT') return buildApiError('Forbidden', 403)
    if (agendaConfirm === 'none') {
      andClauses.push({ tourAgenda: { is: null } })
    } else {
      let sealed: string[]
      try {
        sealed = await allSealedRefs()
      } catch (err) {
        console.error('[bookings] agenda seal lookup failed:', err)
        return buildApiError('Could not read agenda confirmations', 503)
      }
      if (agendaConfirm === 'confirmed') {
        andClauses.push({ bookingRef: { in: sealed } })
      } else {
        andClauses.push({ tourAgenda: { isNot: null } })
        if (sealed.length) andClauses.push({ bookingRef: { notIn: sealed } })
      }
    }
  }

  /**
   * Amended — Apple System, Aahaas order, waiting to apply, or changed after the
   * agenda was confirmed (amended-bookings.ts). A failed read is an error, never
   * an unfiltered list.
   */
  const amended = searchParams.get('amended')
  let amendedByRef = new Map<string, AmendedReason[]>()
  if (isAmendedFilter(amended)) {
    if (role === 'CLIENT') return buildApiError('Forbidden', 403)
    try {
      amendedByRef = await amendedBookings(amended)
    } catch (err) {
      console.error('[bookings] amended lookup failed:', err)
      return buildApiError('Could not read which bookings were amended', 503)
    }
    andClauses.push({ bookingRef: { in: Array.from(amendedByRef.keys()) } })
  }

  // Flight-portal orders ("B2B Agent Portal") — left out when the page asks
  // (`hidePortal=1`). How many that hid is returned as `portalHidden`.
  const scopeBeforePortal = [...andClauses]
  const portalHiddenRefs = await hiddenPortalRefs(searchParams)
  if (portalHiddenRefs.length) andClauses.push({ bookingRef: { notIn: portalHiddenRefs } })

  /**
   * Test bookings — marked on the shared register (src/lib/test-bookings.ts)
   * — are kept out of the list and every count by default. `tests=only` lists
   * just them (the "Test bookings" chip), `tests=include` shows everything.
   * How many the current filters hid is returned as `testHidden`, so the list
   * can say so rather than leave a booking to vanish without a word.
   */
  const testsParam = searchParams.get('tests')
  const testMode = testsParam === 'only' || testsParam === 'include' ? testsParam : 'exclude'
  const scopeBeforeTests: Record<string, unknown> = andClauses.length > 0 ? { AND: [...andClauses] } : {}
  const tests = await testBookingWhere(testMode)
  if (tests.clause) andClauses.push(tests.clause)

  const where: Record<string, unknown> = andClauses.length > 0 ? { AND: andClauses } : {}

  const baseInclude = {
    createdBy: { select: { id: true, name: true, role: true } },
    _count: { select: { changeRequests: true } },
    pnl: { select: { id: true } },
    // Drives the post-travel status badge ("Trip Completed" vs "…Pending Customer Review")
    guestFeedback: { select: { submittedAt: true } },
  }

  // When deep-searching, pull back extra context fields so the UI can show snippets
  const include = contentSearch ? {
    ...baseInclude,
    passengers:      { select: { name: true, isLead: true, contact: true } },
    flights:         { select: { flightNo: true, airline: true, fromApt: true, toApt: true } },
    accommodations:  { select: { hotel: true, city: true } },
    itineraryItems:  { select: { title: true, description: true } },
    tourAgenda: {
      select: {
        id: true,
        items: { select: { location: true, fromPoint: true, toPoint: true, details: true } },
      },
    },
  } : {
    ...baseInclude,
    passengers:  { where: { isLead: true }, take: 1 },
    tourAgenda:  { select: { id: true } },
  }

  const [total, bookings, testHidden, portalHidden] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({
      where,
      orderBy: { [sortBy]: sortDir },
      skip: (page - 1) * limit,
      take: limit,
      include,
    }),
    // Test bookings the current filters would otherwise have listed.
    tests.refs.length
      ? prisma.booking.count({ where: { AND: [scopeBeforeTests, { bookingRef: { in: tests.refs } }] } })
      : Promise.resolve(0),
    // Flight-portal orders the current filters would otherwise have listed.
    portalHiddenRefs.length
      ? prisma.booking.count({
          where: { AND: [...scopeBeforePortal, ...(tests.clause ? [tests.clause] : []), { bookingRef: { in: portalHiddenRefs } }] },
        })
      : Promise.resolve(0),
  ])

  /**
   * What the filters matched, broken down — the list's result bar. Opt-in
   * (`breakdown=1`) so other callers of this route pay nothing for it. The
   * "out of" total is the user's whole visible book under the same default
   * hiding as the unfiltered list (replaced store versions, test files), with
   * cancelled files counted because this list shows them. Decorative: a failed
   * read returns null and the bar falls back to the plain count.
   */
  const breakdownPromise = searchParams.get('breakdown') === '1'
    ? withBudget((async () => {
        const baseAnd: Record<string, unknown>[] = [...scopeClauses]
        if (versionCtx.supersededRefs.length > 0) baseAnd.push({ bookingRef: { notIn: versionCtx.supersededRefs } })
        if (testMode === 'exclude' && tests.clause) baseAnd.push(tests.clause)
        if (portalHiddenRefs.length) baseAnd.push({ bookingRef: { notIn: portalHiddenRefs } })
        const [scopeTotal, byStatus, byCountry, b2c, b2cPortal, hotelOnly, flightOnly, activityOnly] = await Promise.all([
          prisma.booking.count({ where: baseAnd.length ? { AND: baseAnd } : {} }),
          prisma.booking.groupBy({ by: ['status'], where: where as never, _count: { _all: true } }),
          prisma.booking.groupBy({ by: ['operationCountry'], where: where as never, _count: { _all: true } }),
          bookingListSourceWhere('B2C').then(c => prisma.booking.count({ where: { AND: [where, c!] } })),
          bookingListSourceWhere('B2C_PORTAL').then(c => prisma.booking.count({ where: { AND: [where, c!] } })),
          prisma.booking.count({ where: { AND: [where, { hotelOnly: true }] } }),
          prisma.booking.count({ where: { AND: [where, { flightOnly: true }] } }),
          prisma.booking.count({ where: { AND: [where, { activityOnly: true }] } }),
        ])
        return {
          scopeTotal,
          byStatus: byStatus.map(g => ({ key: g.status as string, count: g._count._all })),
          byCountry: byCountry.map(g => ({ key: (g.operationCountry as string | null) ?? 'UNASSIGNED', count: g._count._all })),
          b2c,
          b2cPortal,
          b2b: total - b2c - b2cPortal,
          hotelOnly,
          flightOnly,
          activityOnly,
        }
      })(), 4_000, 'Filter breakdown').catch(err => {
        console.error('[bookings] filter breakdown skipped (non-fatal):', err)
        return null
      })
    : Promise.resolve(undefined)

  /**
   * Decorate the page with Detailed P&L availability, so the list can show the
   * icon without the browser making a second round trip per page.
   *
   * One bounded query against the Accounts DB for the refs actually on screen.
   * If that database is unreachable the field comes back `null` — "we could not
   * check" — which the list renders as no icon rather than as a definite "no".
   *
   * The invoice payment decoration alongside it works to the same contract, and
   * the two run concurrently: they are separate connections to the same
   * database, and running them in series would spend both budgets one after the
   * other on the most-opened screen in the system. An unpaid badge is an
   * instruction to chase a client for money, so it too must never be the shape
   * a timeout takes — a failed lookup is `null`, "we could not check".
   */
  const settled = <T,>(work: Promise<T>, ms: number, label: string): Promise<T | null> =>
    withBudget(work, ms, label).catch(err => {
      console.error(`[bookings] ${label} skipped (non-fatal):`, err)
      return null
    })

  // B2C version links are read first (one exact-key read): an amended Aahaas
  // order is invoiced on its chain's AHS number, so the invoice lookup needs them.
  const versionLinksPromise = getVersionLinks(bookings.map(b => b.bookingRef)).catch(() => new Map())

  const [pnlAvailable, invoiceSummaries] = await Promise.all([
    settled(
      fetchDetailedPnlAvailability(
        bookings.flatMap(b => [b.isNumber, b.bookingRef].filter((v): v is string => !!v)),
      ),
      DETAILED_PNL_DECORATE_BUDGET_MS,
      'Detailed P&L availability lookup',
    ),
    settled(
      versionLinksPromise.then(links => fetchInvoicePaymentSummaries(bookings.map(b => ({
        reference: b.bookingRef,
        isNumber: b.isNumber,
        controlNumber: b.cntlNumber,
        aliases: b2cInvoiceAliases(b.bookingRef, links.get(b.bookingRef)?.chainId),
      })))),
      INVOICE_PAYMENT_DECORATE_BUDGET_MS,
      'Invoice payment lookup',
    ),
  ])

  const [versionLinks, breakdown] = await Promise.all([
    versionLinksPromise,
    breakdownPromise,
  ])

  // "Updated from AS" badges for the rows on this page — exact-key reads,
  // bounded by the page size. Decorative: a failed lookup shows no badge.
  const pageRefs = bookings.map(b => b.bookingRef)
  const [asUpdates, asPending, asConflicts] = session.user.role === 'CLIENT'
    ? [new Map(), new Map(), new Set<string>()]
    : await Promise.all([
        latestUpdatesFor(pageRefs, 7).catch(() => new Map()),
        getPendingUpdates(pageRefs).catch(() => new Map()),
        refsWithConflicts(pageRefs).catch(() => new Set<string>()),
      ])
  // Agenda confirmation (TE seal) for the rows on this page — one exact-key read.
  const agendaSeals = session.user.role === 'CLIENT'
    ? new Map<string, AgendaSeal>()
    : await readAgendaSeals(pageRefs)
  // Which rows are flight-portal orders, so they are not badged as customer B2C.
  const portalRefs = new Set(await flightPortalRefs())
  // Store orders whose agent now holds the agency's name: still badged B2C.
  const renamedRefs = new Set(await renamedStoreRefs())
  const today = dateInTz()
  const yesterday = shiftDay(today, -1)

  // Deep search by mobile number: which guest/agent number matched, per row.
  const extraByRef = new Map<string, string[]>()
  if (deepPhoneKey && pageRefs.length) {
    const rows = await prisma.systemSetting.findMany({
      where: { key: { in: pageRefs.map(r => EXTRA_WA_PREFIX + r.trim().toUpperCase()) }, value: { contains: deepPhoneKey } },
      select: { key: true, value: true },
    }).catch(() => [])
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.value) as { numbers?: { phone?: string }[] }
        extraByRef.set(r.key.slice(EXTRA_WA_PREFIX.length), (parsed.numbers ?? []).map(n => String(n.phone ?? '')).filter(Boolean))
      } catch { /* unreadable row: no extra-number hit */ }
    }
  }

  const decorated = bookings.map(b => {
    const l = versionLinks.get(b.bookingRef)
    return {
    ...b,
    ...(deepPhoneKey && {
      phoneHits: phoneHitsFor(b as Parameters<typeof phoneHitsFor>[0], deepPhoneKey, extraByRef.get(b.bookingRef.trim().toUpperCase()) ?? [])
        .filter(h => !phoneSide || h.side === phoneSide),
    }),
    /** An agent's flight from the store's flight portal, not a customer order. */
    flightPortal: portalRefs.has(b.bookingRef),
    /** An Aahaas order whose agent was changed to the agency's name. */
    storeOrderRenamed: renamedRefs.has(b.bookingRef),
    /** Aahaas B2C store version: replaced → points at the active booking. */
    versionLink: l
      ? {
          state: l.state,
          version: l.version,
          total: l.versions.length,
          activeRef: l.activeRef,
          /** The amended order, when it is not the number this booking is filed under. */
          amendedOrderId: l.state === 'active' && l.liveOrderId && String(l.liveOrderId) !== b.bookingRef ? l.liveOrderId : null,
          /** Amended in place: the live version is a later version of this same order number. */
          amendedSameOrder: l.state === 'active' && String(l.liveOrderId) === b.bookingRef
            && l.versions.some((v: { live: boolean; sameOrder?: boolean; version: number }) => v.live && v.sameOrder && v.version > 1),
          quotationNo: l.versions.find((v: { live: boolean }) => v.live)?.quotationNo ?? null,
          replacedRefs: l.versions.filter((v: { ref: string | null }) => v.ref && v.ref !== l.activeRef).map((v: { ref: string | null }) => v.ref),
        }
      : null,
    hasDetailedPnl: pnlAvailable
      ? pnlAvailable.has(normaliseRef(b.isNumber)) || pnlAvailable.has(normaliseRef(b.bookingRef))
      : null,
    invoicePayment: invoiceSummaries?.get(b.bookingRef) ?? null,
    /** TE agenda seal: confirmed (by/at), or released (who unlocked it), or null = never confirmed. */
    agendaConfirm: (() => {
      const seal = agendaSeals.get(b.bookingRef.trim().toUpperCase())
      if (!seal) return null
      if (seal.sealed) return { sealed: true, by: seal.by?.name ?? null, at: seal.at }
      const last = [...seal.history].reverse().find(h => h.action === 'released')
      return { sealed: false, by: last?.by?.name ?? null, at: last?.at ?? null }
    })(),
    /** Why the row is on the Amended list (only while that filter is on). */
    amended: amendedByRef.get(b.bookingRef.trim().toUpperCase()) ?? null,
    /** Latest refresh from AppleSystem in the last 7 days, and anything waiting for review. */
    asUpdate: (() => {
      const u = asUpdates.get(b.bookingRef)
      const p = asPending.get(b.bookingRef)
      const conflict = asConflicts.has(b.bookingRef)
      if (!u && !p && !conflict) return null
      return {
        ...(u && {
          date: u.date,
          when: u.date === today ? 'today' : u.date === yesterday ? 'yesterday' : 'earlier',
          at: u.at,
          by: u.by,
          mode: u.mode,
          changed: u.changed,
        }),
        ...(p && { pendingReason: p.reason, pendingChanged: p.changed, pendingNotes: p.notes ?? [] }),
        ...(conflict && { conflict: true }),
      }
    })(),
  }
  })

  return buildApiSuccess({
    bookings: decorated,
    total,
    page,
    limit,
    /** False when the Accounts DB could not be read; the icons are absent, not negative. */
    detailedPnlChecked: pnlAvailable !== null,
    /** True when the Detailed P&L filter could not consider the whole book. */
    detailedPnlTruncated,
    /** False when the invoice ledger could not be read; the cells say "unknown". */
    invoicePaymentChecked: invoiceSummaries !== null,
    /** Test bookings matching these filters (hidden unless tests=only/include). */
    testHidden,
    testMode,
    /** Flight-portal orders matching these filters, left out by `hidePortal=1`. */
    portalHidden,
    /** False when the test register could not be read just now. */
    testChecked: tests.checked,
    /** Only with `breakdown=1`; null when it could not be counted in time. */
    ...(breakdown !== undefined && { breakdown }),
  })
}

export async function POST(req: NextRequest) {
  try {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (role === 'CLIENT' || !hasPermission(role, 'booking:create')) {
    return buildApiError('Forbidden', 403)
  }

  const body = await req.json()

  const {
    bookingRef,
    isNumber,
    agentBookingId,
    cntlNumber,
    agent,
    fileHandler,
    arrivalDate,
    departureDate,
    paxAdults,
    paxChildren,
    quotedTotal,
    currency = 'USD',
    terms,
    exclusions,
    policyNotes,
    amendmentNote,
    // Additional TC sections
    valueAddedServices,
    packageIncludes,
    packageExcludes,
    importantNotes,
    tips,
    otherNote,
    clientRequest,
    // Country explicitly selected by user (overrides ref-based detection)
    operationCountry: bodyCountry,
    // Contact details (extracted by AI or entered manually)
    agentEmail,
    agentPhone,
    agentWhatsapp,
    agentCountry,
    contactEmail,
    contactPhone,
    contactWhatsapp,
    contactCountry,
    passengers = [],
    flights = [],
    accommodations = [],
    itineraryItems = [],
    emergencyContacts = [],
  } = body

  if (!bookingRef || !arrivalDate || !departureDate) {
    return buildApiError('bookingRef, arrivalDate, and departureDate are required')
  }

  // Check uniqueness
  const existing = await prisma.booking.findUnique({ where: { bookingRef } })
  if (existing) return buildApiError(`Booking ref ${bookingRef} already exists`)

  // Country resolution: IS number prefix → explicit body value → ref prefix → session country.
  // The IS number is the country-bearing identifier when it is available.
  const VALID_COUNTRIES: OperationCountry[] = ['VIETNAM', 'SRILANKA', 'SINGAPORE_MALAYSIA', 'SINGAPORE', 'MALAYSIA']
  const validatedBodyCountry = VALID_COUNTRIES.includes(bodyCountry as OperationCountry)
    ? (bodyCountry as OperationCountry)
    : null
  const detectedCountry = detectCountryFromBookingIdentifiers(bookingRef, isNumber)
  const sessionCountry = session.user.country as OperationCountry | undefined
  const operationCountry =
    detectedCountry ??
    validatedBodyCountry ??
    (sessionCountry && sessionCountry !== 'ALL' ? sessionCountry : null)
  if (!operationCountry) {
    return buildApiError('Please select a destination country before creating the booking')
  }
  if (sessionCountry && sessionCountry !== 'ALL' && !isInCountryScope(operationCountry, sessionCountry)) {
    return buildApiError('Forbidden — booking country must match your assigned country', 403)
  }

  const cancellationDeadline = getCancellationDeadline(arrivalDate)

  // Auto-populate isNumber from bookingRef if it matches IS/VN/SG/MY pattern
  const IS_NUMBER_RE = /^(IS|VN|SG|MY)\d+/i
  const resolvedIsNumber = body.isNumber?.trim() || (IS_NUMBER_RE.test(bookingRef) ? bookingRef : null)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const booking = await (prisma.booking.create as any)({
    data: {
      bookingRef,
      agentBookingId,
      isNumber: resolvedIsNumber || null,
      cntlNumber: cntlNumber || null,
      agent,
      fileHandler,
      arrivalDate: new Date(arrivalDate),
      departureDate: new Date(departureDate),
      paxAdults: Number(paxAdults),
      paxChildren: Number(paxChildren),
      quotedTotal: quotedTotal != null && String(quotedTotal).trim() !== '' && Number.isFinite(Number(quotedTotal))
        ? Number(quotedTotal)
        : null,
      currency,
      terms,
      exclusions,
      policyNotes,
      amendmentNote: amendmentNote || null,
      valueAddedServices: valueAddedServices || null,
      packageIncludes:    packageIncludes    || null,
      packageExcludes:    packageExcludes    || null,
      importantNotes:     importantNotes     || null,
      tips:               tips               || null,
      otherNote:          otherNote          || null,
      clientRequest:      clientRequest      || null,
      agentEmail:     agentEmail     || null,
      agentPhone:     agentPhone     || null,
      agentWhatsapp:  agentWhatsapp  || null,
      agentCountry:   agentCountry   || null,
      contactEmail:   contactEmail   || null,
      contactPhone:   contactPhone   || null,
      contactWhatsapp: contactWhatsapp || null,
      contactCountry: contactCountry  || null,
      cancellationDeadline,
      operationCountry,
      createdById: session.user.id,
      passengers: {
        create: passengers.map((p: Record<string, unknown>) => ({
          name: p.name as string,
          type: (p.type as string) || 'ADULT',
          age: p.age ? Number(p.age) : null,
          isLead: Boolean(p.isLead),
          passport: p.passport as string | undefined,
          nationality: p.nationality as string | undefined,
          contact: p.contact as string | undefined,
          mealPreference: (p.mealPreference as string) || null,
        })),
      },
      flights: {
        create: flights.map((f: Record<string, unknown>) => ({
          flightNo: f.flightNo as string,
          date: new Date(f.date as string),
          fromApt: f.fromApt as string,
          depTime: f.depTime as string,
          toApt: f.toApt as string,
          arrTime: f.arrTime as string,
          airline: f.airline as string | undefined,
        })),
      },
      accommodations: {
        create: accommodations.map((a: Record<string, unknown>) => ({
          city: a.city as string,
          hotel: a.hotel as string,
          checkIn: new Date(a.checkIn as string),
          checkOut: new Date(a.checkOut as string),
          address: a.address as string | undefined,
          contact: a.contact as string | undefined,
          nights: Number(a.nights),
          roomType: a.roomType as string | undefined,
          mealType: a.mealType as string | undefined,
        })),
      },
      itineraryItems: {
        create: itineraryItems.map((i: Record<string, unknown>) => ({
          dayNo: Number(i.dayNo),
          date: new Date(i.date as string),
          title: String(i.title ?? '').slice(0, 1000),
          description: i.description as string | undefined,
          inclusions: i.inclusions ? JSON.stringify(i.inclusions) : null,
          exclusions: i.exclusions ? JSON.stringify(i.exclusions) : null,
        })),
      },
      emergencyContacts: {
        create: emergencyContacts.map((e: Record<string, unknown>) => ({
          name: e.name as string,
          phone: e.phone as string | undefined,
          role: e.role as string | undefined,
        })),
      },
    },
    include: {
      passengers: true,
      flights: true,
      accommodations: true,
      itineraryItems: true,
      emergencyContacts: true,
      createdBy: { select: { id: true, name: true, role: true } },
    },
  })

  // Log status event
  await prisma.statusEvent.create({
    data: {
      bookingId: booking.id,
      toState: 'DRAFT',
      actorId: session.user.id,
      note: 'Booking created',
    },
  })

  return buildApiSuccess(booking, 'Booking created successfully')
  } catch (err: unknown) {
    console.error('[POST /api/bookings]', err)
    const message = err instanceof Error ? err.message : String(err)
    return buildApiError(`Internal server error: ${message}`, 500)
  }
}
