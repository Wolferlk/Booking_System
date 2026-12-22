/**
 * The customer's own flights on an Aahaas B2C booking.
 *
 * Travel Quote GPT (Flights tab → "Own arrangement flights") and the Flow
 * order page file them in the store's `ai_order_additional_info`. Nothing is
 * priced, so no store line and no store flight booking: OPS never saw them
 * (QA 22 Dec, AH520116 / 17019: flight added 10 min after the order — "Flight
 * details added is also not shown"). n8n's order-info.repository.js says the
 * OPS portal reads them; it never did.
 *
 * Every flight placed from there carries `GPT flight #<id>` in its notes, so
 * a later edit updates that row and a removal deletes it — and nothing else:
 * a flight typed here, or one from the store's flight booking, is never
 * touched. A new one is skipped when the booking already has that flight
 * (same date and number, or same date and route).
 *
 * `planOwnFlightSync` is pure. Runs at import / Update Booking (placement) and
 * from the B2C watch for anything added or edited after import.
 */
import { prisma } from '@/lib/prisma'
import { fetchOwnFlightChanges, fetchOwnFlights, isB2cConfigured, type B2cOwnFlight } from '@/lib/b2c-db'
import { resolveLiveOrderId } from '@/lib/b2c-order-chain'
import { isB2cOriginBooking } from '@/lib/b2c-booking-sync'
import { loadChildGuard } from '@/lib/data-protection-server'
import { logBookingEvent, type LogChange } from '@/lib/booking-logs'
import { noteAmendment } from '@/lib/agenda-amendment-alert'

export const OWN_FLIGHT_TAG = 'GPT flight #'

export interface OpsFlightRow {
  id: string
  flightNo: string
  date: Date
  fromApt: string
  toApt: string
  depTime: string
  arrTime: string
  airline: string | null
  notes: string | null
}

type FlightData = Pick<OpsFlightRow, 'flightNo' | 'fromApt' | 'toApt' | 'depTime' | 'arrTime' | 'airline' | 'notes'> & { date: string }

export type OwnFlightAction =
  | { kind: 'create'; flight: B2cOwnFlight; data: FlightData }
  | { kind: 'update'; rowId: string; flight: B2cOwnFlight; data: FlightData; changes: LogChange[] }
  | { kind: 'remove'; rowId: string; label: string }

export interface OwnFlightPlan { actions: OwnFlightAction[]; notes: string[] }

const norm = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '')
const ymd = (d: Date) => d.toISOString().slice(0, 10)

/** "GPT flight #12" — and not "#123". */
export function ownFlightIdOf(notes: string | null | undefined): number | null {
  const m = /GPT flight #(\d+)(?!\d)/.exec(notes ?? '')
  return m ? Number(m[1]) : null
}

function dataOf(f: B2cOwnFlight): FlightData {
  const notes = [
    `${OWN_FLIGHT_TAG}${f.id}`,
    "Customer's own flight",
    f.direction ? f.direction.charAt(0).toUpperCase() + f.direction.slice(1) : null,
    f.pnr ? `PNR ${f.pnr}` : null,
    f.passengers ? `Pax: ${f.passengers}` : null,
  ].filter(Boolean).join(' · ').slice(0, 191)
  return {
    flightNo: f.flightNo.slice(0, 191),
    date: f.date,
    fromApt: (f.from ?? '').slice(0, 191),
    toApt: (f.to ?? '').slice(0, 191),
    depTime: (f.depTime ?? '').slice(0, 191),
    arrTime: (f.arrTime ?? '').slice(0, 191),
    airline: f.airline?.slice(0, 191) ?? null,
    notes,
  }
}

const label = (d: { flightNo: string; date: string; fromApt: string; toApt: string }) =>
  `${d.flightNo} · ${d.date}${d.fromApt || d.toApt ? ` · ${d.fromApt || '?'} → ${d.toApt || '?'}` : ''}`

/** What it takes to bring the booking's flights in step with the customer's own flights. Pure. */
export function planOwnFlightSync(rows: OpsFlightRow[], flights: B2cOwnFlight[]): OwnFlightPlan {
  const plan: OwnFlightPlan = { actions: [], notes: [] }
  const tagged = new Map<number, OpsFlightRow>()
  for (const r of rows) {
    const id = ownFlightIdOf(r.notes)
    if (id != null) tagged.set(id, r)
  }
  const untagged = rows.filter((r) => ownFlightIdOf(r.notes) == null)

  for (const f of flights) {
    const row = tagged.get(f.id)
    if (f.removedAt) {
      if (row) plan.actions.push({ kind: 'remove', rowId: row.id, label: label({ ...row, date: ymd(row.date) }) })
      continue
    }
    const data = dataOf(f)
    if (row) {
      const changes: LogChange[] = []
      const cmp: [string, string | null, string | null][] = [
        ['Flight', row.flightNo, data.flightNo],
        ['Date', ymd(row.date), data.date],
        ['From', row.fromApt, data.fromApt],
        ['To', row.toApt, data.toApt],
        ['Departs', row.depTime, data.depTime],
        ['Arrives', row.arrTime, data.arrTime],
        ['Airline', row.airline, data.airline],
        ['Notes', row.notes, data.notes],
      ]
      for (const [field, from, to] of cmp) if ((from ?? '') !== (to ?? '')) changes.push({ field, from: from || null, to: to || null })
      if (changes.length) plan.actions.push({ kind: 'update', rowId: row.id, flight: f, data, changes })
      continue
    }
    const dup = untagged.find((r) => ymd(r.date) === data.date && (
      (norm(r.flightNo) && norm(r.flightNo) !== 'TBA' && norm(r.flightNo) === norm(data.flightNo)) ||
      (!!data.fromApt && !!data.toApt && norm(r.fromApt) === norm(data.fromApt) && norm(r.toApt) === norm(data.toApt))
    ))
    if (dup) {
      plan.notes.push(`Own flight ${label(data)} not added: the booking already has ${dup.flightNo} on ${data.date}.`)
      continue
    }
    plan.actions.push({ kind: 'create', flight: f, data })
  }
  return plan
}

export interface OwnFlightResult { created: number; updated: number; removed: number; skipped: number; locked: boolean; notes: string[] }

/**
 * Bring one booking's own flights in step. `orderIds`: the store orders the
 * booking stands for (the chain). Every write is guarded on the row still
 * carrying its tag, so a person's edit in between wins.
 */
export async function syncOwnFlightsForBooking(
  booking: { id: string; bookingRef: string },
  orderIds: number[],
  opts: { actor?: { id?: string | null; name?: string | null } | null; source: string; noteAmendment: boolean; locked?: boolean },
): Promise<OwnFlightResult> {
  const res: OwnFlightResult = { created: 0, updated: 0, removed: 0, skipped: 0, locked: false, notes: [] }
  const locked = opts.locked ?? (await loadChildGuard(booking.id)).isLocked('flights')
  if (locked) { res.locked = true; return res }
  const flights = await fetchOwnFlights(orderIds)
  if (!flights.length) return res
  const rows = await prisma.flight.findMany({
    where: { bookingId: booking.id },
    select: { id: true, flightNo: true, date: true, fromApt: true, toApt: true, depTime: true, arrTime: true, airline: true, notes: true },
  })
  const plan = planOwnFlightSync(rows, flights)
  res.notes = plan.notes
  const done: { a: OwnFlightAction; changes: LogChange[] }[] = []

  for (const a of plan.actions) {
    try {
      if (a.kind === 'create') {
        await prisma.flight.create({ data: { bookingId: booking.id, ...a.data, date: new Date(`${a.data.date}T00:00:00Z`) } })
        res.created++
        done.push({ a, changes: [{ field: 'Flight', from: null, to: label(a.data) }] })
      } else if (a.kind === 'update') {
        const r = await prisma.flight.updateMany({
          where: { id: a.rowId, bookingId: booking.id, notes: { contains: `${OWN_FLIGHT_TAG}${a.flight.id}` } },
          data: { ...a.data, date: new Date(`${a.data.date}T00:00:00Z`) },
        })
        if (r.count !== 1) { res.skipped++; continue }
        res.updated++
        done.push({ a, changes: a.changes })
      } else {
        const r = await prisma.flight.deleteMany({
          where: { id: a.rowId, bookingId: booking.id, notes: { contains: OWN_FLIGHT_TAG } },
        })
        if (r.count !== 1) { res.skipped++; continue }
        res.removed++
        done.push({ a, changes: [{ field: 'Flight', from: a.label, to: null }] })
      }
    } catch (err) {
      console.warn(`[b2c-own-flights] ${booking.bookingRef}: row skipped:`, err instanceof Error ? err.message : err)
      res.skipped++
    }
  }
  if (!done.length) return res

  for (const { a, changes } of done) {
    const what = a.kind === 'remove' ? a.label : label(a.data)
    await logBookingEvent({
      bookingRef: booking.bookingRef,
      section: 'flights',
      action: `own_flight_${a.kind}`,
      summary: `${a.kind === 'create' ? 'Added' : a.kind === 'update' ? 'Updated' : 'Removed'} the customer's own flight ${what} — from Travel Quote GPT`,
      changes,
      status: 'ok',
      actor: opts.actor ?? null,
      source: opts.actor?.id ? 'user' : opts.source,
    }).catch(() => { /* informational */ })
  }
  if (opts.noteAmendment) {
    await noteAmendment(booking.bookingRef, {
      source: 'Travel Quote GPT flights',
      summary: `Customer's own flights: ${[
        res.created && `${res.created} added`, res.updated && `${res.updated} updated`, res.removed && `${res.removed} removed`,
      ].filter(Boolean).join(', ')}`,
      changes: done.flatMap((d) => d.changes),
      by: opts.actor ?? { name: opts.source },
    })
  }
  return res
}

/** The live B2C booking behind store orders, with the chain's order ids. Null when OPS has none. */
async function bookingOfOrders(orderIds: number[]) {
  const latest = Math.max(...orderIds)
  const { liveOrderId, chainId } = await resolveLiveOrderId(latest)
  const booking = await prisma.booking.findUnique({
    where: { bookingRef: String(chainId) },
    select: { id: true, bookingRef: true, agent: true, status: true },
  })
  if (!booking || booking.status === 'CANCELLED') return null
  if (!(await isB2cOriginBooking(booking.id, booking.agent))) return null
  return { booking, orderIds: Array.from(new Set([...orderIds, liveOrderId, chainId])) }
}

const WATERMARK_KEY = 'b2c_own_flights_sweep_at'
/** First run reaches back this far (the desk's own-flight form went live 19 Dec 2026). */
const FIRST_RUN_DAYS = 30

export interface OwnFlightSweepSummary { checked: number; bookings: string[]; created: number; updated: number; removed: number; failed: number }

/**
 * Flights added, edited or removed on Travel Quote GPT / Flow since the last
 * run → their OPS bookings. Runs from the B2C watch (5 min). A row whose order
 * OPS has not imported yet is retried for a day (the watermark only moves past
 * rows that were placed or have no booking for a day). Never throws.
 */
export async function sweepB2cOwnFlights(opts: { dryRun?: boolean } = {}): Promise<OwnFlightSweepSummary> {
  const out: OwnFlightSweepSummary = { checked: 0, bookings: [], created: 0, updated: 0, removed: 0, failed: 0 }
  if (!isB2cConfigured()) return out
  if ((await prisma.systemSetting.findUnique({ where: { key: 'b2c_own_flights_sync_enabled' } }))?.value === 'false') return out
  const mark = (await prisma.systemSetting.findUnique({ where: { key: WATERMARK_KEY } }))?.value
  const since = mark && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(mark)
    ? mark
    : new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
  const changes = await fetchOwnFlightChanges(since)
  out.checked = changes.length
  if (!changes.length) return out

  let next = since
  let held = false
  const seen = new Set<string>()
  for (const c of changes) {
    try {
      const target = c.orderIds.length ? await bookingOfOrders(c.orderIds) : null
      if (!target) {
        // Not in OPS yet (or no order yet): keep the watermark here so it is
        // read again — for a day, then let it go.
        const ageMs = Date.now() - Date.parse(`${c.touchedAt.replace(' ', 'T')}Z`)
        if (!(ageMs > 86_400_000)) held = true
        if (!held) next = c.touchedAt
        continue
      }
      if (!seen.has(target.booking.bookingRef)) {
        seen.add(target.booking.bookingRef)
        if (!opts.dryRun) {
          const r = await syncOwnFlightsForBooking(target.booking, target.orderIds, { source: 'Travel Quote GPT flights', noteAmendment: true })
          out.created += r.created; out.updated += r.updated; out.removed += r.removed
          if (r.created || r.updated || r.removed) out.bookings.push(target.booking.bookingRef)
        } else {
          out.bookings.push(target.booking.bookingRef)
        }
      }
      if (!held) next = c.touchedAt
    } catch (err) {
      out.failed++
      held = true
      console.warn(`[b2c-own-flights] item ${c.id}:`, err instanceof Error ? err.message : err)
    }
  }
  if (!opts.dryRun && next !== since) {
    await prisma.systemSetting.upsert({ where: { key: WATERMARK_KEY }, update: { value: next }, create: { key: WATERMARK_KEY, value: next } })
  }
  return out
}
