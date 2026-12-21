/**
 * Aahaas B2C **cancellation watch**: a booking cancelled in TravelQuoteGPT is
 * put in front of Accounts here, instead of staying a live booking in OPS.
 *
 * ## Where TravelQuoteGPT records a cancellation
 *
 * Not on the store order. The Quote Desk keeps its own status per trip
 * (portfolio): `tbl_future_travel_quote_state.booking_status = 'cancelled'`,
 * with who did it in `tbl_future_travel_quote_event`. The order header
 * (`tbl_checkout_ids.checkout_status`) is left at 'Confirmed', so the B2C
 * import and update never saw it. Checked on live 2026-12-21: orders 15735,
 * 16938 and 16235 were cancelled in TravelQuoteGPT and still DRAFT here.
 *
 * The header status is deliberately NOT used as a signal: the store also sets
 * 'Cancelled' on every superseded amendment version (b2c-order-chain.ts).
 *
 * ## From quote to booking
 *
 * portfolio → its quotation versions' `confirmed_order_id` / `paid_order_id`
 * (and the state row's own `paid_order_id`) → the order's chain id, which is
 * the OPS `bookingRef` (an amended booking stays filed under its original order).
 *
 * ## What it does, and what it never does
 *
 * Same as the AppleSystem watch (as-watch-cancel.ts) and the manual cancel: the
 * booking moves to PENDING_CANCELLATION and Accounts get the approval email.
 * It never cancels outright; money has usually moved, and Accounts decide.
 *
 * Held for a person (state `awaiting`), nothing changed:
 *   - another TravelQuoteGPT trip that is NOT cancelled still holds an order of
 *     the same booking (the booking was re-quoted, not dropped);
 *   - the tour is already on the ground (unless OPS never operated it).
 * Never touched: bookings that are not B2C store imports, and bookings already
 * closed or already waiting for Accounts.
 *
 * A ledger in `system_settings` (no schema change) remembers every booking it
 * asked about, so a request Accounts rejected is never raised again.
 *
 * Switch: `b2c_cancel_action_enabled`, on unless set to 'false'. Off = detect
 * and list only. The store is only read (b2cQuery refuses anything else).
 */
import type mysql from 'mysql2/promise'
import type { BookingStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { b2cQuery, isB2cConfigured } from '@/lib/b2c-db'
import { fetchOrderChainFacts } from '@/lib/b2c-order-chain'
import { isB2cOriginBooking } from '@/lib/b2c-booking-sync'
import { CANCELLABLE_STATES } from '@/lib/state-machine'
import { sendCancellationApprovalEmail } from '@/lib/send-cancellation-email'
import { logActivity, ACTION } from '@/lib/activity'

export const B2C_CANCEL_ACTION_ENABLED = 'b2c_cancel_action_enabled'
const LEDGER_KEY = 'b2c_cancel_ledger'
export const B2C_CANCEL_ACTOR = 'TravelQuoteGPT'

/** Cancellations older than this are not looked at (by the quote's cancel time). */
const LOOKBACK_DAYS = 60
/** A file OPS never ran may still be auto-requested this long after arrival. */
const PAST_ARRIVAL_AUTO_DAYS = 14
const MAX_ENTRIES = 80
const MAX_BYTES = 40_000

const CLOSED_HERE: BookingStatus[] = ['CANCELLED', 'PENDING_CANCELLATION', 'COMPLETED', 'AMENDED']

export type B2cCancelState = 'awaiting' | 'requested' | 'approved' | 'declined' | 'skipped' | 'failed'

export interface B2cCancelEntry {
  ref: string
  bookingId: string | null
  portfolioId: string
  quotationRef: string | null
  orderIds: number[]
  cancelledBy: string | null
  cancelledAtQuote: string | null
  arrivalDate: string | null
  state: B2cCancelState
  note: string | null
  prevStatus: string | null
  detectedAt: string
  requestedAt: string | null
  decidedAt: string | null
}

export interface B2cCancelSweepSummary {
  cancelledQuotes: number
  matched: number
  requested: number
  awaiting: number
  skipped: number
  failed: number
  refs: string[]
}

// ── Ledger (system_settings KV) ──────────────────────────────────────────────

async function readLedger(): Promise<B2cCancelEntry[]> {
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: LEDGER_KEY } })
    const parsed = row?.value ? JSON.parse(row.value) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function writeLedger(list: B2cCancelEntry[]): Promise<void> {
  const out = list.slice(0, MAX_ENTRIES)
  while (out.length > 1 && Buffer.byteLength(JSON.stringify(out), 'utf8') > MAX_BYTES) out.pop()
  const value = JSON.stringify(out)
  await prisma.systemSetting.upsert({ where: { key: LEDGER_KEY }, update: { value }, create: { key: LEDGER_KEY, value } })
}

function upsertEntry(list: B2cCancelEntry[], entry: B2cCancelEntry): B2cCancelEntry[] {
  return [entry, ...list.filter((e) => e.ref !== entry.ref)]
}

export async function listB2cCancelEntries(): Promise<B2cCancelEntry[]> {
  return readLedger()
}

export async function getB2cCancelActionEnabled(): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key: B2C_CANCEL_ACTION_ENABLED } })
  return row?.value !== 'false'
}

/** Follow what Accounts decided on `requested` entries (a rejection wipes the booking's own trail). */
async function refreshDecisions(list: B2cCancelEntry[]): Promise<{ list: B2cCancelEntry[]; changed: boolean }> {
  const open = list.filter((e) => e.state === 'requested' && e.bookingId)
  if (open.length === 0) return { list, changed: false }
  const rows = await prisma.booking.findMany({
    where: { id: { in: open.map((e) => e.bookingId as string) } },
    select: { id: true, status: true, cancelDecidedAt: true, cancelDecisionNote: true },
  })
  const byId = new Map(rows.map((r) => [r.id, r]))
  let changed = false
  const next = list.map((e) => {
    if (e.state !== 'requested' || !e.bookingId) return e
    const row = byId.get(e.bookingId)
    if (!row || row.status === 'PENDING_CANCELLATION') return e
    changed = true
    const decidedAt = row.cancelDecidedAt?.toISOString() ?? new Date().toISOString()
    if (row.status === 'CANCELLED') return { ...e, state: 'approved' as const, decidedAt, note: null }
    return {
      ...e,
      state: 'declined' as const,
      decidedAt,
      note: `Accounts rejected the cancellation${row.cancelDecisionNote ? ` (${row.cancelDecisionNote})` : ''}; ` +
        `booking is back at ${row.status.replace(/_/g, ' ')}. TravelQuoteGPT still shows it cancelled. Not raised again.`,
    }
  })
  return { list: next, changed }
}

// ── Reading TravelQuoteGPT (read-only) ───────────────────────────────────────

interface CancelledQuote {
  portfolioId: string
  quotationRef: string | null
  cancelledAt: string | null
  cancelledBy: string | null
  reason: string | null
  orderIds: number[]
}

const stamp = (v: unknown): string | null => {
  if (v == null) return null
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 19).replace('T', ' ')
  return String(v)
}

const toIds = (list: unknown[]): number[] =>
  Array.from(new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0)))

async function fetchCancelledQuotes(): Promise<CancelledQuote[]> {
  const states = await b2cQuery<mysql.RowDataPacket>(
    `SELECT s.portfolio_id, s.quotation_ref, s.booking_status_at, s.paid_order_id,
            (SELECT e.actor_name FROM tbl_future_travel_quote_event e
              WHERE e.portfolio_id = s.portfolio_id AND e.kind = 'booking_status' AND e.to_value = 'cancelled'
              ORDER BY e.id DESC LIMIT 1) AS actor_name,
            (SELECT e.reason FROM tbl_future_travel_quote_event e
              WHERE e.portfolio_id = s.portfolio_id AND e.kind = 'booking_status' AND e.to_value = 'cancelled'
              ORDER BY e.id DESC LIMIT 1) AS reason
       FROM tbl_future_travel_quote_state s
      WHERE s.booking_status = 'cancelled'
        AND s.booking_status_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${LOOKBACK_DAYS} DAY)
      ORDER BY s.booking_status_at DESC
      LIMIT 300`,
  )
  if (states.length === 0) return []

  const pids = states.map((s) => String(s.portfolio_id))
  const orders = await b2cQuery<mysql.RowDataPacket>(
    `SELECT portfolio_id, confirmed_order_id, paid_order_id
       FROM tbl_future_travel_quotation
      WHERE portfolio_id IN (${pids.map(() => '?').join(',')})
        AND (confirmed_order_id IS NOT NULL OR paid_order_id IS NOT NULL)`,
    pids,
  )
  const byPid = new Map<string, unknown[]>()
  for (const o of orders) {
    const k = String(o.portfolio_id)
    byPid.set(k, [...(byPid.get(k) ?? []), o.confirmed_order_id, o.paid_order_id])
  }

  return states
    .map((s) => ({
      portfolioId: String(s.portfolio_id),
      quotationRef: s.quotation_ref ? String(s.quotation_ref) : null,
      cancelledAt: stamp(s.booking_status_at),
      cancelledBy: s.actor_name ? String(s.actor_name) : null,
      reason: s.reason ? String(s.reason) : null,
      orderIds: toIds([s.paid_order_id, ...(byPid.get(String(s.portfolio_id)) ?? [])]),
    }))
    // A quote cancelled before it was ever confirmed has no booking anywhere.
    .filter((q) => q.orderIds.length > 0)
}

/**
 * TravelQuoteGPT trips, other than the cancelled one, that still hold an order of
 * this booking and are not cancelled. Non-empty = the booking lives on.
 */
async function liveOtherQuotes(chainId: number, portfolioId: string): Promise<string[]> {
  const chain = await b2cQuery<mysql.RowDataPacket>(
    `SELECT id FROM tbl_checkout_ids WHERE id = ? OR original_order_id = ?`,
    [chainId, chainId],
  ).catch(() => [{ id: chainId }] as mysql.RowDataPacket[])
  const ids = toIds(chain.map((r) => r.id))
  if (ids.length === 0) return []
  const list = ids.join(',') // integers only
  const rows = await b2cQuery<mysql.RowDataPacket>(
    `SELECT DISTINCT q.portfolio_id, COALESCE(s.booking_status, 'pending') AS booking_status
       FROM tbl_future_travel_quotation q
       LEFT JOIN tbl_future_travel_quote_state s ON s.portfolio_id = q.portfolio_id
      WHERE (q.confirmed_order_id IN (${list}) OR q.paid_order_id IN (${list}))
        AND q.portfolio_id <> ?`,
    [portfolioId],
  )
  return rows.filter((r) => String(r.booking_status) !== 'cancelled').map((r) => String(r.portfolio_id))
}

// ── The request (same transition as a manual cancel) ─────────────────────────

const BOOKING_SELECT = {
  id: true, bookingRef: true, status: true, isNumber: true, agent: true,
  agentBookingId: true, fileHandler: true, arrivalDate: true, departureDate: true,
  paxAdults: true, paxChildren: true, paxInfants: true, quotedTotal: true,
  currency: true, operationCountry: true, cancelRequestedAt: true, createdAt: true,
  passengers: { where: { isLead: true }, take: 1, select: { name: true } },
} as const

type Candidate = NonNullable<Awaited<ReturnType<typeof loadBooking>>>

function loadBooking(ref: string) {
  return prisma.booking.findUnique({ where: { bookingRef: ref }, select: BOOKING_SELECT })
}

function neverOperated(b: { status: BookingStatus; arrivalDate: Date | null; createdAt: Date }, now: Date): boolean {
  if (!b.arrivalDate) return false
  if (now.getTime() - b.arrivalDate.getTime() > PAST_ARRIVAL_AUTO_DAYS * 86_400_000) return false
  if (b.status === 'DRAFT') return true
  return b.createdAt.toISOString().slice(0, 10) >= b.arrivalDate.toISOString().slice(0, 10)
}

async function requestCancellation(
  booking: Candidate,
  q: CancelledQuote,
  actorId: string,
): Promise<{ ok: true; prevStatus: BookingStatus; emailFailed: boolean } | { ok: false; reason: string }> {
  const now = new Date()
  const reason =
    `Cancelled in TravelQuoteGPT${q.cancelledBy ? ` by ${q.cancelledBy}` : ''}` +
    `${q.cancelledAt ? ` on ${q.cancelledAt} UTC` : ''}` +
    ` (quotation ${q.quotationRef ?? q.portfolioId}, order ${q.orderIds.join(', ')})` +
    `${q.reason ? `: ${q.reason}` : ''}. ` +
    `Detected by the B2C cancellation watch on ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC. ` +
    `Accounts approval is required to close the file.`

  let prevStatus: BookingStatus
  try {
    prevStatus = await prisma.$transaction(async (tx) => {
      const fresh = await tx.booking.findUnique({
        where: { id: booking.id },
        select: { status: true, cancelRequestedAt: true },
      })
      if (!fresh) throw new Error('booking disappeared')
      if (CLOSED_HERE.includes(fresh.status) || fresh.cancelRequestedAt || !CANCELLABLE_STATES.includes(fresh.status)) {
        throw new Error(`no longer eligible (status ${fresh.status})`)
      }
      await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: 'PENDING_CANCELLATION',
          cancelPrevStatus: fresh.status,
          cancelRequestedAt: now,
          cancelledAt: null,
          cancelDecidedAt: null,
          cancelDecidedByName: null,
          cancelDecidedByEmail: null,
          cancelDecisionNote: null,
          cancelMailSentAt: null,
          cancelledById: actorId,
          cancelledByName: B2C_CANCEL_ACTOR,
          cancelledByEmail: '',
          cancellationReason: reason,
        },
      })
      await tx.statusEvent.create({
        data: {
          bookingId: booking.id,
          fromState: fresh.status,
          toState: 'PENDING_CANCELLATION',
          actorId,
          note: reason,
        },
      })
      return fresh.status
    })
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) }
  }

  // The booking is already in the Accounts queue; a mail failure must not undo that.
  let emailFailed = false
  try {
    const approvers = await prisma.user.findMany({ where: { role: 'AC_USER', isActive: true }, select: { email: true } })
    const appUrl = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? '').replace(/\/$/, '')
    await sendCancellationApprovalEmail(
      {
        bookingRef: booking.bookingRef,
        isNumber: booking.isNumber,
        agent: booking.agent,
        agentBookingId: booking.agentBookingId,
        fileHandler: booking.fileHandler,
        leadPassenger: booking.passengers[0]?.name ?? null,
        arrivalDate: booking.arrivalDate,
        departureDate: booking.departureDate,
        paxAdults: booking.paxAdults,
        paxChildren: booking.paxChildren,
        paxInfants: booking.paxInfants,
        quotedTotal: booking.quotedTotal ? booking.quotedTotal.toString() : null,
        currency: booking.currency,
        operationCountry: booking.operationCountry,
        previousStatus: prevStatus,
        cancelledByName: B2C_CANCEL_ACTOR,
        cancelledByEmail: '',
        reason,
        cancelledAt: now,
      },
      approvers.map((a) => a.email),
      `${appUrl}/dashboard/accounts/cancellations`,
    )
  } catch (err) {
    emailFailed = true
    console.error(`[B2cCancelWatch] approval email failed for ${booking.bookingRef}:`, err)
  }

  await logActivity({
    userId: actorId,
    action: ACTION.STATUS_CHANGED,
    entityType: 'Booking',
    entityId: booking.id,
    details: {
      op: 'b2c_cancel_request',
      bookingRef: booking.bookingRef,
      portfolioId: q.portfolioId,
      quotationRef: q.quotationRef,
      orderIds: q.orderIds,
      cancelledBy: q.cancelledBy,
      previousStatus: prevStatus,
    },
  }).catch(() => { /* the StatusEvent is the record */ })

  return { ok: true, prevStatus, emailFailed }
}

// ── The sweep ────────────────────────────────────────────────────────────────

let running = false

/** Never throws: it runs on the B2C watch tick, whose first job is importing. */
export async function sweepB2cCancellations(actorId: string): Promise<B2cCancelSweepSummary> {
  const summary: B2cCancelSweepSummary = { cancelledQuotes: 0, matched: 0, requested: 0, awaiting: 0, skipped: 0, failed: 0, refs: [] }
  if (!isB2cConfigured() || running) return summary
  running = true
  try {
    let quotes: CancelledQuote[]
    try {
      quotes = await fetchCancelledQuotes()
    } catch (err) {
      console.error('[B2cCancelWatch] could not read TravelQuoteGPT:', err instanceof Error ? err.message : err)
      return summary
    }
    summary.cancelledQuotes = quotes.length
    if (quotes.length === 0) return summary

    let ledger = await readLedger()
    const refreshed = await refreshDecisions(ledger)
    ledger = refreshed.list
    let dirty = refreshed.changed

    const actionOn = await getB2cCancelActionEnabled()
    const facts = await fetchOrderChainFacts(quotes.flatMap((q) => q.orderIds))
    const now = new Date()
    const nowIso = now.toISOString()
    const seen = new Set<string>()

    for (const q of quotes) {
      const refs = Array.from(new Set(q.orderIds.map((id) => String(facts.get(id)?.chainId ?? id))))
      for (const ref of refs) {
        if (seen.has(ref)) continue
        seen.add(ref)
        try {
          const booking = await loadBooking(ref)
          if (!booking) continue // never imported into OPS: nothing to reflect
          summary.matched++

          const existing = ledger.find((e) => e.ref === ref)
          if (existing && (existing.state === 'approved' || existing.state === 'declined')) continue

          const base: B2cCancelEntry = {
            ref,
            bookingId: booking.id,
            portfolioId: q.portfolioId,
            quotationRef: q.quotationRef,
            orderIds: q.orderIds,
            cancelledBy: q.cancelledBy,
            cancelledAtQuote: q.cancelledAt,
            arrivalDate: booking.arrivalDate ? booking.arrivalDate.toISOString().slice(0, 10) : null,
            state: 'awaiting',
            note: null,
            prevStatus: existing?.prevStatus ?? booking.status,
            detectedAt: existing?.detectedAt ?? nowIso,
            requestedAt: existing?.requestedAt ?? null,
            decidedAt: null,
          }
          const record = (entry: B2cCancelEntry) => {
            if (existing && existing.state === entry.state && existing.note === entry.note) return
            ledger = upsertEntry(ledger, entry)
            dirty = true
          }

          if (booking.status === 'PENDING_CANCELLATION' || booking.cancelRequestedAt) {
            record({ ...base, state: 'requested', requestedAt: base.requestedAt ?? nowIso, note: null })
            continue
          }
          if (CLOSED_HERE.includes(booking.status) || !CANCELLABLE_STATES.includes(booking.status)) {
            summary.skipped++
            record({ ...base, state: 'skipped', note: `Already ${booking.status.replace(/_/g, ' ').toLowerCase()} here.` })
            continue
          }
          // Only a booking imported from the store can be withdrawn on the store's word.
          if (!(await isB2cOriginBooking(booking.id, booking.agent))) {
            summary.skipped++
            record({ ...base, state: 'skipped', note: 'Not a B2C store booking here, so left alone.' })
            continue
          }

          const others = await liveOtherQuotes(Number(ref), q.portfolioId)
          if (others.length > 0) {
            summary.awaiting++
            record({
              ...base,
              note: `Quote ${q.quotationRef ?? q.portfolioId} was cancelled, but TravelQuoteGPT trip ` +
                `${others.join(', ')} still holds this booking. Nothing changed; check it by hand.`,
            })
            continue
          }

          const onGround = booking.arrivalDate ? booking.arrivalDate.getTime() <= now.getTime() : false
          if (onGround && !neverOperated(booking, now)) {
            summary.awaiting++
            record({
              ...base,
              note: 'The tour has already started. Cancelled in TravelQuoteGPT, but a booking on the ground ' +
                'is not suspended automatically: cancel it by hand if that is right.',
            })
            continue
          }

          if (!actionOn) {
            summary.awaiting++
            record({ ...base, note: 'Detected only: the B2C cancellation action is switched off.' })
            continue
          }

          const out = await requestCancellation(booking, q, actorId)
          if (out.ok) {
            summary.requested++
            summary.refs.push(ref)
            ledger = upsertEntry(ledger, {
              ...base,
              state: 'requested',
              prevStatus: out.prevStatus,
              requestedAt: nowIso,
              note: out.emailFailed ? 'Requested, but the Accounts email failed to send.' : null,
            })
            dirty = true
          } else {
            summary.failed++
            record({ ...base, state: 'failed', note: out.reason })
          }
        } catch (err) {
          summary.failed++
          console.error(`[B2cCancelWatch] ${ref}:`, err instanceof Error ? err.message : err)
        }
      }
    }

    if (dirty) await writeLedger(ledger).catch((err) => console.error('[B2cCancelWatch] ledger write failed:', err))
    if (summary.requested > 0 || summary.failed > 0) {
      console.log(
        `[B2cCancelWatch] ${summary.requested} sent to Accounts, ${summary.awaiting} awaiting, ` +
        `${summary.failed} failed${summary.refs.length ? `: ${summary.refs.join(', ')}` : ''}`,
      )
    }
    return summary
  } finally {
    running = false
  }
}
