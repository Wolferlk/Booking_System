'use client'

/**
 * The bookings list's "Invoice" column.
 *
 * One cell that answers, at a glance and in colour, the question the list could
 * not answer before: has the client actually paid for this booking?
 *
 *   green   fully received
 *   amber   part received — the cell fills to the fraction banked and says what
 *           is still due, because "partly paid" without the number is not a
 *           thing anyone can act on
 *   red     invoiced and nothing received
 *   slate   not invoiced yet, or the accounts ledger could not be read
 *
 * The figures come from the accounts database, decorated onto the list response
 * server-side (see `/api/bookings`), so the column costs one query per page
 * rather than one per row and the browser makes no extra round trip.
 *
 * Deliberately no hover popover: the table scrolls horizontally, which clips
 * absolutely-positioned children, so the full breakdown goes in the native
 * `title` tooltip and the real statement lives on the booking page.
 */
import { Ban, FileQuestion, Minus, Receipt } from 'lucide-react'
import { cn, formatCurrency, formatDate } from '@/lib/utils'
import { compactMoney, paidWidth, toneFor } from '@/lib/invoice-payment-view'
import type { InvoicePaymentSummary } from '@/lib/accounts-invoice-db'

/**
 * `undefined` — the row predates this column (an older cached response).
 * `null`      — the accounts DB could not be read for this page.
 */
/** An Aahaas B2C OPS ref is the bare store order id (`16928`). */
const isB2cRef = (ref?: string | null) => /^\d{3,9}$/.test(String(ref ?? '').trim())

/** `AHS-16928R2` → { number: 'AHS-16928', rev: 2 }. Null for a B2B number. */
function ahsParts(invoiceNumber?: string | null, revision?: number): { number: string; rev: number } | null {
  const m = String(invoiceNumber ?? '').trim().match(/^(AHS-\d+)(?:R(\d{1,3}))?/i)
  if (!m) return null
  return { number: m[1].toUpperCase(), rev: Math.max(revision ?? 1, m[2] ? Number(m[2]) : 1) }
}

/**
 * The Aahaas receipt stub: the invoice number on a torn-edge orange tab, so a
 * B2C row reads as "the storefront's invoice, raised in Accounts" at a glance —
 * the same AHS number the Accounts B2C invoices page shows.
 */
function AhsStub({ number, rev, muted }: { number: string; rev: number; muted?: boolean }) {
  return (
    <span
      className={cn(
        'relative inline-flex items-center gap-1 pl-1.5 pr-2 py-[1px] rounded-l-md text-[10px] font-bold tracking-wide tabular-nums',
        muted
          ? 'bg-orange-50 text-orange-400 border border-dashed border-orange-200'
          : 'bg-gradient-to-r from-orange-500 to-rose-500 text-white shadow-sm',
      )}
      style={muted ? undefined : {
        // Perforated right edge — a receipt torn off the till.
        WebkitMaskImage: 'radial-gradient(circle at right 3px center, transparent 2px, #000 2.5px)',
        WebkitMaskSize: '100% 6px',
        maskImage: 'radial-gradient(circle at right 3px center, transparent 2px, #000 2.5px)',
        maskSize: '100% 6px',
      }}
    >
      <Receipt className="w-2.5 h-2.5" />
      {number}
      {rev > 1 && (
        <span className={cn('ml-0.5 px-1 rounded-sm text-[9px]', muted ? 'bg-orange-100' : 'bg-white/25')}>R{rev}</span>
      )}
    </span>
  )
}

export default function PaymentStateCell({
  summary,
  checked = true,
  bookingRef,
}: {
  summary?: InvoicePaymentSummary | null
  checked?: boolean
  /** The row's ref — lets an un-invoiced Aahaas order say which AHS number it awaits. */
  bookingRef?: string | null
}) {
  // Unknown is not an answer, and must not be dressed as one.
  if (!checked || summary == null) {
    return (
      <div className="flex items-center gap-1.5 text-slate-300" title="The accounts ledger could not be read for this page.">
        <Minus className="w-3.5 h-3.5" />
        <span className="text-[11px] font-medium">—</span>
      </div>
    )
  }

  const tone = toneFor(summary.state)

  if (summary.state === 'none' && isB2cRef(bookingRef)) {
    return (
      <div
        className="min-w-[132px] max-w-[168px]"
        title={`Aahaas B2C order — Accounts has not raised AHS-${String(bookingRef).trim()} yet.\nIt appears here as soon as the invoice is generated on the Accounts B2C invoices page.`}
      >
        <AhsStub number={`AHS-${String(bookingRef).trim()}`} rev={1} muted />
        <div className="mt-1 flex items-center gap-1 text-[10px] font-medium text-orange-500">
          <span className="relative flex w-1.5 h-1.5">
            <span className="absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-60 animate-ping" />
            <span className="relative inline-flex w-1.5 h-1.5 rounded-full bg-orange-400" />
          </span>
          Awaiting invoice
        </div>
      </div>
    )
  }

  if (summary.state === 'none') {
    return (
      <div
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-dashed border-slate-200 text-slate-400"
        title="No invoice has been raised for this booking in the accounts system yet."
      >
        <FileQuestion className="w-3.5 h-3.5" />
        <span className="text-[11px] font-semibold">Not invoiced</span>
      </div>
    )
  }

  const currency = summary.currency ?? 'USD'
  const value    = summary.invoiceValue ?? 0
  const paid     = summary.paidAmount ?? 0
  const balance  = summary.balanceAmount ?? 0
  const percent  = summary.paidPercent ?? 0

  const ahs = ahsParts(summary.invoiceNumber, summary.revision)

  const tooltip = [
    ahs ? 'Aahaas B2C invoice (Accounts)' : null,
    `${summary.invoiceNumber ?? 'Invoice'}${(summary.revision ?? 1) > 1 ? ` (revision ${summary.revision})` : ''}`,
    `Invoice value: ${formatCurrency(value, currency)}`,
    `Received: ${formatCurrency(paid, currency)}`,
    balance > 0.005  ? `Outstanding: ${formatCurrency(balance, currency)}` : null,
    (summary.overpaidAmount ?? 0) > 0.005 ? `Overpaid (refund due): ${formatCurrency(summary.overpaidAmount, currency)}` : null,
    summary.lastPaymentAt ? `Last payment: ${formatDate(summary.lastPaymentAt)}` : null,
    summary.cancellation ? `Cancellation invoice: ${formatCurrency(summary.cancellation.feeAmount, summary.cancellation.currency)}` : null,
  ].filter(Boolean).join('\n')

  return (
    <div className="min-w-[132px] max-w-[168px]" title={tooltip}>
      {ahs && (
        <div className="mb-1">
          <AhsStub number={ahs.number} rev={ahs.rev} />
        </div>
      )}
      {/* Amount + state pill */}
      <div className="flex items-center gap-1.5">
        <span className={cn('text-sm font-bold tabular-nums', summary.state === 'cancelled' ? 'text-slate-400 line-through' : 'text-slate-800')}>
          {compactMoney(value, currency)}
        </span>
        <span className={cn('inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full border text-[10px] font-bold uppercase tracking-wide', tone.chip)}>
          {summary.state === 'cancelled'
            ? <Ban className="w-2.5 h-2.5" />
            : <span className="w-1.5 h-1.5 rounded-full" style={{ background: tone.hex }} />}
          {tone.label}
        </span>
      </div>

      {/* Fill meter — the whole point of the cell for a part payment */}
      <div className="mt-1 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
        <div
          className={cn('h-full rounded-full transition-[width] duration-500', tone.bar)}
          style={{ width: `${summary.state === 'paid' ? 100 : paidWidth(percent)}%` }}
        />
      </div>

      {/* The actionable half-sentence: what is still owed */}
      <div className="mt-0.5 text-[10px] font-medium leading-tight">
        {summary.state === 'partial' && (
          <span className="text-amber-700">
            {Math.round(percent)}% in · {compactMoney(balance, currency)} due
          </span>
        )}
        {summary.state === 'unpaid' && (
          <span className="text-rose-600">{compactMoney(balance || value, currency)} outstanding</span>
        )}
        {summary.state === 'paid' && (
          <span className="text-emerald-600">
            {(summary.overpaidAmount ?? 0) > 0.005
              ? `Overpaid ${compactMoney(summary.overpaidAmount ?? 0, currency)}`
              : summary.lastPaymentAt ? `Settled ${formatDate(summary.lastPaymentAt)}` : 'Settled'}
          </span>
        )}
        {summary.state === 'cancelled' && <span className="text-slate-400">Ledger cancelled</span>}
      </div>
    </div>
  )
}
