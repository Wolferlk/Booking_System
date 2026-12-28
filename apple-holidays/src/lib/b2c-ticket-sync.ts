/**
 * B2C TICKETS ↔ THE LIVE STORE ORDER.
 *
 * A Travel Quote GPT / store amendment is a new order: the carried services
 * come back under NEW line numbers. The importer made the tickets from the old
 * order, tagged "B2C line #<old id>", so after an amendment (QA, 26 Dec 2026):
 *   · a service added by the amendment had no ticket (17007 / order 17012);
 *   · a service taken off still had its DRAFT ticket (16832 / order 17020);
 *   · "Update Booking" matched no old tag and made every carried ticket twice.
 *
 * This pairs each ticket with a live line and brings the tickets in step:
 *   carried  → re-tagged; package, visit date, time and pax follow the order
 *   new      → a DRAFT ticket
 *   gone     → switched off (activated=false) and marked, never deleted; it
 *              comes back by itself if a later version has the service again
 *
 * STAFF WORK IS NEVER TOUCHED. A ticket somebody bought, submitted, filed,
 * marked On Ground, or that the store bought itself, keeps everything but its
 * tag; when the order no longer agrees with it, it is named in `needsHand`.
 */
import { prisma } from '@/lib/prisma'
import type { B2cOrderProduct } from '@/lib/b2c-db'
import { B2C_LINE_TAG, STORE_BOOKED_PREFIX, notesHaveTag, pnlLineFor, ticketFromLine } from '@/lib/b2c-placement'
import { PACKAGE_FACT } from '@/lib/b2c-package'
import { clearNoTicketsMark } from '@/lib/no-tickets-clear'

/** Same words the P&L sync puts on a line the store took off. */
export const TICKET_REMOVED_PREFIX = '[Removed from store order] '

export interface SyncTicket {
  id: string
  type: string
  category: string | null
  qty: number
  totalCost: number | null
  currency: string
  status: string
  activated: boolean
  notes: string | null
  pnlLineId: string | null
  /** Somebody has worked on it: bought, filed, submitted, a portal, a driver, On Ground. */
  worked: boolean
}

type LineTicket = NonNullable<ReturnType<typeof ticketFromLine>>

export type TicketAction =
  | { kind: 'create'; lineId: number; line: LineTicket }
  | { kind: 'update'; id: string; type: string; data: Record<string, unknown>; facts: string[]; restored: boolean }
  | { kind: 'switch-off'; id: string; type: string; notes: string }

export interface TicketSyncPlan {
  actions: TicketAction[]
  needsHand: string[]
  unchanged: number
}

export interface TicketSyncResult {
  created: number; skipped: number; storeBooked: number
  updated: number; switchedOff: number
  /** One line per real change, for the amendment notice. */
  changes: string[]
  needsHand: string[]
}

const norm = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '')
const parts = (notes: string | null | undefined) => (notes ?? '').split(' · ').map((p) => p.trim()).filter(Boolean)
const isOff = (notes: string | null | undefined) => (notes ?? '').startsWith(TICKET_REMOVED_PREFIX)

export function lineIdIn(notes: string | null | undefined): number | null {
  const m = /B2C line #(\d+)/.exec(notes ?? '')
  return m ? Number(m[1]) : null
}

function fact(notes: string | null | undefined, label: string): string | null {
  const p = parts(notes).find((x) => x.startsWith(label))
  return p ? p.slice(label.length).trim() : null
}

/** "ad 2 ch 1" → 3. */
function paxOf(notes: string | null | undefined): number | null {
  const m = /^ad (\d+) ch (\d+)$/.exec(fact(notes, 'Pax:') ?? '')
  return m ? Number(m[1]) + Number(m[2]) : null
}

const LINE_FACTS = [PACKAGE_FACT, 'Visit:', 'Time:', 'Pax:', 'Country:', 'Location:']
const ourFact = (p: string) => p.startsWith(B2C_LINE_TAG) || LINE_FACTS.some((l) => p.startsWith(l)) || p.startsWith(STORE_BOOKED_PREFIX)

/** The line's own facts, then whatever staff added to the notes. */
function mergeNotes(old: string | null, fresh: string): string {
  const body = isOff(old) ? old!.slice(TICKET_REMOVED_PREFIX.length) : old
  return [...parts(fresh), ...parts(body).filter((p) => !ourFact(p))].join(' · ')
}

function retag(old: string | null, lineId: number): string {
  return (old ?? '').replace(/B2C line #\d+/, `${B2C_LINE_TAG}${lineId}`)
}

/**
 * Pure. `drop` false = only pair and create (the "Create tickets" button);
 * true = also switch off tickets whose service left the order.
 */
export function planTicketSync(input: {
  tickets: SyncTicket[]
  products: B2cOrderProduct[]
  pnlLines: { id: string; notes: string | null }[]
  drop: boolean
}): TicketSyncPlan {
  const { tickets, products, pnlLines, drop } = input
  const plan: TicketSyncPlan = { actions: [], needsHand: [], unchanged: 0 }
  const lines = products.map((p) => ({ id: Number(p.id), name: norm(p.product_name), p, t: ticketFromLine(p) }))
  const byId = new Map(lines.map((l) => [l.id, l]))
  const pnlNotes = new Map(pnlLines.map((l) => [l.id, l.notes]))

  const paired = new Map<string, (typeof lines)[number]>()   // ticket → line
  const used = new Set<number>()
  const pair = (t: SyncTicket, l: (typeof lines)[number] | undefined) => {
    if (!l || used.has(l.id) || paired.has(t.id)) return
    paired.set(t.id, l)
    used.add(l.id)
  }

  // A live ticket is paired before one already switched off.
  const ordered = [...tickets].sort((a, b) => Number(isOff(a.notes)) - Number(isOff(b.notes)))
  const fromStore = ordered.filter((t) => lineIdIn(t.notes) !== null)

  // 1. Its own tag is still on the order. 2. Its P&L line was re-linked to a live line.
  for (const t of fromStore) pair(t, byId.get(lineIdIn(t.notes)!))
  for (const t of fromStore) {
    const n = t.pnlLineId ? pnlNotes.get(t.pnlLineId) : null
    if (n && !isOff(n)) pair(t, byId.get(lineIdIn(n) ?? -1))
  }
  // 3. Same service on the same day, then same service (P&L lines Accounts
  //    confirmed keep their old number). 4. A ticket staff typed in themselves
  //    covers its line too, so the order never adds a second one.
  const sameDay = (t: SyncTicket, l: (typeof lines)[number]) => {
    const a = fact(t.notes, 'Visit:')
    return a !== null && a === fact(l.t?.notes, 'Visit:')
  }
  for (const pool of [fromStore, ordered.filter((t) => lineIdIn(t.notes) === null)]) {
    for (const t of pool) pair(t, paired.has(t.id) ? undefined : lines.find((l) => !used.has(l.id) && l.name && l.name === norm(t.type) && sameDay(t, l)))
    for (const t of pool) pair(t, paired.has(t.id) ? undefined : lines.find((l) => !used.has(l.id) && l.name && l.name === norm(t.type)))
  }

  for (const t of ordered) {
    const own = lineIdIn(t.notes)
    if (own === null) continue                                   // typed in by staff: theirs
    const l = paired.get(t.id)

    if (!l) {
      if (!drop || isOff(t.notes)) continue
      if (t.worked || fact(t.notes, STORE_BOOKED_PREFIX) !== null) {
        plan.needsHand.push(`Ticket “${t.type}” is no longer on the order, but it was already worked on — cancel or keep it`)
      } else {
        plan.actions.push({ kind: 'switch-off', id: t.id, type: t.type, notes: TICKET_REMOVED_PREFIX + (t.notes ?? '') })
      }
      continue
    }

    const data: Record<string, unknown> = {}
    const facts: string[] = []
    const restored = isOff(t.notes)
    if (!l.t) {                                                  // still ordered, no longer sold as a ticket
      if (own !== l.id) data.notes = retag(t.notes, l.id)
    } else {
      const was = fact(t.notes, 'Visit:'), now = fact(l.t.notes, 'Visit:')
      const oldPax = paxOf(t.notes), newPax = l.t.qty
      const paxMoved = oldPax !== null && Math.max(1, oldPax) !== newPax
      // Only a package we had written down can have changed; a ticket made
      // before packages were read just gets it filled in.
      const oldPkg = fact(t.notes, PACKAGE_FACT), newPkg = fact(l.t.notes, PACKAGE_FACT)
      const pkgMoved = oldPkg !== null && oldPkg !== newPkg
      const pkgText = `package ${oldPkg} → ${newPkg ?? 'the normal one'}`
      if (t.worked) {
        const off = [
          was && now && was !== now ? `date ${was} → ${now}` : null,
          paxMoved && t.qty !== newPax ? `quantity ${t.qty} → ${newPax}` : null,
          pkgMoved ? pkgText : null,
        ].filter(Boolean)
        if (off.length && drop) plan.needsHand.push(`Ticket “${t.type}” was already worked on and the order changed: ${off.join(', ')}`)
        if (own !== l.id) data.notes = retag(t.notes, l.id)
        // Same order line: what it was sold on is a fact, not a change. On a new
        // line it could differ from what was bought, so it is not written.
        else if (oldPkg === null && newPkg) data.notes = `${t.notes} · ${PACKAGE_FACT} ${newPkg}`
      } else {
        const notes = mergeNotes(t.notes, l.t.notes)
        if (notes !== t.notes) data.notes = notes
        if (was !== now && now) facts.push(`${was ?? 'no date'} → ${now}`)
        if (pkgMoved) {
          // Another package is another price — also when only the package changed.
          facts.push(pkgText)
          if (t.qty === newPax) {
            data.costPerUnit = l.t.costPerUnit
            data.totalCost = l.t.totalCost
            data.currency = l.t.currency
          } else if (!paxMoved && drop) {
            plan.needsHand.push(`Ticket “${t.type}”: ${pkgText}, but the quantity here is ${t.qty} and the order has ${newPax} — check its cost`)
          }
        }
        // The quantity follows the order only while it still is what the order said.
        if (paxMoved && t.qty === Math.max(1, oldPax!)) {
          data.qty = newPax
          data.costPerUnit = l.t.costPerUnit
          data.totalCost = l.t.totalCost
          data.currency = l.t.currency
          facts.push(`quantity ${t.qty} → ${newPax}`)
        } else if (paxMoved && t.qty !== newPax && drop) {
          plan.needsHand.push(`Ticket “${t.type}”: quantity is ${t.qty} here, the order now has ${newPax}`)
        }
      }
      const pnlLineId = pnlLineFor(pnlLines, l.id)
      if (pnlLineId && pnlLineId !== t.pnlLineId) data.pnlLineId = pnlLineId
    }
    if (restored) {
      data.activated = true
      if (typeof data.notes !== 'string') data.notes = (t.notes ?? '').slice(TICKET_REMOVED_PREFIX.length)
      else if (isOff(data.notes)) data.notes = data.notes.slice(TICKET_REMOVED_PREFIX.length)
    }
    if (Object.keys(data).length) plan.actions.push({ kind: 'update', id: t.id, type: t.type, data, facts, restored })
    else plan.unchanged++
  }

  for (const l of lines) if (l.t && !used.has(l.id)) plan.actions.push({ kind: 'create', lineId: l.id, line: l.t })
  return plan
}

/** Plan and write. Every write re-checks the row, so work done meanwhile wins. */
export async function syncB2cTickets(
  booking: { id: string; bookingRef: string },
  products: B2cOrderProduct[],
  opts: { drop: boolean },
): Promise<TicketSyncResult> {
  const [rows, pnl] = await Promise.all([
    prisma.ticket.findMany({ where: { bookingId: booking.id }, orderBy: { createdAt: 'asc' } }),
    prisma.pNL.findUnique({ where: { bookingId: booking.id }, select: { lineItems: { select: { id: true, notes: true } } } }),
  ])
  const pnlLines = pnl?.lineItems ?? []
  const ids = rows.map((r) => r.id)
  const [files, portal] = ids.length
    ? await Promise.all([
        prisma.ticketFile.findMany({ where: { ticketId: { in: ids } }, select: { ticketId: true } }),
        prisma.ticketPortalBooking.findMany({ where: { ticketId: { in: ids } }, select: { ticketId: true } }),
      ])
    : [[], []]
  const extra = new Set([...files, ...portal].map((x) => x.ticketId))

  const tickets: SyncTicket[] = rows.map((r) => ({
    id: r.id, type: r.type, category: r.category, qty: r.qty,
    totalCost: r.totalCost === null ? null : Number(r.totalCost), currency: r.currency,
    status: r.status, activated: r.activated, notes: r.notes, pnlLineId: r.pnlLineId,
    worked: Boolean(
      r.status !== 'DRAFT' || r.purchasedAt || r.reference || r.fileUrl || r.portalId || r.portalName || r.portalRef ||
      r.approvalStatus || r.approvalId || r.onGround || r.driverName || r.driverPhone || r.vehicleNumber || extra.has(r.id),
    ),
  }))
  const stamp = new Map(rows.map((r) => [r.id, r.updatedAt]))
  const plan = planTicketSync({ tickets, products, pnlLines, drop: opts.drop })
  const out: TicketSyncResult = {
    created: 0, skipped: plan.unchanged, storeBooked: 0, updated: 0, switchedOff: 0, changes: [], needsHand: [...plan.needsHand],
  }

  for (const a of plan.actions) {
    if (a.kind === 'create') {
      const tag = `${B2C_LINE_TAG}${a.lineId}`
      const now = await prisma.ticket.findMany({ where: { bookingId: booking.id, notes: { contains: tag } }, select: { notes: true } })
      if (now.some((x) => notesHaveTag(x.notes, tag))) { out.skipped++; continue }
      await prisma.ticket.create({
        data: {
          bookingId: booking.id, pnlLineId: pnlLineFor(pnlLines, a.lineId),
          type: a.line.type, category: a.line.category, qty: a.line.qty,
          costPerUnit: a.line.costPerUnit, totalCost: a.line.totalCost, currency: a.line.currency,
          supplier: a.line.supplier, notes: a.line.notes, status: 'DRAFT',
        },
      })
      out.created++
      if (a.line.storeBooked) out.storeBooked++
      out.changes.push(`Ticket added: ${a.line.type}`)
      continue
    }
    const res = await prisma.ticket.updateMany({
      where: { id: a.id, bookingId: booking.id, updatedAt: stamp.get(a.id) },
      data: a.kind === 'switch-off' ? { activated: false, notes: a.notes } : a.data,
    })
    if (res.count !== 1) { out.needsHand.push(`Ticket “${a.type}” was being edited while the order changed — check it`); continue }
    if (a.kind === 'switch-off') {
      out.switchedOff++
      out.changes.push(`Ticket switched off (no longer on the order): ${a.type}`)
    } else {
      out.updated++
      if (a.restored) out.changes.push(`Ticket back on the order: ${a.type}`)
      else if (a.facts.length) out.changes.push(`Ticket “${a.type}”: ${a.facts.join(', ')}`)
    }
  }
  if (out.created > 0) await clearNoTicketsMark(booking.id).catch(() => { /* a stale mark only hides a hint */ })
  return out
}
