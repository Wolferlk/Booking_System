/**
 * The day in two passes — the split all three daily mails now lead with.
 *
 * ## Why this exists
 *
 * The accounts system stopped describing a day as "74 bookings · 8 new · 66
 * amended". A movement count answers a question nobody works from: the desk
 * works a day as *this period's own files* first, and then as *the back
 * catalogue somebody re-opened*. Both accounts mails (invoice and P&L) are now
 * written around exactly those two populations, and their workbooks open on
 * the two matching sheets.
 *
 * This mail lands in the same inbox minutes later. It therefore has to lead
 * with the same two numbers, or the morning starts with three reports and two
 * versions of one day — the failure the Sync Ledger and `count-check.ts` were
 * built to end.
 *
 * ## What it is
 *
 * `ActivityTabs::todayBusiness()` / `::oldAmendments()` (accounts side),
 * re-implemented against the read-only accounts connection, rule for rule:
 *
 *   • a **booking's age** is the date of the first document on its ledger
 *     chain — the confirmation that opened it — not the date of the document
 *     in front of you. The invoice ledger is the only place in either system
 *     that holds every revision, which is why the split is read here and not
 *     from the P&L board (which keeps only a booking's current revision) or
 *     from OPS (which keeps no revision chain at all);
 *   • **Today new & updated** — a booking whose chain opened inside the window
 *     and was not cancelled. One line per booking, on its latest document;
 *   • **Old amendments** — an older confirmation edited in the window: a
 *     revision raised inside it against a booking whose chain opened before
 *     it. One line per booking, on its latest document in the window — a
 *     booking re-issued R13, R14 and R15 the same day is one confirmation
 *     edited, not three (the accounts side's "Order confirmations edited");
 *   • **Apple System count** — the confirmations the day actually raised, which
 *     is the figure the other two are checked against. It comes from this
 *     report's own cohort, not from here.
 *
 * B2C is excluded throughout: these are the AHDS (B2B) figures the accounts
 * B2B mails print.
 *
 * ## Safety
 *
 * Two SELECTs on the shared read-only accounts client. It derives, never
 * writes, and never throws — an unreachable accounts database produces
 * `available: false` and the mail renders with the tiles marked unavailable,
 * because a report that fails to send is worse than one with a named hole.
 */
import type { RowDataPacket } from 'mysql2/promise'
import { accountsQuery } from '@/lib/accounts-db'
import { loadTestBookings } from '@/lib/test-bookings'
import { dateInTz, type ReportWindow } from './report-window'

/**
 * `BookingKey::for()` — strip every non-alphanumeric, upper-case what is left.
 * "VN 40499", "vn-40499" and "VN40499" are one booking.
 */
export function bookingKey(reference: string | null | undefined): string {
  const key = String(reference ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return key === '' || key === 'NA' || key === 'NULL' ? '' : key
}

/** Accounts stores every timestamp in UTC (`config/app.php` timezone is UTC). */
function utcStamp(at: Date): string {
  return at.toISOString().slice(0, 19).replace('T', ' ')
}

/** Mirrors `GeneratedInvoice::scopeExcludingTourRefNumbered()`. */
const NOT_TOUR_REF_SQL = `NOT (COALESCE(gi.base_invoice_number, gi.invoice_number) REGEXP '^[0-9]+$'
      AND COALESCE(gi.tour_ref, '') = CONCAT(COALESCE(gi.base_invoice_number, gi.invoice_number), 'CNTL'))`

/** `InvoiceReportService::brandOf()` — AHS numbers and the standing B2C agent. */
const IS_B2C_SQL = `(UPPER(TRIM(COALESCE(NULLIF(gi.base_invoice_number, ''), gi.invoice_number, ''))) LIKE 'AHS%'
      OR TRIM(COALESCE(gi.customer_name, '')) = 'Aahaas B2C')`

interface DocRow extends RowDataPacket {
  id: number
  invoice_number: string | null
  base_invoice_number: string | null
  original_invoice_number: string | null
  tour_ref?: string | null
  ledger_key: string | null
  revision_seq: number | null
  revision_number: number | null
  is_revision: number | null
  is_cancellation: number | null
  created_at: string | Date
  customer_name: string | null
  guest_name: string | null
  currency: string | null
  grand_total: string | number | null
  total_amount: string | number | null
  b2c?: number
}

/** One line of either table, as the mail and the workbook print it. */
export interface SplitLine {
  /** The booking, as both systems spell it after `bookingKey()`. */
  key: string
  ref: string
  invoiceNumber: string
  /** 'New' — raised and left as it stands; 'Updated' — re-issued in the window. */
  type: 'New' | 'Updated'
  agent: string
  guest: string
  currency: string
  amount: number
  /** The day the booking's chain opened, ISO date; null when it cannot be dated. */
  firstOn: string | null
  /** Days between that and this document. */
  ageDays: number | null
  /** Revisions the booking carries to date. */
  revisions: number
  raisedAt: string
  /**
   * The invoice this line's document replaced, for an updated booking:
   *  - an old booking re-opened → its latest invoice raised *before* the window
   *    (what the books said going into the period);
   *  - a booking opened and updated inside the window → its first invoice
   *    (what it was booked at).
   * Null for a plain new booking, or when no earlier document can be read.
   */
  previousInvoice: string | null
  previousAmount: number | null
  previousCurrency: string | null
  /** `amount − previousAmount`; null when there is no baseline or the currency changed. */
  amountChange: number | null
  /** Documents this booking had raised inside the window (R13, R14, R15 the same day → 3). */
  issuesInWindow: number
  /**
   * For a booking opened in the window: did a re-issue up to the window's end
   * actually change its value (more than a rounding unit off the opening
   * confirmation; a currency switch at the same value does not count)? Most new VN files get an automatic
   * `_R2` seconds to minutes after the R0 at the very same amount (33 of 37 on
   * 18 Dec 2026, only ~5 real changes), and the ribbon's "N amended" counted
   * them all. Always equals `type === 'Updated'` for an older booking.
   */
  changed: boolean
}

export interface ActivitySplitSide {
  count: number
  lines: SplitLine[]
  /** Distinct bookings behind those lines — differs from `count` on the old side. */
  bookings: number
  keys: string[]
}

export interface ActivitySplit {
  available: boolean
  error?: string
  /** Bookings whose chain opened inside the window. One line per booking. */
  today: ActivitySplitSide
  /** Bookings opened before the window and re-issued inside it. One line per booking. */
  old: ActivitySplitSide
  /** Every key in either side, for marking this report's own rows. */
  index: Record<string, 'today' | 'old'>
}

const EMPTY_SIDE: ActivitySplitSide = { count: 0, lines: [], bookings: 0, keys: [] }

export function emptyActivitySplit(error?: string): ActivitySplit {
  return {
    available: false,
    error,
    today: { ...EMPTY_SIDE, lines: [], keys: [] },
    old: { ...EMPTY_SIDE, lines: [], keys: [] },
    index: {},
  }
}

/** `InvoiceReportService::revisionNumberOf()` — the number wins over the column. */
function revisionNumberOf(row: DocRow): number {
  const matches = String(row.invoice_number ?? '').match(/_R(\d+)/gi)
  if (matches?.length) return Number(matches[matches.length - 1].slice(2))
  return Number(row.revision_number ?? 0) || 0
}

/** `InvoiceReportService::sequenceOf()`. */
function sequenceOf(row: DocRow): number {
  return Math.max(1, Number(row.revision_seq ?? 0) || revisionNumberOf(row) || 1)
}

/**
 * A booking opened in the window really amended by its re-issues: some later
 * non-cancellation document raised before `end` carries another currency, or
 * an amount more than 1 unit (or 0.1%) away from the opening document's. A
 * currency switch at the same value is not a change either: `total_amount` is
 * the USD base on both documents, so it tells the two apart (IS49827: USD 450
 * re-issued as INR 43,094.50, base 450 on both). The
 * automatic same-amount `_R2` is not a change, nor is a 53,393.86 → 53,392.93
 * INR rounding drift.
 */
function changedSinceOpening(chain: DocRow[], origin: DocRow, end: Date): boolean {
  const baseCur = String(origin.currency ?? '').trim().toUpperCase()
  const baseAmt = money(origin)
  const tolerance = Math.max(1, Math.abs(baseAmt) * 0.001)
  const endMs = end.getTime()
  const originBase = Number(origin.total_amount ?? 0) || 0
  const differs = (r: DocRow): boolean => {
    if (String(r.currency ?? '').trim().toUpperCase() === baseCur) return Math.abs(money(r) - baseAmt) > tolerance
    const base = Number(r.total_amount ?? 0) || 0
    // No base amount to compare: keep calling a currency change an amendment.
    if (!originBase || !base) return true
    return Math.abs(base - originBase) > Math.max(1, Math.abs(originBase) * 0.001)
  }
  return chain.some(r =>
    Number(r.id) !== Number(origin.id)
    && !Number(r.is_cancellation ?? 0)
    && at(r.created_at).getTime() < endMs
    && differs(r))
}

/** `InvoiceReportService::looksRevised()`. */
function looksRevised(row: DocRow): boolean {
  return Boolean(Number(row.is_revision ?? 0)) || /_R\d+/i.test(String(row.invoice_number ?? ''))
}

/**
 * `InvoiceReportService::getInvoiceBaseNumber()` — the booking a document is
 * reported under: the stored original number, else its own number with the
 * revision / CXL suffix parsed off. Not `?? invoice_number`: a revision filed
 * with an empty base would then be its own booking — "VN40178_R2" — dated by
 * itself, and an older confirmation edited today would read as new business.
 */
function invoiceBaseNumber(row: DocRow): string {
  if (row.original_invoice_number) return String(row.original_invoice_number)
  let base = String(row.invoice_number ?? '').replace(/-CXL$/i, '')
  base = base.replace(/_R\d+\/R\d+$/, '')
  base = base.replace(/_R\d+_R\d+$/, '')
  base = base.replace(/\/R\d+$/, '')
  base = base.replace(/_R\d+$/, '')
  return base.replace(/R\d+$/, '')
}

/** `ledgerHistory()`'s base — the stored column, else the parsed number. */
function storedOrParsedBase(row: DocRow): string {
  return String(row.base_invoice_number || invoiceBaseNumber(row))
}

/** `InvoiceReportService::ledgerKeyOf()` — the chain a document hangs on. */
function chainKeyOf(row: DocRow): string {
  const ledger = String(row.ledger_key ?? '')
  if (ledger) return ledger
  return 'B:' + storedOrParsedBase(row).toUpperCase()
}

/** `TestBookingService::sqlKeyExpression()` — the separators that SQL strips. */
function squash(value: string | null | undefined): string {
  return String(value ?? '').toUpperCase().replace(/[ \-_/.#]/g, '')
}

/** `TestBookingService::matchInvoices()`, row by row. */
function isTestDocument(row: DocRow, keys: Set<string>): boolean {
  if (keys.size === 0) return false
  const num = squash(row.invoice_number)
  const booking = String(row.base_invoice_number ?? '') === '' ? num : squash(row.base_invoice_number)
  if (keys.has(booking) || keys.has(squash(row.tour_ref))) return true
  if (num.endsWith('CXL') && keys.has(num.slice(0, -3))) return true
  for (const key of Array.from(keys)) if (num.startsWith(key + 'R')) return true
  return false
}

function at(value: string | Date): Date {
  return value instanceof Date ? value : new Date(String(value).replace(' ', 'T') + 'Z')
}

/** Whole days between two ISO dates — calendar days, not elapsed hours. */
function daysBetween(from: string, to: string): number {
  const a = Date.parse(from + 'T00:00:00Z')
  const b = Date.parse(to + 'T00:00:00Z')
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.max(0, Math.round((b - a) / 86_400_000))
}

function money(row: DocRow): number {
  const grand = Number(row.grand_total ?? 0)
  return grand || Number(row.total_amount ?? 0) || 0
}

/**
 * The split for a window.
 *
 * @param window the report's own window — the same instants every other
 *               section of this mail is cut on.
 */
export async function collectActivitySplit(window: ReportWindow): Promise<ActivitySplit> {
  try {
    const from = utcStamp(window.start)
    const to = utcStamp(window.end)

    // 1. Every document raised inside the window, AHDS only, test bookings
    //    out — `InvoiceReportService::query()` drops the register's bookings
    //    before the accounts split ever sees them.
    const tests = new Set(Array.from((await loadTestBookings()).marks.keys()))
    const raised = (await accountsQuery<DocRow>(
      `SELECT gi.id, gi.invoice_number, gi.base_invoice_number, gi.original_invoice_number,
              gi.tour_ref, gi.ledger_key,
              gi.revision_seq, gi.revision_number, gi.is_revision, gi.is_cancellation,
              gi.created_at, gi.customer_name, gi.guest_name, gi.currency,
              gi.grand_total, gi.total_amount,
              ${IS_B2C_SQL} AS b2c
         FROM generated_invoices gi
        WHERE gi.deleted_at IS NULL
          AND gi.created_at >= ? AND gi.created_at < ?
          AND ${NOT_TOUR_REF_SQL}
        ORDER BY gi.id`,
      [from, to],
    )).filter(r => !Number(r.b2c) && !isTestDocument(r, tests))

    if (raised.length === 0) {
      return { available: true, today: { ...EMPTY_SIDE }, old: { ...EMPTY_SIDE }, index: {} }
    }

    // 2. Every document on those bookings' chains — what dates the booking.
    //    Matched on both columns exactly as `ledgerHistory()` does, because
    //    `ledger_key` is backfilled and older rows carry only the base number.
    const ledgerKeys = Array.from(new Set(raised.map(r => String(r.ledger_key ?? '').trim()).filter(Boolean)))
    const bases = Array.from(new Set(raised.map(storedOrParsedBase).filter(Boolean)))

    const clauses: string[] = []
    const params: unknown[] = []
    if (ledgerKeys.length) { clauses.push(`gi.ledger_key IN (${ledgerKeys.map(() => '?').join(',')})`); params.push(...ledgerKeys) }
    if (bases.length) { clauses.push(`gi.base_invoice_number IN (${bases.map(() => '?').join(',')})`); params.push(...bases) }

    const history = clauses.length
      ? await accountsQuery<DocRow>(
          `SELECT gi.id, gi.invoice_number, gi.base_invoice_number, gi.original_invoice_number,
                  gi.ledger_key, gi.revision_seq, gi.revision_number, gi.is_revision, gi.is_cancellation,
                  gi.created_at, gi.customer_name, gi.guest_name, gi.currency,
                  gi.grand_total, gi.total_amount
             FROM generated_invoices gi
            WHERE gi.deleted_at IS NULL AND (${clauses.join(' OR ')})`,
          params,
        )
      : []

    // The chains, oldest revision first — the first entry opened the booking.
    const chains = new Map<string, DocRow[]>()
    const seen = new Set<number>()
    const file = (row: DocRow) => {
      const key = chainKeyOf(row)
      const list = chains.get(key)
      if (list) list.push(row)
      else chains.set(key, [row])
      seen.add(Number(row.id))
    }
    history.forEach(file)
    // A document always belongs to its own chain (`ledgerChains()`): one whose
    // stored columns drifted is keyed onto its booking but never fetched.
    for (const row of raised) if (!seen.has(Number(row.id))) file(row)
    chains.forEach((list: DocRow[]) => {
      list.sort((a, b) => sequenceOf(a) - sequenceOf(b) || Number(a.id) - Number(b.id))
    })

    const todayByBooking = new Map<string, { row: DocRow; line: SplitLine }>()
    const oldByBooking = new Map<string, { row: DocRow; line: SplitLine }>()
    /** Documents raised in the window per booking, cancellations left out. */
    const issued = new Map<string, number>()

    /**
     * The invoice an updated booking is measured against — see
     * `SplitLine.previousInvoice`. Cancellations are never a baseline: a CXL
     * document's total is not what the booking was sold at.
     */
    const baselineOf = (chain: DocRow[], row: DocRow, carried: boolean): DocRow | null => {
      const live = chain.filter(r => !Number(r.is_cancellation ?? 0) && Number(r.id) !== Number(row.id))
      if (!carried) return live[0] ?? null
      const startMs = window.start.getTime()
      let best: DocRow | null = null
      for (const r of live) {
        const t = at(r.created_at).getTime()
        if (!(t < startMs)) continue
        if (!best) { best = r; continue }
        const bt = at(best.created_at).getTime()
        if (t > bt || (t === bt && Number(r.id) > Number(best.id))) best = r
      }
      return best
    }

    for (const row of raised) {
      const chain = chains.get(chainKeyOf(row)) ?? [row]
      const origin = chain[0] ?? row
      const originAt = at(origin.created_at)
      const raisedAt = at(row.created_at)

      // Cancellations are neither this period's new business nor an amendment
      // of it — the accounts split drops them from both tables.
      if (Number(row.is_cancellation ?? 0)) continue

      const carried = originAt.getTime() < window.start.getTime()
      const updated = looksRevised(row)

      // Dated the way the accounts mail dates it: in the report's own zone,
      // whole days apart. An instant-to-instant difference reports a booking
      // opened late on one evening and re-issued early on another as a day
      // younger than the two calendars say it is.
      const originDay = Number.isFinite(originAt.getTime()) ? dateInTz(originAt, window.timezone) : null
      const raisedDay = dateInTz(raisedAt, window.timezone)

      // `documentRow()`'s booking_ref — what both accounts tables group on.
      const ref = invoiceBaseNumber(row)

      const amount = Math.round(money(row) * 100) / 100
      const currency = String(row.currency ?? '').trim() || 'N/A'
      const before = updated ? baselineOf(chain, row, carried) : null
      const previousAmount = before ? Math.round(money(before) * 100) / 100 : null
      const previousCurrency = before ? (String(before.currency ?? '').trim() || 'N/A') : null

      const line: SplitLine = {
        key: bookingKey(ref),
        ref: ref || '—',
        invoiceNumber: String(row.invoice_number ?? '—'),
        type: updated ? 'Updated' : 'New',
        agent: String(row.customer_name ?? '').trim() || '—',
        guest: String(row.guest_name ?? '').trim() || '—',
        currency,
        amount,
        firstOn: originDay,
        ageDays: originDay ? daysBetween(originDay, raisedDay) : null,
        revisions: chain.length,
        raisedAt: raisedAt.toISOString(),
        previousInvoice: before ? String(before.invoice_number ?? '—') : null,
        previousAmount,
        previousCurrency,
        amountChange: previousAmount !== null && previousCurrency === currency
          ? Math.round((amount - previousAmount) * 100) / 100
          : null,
        issuesInWindow: 1,
        changed: carried ? updated : updated && changedSinceOpening(chain, origin, window.end),
      }

      // Only a revision re-opens an older confirmation; an R0 raised today on
      // an older chain is neither side, as on the accounts side.
      if (carried && !updated) continue

      // One line per booking, on its latest document in the window — both
      // sides, as `todayBusiness()` and `oldAmendments()` do.
      const bucket = carried ? oldByBooking : todayByBooking
      const group = ref.toUpperCase()
      issued.set(`${carried ? 'O' : 'T'}:${group}`, (issued.get(`${carried ? 'O' : 'T'}:${group}`) ?? 0) + 1)
      const held = bucket.get(group)
      if (!held || Number(row.id) > Number(held.row.id)) {
        bucket.set(group, { row, line })
      }
    }

    todayByBooking.forEach((v, group) => { v.line.issuesInWindow = issued.get(`T:${group}`) ?? 1 })
    oldByBooking.forEach((v, group) => { v.line.issuesInWindow = issued.get(`O:${group}`) ?? 1 })

    const todayLines = Array.from(todayByBooking.values())
      .map(v => v.line)
      .sort((a, b) => a.type.localeCompare(b.type) || a.ref.localeCompare(b.ref))

    const oldLines = Array.from(oldByBooking.values()).map(v => v.line)
    oldLines.sort((a, b) => (b.ageDays ?? 0) - (a.ageDays ?? 0))

    const side = (lines: SplitLine[]): ActivitySplitSide => {
      const keys = Array.from(new Set(lines.map(l => l.key).filter(Boolean)))
      return { count: lines.length, lines, bookings: keys.length, keys }
    }

    const today = side(todayLines)
    const old = side(oldLines)

    const index: Record<string, 'today' | 'old'> = {}
    for (const key of today.keys) index[key] = 'today'
    for (const key of old.keys) if (!index[key]) index[key] = 'old'

    return { available: true, today, old, index }
  } catch (error) {
    return emptyActivitySplit(error instanceof Error ? error.message : String(error))
  }
}
