/**
 * The operations board, as the daily mail prints it.
 *
 * The desk asked for the morning mail to carry the same picture they read on
 * `/dashboard/accounts/reports` — on ground, arrivals, departures and the five
 * check cards — twice: once for **today** and once for the **next 7 days**
 * (tomorrow through D+7 — today is left out of it, the Today view already
 * covers it), each broken down by sales channel, with Hotel Only and
 * Cancelled files counted on their own lines instead of folded in.
 *
 * ## One fetch, two views
 *
 * `collectOpsDay()` is the board's own loader, so every rule — what counts as
 * on ground, how a check is graded, what a cancelled or Hotel Only file is — is
 * the board's rule, not a copy of it. It is asked once, for today through D+7;
 * the Today view is cut from those rows, and the Next 7 days view is the rows on
 * the ground from D+1 to D+7 with their arrival / departure flags and
 * day-of-tour re-derived against that window.
 *
 * ## Counting rules (the board's)
 *
 *  - **Live** files are every file not cancelled. On ground, arrivals,
 *    departures, the checks and "fully ready" are all counted over live files.
 *  - **Hotel Only** files are live — the guest is in the country — and are a
 *    subset of the live count. Their checks read N/A and leave the denominators.
 *  - **Cancelled** files are listed and counted apart, never inside any other
 *    figure. "Cancellation pending" files are still live until accounts decides.
 *  - **Test** files are included, as on the board's default view, and counted so
 *    a reader can see how many there were.
 *  - A check card's numerator is DONE + PARTIAL ("work in hand"), its
 *    denominator excludes N/A — exactly the ring on the board.
 *
 * Read-only. Never allowed to sink the report: a failure returns
 * `available: false` and the mail prints a one-line note in place of the section.
 */
import type { RowDataPacket } from 'mysql2/promise'
import type { ReadinessState } from '@/lib/booking-readiness'
import { bookingSourceOf, type BookingSource } from '@/lib/booking-source'
import { accountsQuery } from '@/lib/accounts-db'
import { fetchOrderChainFacts } from '@/lib/b2c-order-chain'
import { inSelectedCountries } from './booking-lines'
import { collectOpsDay, type OpsDayRow } from './ops-day-data'
import { callApplies, callState, reconfirmCountState, reconfirmReasonOnly, reconfirmState } from './ops-board-states'
import { countFacets, type ReconfirmFacet } from './reconfirm-filters'
import { formatReportDate, shiftDate, type ReportWindow } from './report-window'

// ─── Types ────────────────────────────────────────────────────────────────────

export type BoardCheckKey = 'reconfirm' | 'calls' | 'driver' | 'tickets' | 'qc'

export interface BoardCheck {
  key: BoardCheckKey
  label: string
  hint: string
  done: number
  partial: number
  pending: number
  na: number
  /** done + partial + pending — N/A rows are out of scope. */
  scope: number
  /** The board ring's numerator: done + partial, but done only for Reconfirmation. */
  covered: number
  /** The same pair, per channel. */
  b2b: { covered: number; scope: number; pending: number }
  b2c: { covered: number; scope: number; pending: number }
}

/**
 * The board's Reconfirmation pop-up, in numbers. `done` / `partial` /
 * `pending` / `na` are `reconfirmCountState` over live arrivals; `facets` are the
 * pop-up's filter chips (`countFacets`) over the same rows.
 */
export interface BoardReconfirm {
  arrivals: number
  done: number
  partial: number
  pending: number
  /** Of `pending`: late with a recorded reason and no signal. Optional: older stored data has none. */
  reasonOnly?: number
  /** Hotel / Flight Only, DRAFT, cancellation pending, test register. */
  na: number
  /** DRAFT files left out — the desk does not work them yet. */
  draft: number
  facets: Record<ReconfirmFacet, number>
  /** How the done ones were reconfirmed. */
  how: { aiCall: number; message: number; staff: number; clientAndCall: number }
  /** WhatsApp call request, over the in-scope tours. */
  approval: { accepted: number; sent: number; notSent: number; unknown: number }
}

/** One line of the channel / Hotel Only / Cancelled breakdown. */
export interface BoardSegment {
  key: 'B2B' | 'B2C' | 'LIVE' | 'HOTEL_ONLY' | 'CANCEL_PENDING' | 'CANCELLED' | 'TEST'
  label: string
  /** True for the lines that are a subset of LIVE, or outside it entirely. */
  aside: boolean
  files: number
  pax: number
  arrivals: number
  departures: number
  b2b: number
  b2c: number
}

export interface BoardCountry {
  country: string
  label: string
  files: number
  pax: number
  b2b: number
  b2c: number
  hotelOnly: number
  cancelled: number
}

export interface BoardDay {
  date: string
  onGround: number
  pax: number
  arrivals: number
  arrivalPax: number
  departures: number
  departurePax: number
  b2b: number
  b2c: number
  hotelOnly: number
  cancelled: number
  ready: number
  /**
   * Live files with at least one driver or vendor on the movement chart —
   * driver allocation done (one is enough; see `driverCheck()`).
   */
  driverDone: number
  /** Live, non-Hotel-Only files with no driver or vendor on any movement yet. */
  driverPending: number
  /** Live files arriving this day whose reconfirmation has not started. */
  reconfirmPending: number
}

/** A board row with the derived fields the mail and workbook print. */
export interface BoardRow extends OpsDayRow {
  source: BookingSource
  reconfirmState: ReadinessState
  callState: ReadinessState
  /** On the ground on the first day of the window (today). */
  onToday: boolean
  arrivesToday: boolean
  departsToday: boolean
}

export interface BoardView {
  from: string
  to: string
  days: number
  label: string
  onGround: { files: number; pax: number; b2b: number; b2c: number }
  arrivals: { files: number; pax: number; b2b: number; b2c: number }
  departures: { files: number; pax: number; b2b: number; b2c: number }
  live: number
  ready: number
  hotelOnly: number
  cancelled: number
  cancelPending: number
  testFiles: number
  d10: { breached: number; unexplained: number }
  segments: BoardSegment[]
  checks: BoardCheck[]
  /**
   * Reconfirmation over the tours *arriving* in the view — the Ops Board
   * Reconfirmation pop-up's numbers and chips. Optional: stored data from
   * before 15 Dec 2026 has none.
   */
  reconfirm?: BoardReconfirm
  byCountry: BoardCountry[]
  /** Every row in the view, cancelled included, arrival order. */
  rows: BoardRow[]
}

export interface OpsBoardDigest {
  available: boolean
  error?: string
  today: BoardView | null
  week: (BoardView & { perDay: BoardDay[] }) | null
  /** False when the TE call tables could not be read — the call cards are partial. */
  callDataAvailable: boolean
  truncated: boolean
  /** The B2C invoice filter — see {@link b2cInvoiceFilter}. Absent on fixture runs. */
  b2cFilter?: B2cBoardFilter
}

/**
 * B2C files are counted only when they are the Aahaas B2C invoice mail's
 * bookings — the same rule that took the B2C tile from 18 to 8 (b2c-day.ts):
 * a storefront order with no B2C invoice is a checkout attempt or an unpaid
 * link, not a booking, and an agent-portal order is the B2B Flights report's.
 */
export interface B2cBoardFilter {
  /** False when the storefront or the accounts ledger could not be read — nothing was left out. */
  checked: boolean
  /** B2C files left off the board, by reason. */
  notInvoiced: number
  agent: number
  /** Refs left out, for the workbook / a reader who wants to look. */
  refs: string[]
  error?: string
}

/**
 * Storefront orders placed before this were not all invoiced — automatic B2C
 * invoicing (B2cAutoInvoiceService) went live on 28 Oct 2026. A guest booked
 * before then is still travelling and still counted, invoice or not.
 */
export const B2C_INVOICED_SINCE = '2026-10-28'

interface InvKeyRow extends RowDataPacket { k: string | null }
interface AgentRow extends RowDataPacket { checkout_id: number }

/**
 * Which B2C board files to leave out. Read-only: SELECTs on the storefront
 * (order chain) and the accounts ledger (invoice numbers, agent markers), by
 * exact invoice number so the ledger read is an index lookup, not a scan.
 * Never throws — on any failure nothing is left out and `checked` is false.
 */
async function b2cInvoiceFilter(rows: OpsDayRow[]): Promise<{ drop: Set<string>; filter: B2cBoardFilter }> {
  const drop = new Set<string>()
  const filter: B2cBoardFilter = { checked: false, notInvoiced: 0, agent: 0, refs: [] }

  // An OPS B2C booking's ref is its storefront order id ("16299").
  const b2c = rows.filter(r => bookingSourceOf(r.agent) === 'B2C' && /^\d+$/.test(String(r.bookingRef).trim()))
  if (!b2c.length) return { drop, filter: { ...filter, checked: true } }

  try {
    const orderIds = Array.from(new Set(b2c.map(r => Number(String(r.bookingRef).trim()))))
    const facts = await fetchOrderChainFacts(orderIds)

    // Only orders placed since automatic invoicing; the booking is the chain's
    // original order (an amendment order 16294 is invoiced as AHS-15026R2).
    const chainOf = new Map<number, number>()
    for (const id of orderIds) {
      const f = facts.get(id)
      const placed = String(f?.checkoutDate ?? '').slice(0, 10)
      if (!f || !placed || placed < B2C_INVOICED_SINCE) continue
      chainOf.set(id, f.chainId)
    }
    const chains = Array.from(new Set(chainOf.values())).filter(n => Number.isInteger(n) && n > 0)
    if (!chains.length) return { drop, filter: { ...filter, checked: true } }

    // Integers only (filtered above), so the IN lists are safe literals.
    const keys = chains.flatMap(c => [`'AHS-${c}'`, `'AHS${c}'`]).join(',')
    const [invRows, agentRows] = await Promise.all([
      accountsQuery<InvKeyRow>(
        `SELECT DISTINCT COALESCE(NULLIF(gi.base_invoice_number, ''), gi.original_invoice_number, gi.invoice_number) AS k
           FROM generated_invoices gi
          WHERE gi.invoice_number IN (${keys})
             OR gi.base_invoice_number IN (${keys})
             OR gi.original_invoice_number IN (${keys})`,
      ),
      accountsQuery<AgentRow>(
        `SELECT DISTINCT checkout_id FROM b2c_agent_orders WHERE checkout_id IN (${chains.join(',')})`,
      ),
    ])
    const invoiced = new Set<number>()
    for (const r of invRows) {
      const m = String(r.k ?? '').toUpperCase().match(/^AHS-?0*(\d+)/)
      if (m) invoiced.add(Number(m[1]))
    }
    const agents = new Set(agentRows.map(r => Number(r.checkout_id)))

    for (const r of b2c) {
      const chain = chainOf.get(Number(String(r.bookingRef).trim()))
      if (chain === undefined) continue
      if (agents.has(chain)) {
        drop.add(r.bookingRef); filter.agent += 1; filter.refs.push(r.bookingRef)
      } else if (!invoiced.has(chain)) {
        drop.add(r.bookingRef); filter.notInvoiced += 1; filter.refs.push(r.bookingRef)
      }
    }
    return { drop, filter: { ...filter, checked: true } }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn('[Reports] B2C invoice filter skipped — every B2C file counted:', message)
    return { drop: new Set(), filter: { checked: false, notInvoiced: 0, agent: 0, refs: [], error: message } }
  }
}

// ─── Vocabulary ───────────────────────────────────────────────────────────────

/** The board's own labels and hints, so the mail reads like the screen. */
export const BOARD_CHECKS: { key: BoardCheckKey; label: string; hint: string; pick: (r: BoardRow) => ReadinessState }[] = [
  { key: 'reconfirm', label: 'Reconfirmation', hint: 'Reconfirmation desk (AI call / WhatsApp / email), or client confirm + pre-tour call', pick: r => reconfirmCountState(r) },
  { key: 'calls', label: 'Call Requests', hint: 'WhatsApp permission to call the guest', pick: r => r.callState },
  { key: 'driver', label: 'Driver / Vendor', hint: 'A driver or vendor on the movement chart', pick: r => r.driver.state },
  { key: 'tickets', label: 'Tickets Issued', hint: 'Every active ticket purchased or paid', pick: r => r.tickets.state },
  { key: 'qc', label: 'QC1 / QC2', hint: 'Both quality rounds signed off', pick: r => r.qc.state },
]

export const WEEK_DAYS = 7

// ─── Derivation ───────────────────────────────────────────────────────────────

function sumPax(rows: BoardRow[]): number {
  return rows.reduce((s, r) => s + r.pax, 0)
}

function bySource(rows: BoardRow[]) {
  return {
    files: rows.length,
    pax: sumPax(rows),
    b2b: rows.filter(r => r.source === 'B2B').length,
    b2c: rows.filter(r => r.source === 'B2C').length,
  }
}

function tallyCheck(live: BoardRow[], def: (typeof BOARD_CHECKS)[number]): BoardCheck {
  const counts: Record<ReadinessState, number> = { DONE: 0, PARTIAL: 0, PENDING: 0, NA: 0 }
  const ch = {
    B2B: { covered: 0, scope: 0, pending: 0 },
    B2C: { covered: 0, scope: 0, pending: 0 },
  }
  // Reconfirmation counts only fully reconfirmed files as done; one signal on
  // its own is shown beside it, not inside it.
  const strict = def.key === 'reconfirm'
  for (const r of live) {
    const s = def.pick(r)
    counts[s] += 1
    if (s === 'NA') continue
    ch[r.source].scope += 1
    if (s === 'PENDING') ch[r.source].pending += 1
    else if (s === 'DONE' || !strict) ch[r.source].covered += 1
  }
  return {
    key: def.key, label: def.label, hint: def.hint,
    done: counts.DONE, partial: counts.PARTIAL, pending: counts.PENDING, na: counts.NA,
    scope: counts.DONE + counts.PARTIAL + counts.PENDING,
    covered: strict ? counts.DONE : counts.DONE + counts.PARTIAL,
    b2b: ch.B2B, b2c: ch.B2C,
  }
}

function segment(
  key: BoardSegment['key'], label: string, aside: boolean, rows: BoardRow[],
  isArr: (r: BoardRow) => boolean, isDep: (r: BoardRow) => boolean,
): BoardSegment {
  return {
    key, label, aside,
    files: rows.length,
    pax: sumPax(rows),
    arrivals: rows.filter(isArr).length,
    departures: rows.filter(isDep).length,
    b2b: rows.filter(r => r.source === 'B2B').length,
    b2c: rows.filter(r => r.source === 'B2C').length,
  }
}

function buildView(
  rows: BoardRow[], from: string, to: string,
  isArr: (r: BoardRow) => boolean, isDep: (r: BoardRow) => boolean,
): BoardView {
  const live = rows.filter(r => !r.cancelled)
  const cancelled = rows.filter(r => r.cancelled)
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

  const countries = new Map<string, BoardCountry>()
  for (const r of rows) {
    const c = countries.get(r.country)
      ?? { country: r.country, label: r.countryLabel, files: 0, pax: 0, b2b: 0, b2c: 0, hotelOnly: 0, cancelled: 0 }
    if (r.cancelled) {
      c.cancelled += 1
    } else {
      c.files += 1
      c.pax += r.pax
      if (r.source === 'B2B') c.b2b += 1
      else c.b2c += 1
      if (r.hotelOnly) c.hotelOnly += 1
    }
    countries.set(r.country, c)
  }

  return {
    from, to, days,
    label: days === 1
      ? formatReportDate(from, { weekday: true })
      : `${formatReportDate(from, { weekday: true })} → ${formatReportDate(to, { weekday: true })}`,
    onGround: bySource(live),
    arrivals: bySource(live.filter(isArr)),
    departures: bySource(live.filter(isDep)),
    live: live.length,
    ready: live.filter(r => r.ready).length,
    hotelOnly: live.filter(r => r.hotelOnly).length,
    cancelled: cancelled.length,
    cancelPending: live.filter(r => r.cancelPending).length,
    testFiles: rows.filter(r => r.testFile).length,
    d10: {
      breached: live.filter(r => r.reconfirmBreached).length,
      unexplained: live.filter(r => r.reconfirmBreached && !r.reconfirmDelay).length,
    },
    segments: [
      segment('B2B', 'B2B — agent files', false, live.filter(r => r.source === 'B2B'), isArr, isDep),
      segment('B2C', 'B2C — Aahaas storefront', false, live.filter(r => r.source === 'B2C'), isArr, isDep),
      segment('LIVE', 'Live total (counted)', false, live, isArr, isDep),
      segment('HOTEL_ONLY', 'of which Hotel Only', true, live.filter(r => r.hotelOnly), isArr, isDep),
      segment('CANCEL_PENDING', 'of which cancellation pending', true, live.filter(r => r.cancelPending), isArr, isDep),
      segment('CANCELLED', 'Cancelled — not counted', true, cancelled, isArr, isDep),
    ],
    // Reconfirmation is a before-arrival check: counted over the tours arriving
    // in the view, like the board's gauge and the D-7 ribbon tile. A long stay
    // that landed weeks ago is not "still to reconfirm".
    checks: BOARD_CHECKS.map(def => tallyCheck(def.key === 'reconfirm' ? live.filter(isArr) : live, def)),
    reconfirm: reconfirmBlock(live.filter(isArr)),
    byCountry: Array.from(countries.values())
      .sort((a, b) => b.files - a.files || a.label.localeCompare(b.label)),
    rows,
  }
}

function reconfirmBlock(arrivals: BoardRow[]): BoardReconfirm {
  const by = (st: ReadinessState) => arrivals.filter(r => reconfirmCountState(r) === st)
  const inScope = arrivals.filter(r => r.reconfirmState !== 'NA')
  const done = by('DONE')
  return {
    arrivals: arrivals.length,
    done: done.length,
    partial: by('PARTIAL').length,
    pending: by('PENDING').length,
    reasonOnly: arrivals.filter(reconfirmReasonOnly).length,
    na: by('NA').length,
    draft: arrivals.filter(r => r.status === 'DRAFT' && !r.hotelOnly).length,
    facets: countFacets(arrivals),
    how: {
      aiCall: done.filter(r => r.deskReconfirm?.channel === 'call').length,
      message: done.filter(r => r.deskReconfirm?.channel === 'message').length,
      staff: done.filter(r => r.deskReconfirm?.channel === 'manual').length,
      clientAndCall: done.filter(r => !r.deskReconfirm).length,
    },
    approval: {
      accepted: inScope.filter(r => callApplies(r) && r.call.approval === 'approved').length,
      sent: inScope.filter(r => callApplies(r) && r.call.approval === 'pending').length,
      notSent: inScope.filter(r => callApplies(r) && r.call.approval === 'not_requested').length,
      unknown: inScope.filter(r => callApplies(r) && r.call.approval === 'unknown').length,
    },
  }
}

function perDay(rows: BoardRow[], from: string, days: number): BoardDay[] {
  const out: BoardDay[] = []
  for (let i = 0; i < days; i++) {
    const date = shiftDate(from, i)
    const on = rows.filter(r => r.arrivalDate <= date && r.departureDate >= date)
    const live = on.filter(r => !r.cancelled)
    const arr = live.filter(r => r.arrivalDate === date)
    const dep = live.filter(r => r.departureDate === date)
    out.push({
      date,
      onGround: live.length,
      pax: sumPax(live),
      arrivals: arr.length,
      arrivalPax: sumPax(arr),
      departures: dep.length,
      departurePax: sumPax(dep),
      b2b: live.filter(r => r.source === 'B2B').length,
      b2c: live.filter(r => r.source === 'B2C').length,
      hotelOnly: live.filter(r => r.hotelOnly).length,
      cancelled: on.length - live.length,
      ready: live.filter(r => r.ready).length,
      driverDone: live.filter(r => r.driver.state === 'DONE' || r.driver.state === 'PARTIAL').length,
      driverPending: live.filter(r => r.driver.state === 'PENDING').length,
      reconfirmPending: arr.filter(r => reconfirmCountState(r) === 'PENDING').length,
    })
  }
  return out
}

// ─── Entry point ──────────────────────────────────────────────────────────────

/** Whole days from `a` to `b` (yyyy-mm-dd). */
function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/**
 * The pure half: board rows for `from` … `from + 7` in, both views out. Split
 * from the fetch so the render check can drive it with fixture rows.
 */
export function digestBoardRows(
  boardRows: OpsDayRow[],
  from: string,
  countries: string[],
  meta: { callDataAvailable: boolean; truncated: boolean },
): OpsBoardDigest {
  // Next 7 days = D+1 … D+7. Today is its own view, so the week starts tomorrow.
  const weekFrom = shiftDate(from, 1)
  const weekTo = shiftDate(from, WEEK_DAYS)
  const rows: BoardRow[] = boardRows
    .filter(r => inSelectedCountries(r.country, countries))
    .map(r => ({
      ...r,
      source: bookingSourceOf(r.agent),
      reconfirmState: reconfirmState(r),
      callState: callState(r),
      onToday: r.arrivalDate <= from && r.departureDate >= from,
      arrivesToday: r.arrivalDate === from,
      departsToday: r.departureDate === from,
    }))

  const today = buildView(rows.filter(r => r.onToday), from, from, r => r.arrivesToday, r => r.departsToday)
  // Only files on the ground at some point D+1 … D+7; a file that leaves today
  // belongs to the Today view alone. The loader's flags were set against
  // today … D+7, so they are re-derived for the week's own window.
  const weekRows: BoardRow[] = rows
    .filter(r => r.departureDate >= weekFrom && r.arrivalDate <= weekTo)
    .map(r => ({
      ...r,
      dayNo: Math.max(1, dayDiff(r.arrivalDate, weekFrom) + 1),
      isArrival: r.arrivalDate >= weekFrom && r.arrivalDate <= weekTo,
      isDeparture: r.departureDate >= weekFrom && r.departureDate <= weekTo,
    }))
  const week = buildView(weekRows, weekFrom, weekTo, r => r.isArrival, r => r.isDeparture)

  return {
    available: true,
    today,
    week: { ...week, perDay: perDay(weekRows, weekFrom, WEEK_DAYS) },
    callDataAvailable: meta.callDataAvailable,
    truncated: meta.truncated,
  }
}

export async function collectOpsBoardDigest(
  window: ReportWindow,
  countries: string[],
): Promise<OpsBoardDigest> {
  const from = window.today
  // Today plus the seven days after it: the Today view and D+1 … D+7.
  const to = shiftDate(from, WEEK_DAYS)

  try {
    const board = await collectOpsDay({ from, to, timezone: window.timezone })
    // B2C files that are not B2C invoice bookings leave every figure below —
    // Today, Next 7 days, the checks and the workbook alike.
    const { drop, filter } = await b2cInvoiceFilter(board.rows)
    const digest = digestBoardRows(board.rows.filter(r => !drop.has(r.bookingRef)), from, countries, {
      callDataAvailable: board.callDataAvailable && board.approvalDataAvailable,
      truncated: board.truncated,
    })
    return { ...digest, b2cFilter: filter }
  } catch (error) {
    console.warn('[Reports] ops board digest failed:', error instanceof Error ? error.message : error)
    return {
      available: false,
      error: error instanceof Error ? error.message : String(error),
      today: null,
      week: null,
      callDataAvailable: false,
      truncated: false,
    }
  }
}
