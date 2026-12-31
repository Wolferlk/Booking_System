/**
 * All Bookings — telling the two kinds of Aahaas store order apart.
 *
 * The importer files every store order under the agent "Aahaas B2C", but two
 * different desks sell through that store:
 *
 *   · B2C          a customer's own order (hotel, tour, transfer, flight)
 *   · B2C_PORTAL   a flight an AGENT bought on the B2B flight portal
 *                  (`users.user_role = 'b2buser'` on the store)
 *
 * The daily ops report and the accounts B2C reports count only the first kind
 * (see reports/b2c-day.ts), so the list must show them apart or its "B2C"
 * figure never agrees with theirs. Same rule here as there.
 *
 * Read-only and never throws. When the store cannot be read, the last list read
 * is used, together with the `b2b_flight_only:` marks the importer writes on
 * each portal flight (those also cover orders newer than the cached list).
 */
import type { RowDataPacket } from 'mysql2/promise'
import { prisma } from '@/lib/prisma'
import { b2cQuery } from '@/lib/b2c-db'
import { getFlightOnlyMarks } from '@/lib/b2b-flight-only'
import { B2C_AGENT_NAME, B2C_IMPORT_NOTE_PREFIX, bookingSourceWhere } from '@/lib/booking-source'

const STORE_TTL_MS = 10 * 60_000
const STORE_RETRY_MS = 60_000
/** The list never waits longer than this for the store. */
const STORE_WAIT_MS = 3_000
const REFS_TTL_MS = 30_000

let storeIds = new Set<string>()
let storeNextReadAt = 0
let storeInflight: Promise<void> | null = null

/** Order ids placed by agent-portal users, as strings ("16804"). */
async function portalOrderIds(): Promise<Set<string>> {
  if (Date.now() >= storeNextReadAt && !storeInflight) {
    storeInflight = b2cQuery<RowDataPacket & { id: number }>(
      `SELECT c.id FROM users u JOIN tbl_checkout_ids c ON c.user_id = u.id WHERE u.user_role = 'b2buser'`,
    )
      .then(rows => {
        storeIds = new Set(rows.map(r => String(r.id)))
        storeNextReadAt = Date.now() + STORE_TTL_MS
      })
      .catch(err => {
        storeNextReadAt = Date.now() + STORE_RETRY_MS
        console.warn('[flight-portal] store unreadable, using the last list and the import marks:', err instanceof Error ? err.message : err)
      })
      .finally(() => { storeInflight = null })
  }
  if (storeInflight) {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      storeInflight,
      new Promise<void>(resolve => { timer = setTimeout(resolve, STORE_WAIT_MS) }),
    ])
    clearTimeout(timer)
  }
  return storeIds
}

let renamedCache: { at: number; refs: string[] } | null = null

/**
 * Store orders whose agent was changed on the booking page from "Aahaas B2C" to
 * the agency's name (17197 -> "Swiggy Crew"). They are still store orders: the
 * importer's status note, which nobody can edit, says so. Never throws.
 */
export async function renamedStoreRefs(): Promise<string[]> {
  if (renamedCache && Date.now() - renamedCache.at < REFS_TTL_MS) return renamedCache.refs
  try {
    const rows = await prisma.booking.findMany({
      where: {
        OR: [{ agent: { not: B2C_AGENT_NAME } }, { agent: null }],
        statusEvents: { some: { note: { startsWith: B2C_IMPORT_NOTE_PREFIX } } },
      },
      select: { bookingRef: true },
    })
    renamedCache = { at: Date.now(), refs: rows.map(r => r.bookingRef) }
    return renamedCache.refs
  } catch (err) {
    console.warn('[flight-portal] renamed store orders unavailable:', err instanceof Error ? err.message : err)
    return renamedCache?.refs ?? []
  }
}

/** Every store order in OPS, whatever its agent field says now. */
async function storeOrderWhere() {
  return { OR: [{ agent: B2C_AGENT_NAME }, { bookingRef: { in: await renamedStoreRefs() } }] }
}

let refsCache: { at: number; refs: string[] } | null = null

/** OPS booking refs that are flight-portal orders. */
export async function flightPortalRefs(): Promise<string[]> {
  if (refsCache && Date.now() - refsCache.at < REFS_TTL_MS) return refsCache.refs
  try {
    const [ids, marks, files] = await Promise.all([
      portalOrderIds(),
      getFlightOnlyMarks(),
      storeOrderWhere().then(where => prisma.booking.findMany({ where, select: { bookingRef: true } })),
    ])
    const refs = files
      .map(f => f.bookingRef)
      .filter(ref => {
        const key = ref.trim().toUpperCase()
        return ids.has(key) || marks.get(key)?.flightOnly === true
      })
    refsCache = { at: Date.now(), refs }
    return refs
  } catch (err) {
    console.warn('[flight-portal] refs unavailable:', err instanceof Error ? err.message : err)
    return refsCache?.refs ?? []
  }
}

/**
 * The All Bookings source filter: B2B, B2C (customer orders only) or
 * B2C_PORTAL. Null when no filter applies.
 */
export async function bookingListSourceWhere(source: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (source === 'B2C_PORTAL') {
    return { AND: [await storeOrderWhere(), { bookingRef: { in: await flightPortalRefs() } }] }
  }
  if (source === 'B2C') {
    return { AND: [await storeOrderWhere(), { bookingRef: { notIn: await flightPortalRefs() } }] }
  }
  if (source === 'B2B') {
    return { AND: [bookingSourceWhere('B2B')!, { bookingRef: { notIn: await renamedStoreRefs() } }] }
  }
  return bookingSourceWhere(source)
}

/**
 * All Bookings leaves flight-portal orders (source badge "B2B Agent Portal")
 * out by default; the page asks for it with `hidePortal=1` and its switch turns
 * them back on. Returns the refs to leave out, or [] when nothing is hidden.
 *
 * Never hidden when somebody asks for them: a search of any kind, the Flight
 * Portal source filter, or the daily report's own list of bookings.
 */
export async function hiddenPortalRefs(params: URLSearchParams): Promise<string[]> {
  if (params.get('hidePortal') !== '1' || params.get('source') === 'B2C_PORTAL') return []
  if (['search', 'refSearch', 'contentSearch', 'cohortFrom', 'cohortTo'].some(k => params.get(k))) return []
  return flightPortalRefs()
}
