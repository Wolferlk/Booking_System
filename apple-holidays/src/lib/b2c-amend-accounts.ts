/**
 * TravelQuoteGPT amendment → Accounts (ERP), at once.
 *
 * When the B2C watch applies a new store version to an OPS booking, the
 * Accounts copy (the AHS- invoice and the B2C P&L row) used to wait for the
 * ERP's own scheduler: `b2c:auto-invoice` / `sync_ledger` / `pnl_b2c`. On
 * 24 Dec 2026, booking 17059 was amended to #17060 (10:02) and #17061 (10:08).
 * OPS showed V3 at $1.04 by 10:13, but the list still read AHS-17059 $23.12
 * and the P&L said "from order #17059" until 10:27, when the ERP's Fetching
 * jobs caught up after a 35-minute stall.
 *
 * This makes the same call as the booking page's "Update Booking" button with
 * both Accounts boxes ticked (`applyAccountsB2c`, P&L + invoice). The ERP
 * decides what to do, exactly as for the button: it refreshes a P&L that is
 * behind and revises the invoice only when the total moved (a test booking or
 * a locked P&L is refused there, as usual). A repeat is harmless because the
 * ERP reports "unchanged".
 *
 * Switch: SystemSetting `b2c_amend_accounts_sync` (on unless 'false').
 * Never throws; a failure is logged and written to the booking version note,
 * and the ERP's own sweeps still catch the booking later.
 */
import crypto from 'crypto'
import { prisma } from './prisma'
import { applyAccountsB2c } from './accounts-b2c-client'
import { recordAccountsOutcome } from './b2c-booking-sync'

export const AMEND_ACCOUNTS_SYNC = 'b2c_amend_accounts_sync'

export interface AppliedAmendment {
  orderId: number
  bookingRef: string
  newVersion?: number | null
}

export interface AmendAccountsResult {
  bookingRef: string
  status: 'ok' | 'failed' | 'skipped'
  message: string | null
  invoice: string | null
}

async function enabled(): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key: AMEND_ACCOUNTS_SYNC } }).catch(() => null)
  return row?.value !== 'false'
}

/**
 * Push each amended booking's new version to Accounts. One call per booking,
 * even when the check applied two versions of it (the ERP prices the newest).
 */
export async function pushAmendmentsToAccounts(applied: AppliedAmendment[]): Promise<AmendAccountsResult[]> {
  if (!applied.length || !(await enabled())) return []

  // Last outcome per booking wins: it carries the newest OPS version.
  const byRef = new Map<string, AppliedAmendment>()
  for (const a of applied) {
    if (/^\d{3,9}$/.test(a.bookingRef)) byRef.set(a.bookingRef, a)
  }

  const out: AmendAccountsResult[] = []
  for (const [bookingRef, a] of Array.from(byRef)) {
    try {
      // Same order id the booking page sends: the chain's ref. The ERP follows
      // the chain to its live version.
      const res = await applyAccountsB2c(Number(bookingRef), {
        syncId: crypto.randomUUID(),
        opsVersion: a.newVersion ?? null,
        actor: 'OPS: TravelQuoteGPT amendment',
        pnl: true,
        invoice: true,
      })
      const invoice = res.data?.invoice?.invoice_number ?? null
      out.push({ bookingRef, status: res.status, message: res.message, invoice })
      await recordAccountsOutcome(bookingRef, a.newVersion ?? null, {
        status: res.status,
        message: res.message,
        versionNo: res.data?.version_no ?? null,
        invoice,
      }).catch((err) => console.error('[B2cAmendAccounts] could not record the outcome:', err instanceof Error ? err.message : err))
    } catch (err) {
      out.push({ bookingRef, status: 'failed', message: err instanceof Error ? err.message : String(err), invoice: null })
    }
  }
  return out
}
