/**
 * The report email itself.
 *
 * Written for mail clients, not browsers: nested tables, a 680px shell that
 * degrades to full width on phones, and no flexbox, grid, float or positioning
 * — Outlook's Word renderer drops all four. The palette matches the ops
 * dashboard so the mail reads as part of the product rather than a machine dump.
 *
 * **Why classes and not pure inline styles.** A busy day produces ~1,300 table
 * cells. Fully inline, the repeated font stack and cell rules pushed the message
 * past 370 KB — and Gmail clips anything over ~102 KB behind a "View entire
 * message" link, which would hide the complaints section on exactly the days it
 * matters. The repetitive rules therefore live in a `<style>` block (element and
 * class selectors are the part of embedded CSS that Word *does* honour) and only
 * genuinely per-instance values — bar widths, pill colours, accent bars — stay
 * inline.
 */
import {
  formatReportDate, PERIOD_LABEL, shiftDate, type ReportWindow,
  dateInTz,
} from './report-window'
import {
  bar, C, compact, HERO, csvBlock, emptyNote, esc, FONT, kpiRow, money, moreNote, num,
  pill, section, shortDate, stamp, statusWord, STYLE_BLOCK, TABLE_CLOSE, tableOpen,
  td, trend, truncate,
} from './email-kit'
import type {
  BookingLine, ComplaintLine, CountryRow, ReadinessLine, ReconfirmStatusLine, ReportData, TourLine,
} from './report-data'
import { todayNewAndUpdated } from './report-data'
import { activitySection } from './activity-html'
import type { CountCheckSection, CountCheckTally } from './count-check'
import type { B2cBoardFilter, BoardDay, BoardRow, BoardSegment, BoardView } from './ops-board-digest'
import { B2C_INVOICED_SINCE } from './ops-board-digest'
import type { ReadinessCheck, ReadinessState } from '@/lib/booking-readiness'
import { driverBriefState, qcRoundState, ticketsSentState } from './ops-board-states'
import { RECONFIRM_DUE_DAYS } from '@/lib/reconfirm-delay-shared'
import type { AiCallsBlock, AiMailsBlock, AiMessagesBlock } from './ai-comms'

/** Mirrors `PHASE_LABEL` in te/call-report-data (kept local: that module reads the database). */
const AI_CALL_PHASE: Record<string, string> = { pre_tour: 'Pre-tour', on_tour: 'On-tour', post_tour: 'Post-tour' }

const SEVERITY_PILL: Record<string, string> = {
  high: pill('HIGH', '#ffffff', C.bad),
  medium: pill('MEDIUM', '#ffffff', C.warn),
  low: pill('LOW', '#ffffff', C.faint),
}

/**
 * The Hotel Only mark, for a booking row.
 *
 * Small and inline rather than a column of its own: it appears on a minority of
 * rows, and a mostly-empty column would cost width the checklist tables cannot
 * spare. Where it does appear it is the explanation for a row of dashes — those
 * checks are waived, not forgotten.
 */
function hotelOnlyPill(): string {
  return '<span class="pill" style="background:#fef3c7;color:#92400e;">HOTEL ONLY</span>'
}

/** Classed, not inline: this one renders on every booking row in three tables. */
function sourcePill(source: string): string {
  return source === 'B2C'
    ? '<span class="pill sc">B2C</span>'
    : '<span class="pill sb">B2B</span>'
}

// ─── Country breakdown table ──────────────────────────────────────────────────

function countryTable(rows: CountryRow[], opts: { showPax?: boolean; showChannel?: boolean } = {}): string {
  if (!rows.length) return emptyNote('No country activity in this period.')
  const max = Math.max(...rows.map(r => r.bookings))
  const showPax = opts.showPax !== false
  const showChannel = opts.showChannel !== false

  const headers = [
    { text: 'Country' },
    { text: 'Bookings', align: 'right', width: '70' },
    ...(showChannel ? [{ text: 'B2B', align: 'right', width: '45' }, { text: 'B2C', align: 'right', width: '45' }] : []),
    ...(showPax ? [{ text: 'Pax', align: 'right', width: '55' }] : []),
    { text: 'Share', width: '110' },
  ]

  const body = rows.map(r => `<tr>
    ${td(esc(r.label), { bold: true, color: C.ink })}
    ${td(num(r.bookings), { align: 'right', bold: true, color: C.ink })}
    ${showChannel ? td(num(r.b2b), { align: 'right', color: C.b2b }) : ''}
    ${showChannel ? td(num(r.b2c), { align: 'right', color: C.b2c }) : ''}
    ${showPax ? td(num(r.pax), { align: 'right' }) : ''}
    ${td(bar(r.bookings, max, C.brand))}
  </tr>`).join('')

  return tableOpen(headers) + body + TABLE_CLOSE
}

// ─── Sections ─────────────────────────────────────────────────────────────────

function createdSection(d: ReportData): string {
  const c = d.created
  const currencyNote = c.byCurrency.length
    ? c.byCurrency.slice(0, 3).map(x => money(x.total, x.currency)).join(' · ')
    : 'No quoted value recorded'

  // "New bookings" is the day's Today new & updated figure — this period's own
  // bookings plus the older confirmations edited in it, exactly as the accounts
  // invoice mail adds the day up — the same number the ribbon leads with.
  const sp = d.split
  const newBookings = newBookingsCount(d)
  // The ledger split is AHDS (B2B) only, so once it is read the B2B tile is
  // the same 27 new + 11 amended the New bookings tile adds up — not the
  // narrower set of confirmations AppleSystem raised in the window.
  const b2b = sp.available ? newBookings : c.channel.b2b
  // B2C is the accounts B2C invoice mail's own count — storefront orders placed
  // in the window plus older bookings amended in it (see b2c-day.ts). The old
  // figure here was AppleSystem's B2C channel, which is always ~0.
  const bc = d.b2cDay?.available ? d.b2cDay : null
  const b2c = bc ? bc.total : c.channel.b2c
  const total = b2b + b2c
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0)

  const kpis = kpiRow([
    {
      label: 'New bookings',
      value: num(total),
      note: `${num(b2b)} B2B + ${num(b2c)} B2C<br>${trend(c.total, c.previousTotal)}`,
      color: C.brand,
    },
    { label: 'B2B', value: num(b2b), note: sp.available ? `${num(sp.todayCount)} new &amp; same-day + ${num(sp.oldCount)} old amendments` : `${pct(b2b)}% of confirmations`, color: C.b2b },
    {
      label: 'B2C',
      value: num(b2c),
      note: bc
        ? `${num(bc.newCount)} new + ${num(bc.amendedCount)} amended${bc.cancelledCount ? ` + ${num(bc.cancelledCount)} cancelled` : ''}`
        : `${pct(c.channel.b2c)}% of ${sp.available ? 'files' : 'confirmations'}`,
      color: C.b2c,
    },
    { label: 'Pax booked', value: num(c.pax) },
  ])

  // The "How the N ledger-dated new bookings came in" intake-channel table was
  // removed from the mail at the desk's request (Nov 2026). The origin split
  // is still collected (`d.split.origins`) and stays in the CSV attachment.

  const value = `<div style="font:400 12px/1.6 ${FONT};color:${C.muted};padding:0 0 14px 0;"><strong style="color:${C.ink};">Quoted value</strong> &nbsp;${currencyNote}</div>`

  const list = c.bookings.length
    ? tableOpen([
        { text: 'Ref' }, { text: 'Src', width: '46' }, { text: 'Country' },
        { text: 'Agent' }, { text: 'Travel dates' }, { text: 'Pax', align: 'right', width: '45' },
        { text: 'Value', align: 'right' },
      ]) + c.bookings.map(b => `<tr>
        ${td(`<strong style="color:${C.ink};">${esc(b.bookingRef)}</strong>`, { nowrap: true })}
        ${td(sourcePill(b.source), { nowrap: true })}
        ${td(esc(b.countryLabel), { nowrap: true })}
        ${td(truncate(b.agent, 26))}
        ${td(`${shortDate(b.arrivalDate)} → ${shortDate(b.departureDate)}`, { nowrap: true })}
        ${td(num(b.pax), { align: 'right' })}
        ${td(b.quotedTotal !== null ? money(b.quotedTotal, b.currency) : '—', { align: 'right', nowrap: true })}
      </tr>`).join('') + TABLE_CLOSE + moreNote(c.bookings.length, c.total, 'bookings')
    : emptyNote('AppleSystem confirmed no bookings in this period.')

  const agents = c.byAgent.length > 1
    ? `<div style="padding-top:18px;"><div class="h3">Top sources</div>` +
      tableOpen([{ text: 'Agent / channel' }, { text: 'Bookings', align: 'right', width: '70' }, { text: 'Pax', align: 'right', width: '55' }]) +
      c.byAgent.map(a => `<tr>${td(truncate(a.agent, 40))}${td(num(a.bookings), { align: 'right', bold: true, color: C.ink })}${td(num(a.pax), { align: 'right' })}</tr>`).join('') +
      TABLE_CLOSE + '</div>'
    : ''

  // The "Counted: the N bookings AppleSystem confirmed…" explainer box was
  // removed from the mail at the desk's request (Nov 2026) — the KPI tiles
  // above already carry the new + amended split. Only the fallback warning
  // stays: when the ledger cannot be read the figure may not match the
  // accounts mails, and the reader must be told.
  const basisNote = c.basis === 'apple'
    ? ''
    : `<div style="background:${C.wash};border:1px solid ${C.line};border-radius:10px;padding:11px 13px;margin-bottom:14px;font:400 12px/1.6 ${FONT};color:${C.muted};">
         <strong style="color:${C.ink};">Counted: bookings filed in this system.</strong>
         The accounts Sync Ledger could not be read, so this period could not be cut to AppleSystem's own
         confirmations and this figure may not match the accounts mails.
       </div>`

  // Confirmed upstream, nothing here. The one finding in this section somebody
  // has to act on, so it is printed where the count is, not in a footnote.
  const missing = c.missingRefs.length
    ? `<div style="padding-top:18px;"><div class="h3">Confirmed upstream, not filed here — ${num(c.missingRefs.length)}</div>
         <div style="background:#fff5f5;border:1px solid ${C.bad};border-radius:10px;padding:11px 13px;font:400 12px/1.7 ${FONT};color:${C.ink};">
           ${c.missingRefs.map(r => `<strong>${esc(r)}</strong>`).join(' &nbsp;·&nbsp; ')}
         </div>
       </div>`
    : ''

  // The "Also filed here — not counted" table (bookings entered this period
  // against an earlier AppleSystem confirmation) was removed from the mail at
  // the desk's request (Nov 2026). The rows still go out in the CSV attachment.

  return section(
    'Bookings created',
    `${d.window.label} · confirmed by AppleSystem in this period`,
    C.brand,
    basisNote + kpis + value +
      `<div class="h3">Country-wise</div>${countryTable(c.byCountry)}` +
      `<div style="padding-top:18px;"><div class="h3">Booking detail</div>${list}</div>` +
      missing +
      b2cDayBlock(d) +
      agents,
  )
}

/**
 * Aahaas B2C bookings for the period — the same list, and the same count, as
 * the accounts "Daily Invoice Report — Aahaas (B2C)" mail: storefront orders
 * placed in the period (New) and older bookings re-issued in it (Amended).
 */
function b2cDayBlock(d: ReportData): string {
  const bc = d.b2cDay
  if (!bc) return ''
  if (!bc.available) {
    return `<div style="padding-top:18px;"><div class="h3">Aahaas B2C</div>${emptyNote('The storefront or the accounts ledger could not be read while this report was written, so the B2C bookings are not listed.')}</div>`
  }
  const kindPill = (k: 'New' | 'Amended' | 'Cancelled') => k === 'New'
    ? '<span class="pill" style="background:#dbeafe;color:#1e40af;">New</span>'
    : k === 'Cancelled'
      ? '<span class="pill" style="background:#fee2e2;color:#b91c1c;">Cancelled</span>'
      : '<span class="pill" style="background:#fef3c7;color:#92400e;">Amended</span>'
  const when = (l: (typeof bc.lines)[number]) => l.placedAt
    ? `placed ${esc(formatReportDate(l.placedAt.slice(0, 10)))} ${esc(l.placedAt.slice(11, 16))}`
    : l.raisedAt ? `re-issued ${esc(formatReportDate(l.raisedAt.slice(0, 10)))}` : '—'
  const rows = bc.lines.map((l, i) => `<tr>
    ${td(String(i + 1), { color: C.faint })}
    ${td(l.invoiceNumber
      ? `<strong style="color:${C.ink};">${esc(l.invoiceNumber)}</strong>`
      : `<strong style="color:${C.ink};">${esc(l.bookingRef)}</strong><div style="color:${C.bad};font-size:11px;">not invoiced yet</div>`, { nowrap: true })}
    ${td(kindPill(l.kind))}
    ${td(truncate(l.guest || l.customer, 34))}
    ${td(`<span style="font-size:11px;">${when(l)}</span>`, { nowrap: true, color: C.muted })}
    ${td(l.amount !== null && l.currency ? money(l.amount, l.currency) : '—', { align: 'right', nowrap: true, bold: true })}
  </tr>`).join('')
  const left = [
    bc.notInvoiced ? `${num(bc.notInvoiced)} order${bc.notInvoiced === 1 ? '' : 's'} placed but not invoiced (checkout attempts / unpaid links)` : '',
    bc.excluded.agent ? `${num(bc.excluded.agent)} agent-portal order${bc.excluded.agent === 1 ? '' : 's'} (Aahaas B2B Flights report)` : '',
    bc.excluded.amendmentOrders ? `${num(bc.excluded.amendmentOrders)} amendment re-order${bc.excluded.amendmentOrders === 1 ? '' : 's'} (counted on the original booking)` : '',
    bc.excluded.test ? `${num(bc.excluded.test)} test booking${bc.excluded.test === 1 ? '' : 's'}` : '',
  ].filter(Boolean)
  return `<div style="padding-top:18px;">
    <div class="h3">Aahaas B2C — ${num(bc.total)} booking${bc.total === 1 ? '' : 's'}
      &nbsp;<span class="pill" style="background:#dbeafe;color:#1e40af;">${num(bc.newCount)} new</span>
      <span class="pill" style="background:#fef3c7;color:#92400e;">${num(bc.amendedCount)} amended</span>${bc.cancelledCount ? `
      <span class="pill" style="background:#fee2e2;color:#b91c1c;">${num(bc.cancelledCount)} cancelled</span>` : ''}</div>
    ${bc.lines.length
      ? tableOpen([
          { text: '#', width: '22' }, { text: 'Invoice #' }, { text: 'Type', width: '70' },
          { text: 'Guest' }, { text: 'When' }, { text: 'Amount', align: 'right' },
        ]) + rows + TABLE_CLOSE
      : emptyNote('No Aahaas B2C invoice was raised for this period.')}
    <div class="more">Only bookings with a B2C invoice, counted as the accounts “Daily Invoice Report — Aahaas (B2C)” counts them — one line per booking, on its latest invoice: New = a storefront order placed in the period; Amended = a revised invoice (AHS-…R2), including older bookings re-issued in it; Cancelled = a cancellation invoice.${left.length ? ` Left out: ${left.map(esc).join(' · ')}.` : ''}</div>
  </div>`
}

/**
 * The count check — the block both daily mails lead with.
 *
 * The accounts system prints this same paragraph, from these same
 * `sync_ledger_entries` rows, under the same rule: one booking counts once, a
 * booking cancelled upstream is not owed an invoice, and a window nobody swept
 * reads "not checked" rather than "balanced". Printing it here too is the whole
 * point — the two mails land in one inbox minutes apart, and until now the
 * reader had no way to reconcile "42 new bookings" with "41 bookings · 41 P&Ls
 * · 41 invoices".
 *
 * Three things are stated that the accounts mail leaves out, because on this
 * side they are this system's job:
 *
 *  1. **the OPS column in full** — accounts folds a missing OPS booking into its
 *     "short" total; here it is the finding;
 *  2. **why the intake count differs** — every booking on either side of the
 *     difference is accounted for, so nobody has to reconstruct it;
 *  3. **what accounts issued** — the larger headline figure (invoices raised
 *     today, most of them amendments to older bookings) with the sentence
 *     saying why it is *supposed* to be larger than the day's confirmations.
 */
export function renderCountCheckBlock(cc: CountCheckSection): string {
  return countCheckSection({ countCheck: cc } as ReportData)
}

function countCheckSection(d: ReportData): string {
  const cc: CountCheckSection = d.countCheck

  if (!cc.available) {
    return section(
      'Count check',
      'Apple System · OPS · P&L · invoice — the same four numbers accounts reports',
      C.faint,
      emptyNote(cc.error ?? 'The accounts Sync Ledger could not be read for this period.'),
    )
  }

  const unswept = cc.sweptAt === null
  const accent = unswept ? C.faint : cc.balanced ? C.good : C.bad

  // "Nothing was checked" and "everything balanced" produce identical counts, so
  // the sweep stamp — not the arithmetic — decides which of the two this is.
  const verdict = unswept
    ? `<div style="background:${C.wash};border:1px solid ${C.line};border-radius:10px;padding:12px 14px;margin-bottom:14px;">
         <div style="font:800 14px/1.4 ${FONT};color:${C.body};">Not checked — the Sync Ledger has not swept this period</div>
         <div style="font:400 12px/1.6 ${FONT};color:${C.muted};padding-top:4px;">
           Nothing below has been compared against the Apple System or the storefront. Start the sync check on the accounts system under Settings → Fetching.
         </div>
       </div>`
    : cc.balanced
      ? `<div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
           <div style="font:800 14px/1.4 ${FONT};color:#065f46;">${esc(cc.headline)}</div>
           <div style="font:400 12px/1.6 ${FONT};color:#047857;padding-top:4px;">
             Every confirmation raised upstream in this period is a booking here, a P&amp;L and an invoice in accounts. The accounts report for this day carries the identical figures.
           </div>
         </div>`
      : `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
           <div style="font:800 14px/1.4 ${FONT};color:#991b1b;">${esc(cc.headline)}</div>
           <div style="font:400 12px/1.6 ${FONT};color:#b91c1c;padding-top:4px;">
             The figures in this report are therefore incomplete — the missing rows exist upstream with nothing raised against them yet. The Sync Ledger on the accounts system lists each one by reference and can raise what is missing.
           </div>
         </div>`

  const row = (t: CountCheckTally): string => {
    const short = t.pnlShort + t.invoiceShort + t.bookingShort
    const aside: string[] = []
    if (t.cancelled > 0) aside.push(`${num(t.cancelled)} cancelled`)
    if (t.notBillable > 0) aside.push(`${num(t.notBillable)} settle to zero`)

    const label = `<strong style="color:${C.ink};">${esc(t.label)}</strong>` +
      (aside.length ? `<div class="more" style="padding-top:2px;">${esc(aside.join(' · '))} — not owed an invoice</div>` : '')

    if (t.status === 'unchecked') {
      return `<tr>${td(label)}<td align="right" colspan="5" class="c" style="color:${C.warn};">not checked in this window</td></tr>`
    }

    return `<tr>
      ${td(label)}
      ${td(num(t.upstream), { align: 'right', bold: true, color: C.ink })}
      ${td(t.channel === 'b2c' ? '—' : num(t.bookings), { align: 'right', color: t.bookingShort > 0 ? C.bad : C.body })}
      ${td(num(t.pnls), { align: 'right', color: t.pnlShort > 0 ? C.bad : C.body })}
      ${td(num(t.invoices), { align: 'right', color: t.invoiceShort > 0 ? C.bad : C.body })}
      ${td(short > 0 ? num(short) : '—', { align: 'right', bold: true, color: short > 0 ? C.bad : C.good })}
    </tr>`
  }

  const b2cUpstream = cc.channels.find(c => c.channel === 'b2c')?.upstream ?? 0

  const table = tableOpen([
    { text: 'Business' },
    { text: 'Upstream', align: 'right', width: '78' },
    { text: 'OPS', align: 'right', width: '62' },
    { text: 'P&Ls', align: 'right', width: '62' },
    { text: 'Invoices', align: 'right', width: '72' },
    { text: 'Short', align: 'right', width: '62' },
  ]) + cc.channels.map(row).join('') +
    (cc.channels.length > 1 ? row({ ...cc.overall, label: 'Both businesses' }) : '') +
    TABLE_CLOSE +
    // Without this the aggregate row reads as a shortfall it is not: the
    // storefront files its own order, so its confirmations count upstream and
    // are never owed a booking on this side. The Short column already knows.
    (b2cUpstream > 0
      ? `<div class="more">The OPS column has no Aahaas B2C row — the storefront files its own order, so those ${num(b2cUpstream)} confirmation${b2cUpstream === 1 ? ' is' : 's are'} never owed a booking in this system. They are still owed a P&amp;L and an invoice, and are counted as such.</div>`
      : '')

  // ── This report's own intake, lined up against the confirmations ──────────
  const i = cc.intake
  const intake = i
    ? `<div style="padding-top:18px;">
         <div class="h3">This system filed ${num(i.opsCreated)} B2B booking${i.opsCreated === 1 ? '' : 's'} in this period — here is how that meets the ${num(cc.channels.find(c => c.channel === 'as')?.upstream ?? 0)} confirmation${(cc.channels.find(c => c.channel === 'as')?.upstream ?? 0) === 1 ? '' : 's'} the report counts</div>` +
       tableOpen([{ text: 'Where the difference is' }, { text: 'Bookings', align: 'right', width: '80' }, { text: 'Action', width: '210' }]) +
       [
         ['Created here, confirmed upstream in this period', i.matched, 'Nothing to do — these are the same bookings, counted on both sides.', C.good],
         ['Created here against an earlier confirmation', i.earlierConfirmations, 'Correct. Listed above as “also filed here”, and not counted — it is another day’s business.', C.body],
         ['Confirmed in this period, filed here after midnight', i.enteredLater, 'Correct, and counted above: the confirmation is this period’s, the filing clock is not.', C.body],
         ['Confirmed upstream, nothing here', i.missing, 'The reconciler retries every 15 minutes; still listed tomorrow means it needs a person.', C.bad],
       ].map(([label, value, action, color]) => `<tr>
         ${td(esc(String(label)))}
         ${td(num(Number(value)), { align: 'right', bold: true, color: Number(value) > 0 ? String(color) : C.faint })}
         ${td(`<span style="color:${C.muted};">${esc(String(action))}</span>`)}
       </tr>`).join('') + TABLE_CLOSE +
       (i.missingRefs.length
         ? `<div class="more" style="color:${C.bad};">Missing: ${esc(i.missingRefs.slice(0, 12).join(', '))}${i.missingRefs.length > 12 ? ` and ${num(i.missingRefs.length - 12)} more` : ''}.</div>`
         : '') +
       '</div>'
    : ''

  // ── What accounts issued, which is a different question on purpose ────────
  const a = cc.activity
  const activity = a
    ? `<div style="padding-top:18px;">
         <div class="h3">What accounts issued in this period</div>` +
       kpiRow([
         // AHDS leads, because that is the book the accounts invoice mail
         // reports on its own — this tile is the figure a reader is holding
         // that mail up against.
         { label: 'AHDS invoices', value: num(a.ahds.invoiceBookings), note: `${num(a.ahds.invoicesNew)} new · ${num(a.ahds.invoicesAmended)} amended`, color: C.b2b },
         { label: 'All invoices', value: num(a.invoiceBookings), note: `${num(a.invoiceBookings - a.ahds.invoiceBookings)} Aahaas B2C` },
         { label: 'New', value: num(a.invoicesNew), note: 'first bill for the booking', color: C.good },
         { label: 'Amended', value: num(a.invoicesAmended), note: 're-issued', color: C.warn },
         { label: 'Cancelled', value: num(a.invoicesCancelled), note: 'fee billed', color: a.invoicesCancelled ? C.bad : C.ink },
         { label: 'P&Ls written', value: num(a.pnlBookings), note: `${num(a.pnlDocuments)} row${a.pnlDocuments === 1 ? '' : 's'}` },
       ]) +
       `<div class="more">One booking counted once, on the invoice’s own creation date — ${num(a.invoiceDocuments)} document${a.invoiceDocuments === 1 ? '' : 's'} were written for them once revisions are included. This is <strong>not</strong> the count check above and is not meant to equal it: an invoice raised today for a booking confirmed last week is correct, not a discrepancy. That is the whole of the difference between “${num(a.ahds.invoiceBookings)} invoices” in the accounts mail and “${num(cc.channels.find(c => c.channel === 'as')?.upstream ?? 0)} confirmations” in the check above — most of today’s billing is amendments to bookings raised on earlier days.</div>
       </div>`
    : ''

  // ── Test bookings, left out of every figure above ─────────────────────────
  const tx = cc.testExcluded
  const testBlock = tx && (tx.count > 0 || tx.active > 0)
    ? `<div class="more" style="color:#6d28d9;">&#9879; <strong>${num(tx.count)} test booking${tx.count === 1 ? '' : 's'}</strong> in this period ${tx.count === 1 ? 'is' : 'are'} left out of every count above${tx.refs.length ? ` (${esc(tx.refs.slice(0, 12).join(', '))}${tx.refs.length > 12 ? ` and ${num(tx.refs.length - 12)} more` : ''})` : ''} · ${num(tx.active)} marked as test in total, on the shared Test Bookings register.</div>`
    : ''

  const provenance = unswept
    ? ''
    : `<div class="more">Last checked ${stamp(cc.sweptAt as string)} · one booking is counted once on every side; invoice revisions are not counted again. Source: the accounts Sync Ledger — the same rows the accounts report for this day was built from.</div>`

  return section(
    'Count check',
    'Apple System · OPS · P&L · invoice — the same four numbers accounts reports',
    accent,
    verdict + table + testBlock + intake + activity + provenance,
  )
}

/**
 * AppleSystem parity — the integrity gate.
 *
 * Deliberately the shortest section in the mail and deliberately the loudest
 * when it fails. On a healthy day it is two matching numbers and a green line
 * saying so, which is the entire point: someone scanning the report at 6 AM
 * should be able to satisfy themselves in one glance that nothing was dropped
 * between the two systems overnight. On an unhealthy day it names the
 * confirmations that are missing, because a count nobody can act on is not a
 * finding.
 */
function paritySection(d: ReportData): string {
  const p = d.parity

  if (!p.available) {
    return section(
      'AppleSystem parity',
      'Confirmed upstream vs held here',
      C.faint,
      emptyNote(p.note ?? 'No reconciliation data is available for this period.'),
    )
  }

  const accent = p.inParity ? C.good : C.bad
  const verdict = p.inParity
    ? `<div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
         <div style="font:800 14px/1.4 ${FONT};color:#065f46;">In parity — every confirmation is in the system</div>
         <div style="font:400 12px/1.6 ${FONT};color:#047857;padding-top:4px;">
           AppleSystem confirmed ${num(p.upstreamConfirmed)} booking${p.upstreamConfirmed === 1 ? '' : 's'} in this period and the booking system holds all ${num(p.systemHeld)}.
         </div>
       </div>`
    : `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
         <div style="font:800 14px/1.4 ${FONT};color:#991b1b;">${num(p.missing)} confirmation${p.missing === 1 ? '' : 's'} missing from the booking system</div>
         <div style="font:400 12px/1.6 ${FONT};color:#b91c1c;padding-top:4px;">
           AppleSystem confirmed ${num(p.upstreamConfirmed)}; this system holds ${num(p.systemHeld)}. The reconciler retries every 15 minutes — if the same reference is still listed tomorrow, the quotation needs looking at by hand.
         </div>
       </div>`

  const kpis = kpiRow([
    { label: 'AppleSystem confirmed', value: num(p.upstreamConfirmed), note: 'status 2, by create date' },
    { label: 'Created in system', value: num(p.systemHeld), note: p.inParity ? 'complete' : `${num(p.missing)} short`, color: accent },
    { label: 'Imported by automation', value: num(p.createdByAutomation), note: 'of the above' },
    { label: 'Refreshed', value: num(p.refreshed), note: 'amended upstream' },
    { label: 'Auto-cancelled', value: num(p.cancelled), note: 'withdrawn upstream', color: p.cancelled ? C.warn : C.ink },
  ])

  const gapList = p.gaps.length
    ? `<div style="padding-top:14px;"><div class="h3">Not in the booking system</div>` +
      tableOpen([{ text: 'Reference' }, { text: 'Confirmed on', align: 'right', width: '120' }]) +
      p.gaps.slice(0, 25).map(g => `<tr>
        ${td(`<strong style="color:${C.bad};">${esc(g.ref)}</strong>`, { nowrap: true })}
        ${td(shortDate(g.date), { align: 'right', nowrap: true })}
      </tr>`).join('') + TABLE_CLOSE +
      moreNote(Math.min(25, p.gaps.length), p.gaps.length, 'gaps') + '</div>'
    : ''

  const cancelList = p.cancellations.length
    ? `<div style="padding-top:18px;"><div class="h3">Cancelled — no longer confirmed in AppleSystem</div>` +
      tableOpen([
        { text: 'Ref' }, { text: 'Was', width: '150' },
        { text: 'Upstream status', align: 'right', width: '110' }, { text: 'At', align: 'right', width: '110' },
      ]) +
      p.cancellations.map(c => `<tr>
        ${td(`<strong style="color:${C.ink};">${esc(c.ref)}</strong>`, { nowrap: true })}
        ${td(statusWord(c.prevStatus))}
        ${td(esc(c.upstreamStatus), { align: 'right' })}
        ${td(stamp(c.at), { align: 'right', nowrap: true })}
      </tr>`).join('') + TABLE_CLOSE +
      `<div class="more">Nothing was deleted — each booking keeps the status it held, so a cancellation made in error is one field away from being undone.</div></div>`
    : ''

  const flagged = p.flagged
    ? `<div style="padding-top:14px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:12px 14px;margin-top:14px;">
         <div style="font:700 12px/1.5 ${FONT};color:#92400e;">${num(p.flagged)} withdrawn upstream but left for a person</div>
         <div style="font:400 12px/1.6 ${FONT};color:#b45309;padding-top:3px;">
           These tours have already started, so they were not cancelled automatically. They need a decision.
         </div>
       </div>`
    : ''

  const errors = p.errors
    ? `<div class="more" style="color:${C.warn};">${num(p.errors)} import or refresh error${p.errors === 1 ? '' : 's'} were retried during the period.</div>`
    : ''

  const byDate = p.byDate.length > 1
    ? `<div style="padding-top:18px;"><div class="h3">Day by day</div>` +
      tableOpen([
        { text: 'Date' }, { text: 'AppleSystem', align: 'right', width: '95' },
        { text: 'In system', align: 'right', width: '85' }, { text: 'Missing', align: 'right', width: '75' },
      ]) +
      p.byDate.map(b => `<tr>
        ${td(shortDate(b.date), { nowrap: true })}
        ${td(num(b.upstreamConfirmed), { align: 'right' })}
        ${td(num(b.systemHeld), { align: 'right', bold: true, color: C.ink })}
        ${td(b.missing ? num(b.missing) : '—', { align: 'right', bold: b.missing > 0, color: b.missing ? C.bad : C.faint })}
      </tr>`).join('') + TABLE_CLOSE + '</div>'
    : ''

  const provenance = [
    p.source === 'ledger' ? (p.note ?? 'Figures taken from the last reconciliation, not a live check.') : '',
    p.lastRunAt ? `Last reconciled ${stamp(p.lastRunAt)} · ${num(p.runs)} run${p.runs === 1 ? '' : 's'} covered this period.` : '',
  ].filter(Boolean).join(' ')

  return section(
    'AppleSystem parity',
    'Confirmed upstream vs held here — these two numbers must match',
    accent,
    verdict + kpis + gapList + cancelList + flagged + errors + byDate +
      (provenance ? `<div class="more">${esc(provenance)}</div>` : ''),
  )
}

function onGroundSection(d: ReportData): string {
  const g = d.onGround

  const kpis = kpiRow([
    { label: 'Tours on ground', value: num(g.total), color: C.brand },
    { label: 'Guests in-country', value: num(g.pax) },
    { label: 'Arriving today', value: num(g.arrivingToday), color: C.good },
    { label: 'Departing today', value: num(g.departingToday), color: C.warn },
  ])

  const list = g.tours.length
    ? tableOpen([
        { text: 'Ref' }, { text: 'Src', width: '46' }, { text: 'Country' },
        { text: 'Lead guest' }, { text: 'Day', align: 'center', width: '60' },
        { text: 'Pax', align: 'right', width: '45' }, { text: 'Status' },
      ]) + g.tours.map((t: TourLine) => {
        const arriving = t.arrivalDate === g.date
        const departing = t.departureDate === g.date
        const dayCell = arriving
          ? pill('ARRIVES', '#ffffff', C.good)
          : departing
            ? pill('DEPARTS', '#ffffff', C.warn)
            : `${t.dayNo}/${t.totalDays}`
        return `<tr>
          ${td(`<strong style="color:${C.ink};">${esc(t.bookingRef)}</strong>${t.hotelOnly ? ` ${hotelOnlyPill()}` : ''}`, { nowrap: true })}
          ${td(sourcePill(t.source), { nowrap: true })}
          ${td(esc(t.countryLabel), { nowrap: true })}
          ${td(truncate(t.leadPassenger ?? t.destination, 24))}
          ${td(dayCell, { align: 'center', nowrap: true })}
          ${td(num(t.pax), { align: 'right' })}
          ${td(esc(statusWord(t.status)), { nowrap: true, color: C.muted })}
        </tr>`
      }).join('') + TABLE_CLOSE + moreNote(g.tours.length, g.total, 'tours')
    : emptyNote('No tours are on the ground today.')

  return section(
    'On ground today',
    `${formatReportDate(g.date, { weekday: true })} · live tours by country`,
    C.b2b,
    kpis +
      `<div class="h3">Country-wise</div>${countryTable(g.byCountry)}` +
      `<div style="padding-top:18px;"><div class="h3">Tour detail</div>${list}</div>`,
  )
}

/**
 * One checklist cell. Green when done, amber part-done, red outstanding, grey
 * when the check does not apply — every cell also carries the words, so colour
 * is never the only signal.
 *
 * Classed rather than inline-styled: this cell is emitted four times per row and
 * the inline palette alone cost ~7 KB on a busy day, which is real money against
 * Gmail's ~102 KB clipping threshold (see the note at the top of this file).
 */
function checkCell(c: ReadinessCheck): string {
  const cls = c.state === 'DONE' ? 'ok' : c.state === 'PARTIAL' ? 'wn' : 'bd'
  if (c.state === 'NA') return `<span class="na">${esc(c.short === 'None' ? 'None' : '—')}</span>`
  return `<span class="pill ${cls}">${esc(c.short === 'Confirmed' ? 'DONE' : c.short)}</span>`
}

/**
 * The blocking checks on one booking, spelled out — "Client not confirmed",
 * "3 of 5 transfers still need a driver". QC never appears: it is an internal
 * sign-off that does not stop the guest landing, so it is reported separately
 * rather than mixed into tomorrow's chase list.
 */
function outstandingReasons(b: ReadinessLine): string {
  const parts: { label: string; check: ReadinessCheck }[] = [
    { label: 'Client', check: b.readiness.client },
    { label: 'Drivers', check: b.readiness.driver },
    { label: 'Tickets', check: b.readiness.tickets },
  ].filter(p => p.check.state === 'PENDING' || p.check.state === 'PARTIAL')

  if (!parts.length) return `<span style="color:${C.good};">Nothing blocking</span>`

  // The recorded D-10 reason, appended once under the checks rather than beside
  // the client line it explains — it accounts for the file as a whole, and the
  // desk reading this list needs it before it decides who to ring.
  const why = b.delay
    ? `<div style="padding:3px 0 0 0;">
         <strong style="color:${C.warn};">Reason:</strong>
         <span style="color:${C.body};">${esc(b.delay.reasonLabel)}${b.delay.note ? ` — ${truncate(b.delay.note, 110)}` : ''}</span>
         <span style="color:${C.faint};font-size:11px;">${esc(
           b.delay.stale ? ` (recorded ${b.delay.ageDays}d ago — not refreshed)` : ` (${b.delay.recordedBy ?? 'recorded'})`,
         )}</span>
       </div>`
    : ''

  return parts.map(p => {
    const colour = p.check.state === 'PARTIAL' ? C.warn : C.bad
    return `<div style="padding:1px 0;">
      <strong style="color:${colour};">${esc(p.label)}:</strong>
      <span style="color:${C.body};">${esc(p.check.detail)}</span>
    </div>`
  }).join('') + why
}

/**
 * Splits an arrival list into a B2B block and a B2C block, each under its own
 * channel pill and count.
 *
 * The two are worked by different desks — trade bookings by the agent-facing
 * team, direct guests by the B2C desk — and a single mixed table buries the
 * handful of B2C tours among dozens of B2B refs. Order within each block is
 * whatever the caller sorted by; only the grouping happens here. A channel with
 * no arrivals emits nothing rather than an empty table.
 */
function byChannel<T extends { source: string }>(
  lines: T[],
  render: (rows: T[], source: 'B2B' | 'B2C') => string,
): string {
  return (['B2B', 'B2C'] as const).map(source => {
    const rows = lines.filter(l => l.source === source)
    if (!rows.length) return ''
    return `<div style="padding-top:14px;">
      <div style="padding-bottom:6px;">${sourcePill(source)}
        <span style="font:700 12px/1.4 ${FONT};color:${C.muted};">${num(rows.length)} tour${rows.length === 1 ? '' : 's'}</span>
      </div>
      ${render(rows, source)}
    </div>`
  }).join('')
}

/**
 * Tomorrow's not-ready arrivals, one row each with the reason. The banner above
 * says how many; this says which, and what to do about them — the desk has one
 * day left on these, so they get the detail the three-day table cannot afford.
 */
function tomorrowGapTable(lines: ReadinessLine[]): string {
  if (!lines.length) return ''
  const table = (rows: ReadinessLine[]) =>
    tableOpen([
      { text: 'Ref' }, { text: 'Country' },
      { text: 'Pax', align: 'right', width: '40' },
      { text: 'Outstanding' }, { text: 'QC', align: 'center', width: '80' },
    ]) + rows.map(b => `<tr>
      ${td(`<strong style="color:${C.ink};">${esc(b.bookingRef)}</strong>${b.hotelOnly ? ` ${hotelOnlyPill()}` : ''}${b.leadPassenger ? `<div style="color:${C.faint};font-size:11px;">${truncate(b.leadPassenger, 22)}</div>` : ''}`, { nowrap: true })}
      ${td(esc(b.countryLabel), { nowrap: true })}
      ${td(num(b.pax), { align: 'right' })}
      ${td(outstandingReasons(b))}
      ${td(checkCell(b.readiness.qc), { align: 'center', nowrap: true })}
    </tr>`).join('') + TABLE_CLOSE

  return `<div style="padding-top:18px;">
    <div class="h3">Tomorrow — what is missing, tour by tour</div>
    ${byChannel(lines, table)}
    <div class="more">QC is shown for information only — a tour waiting on QC alone is counted as ready.</div>
  </div>`
}

// ─── Shared visual pieces for the D-3 and reconfirmation sections ─────────────

/**
 * A stacked progress bar — one segment per part, widths proportional to value.
 * Tables rather than divs, so Outlook keeps the segments side by side.
 */
function segBar(parts: { value: number; color: string }[], height = 10): string {
  const total = parts.reduce((s, p) => s + p.value, 0)
  const cell = (width: number, color: string) =>
    `<td width="${width}%" style="background:${color};height:${height}px;line-height:${height}px;font-size:0;">&nbsp;</td>`
  const cells = total
    ? parts.filter(p => p.value > 0).map(p => cell(Math.max(2, Math.round((p.value / total) * 100)), p.color)).join('')
    : cell(100, C.line)
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-radius:999px;overflow:hidden;"><tr>${cells}</tr></table>`
}

/** A coloured dot and a label, for the legend under a `segBar`. */
function legendDot(color: string, label: string, value: number): string {
  return `<span style="display:inline-block;padding:0 14px 0 0;font:400 11px/1.8 ${FONT};color:${C.muted};white-space:nowrap;"><span style="color:${color};font-size:13px;">&#9679;</span> ${esc(label)} <strong style="color:${C.ink};">${num(value)}</strong></span>`
}

/** "D-1" / "D-2" / "D-3" — red for tomorrow, amber the day after, blue beyond. */
function dayTag(days: number): string {
  const [bg, fg] = days <= 1 ? ['#fef2f2', '#991b1b'] : days === 2 ? ['#fffbeb', '#92400e'] : ['#eff6ff', '#1e40af']
  return `<span class="pill" style="background:${bg};color:${fg};">D-${Math.max(0, days)}</span>`
}

/** The ref with the lead guest under it — the first cell of every booking row. */
function refCell(ref: string, guest: string | null | undefined): string {
  return `<strong style="color:${C.ink};">${esc(ref)}</strong>${guest ? `<div style="color:${C.faint};font-size:11px;">${truncate(guest, 22)}</div>` : ''}`
}

/**
 * "Left out: 2 cancelled · 1 accommodation only". Says what was removed from a
 * section and why, so a smaller number than yesterday is not read as lost data.
 */
function leftOutNote(parts: { n: number; what: string }[]): string {
  const shown = parts.filter(p => p.n > 0)
  if (!shown.length) return ''
  return `<div class="more">Left out of this section: ${shown.map(p => `<strong>${num(p.n)}</strong> ${esc(p.what)}`).join(' · ')}.</div>`
}

/**
 * The hero card: one big "X of Y" with a stacked bar and legend under it.
 * Used by both the D-3 driver and the reconfirmation sections so they read as
 * one family.
 */
function heroMeter(opts: {
  label: string
  value: number
  of: number
  unit: string
  color: string
  side?: { label: string; value: string; color?: string }
  parts: { value: number; color: string; label: string }[]
}): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="kpi" style="margin-bottom:14px;">
    <tr><td style="padding:16px 18px 14px 18px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td valign="bottom">
          <div class="kpi-l">${esc(opts.label)}</div>
          <div style="font:800 34px/1.1 ${FONT};color:${opts.color};letter-spacing:-.02em;padding-top:6px;">${num(opts.value)}<span style="font:700 15px/1 ${FONT};color:${C.faint};"> / ${num(opts.of)} ${esc(opts.unit)}</span></div>
        </td>
        ${opts.side ? `<td valign="bottom" align="right">
          <div class="kpi-l">${esc(opts.side.label)}</div>
          <div style="font:800 22px/1.2 ${FONT};color:${opts.side.color ?? C.ink};padding-top:6px;">${opts.side.value}</div>
        </td>` : ''}
      </tr></table>
      <div style="padding-top:12px;">${segBar(opts.parts)}</div>
      <div style="padding-top:8px;">${opts.parts.map(p => legendDot(p.color, p.label, p.value)).join('')}</div>
    </td></tr>
  </table>`
}

// ─── D-3 / D-10 driver allocation ─────────────────────────────────────────────

/**
 * Driver Allocation — who has a driver for the next N days of arrivals.
 *
 * Rendered twice: D-3 (tomorrow to D-3, day cards, full work list) and D-10
 * (tomorrow to D-10, a day-by-day table, work list for D-4 onwards because the
 * D-3 section directly above already lists the first three days).
 *
 * A tour counts as allocated once at least one movement on its chart has a
 * driver or vendor — the rule lives in `driverCheck()`. Only tours we actually
 * move are on it: cancelled files and accommodation-only bookings are removed
 * in `collectReadiness`, and a tour whose agenda has no transfer is counted
 * apart. The section ends by saying how many of each were left out, so a
 * smaller number is never mistaken for lost data.
 */
function driverAllocationSection(d: ReportData, horizon: 'D3' | 'D10', opts: { d3Shown?: boolean } = {}): string {
  const a = horizon === 'D3' ? d.readiness.drivers : d.readiness.drivers10
  const open = a.partial + a.pending
  const pct = a.tours ? Math.round((a.allocated / a.tours) * 100) : 100
  const tag = `D-${a.days}`

  const parts = [
    { value: a.allocated, color: C.good, label: 'Allocated' },
    ...(a.partial ? [{ value: a.partial, color: C.warn, label: 'Part-allocated' }] : []),
    { value: a.pending, color: C.bad, label: 'No driver / vendor yet' },
  ]
  const hero = heroMeter({
    label: `Tours with a driver or vendor · ${pct}%`,
    value: a.allocated,
    of: a.tours,
    unit: a.tours === 1 ? 'tour' : 'tours',
    color: open ? (pct >= 80 ? C.warn : C.bad) : C.good,
    side: {
      label: open ? 'Still to allocate' : 'All allocated',
      value: open
        ? `${num(open)}<span style="font:700 13px/1 ${FONT};color:${C.faint};"> tour${open === 1 ? '' : 's'}</span>`
        : '&#10003;',
      color: open ? C.bad : C.good,
    },
    parts,
  })

  const dayEdge = (day: ReportData['readiness']['drivers']['byDay'][number]) => {
    const dayOpen = day.partial + day.pending
    return !day.tours ? C.line : dayOpen ? (day.tag === 'D-1' ? C.bad : C.warn) : C.good
  }
  const dayLabel = (day: ReportData['readiness']['drivers']['byDay'][number]) =>
    day.label === 'Tomorrow' ? `Tomorrow ${formatReportDate(day.date)}` : day.label

  // D-3: one card per day. Tomorrow is the one with no slack, so it gets the red
  // edge whenever anything on it is still open.
  const dayCards = () => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 -5px 6px -5px;"><tr>${
    a.byDay.map(day => {
      const dayOpen = day.partial + day.pending
      return `<td width="${Math.floor(100 / a.byDay.length)}%" valign="top" style="padding:0 5px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="kpi" style="border-top:3px solid ${dayEdge(day)};">
          <tr><td style="padding:11px 12px;">
            <div class="kpi-l">${esc(day.tag)} · ${esc(dayLabel(day))}</div>
            <div style="font:800 22px/1.2 ${FONT};color:${C.ink};padding-top:6px;">${num(day.allocated)}<span style="font:700 12px/1 ${FONT};color:${C.faint};"> / ${num(day.tours)} allocated</span></div>
            <div style="padding-top:8px;">${segBar([
              { value: day.allocated, color: C.good },
              { value: day.partial, color: C.warn },
              { value: day.pending, color: C.bad },
            ], 6)}</div>
            <div class="kpi-n">${day.tours
              ? (dayOpen ? `<strong style="color:${C.bad};">${num(dayOpen)} need a driver</strong>` : 'All tours allocated')
              : 'No tours with transfers'}</div>
          </td></tr>
        </table>
      </td>`
    }).join('')
  }</tr></table>`

  // D-10: ten cards would not fit a 680px mail, so the days become rows — each
  // with its own bar, so the week reads as a heat strip from top to bottom.
  const dayTable = () => {
    const rows = a.byDay.map(day => {
      const dayOpen = day.partial + day.pending
      const dayPct = day.tours ? Math.round((day.allocated / day.tours) * 100) : null
      return `<tr>
        <td class="c nw" style="border-left:3px solid ${dayEdge(day)};">${dayTag(Number(day.tag.slice(2)))}</td>
        ${td(esc(dayLabel(day)), { nowrap: true, color: C.ink })}
        ${td(num(day.tours), { align: 'right', bold: true })}
        ${td(num(day.allocated), { align: 'right', color: C.good, bold: true })}
        ${td(dayOpen ? num(dayOpen) : '—', { align: 'right', color: dayOpen ? C.bad : C.faint, bold: !!dayOpen })}
        ${td(day.tours ? segBar([
          { value: day.allocated, color: C.good },
          { value: day.partial, color: C.warn },
          { value: day.pending, color: C.bad },
        ], 8) : '<span class="sub">no tours</span>')}
        ${td(dayPct === null ? '' : `<strong style="color:${dayPct === 100 ? C.good : dayPct >= 80 ? C.warn : C.bad};">${dayPct}%</strong>`, { align: 'right', nowrap: true })}
      </tr>`
    }).join('')
    return `<div style="padding-bottom:6px;"><div class="h3">Day by day</div>` +
      tableOpen([
        { text: 'Day', width: '52' }, { text: 'Date' },
        { text: 'Tours', align: 'right', width: '46' }, { text: 'Done', align: 'right', width: '46' },
        { text: 'Open', align: 'right', width: '46' }, { text: 'Progress', width: '150' }, { text: '%', align: 'right', width: '40' },
      ]) + rows + TABLE_CLOSE + '</div>'
  }

  const coverage = (b: ReadinessLine) => {
    const c = b.readiness.driver
    // Longer labels ("No agenda · not reconfirmed") wrap inside the pill rather
    // than pushing the table wider than the mail.
    if (!c.required) return `<span class="pill bd" style="white-space:normal;">${esc(c.short)}</span>`
    return `<table role="presentation" width="110" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="70" style="padding-right:8px;">${segBar([
        { value: c.done, color: c.state === 'DONE' ? C.good : C.warn },
        { value: c.required - c.done, color: '#fecaca' },
      ], 6)}</td>
      <td class="nw" style="font:700 12px/1 ${FONT};color:${c.state === 'DONE' ? C.good : c.state === 'PARTIAL' ? C.warn : C.bad};">${num(c.done)}/${num(c.required)}</td>
    </tr></table>`
  }

  // The D-10 list skips D-1..D-3 when the D-3 section is in the same mail —
  // the desk would otherwise read the same refs twice in a row.
  const skipFirst = horizon === 'D10' && opts.d3Shown
  // Filtered from the uncapped list, then cut to the same cap the D-3 list
  // uses — filtering the capped list would lose D-4+ tours behind D-1..D-3.
  const outstanding = skipFirst
    ? a.all.filter(b => b.readiness.driver.state !== 'DONE' && b.daysToArrival > d.readiness.drivers.days).slice(0, Math.max(1, a.outstanding.length))
    : a.outstanding
  const outstandingTotal = skipFirst ? open - (d.readiness.drivers.partial + d.readiness.drivers.pending) : open
  const listTitle = skipFirst
    ? `Needs a driver, D-${d.readiness.drivers.days + 1} to ${tag}: ${num(outstandingTotal)} tour${outstandingTotal === 1 ? '' : 's'}`
    : `Needs a driver: ${num(open)} tour${open === 1 ? '' : 's'}`

  const outstandingTable = outstanding.length
    ? `<div style="padding-top:16px;"><div class="h3">${esc(listTitle)}</div>` +
      tableOpen([
        { text: 'Ref' }, { text: 'Day', align: 'center', width: '48' }, { text: 'Channel', width: '56' },
        { text: 'Country' }, { text: 'Pax', align: 'right', width: '36' },
        { text: 'Movements', width: '110' }, { text: 'What is missing' },
      ]) + outstanding.map(b => `<tr>
        ${td(refCell(b.bookingRef, b.leadPassenger ?? b.destination), { nowrap: true })}
        ${td(dayTag(b.daysToArrival), { align: 'center' })}
        ${td(sourcePill(b.source))}
        ${td(esc(b.countryLabel), { nowrap: true })}
        ${td(num(b.pax), { align: 'right' })}
        ${td(coverage(b))}
        ${td(esc(b.readiness.driver.detail))}
      </tr>`).join('') + TABLE_CLOSE +
      moreNote(outstanding.length, outstandingTotal, 'tours still needing a driver') +
      (skipFirst ? `<div class="more">D-1 to D-${d.readiness.drivers.days} are listed in the D-${d.readiness.drivers.days} section above.</div>` : '') +
      '</div>'
    : ''

  // Allocated tours as compact chips — the record that they were checked,
  // without a second full table competing with the work list. D-3 only: over
  // ten days the chips would cost more of the mail's size budget than they earn.
  const doneChips = horizon === 'D3' && a.done.length
    ? `<div style="padding-top:16px;"><div class="h3">Allocated: ${num(a.allocated)} tour${a.allocated === 1 ? '' : 's'}</div><div>${
        a.done.map(b => `<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 9px;border:1px solid #a7f3d0;background:#ecfdf5;border-radius:8px;font:400 11px/1.5 ${FONT};color:#065f46;white-space:nowrap;"><strong>${esc(b.bookingRef)}</strong> · D-${num(b.daysToArrival)}</span>`).join('')
      }</div>${moreNote(a.done.length, a.allocated, 'allocated tours')}</div>`
    : ''

  const ruleNote = `<div class="more">A tour counts as allocated once at least one movement on its chart has a driver or vendor.</div>`

  const body = a.tours
    ? hero + (horizon === 'D3' ? dayCards() : dayTable()) + outstandingTable + doneChips + ruleNote
    : emptyNote(`No tour with a transfer arrives in the next ${a.days} days.`)

  return section(
    `${tag} Driver Allocation`,
    `${formatReportDate(a.fromDate, { weekday: true })} to ${formatReportDate(a.toDate, { weekday: true })} · operating tours only — cancelled and accommodation-only files are not included`,
    open ? (a.pending ? C.bad : C.warn) : C.good,
    body + leftOutNote([
      { n: a.cancelled, what: 'cancelled' },
      { n: a.hotelOnly, what: 'accommodation only' },
      { n: a.noTransfers, what: 'with no transfers in the agenda' },
    ]),
  )
}

// ─── Arriving next 3 days — on the Operations board's own checks ─────────────

/** Rows printed in the tour grid; the workbook's board tabs carry every one. */
const READINESS_GRID_CAP = 30

/** One state as a small coloured square — ✓ done, ~ part, ✕ open, – n/a. */
function stateDot(s: ReadinessState): string {
  switch (s) {
    case 'DONE': return '<span class="d dg">&#10003;</span>'
    case 'PARTIAL': return '<span class="d da">~</span>'
    case 'PENDING': return '<span class="d dr">&#10005;</span>'
    default: return '<span class="d dn">&ndash;</span>'
  }
}

/** Yes / no for a contact detail on file. */
function haveDot(has: boolean): string {
  return has ? '<span class="d dg">&#10003;</span>' : '<span class="d dr">&#10005;</span>'
}

/** CS calls D1·D2·D3 as three mini squares, coloured like the board's day dots. */
function callDots(r: BoardRow): string {
  if (r.cancelled || !r.guestCalls.days.length || r.guestCalls.days.every(x => x.state === 'na')) {
    return '<span class="d dn">&ndash;</span>'
  }
  const cls: Record<string, string> = { done: 'dg', missed: 'dr', scheduled: 'db', none: 'da', upcoming: 'dn', na: 'dn' }
  return r.guestCalls.days.map(x => `<span class="d3 ${cls[x.state] ?? 'dn'}">${x.day}</span>`).join('')
}

interface BoardCheckDef {
  key: string
  label: string
  head: string
  pick: (r: BoardRow) => ReadinessState
}

/** The board's columns, in the board's order. */
const READY_CHECKS: BoardCheckDef[] = [
  { key: 'reconfirm', label: 'Reconfirm', head: 'Recon', pick: r => r.reconfirmState },
  { key: 'call', label: 'Call request', head: 'Call', pick: r => r.callState },
  { key: 'driver', label: 'Driver / Vendor', head: 'Drv', pick: r => r.driver.state },
  { key: 'tickets', label: 'Tickets', head: 'Tkt', pick: r => r.tickets.state },
  { key: 'sent', label: 'Tickets sent', head: 'Sent', pick: r => ticketsSentState(r) },
  { key: 'brief', label: 'Driver details', head: 'Brief', pick: r => driverBriefState(r) },
  { key: 'qc1', label: 'QC1', head: 'QC1', pick: r => qcRoundState(r, 1) },
  { key: 'qc2', label: 'QC2', head: 'QC2', pick: r => qcRoundState(r, 2) },
]

/** A small card with a big number and a two-part bar — used for the contact strip. */
function contactCard(opts: { label: string; have: number; missing: number; haveWord: string; missWord: string; tone?: string }): string {
  const total = opts.have + opts.missing
  return `<td width="33%" valign="top" style="padding:0 5px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="kpi" style="border-top:3px solid ${opts.missing ? C.bad : C.good};">
      <tr><td style="padding:11px 12px;">
        <div class="kpi-l">${esc(opts.label)}</div>
        <div style="font:800 22px/1.2 ${FONT};color:${C.ink};padding-top:6px;">${num(opts.have)}<span style="font:700 12px/1 ${FONT};color:${C.faint};"> / ${num(total)} ${esc(opts.haveWord)}</span></div>
        <div style="padding-top:8px;">${segBar([{ value: opts.have, color: C.good }, { value: opts.missing, color: C.bad }], 6)}</div>
        <div class="kpi-n">${opts.missing ? `<strong style="color:${C.bad};">${num(opts.missing)} ${esc(opts.missWord)}</strong>` : 'none missing'}</div>
      </td></tr>
    </table>
  </td>`
}

/**
 * Arriving next 3 days — readiness, read from the Operations board rows so the
 * mail and `/dashboard/accounts/reports` grade every tour identically:
 * Reconfirm · Call request · Driver / Vendor · Tickets · Tickets sent · Driver
 * details · CS calls D1·D2·D3 · QC1 · QC2, plus whether the guest's WhatsApp
 * number and email are on file (presence only — never the values).
 *
 * "Ready" is the board's own: driver, tickets, QC2 and reconfirmation clear.
 * Cancelled and Hotel Only files are left out and counted at the foot.
 */
function boardReadinessSection(d: ReportData, rowsIn: BoardRow[]): string {
  const from = d.readiness.fromDate
  const to = d.readiness.toDate
  const inWindow = rowsIn.filter(r => r.arrivalDate >= from && r.arrivalDate <= to)
  const cancelled = inWindow.filter(r => r.cancelled).length
  const hotelOnly = inWindow.filter(r => !r.cancelled && r.hotelOnly).length
  const rows = inWindow.filter(r => !r.cancelled && !r.hotelOnly)

  const dayNo = (r: BoardRow) => Math.round((Date.parse(`${r.arrivalDate}T00:00:00Z`) - Date.parse(`${d.window.today}T00:00:00Z`)) / 86_400_000)
  const tomorrow = rows.filter(r => r.arrivalDate === from)
  const tomorrowNotReady = tomorrow.filter(r => !r.ready).length
  const ready = rows.filter(r => r.ready).length
  const pax = rows.reduce((s, r) => s + r.pax, 0)

  const kpis = kpiRow([
    { label: 'Arriving in 3 days', value: num(rows.length), note: `${num(pax)} guests`, color: C.brand },
    { label: 'Tomorrow', value: num(tomorrow.length), note: tomorrowNotReady ? `${num(tomorrowNotReady)} not ready` : 'all ready', color: tomorrowNotReady ? C.bad : C.good },
    { label: 'Fully ready', value: num(ready), note: rows.length ? `${Math.round((ready / rows.length) * 100)}% of tours` : '&nbsp;', color: C.good },
    { label: 'Needs action', value: num(rows.length - ready), color: rows.length - ready ? C.bad : C.ink },
  ])

  const banner = tomorrowNotReady
    ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:11px 14px;margin-bottom:14px;font:700 13px/1.5 ${FONT};color:#991b1b;">
         ${num(tomorrowNotReady)} tour${tomorrowNotReady === 1 ? '' : 's'} arriving tomorrow ${tomorrowNotReady === 1 ? 'is' : 'are'} not fully ready — clear ${tomorrowNotReady === 1 ? 'it' : 'them'} first.
         <div style="font-weight:400;padding-top:3px;">Same rule as the Operations board: reconfirmation, driver / vendor, tickets and QC2 must all be clear.</div>
       </div>`
    : ''

  // ── Guest contact: WhatsApp, email, call permission
  const waHave = rows.filter(r => r.contact.whatsapp).length
  const mailHave = rows.filter(r => r.contact.email).length
  const callOk = rows.filter(r => r.callState === 'DONE').length
  const callAsked = rows.filter(r => r.callState === 'PARTIAL').length
  const callNot = rows.filter(r => r.callState === 'PENDING').length
  const contactStrip = rows.length
    ? `<div class="h3">Guest contact</div>
       <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 -5px 6px -5px;"><tr>
         ${contactCard({ label: 'WhatsApp number', have: waHave, missing: rows.length - waHave, haveWord: 'on file', missWord: 'missing — add before arrival' })}
         ${contactCard({ label: 'Email address', have: mailHave, missing: rows.length - mailHave, haveWord: 'on file', missWord: 'missing' })}
         <td width="33%" valign="top" style="padding:0 5px;">
           <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="kpi" style="border-top:3px solid ${callNot ? C.warn : C.good};">
             <tr><td style="padding:11px 12px;">
               <div class="kpi-l">Call permission</div>
               <div style="font:800 22px/1.2 ${FONT};color:${C.ink};padding-top:6px;">${num(callOk)}<span style="font:700 12px/1 ${FONT};color:${C.faint};"> approved</span></div>
               <div style="padding-top:8px;">${segBar([{ value: callOk, color: C.good }, { value: callAsked, color: C.warn }, { value: callNot, color: C.bad }], 6)}</div>
               <div class="kpi-n">${num(callAsked)} asked · <strong style="color:${callNot ? C.bad : C.faint};">${num(callNot)} not requested</strong></div>
             </td></tr>
           </table>
         </td>
       </tr></table>`
    : ''

  // ── Scorecard: one line per board check
  const scoreRow = (label: string, states: ReadinessState[]) => {
    const c = { DONE: 0, PARTIAL: 0, PENDING: 0, NA: 0 } as Record<ReadinessState, number>
    for (const s of states) c[s] += 1
    const scope = c.DONE + c.PARTIAL + c.PENDING
    const pct = scope ? Math.round(((c.DONE + c.PARTIAL) / scope) * 100) : null
    return `<tr>
      ${td(esc(label), { bold: true, color: C.ink, nowrap: true })}
      ${td(c.DONE ? num(c.DONE) : '<span class="na">0</span>', { align: 'right', color: C.good, bold: !!c.DONE })}
      ${td(c.PARTIAL ? num(c.PARTIAL) : '<span class="na">0</span>', { align: 'right', color: C.warn })}
      ${td(c.PENDING ? num(c.PENDING) : '<span class="na">0</span>', { align: 'right', color: c.PENDING ? C.bad : C.body, bold: !!c.PENDING })}
      ${td(c.NA ? num(c.NA) : '<span class="na">0</span>', { align: 'right', color: C.faint })}
      ${td(scope ? segBar([{ value: c.DONE, color: C.good }, { value: c.PARTIAL, color: C.warn }, { value: c.PENDING, color: C.bad }], 7) : '<span class="sub">n/a</span>')}
      ${td(pct === null ? '' : `<strong style="color:${pct === 100 ? C.good : pct >= 80 ? C.warn : C.bad};">${pct}%</strong>`, { align: 'right', nowrap: true })}
    </tr>`
  }
  const csStates: ReadinessState[] = rows.map(r => {
    const c = r.guestCalls
    if (!c.due) return 'NA'
    return c.done >= c.due ? 'DONE' : c.done > 0 ? 'PARTIAL' : 'PENDING'
  })
  const scorecard = rows.length
    ? `<div style="padding-top:12px;"><div class="h3">Board checks — ${num(rows.length)} tours</div>` +
      tableOpen([
        { text: 'Check' }, { text: 'Done', align: 'right', width: '44' }, { text: 'Part', align: 'right', width: '40' },
        { text: 'Open', align: 'right', width: '42' }, { text: 'N/A', align: 'right', width: '38' },
        { text: 'Progress', width: '150' }, { text: '%', align: 'right', width: '38' },
      ]) +
      scoreRow('WhatsApp number', rows.map(r => (r.contact.whatsapp ? 'DONE' : 'PENDING'))) +
      scoreRow('Email address', rows.map(r => (r.contact.email ? 'DONE' : 'PENDING'))) +
      READY_CHECKS.slice(0, 6).map(c => scoreRow(c.label, rows.map(c.pick))).join('') +
      scoreRow('CS calls D1·D2·D3', csStates) +
      READY_CHECKS.slice(6).map(c => scoreRow(c.label, rows.map(c.pick))).join('') +
      TABLE_CLOSE + '</div>'
    : ''

  // ── Tour grid: not-ready tours, grouped by arrival day, worst first
  const openCount = (r: BoardRow) =>
    READY_CHECKS.filter(c => c.pick(r) === 'PENDING').length + (r.contact.whatsapp ? 0 : 1)
  const notReady = rows.filter(r => !r.ready).sort((a, b) =>
    a.arrivalDate.localeCompare(b.arrivalDate) || openCount(b) - openCount(a) || a.bookingRef.localeCompare(b.bookingRef))
  const shown = notReady.slice(0, READINESS_GRID_CAP)
  const COLS = 13
  let lastDate = ''
  const gridRows = shown.map(r => {
    let head = ''
    if (r.arrivalDate !== lastDate) {
      lastDate = r.arrivalDate
      const dayRows = rows.filter(x => x.arrivalDate === r.arrivalDate)
      const dayOpen = dayRows.filter(x => !x.ready).length
      head = `<tr><td colspan="${COLS}" class="dayrow">${dayTag(dayNo(r))} &nbsp;${esc(formatReportDate(r.arrivalDate, { weekday: true }))} · ${num(dayRows.length)} tours · <span style="color:${C.bad};">${num(dayOpen)} not ready</span></td></tr>`
    }
    const guest = r.leadPassenger ?? r.destination
    return head + `<tr>
      <td class="c nw"><strong style="color:${C.ink};">${esc(r.bookingRef)}</strong> ${sourcePill(r.source)}${r.cancelPending ? ' <span class="pill" style="background:#fff7ed;color:#9a3412;">CXL?</span>' : ''}${guest ? `<div style="color:${C.faint};font-size:11px;">${truncate(guest, 20)} · ${num(r.pax)} pax</div>` : ''}</td>
      <td class="q">${haveDot(r.contact.whatsapp)}</td>
      <td class="q">${haveDot(r.contact.email)}</td>
      ${READY_CHECKS.slice(0, 6).map(c => `<td class="q">${stateDot(c.pick(r))}</td>`).join('')}
      <td class="q">${callDots(r)}</td>
      ${READY_CHECKS.slice(6).map(c => `<td class="q">${stateDot(c.pick(r))}</td>`).join('')}
    </tr>`
  }).join('')
  const head = (t: string) => `<th class="qh">${t}</th>`
  const grid = shown.length
    ? `<div style="padding-top:18px;"><div class="h3">Tour by tour — what is still open (${num(notReady.length)} not ready)</div>
       <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><thead><tr>
         <th align="left" class="th">Tour</th>${head('WA')}${head('Mail')}${READY_CHECKS.slice(0, 6).map(c => head(c.head)).join('')}${head('CS D1·2·3')}${READY_CHECKS.slice(6).map(c => head(c.head)).join('')}
       </tr></thead><tbody>${gridRows}</tbody></table>
       ${moreNote(shown.length, notReady.length, 'tours not ready')}
       <div class="more">
         <span class="d dg">&#10003;</span> done &nbsp; <span class="d da">~</span> part / on its way &nbsp; <span class="d dr">&#10005;</span> open &nbsp; <span class="d dn">&ndash;</span> not applicable ·
         WA / Mail = guest WhatsApp number / email on file · Recon = client confirmed or pre-tour call · Call = WhatsApp permission to call ·
         Sent = issued tickets sent to the guest · Brief = daily plan with driver details · CS = client-service call on tour day 1, 2, 3
         (<span class="d3 dg">1</span> called <span class="d3 dr">1</span> missed <span class="d3 db">1</span> scheduled <span class="d3 da">1</span> not called).
       </div></div>`
    : rows.length
      ? `<div style="padding-top:18px;">${emptyNote('Every tour arriving in the next three days is fully ready.')}</div>`
      : ''

  const body = rows.length
    ? banner + kpis + contactStrip + scorecard + grid
    : emptyNote('No tours arrive in the next three days.')

  return section(
    'Arriving next 3 days — readiness',
    `${formatReportDate(from, { weekday: true })} to ${formatReportDate(to, { weekday: true })} · the Operations board's checks, tour by tour · ${num(rows.filter(r => r.source === 'B2B').length)} B2B and ${num(rows.filter(r => r.source === 'B2C').length)} B2C`,
    C.warn,
    body + leftOutNote([
      { n: cancelled, what: 'cancelled' },
      { n: hotelOnly, what: 'accommodation only' },
    ]),
  )
}

/**
 * Not-ready counts for the next three days, on the board's rule when the board
 * loaded — so the subject line, the header chips and the section agree.
 */
function arrivalsNotReady(d: ReportData): { notReady: number; tomorrowNotReady: number } {
  const week = d.opsBoard?.available ? d.opsBoard.week : null
  if (!week) return { notReady: d.readiness.notReady, tomorrowNotReady: d.readiness.tomorrowNotReady }
  const rows = week.rows.filter(r =>
    !r.cancelled && !r.hotelOnly && r.arrivalDate >= d.readiness.fromDate && r.arrivalDate <= d.readiness.toDate)
  return {
    notReady: rows.filter(r => !r.ready).length,
    tomorrowNotReady: rows.filter(r => !r.ready && r.arrivalDate === d.readiness.fromDate).length,
  }
}

/**
 * The readiness section. Built on the Operations board rows when the board
 * digest loaded (the normal case); falls back to the older checklist, built
 * from `d.readiness`, if the board could not be read this morning.
 */
function readinessSection(d: ReportData): string {
  const week = d.opsBoard?.available ? d.opsBoard.week : null
  return week ? boardReadinessSection(d, week.rows) : readinessSectionLegacy(d)
}

/** The pre-board checklist — used only when the board digest is unavailable. */
function readinessSectionLegacy(d: ReportData): string {
  const r = d.readiness

  const kpis = kpiRow([
    { label: 'Arriving in 3 days', value: num(r.total), note: `${num(r.pax)} guests`, color: C.brand },
    { label: 'Tomorrow', value: num(r.tomorrow), note: r.tomorrowNotReady ? `${num(r.tomorrowNotReady)} not ready` : 'all ready', color: r.tomorrowNotReady ? C.bad : C.good },
    { label: 'Fully ready', value: num(r.ready), color: C.good },
    { label: 'Needs action', value: num(r.notReady), color: r.notReady ? C.bad : C.ink },
  ])

  const banner = r.tomorrowNotReady
    ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:11px 14px;margin-bottom:14px;font:700 13px/1.5 ${FONT};color:#991b1b;">
         ${num(r.tomorrowNotReady)} tour${r.tomorrowNotReady === 1 ? '' : 's'} arriving tomorrow ${r.tomorrowNotReady === 1 ? 'is' : 'are'} not fully ready — clear ${r.tomorrowNotReady === 1 ? 'it' : 'them'} first.
         <div style="font-weight:400;padding-top:3px;">Missing client confirmation, drivers or tickets. QC is not counted.</div>
       </div>`
    : ''

  // What is outstanding, counted per check — tells the desk which queue to work.
  const gaps: { label: string; count: number; blocking: boolean }[] = [
    { label: 'Client confirmation', count: r.pendingClient, blocking: true },
    { label: 'Driver allocation', count: r.pendingDriver, blocking: true },
    { label: 'Tickets', count: r.pendingTickets, blocking: true },
    // Informational: QC does not hold up an arrival, so it is never counted as
    // "not ready" — it is listed here only so the desk can see the backlog.
    { label: 'QC (not blocking)', count: r.pendingQc, blocking: false },
  ]
  const gapTable = r.total
    ? `<div class="h3">Outstanding by check</div>` +
      tableOpen([{ text: 'Check' }, { text: 'Bookings pending', align: 'right', width: '120' }, { text: '', width: '130' }]) +
      gaps.map(g => {
        const colour = !g.blocking ? C.muted : g.count ? C.bad : C.good
        return `<tr>
        ${td(esc(g.label), { bold: true, color: g.blocking ? C.ink : C.muted })}
        ${td(num(g.count), { align: 'right', bold: g.blocking && g.count > 0, color: colour })}
        ${td(bar(g.count, r.total, g.count ? colour : C.line))}
      </tr>`
      }).join('') + TABLE_CLOSE
    : ''

  const dayTable = r.total
    ? `<div style="padding-top:18px;"><div class="h3">By arrival day</div>` +
      tableOpen([
        { text: 'Arrives' }, { text: 'Tours', align: 'right', width: '60' },
        { text: 'Pax', align: 'right', width: '55' },
        { text: 'Ready', align: 'right', width: '60' }, { text: 'Not ready', align: 'right', width: '75' },
      ]) + r.byDay.map(day => `<tr>
        ${td(`${esc(day.label)}${day.label === 'Tomorrow' ? ` <span style="color:${C.faint};">${esc(formatReportDate(day.date))}</span>` : ''}`, { bold: true, color: C.ink, nowrap: true })}
        ${td(num(day.bookings), { align: 'right', bold: true, color: C.ink })}
        ${td(num(day.pax), { align: 'right' })}
        ${td(num(day.ready), { align: 'right', color: C.good })}
        ${td(num(day.notReady), { align: 'right', bold: day.notReady > 0, color: day.notReady ? C.bad : C.body })}
      </tr>`).join('') + TABLE_CLOSE + '</div>'
    : ''

  // Each channel is capped separately upstream, so each carries its own
  // "showing X of Y" note against that channel's arrival count.
  const checklistTable = (rows: ReadinessLine[], source: 'B2B' | 'B2C') =>
    tableOpen([
      { text: 'Ref' }, { text: 'Arrives' }, { text: 'Country' },
      { text: 'Pax', align: 'right', width: '40' },
      { text: 'Client', align: 'center' }, { text: 'Driver / Vendor', align: 'center' },
      { text: 'Tickets', align: 'center' }, { text: 'QC', align: 'center' },
    ]) + rows.map((b: ReadinessLine) => {
      const arrives = b.daysToArrival === 1 ? 'Tomorrow' : formatReportDate(b.arrivalDate, { weekday: true })
      const guest = b.leadPassenger ?? b.destination
      return `<tr>
        ${td(`<strong style="color:${C.ink};">${esc(b.bookingRef)}</strong>${b.hotelOnly ? ` ${hotelOnlyPill()}` : ''}${guest ? `<div style="color:${C.faint};font-size:11px;">${truncate(guest, 22)}</div>` : ''}`, { nowrap: true })}
        ${td(esc(arrives), { nowrap: true, color: b.daysToArrival === 1 ? C.bad : C.body, bold: b.daysToArrival === 1 })}
        ${td(esc(b.countryLabel), { nowrap: true })}
        ${td(num(b.pax), { align: 'right' })}
        ${td(checkCell(b.readiness.client), { align: 'center', nowrap: true })}
        ${td(checkCell(b.readiness.driver), { align: 'center', nowrap: true })}
        ${td(checkCell(b.readiness.tickets), { align: 'center', nowrap: true })}
        ${td(checkCell(b.readiness.qc), { align: 'center', nowrap: true })}
      </tr>`
    }).join('') + TABLE_CLOSE +
    moreNote(rows.length, source === 'B2C' ? r.channel.b2c : r.channel.b2b, `${source} arrivals`)

  const list = r.bookings.length
    ? byChannel(r.bookings, checklistTable)
    : emptyNote('No tours arrive in the next three days.')

  const legend = r.bookings.length
    ? `<div class="more">Driver and ticket cells read “done / total”. Red is nothing done, amber is part-done, green is complete; “—” or “None” means the check does not apply — no transfers, or no tickets on the booking.</div>`
    : ''

  return section(
    'Arriving next 3 days — readiness',
    `${formatReportDate(r.fromDate, { weekday: true })} to ${formatReportDate(r.toDate, { weekday: true })} · client confirmation, drivers, tickets and QC · ${num(r.channel.b2b)} B2B and ${num(r.channel.b2c)} B2C, listed separately`,
    C.warn,
    banner + kpis + tomorrowGapTable(r.tomorrowOutstanding) + gapTable + dayTable +
      `<div style="padding-top:18px;"><div class="h3">Booking-by-booking checklist</div>${list}${legend}</div>` +
      (r.byCountry.length ? `<div style="padding-top:18px;"><div class="h3">Country-wise</div>${countryTable(r.byCountry)}</div>` : '') +
      leftOutNote([
        { n: r.cancelled, what: 'cancelled' },
        { n: r.hotelOnly, what: 'accommodation only' },
      ]),
  )
}

/**
 * Reconfirmation Status — **Completed** or **Pending** for every tour travelling
 * in the next ten days, with the D-10 reasons folded into the pending list.
 *
 * Completed means the client confirmed or the pre-tour call was logged, the same
 * rule the ops board uses. Cancelled files (a cancellation still waiting on
 * accounts included) and Hotel Only files are removed before anything is
 * counted, so the two numbers add up to exactly the guests still owed a call.
 *
 * Pending is ordered the way the desk works it: overdue first, most late at the
 * top, then due today, then by how soon D-10 falls. An overdue row carries the
 * recorded reason verbatim and attributed — or says plainly that there is none,
 * because an unexplained breach is the one the desk most needs to see.
 */
/** Most tours the next-7-days reconfirmation detail lists in the mail body. */
const RECONFIRM_DETAIL_CAP = 60

/**
 * The Ops Board's Reconfirmation pop-up, in the mail: status counts, the
 * filter-chip counts and every arrival D+1 → D+7 not yet reconfirmed, read from
 * the same board rows (`d.opsBoard.week`) so the mail and the board agree.
 * Empty string when the board digest is unavailable or holds no breakdown.
 */
function reconfirmBoardBlock(d: ReportData): string {
  const v = d.opsBoard?.available ? d.opsBoard.week : null
  const rc = v?.reconfirm
  if (!v || !rc) return ''
  const scope = rc.done + rc.partial + rc.pending
  const f = rc.facets
  // Fully reconfirmed only, like the Ops Board ring and the D-7 ribbon tile.
  const covered = rc.done
  const pct = scope ? Math.round((covered / scope) * 100) : null

  const chip = (label: string, n: number, bg: string, fg: string) =>
    `<span class="nw" style="display:inline-block;background:${bg};color:${fg};border-radius:999px;padding:3px 10px;margin:0 6px 6px 0;font:600 12px/1.5 ${FONT};">${esc(label)} <b>${num(n)}</b></span>`
  const GREEN = ['#ecfdf5', '#065f46'], AMBER = ['#fffbeb', '#92400e'], RED = ['#fef2f2', '#991b1b'],
    GREY = ['#f1f5f9', '#475569'], TEAL = ['#ccfbf1', '#115e59'], VIOLET = ['#f5f3ff', '#5b21b6']
  const c = (label: string, n: number, tone: string[]) => chip(label, n, tone[0], tone[1])

  const strip = `<div style="padding:2px 0 8px 0;">
      ${c('Reconfirmed', rc.done, GREEN)}${c('Partly done', rc.partial, AMBER)}${c('Pending', rc.pending, RED)}${c('N/A', rc.na, GREY)}
    </div>`

  const groups: [string, string][] = [
    ['Booking type', c('Full tours', f.FULL_SERVICE, GREY) + c('Hotel / Flight Only', f.HOTEL_ONLY, GREY)],
    ['Client confirm', c('Client confirmed', f.CLIENT_CONFIRMED, GREEN) + c('Client not confirmed', f.CLIENT_UNCONFIRMED, AMBER)],
    ['Reconfirmed', c('By AI call', rc.how.aiCall, GREEN) + c('By WhatsApp / email', rc.how.message, TEAL)
      + (rc.how.staff ? c('By staff', rc.how.staff, GREEN) : '') + c('Client + pre-tour call', rc.how.clientAndCall, GREEN)
      + c('Reconfirmation pending', f.RECONFIRM_PENDING, RED)],
    ['WhatsApp call request', c('Accepted', rc.approval.accepted, GREEN) + c('Sent, not accepted', rc.approval.sent, VIOLET)
      + c('Not sent', rc.approval.notSent, RED) + (rc.approval.unknown ? c('Unknown', rc.approval.unknown, GREY) : '')],
    [`D-${RECONFIRM_DUE_DAYS} deadline`, c('Missed, no reason', f.DELAY_UNEXPLAINED, RED) + c('Missed, reason on file', f.DELAY_EXPLAINED, AMBER)],
  ]
  const facetTable = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.line};border-radius:10px;margin:4px 0 12px 0;">
      ${groups.map(([g, chips]) => `<tr>
        <td valign="top" width="150" style="padding:9px 10px 3px 12px;font:700 11px/1.6 ${FONT};color:${C.muted};text-transform:uppercase;letter-spacing:.04em;">${esc(g)}</td>
        <td style="padding:7px 8px 1px 0;">${chips}</td>
      </tr>`).join('')}
    </table>`

  // Not reconfirmed yet: red first (no signal at all), then amber, soonest arrival first.
  const open = v.rows
    .filter(r => r.isArrival && !r.cancelled && (r.reconfirmState === 'PENDING' || r.reconfirmState === 'PARTIAL'))
    .sort((a, b) => Number(a.reconfirmState === 'PARTIAL') - Number(b.reconfirmState === 'PARTIAL')
      || a.arrivalDate.localeCompare(b.arrivalDate) || a.bookingRef.localeCompare(b.bookingRef))
  const shown = open.slice(0, RECONFIRM_DETAIL_CAP)
  const APPROVAL: Record<string, string> = { approved: 'Accepted', pending: 'Sent', not_requested: 'Not sent', unknown: 'Unknown' }
  const statePill = (r: BoardRow) => r.reconfirmState === 'PARTIAL'
    ? `<span class="pill wn">${esc(r.reconfirmDelay ? 'Reason on file' : 'Partial')}</span>`
    : '<span class="pill bd">Not reconfirmed</span>'
  const why = (r: BoardRow) => {
    const bits = [
      r.clientConfirmed ? 'client confirmed' : 'client not confirmed',
      r.preTourCall ? 'pre-tour call logged' : 'no pre-tour call',
      r.reconfirmBreached ? `past D-${RECONFIRM_DUE_DAYS}` : '',
    ].filter(Boolean).join(' · ')
    const reason = r.reconfirmDelay ? `<div><strong style="color:${C.warn};">${esc(r.reconfirmDelay.reasonLabel)}</strong></div>` : ''
    return `${reason}<div style="color:${C.faint};font-size:11px;">${esc(bits)}</div>`
  }
  const detail = shown.length
    ? `<div class="h3">${num(open.length)} arriving tour${open.length === 1 ? '' : 's'} not reconfirmed yet</div>` +
      tableOpen([
        { text: 'Ref' }, { text: 'Channel', width: '56' }, { text: 'Arrives' }, { text: 'Country' },
        { text: 'Pax', align: 'right', width: '36' }, { text: 'Status' }, { text: 'Call request' }, { text: 'Details' },
      ]) + shown.map(r => `<tr>
        ${td(refCell(r.bookingRef, r.leadPassenger ?? r.destination), { nowrap: true })}
        ${td(sourcePill(r.source))}
        ${td(esc(formatReportDate(r.arrivalDate, { weekday: true })), { nowrap: true })}
        ${td(esc(r.countryLabel), { nowrap: true })}
        ${td(num(r.pax), { align: 'right' })}
        ${td(statePill(r), { nowrap: true })}
        ${td(esc(r.flightBooking ? 'Flight booking' : APPROVAL[r.call.approval] ?? r.call.approval), { nowrap: true, color: !r.flightBooking && r.call.approval === 'approved' ? C.good : C.muted })}
        ${td(why(r))}
      </tr>`).join('') + TABLE_CLOSE +
      (open.length > shown.length ? `<div class="more">… and ${num(open.length - shown.length)} more — full list on the ops board workbook attached.</div>` : '')
    : `<div class="note" style="background:#ecfdf5;color:#065f46;">Every tour arriving in the next 7 days is reconfirmed.</div>`

  return `<div style="padding:6px 0 18px 0;">
    <div class="h3">Next 7 days — ${esc(v.label)} · arrivals</div>
    <div style="font:400 12px/1.6 ${FONT};color:${C.body};padding-bottom:6px;">
      <b style="color:${C.ink};">${num(covered)} of ${num(scope)}</b> reconfirmed${pct === null ? '' : ` (${pct}%)`} · ${num(rc.partial)} partly done · ${num(rc.pending)} pending${rc.reasonOnly ? ` (${num(rc.reasonOnly)} with only a delay reason)` : ''} ·
      ${num(rc.arrivals)} arriving tours, ${num(rc.na)} n/a (Hotel / Flight Only, DRAFT${rc.draft ? ` ${num(rc.draft)}` : ''}, cancellation pending, test). Same rows and chips as the Ops Board Reconfirmation view.
    </div>
    ${strip}${facetTable}${detail}
  </div>`
}

function reconfirmSection(d: ReportData): string {
  const r = d.reconfirm
  const st = r.status
  const window = `Arrivals ${formatReportDate(r.fromDate)} to ${formatReportDate(r.toDate)}`
  const leftOut = leftOutNote([
    { n: st.excluded.cancelled, what: 'cancelled' },
    { n: st.excluded.hotelOnly, what: 'hotel only' },
    { n: st.excluded.draft ?? 0, what: 'draft' },
    { n: st.excluded.test ?? 0, what: 'test' },
  ])

  if (!r.total) {
    return section('Reconfirmation Status', `${window} · Completed and Pending`, C.good,
      emptyNote(`No tour needing a guest reconfirmation travels in the next ${RECONFIRM_DUE_DAYS} days.`) + leftOut)
  }

  // Past D-10 splits in two: a reason on file is amber (being handled, the
  // reason is the status), only a silent breach is red (user, 15 Dec 2026).
  const lateSilent = r.unexplained
  const lateExplained = st.overdueExplained ?? Math.max(0, st.overdue - lateSilent)

  const hero = heroMeter({
    label: 'Reconfirmation completed',
    value: st.completed,
    of: r.total,
    unit: r.total === 1 ? 'tour' : 'tours',
    color: st.pending ? (lateSilent ? C.bad : C.warn) : C.good,
    side: { label: 'Completion', value: st.completedPct == null ? '—' : `${st.completedPct}%`, color: st.pending ? C.ink : C.good },
    parts: [
      { value: st.completed, color: C.good, label: 'Completed' },
      { value: st.upcoming + st.dueToday, color: C.warn, label: 'Pending — on time' },
      { value: lateExplained, color: C.warn, label: `Past D-${RECONFIRM_DUE_DAYS} — reason recorded` },
      { value: lateSilent, color: C.bad, label: `Past D-${RECONFIRM_DUE_DAYS} — no reason` },
    ],
  })

  const kpis = kpiRow([
    {
      label: 'Completed', value: num(st.completed), color: C.good,
      // The desk's split first: how many the AI calls reconfirmed, and how many
      // the final agenda by WhatsApp / email did when the calls could not work.
      note: [
        st.viaDesk && `${num(st.viaDesk)} by the desk${st.viaMessage ? ` (${num(st.viaMessage)} WhatsApp / email)` : ''}`,
        st.viaBoth && `${num(st.viaBoth)} client + call`, st.viaClient && `${num(st.viaClient)} client only`, st.viaCall && `${num(st.viaCall)} call only`,
      ].filter(Boolean).join(' · ') || '&nbsp;',
    },
    { label: 'Pending', value: num(st.pending), color: st.pending ? C.warn : C.good, note: st.pending ? `${num(st.dueToday)} due today · ${num(st.upcoming)} not yet due` : 'nothing outstanding' },
    { label: `Past D-${RECONFIRM_DUE_DAYS}`, value: num(st.overdue), color: lateSilent ? C.bad : st.overdue ? C.warn : C.good, note: st.overdue ? `${num(lateExplained)} reason recorded · ${num(lateSilent)} no reason` : 'none late' },
  ])

  const banner = r.unexplained
    ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:11px 14px;margin-bottom:14px;font:700 13px/1.5 ${FONT};color:#991b1b;">
         ${num(r.unexplained)} booking${r.unexplained === 1 ? '' : 's'} missed D-${RECONFIRM_DUE_DAYS} with no reason recorded.
         <div style="font-weight:400;padding-top:3px;">Open the booking and record why on the Guest reconfirmation panel — it appears here and on the ops board from the next run.</div>
       </div>`
    : ''

  const stagePill = (l: ReconfirmStatusLine) =>
    l.stage === 'OVERDUE'
      // Amber once a reason is on file; red only while nobody has said why.
      ? `<span class="pill ${l.delay ? 'wn' : 'bd'}">${esc(`${Math.abs(l.daysToDue)}d overdue`)}</span>`
      : l.stage === 'DUE_TODAY'
        ? '<span class="pill wn">Due today</span>'
        : `<span class="pill" style="background:#eff6ff;color:#1e40af;">${esc(`Due in ${l.daysToDue}d`)}</span>`

  // What is missing, or — once past D-10 — why, in the desk's own words.
  const pendingDetail = (l: ReconfirmStatusLine) => {
    const missing = `<div style="color:${C.faint};font-size:11px;padding-top:2px;">${esc(
      [l.clientConfirmed ? 'client confirmed' : 'client not confirmed',
        l.preTourCalled ? 'pre-tour call logged' : 'no pre-tour call'].join(' · '),
    )}</div>`
    if (l.stage !== 'OVERDUE') return `<span style="color:${C.body};">Awaiting the Reconfirmation desk (AI call, then WhatsApp / email), client confirmation or a pre-tour call</span>${missing}`
    if (!l.delay) return `<strong style="color:${C.bad};">No reason recorded</strong>${missing}`
    return `<div><strong style="color:${C.warn};">${esc(l.delay.reasonLabel)}</strong>
        ${l.delay.stale ? `<span class="pill bd" style="margin-left:6px;">${esc(`${l.delay.ageDays}d old`)}</span>` : ''}</div>
      ${l.delay.note ? `<div style="color:${C.body};padding-top:2px;">${truncate(l.delay.note, 150)}</div>` : ''}
      <div style="color:${C.faint};font-size:11px;padding-top:2px;">recorded ${esc(formatReportDate(l.delay.recordedAt.slice(0, 10)))}${l.delay.recordedBy ? ` by ${esc(l.delay.recordedBy)}` : ''}</div>`
  }

  const pendingTable = st.pendingLines.length
    ? `<div style="padding-top:4px;"><div class="h3"><span class="pill wn">PENDING</span> &nbsp;${num(st.pending)} tour${st.pending === 1 ? '' : 's'} still to reconfirm</div>` +
      tableOpen([
        { text: 'Ref' }, { text: 'Channel', width: '56' }, { text: 'Arrives' },
        { text: `D-${RECONFIRM_DUE_DAYS}`, align: 'center', width: '96' },
        { text: 'Country' }, { text: 'Pax', align: 'right', width: '36' },
        { text: 'Status / reason' },
      ]) + st.pendingLines.map(l => `<tr>
        ${td(refCell(l.bookingRef, l.leadPassenger ?? l.destination), { nowrap: true })}
        ${td(sourcePill(l.source))}
        ${td(`${esc(formatReportDate(l.arrivalDate, { weekday: true }))}<div style="color:${C.faint};font-size:11px;">in ${num(l.daysToArrival)}d</div>`, { nowrap: true })}
        ${td(stagePill(l), { align: 'center', nowrap: true })}
        ${td(esc(l.countryLabel), { nowrap: true })}
        ${td(num(l.pax), { align: 'right' })}
        ${td(pendingDetail(l))}
      </tr>`).join('') + TABLE_CLOSE +
      moreNote(st.pendingLines.length, st.pending, 'pending reconfirmations') + '</div>'
    : `<div class="note" style="background:#ecfdf5;color:#065f46;">Every tour travelling in the next ${RECONFIRM_DUE_DAYS} days is reconfirmed.</div>`

  const how = (l: ReconfirmStatusLine) =>
    [
      // Teal for the final agenda by WhatsApp / email, so a reader sees at a
      // glance which tours were reconfirmed in writing rather than on a call.
      l.deskMethod ? `<span class="pill ok"${l.deskByMessage ? ' style="background:#ccfbf1;color:#115e59;"' : ''}>${esc(l.deskMethod)} ✓</span>` : '',
      l.clientConfirmed ? '<span class="pill ok">Client ✓</span>' : '',
      l.preTourCalled ? '<span class="pill ok">Call ✓</span>' : '',
    ].filter(Boolean).join(' ')

  const completedTable = st.completedLines.length
    ? `<div style="padding-top:18px;"><div class="h3"><span class="pill ok">COMPLETED</span> &nbsp;${num(st.completed)} tour${st.completed === 1 ? '' : 's'} reconfirmed</div>` +
      tableOpen([
        { text: 'Ref' }, { text: 'Channel', width: '56' }, { text: 'Arrives' },
        { text: 'Country' }, { text: 'Pax', align: 'right', width: '36' },
        { text: 'Reconfirmed by' },
      ]) + st.completedLines.map(l => `<tr>
        ${td(refCell(l.bookingRef, l.leadPassenger ?? l.destination), { nowrap: true })}
        ${td(sourcePill(l.source))}
        ${td(esc(formatReportDate(l.arrivalDate, { weekday: true })), { nowrap: true })}
        ${td(esc(l.countryLabel), { nowrap: true })}
        ${td(num(l.pax), { align: 'right' })}
        ${td(how(l), { nowrap: true })}
      </tr>`).join('') + TABLE_CLOSE +
      moreNote(st.completedLines.length, st.completed, 'completed reconfirmations') + '</div>'
    : ''

  // Where the delays come from, with the desk that owns each reason — routes the
  // work rather than only reporting it. Only when something is late.
  const reasonTable = r.byReason.length
    ? `<div style="padding-top:18px;"><div class="h3">Why the late ones are late</div>` +
      tableOpen([
        { text: 'Reason' }, { text: 'Owner' },
        { text: 'Bookings', align: 'right', width: '80' }, { text: '', width: '120' },
      ]) +
      r.byReason.map(row => `<tr>
        ${td(esc(row.label), { bold: true, color: C.ink })}
        ${td(esc(row.owner), { color: C.muted })}
        ${td(num(row.count), { align: 'right', bold: true, color: C.warn })}
        ${td(bar(row.count, r.breached, C.warn))}
      </tr>`).join('') +
      (r.unexplained
        ? `<tr>
             ${td('<strong>No reason recorded</strong>', { color: C.bad })}
             ${td('—', { color: C.faint })}
             ${td(num(r.unexplained), { align: 'right', bold: true, color: C.bad })}
             ${td(bar(r.unexplained, r.breached, C.bad))}
           </tr>`
        : '') +
      TABLE_CLOSE + '</div>'
    : ''

  return section(
    'Reconfirmation Status',
    `${window} · ${num(st.completed)} completed, ${num(st.pending)} pending${st.overdue ? ` (${num(st.overdue)} past D-${RECONFIRM_DUE_DAYS}: ${num(lateExplained)} with reason, ${num(lateSilent)} no reason)` : ''} · cancelled files not included`,
    lateSilent ? C.bad : st.pending ? C.warn : C.good,
    banner + hero + kpis + reconfirmBoardBlock(d) + pendingTable + completedTable + reasonTable +
      `<div class="more">Completed means the client has confirmed <em>or</em> the pre-tour call has been logged — either is enough. Every guest is due to be reconfirmed ${RECONFIRM_DUE_DAYS} days before travel (D-${RECONFIRM_DUE_DAYS}).</div>` +
      leftOut +
      (r.byCountry.length ? `<div style="padding-top:18px;"><div class="h3">Country-wise — past D-${RECONFIRM_DUE_DAYS}</div>${countryTable(r.byCountry)}</div>` : ''),
  )
}

/**
 * One card per *issue*, not per alert row.
 *
 * The TE agent writes a row every time a complaint comes up on a call, so the
 * same problem used to print two or three times in a row and the section read
 * like a stutter. `complaint-dedupe` merges them upstream; what is left to do
 * here is show that the merge happened — a repeated complaint is a worse
 * complaint, and hiding the repetition would trade one distortion for another.
 */
function complaintCard(c: ComplaintLine): string {
  const resolved = c.status === 'resolved'
  const repeated = c.occurrences > 1
  const edge = resolved ? C.good : c.severity === 'high' ? C.bad : C.warn
  const meta = [
    c.bookingRef ? `Ref ${esc(c.bookingRef)}` : null,
    c.customerName ? esc(c.customerName) : null,
    esc(c.countryLabel),
    esc(c.categories.length > 1 ? c.categories.join(' / ') : c.category),
    new Date(c.createdAt).toISOString().slice(11, 16) + ' UTC',
  ].filter(Boolean).join(' &nbsp;·&nbsp; ')

  // The recurrence trail, in place of the repeated cards this used to print.
  const recurrence = repeated
    ? `<div class="cmp-rep">
         <strong>Raised ${num(c.occurrences)} times</strong> — first ${esc(stamp(c.createdAt))}, last ${esc(stamp(c.lastRaisedAt))}.
         ${resolved ? '' : ' The guest has brought this up again after it was logged.'}
       </div>`
    : ''

  const resolution = resolved
    ? `<div class="cmp-r" style="background:#ecfdf5;color:#065f46;">
         <strong>Resolved${c.resolutionHours !== null ? ` in ${c.resolutionHours}h` : ''}:</strong> ${truncate(c.resolutionNote, 300)}
       </div>`
    : `<div class="cmp-r b" style="background:#fef2f2;color:#991b1b;">
         Still unresolved — needs an owner.
       </div>`

  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="cmp" style="border-left:3px solid ${edge};">
    <tr><td style="padding:12px 14px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td class="cmp-t">${truncate(c.title ?? c.category, 90)}</td>
        <td align="right" style="white-space:nowrap;">${repeated ? pill(`${c.occurrences}\u00d7`, '#ffffff', '#ea580c') + ' ' : ''}${SEVERITY_PILL[c.severity] ?? SEVERITY_PILL.medium} ${resolved ? pill('RESOLVED', '#ffffff', C.good) : c.status === 'acknowledged' ? pill('IN PROGRESS', '#ffffff', C.warn) : pill('OPEN', '#ffffff', C.bad)}</td>
      </tr></table>
      <div class="cmp-m">${meta}</div>
      ${c.details ? `<div class="cmp-d">${truncate(c.details, 420)}</div>` : ''}
      ${c.customerQuote ? `<div class="cmp-q">“${truncate(c.customerQuote, 220)}”</div>` : ''}
      ${recurrence}
      ${resolution}
    </td></tr>
  </table>`
}

/**
 * The Complaints tile's line, in the page's words: Open = nobody has picked it
 * up, In progress = acknowledged, not resolved. `open` on the section counts
 * both, so the two are split here rather than changing what `open` means.
 */
function complaintTileSub(x: ReportData['complaints']): string {
  const inProgress = x.inProgress ?? 0
  const waiting = Math.max(0, x.open - inProgress)
  return [
    `${num(x.total)} raised`,
    `${num(waiting)} open`,
    inProgress ? `${num(inProgress)} in progress` : '',
    x.resolved ? `${num(x.resolved)} resolved` : '',
    x.carriedOpen.length ? `${num(x.carriedOpen.length)} pending from earlier days` : '',
  ].filter(Boolean).join(' · ')
}

/** Short country tags for the tile's one-line split. */
const COMPLAINT_COUNTRY_TAG: Record<string, string> = { VIETNAM: 'VN', SRILANKA: 'SL', SGMY: 'SG/MY', NONE: 'No country' }

/**
 * The tile's channel rows: "AI calls  12 · 3 resolved", then the countries
 * that raised them ("VN 7 (2✓) · SL 5 (1✓)"). Empty on reports stored before
 * the channel split existed.
 */
function complaintTileRows(x: ReportData['complaints']): RibbonTile['rows'] {
  if (!x.byChannel?.length) return undefined
  return x.byChannel.map(ch => ({
    label: ch.label,
    value: ch.total ? `${num(ch.total)} · ${num(ch.resolved)} resolved` : '0',
    tone: !ch.total ? undefined : ch.resolved === ch.total ? 'good' : 'bad',
    detail: ch.byCountry.filter(c => c.total > 0)
      .map(c => `${COMPLAINT_COUNTRY_TAG[c.country] ?? c.label} ${num(c.total)}${c.resolved ? ` (${num(c.resolved)}✓)` : ''}`)
      .join(' · ') || undefined,
  }))
}

/**
 * Channel × country grid for the Complaints section: each cell is "raised" with
 * the resolved count under it, plus a resolved-of-raised column and a total row.
 */
function complaintChannelTable(x: ReportData['complaints']): string {
  const rows = x.byChannel
  const countries = x.channelCountries ?? []
  if (!rows?.length || !x.total) return ''
  const cell = (total: number, resolved: number) => total
    ? `<span style="font-weight:700;color:${C.ink};">${num(total)}</span><br><span style="font-size:11px;color:${resolved === total ? C.good : C.muted};">${num(resolved)} resolved</span>`
    : `<span style="color:${C.faint};">—</span>`
  const pct = (resolved: number, total: number) => (total ? Math.round((resolved / total) * 100) : 0)
  const resolvedCell = (resolved: number, total: number) => total
    ? `<span style="font-weight:700;color:${resolved === total ? C.good : resolved ? C.warn : C.bad};">${num(resolved)} / ${num(total)}</span><br><span style="font-size:11px;color:${C.muted};">${pct(resolved, total)}%</span>`
    : `<span style="color:${C.faint};">—</span>`
  const headers = [
    { text: 'Raised through' },
    ...countries.map(c => ({ text: c.label, align: 'right', width: '78' })),
    { text: 'Total', align: 'right', width: '60' },
    { text: 'Resolved', align: 'right', width: '80' },
  ]
  const body = rows.map(r => `<tr>
    ${td(esc(r.label), { bold: true, color: C.ink, nowrap: true })}
    ${countries.map(c => {
      const hit = r.byCountry.find(b => b.country === c.country)
      return td(cell(hit?.total ?? 0, hit?.resolved ?? 0), { align: 'right' })
    }).join('')}
    ${td(r.total ? num(r.total) : `<span style="color:${C.faint};">0</span>`, { align: 'right', bold: true })}
    ${td(resolvedCell(r.resolved, r.total), { align: 'right' })}
  </tr>`).join('')
  const totals = `<tr style="background:${C.wash};">
    ${td('All channels', { bold: true, color: C.ink })}
    ${countries.map(c => td(cell(c.total, c.resolved), { align: 'right' })).join('')}
    ${td(num(x.total), { align: 'right', bold: true })}
    ${td(resolvedCell(x.resolved, x.total), { align: 'right' })}
  </tr>`
  return `<div class="h3">By channel and country — how many are resolved</div>` + tableOpen(headers) + body + totals + TABLE_CLOSE
}

/** Carried-over cards printed in the mail; the workbook keeps every one. */
const CARRIED_CARD_CAP = 25

function complaintsSection(d: ReportData): string {
  const x = d.complaints

  if (!x.available) {
    return section('Complaints', 'AI calls · feedback forms · WhatsApp chats', C.bad,
      emptyNote('Complaint tracking is not available on this environment.'))
  }

  // "Raised" counts distinct issues. The agent logs one row per call, so
  // counting rows would inflate the number every time a guest repeats himself
  // — one angry guest on four calls is one complaint, not four.
  const kpis = kpiRow([
    { label: 'Issues raised', value: num(x.total) },
    { label: 'Resolved', value: num(x.resolved), color: C.good },
    { label: 'Unresolved', value: num(x.open), color: x.open ? C.bad : C.ink },
    { label: 'Avg. fix time', value: x.avgResolutionHours !== null ? `${x.avgResolutionHours}h` : '—' },
  ])

  const alerts: string[] = []
  if (x.highSeverityOpen) {
    alerts.push(`${num(x.highSeverityOpen)} high-severity complaint${x.highSeverityOpen === 1 ? '' : 's'} still open — escalate today.`)
  }
  if (x.recurringOpen) {
    alerts.push(`${num(x.recurringOpen)} unresolved issue${x.recurringOpen === 1 ? ' has' : 's have'} now been raised on more than one call — the guest is repeating themselves because nothing changed.`)
  }

  const banner = alerts.length
    ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:11px 14px;margin-bottom:14px;font:700 13px/1.5 ${FONT};color:#991b1b;">
         ${alerts.map(a => `<div style="padding:2px 0;">${a}</div>`).join('')}
       </div>`
    : ''

  // Reconciles the KPI against the raw row count, so nobody reading both the
  // mail and the alerts table thinks the report lost something.
  const mergeNote = x.duplicatesMerged
    ? `<div class="more">${num(x.rawTotal)} alert${x.rawTotal === 1 ? ' was' : 's were'} logged across calls; ${num(x.duplicatesMerged)} of them repeated an issue already listed and ${x.duplicatesMerged === 1 ? 'has been folded into it' : 'have been folded into theirs'}. Nothing is dropped — each card shows how many times its issue came up.</div>`
    : ''

  const breakdown = x.byCategory.length
    ? `<div class="h3">By category</div>` +
      tableOpen([{ text: 'Category' }, { text: 'Total', align: 'right', width: '60' }, { text: 'Open', align: 'right', width: '60' }]) +
      x.byCategory.map(r => `<tr>
        ${td(esc(statusWord(r.category)), { color: C.ink, bold: true })}
        ${td(num(r.total), { align: 'right' })}
        ${td(num(r.open), { align: 'right', bold: r.open > 0, color: r.open ? C.bad : C.body })}
      </tr>`).join('') + TABLE_CLOSE
    : ''

  const countries = x.byCountry.length
    ? `<div style="padding-top:18px;"><div class="h3">Country-wise</div>${countryTable(x.byCountry, { showPax: false, showChannel: false })}</div>`
    : ''

  const detail = x.items.length
    ? `<div style="padding-top:18px;"><div class="h3">Every issue, in full — most urgent first</div>${x.items.map(complaintCard).join('')}${moreNote(x.items.length, x.total, 'issues')}${mergeNote}</div>`
    : emptyNote('No complaints were raised in this period. 🎉')

  // Oldest first, capped: the hub carries hundreds of open complaints, and a
  // card each would bury the day's own issues. The attachment lists them all.
  const carriedShown = x.carriedOpen.slice(0, CARRIED_CARD_CAP)
  const carried = x.carriedOpen.length
    ? `<div style="padding-top:14px;"><div class="h3">Carried over — opened earlier, still unresolved (${num(x.carriedOpen.length)})</div>${carriedShown.map(complaintCard).join('')}${
        x.carriedOpen.length > carriedShown.length
          ? `<div class="more">Showing the ${num(carriedShown.length)} oldest of ${num(x.carriedOpen.length)}; the rest are in the attached workbook and on the Complaints page.</div>`
          : ''}</div>`
    : ''

  return section(
    'Complaints',
    `${d.window.label} · ${x.source === 'hub' ? 'same count as the Complaints page' : 'one card per issue, repeats merged'}`,
    C.bad,
    banner + kpis + complaintChannelTable(x) + (x.byChannel?.length ? '<div style="height:16px;line-height:16px;font-size:0;">&nbsp;</div>' : '') + breakdown + countries + detail + carried,
  )
}

// ─── AI messages · AI calls · AI mails ────────────────────────────────────────

/** Rows printed per list in the mail. */
const AI_LIST_CAP = 8

function aiSubHead(title: string, note: string): string {
  return `<div class="h3" style="padding-top:6px;">${esc(title)}${note ? ` <span style="font-weight:400;color:${C.muted};text-transform:none;letter-spacing:0;">· ${note}</span>` : ''}</div>`
}

function aiMessagesBlock(m: AiMessagesBlock): string {
  if (!m.available) return aiSubHead('💬 WhatsApp messages', '') + emptyNote(m.error ?? 'WhatsApp messages are not available on this environment.')
  if (!m.total) return aiSubHead('💬 WhatsApp messages', '') + emptyNote('No WhatsApp messages were sent in this period.')

  const head = aiSubHead('💬 WhatsApp messages',
    `${num(m.chats)} chats · ${num(m.bookings)} bookings · ${num(m.automatic)} automatic · ${num(m.desk)} by the desk${m.tests ? ` · ${num(m.tests)} test` : ''}`)

  const kpis = kpiRow([
    { label: 'Sent', value: num(m.total), note: `${m.deliveryRate}% delivered`, color: C.ink },
    { label: 'Delivered', value: num(m.delivered), note: 'seen included', color: C.good },
    { label: 'Seen', value: num(m.seen), note: `${m.seenRate}% of delivered`, color: C.b2b },
    { label: 'Replied', value: num(m.replied), note: `${m.replyRate}% reply rate`, color: C.b2c },
    { label: 'Failed', value: num(m.failed), note: m.retried ? `${num(m.retried)} retried` : m.scheduled ? `${num(m.scheduled)} scheduled` : undefined, color: m.failed ? C.bad : C.ink },
  ])

  const cats = tableOpen([
    { text: 'Message type' }, { text: 'Sent', align: 'right', width: '55' },
    { text: 'Delivered', align: 'right', width: '75' }, { text: 'Failed', align: 'right', width: '55' }, { text: '', width: '120' },
  ]) + m.byCategory.map(c => `<tr>
      ${td(`${c.emoji} ${esc(c.label)}`, { bold: true, color: C.ink, nowrap: true })}
      ${td(num(c.total), { align: 'right', bold: true, color: C.ink })}
      ${td(`${c.deliveryRate}%`, { align: 'right', color: c.deliveryRate >= 90 ? C.good : c.deliveryRate >= 70 ? C.warn : C.bad, bold: true })}
      ${td(c.failed ? num(c.failed) : '—', { align: 'right', bold: c.failed > 0, color: c.failed ? C.bad : C.faint })}
      ${td(bar(c.total, m.byCategory[0]?.total ?? 0, C.brand))}
    </tr>`).join('') + TABLE_CLOSE

  const fails = m.failReasons.length
    ? `<div style="padding-top:14px;"><div class="h3">Why messages failed</div>` +
      tableOpen([{ text: 'Reason' }, { text: 'Code', width: '60' }, { text: 'Count', align: 'right', width: '55' }]) +
      m.failReasons.slice(0, AI_LIST_CAP).map(f => `<tr>
        ${td(esc(truncate(f.reason, 120)))}
        ${td(f.code != null ? esc(f.code) : '—', { color: C.muted, nowrap: true })}
        ${td(num(f.count), { align: 'right', bold: true, color: C.bad })}
      </tr>`).join('') + TABLE_CLOSE + '</div>'
    : ''

  const capped = m.truncated ? `<div class="more">The day sent more messages than one board loads — figures cover the newest ones; open AI Messages for the rest.</div>` : ''
  return head + kpis + cats + fails + capped
}

function aiCallsBlock(c: AiCallsBlock): string {
  if (!c.available) return aiSubHead('📞 AI calls', '') + emptyNote(c.error ?? 'AI calls are not available on this environment.')
  if (!c.assigned && !c.done) return aiSubHead('📞 AI calls', '') + emptyNote('No AI calls were due in this period.')

  const head = aiSubHead('📞 AI calls', `${num(c.bookings)} bookings · ${c.completionRate}% answered`)

  const kpis = kpiRow([
    { label: 'Calls due', value: num(c.assigned), color: C.ink },
    { label: 'Answered', value: num(c.done), note: `${c.completionRate}% of due`, color: C.good },
    { label: 'Missed', value: num(c.missed), color: c.missed ? C.bad : C.ink },
    { label: 'Pending', value: num(c.pending), note: c.skipped ? `${num(c.skipped)} skipped` : undefined, color: c.pending ? C.warn : C.ink },
    { label: 'Bad calls', value: num(c.verdicts.bad), note: `${num(c.verdicts.good)} good · ${num(c.verdicts.warning)} warn${c.openAlerts ? ` · ${num(c.openAlerts)} open alerts` : ''}`, color: c.verdicts.bad ? C.bad : C.ink },
  ])

  const phases = tableOpen([
    { text: 'Call' }, { text: 'Due', align: 'right', width: '55' }, { text: 'Answered', align: 'right', width: '75' },
    { text: 'Missed', align: 'right', width: '60' }, { text: 'Pending', align: 'right', width: '60' },
  ]) + c.byPhase.filter(p => p.assigned || p.done).map(p => `<tr>
      ${td(esc(p.label), { bold: true, color: C.ink, nowrap: true })}
      ${td(num(p.assigned), { align: 'right', bold: true, color: C.ink })}
      ${td(num(p.done), { align: 'right', color: C.good, bold: true })}
      ${td(p.missed ? num(p.missed) : '—', { align: 'right', color: p.missed ? C.bad : C.faint, bold: p.missed > 0 })}
      ${td(p.pending ? num(p.pending) : '—', { align: 'right', color: p.pending ? C.warn : C.faint })}
    </tr>`).join('') + TABLE_CLOSE

  const issues = c.issues.length
    ? `<div style="padding-top:14px;"><div class="h3">Calls to look at — worst first</div>` +
      tableOpen([{ text: 'Ref' }, { text: 'Call', width: '70' }, { text: 'Level', width: '60' }, { text: 'What happened' }]) +
      c.issues.slice(0, AI_LIST_CAP).map(i => `<tr>
        ${td(refCell(i.bookingRef, i.customerName), { nowrap: true })}
        ${td(esc(AI_CALL_PHASE[i.phase] ?? i.phase), { color: C.muted, nowrap: true })}
        ${td(i.level === 'bad' ? pill('BAD', '#ffffff', C.bad) : pill('WARN', '#ffffff', C.warn), { nowrap: true })}
        ${td(esc(truncate(i.detail ? `${i.reason} — ${i.detail}` : i.reason, 160)))}
      </tr>`).join('') + TABLE_CLOSE + moreNote(Math.min(AI_LIST_CAP, c.issues.length), c.issues.length, 'calls') + '</div>'
    : ''

  const partial = c.warnings.length ? `<div class="more">${esc(c.warnings[0])}</div>` : ''
  return head + kpis + phases + issues + partial
}

function aiMailsBlock(x: AiMailsBlock): string {
  if (!x.available) return aiSubHead('✉️ Mails', '') + emptyNote(x.error ?? 'Mail threads are not available on this environment.')
  if (!x.conversations) return aiSubHead('✉️ Mails', '') + emptyNote('No mail conversations had activity in this period.')

  const head = aiSubHead('✉️ Mails', `${num(x.conversations)} conversations · ${num(x.newThreads)} new`)

  const kpis = kpiRow([
    { label: 'Mails sent', value: num(x.sentOut), color: C.ink },
    { label: 'Replies in', value: num(x.repliesIn), color: C.b2c },
    { label: 'Needs reply', value: num(x.needsReply), note: x.unread ? `${num(x.unread)} unread` : undefined, color: x.needsReply ? C.bad : C.ink },
    { label: 'Failed', value: num(x.failed), color: x.failed ? C.bad : C.ink },
  ])

  const sources = tableOpen([
    { text: 'Sent from' }, { text: 'Threads', align: 'right', width: '60' }, { text: 'Sent', align: 'right', width: '55' },
    { text: 'Replies', align: 'right', width: '60' }, { text: 'Waiting', align: 'right', width: '60' },
  ]) + x.bySource.map(s => `<tr>
      ${td(esc(s.label), { bold: true, color: C.ink, nowrap: true })}
      ${td(num(s.threads), { align: 'right', bold: true, color: C.ink })}
      ${td(num(s.sentOut), { align: 'right' })}
      ${td(num(s.repliesIn), { align: 'right' })}
      ${td(s.needsReply ? num(s.needsReply) : '—', { align: 'right', bold: s.needsReply > 0, color: s.needsReply ? C.bad : C.faint })}
    </tr>`).join('') + TABLE_CLOSE

  const capped = x.truncated ? `<div class="more">More threads than one read covers — open AI Mails for the full list.</div>` : ''
  return head + kpis + sources + capped
}

function aiCommsSection(d: ReportData): string {
  const a = d.aiComms
  if (!a) return ''
  const gap = '<div style="height:18px;line-height:18px;font-size:0;">&nbsp;</div>'
  return section(
    'AI messages · calls · mails',
    `${d.window.label} · what the system sent guests, drivers and agents`,
    C.brand,
    aiMessagesBlock(a.messages) + gap + aiCallsBlock(a.calls) + gap + aiMailsBlock(a.mails),
  )
}

/** "82 test files, 105 B2B Agent Portal flights, 2 replaced B2C versions". */
function upcomingLeftOutText(l: NonNullable<ReportData['upcoming']['leftOut']>): string {
  const some = (n: number, one: string, many: string) => (n > 0 ? [`${num(n)} ${n === 1 ? one : many}`] : [])
  return [
    ...(l.testsChecked === false ? ['test register not readable, so tests may be counted'] : some(l.tests, 'test file', 'test files')),
    ...some(l.portal ?? 0, 'B2B Agent Portal flight', 'B2B Agent Portal flights'),
    ...some(l.replaced, 'replaced B2C version', 'replaced B2C versions'),
  ].join(', ')
}

/** The All Bookings result bar as one table: status, country, channel, marks. */
function upcomingBreakdownBlock(d: ReportData): string {
  const b = d.upcoming.breakdown
  if (!b) return ''
  const from = formatReportDate(shiftDate(d.window.today, 1))
  const group = (title: string, rows: typeof b.byStatus) => rows.length
    ? `<tr><td colspan="4" style="padding:9px 8px 4px 8px;font:700 10px/1.3 ${FONT};color:${C.muted};text-transform:uppercase;letter-spacing:.08em;">${esc(title)}</td></tr>` +
      rows.map(r => `<tr>
        ${td(esc(r.label), { color: C.ink })}
        ${td(num(r.all), { align: 'right', bold: true, color: C.ink })}
        ${td(num(r.active), { align: 'right' })}
        ${td(r.cancelled ? num(r.cancelled) : '—', { align: 'right', color: C.muted })}
      </tr>`).join('')
    : ''
  const left = d.upcoming.leftOut ? upcomingLeftOutText(d.upcoming.leftOut) : ''
  return `<div style="padding-bottom:18px;"><div class="h3">Same count as All Bookings (arrival from ${from})</div>` +
    tableOpen([
      { text: '' },
      { text: 'On the page', align: 'right', width: '90' },
      { text: 'Active', align: 'right', width: '70' },
      { text: 'Cancelled / pending', align: 'right', width: '120' },
    ]) +
    `<tr>
      ${td('Total', { bold: true, color: C.ink })}
      ${td(num(b.all), { align: 'right', bold: true, color: C.ink })}
      ${td(num(b.active), { align: 'right', bold: true, color: C.brand })}
      ${td(num(b.cancelled + b.pendingCancel), { align: 'right', bold: true, color: C.muted })}
    </tr>` +
    group('Status', b.byStatus) + group('Country', b.byCountry) + group('Channel', b.byChannel) + group('Also', b.marks) +
    TABLE_CLOSE +
    (left ? `<div class="more">Not in these counts: ${esc(left)}.</div>` : '') + '</div>'
}

function upcomingSection(d: ReportData): string {
  const u = d.upcoming

  const kpis = kpiRow([
    { label: 'Upcoming tours', value: num(u.total), color: C.brand },
    { label: 'Next 7 days', value: num(u.next7), color: C.warn },
    { label: 'Next 30 days', value: num(u.next30) },
    { label: 'Guests expected', value: num(u.pax) },
  ])

  const months = u.byMonth.length
    ? (() => {
        const max = Math.max(...u.byMonth.map(m => m.bookings))
        return `<div class="h3">Arrivals by month</div>` +
          tableOpen([{ text: 'Month' }, { text: 'Tours', align: 'right', width: '60' }, { text: 'Pax', align: 'right', width: '55' }, { text: '', width: '130' }]) +
          u.byMonth.map(m => `<tr>
            ${td(esc(m.label), { bold: true, color: C.ink, nowrap: true })}
            ${td(num(m.bookings), { align: 'right', bold: true, color: C.ink })}
            ${td(num(m.pax), { align: 'right' })}
            ${td(bar(m.bookings, max, C.b2b))}
          </tr>`).join('') + TABLE_CLOSE
      })()
    : ''

  const imminent = u.imminent.length
    ? `<div style="padding-top:18px;"><div class="h3">Next arrivals</div>` +
      tableOpen([{ text: 'Ref' }, { text: 'Src', width: '46' }, { text: 'Country' }, { text: 'Arrives' }, { text: 'Pax', align: 'right', width: '45' }, { text: 'Status' }]) +
      u.imminent.map((b: BookingLine) => `<tr>
        ${td(`<strong style="color:${C.ink};">${esc(b.bookingRef)}</strong>`, { nowrap: true })}
        ${td(sourcePill(b.source), { nowrap: true })}
        ${td(esc(b.countryLabel), { nowrap: true })}
        ${td(shortDate(b.arrivalDate), { nowrap: true })}
        ${td(num(b.pax), { align: 'right' })}
        ${td(esc(statusWord(b.status)), { color: C.muted, nowrap: true })}
      </tr>`).join('') + TABLE_CLOSE
    : emptyNote('Nothing on the forward book.')

  return section(
    'Upcoming tours',
    `Arriving from ${formatReportDate(shiftDate(d.window.today, 1))} onwards · active bookings`,
    C.b2c,
    kpis + upcomingBreakdownBlock(d) +
      `<div class="h3">Country-wise (active)</div>${countryTable(u.byCountry)}` +
      (months ? `<div style="padding-top:18px;">${months}</div>` : '') +
      imminent,
  )
}

// ─── Operations board (today + next 7 days) ───────────────────────────────────

/** References printed per list in the mail; the workbook carries every one. */
const BOARD_LIST_CAP = 30

/** The three movement tiles, coloured like the board's own hero cards. */
function boardMovementTiles(v: BoardView): string {
  const tile = (label: string, m: BoardView['onGround'], bg: string) => `
    <td width="33%" valign="top" style="padding:0 4px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="mv" style="background:${bg};">
        <tr><td style="padding:13px 14px 12px 14px;">
          <div class="mv-l">${esc(label)}</div>
          <div class="mv-v">${num(m.files)}</div>
          <div class="mv-n"><b>${num(m.pax)} pax</b><br>B2B ${num(m.b2b)} · B2C ${num(m.b2c)}</div>
        </td></tr>
      </table>
    </td>`
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 -4px 14px -4px;"><tr>
    ${tile('On ground', v.onGround, '#4f46e5')}
    ${tile(v.days === 1 ? 'Arrivals' : `Arrivals · ${v.days}d`, v.arrivals, '#059669')}
    ${tile(v.days === 1 ? 'Departures' : `Departures · ${v.days}d`, v.departures, '#0284c7')}
  </tr></table>`
}

/** B2B / B2C / live total, then Hotel Only, pending and Cancelled on their own lines. */
function boardSegmentTable(v: BoardView): string {
  const tint: Partial<Record<BoardSegment['key'], string>> = {
    B2B: C.b2b, B2C: C.b2c, HOTEL_ONLY: '#92400e', CANCEL_PENDING: C.warn, CANCELLED: C.bad,
  }
  return tableOpen([
    { text: 'Segment' },
    { text: 'Files', align: 'right', width: '52' },
    { text: 'Pax', align: 'right', width: '52' },
    { text: 'Arrive', align: 'right', width: '56' },
    { text: 'Depart', align: 'right', width: '56' },
    { text: 'B2B', align: 'right', width: '44' },
    { text: 'B2C', align: 'right', width: '44' },
  ]) + v.segments.map(s => {
    const total = s.key === 'LIVE'
    const style = total ? ` style="background:${C.wash};"` : ''
    const label = s.aside
      ? `<span style="color:${tint[s.key] ?? C.muted};">${s.key === 'CANCELLED' ? '' : '&nbsp;&nbsp;↳ '}${esc(s.label)}</span>`
      : `<span style="color:${tint[s.key] ?? C.ink};">${esc(s.label)}</span>`
    const n = (x: number) => (x ? num(x) : `<span class="na">0</span>`)
    return `<tr${style}>
      ${td(label, { bold: !s.aside, nowrap: true })}
      ${td(n(s.files), { align: 'right', bold: total })}
      ${td(n(s.pax), { align: 'right' })}
      ${td(n(s.arrivals), { align: 'right' })}
      ${td(n(s.departures), { align: 'right' })}
      ${td(s.key === 'B2B' || s.key === 'B2C' ? '' : n(s.b2b), { align: 'right', color: C.b2b })}
      ${td(s.key === 'B2B' || s.key === 'B2C' ? '' : n(s.b2c), { align: 'right', color: C.b2c })}
    </tr>`
  }).join('') + TABLE_CLOSE
}

/** The five check cards as one table: covered / scope, the % and the channel split. */
function boardCheckTable(v: BoardView): string {
  const frac = (x: { covered: number; scope: number }) =>
    x.scope ? `${num(x.covered)}<span class="sub">/${num(x.scope)}</span>` : '<span class="na">—</span>'
  return tableOpen([
    { text: 'Check' },
    { text: 'Done', align: 'right', width: '62' },
    { text: '%', align: 'center', width: '46' },
    { text: 'Part', align: 'right', width: '38' },
    { text: 'Pending', align: 'right', width: '52' },
    { text: 'B2B', align: 'right', width: '56' },
    { text: 'B2C', align: 'right', width: '46' },
  ]) + v.checks.map(c => {
    const p = c.scope ? Math.round((c.covered / c.scope) * 100) : null
    const cls = p === null ? '' : p >= 90 ? 'ok' : p >= 50 ? 'wn' : 'bd'
    return `<tr>
      ${td(`<b>${esc(c.label)}</b><div class="sub">${esc(c.hint)}</div>`)}
      ${td(frac(c), { align: 'right', bold: true, nowrap: true })}
      ${td(p === null ? '<span class="na">—</span>' : `<span class="pc ${cls}">${p}%</span>`, { align: 'center' })}
      ${td(c.partial ? num(c.partial) : '<span class="na">0</span>', { align: 'right' })}
      ${td(c.pending ? num(c.pending) : '<span class="na">0</span>', { align: 'right', bold: !!c.pending, color: c.pending ? C.bad : undefined })}
      ${td(frac(c.b2b), { align: 'right', nowrap: true })}
      ${td(frac(c.b2c), { align: 'right', nowrap: true })}
    </tr>`
  }).join('') + TABLE_CLOSE +
  `<div class="more">Done counts fully done and part-done files, as the board's rings do. Reconfirmation is the exception: only fully reconfirmed files count as done, and a delay reason on its own is pending. N/A files (Hotel Only, no tickets to buy, no transfers) are out of scope and left out of each total.</div>`
}

/** "17 of 181 live files fully ready" — the board's readiness strip. */
function boardReadyStrip(v: BoardView): string {
  const p = v.live ? Math.round((v.ready / v.live) * 100) : 0
  const chip = (text: string, bg: string, fg: string) =>
    `<span class="pill" style="background:${bg};color:${fg};margin:0 4px 4px 0;">${text}</span>`
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="kpi" style="margin:4px 0 14px 0;">
    <tr><td style="padding:12px 14px;">
      <div style="font:700 13px/1.4 ${FONT};color:${C.ink};">${num(v.ready)} of ${num(v.live)} live files fully ready <span style="color:${p >= 50 ? C.good : C.warn};">· ${p}%</span></div>
      <div style="padding-top:8px;">${segBar([{ value: v.ready, color: C.good }, { value: v.live - v.ready, color: '#fde68a' }], 8)}</div>
      <div style="padding-top:9px;">
        ${chip(`${num(v.hotelOnly)} Hotel Only`, '#fef3c7', '#92400e')}
        ${chip(`${num(v.cancelled)} Cancelled`, '#f1f5f9', '#475569')}
        ${v.cancelPending ? chip(`${num(v.cancelPending)} cancellation pending`, '#fff7ed', '#9a3412') : ''}
        ${v.d10.breached ? chip(`${num(v.d10.breached)} past D-${RECONFIRM_DUE_DAYS} · ${num(v.d10.unexplained)} unexplained`, '#fef2f2', '#991b1b') : ''}
        ${v.testFiles ? chip(`${num(v.testFiles)} test file${v.testFiles === 1 ? '' : 's'} included`, '#f8fafc', C.muted) : ''}
      </div>
    </td></tr>
  </table>`
}

/** The seven days one row each. */
function boardPerDayTable(days: BoardDay[]): string {
  const n = (x: number) => (x ? num(x) : '<span class="na">0</span>')
  return tableOpen([
    { text: 'Day' },
    { text: 'On grd', align: 'right', width: '50' },
    { text: 'Pax', align: 'right', width: '42' },
    { text: 'Arr', align: 'right', width: '36' },
    { text: 'Dep', align: 'right', width: '36' },
    { text: 'B2B', align: 'right', width: '38' },
    { text: 'B2C', align: 'right', width: '36' },
    { text: 'Hotel', align: 'right', width: '40' },
    { text: 'Canc', align: 'right', width: '38' },
    { text: 'Ready', align: 'right', width: '44' },
    { text: 'Drv ✓', align: 'right', width: '44' },
    { text: 'No drv', align: 'right', width: '46' },
  ]) + days.map((x, i) => `<tr${i === 0 ? ` style="background:#eef2ff;"` : ''}>
    ${td(`${esc(formatReportDate(x.date, { weekday: true }).replace(/ \d{4}$/, ''))}${i === 0 ? ' <span class="pill" style="background:#4f46e5;color:#fff;">TOMORROW</span>' : ''}`, { nowrap: true, bold: true })}
    ${td(num(x.onGround), { align: 'right', bold: true })}
    ${td(num(x.pax), { align: 'right' })}
    ${td(n(x.arrivals), { align: 'right' })}
    ${td(n(x.departures), { align: 'right' })}
    ${td(n(x.b2b), { align: 'right' })}
    ${td(n(x.b2c), { align: 'right' })}
    ${td(n(x.hotelOnly), { align: 'right' })}
    ${td(n(x.cancelled), { align: 'right' })}
    ${td(n(x.ready), { align: 'right' })}
    ${td(n(x.driverDone), { align: 'right', bold: x.driverDone > 0, color: x.driverDone ? C.good : undefined })}
    ${td(n(x.driverPending), { align: 'right', bold: x.driverPending > 0, color: x.driverPending ? C.bad : undefined })}
  </tr>`).join('') + TABLE_CLOSE +
  `<div class="more">On grd = live files on the ground that day (cancelled not counted). Drv ✓ = driver allocation done — at least one driver or vendor on the movement chart. No drv = no driver or vendor on any movement yet. Hotel Only and no-transfer files are in neither.</div>`
}

/**
 * A booking list as one compact paragraph of references — cancelled, Hotel
 * Only, B2C. Deliberately not a table: four tables of booking rows cost ~30 KB,
 * which pushed the mail toward Gmail's ~102 KB clipping point. Each ref carries
 * its channel and dates; the full rows are on the workbook's own tab.
 */
function boardList(title: string, rows: BoardRow[], opts: { accent: string; bg: string; tab: string }): string {
  if (!rows.length) return ''
  const shown = rows.slice(0, BOARD_LIST_CAP)
  return `<div style="padding-top:14px;">
    <div class="h3"><span style="color:${opts.accent};">&#9679;</span> ${esc(title)} — ${num(rows.length)}</div>
    <div style="background:${opts.bg};border-radius:8px;padding:9px 11px;font:400 11.5px/1.9 ${FONT};color:${C.body};">${
      shown.map(r => `<span class="nw"><b style="color:${C.ink};">${esc(r.bookingRef)}</b>${r.source === 'B2C' ? '<sup style="color:#7c3aed;">B2C</sup>' : ''} <span class="sub">${esc(shortDate(r.arrivalDate).slice(0, 6))}–${esc(shortDate(r.departureDate).slice(0, 6))}${r.onToday ? ' · today' : ''}</span></span>`).join(' &nbsp;·&nbsp; ')
    }${rows.length > shown.length ? ` &nbsp;… and ${num(rows.length - shown.length)} more` : ''}</div>
    <div class="more" style="padding-top:4px;">Full detail on the “${esc(opts.tab)}” tab of the attached workbook.</div>
  </div>`
}

/**
 * Under the segment table: which B2C files the board left out, so a smaller
 * B2C figure is never read as lost bookings — the same rule as the B2C tile.
 */
function b2cFilterNote(f: B2cBoardFilter | undefined): string {
  if (!f) return ''
  if (!f.checked) {
    return `<div class="more">B2C invoice check skipped — the storefront or accounts ledger could not be read, so every B2C file is counted.</div>`
  }
  const parts = [
    f.notInvoiced ? `${num(f.notInvoiced)} with no B2C invoice (checkout attempt / unpaid link)` : '',
    f.agent ? `${num(f.agent)} agent-portal order${f.agent === 1 ? '' : 's'} (Aahaas B2B Flights report)` : '',
  ].filter(Boolean)
  return `<div class="more">B2C counts only Aahaas B2C invoice bookings, as the B2C invoice mail does${
    parts.length ? ` — left out across today and the next 7 days: ${parts.map(esc).join(' · ')}` : ' — nothing left out'
  }. Orders placed before ${esc(formatReportDate(B2C_INVOICED_SINCE))} (before automatic invoicing) are always counted.</div>`
}

function boardViewBlock(title: string, tag: string, tagColor: string, v: BoardView, extra = '', filter?: B2cBoardFilter): string {
  return `<div style="padding:4px 0 6px 0;">
      <span class="pill" style="background:${tagColor};color:#ffffff;">${esc(tag)}</span>
      <span style="font:800 15px/1.4 ${FONT};color:${C.ink};padding-left:6px;">${esc(title)}</span>
      <span style="font:400 12px/1.4 ${FONT};color:${C.muted};padding-left:6px;">${esc(v.label)}</span>
    </div>
    <div style="padding-top:8px;">${boardMovementTiles(v)}</div>
    <div class="h3">B2B · B2C · Hotel Only · Cancelled</div>
    ${boardSegmentTable(v)}
    ${b2cFilterNote(filter)}
    <div class="h3" style="padding-top:16px;">Checks</div>
    ${boardCheckTable(v)}
    ${boardReadyStrip(v)}
    ${extra}`
}

/**
 * The operations board — today, then the next 7 days — in the same terms the
 * dashboard uses. See `ops-board-digest.ts` for the counting rules.
 */
function opsBoardSection(d: ReportData): string {
  const b = d.opsBoard
  if (!b) return ''
  if (!b.available || !b.today || !b.week) {
    return section('Operations board', 'Today and the next 7 days', '#4f46e5',
      emptyNote('The operations board could not be read while this report was written — open the dashboard for today’s figures.'))
  }
  const t = b.today
  const w = b.week

  const countries = w.byCountry.length > 1
    ? `<div class="h3" style="padding-top:4px;">Country-wise · next 7 days</div>` +
      tableOpen([
        { text: 'Country' }, { text: 'Live', align: 'right', width: '50' }, { text: 'Pax', align: 'right', width: '50' },
        { text: 'B2B', align: 'right', width: '44' }, { text: 'B2C', align: 'right', width: '44' },
        { text: 'Hotel', align: 'right', width: '44' }, { text: 'Canc', align: 'right', width: '44' },
      ]) + w.byCountry.map(c => `<tr>
        ${td(esc(c.label), { bold: true })}
        ${td(num(c.files), { align: 'right', bold: true })}
        ${td(num(c.pax), { align: 'right' })}
        ${td(num(c.b2b), { align: 'right', color: C.b2b })}
        ${td(num(c.b2c), { align: 'right', color: C.b2c })}
        ${td(num(c.hotelOnly), { align: 'right', color: '#92400e' })}
        ${td(num(c.cancelled), { align: 'right', color: C.muted })}
      </tr>`).join('') + TABLE_CLOSE
    : ''

  const live = w.rows.filter(r => !r.cancelled)
  const lists =
    boardList('Cancelled in the next 7 days — not counted', w.rows.filter(r => r.cancelled), { accent: C.bad, bg: '#fef2f2', tab: 'Cancelled' }) +
    boardList('Cancellation pending — still counted', live.filter(r => r.cancelPending), { accent: C.warn, bg: '#fff7ed', tab: 'Cancelled' }) +
    boardList('Hotel Only in the next 7 days', live.filter(r => r.hotelOnly), { accent: '#d97706', bg: '#fffbeb', tab: 'Hotel Only' }) +
    boardList('B2C (Aahaas storefront) in the next 7 days', live.filter(r => r.source === 'B2C'), { accent: C.b2c, bg: '#f5f3ff', tab: 'B2C Files' })

  const notes = [
    !b.callDataAvailable ? 'The TE call tables could not be read, so Reconfirmation and Call Requests may read lower than the board.' : '',
    b.truncated ? 'The board hit its row limit for this window; figures may be incomplete.' : '',
  ].filter(Boolean)

  return section(
    'Operations board',
    `Today and the next 7 days · B2B and B2C apart, Hotel Only and Cancelled on their own lines · same rules as the dashboard`,
    '#4f46e5',
    boardViewBlock('Today', 'TODAY', '#4f46e5', t, '', b.b2cFilter) +
      `<div style="border-top:1px dashed ${C.line};margin:10px 0 14px 0;font-size:0;line-height:0;">&nbsp;</div>` +
      boardViewBlock('Next 7 days', 'D+1 → D+7', '#0f766e', w,
        `<div class="h3">Day by day</div>${boardPerDayTable(w.perDay)}<div style="padding-top:16px;">${countries}</div>`) +
      lists +
      (notes.length ? `<div class="more">${notes.map(esc).join(' ')}</div>` : ''),
  )
}

// ─── Shell ────────────────────────────────────────────────────────────────────

export interface RenderOptions {
  /** Which sections to include, in the order they appear. */
  sections?: { created?: boolean; parity?: boolean; onGround?: boolean; drivers?: boolean; readiness?: boolean; reconfirm?: boolean; complaints?: boolean; aiComms?: boolean; upcoming?: boolean }
  /** Optional AI-written paragraph placed above the sections. */
  narrative?: string | null
  /** Absolute dashboard URL for the footer link. */
  dashboardUrl?: string | null
  scheduleName?: string
  /** Marks the mail as a manual/test send. */
  testSend?: boolean
  /** Opt back in to the AppleSystem parity card — off by default since Nov 2026. */
  showParity?: boolean
}

/** "WED / 18 / NOV 2026" — the date as a tear-off calendar leaf. */
function calendarLeaf(iso: string): string {
  const dt = new Date(`${iso}T00:00:00Z`)
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(dt)
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="right" style="border-collapse:separate;border-radius:12px;overflow:hidden;background:#ffffff;">
    <tr><td align="center" style="background:${C.bad};padding:4px 16px;font:800 10px/1.4 ${FONT};color:#ffffff;letter-spacing:.14em;text-transform:uppercase;">${esc(part({ weekday: 'short' }))}</td></tr>
    <tr><td align="center" style="padding:4px 16px 0 16px;font:800 30px/1.1 ${FONT};color:${C.ink};letter-spacing:-.02em;">${esc(part({ day: '2-digit' }))}</td></tr>
    <tr><td align="center" style="padding:0 16px 7px 16px;font:700 10px/1.4 ${FONT};color:${C.muted};letter-spacing:.08em;text-transform:uppercase;">${esc(part({ month: 'short', year: 'numeric' }))}</td></tr>
  </table>`
}

/**
 * The few things that most need a human this morning, as chips under the
 * title — the mail's own subject line made readable. Worst first, capped at
 * four; an all-clear chip when nothing is open.
 */
function focusChips(d: ReportData): string {
  const items: { color: string; text: string }[] = []
  const d1 = d.readiness.drivers.byDay[0]
  const d1Open = d1 ? d1.partial + d1.pending : 0
  if (d.parity.available && !d.parity.inParity && d.parity.missing > 0) {
    items.push({ color: HERO.bad, text: `${num(d.parity.missing)} AppleSystem booking${d.parity.missing === 1 ? '' : 's'} missing` })
  }
  if (d1Open) items.push({ color: HERO.bad, text: `${num(d1Open)} tour${d1Open === 1 ? '' : 's'} tomorrow without a driver` })
  const { tomorrowNotReady } = arrivalsNotReady(d)
  if (tomorrowNotReady) {
    items.push({ color: HERO.warn, text: `${num(tomorrowNotReady)} arrival${tomorrowNotReady === 1 ? '' : 's'} tomorrow not ready` })
  }
  const d10Open = d.readiness.drivers10.partial + d.readiness.drivers10.pending
  if (d10Open) items.push({ color: HERO.warn, text: `${num(d10Open)} tour${d10Open === 1 ? '' : 's'} in ${d.readiness.drivers10.days} days need a driver` })
  if (d.reconfirm.unexplained) items.push({ color: HERO.warn, text: `${num(d.reconfirm.unexplained)} late reconfirmation${d.reconfirm.unexplained === 1 ? '' : 's'} unexplained` })
  if (d.complaints.open) items.push({ color: HERO.bad, text: `${num(d.complaints.open)} open complaint${d.complaints.open === 1 ? '' : 's'}` })

  const shown = items.length ? items.slice(0, 4) : [{ color: HERO.good, text: 'All clear — nothing urgent open' }]
  return shown.map(i =>
    `<span style="display:inline-block;margin:8px 6px 0 0;padding:5px 11px;border-radius:999px;background:${HERO.deep};border:1px solid ${HERO.tileLine};font:600 11.5px/1.4 ${FONT};color:#ffffff;white-space:nowrap;"><span style="color:${i.color};font-size:12px;">&#9679;</span>&nbsp; ${esc(i.text)}</span>`,
  ).join('')
}

function headerBlock(d: ReportData, opts: RenderOptions): string {
  const w = d.window
  // A back-dated view says so on its face: the counts are for the chosen period,
  // but the forward-looking sections read from today's booking records, so it is
  // not the mail that went out that morning and must not be mistaken for it.
  const badge = [
    opts.testSend ? 'TEST SEND' : '',
    w.anchored ? `BACK-DATED TO ${formatReportDate(w.toDate).toUpperCase()}` : '',
  ].filter(Boolean).map(text =>
    `<span style="display:inline-block;margin:0 0 8px 5px;padding:3px 9px;border-radius:999px;background:${HERO.tile};border:1px solid ${HERO.tileLine};color:#ffffff;font:700 10px/1.5 ${FONT};letter-spacing:.08em;">${esc(text)}</span>`,
  ).join('')
  return `
  <tr><td style="background:${C.brandDeep};background-image:linear-gradient(135deg,${HERO.deep} 0%,${C.brand} 100%);padding:26px 24px 20px 24px;border-radius:16px 16px 0 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td valign="top">
          <div style="font:700 11px/1.4 ${FONT};color:${HERO.eyebrow};text-transform:uppercase;letter-spacing:.16em;">AppleHolidays Operations · Morning Briefing</div>
          <div style="font:800 28px/1.15 ${FONT};color:#ffffff;padding-top:8px;letter-spacing:-0.02em;">${esc(PERIOD_LABEL[w.period])} Operations Report</div>
          <div style="font:400 13px/1.5 ${FONT};color:${HERO.soft};padding-top:5px;">${esc(w.label)}</div>
        </td>
        <td align="right" valign="top" style="white-space:nowrap;padding-left:12px;">
          ${badge ? `<div>${badge}</div>` : ''}
          ${w.period === 'DAILY' ? calendarLeaf(w.fromDate) : ''}
        </td>
      </tr>
      <tr><td colspan="2" style="padding-top:12px;">
        <div style="font:700 10px/1.4 ${FONT};color:${HERO.eyebrow};text-transform:uppercase;letter-spacing:.14em;">Today’s focus</div>
        ${focusChips(d)}
      </td></tr>
    </table>
  </td></tr>`
}

/** The day's "Today new & updated" figure — see `todayNewAndUpdated()`. */
function newBookingsCount(d: ReportData): number {
  return todayNewAndUpdated(d)
}

interface RibbonTile {
  label: string
  value: string
  sub: string
  /** Status colour for the top edge; neutral tiles use the band's own line. */
  tone?: 'good' | 'warn' | 'bad'
  /** Draws a small progress bar for "x of y" tiles. */
  ratio?: { done: number; of: number }
  /**
   * Which business the tile counts — a coloured chip before the label and the
   * same colour on the top edge (a status `tone` still wins the edge), so the
   * B2B and B2C cards tell apart at a glance with short labels.
   */
  channel?: 'B2B' | 'B2C'
  /** Small dim line under the sub — what the tile counts, or its time range. */
  note?: string
  /**
   * A short breakdown under the sub: label left, figure right, and an optional
   * dim line below (e.g. the complaint channels, each split by country).
   * Plain text — escaped here.
   */
  rows?: { label: string; value: string; detail?: string; tone?: 'good' | 'warn' | 'bad' }[]
}

const CHANNEL_EDGE = { B2B: C.b2b, B2C: C.b2c } as const

/** Green when nothing is open, amber while mostly there, red otherwise. */
function ratioTone(done: number, of: number): 'good' | 'warn' | 'bad' {
  if (!of || done >= of) return 'good'
  return done / of >= 0.8 ? 'warn' : 'bad'
}

function ribbonTile(t: RibbonTile, width: number): string {
  const edge = t.tone ? HERO[t.tone] : t.channel ? CHANNEL_EDGE[t.channel] : HERO.tileLine
  const chip = t.channel
    ? `<span style="display:inline-block;margin-right:6px;padding:1px 6px;border-radius:999px;background:${CHANNEL_EDGE[t.channel]};color:#ffffff;font:800 9px/1.5 ${FONT};letter-spacing:.06em;vertical-align:1px;">${t.channel}</span>`
    : ''
  const pct = t.ratio && t.ratio.of ? Math.max(0, Math.min(100, Math.round((t.ratio.done / t.ratio.of) * 100))) : null
  const bar = pct === null ? '' : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:7px;border-collapse:separate;border-radius:999px;overflow:hidden;"><tr>${
    pct > 0 ? `<td width="${pct}%" style="background:${edge};height:5px;line-height:5px;font-size:0;">&nbsp;</td>` : ''
  }${pct < 100 ? `<td style="background:${HERO.track};height:5px;line-height:5px;font-size:0;">&nbsp;</td>` : ''}</tr></table>`
  return `<td width="${width}%" valign="top" style="padding:5px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${HERO.tile};border-top:3px solid ${edge};border-radius:10px;border-collapse:separate;">
      <tr><td style="padding:11px 12px 12px 12px;">
        <div style="font:700 10px/1.3 ${FONT};color:${HERO.eyebrow};text-transform:uppercase;letter-spacing:.08em;white-space:nowrap;">${chip}${esc(t.label)}</div>
        <div style="font:800 24px/1.15 ${FONT};color:#ffffff;padding-top:5px;letter-spacing:-.02em;white-space:nowrap;">${t.value}</div>
        ${bar}
        <div style="font:400 11px/1.45 ${FONT};color:${HERO.soft};padding-top:5px;">${esc(t.sub)}</div>
        ${t.rows?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:7px;border-top:1px solid ${HERO.tileLine};">${
          t.rows.map(r => `<tr>
            <td style="padding:5px 0 0 0;font:600 11px/1.35 ${FONT};color:#ffffff;white-space:nowrap;">${esc(r.label)}</td>
            <td align="right" style="padding:5px 0 0 6px;font:700 11px/1.35 ${FONT};color:${r.tone ? HERO[r.tone] : '#ffffff'};white-space:nowrap;">${esc(r.value)}</td>
          </tr>${r.detail ? `<tr><td colspan="2" style="padding:1px 0 0 0;font:400 10px/1.35 ${FONT};color:${HERO.dim};">${esc(r.detail)}</td></tr>` : ''}`).join('')
        }</table>` : ''}
        ${t.note ? `<div style="font:400 10px/1.4 ${FONT};color:${HERO.dim};padding-top:3px;">${esc(t.note)}</div>` : ''}
      </td></tr>
    </table>
  </td>`
}

/**
 * "All countries · as of 31 Dec 2026 00:15" — which countries a count covers
 * and when it was taken. The board is live and often open on one country, so
 * without this the two could not be compared (31 Dec 2026).
 */
function countScope(d: ReportData): string {
  const at = new Date(d.generatedAt)
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: d.window.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
  const where = d.countries.length ? d.countries.map(c => esc(c.replace(/_/g, ' '))).join(', ') : 'All countries'
  return `${where} · as of ${formatReportDate(dateInTz(at, d.window.timezone))} ${time}`
}

function summaryStrip(d: ReportData): string {
  const sp = d.split
  const ratio = (done: number, of: number) => `${num(done)}<span style="font:700 14px/1 ${FONT};color:${HERO.dim};"> / ${num(of)}</span>`
  const d3 = d.readiness.drivers

  // Two rows of four. Seven-plus tiles in one row squeezed every label onto
  // three lines on a 680px mail; two rows read as "what came in" and "what is
  // ready", which is also the order the sections below follow.
  // Intake: four separate cards, B2B then B2C, each business split the way
  // its accounts invoice mail splits it — this period's own bookings (new,
  // plus booked & amended the same day) apart from older bookings amended in
  // it. No B2B + B2C total: the two are different businesses and the desk
  // reads them apart (Nov 2026).
  const bc = d.b2cDay?.available ? d.b2cDay : null
  // "Amended" = re-issued the same day AND the confirmation actually changed
  // (its value; a currency-only switch does not count). The automatic same-amount `_R2` most new VN files get
  // minutes after the R0 is a re-issue, not an amendment: on 18 Dec 2026 it
  // put 33 of 37 new bookings under "amended" when ~5 had changed. Stored data
  // from before the `changed` flag falls back to the old type rule.
  const sameDayFiles = sp.files.filter(f => f.pass === 'New')
  const isAmended = (f: (typeof sameDayFiles)[number]) => f.type === 'Updated' && (f.changed ?? true)
  const b2bSame = sameDayFiles.filter(isAmended).length
  const b2bNew = sameDayFiles.length - b2bSame
  const b2bReissued = sameDayFiles.filter(f => f.type === 'Updated' && f.changed === false).length
  // Short labels + a B2B / B2C chip: the long "B2B new & same-day amended"
  // wrapped to two lines and the four cards read alike. One-line subs keep
  // the cards one height.
  const intake: RibbonTile[] = [
    {
      channel: 'B2B',
      label: 'New & same-day',
      value: sp.available ? num(sp.todayCount) : num(newBookingsCount(d)),
      sub: sp.available
        ? (sp.files.length ? `${num(b2bNew)} new · ${num(b2bSame)} amended` : 'this period’s own')
        : 'accounts unreachable',
      note: sp.available && sp.files.length
        ? `Booked in the period. Amended = re-issued the same day with a changed amount${b2bReissued ? ` · ${num(b2bReissued)} re-issued at the same value (or only in another currency) count as new` : ''}`
        : undefined,
    },
    {
      channel: 'B2B',
      label: 'Old amendments',
      value: sp.available ? num(sp.oldCount) : '—',
      sub: sp.available
        ? (sp.oldCount ? (sp.oldest ? `oldest ${num(sp.oldest)}d back` : 'older files re-opened') : 'none re-opened')
        : 'accounts unreachable',
    },
    {
      channel: 'B2C',
      label: 'New & same-day',
      value: bc ? num(bc.total - bc.oldAmendedCount) : '—',
      sub: bc
        ? `${num(bc.newCount)} new · ${num(bc.sameDayAmendedCount)} amended${bc.cancelledCount ? ` · ${num(bc.cancelledCount)} cxl` : ''}`
        : 'storefront unreachable',
    },
    {
      channel: 'B2C',
      label: 'Old amendments',
      value: bc ? num(bc.oldAmendedCount) : '—',
      sub: bc ? (bc.oldAmendedCount ? 'older bookings re-issued' : 'none re-opened') : 'storefront unreachable',
    },
  ]
  // The cancellation workflow: requests moved to cancel pending in the period
  // (they need accounts approval), and what accounts approved in it.
  const cf = d.cancellationFlow?.available ? d.cancellationFlow : null
  const ground: RibbonTile[] = [
    // Each says what it counts: tours, not guests, and which dates — "Upcoming"
    // alone read like a week's arrivals when it is every future file.
    {
      label: 'On ground',
      value: num(d.onGround.total),
      sub: `${num(d.onGround.pax)} guests travelling`,
      note: `Tours in-country on ${formatReportDate(d.onGround.date)} · cancelled left out`,
    },
    {
      label: 'Upcoming',
      value: num(d.upcoming.total),
      sub: d.upcoming.days2to7 != null
        ? `${num(d.upcoming.next7)} in 7 days = ${num(d.upcoming.tomorrow ?? 0)} tomorrow + ${num(d.upcoming.days2to7)} in days 2–7`
        : `${num(d.upcoming.next7)} arriving in 7 days`,
      // The same split All Bookings shows for "arrival from tomorrow".
      rows: d.upcoming.breakdown ? [
        { label: 'On the page', value: num(d.upcoming.breakdown.all) },
        { label: 'Active', value: num(d.upcoming.breakdown.active) },
        { label: 'Cancelled', value: num(d.upcoming.breakdown.cancelled) },
        { label: 'Cancel pending', value: num(d.upcoming.breakdown.pendingCancel) },
        ...d.upcoming.breakdown.byCountry.map(r => ({ label: r.label, value: num(r.active) })),
        ...d.upcoming.breakdown.byChannel.map(r => ({ label: r.label, value: num(r.active) })),
      ] : undefined,
      // The big number is every future arrival; All Bookings' "Upcoming" card is days 2–7 only.
      note: `Active arrivals from ${formatReportDate(shiftDate(d.window.today, 1))} on · ${num(d.upcoming.pax)} guests · `
        + `country and channel are active only · All Bookings "Upcoming" card = days 2–7 only`
        + (d.upcoming.leftOut && upcomingLeftOutText(d.upcoming.leftOut) ? ` · not counted: ${upcomingLeftOutText(d.upcoming.leftOut)}` : ''),
    },
    {
      // Moved to cancel pending in the period — each needs accounts approval.
      label: 'Cancel requested',
      value: cf ? num(cf.requested) : '—',
      sub: cf
        ? (cf.requested ? `${num(cf.requestedAwaiting)} await accounts` : 'no cancel request')
        : 'not readable',
      tone: cf && cf.requestedAwaiting ? 'warn' : undefined,
    },
    {
      // Accounts approved in the period; how many were same-day, and the
      // whole queue still waiting on accounts.
      label: 'Cancel approved',
      value: cf ? num(cf.approved) : '—',
      sub: cf ? `${num(cf.approvedSameDay)} same-day · ${num(cf.awaitingAll)} pending` : 'not readable',
      tone: cf && cf.awaitingAll ? 'warn' : cf ? 'good' : undefined,
    },
  ]
  const ac = d.reconfirm.agendaConfirm
  const w = d.window
  // The window the complaints were raised in — one day on a daily mail.
  const complaintRange = w.fromDate === w.toDate
    ? `Raised ${formatReportDate(w.fromDate)}, 00:00 – 23:59`
    : `Raised ${formatReportDate(w.fromDate)} → ${formatReportDate(w.toDate)}`
  // D-10 drivers and the D-10 "Reconfirmed" tile left the ribbon (Dec 2026):
  // the look-ahead's D-7 reconfirmation tile is the one the desk works to, and
  // the D-10 driver horizon still has its own section below.
  const ready: RibbonTile[] = [
    {
      label: `D-${d3.days} drivers`,
      value: ratio(d3.allocated, d3.tours),
      sub: d3.partial + d3.pending ? `${num(d3.partial + d3.pending)} need a driver` : 'all allocated',
      tone: ratioTone(d3.allocated, d3.tours),
      ratio: { done: d3.allocated, of: d3.tours },
    },
    ac
      ? {
          label: 'Agenda confirms',
          value: ratio(ac.confirmed, ac.total),
          sub: ac.pending
            ? [
                // Same three reasons as the Ops Board card ("139 waiting for TE ·
                // 6 unlocked"): "145 pending · 6 unlocked" read as 151 open.
                `${num(Math.max(0, ac.pending - ac.released - ac.noAgenda))} waiting for TE`,
                ac.released ? `${num(ac.released)} unlocked` : '',
                ac.noAgenda ? `${num(ac.noAgenda)} no agenda` : '',
              ].filter(Boolean).join(' · ')
            : 'all confirmed',
          note: `Agendas TE confirmed & locked (Movement Chart seal) · arrivals ${formatReportDate(ac.fromDate)} → ${formatReportDate(ac.toDate)} · ${countScope(d)} · same count as the Ops Board & Agenda Confirmation desk · draft, cancelled, hotel / flight only & test left out`,
          tone: ratioTone(ac.confirmed, ac.total),
          ratio: { done: ac.confirmed, of: ac.total },
        }
      : { label: 'Agenda confirms', value: '—', sub: 'not in this data' },
    {
      label: 'Complaints',
      // QA 19 Dec: complaints still pending from earlier days count in the total,
      // as the Complaints page now lists them under today.
      value: num(d.complaints.total + d.complaints.carriedOpen.length),
      sub: complaintTileSub(d.complaints),
      rows: complaintTileRows(d.complaints),
      note: d.complaints.carriedOpen.length
        ? `${complaintRange} · total = ${num(d.complaints.total)} raised in the window + ${num(d.complaints.carriedOpen.length)} still pending from earlier days`
        : complaintRange,
      tone: d.complaints.open || d.complaints.carriedOpen.length ? 'bad' : 'good',
    },
  ]
  const row = (eyebrow: string, tiles: RibbonTile[]) => `
    <tr><td style="padding:4px 5px 0 5px;font:700 10px/1.4 ${FONT};color:${HERO.dim};text-transform:uppercase;letter-spacing:.14em;">${esc(eyebrow)}</td></tr>
    <tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${
      tiles.map(t => ribbonTile(t, Math.floor(100 / tiles.length))).join('')
    }</tr></table></td></tr>`
  return `
  <tr><td style="background:${HERO.deep};padding:12px 13px 14px 13px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      ${row('Intake — B2B · B2C', intake)}
      ${row('On the ground · Cancellations', ground)}
      ${row('Readiness', ready)}
      ${lookAheadRow(d)}
    </table>
  </td></tr>`
}

/**
 * The third ribbon row — the look-ahead. Two wide tiles:
 *
 *  - **D-10 arrivals**: how many files land tomorrow through D-10, with a mini
 *    column chart of the ten days so a heavy day stands out before anyone
 *    opens a section.
 *  - **D-7 reconfirmed**: of the tours landing tomorrow through D-7, how
 *    many guests have been reconfirmed — the check-point that still leaves
 *    time to reach a guest before the D-3 crunch.
 *
 * Tables only (no flex, no positioned divs) so Outlook keeps the columns.
 */
function lookAheadRow(d: ReportData): string {
  const a = d.readiness.arrivals10
  const r = d.reconfirm.d6
  const max = Math.max(1, ...a.byDay.map(x => x.count))
  const CHART_H = 38

  // One column per day, bottom-aligned. The busiest day is drawn in the
  // eyebrow colour so it is the first thing the eye lands on. Each column is
  // labelled with its calendar date (day over month), so a reader sees
  // "16 Dec" rather than having to count on from the range below.
  const columns = a.byDay.map(x => {
    const h = x.count ? Math.max(3, Math.round((x.count / max) * CHART_H)) : 2
    const colour = x.count === max && x.count > 0 ? HERO.eyebrow : x.count ? HERO.tileLine : HERO.track
    const [dd, mon] = formatReportDate(x.date).split(' ')
    const day = String(Number(dd))
    return `<td valign="bottom" align="center" style="padding:0 2px;" title="${esc(`${x.tag} · ${formatReportDate(x.date, { weekday: true })}`)}">
      <div style="font:700 9px/1.2 ${FONT};color:${HERO.soft};padding-bottom:2px;">${x.count ? num(x.count) : '&nbsp;'}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${colour};height:${h}px;line-height:${h}px;font-size:0;border-radius:3px 3px 0 0;">&nbsp;</td></tr></table>
      <div style="font:700 10px/1.2 ${FONT};color:${HERO.soft};padding-top:3px;white-space:nowrap;">${esc(day)}</div>
      <div style="font:600 8px/1.2 ${FONT};color:${HERO.dim};text-transform:uppercase;letter-spacing:.04em;white-space:nowrap;">${esc(mon)}</div>
    </td>`
  }).join('')

  const arrivalsTile = `<td width="50%" valign="top" style="padding:5px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${HERO.tile};border-top:3px solid ${HERO.eyebrow};border-radius:10px;border-collapse:separate;">
      <tr><td style="padding:11px 12px 10px 12px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td valign="top">
            <div style="font:700 10px/1.3 ${FONT};color:${HERO.eyebrow};text-transform:uppercase;letter-spacing:.08em;">D-${a.days} arrivals</div>
            <div style="font:800 24px/1.15 ${FONT};color:#ffffff;padding-top:5px;letter-spacing:-.02em;">${num(a.total)}<span style="font:700 12px/1 ${FONT};color:${HERO.dim};"> files</span></div>
          </td>
          <td valign="top" align="right" style="font:400 11px/1.55 ${FONT};color:${HERO.soft};white-space:nowrap;">
            ${num(a.pax)} pax<br>B2B ${num(a.b2b)} · B2C ${num(a.b2c)}${a.hotelOnly ? `<br>${num(a.hotelOnly)} hotel only` : ''}
          </td>
        </tr></table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;"><tr>${columns}</tr></table>
        <div style="font:400 10px/1.4 ${FONT};color:${HERO.dim};padding-top:4px;">${esc(formatReportDate(a.fromDate))} → ${esc(formatReportDate(a.toDate))} · cancelled left out</div>
      </td></tr>
    </table>
  </td>`

  // Headline = the Ops Board ring: fully reconfirmed only. Partly done has its
  // own band and figure; a delay reason on its own is pending.
  const partial = r.partial ?? null
  const covered = r.completed
  const edge = HERO[ratioTone(covered, r.total)]
  const pct = r.total ? Math.round((covered / r.total) * 100) : 100
  const donePct = pct
  const partPct = r.total ? Math.min(100 - donePct, Math.round(((partial ?? 0) / r.total) * 100)) : 0
  const restPct = 100 - donePct - partPct
  const countryRows = (r.byCountry ?? []).map(c => `<tr>
          <td style="font:600 11px/1.6 ${FONT};color:${HERO.soft};">${esc(c.label)}</td>
          <td align="right" style="font:400 11px/1.6 ${FONT};color:${HERO.dim};white-space:nowrap;"><strong style="color:#ffffff;">${num(c.completed)} / ${num(c.total)}</strong> · ${num(c.partial)} partly · ${num(c.notStarted)} pending</td>
        </tr>`).join('')
  const reconTile = `<td width="50%" valign="top" style="padding:5px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${HERO.tile};border-top:3px solid ${edge};border-radius:10px;border-collapse:separate;">
      <tr><td style="padding:11px 12px 10px 12px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td valign="top">
            <div style="font:700 10px/1.3 ${FONT};color:${HERO.eyebrow};text-transform:uppercase;letter-spacing:.08em;">D-${r.days} reconfirmed</div>
            <div style="font:800 24px/1.15 ${FONT};color:#ffffff;padding-top:5px;letter-spacing:-.02em;">${num(covered)}<span style="font:700 14px/1 ${FONT};color:${HERO.dim};"> / ${num(r.total)}</span></div>
          </td>
          <td valign="top" align="right">
            <div style="font:800 22px/1.15 ${FONT};color:${edge};">${pct}%</div>
            <div style="font:400 10px/1.4 ${FONT};color:${HERO.dim};">reconfirmed</div>
          </td>
        </tr></table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:10px;border-collapse:separate;border-radius:999px;overflow:hidden;"><tr>${
          donePct > 0 ? `<td width="${donePct}%" style="background:${HERO.good};height:8px;line-height:8px;font-size:0;">&nbsp;</td>` : ''
        }${partPct > 0 ? `<td width="${partPct}%" style="background:${HERO.warn};height:8px;line-height:8px;font-size:0;">&nbsp;</td>` : ''
        }${restPct > 0 ? `<td style="background:${HERO.track};height:8px;line-height:8px;font-size:0;">&nbsp;</td>` : ''}</tr></table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:10px;"><tr>
          <td style="font:400 11px/1.5 ${FONT};color:${HERO.soft};"><span style="color:${HERO.good};font-size:12px;">&#9679;</span> <strong style="color:#ffffff;">${num(r.completed)}</strong> reconfirmed</td>
          ${partial != null ? `<td align="center" style="font:400 11px/1.5 ${FONT};color:${HERO.soft};"><span style="color:${HERO.warn};font-size:12px;">&#9679;</span> <strong style="color:#ffffff;">${num(partial)}</strong> partly done</td>` : ''}
          <td align="right" style="font:400 11px/1.5 ${FONT};color:${HERO.soft};"><span style="color:${(r.notStarted ?? r.pending) ? HERO.bad : HERO.good};font-size:12px;">&#9679;</span> <strong style="color:#ffffff;">${num(r.notStarted ?? r.pending)}</strong> ${partial != null ? 'pending' : 'to reconfirm'}</td>
        </tr></table>
        ${countryRows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:6px;">${countryRows}</table>` : ''}
        <div style="font:400 10px/1.4 ${FONT};color:${HERO.dim};padding-top:4px;">${r.reasonOnly ? `${num(r.reasonOnly)} of the pending have only a delay reason recorded. ` : ''}Reconfirmed = closed by the Reconfirmation desk, or client confirmed AND pre-tour call. ${partial != null ? 'Partly done = only one of the two. ' : ''}Same count as the Ops Board ring for the same dates, country and time. Arrivals ${esc(formatReportDate(r.fromDate))} → ${esc(formatReportDate(r.toDate))} · ${countScope(d)} · cancelled, hotel / flight only, draft &amp; test left out</div>
      </td></tr>
    </table>
  </td>`

  return `
    <tr><td style="padding:4px 5px 0 5px;font:700 10px/1.4 ${FONT};color:${HERO.dim};text-transform:uppercase;letter-spacing:.14em;">Look-ahead</td></tr>
    <tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${arrivalsTile}${reconTile}</tr></table></td></tr>`
}

export function renderReportEmail(d: ReportData, opts: RenderOptions = {}): string {
  const want = {
    created: opts.sections?.created !== false,
    parity: opts.sections?.parity !== false,
    onGround: opts.sections?.onGround !== false,
    // The D-3 driver board is built from the readiness data, so it follows that
    // switch unless it is turned off on its own.
    drivers: opts.sections?.drivers !== false && opts.sections?.readiness !== false,
    readiness: opts.sections?.readiness !== false,
    reconfirm: opts.sections?.reconfirm !== false,
    complaints: opts.sections?.complaints !== false,
    aiComms: opts.sections?.aiComms !== false,
    upcoming: opts.sections?.upcoming !== false,
  }

  const scopeNote = d.countries.length
    ? `Scoped to ${d.countries.map(c => esc(c.replace(/_/g, ' '))).join(', ')}`
    : 'All operating countries'

  const narrative = opts.narrative
    ? `<tr><td style="padding:0 0 22px 0;">
         <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ecfeff;border:1px solid #a5f3fc;border-radius:14px;">
           <tr><td style="padding:16px 18px;">
             <div style="font:700 11px/1.4 ${FONT};color:#0e7490;text-transform:uppercase;letter-spacing:.08em;">Summary</div>
             <div style="font:400 13px/1.7 ${FONT};color:#134e4a;padding-top:7px;">${esc(opts.narrative).replace(/\n/g, '<br>')}</div>
           </td></tr>
         </table>
       </td></tr>`
    : ''

  const body = [
    // The count check used to open the mail — "90 bookings · 90 P&Ls · 90
    // invoices — balanced", the accounts headline carried over so the two mails
    // could be reconciled from one inbox. It is off the mail at the desk's
    // request: the check still runs (`collectCountCheck` above, and it still
    // feeds the periodic insights), the reconciliation mail still leads with it,
    // and it is read on /sync-ledger. `renderCountCheckBlock()` is kept for the
    // render-check script, so nothing about the block itself has been lost.
    want.created ? createdSection(d) : '',
    // Created / created & updated / old booking updated, by creation method,
    // with what each update did to the invoice — the same block the weekly and
    // monthly reviews print.
    want.created ? activitySection(d, 'day', { intakeMatrix: false, invoiceDetail: false }) : '',
    // The board, today and the next 7 days, straight after intake: what came in,
    // then what is on the ground and coming. Follows the On ground switch.
    want.onGround ? opsBoardSection(d) : '',
    // Immediately after intake, because it qualifies it: the created count above
    // is only trustworthy if the two systems agree on what was confirmed.
    // The "AppleSystem parity" card was removed from the daily mail at the
    // desk's request (Nov 2026). Parity is still checked: a gap still reaches
    // the subject line and the header's "Today's focus" chips, and the
    // reconciliation mail carries the full picture.
    want.parity && opts.showParity === true ? paritySection(d) : '',
    want.onGround ? onGroundSection(d) : '',
    // Drivers lead the next-three-days block: an unallocated transfer tomorrow
    // is the one gap that cannot be fixed once the guest has landed.
    want.drivers ? driverAllocationSection(d, 'D3') : '',
    want.readiness ? readinessSection(d) : '',
    // Placed after readiness and before complaints: readiness is the next three
    // days, this is the next ten, and both are things to fix before the guest
    // lands — complaints are what happens when neither was.
    want.reconfirm ? reconfirmSection(d) : '',
    // The D-10 driver horizon sits beside the D-10 reconfirmation deadline it
    // shares: both are the week of slack before a gap becomes a D-3 emergency.
    want.drivers ? driverAllocationSection(d, 'D10', { d3Shown: want.drivers }) : '',
    want.complaints ? complaintsSection(d) : '',
    // What the system told guests, drivers and agents: WhatsApp, AI calls, mails.
    want.aiComms ? aiCommsSection(d) : '',
    want.upcoming ? upcomingSection(d) : '',
  ].join('')

  const footerLink = opts.dashboardUrl
    ? `<a href="${esc(opts.dashboardUrl)}" style="display:inline-block;padding:10px 20px;background:${C.brand};color:#ffffff;text-decoration:none;border-radius:8px;font:700 13px/1 ${FONT};">Open the dashboard</a>`
    : ''

  return compact(`<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${esc(PERIOD_LABEL[d.window.period])} Operations Report</title>
<style type="text/css">${STYLE_BLOCK}</style>
</head>
<body style="margin:0;padding:0;background:#eef2f6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(d.window.label)} — ${num(d.created.total)} new bookings, ${num(d.onGround.total)} tours on ground, ${num(d.readiness.drivers.partial + d.readiness.drivers.pending)} D-3 / ${num(d.readiness.drivers10.partial + d.readiness.drivers10.pending)} D-10 tours need a driver, reconfirmation ${num(d.reconfirm.status.completed)} completed / ${num(d.reconfirm.status.pending)} pending, ${num(d.reconfirm.unexplained)} unexplained D-${RECONFIRM_DUE_DAYS} breaches, ${num(d.complaints.open)} open complaints, AppleSystem parity ${num(d.parity.systemHeld)}/${num(d.parity.upstreamConfirmed)}${d.countCheck.available && d.countCheck.sweptAt ? `, count check ${d.countCheck.balanced ? 'balanced' : 'SHORT'} (${num(d.countCheck.overall.upstream)} upstream / ${num(d.countCheck.overall.pnls)} P&amp;Ls / ${num(d.countCheck.overall.invoices)} invoices)` : ''}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2f6;padding:22px 12px;">
  <tr><td align="center">
    <table role="presentation" width="680" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:680px;border-collapse:collapse;">
      ${headerBlock(d, opts)}
      ${summaryStrip(d)}
      <tr><td style="background:#ffffff;padding:20px 18px 6px 18px;border-left:1px solid ${C.line};border-right:1px solid ${C.line};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          ${narrative}
          ${body}
        </table>
      </td></tr>
      <tr><td align="center" style="background:#ffffff;padding:6px 18px 24px 18px;border-left:1px solid ${C.line};border-right:1px solid ${C.line};border-bottom:1px solid ${C.line};border-radius:0 0 16px 16px;">
        ${footerLink}
        <div class="foot">
          ${esc(opts.scheduleName ? `“${opts.scheduleName}” · ` : '')}${esc(scopeNote)}<br>
          Generated ${esc(new Date(d.generatedAt).toISOString().replace('T', ' ').slice(0, 16))} UTC · times in ${esc(d.window.timezone)}<br>
          Automated report from AppleHolidays MMT — replies are not monitored.
        </div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`)
}

/** Subject line: informative enough to triage from the inbox list alone. */
export function renderReportSubject(d: ReportData, opts: { prefix?: string; testSend?: boolean } = {}): string {
  // The two halves of the ribbon's Today new & updated tile, as the accounts
  // invoice mail prints them ("29 new + 16 amended" adds up to the tile's 45).
  const parts = [
    d.split.available
      // todayCount is new + same-day; oldCount is older bookings re-opened —
      // said so, because "37 new + 29 amended" read as 29 of today's 37 amended.
      ? `B2B ${d.split.todayCount} new & same-day${d.split.oldCount ? ` + ${d.split.oldCount} old amendments` : ''}`
      : `${newBookingsCount(d)} new`,
    ...(d.b2cDay?.available ? [`B2C ${d.b2cDay.newCount} new + ${d.b2cDay.amendedCount} amended`] : []),
    `${d.onGround.total} on ground`,
  ]
  // A parity gap outranks everything else in the subject: it means the mail's
  // own numbers are incomplete, so it has to be visible without opening it.
  if (d.parity.available && !d.parity.inParity) parts.push(`${d.parity.missing} AS booking${d.parity.missing === 1 ? '' : 's'} MISSING`)
  // The count check outranks everything except a parity gap, and for the same
  // reason: it is the line the accounts mail will be read against.
  if (d.countCheck.available && d.countCheck.sweptAt && !d.countCheck.balanced) {
    const short = d.countCheck.overall.pnlShort + d.countCheck.overall.invoiceShort + d.countCheck.overall.bookingShort
    parts.push(`count check SHORT by ${short}`)
  }
  const { notReady } = arrivalsNotReady(d)
  if (notReady > 0) parts.push(`${notReady} not ready in 3d`)
  // Only the unexplained breaches earn a place in the subject. A late booking
  // somebody has accounted for is inside-the-mail detail; a late booking nobody
  // has spoken for is the reason to open the mail at all.
  if (d.reconfirm.unexplained > 0) parts.push(`${d.reconfirm.unexplained} D-${RECONFIRM_DUE_DAYS} unexplained`)
  if (d.complaints.open > 0) parts.push(`${d.complaints.open} open complaint${d.complaints.open === 1 ? '' : 's'}`)
  const range = d.window.period === 'DAILY'
    ? formatReportDate(d.window.fromDate)
    : `${formatReportDate(d.window.fromDate)}–${formatReportDate(d.window.toDate)}`
  const prefix = opts.prefix?.trim() ? `${opts.prefix.trim()} ` : ''
  return `${opts.testSend ? '[TEST] ' : ''}${prefix}${PERIOD_LABEL[d.window.period]} Ops Report · ${range} · ${parts.join(', ')}`
}

// ─── CSV attachment ───────────────────────────────────────────────────────────

/**
 * Flat CSV of the report's booking-level rows, attached so finance/ops can pivot
 * without asking anyone to export it. One file, three labelled blocks.
 */
export function renderReportCsv(d: ReportData): string {
  const rows: string[] = []
  const block = (title: string, header: string[], lines: string[][]) =>
    csvBlock(rows, title, header, lines)

  // The day in two lines, first, before any booking row.
  //
  // The file is opened by people reading it beside the two accounts mails for
  // the same day, and those lead with exactly these three figures. Putting them
  // in A1 means the comparison is made before anyone scrolls — and a reader who
  // pivots the rows below can see at once which population they are pivoting.
  if (d.split.available) {
    block('Today new & updated / Old amendments — the day in two passes',
      ['Figure', 'Count', 'What it counts'],
      [
        ['Today new & updated', newBookingsCount(d),
          'New + booked & amended same day, plus order confirmations edited — the two counts below added together, as the accounts invoice mail reports the day.'],
        ['New + booked & amended same day', d.split.todayCount,
          "This period's own business — a booking whose first invoice document was raised inside the window, counted once on its latest document."],
        ['Old amendments (order confirmations edited)', d.split.oldCount,
          `Confirmations from earlier days re-issued in this period${d.split.oldest ? `, the oldest ${d.split.oldest} days back` : ''}, counted once per booking. Not in the rows below.`],
        ['Apple System count', d.split.appleCount,
          'Confirmations AppleSystem raised in this period — the population the rows below carry, and the figure the two above are checked against.'],
      ].map(r => r.map(String)))

    if (d.split.origins.length) {
      block(`Where those ${d.split.todayCount} new bookings came in from`,
        ['Intake channel', 'Bookings'],
        d.split.origins.map(o => [o.label, o.bookings].map(String)))
    }
  }

  const bookingHeader = ['Ref', 'Source', 'Country', 'Agent', 'Status', 'Arrival', 'Departure', 'Adults', 'Children', 'Infants', 'Currency', 'Quoted total', 'Created at']
  const bookingLine = (b: BookingLine) => [b.bookingRef, b.source, b.countryLabel, b.agent ?? '', b.status, b.arrivalDate, b.departureDate, b.paxAdults, b.paxChildren, b.paxInfants, b.currency, b.quotedTotal ?? '', b.createdAt].map(String)

  // The attachment carries exactly what the mail counts: the confirmations
  // AppleSystem raised in this period. Everything else the period touched
  // follows in its own block, headed as not counted, so a reader summing a
  // column cannot accidentally sum two populations.
  // Uncapped on purpose: the mail's table stops at maxRows, the attachment
  // carries every counted booking so a reader summing the column gets the same
  // total the mail headlines.
  block('Bookings created — confirmed by AppleSystem in this period', bookingHeader,
    (d.created.allBookings ?? d.created.bookings).map(bookingLine))

  if (d.created.missingRefs.length) {
    block('Confirmed upstream, not filed in this system', ['Reference'],
      d.created.missingRefs.map(r => [r]))
  }

  if (d.created.outside.length) {
    block('Also filed here — NOT COUNTED (earlier confirmations)', bookingHeader,
      (d.created.allOutside ?? d.created.outside).map(bookingLine))
  }

  // The count check leads the CSV for the same reason it leads the mail: it is
  // the block someone will line up against the accounts export.
  if (d.countCheck.available) {
    block('Count check — upstream vs OPS vs P&L vs invoice',
      ['Business', 'Upstream', 'Cancelled upstream', 'Settle to zero', 'OPS bookings', 'P&Ls', 'Invoices', 'P&L short', 'Invoice short', 'OPS short', 'Status', 'Last checked'],
      [...d.countCheck.channels, { ...d.countCheck.overall, label: 'Both businesses' }].map(t => [
        t.label, t.upstream, t.cancelled, t.notBillable, t.bookings, t.pnls, t.invoices,
        t.pnlShort, t.invoiceShort, t.bookingShort, t.status, t.checkedAt ?? 'never',
      ].map(String)))

    if (d.countCheck.intake) {
      const i = d.countCheck.intake
      block('Count check — how this report\u2019s intake meets the confirmations',
        ['Where the difference is', 'Bookings'],
        [
          ['Created here, confirmed upstream in this period', i.matched],
          ['Created here against an earlier confirmation', i.earlierConfirmations],
          ['Confirmed in this period, filed here after midnight', i.enteredLater],
          ['Confirmed upstream, nothing here', i.missing],
          ['B2B bookings this system filed in this period', i.opsCreated],
        ].map(r => r.map(String)))

      if (i.missingRefs.length) {
        block('Count check — confirmed upstream, missing from this system', ['Reference'],
          i.missingRefs.map(r => [r]))
      }
    }

    if (d.countCheck.activity) {
      const a = d.countCheck.activity
      block('Count check — what accounts issued in this period',
        ['Measure', 'Bookings', 'Documents'],
        [
          ['Invoices raised', a.invoiceBookings, a.invoiceDocuments],
          ['— new', a.invoicesNew, ''],
          ['— amended', a.invoicesAmended, ''],
          ['— cancelled', a.invoicesCancelled, ''],
          ['— of which AHDS', a.ahds.invoiceBookings, ''],
          ['P&Ls written', a.pnlBookings, a.pnlDocuments],
        ].map(r => r.map(String)))
    }
  }

  // Parity is a two-row-per-day answer, but it goes in the CSV because "prove to
  // me nothing was lost last month" is a question someone eventually pivots.
  if (d.parity.available) {
    block('AppleSystem parity by create date', ['Create date', 'Confirmed in AppleSystem', 'Created in system', 'Missing'],
      d.parity.byDate.map(b => [b.date, b.upstreamConfirmed, b.systemHeld, b.missing].map(String)))

    if (d.parity.gaps.length) {
      block('AppleSystem confirmations missing from the booking system', ['Reference', 'Confirmed on'],
        d.parity.gaps.map(g => [g.ref, g.date]))
    }

    if (d.parity.cancellations.length) {
      block('Cancelled — withdrawn in AppleSystem', ['Ref', 'Previous status', 'Upstream status', 'Cancelled at'],
        d.parity.cancellations.map(c => [c.ref, c.prevStatus, c.upstreamStatus, c.at]))
    }
  }

  // WhatsApp / AI calls / mails, as the daily mail's AI section prints them.
  if (d.aiComms) {
    const { messages: m, calls: c, mails: x } = d.aiComms
    if (m.available) {
      block('WhatsApp messages', ['Message type', 'Sent', 'Delivered', 'Delivery %', 'Failed'],
        [
          ['All', m.total, m.delivered, m.deliveryRate, m.failed].map(String),
          ...m.byCategory.map(k => [k.label, k.total, k.delivered, k.deliveryRate, k.failed].map(String)),
        ])
    }
    if (c.available) {
      block('AI calls', ['Call', 'Due', 'Answered', 'Missed', 'Pending'],
        [
          ['All', c.assigned, c.done, c.missed, c.pending].map(String),
          ...c.byPhase.map(p => [p.label, p.assigned, p.done, p.missed, p.pending].map(String)),
        ])
    }
    if (x.available) {
      block('Mails', ['Sent from', 'Threads', 'Sent', 'Replies', 'Waiting'],
        [
          ['All', x.conversations, x.sentOut, x.repliesIn, x.needsReply + x.unread].map(String),
          ...x.bySource.map(s => [s.label, s.threads, s.sentOut, s.repliesIn, s.needsReply].map(String)),
        ])
    }
  }

  block(`On ground ${d.onGround.date}`, ['Ref', 'Booking type', 'Source', 'Country', 'Lead guest', 'Day', 'Total days', 'Pax', 'Status'],
    d.onGround.tours.map(t => [t.bookingRef, t.hotelOnly ? 'Hotel Only' : 'Full tour', t.source, t.countryLabel, t.leadPassenger ?? '', t.dayNo, t.totalDays, t.pax, t.status].map(String)))

  block(`Arriving ${d.readiness.fromDate} to ${d.readiness.toDate} — readiness`,
    ['Ref', 'Booking type', 'Source', 'Country', 'Lead guest', 'Arrival', 'Days to arrival', 'Pax', 'Status', 'Client confirmed', 'Driver allocation', 'Driver detail', 'Tickets', 'Ticket detail', 'QC stage', 'Ready', 'Blocking', 'Outstanding'],
    d.readiness.bookings.map(b => [
      b.bookingRef, b.hotelOnly ? 'Hotel Only' : 'Full tour', b.source, b.countryLabel, b.leadPassenger ?? '', b.arrivalDate, b.daysToArrival, b.pax, b.status,
      b.readiness.client.state === 'DONE' ? 'Yes' : 'No',
      b.readiness.driver.short, b.readiness.driver.detail,
      b.readiness.tickets.short, b.readiness.tickets.detail,
      b.readiness.qc.short,
      b.readiness.ready ? 'Yes' : 'No',
      b.readiness.blocking.join('; '),
      b.readiness.outstanding.join('; '),
    ].map(String)))

  // The mail caps the readiness list for size; tomorrow's chase list never is,
  // so it gets its own uncapped block with the reason spelled out per booking.
  if (d.readiness.tomorrowOutstanding.length) {
    block(`Arriving ${d.readiness.fromDate} — not ready`,
      ['Ref', 'Source', 'Country', 'Lead guest', 'Pax', 'Status', 'Blocking', 'Client', 'Drivers', 'Tickets', 'QC (not blocking)'],
      d.readiness.tomorrowOutstanding.map(b => [
        b.bookingRef, b.source, b.countryLabel, b.leadPassenger ?? '', b.pax, b.status,
        b.readiness.blocking.join('; '),
        b.readiness.client.detail, b.readiness.driver.detail, b.readiness.tickets.detail, b.readiness.qc.detail,
      ].map(String)))
  }

  // D-3 and D-10 driver allocation — operating tours only, outstanding first.
  // A tour is allocated once one movement has a driver or vendor.
  for (const a of [d.readiness.drivers, d.readiness.drivers10]) {
    block(`D-${a.days} driver allocation ${a.fromDate} to ${a.toDate} (cancelled and accommodation-only excluded)`,
      ['Ref', 'Source', 'Country', 'Lead guest', 'Arrival', 'Day', 'Pax', 'Status', 'Allocation', 'Movements named', 'Movements', 'Detail'],
      a.all.map(b => [
        b.bookingRef, b.source, b.countryLabel, b.leadPassenger ?? '', b.arrivalDate, `D-${b.daysToArrival}`, b.pax, b.status,
        b.readiness.driver.state === 'DONE' ? 'Allocated' : b.readiness.driver.state === 'PARTIAL' ? 'Part-allocated' : 'Pending',
        b.readiness.driver.done, b.readiness.driver.required, b.readiness.driver.detail,
      ].map(String)))
  }

  // Reconfirmation status — Completed and Pending, cancelled and Hotel Only excluded.
  block(`Reconfirmation status ${d.reconfirm.fromDate} to ${d.reconfirm.toDate} (cancelled, draft and hotel-only excluded)`,
    ['Ref', 'Source', 'Country', 'Lead guest', 'Arrival', 'Pax', 'Status', 'Reconfirmation', 'D-10 due', 'D-10 standing',
      'Client confirmed', 'Pre-tour call', 'Reconfirmed by (desk)', 'Reason'],
    [...d.reconfirm.status.pendingLines, ...d.reconfirm.status.completedLines].map(l => [
      l.bookingRef, l.source, l.countryLabel, l.leadPassenger ?? '', l.arrivalDate, l.pax, l.status,
      l.completed ? 'Completed' : 'Pending', l.dueAt,
      l.completed ? '' : l.stage === 'OVERDUE' ? `${Math.abs(l.daysToDue)}d overdue` : l.stage === 'DUE_TODAY' ? 'Due today' : `Due in ${l.daysToDue}d`,
      l.clientConfirmed ? 'Yes' : 'No', l.preTourCalled ? 'Yes' : 'No', l.deskMethod ?? '',
      l.delay ? `${l.delay.reasonLabel}${l.delay.note ? ` — ${l.delay.note}` : ''}` : '',
    ].map(String)))

  // Every breached booking, with the desk's own words. Uncapped in the CSV even
  // though the mail caps its table: this is the block someone pivots by reason
  // at the end of the month, and a truncated one would answer wrongly.
  if (d.reconfirm.breached) {
    block(`Guest reconfirmation — past D-${RECONFIRM_DUE_DAYS} (arrivals ${d.reconfirm.fromDate} to ${d.reconfirm.toDate})`,
      ['Ref', 'Source', 'Country', 'Lead guest', 'Arrival', 'D-10 due', 'Days late', 'Pax', 'Status',
        'Client confirmed', 'Pre-tour call', 'Reason', 'Detail', 'Recorded by', 'Recorded on', 'Reason age (days)', 'Stale'],
      d.reconfirm.bookings.map(b => [
        b.bookingRef, b.source, b.countryLabel, b.leadPassenger ?? '', b.arrivalDate, b.dueAt, b.daysLate, b.pax, b.status,
        b.clientConfirmed ? 'Yes' : 'No',
        b.preTourCalled ? 'Yes' : 'No',
        b.delay?.reasonLabel ?? 'NO REASON RECORDED',
        b.delay?.note ?? '',
        b.delay?.recordedBy ?? '',
        b.delay?.recordedAt.slice(0, 10) ?? '',
        b.delay?.ageDays ?? '',
        b.delay?.stale ? 'Yes' : '',
      ].map(String)))
  }

  // One row per issue, matching the mail. `Times raised` and `Raised on` keep
  // the underlying alert rows recoverable from the export. Uncapped: the mail
  // stops at maxRows, the attachment carries every issue the KPI counts.
  block('Complaints',
    ['First raised at', 'Last raised at', 'Times raised', 'Raised on', 'Raised through', 'Ref', 'Customer', 'Country', 'Category', 'Severity', 'Status', 'Title', 'Details', 'Resolution', 'Resolved at', 'Hours to resolve'],
    [...(d.complaints.allItems ?? d.complaints.items), ...d.complaints.carriedOpen].map(c => [
      c.createdAt, c.lastRaisedAt, c.occurrences, c.trail.map(t => t.createdAt).join(' | '),
      c.channel ? ({ AI_CALL: 'AI call', WHATSAPP: 'WhatsApp', FORM: 'Feedback form' } as Record<string, string>)[c.channel] ?? c.channel : '',
      c.bookingRef ?? '', c.customerName ?? '', c.countryLabel, c.categories.join(' | '),
      c.severity, c.status, c.title ?? '', c.details ?? '', c.resolutionNote ?? '',
      c.resolvedAt ?? '', c.resolutionHours ?? '',
    ].map(String)))

  block('Upcoming arrivals', ['Ref', 'Source', 'Country', 'Arrival', 'Departure', 'Pax', 'Status'],
    d.upcoming.imminent.map(b => [b.bookingRef, b.source, b.countryLabel, b.arrivalDate, b.departureDate, b.pax, b.status].map(String)))

  return rows.join('\r\n')
}
