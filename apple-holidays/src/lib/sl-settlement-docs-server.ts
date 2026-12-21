/**
 * Filling the Sri Lankan settlement paperwork in from what the systems already
 * know — and keeping what the desk typed on top of it.
 *
 * Two jobs, and the boundary between them is the point of the file:
 *
 *   derivePack()   reads the booking, its movement chart, its allocated driver
 *                  and the accounts system's costed lines, and lays them out as
 *                  a first draft of the four sheets. It writes nothing.
 *   loadDocState() returns the desk's saved pack when there is one, the draft
 *                  when there is not, and *always* returns the draft alongside
 *                  so the editor can show what the systems currently say.
 *
 * A saved pack is never silently refreshed from the databases. These sheets
 * carry hand-approved extras, signatures and agreed rates that exist nowhere
 * else; a background "update" that replaced a typed figure with a derived one
 * would destroy the only copy. Pulling a fresh figure in is a button the user
 * presses, in the editor, on the field they mean.
 *
 * ---- Reads only, in the accounts database ----
 *
 * The accounts side is touched through `fetchDriverAdvanceDetail`, which is a
 * SELECT against `sl_driver_advance_snapshots`. Nothing here writes to the
 * accounts database, and the only write anywhere in this feature is one row per
 * booking in this system's own `sl_settlement_docs` table.
 */

import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { fetchDriverAdvanceDetail } from './accounts-driver-advance-db'
import type { DriverAdvanceDetail } from './driver-advance'
import {
  applyLkrRate, catalogLine, defaultLocalVisit, emptyPack, emptyTransportTotals, parsePack, rowId,
  type SettlementDocPack, type SettlementDocState, type TourLine, type TransportLine,
} from './sl-settlement-docs'
import { TOUR_TICKET_CATALOG, matchTicket, normaliseTicketName } from './sl-tour-tickets'
import { rateLookup } from './sl-tour-rate-card'
import { pnlForSettlement, type PnlForSettlement } from './sl-settlement-pnl'

/** `yyyy-mm-dd` from a stored midnight-UTC calendar day. */
const day = (d: Date | null | undefined): string | null =>
  d ? d.toISOString().slice(0, 10) : null

const clean = (v: string | null | undefined): string => (v ?? '').trim()

const BOOKING_SELECT = {
  id: true, bookingRef: true, isNumber: true, cntlNumber: true,
  agent: true, agentBookingId: true, fileHandler: true, status: true, operationCountry: true,
  arrivalDate: true, departureDate: true, paxAdults: true, paxChildren: true,
  chauffeurContact: true,
  passengers: {
    orderBy: [{ isLead: 'desc' }, { name: 'asc' }] as const,
    select: { name: true, isLead: true, type: true },
  },
  tourAgenda: {
    select: {
      items: {
        orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }] as const,
        select: {
          date: true, location: true, fromPoint: true, toPoint: true, details: true,
          isLeisure: true, isHotelOnly: true,
          assignment: {
            select: {
              driverName: true, driverPhone: true, vehicleType: true, vehiclePlate: true,
              guideName: true, vendorName: true,
              driver: { select: { name: true, phone: true, bankName: true, bankBranch: true, bankCode: true, bankHolder: true, bankAccountNo: true, vehicle: { select: { type: true, plateNo: true } } } },
            },
          },
        },
      },
    },
  },
  pnl: {
    select: {
      paxAdults: true, paxChildren: true,
      lineItems: {
        orderBy: { sortOrder: 'asc' } as const,
        select: { activity: true, category: true, adEntrance: true, chEntrance: true },
      },
    },
  },
  tickets: {
    where: { activated: true },
    orderBy: { createdAt: 'asc' } as const,
    select: { type: true, category: true, qty: true, costPerUnit: true, totalCost: true, currency: true },
  },
  slDriverAllocation: {
    select: {
      vehicleType: true,
      driver: {
        select: {
          name: true, phone: true, licenseNo: true,
          bankName: true, bankBranch: true, bankCode: true, bankHolder: true, bankAccountNo: true,
          vehicle: { select: { type: true, plateNo: true } },
        },
      },
      vendor: {
        select: {
          name: true, phone: true,
          bankName: true, bankBranch: true, bankCode: true, bankHolder: true, bankAccountNo: true,
        },
      },
    },
  },
} satisfies Prisma.BookingSelect

type BookingRow = Prisma.BookingGetPayload<{ select: typeof BOOKING_SELECT }>

function findBooking(bookingRef: string) {
  return prisma.booking.findUnique({ where: { bookingRef }, select: BOOKING_SELECT })
}

// ── Bits of the draft ─────────────────────────────────────────────────────────

/** The name that goes on the board — the lead passenger, or the first one listed. */
function leadGuest(b: BookingRow): string {
  const lead = b.passengers.find(p => p.isLead) ?? b.passengers[0]
  return clean(lead?.name)
}

/**
 * The driver, the vendor, or the name typed onto a movement — in that order.
 *
 * Same precedence the Drive Log itself resolves a driver with, deliberately: a
 * settlement sheet that named a different person from the row it was printed
 * from would be worse than useless at the counter.
 */
function resolveDriver(b: BookingRow) {
  const alloc = b.slDriverAllocation
  if (alloc?.driver) {
    const d = alloc.driver
    return {
      name: d.name, phone: d.phone,
      vehicleType: d.vehicle?.type ?? alloc.vehicleType ?? null,
      vehiclePlate: d.vehicle?.plateNo ?? null,
      bank: { name: d.bankName, branch: d.bankBranch, code: d.bankCode, holder: d.bankHolder, accountNo: d.bankAccountNo },
    }
  }
  if (alloc?.vendor) {
    const v = alloc.vendor
    return {
      name: v.name, phone: v.phone,
      vehicleType: alloc.vehicleType ?? null, vehiclePlate: null,
      bank: { name: v.bankName, branch: v.bankBranch, code: v.bankCode, holder: v.bankHolder, accountNo: v.bankAccountNo },
    }
  }
  const asg = b.tourAgenda?.items.find(i => i.assignment?.driver || i.assignment?.driverName)?.assignment
  if (!asg) return null
  if (asg.driver) {
    const d = asg.driver
    return {
      name: d.name, phone: d.phone,
      vehicleType: d.vehicle?.type ?? asg.vehicleType ?? null,
      vehiclePlate: d.vehicle?.plateNo ?? asg.vehiclePlate ?? null,
      bank: { name: d.bankName, branch: d.bankBranch, code: d.bankCode, holder: d.bankHolder, accountNo: d.bankAccountNo },
    }
  }
  return {
    name: asg.driverName ?? asg.vendorName ?? '', phone: asg.driverPhone ?? null,
    vehicleType: asg.vehicleType ?? null, vehiclePlate: asg.vehiclePlate ?? null,
    bank: null,
  }
}

/** The first guide named anywhere on the chart. Ad-hoc names count. */
function resolveGuide(b: BookingRow): string {
  const named = b.tourAgenda?.items.find(i => clean(i.assignment?.guideName))
  return clean(named?.assignment?.guideName)
}

/** "Kandy – Nuwara Eliya" or the day's location — the description column, prefilled. */
function movementText(item: {
  location: string | null
  fromPoint: string | null
  toPoint: string | null
  details: string | null
}): string {
  const from = clean(item.fromPoint)
  const to   = clean(item.toPoint)
  if (from && to) return `${from} – ${to}`
  return clean(item.location) || clean(item.details).slice(0, 120)
}

/**
 * The itinerary as Transport-sheet lines.
 *
 * One line per driven day, with the amount left blank: the paper form's amount
 * column is for what the driver *claims on top of* the package — extra mileage,
 * a diversion, a night off-route — and prefilling it with any derived figure
 * would put a number in a box that means something else entirely. Leisure and
 * hotel-only days are dropped; there is no driver on them to settle with.
 */
function transportLines(b: BookingRow): TransportLine[] {
  const items = b.tourAgenda?.items ?? []
  return items
    .filter(i => !i.isLeisure && !i.isHotelOnly)
    .map((i, idx) => ({
      id: rowId('t', idx + 1),
      date: day(i.date) ?? '',
      description: movementText(i),
      amount: null,
    }))
    .filter(l => l.description)
}

/**
 * The Tour sheet's ticket lines: the whole catalogue, priced from three places.
 *
 * The sheet always carries every attraction the desk sells — the ones this tour
 * did not take stay on it, faded and unpriced — and three sources are laid over
 * it in increasing order of authority:
 *
 *   1. the shared rate card, which is this season's gate prices and prices even
 *      the lines nobody took, so the handler is correcting a figure rather than
 *      remembering one;
 *   2. the booking's own P&L, which is the only place an *adult and child*
 *      split exists — `adEntrance` and `chEntrance` per attraction, exactly the
 *      two columns this sheet prints — and which marks a line as taken;
 *   3. the accounts system's costed lines, which are money that has actually
 *      been reckoned, and are carried across as the line's total.
 *
 * A costed total is only written where the P&L gave no per-head split. Where it
 * did, the rates and counts are left to price themselves out, so the sheet a
 * driver checks adds up in front of him instead of showing a total that does
 * not tie to the two columns beside it.
 *
 * Anything named by either system that the catalogue does not know is appended
 * as its own line rather than dropped — an unlisted attraction is still money.
 */

/** The P&L categories that are settled on the Tour sheet rather than another one. */
const TOUR_PNL_CATEGORIES = new Set(['TICKETS', 'GUIDES', 'WATER', 'CRUISE', 'OTHER'])

/**
 * A rate off a Decimal column, or null.
 *
 * Zero is read as "no price", not as free entry: `adEntrance` and `chEntrance`
 * default to 0.00 on every P&L line, so a zero is overwhelmingly a column
 * nobody filled in, and printing 0.00 against Sigiriya on a sheet a driver
 * settles against would be a statement rather than a blank.
 */
function rateOf(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 100) / 100
}

type RateCard = Map<string, { adultRate: number | null; childRate: number | null }>

function tourLines(
  b: BookingRow,
  detail: DriverAdvanceDetail | null,
  adults: number,
  children: number,
  rates: RateCard,
  pnlTickets: PnlForSettlement['tickets'] = [],
): TourLine[] {
  const lines = TOUR_TICKET_CATALOG.map((item, i) => catalogLine(item, i + 1))
  const byKey = new Map(lines.map(l => [normaliseTicketName(l.name), l]))
  const pax = adults + children

  /** The catalogue row this name belongs on, or a new line at the bottom. */
  const lineFor = (rawName: string): TourLine | null => {
    const name = clean(rawName)
    if (!name) return null
    const match = matchTicket(name)
    const known = match ? byKey.get(normaliseTicketName(match.name)) : undefined
    if (known) return known

    const key = normaliseTicketName(name)
    const already = byKey.get(key)
    if (already) return already

    const extra: TourLine = {
      id: rowId('e', lines.length + 1), name,
      perPersonRate: null, count: null, childRate: null, childCount: null,
      totalCost: null, active: false,
    }
    lines.push(extra)
    byKey.set(key, extra)
    return extra
  }

  // 1 — this season's prices, on every line, taken or not.
  for (const l of lines) {
    const r = rates.get(normaliseTicketName(l.name))
    if (!r) continue
    l.perPersonRate = r.adultRate
    l.childRate = r.childRate
  }

  const split = new Set<string>()

  // 2a — the Apple System P&L's attractions: per-head adult and child prices,
  // and the pax they were costed for. The same rows the booking page shows.
  // Kept in dollars with their basis here; `applyLkrRate` prices them in rupees.
  for (const t of pnlTickets) {
    const line = lineFor(t.name)
    if (!line) continue
    line.active = true
    line.usd = { adult: t.adultRate, child: t.childRate, total: null }
    if (t.adultRate !== null) { line.perPersonRate = t.adultRate; line.count = t.adultCount ?? (adults || null) }
    if (t.childRate !== null) { line.childRate = t.childRate; line.childCount = t.childCount ?? (children || null) }
    split.add(line.id)
  }

  // 2b — the booking's own P&L: the adult / child split, and what was taken.
  for (const item of b.pnl?.lineItems ?? []) {
    if (!TOUR_PNL_CATEGORIES.has(String(item.category))) continue
    const adult = rateOf(item.adEntrance)
    const child = rateOf(item.chEntrance)
    if (adult === null && child === null) continue

    const line = lineFor(item.activity)
    if (!line) continue
    line.active = true
    if (adult !== null) { line.perPersonRate = adult; line.count = adults || null }
    if (child !== null) { line.childRate = child; line.childCount = children || null }
    split.add(line.id)
  }

  // 3 — what the accounts system actually costed.
  if (detail) {
    for (const l of detail.lines) {
      if (l.category !== 'ATTRACTION' && l.category !== 'OTHERS') continue

      const raw = typeof l.lkr_amount === 'number' && Number.isFinite(l.lkr_amount) ? l.lkr_amount : l.actual_amount
      const amount = Number.isFinite(raw) ? Math.round(raw * 100) / 100 : null

      const line = lineFor(clean(l.activity_name) || clean(l.category_label))
      if (!line) continue
      line.active = true
      if (amount === null || split.has(line.id)) continue

      line.totalCost = amount
      if (line.perPersonRate === null && line.childRate === null && pax > 0) {
        line.perPersonRate = Math.round((amount / pax) * 100) / 100
        line.count = pax
      }
    }
  }

  // 4 — the Tickets & Vouchers page: an entrance the desk has already raised a
  // ticket for is one this tour takes. Its cost fills a line nothing above
  // priced; it never overrides a per-head split.
  for (const t of b.tickets) {
    const cat = String(t.category ?? '').toUpperCase()
    if (cat && cat !== 'TICKETS' && cat !== 'OTHER') continue
    const line = lineFor(t.type)
    if (!line) continue
    line.active = true
    if (split.has(line.id) || line.totalCost !== null) continue
    if (line.perPersonRate !== null) {
      // Priced off the rate card: it only needs the heads it is charged for.
      if (line.count === null) line.count = adults || null
      if (line.childRate !== null && line.childCount === null) line.childCount = children || null
      continue
    }
    const unit  = rateOf(t.costPerUnit)
    const total = rateOf(t.totalCost)
    // A ticket already in rupees is printed as it stands; any other currency is
    // the P&L's dollars and is priced in rupees with the rest of the sheet.
    const inLkr = String(t.currency ?? '').toUpperCase() === 'LKR'
    if (unit !== null) {
      line.perPersonRate = unit
      line.count = t.qty || null
      if (!inLkr) line.usd = { adult: unit, child: null, total: null }
    } else if (total !== null) {
      line.totalCost = total
      if (!inLkr) line.usd = { adult: null, child: null, total }
    }
  }

  return lines
}

/** The transport section's costed total, in rupees where a rate resolved. */
function packageCost(detail: DriverAdvanceDetail | null): number | null {
  const t = detail?.transport
  if (!t) return null
  const v = typeof t.lkr_total === 'number' && Number.isFinite(t.lkr_total) ? t.lkr_total : t.total
  return Number.isFinite(v) ? Math.round((v as number) * 100) / 100 : null
}

/** The envelope already handed over, which the paper form calls the tour advance. */
function tourAdvance(detail: DriverAdvanceDetail | null): number | null {
  if (!detail) return null
  const src = detail.lkr?.advance_paid ?? detail.advance_paid
  return typeof src === 'number' && Number.isFinite(src) ? Math.round(src * 100) / 100 : null
}

/** One line of bank detail, the way it is written on the form. */
function bankText(bank: { name: string | null; branch: string | null; code: string | null; holder: string | null; accountNo: string | null } | null): string {
  if (!bank) return ''
  return [bank.accountNo, bank.holder, [bank.name, bank.branch].filter(Boolean).join(' · ')]
    .map(v => clean(v))
    .filter(Boolean)
    .join('\n')
}

// ── The draft ─────────────────────────────────────────────────────────────────

export interface DerivedPack {
  pack: SettlementDocPack
  notices: string[]
}

/**
 * The four sheets as the systems would fill them in today.
 *
 * The accounts read is allowed to fail: a booking two days out often has no
 * costed P&L at all, and the paperwork still has to print — with the header,
 * the itinerary and the shop list, and blanks where the money goes. The reason
 * comes back as a notice so the editor can say why a box is empty rather than
 * leaving the user to wonder.
 */
export async function derivePack(bookingRef: string): Promise<DerivedPack | null> {
  const b = await findBooking(bookingRef)
  if (!b) return null

  const notices: string[] = []
  let detail: DriverAdvanceDetail | null = null

  try {
    const res = await fetchDriverAdvanceDetail({ reference: b.isNumber ?? b.bookingRef, controlNumber: b.cntlNumber })
    if (res.detail) detail = res.detail
    else notices.push(res.reason)
  } catch (err) {
    console.error('[sl-settlement-docs] accounts read failed', err)
    notices.push('The accounts database could not be read, so the costed figures are blank on these sheets.')
  }

  // The Apple System P&L — km, per-km rate, batta, the other transport charges
  // and the entrance tickets, exactly as the booking page's costing shows them.
  const pnlRes = await pnlForSettlement({
    isNumber: b.isNumber, bookingRef: b.bookingRef, agentBookingId: b.agentBookingId,
    lkrRateHint: detail?.lkr?.rate ?? null,
  })
  const pnl = pnlRes.ok ? pnlRes.data : null
  if (!pnlRes.ok) notices.push(pnlRes.reason)
  const pt = pnl?.transport ?? null

  // The P&L's own split is preferred where it exists: Accounts reconcile the
  // gate prices against that count, and the sheet has to agree with the money.
  const adults   = b.pnl?.paxAdults || b.paxAdults || 0
  const children = b.pnl?.paxChildren ?? b.paxChildren ?? 0
  const pax      = adults + children
  const driver   = resolveDriver(b)
  const guide    = resolveGuide(b)
  const pack     = emptyPack(b.bookingRef, b.isNumber)

  // The rate card is a convenience, not a dependency: an unmigrated database or
  // an empty card leaves the prices blank and everything else still derives.
  let rates: Awaited<ReturnType<typeof rateLookup>> = new Map()
  try {
    rates = await rateLookup()
  } catch (err) {
    console.error('[sl-settlement-docs] rate card read failed', err)
  }

  pack.header = {
    tourNo:        clean(b.isNumber) || b.bookingRef,
    arrivalDate:   day(b.arrivalDate),
    departureDate: day(b.departureDate),
    pax:           pax || null,
    paxAdults:     adults || null,
    paxChildren:   children || null,
    tourHandler:   clean(b.fileHandler),
    driverName:    clean(driver?.name),
    driverPhone:   clean(driver?.phone),
    guideName:     guide,
    vehicleType:   clean(driver?.vehicleType),
    vehiclePlate:  clean(driver?.vehiclePlate),
  }

  pack.nameBoard = {
    ...pack.nameBoard,
    guestName: leadGuest(b),
    subtitle:  'Welcome to Sri Lanka',
    footnote:  pax ? `${pax} pax` : '',
    showReference: true,
  }

  // With the P&L itemised onto the sheet — mileage, batta and the other charged
  // lines — the accounts system's lump transport total is left off: the sheet
  // adds the package cost to everything below it, and printing both would pay
  // the driver twice.
  pack.transport = {
    vehicleType: clean(driver?.vehicleType) || clean(pt?.vehicle),
    perKmRate:   null,
    maxMileage:  null,
    km:          pt?.km ?? null,
    packageCost: pt ? null : packageCost(detail),
    lines:       [...transportLines(b), ...(pt?.lines ?? [])],
    totals: {
      ...emptyTransportTotals(),
      // Rates and amounts are priced in rupees by `applyLkrRate` below.
      battaCount:         pt?.battaDays ?? null,
      tourAdvance:        tourAdvance(detail),
    },
    pnl: pt?.basis ?? null,
    chequeFavour: clean(driver?.bank?.holder) || clean(driver?.name),
    bankDetails:  bankText(driver?.bank ?? null),
    idNo: '',
    note: '',
  }

  pack.localVisit = {
    ...defaultLocalVisit(),
    driverRef: clean(b.cntlNumber) || clean(b.isNumber) || b.bookingRef,
  }

  pack.tour = {
    guideName:     guide,
    chauffeurName: clean(driver?.name),
    lines:         tourLines(b, detail, adults, children, rates, pnl?.tickets ?? []),
    showUnusedOnPrint: false,
    note: '',
  }

  // The P&L is costed in dollars; the sheets are paid in rupees. Every figure
  // that came off the P&L carries its dollar basis, and is priced here at the
  // rate the quotation was built at — which the desk can change in the editor.
  const rate = pnl?.lkrRate ?? (detail?.lkr?.rate && detail.lkr.rate > 1 ? detail.lkr.rate : null)
  return { pack: rate ? applyLkrRate(pack, rate) : pack, notices }
}

// ── Saved packs ───────────────────────────────────────────────────────────────

/**
 * The saved row, or null — including when the table is not there yet.
 *
 * `sl_settlement_docs` is created by an additive migration that is applied by
 * hand (see `prisma/sql/2026-08-20-sl-settlement-docs.sql`). Until it has been,
 * every booking simply has no saved pack: the sheets still derive, preview and
 * print, and only saving is unavailable. Falling over instead would take the
 * whole feature down for want of a table nobody has edited a document in.
 */
async function findSavedRow(bookingRef: string, notices: string[]) {
  try {
    return await prisma.slSettlementDoc.findUnique({ where: { bookingRef } })
  } catch (err) {
    // P2021: the table does not exist in the current database.
    if ((err as { code?: string })?.code === 'P2021') {
      notices.push('Saved documents are not available yet — the sl_settlement_docs table has not been created on this database. The sheets below still print.')
      return null
    }
    throw err
  }
}

/**
 * The pack in force for a booking, and the draft beside it.
 *
 * A stored row that cannot be parsed is treated as absent rather than fatal —
 * the desk gets the draft and can save over it — but the failure is logged,
 * because a pack that will not parse is a bug and not a user's problem.
 */
export async function loadDocState(bookingRef: string): Promise<SettlementDocState | null> {
  const derived = await derivePack(bookingRef)
  if (!derived) return null

  const row = await findSavedRow(bookingRef, derived.notices)
  if (!row) {
    return { pack: derived.pack, derived: derived.pack, saved: false, savedAt: null, savedBy: null, notices: derived.notices }
  }

  let pack: SettlementDocPack
  try {
    pack = parsePack(row.pack, derived.pack)
  } catch (err) {
    console.error('[sl-settlement-docs] stored pack unreadable', bookingRef, err)
    return {
      pack: derived.pack, derived: derived.pack, saved: false, savedAt: null, savedBy: null,
      notices: [...derived.notices, 'The saved version of these documents could not be read, so the derived draft is shown. Saving will replace it.'],
    }
  }

  return {
    pack,
    derived: derived.pack,
    saved: true,
    savedAt: row.updatedAt.toISOString(),
    savedBy: row.updatedBy,
    notices: derived.notices,
  }
}

/** Write the desk's version. One row per booking, replaced wholesale. */
export async function saveDocPack(
  bookingRef: string,
  raw: unknown,
  savedBy: string | null,
): Promise<SettlementDocState | null> {
  const derived = await derivePack(bookingRef)
  if (!derived) return null

  const pack = parsePack(raw, derived.pack)

  const row = await prisma.slSettlementDoc.upsert({
    where:  { bookingRef },
    create: { bookingRef, pack: pack as unknown as object, updatedBy: savedBy },
    update: { pack: pack as unknown as object, updatedBy: savedBy },
  })

  return {
    pack,
    derived: derived.pack,
    saved: true,
    savedAt: row.updatedAt.toISOString(),
    savedBy: row.updatedBy,
    notices: derived.notices,
  }
}

/**
 * Throw the desk's version away and go back to the draft.
 *
 * A hard delete of exactly one row, keyed by primary key — the only destructive
 * operation in the feature, and it destroys nothing but a printable form that
 * can be filled in again. `deleteMany` rather than `delete` so that resetting a
 * booking that was never saved is a no-op instead of an error.
 */
export async function resetDocPack(bookingRef: string): Promise<SettlementDocState | null> {
  await prisma.slSettlementDoc.deleteMany({ where: { bookingRef } })
  return loadDocState(bookingRef)
}

/** The pack a print request should use — saved if there is one, derived if not. */
export async function packForPrint(bookingRef: string): Promise<SettlementDocPack | null> {
  const state = await loadDocState(bookingRef)
  return state?.pack ?? null
}

/**
 * The package cost the desk typed on the transport settlement sheet, for many
 * bookings at once.
 *
 * Only saved packs are read — the derived draft's package cost is the accounts
 * system's own transport total, which the register already shows in its own
 * column, so deriving one here would put the same figure in two places and
 * hide the fact that nobody has agreed it with the driver yet. One SELECT for
 * the whole window, keyed by booking ref, and the same missing-table tolerance
 * `findSavedRow()` has: a database without `sl_settlement_docs` simply has no
 * typed-in package costs.
 */
export async function savedPackageCosts(bookingRefs: string[]): Promise<Map<string, number>> {
  const refs = Array.from(new Set(bookingRefs.filter(Boolean)))
  const out = new Map<string, number>()
  if (refs.length === 0) return out

  let rows: { bookingRef: string; pack: Prisma.JsonValue }[]
  try {
    rows = await prisma.slSettlementDoc.findMany({
      where: { bookingRef: { in: refs } },
      select: { bookingRef: true, pack: true },
    })
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2021') return out
    throw err
  }

  for (const row of rows) {
    const transport = (row.pack as { transport?: { packageCost?: unknown } } | null)?.transport
    const v = transport?.packageCost
    if (typeof v === 'number' && Number.isFinite(v)) out.set(row.bookingRef, Math.round(v * 100) / 100)
  }

  return out
}
