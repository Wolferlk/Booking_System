import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { readMcBaseline as getMcBaseline } from '@/lib/vn-mc-import/config'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isAssignLocked, assignLockMessage, partnerKeys, introducesNewPartner, type PartnerFields } from '@/lib/booking-assign-lock'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { carryMovementWhatsApp } from '@/lib/movement-whatsapp'
import { normalisePhone } from '@/lib/whatsapp'
import { parse12h } from '@/lib/clock-time'
import {
  applySlAllocationToNewChart, syncSlAllocationFromAgenda, syncSlAllocationFromAgendaByRef,
  syncHotelOnlyFromAgenda, syncHotelOnlyFromAgendaByRef,
} from '@/lib/sl-driver-allocation-sync'
import {
  sendDriverAssignment,
  sendDriverCancellation,
  driverBriefState,
  type DriverMovement,
  type DriverSendResult,
} from '@/lib/driver-assignment-whatsapp'
import { upsertManualPartner } from '@/lib/partner-directory-server'
import { loadIncludes, saveIncludes } from '@/lib/vn-includes/includes'
import type { AgendaInclude } from '@/lib/vn-includes/shared'
import { normaliseServiceType } from '@/lib/service-types'
import { carryTicketsControl } from '@/lib/tickets-control'
import { snapshotTicketDays, carryTicketDays } from '@/lib/ticket-days'
import { carryMcDetails } from '@/lib/mc-details'
import { alignPickupText } from '@/lib/pickup-text'
import { carryTransRecon } from '@/lib/trans-recon/server'
import { carryMcDone } from '@/lib/mc-done'
import { queueAgendaFlightTimeSync } from '@/lib/agenda-flight-time-sync'
import { carryMcSupplier } from '@/lib/mc-supplier'
import { carryServices as carryVnServices } from '@/lib/vn-services/server'
import { carryMcExcelFeed } from '@/lib/mc-excel-feed/config'
import type { UserRole } from '@prisma/client'
import { logAgendaSave, logAssignment, logMovementEdit, snapshotAgenda, type AgendaSaveOrigin } from '@/lib/booking-logs-agenda'
import { autoLeisureFlag, leisureAutoEnabled } from '@/lib/leisure-auto'
import { agendaFingerprint, agendaSealFor, sealMessage } from '@/lib/agenda-confirm'

export const dynamic = 'force-dynamic'

/**
 * Canonicalise a clock time to the stored 24-hour `"HH:MM"`.
 *
 * The movement editor now accepts 12-hour input ("3:45 pm", "1545", "9am") and
 * the agenda generator is an AI, so this is the one choke point where every
 * write lands. A value that is not a time at all is passed through untouched
 * rather than dropped — the column has always been free text, and an operator's
 * "on arrival" note must survive a save.
 */
function normaliseClock(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined
  const text = String(raw).trim()
  if (!text) return undefined
  return parse12h(text) ?? text
}

/**
 * Until prisma/sql/2026-09-25-agenda-custom-service-types.sql runs, the column
 * is still an ENUM and MySQL refuses a typed-in service type ("Data truncated
 * for column 'serviceType'", 1265). Built-in types are unaffected.
 */
const CUSTOM_SERVICE_TYPE_NOT_READY =
  'Custom service types are not set up on this database yet — pick one from the list, or run prisma/sql/apply-agenda-custom-service-types.sh. Nothing was changed.'

function isCustomServiceTypeRejected(msg: string): boolean {
  return /serviceType/.test(msg) && /truncated|1265|invalid.*enum|not found in enum|Value '.*' not found/i.test(msg)
}

/**
 * Turn a movement's date into a Date the database will accept.
 *
 * A `<input type="date">` happily takes a six-digit year, so a stray keystroke
 * turns 2026 into 82026 — which Prisma rejects with an opaque "Could not
 * convert argument value" once the whole chart has already been deleted below.
 * Validating up front means the save is refused with a message naming the row,
 * and nothing is destroyed.
 */
function parseAgendaDate(value: unknown, index: number): Date {
  // index < 0 means a single edited movement, where a row number means nothing.
  const who = index < 0 ? 'This movement' : `Movement ${index + 1}`
  const raw = typeof value === 'string' ? value.trim() : value
  if (!raw) throw new Error(`${who} has no date`)
  const d = new Date(raw as string)
  if (Number.isNaN(d.getTime())) {
    throw new Error(`${who} has an invalid date (${String(raw)})`)
  }
  const year = d.getUTCFullYear()
  if (year < 1900 || year > 2200) {
    throw new Error(`${who} has an out-of-range year (${year}) — check the date, it looks like a typo`)
  }
  return d
}

/**
 * Everyone running a movement: driver + vehicle, vehicle vendor, guide and
 * tour vendor. Shared by all three reads in this file so the movement chart
 * never receives a half-populated assignment depending on which one answered.
 */
const ASSIGNMENT_INCLUDE = {
  driver: { include: { vehicle: true } },
  vendor: { select: { id: true, name: true, phone: true } },
  guide: {
    select: { id: true, name: true, phone: true, whatsappPhone: true, photoUrl: true, languages: true },
  },
  tourVendor: {
    select: { id: true, name: true, phone: true, whatsappPhone: true, photoUrl: true, services: true },
  },
} as const

export async function GET(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    include: {
      tourAgenda: {
        include: {
          items: {
            orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
            include: {
              assignment: { include: ASSIGNMENT_INCLUDE },
              tickets: true,
            },
          },
        },
      },
    },
  })

  if (!booking) return buildApiError('Booking not found', 404)

  // Vietnam movements carry the products they include (see lib/vn-includes).
  // Attached here rather than joined, because the includes outlive the agenda
  // row ids a chart save recreates. Never fatal: the chart reads without them.
  if (booking.tourAgenda && booking.operationCountry === 'VIETNAM') {
    try {
      const { byItem, unplaced, installed } = await loadIncludes(booking.bookingRef, booking.tourAgenda.items)
      return buildApiSuccess({
        ...booking.tourAgenda,
        items: booking.tourAgenda.items.map(i => ({ ...i, includes: byItem[i.id] ?? [] })),
        unplacedIncludes: unplaced,
        includesInstalled: installed,
      })
    } catch (err) {
      console.error('[agenda GET] loading includes failed (non-fatal):', err)
    }
  }

  return buildApiSuccess(booking.tourAgenda)
}

export async function POST(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (!hasPermission(role, 'agenda:create')) {
    return buildApiError('Forbidden', 403)
  }

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    include: {
      tourAgenda: true,
      passengers: { where: { isLead: true }, take: 1 },
    },
  })
  if (!booking) return buildApiError('Booking not found', 404)

  // notifyDrivers: false lets a caller save without messaging drivers (Excel MC
  // Generate asks first). Absent means true — every existing save is unchanged.
  // origin: { kind: 'excel', … } tags the Booking Logs entry as built from the
  // VN Movement Chart Excel. Optional; only used for logging.
  // baseUpdatedAt: when the page loaded the chart. Sent by the movement-chart
  // page only; other callers are unchanged.
  const {
    items = [], keepIncludeIds = [], notifyDrivers = true, origin = null,
    baseUpdatedAt = null, overrideExcelAuto = false,
  } = await req.json()

  // The Excel auto-update changed this chart after the page loaded it: saving
  // the page's copy would quietly undo those changes. Ask instead. Only this
  // case — two people editing is unchanged behaviour.
  if (booking.operationCountry === 'VIETNAM' && booking.tourAgenda && typeof baseUpdatedAt === 'string' && overrideExcelAuto !== true) {
    try {
      const baseline = await getMcBaseline(booking.bookingRef)
      const autoAt = baseline?.autoAt ? Date.parse(baseline.autoAt) : NaN
      const loaded = Date.parse(baseUpdatedAt)
      if (Number.isFinite(autoAt) && Number.isFinite(loaded) && autoAt > loaded + 1000) {
        return NextResponse.json({
          success: false, code: 'EXCEL_AUTO_CONFLICT', autoAt: baseline!.autoAt,
          error: 'The Movement Chart Excel updated this chart while you were editing — saving now would undo those changes.',
        }, { status: 409 })
      }
    } catch { /* the guard is a courtesy — never block a save on it */ }
  }

  // Agenda Confirmed seal: a confirmed chart's movements cannot change until it
  // is slid back open. A save whose movements are identical (only drivers /
  // vendors changed) is still allowed — allocation stays open on a sealed chart.
  const seal = await agendaSealFor(booking.bookingRef)
  if (seal && booking.tourAgenda) {
    const incoming = agendaFingerprint((items as Record<string, unknown>[]).map(item => ({
      date: item.date as string,
      location: item.location as string, fromPoint: item.fromPoint as string, toPoint: item.toPoint as string,
      details: item.details as string, mealPlan: item.mealPlan as string,
      meetingTime: normaliseClock(item.meetingTime) ?? null,
      timeFrom: normaliseClock(item.timeFrom) ?? null, timeTo: normaliseClock(item.timeTo) ?? null,
      serviceType: normaliseServiceType(item.serviceType) ?? 'OWN_ARRANGEMENT',
      isLeisure: typeof item.isLeisure === 'boolean' ? item.isLeisure : null, isHotelOnly: item.isHotelOnly === true,
    })))
    if (incoming !== seal.fingerprint) {
      return NextResponse.json({
        success: false, code: 'AGENDA_CONFIRMED', seal: { by: seal.by, at: seal.at },
        error: sealMessage(seal),
      }, { status: 423 })
    }
  }

  // A pickup time written in the details follows the meeting time (lib/pickup-text.ts).
  // Not on a confirmed chart: its text is part of the seal's fingerprint.
  if (!seal) {
    for (const item of items as Record<string, unknown>[]) {
      if (typeof item.details !== 'string') continue
      item.details = alignPickupText({
        serviceType: normaliseServiceType(item.serviceType), meetingTime: normaliseClock(item.meetingTime), details: item.details,
      })
    }
  }

  // Every date is validated before anything is deleted — the save below wipes
  // the existing chart, so a bad row must fail here, while the old items are
  // still on file, rather than half-way through the recreate.
  let dates: Date[]
  try {
    dates = (items as Record<string, unknown>[]).map((item, index) => parseAgendaDate(item.date, index))
  } catch (err: unknown) {
    return buildApiError(err instanceof Error ? err.message : 'Invalid movement date', 400)
  }

  // A booking requested to cancel takes no *new* driver or vendor. Checked here,
  // before the chart is wiped and rebuilt, so a refused save changes nothing.
  // Carrying the people already allocated through a re-save is allowed.
  if (isAssignLocked(booking.status)) {
    const held = booking.tourAgenda
      ? await prisma.assignment.findMany({
          where:  { agendaItem: { agendaId: booking.tourAgenda.id } },
          select: { driverId: true, driverName: true, vendorId: true, vendorName: true, tourVendorId: true, tourVendorName: true },
        })
      : []
    const heldKeys = new Set(held.flatMap(partnerKeys))
    const adds = (items as Record<string, unknown>[]).some((item) =>
      item.isLeisure !== true && item.isHotelOnly !== true &&
      introducesNewPartner(item.assignment as PartnerFields | null | undefined, heldKeys))
    if (adds) return buildApiError(assignLockMessage(booking.status, booking.bookingRef), 409)
  }

  // Settings → Leisure Days: a row sent with no leisure decision (scripts,
  // older callers) gets the auto verdict. A row sent true/false keeps it — that
  // is the editor's (and so the operator's) decision.
  const leisureAuto = await leisureAutoEnabled().catch(() => false)

  let agenda = booking.tourAgenda
  let createdItems: { id: string }[]
  // For the Booking Logs: the chart as it was, before the rebuild below.
  const chartBefore = await snapshotAgenda(booking.tourAgenda?.id)
  // Tickets placed on a movement (Ticket.agendaItemId) lose that link when the
  // rows below are recreated — the FK is ON DELETE SET NULL. Read them first.
  const ticketDaysBefore = await snapshotTicketDays(booking.tourAgenda?.id)

  try {
    // Delete + recreate in one transaction: a failure part-way through rolls the
    // whole thing back, so a rejected row can never leave the booking with an
    // empty (or partially rebuilt) movement chart.
    const result = await prisma.$transaction(async (tx) => {
      let ag = agenda
      if (ag) {
        await tx.agendaItem.deleteMany({ where: { agendaId: ag.id } })
        ag = await tx.tourAgenda.update({
          where: { id: ag.id },
          data: { updatedAt: new Date() },
        })
      } else {
        ag = await tx.tourAgenda.create({ data: { bookingId: booking.id } })
      }

      const created: { id: string }[] = []
      const list = items as Record<string, unknown>[]
      for (let index = 0; index < list.length; index++) {
        const item = list[index]
        created.push(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await (tx.agendaItem as any).create({
            data: {
              agendaId: ag.id,
              date: dates[index],
              location: item.location as string,
              fromPoint: item.fromPoint as string | undefined,
              toPoint: item.toPoint as string | undefined,
              details: item.details as string | undefined,
              mealPlan: item.mealPlan as string | undefined,
              meetingTime: normaliseClock(item.meetingTime),
              timeFrom: normaliseClock(item.timeFrom),
              timeTo: normaliseClock(item.timeTo),
              serviceType: normaliseServiceType(item.serviceType) ?? 'OWN_ARRANGEMENT',
              isLeisure: typeof item.isLeisure === 'boolean'
                ? item.isLeisure
                : autoLeisureFlag({
                    location: item.location as string, fromPoint: item.fromPoint as string, toPoint: item.toPoint as string,
                    details: item.details as string, serviceType: normaliseServiceType(item.serviceType) ?? 'OWN_ARRANGEMENT',
                    isHotelOnly: item.isHotelOnly === true,
                  }, leisureAuto),
              isHotelOnly: typeof item.isHotelOnly === 'boolean' ? item.isHotelOnly : null,
              sortOrder: index,
            },
          }),
        )
      }
      return { ag, created }
    // A long chart inserts one row at a time, which can outrun Prisma's 5s
    // default before the rollback guarantee is worth anything.
    }, { maxWait: 10_000, timeout: 30_000 })
    agenda = result.ag
    createdItems = result.created
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[agenda POST] item create failed:', msg)
    // Surface a JSON error rather than throwing — an unhandled throw returns an
    // empty body, which the client's res.json() reports as "Unexpected end of
    // JSON input" and hides the real cause. Nothing was saved: the transaction
    // above rolled back, so the previous chart is still intact.
    if (isCustomServiceTypeRejected(msg)) {
      return buildApiError(CUSTOM_SERVICE_TYPE_NOT_READY, 400)
    }
    if (/too long|1406/i.test(msg)) {
      return buildApiError(
        'One of the movement fields is too long for the database. Run the pending agenda_items TEXT migration, then save again.',
        400,
      )
    }
    return buildApiError(`Failed to save movements — nothing was changed: ${msg}`, 500)
  }

  await Promise.all(
    items.map((item: Record<string, unknown>, index: number) => {
      // Leisure and hotel-only days carry no driver — the row above was recreated
      // from scratch, so simply not writing an assignment leaves it unallocated.
      if (item.isLeisure === true || item.isHotelOnly === true) return Promise.resolve()

      const assignment = item.assignment as
        | {
            driverId?: string | null
            vendorId?: string | null
            vendorName?: string | null
            driverName?: string | null
            driverPhone?: string | null
            vehicleType?: string | null
            vehiclePlate?: string | null
            notes?: string | null
            guideId?: string | null
            guideName?: string | null
            guidePhone?: string | null
            tourVendorId?: string | null
            tourVendorName?: string | null
            tourVendorPhone?: string | null
          }
        | null
        | undefined

      if (!assignment) return Promise.resolve()

      // Skip if nothing meaningful is set. A movement with only a guide or only
      // a tour vendor counts — otherwise saving the chart would drop them, since
      // the rows above were recreated from scratch.
      const hasData = assignment.driverId || assignment.vendorId || assignment.vendorName
        || assignment.driverName || assignment.guideName || assignment.tourVendorName
      if (!hasData) return Promise.resolve()

      const agendaItem = createdItems[index]
      if (!agendaItem) return Promise.resolve()

      const data = {
        driverId:     assignment.driverId     || null,
        vendorId:     assignment.vendorId     || null,
        vendorName:   assignment.vendorName   || null,
        driverName:   assignment.driverName   || null,
        driverPhone:  assignment.driverPhone  || null,
        vehicleType:  assignment.vehicleType  || null,
        vehiclePlate: assignment.vehiclePlate || null,
        notes:        assignment.notes        || null,
        driverRate:   (assignment as any).driverRate != null ? Number((assignment as any).driverRate) : null,
        rateCurrency: (assignment as any).rateCurrency || 'USD',
        guideId:         assignment.guideId         || null,
        guideName:       assignment.guideName       || null,
        guidePhone:      assignment.guidePhone      || null,
        tourVendorId:    assignment.tourVendorId    || null,
        tourVendorName:  assignment.tourVendorName  || null,
        tourVendorPhone: assignment.tourVendorPhone || null,
      }

      return prisma.assignment.upsert({
        where: { agendaItemId: agendaItem.id },
        create: { agendaItemId: agendaItem.id, ...data },
        update: data,
      }).catch((err: Error) => {
        console.error('[agenda POST] assignment upsert failed:', err.message, { agendaItemId: agendaItem.id, vendorId: data.vendorId, driverId: data.driverId })
        // Non-fatal: skip assignment rather than failing the whole save
      })
    }),
  )

  // MC Report "Tickets Control" notes are keyed by agenda item id, and every
  // movement above was recreated under a new one — move each note across.
  // The MC Report desk figures (KM, package cost, special request…) are keyed
  // the same way, for every country.
  const movedIds = (items as Record<string, unknown>[])
    .map((item, index): [unknown, string | undefined] => [item.id, createdItems[index]?.id])
    .filter((p): p is [string, string] => typeof p[0] === 'string' && Boolean(p[0]) && Boolean(p[1]))
  if (booking.operationCountry === 'VIETNAM') {
    await carryTicketsControl(booking.bookingRef, movedIds)
    // VN services (transport / restaurant / hotel / cruise / tickets) follow
    // their movement to its new id. Non-fatal: the read re-attaches by date.
    await carryVnServices(booking.bookingRef, movedIds)
  }
  // Tickets follow their movement to its new id (MC Report "Tickets" column).
  await carryTicketDays(ticketDaysBefore, movedIds)
  await carryMcDetails(booking.bookingRef, movedIds)
  await carryMcDone(booking.bookingRef, movedIds)
  await carryMcSupplier(booking.bookingRef, movedIds)
  // Trans-Reconsultation lines point at movements the same way.
  await carryTransRecon(booking.bookingRef, movedIds)
  // MC Excel Feed rows are tied to movements by id — record where each went so
  // the desk's typing on the Excel row follows it. Non-fatal by design.
  await carryMcExcelFeed(booking.bookingRef, movedIds)
  // Movement WhatsApp history is tagged by agenda item id too — move it across
  // so the chart's "sent" badges and the duplicate guard survive a Save.
  try {
    await carryMovementWhatsApp(booking.bookingRef, movedIds)
  } catch (err) {
    console.error('[agenda POST] carrying movement WhatsApp history failed (non-fatal):', err)
  }

  // Vietnam includes — rewritten only when the chart sent them. A regenerated
  // chart (AI / upload) arrives without the key, and its includes are left
  // alone to re-attach by date and activity on the next read instead of being
  // wiped. Separate from the chart transaction on purpose: if the includes
  // tables are missing or the write fails, the chart save above still stands.
  let includesWarning: string | null = null
  const sentIncludes = (items as Record<string, unknown>[]).some(i => Array.isArray(i.includes))
  if (sentIncludes && booking.operationCountry === 'VIETNAM') {
    const res = await saveIncludes(
      booking.bookingRef,
      booking.operationCountry,
      (items as Record<string, unknown>[]).map((item, index) => ({
        id:          createdItems[index]?.id,
        date:        dates[index],
        location:    (item.location as string) ?? null,
        toPoint:     (item.toPoint as string) ?? null,
        serviceType: (item.serviceType as string) ?? null,
        sortOrder:   index,
        includes:    Array.isArray(item.includes) ? item.includes as AgendaInclude[] : [],
      })).filter((i): i is typeof i & { id: string } => Boolean(i.id)),
      { id: session.user.id, name: session.user.name },
      Array.isArray(keepIncludeIds) ? (keepIncludeIds as unknown[]).filter((x): x is string => typeof x === 'string') : [],
    )
    if (!res.ok) {
      includesWarning = res.reason === 'not_installed'
        ? 'Includes were not saved — the includes tables are not set up on this database yet'
        : `Includes were not saved: ${res.error ?? 'unknown error'}`
    }
  }

  // Drivers set on the chart must also show on the Sri Lanka Driver Allocation
  // board, which reads the booking-level allocation row. Non-fatal.
  try {
    // First save of a chart for a file that was allocated before it had one:
    // carry that driver / vendor onto it (only when nobody is on the chart).
    if (!chartBefore || chartBefore.length === 0) await applySlAllocationToNewChart(booking.id)
    await syncSlAllocationFromAgenda(booking.id)
    // A chart where every movement is Hotel Only is a hotel-only file, and the
    // board's vehicle type has to say so — otherwise it keeps reading as pending.
    await syncHotelOnlyFromAgenda(booking.id)
  } catch (syncErr) {
    console.error('[Agenda POST] SL allocation sync failed (non-fatal):', syncErr)
  }

  // ── Driver WhatsApp notifications ──────────────────────────────────────────
  // Sent on Save as well as from the Assign Driver dialog (see PUT). Both paths
  // go through driver-assignment-whatsapp.ts, so a driver is messaged once per
  // distinct allocation, is cancelled when un-assigned/replaced, and receives a
  // single consolidated message when handling several movements on one file.
  if (notifyDrivers !== false) try {
    // Current drivers assigned across the saved chart, keyed by normalised phone,
    // with every movement they cover folded into one entry.
    // The agreed rate is not collected here — it is never sent to the driver.
    const currentDrivers = new Map<string, {
      name: string; vehicleType: string | null; vehiclePlate: string | null
      movements: DriverMovement[]
    }>()

    for (const raw of items as Record<string, unknown>[]) {
      if (raw.isLeisure === true || raw.isHotelOnly === true) continue
      const a = raw.assignment as { driverName?: string | null; driverPhone?: string | null; vehicleType?: string | null; vehiclePlate?: string | null } | null | undefined
      if (!a?.driverPhone || !a?.driverName) continue
      const phone = normalisePhone(a.driverPhone)
      if (!phone) continue
      const existing = currentDrivers.get(phone)
      const mv: DriverMovement = {
        date:        String(raw.date ?? ''),
        location:    String(raw.location ?? ''),
        fromPoint:   (raw.fromPoint as string) ?? null,
        toPoint:     (raw.toPoint as string) ?? null,
        details:     (raw.details as string) ?? null,
        meetingTime: (raw.meetingTime as string) ?? null,
      }
      if (existing) {
        existing.movements.push(mv)
      } else {
        currentDrivers.set(phone, {
          name:         a.driverName,
          vehicleType:  a.vehicleType ?? null,
          vehiclePlate: a.vehiclePlate ?? null,
          movements:    [mv],
        })
      }
    }

    // Last-known state per driver phone, reconstructed from the message log.
    const lastState = await driverBriefState(params.ref)

    // Assigned drivers → send the assignment template. An unchanged allocation
    // is suppressed inside the lib, so re-saving the chart doesn't re-message.
    for (const [phone, d] of Array.from(currentDrivers.entries())) {
      await sendDriverAssignment({
        bookingRef:    params.ref,
        driverName:    d.name,
        driverPhone:   phone,
        paxAdults:     booking.paxAdults,
        paxChildren:   booking.paxChildren,
        leadPassenger: booking.passengers[0]?.name ?? null,
        vehicleType:   d.vehicleType,
        vehiclePlate:  d.vehiclePlate,
        movements:     d.movements,
      })
    }

    // Drivers previously briefed but no longer assigned → send cancellation.
    for (const [phone, prev] of Array.from(lastState.entries())) {
      if (prev.state !== 'briefed' || currentDrivers.has(phone)) continue
      await sendDriverCancellation({ bookingRef: params.ref, driverName: prev.name, driverPhone: phone })
    }
  } catch (waErr) {
    console.error('[Agenda] Driver WhatsApp notification error (non-fatal):', waErr)
  }

  // A page left open saves its own copy, blanks included — so an airport time
  // the late-flight fill wrote while it was open would be lost. Re-run the fill
  // a few seconds after every save: it only ever touches EMPTY times.
  queueAgendaFlightTimeSync(`b:${booking.id}`, 'agenda-save')

  await logAgendaSave(
    params.ref,
    chartBefore,
    (items as Record<string, unknown>[]).map((item, index) => ({
      date: dates[index],
      location: (item.location as string) ?? null,
      fromPoint: (item.fromPoint as string) ?? null,
      toPoint: (item.toPoint as string) ?? null,
      serviceType: normaliseServiceType(item.serviceType) ?? 'OWN_ARRANGEMENT',
      timeFrom: item.timeFrom === undefined ? undefined : normaliseClock(item.timeFrom) ?? null,
      timeTo: item.timeTo === undefined ? undefined : normaliseClock(item.timeTo) ?? null,
      meetingTime: normaliseClock(item.meetingTime) ?? null,
      mealPlan: (item.mealPlan as string) ?? null,
      details: (item.details as string) ?? null,
      assignment: item.isLeisure === true || item.isHotelOnly === true ? null : (item.assignment as Record<string, string | null> | null) ?? null,
    })),
    { id: session.user.id, name: session.user.name || session.user.email || null },
    origin && typeof origin === 'object' && (origin as { kind?: unknown }).kind === 'excel'
      ? { ...(origin as AgendaSaveOrigin), notifyDrivers: notifyDrivers !== false }
      : null,
  )

  return buildApiSuccess({ agenda, items: createdItems, includesWarning }, 'Agenda saved')
}

export async function PUT(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (!hasPermission(role, 'agenda:edit')) {
    return buildApiError('Forbidden', 403)
  }

  const body = await req.json()
  const { itemId, assignment } = body

  if (!itemId) return buildApiError('itemId is required')

  // If assignment provided, upsert it
  if (assignment !== undefined) {
    const agendaItem = await prisma.agendaItem.findUnique({
      where: { id: itemId },
      include: { agenda: { select: { booking: { select: { bookingRef: true, status: true } } } } },
    })
    if (!agendaItem) return buildApiError('Agenda item not found', 404)

    // Who held this movement before the change — needed to decide whether a
    // replaced driver should be told their assignment is off.
    const previous = await prisma.assignment.findUnique({
      where:  { agendaItemId: itemId },
      select: {
        driverName: true, driverPhone: true, vehicleType: true, vehiclePlate: true, guideName: true,
        driverId: true, vendorId: true, vendorName: true, tourVendorId: true, tourVendorName: true,
      },
    })

    // Requested to cancel: removing or keeping the driver is fine, a new one is not.
    const lockStatus = agendaItem.agenda?.booking?.status
    if (assignment !== null && isAssignLocked(lockStatus)
      && introducesNewPartner(assignment as PartnerFields, new Set(partnerKeys(previous)))) {
      return buildApiError(assignLockMessage(lockStatus, agendaItem.agenda?.booking?.bookingRef), 409)
    }

    if (assignment === null) {
      await prisma.assignment.deleteMany({ where: { agendaItemId: itemId } })
    } else {
      // A guide or tour vendor typed by hand — rather than picked from the
      // directory — is saved into the directory here, so the next booking can
      // select them instead of retyping. Non-fatal: a failure to file them away
      // must never block the movement from being assigned.
      let guideId      = assignment.guideId      || null
      let tourVendorId = assignment.tourVendorId || null
      try {
        const partnerCountry = await prisma.booking.findUnique({
          where:  { bookingRef: params.ref },
          select: { operationCountry: true },
        })
        if (!guideId && assignment.guideName?.trim()) {
          guideId = await upsertManualPartner('guide', {
            name:    assignment.guideName,
            phone:   assignment.guidePhone,
            country: partnerCountry?.operationCountry ?? null,
          })
        }
        if (!tourVendorId && assignment.tourVendorName?.trim()) {
          tourVendorId = await upsertManualPartner('tourVendor', {
            name:    assignment.tourVendorName,
            phone:   assignment.tourVendorPhone,
            country: partnerCountry?.operationCountry ?? null,
          })
        }
      } catch (partnerErr) {
        console.error('[Agenda PUT] Saving ad-hoc guide/tour vendor failed (non-fatal):', partnerErr)
      }

      const data = {
        driverId:     assignment.driverId     || null,
        vendorId:     assignment.vendorId     || null,
        vendorName:   assignment.vendorName   || null,
        driverName:   assignment.driverName   || null,
        driverPhone:  assignment.driverPhone  || null,
        vehicleType:  assignment.vehicleType  || null,
        vehiclePlate: assignment.vehiclePlate || null,
        notes:        assignment.notes        || null,
        driverRate:   assignment.driverRate   != null ? Number(assignment.driverRate) : null,
        rateCurrency: assignment.rateCurrency || 'USD',
        guideId,
        guideName:       assignment.guideName?.trim()       || null,
        guidePhone:      assignment.guidePhone?.trim()      || null,
        tourVendorId,
        tourVendorName:  assignment.tourVendorName?.trim()  || null,
        tourVendorPhone: assignment.tourVendorPhone?.trim() || null,
      }
      try {
        await prisma.assignment.upsert({
          where: { agendaItemId: itemId },
          create: { agendaItemId: itemId, ...data },
          update: data,
        })
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error('[agenda PUT] assignment upsert failed:', msg)
        return buildApiError(`Assignment save failed: ${msg}`, 500)
      }
    }

    // Keep the SL Driver Allocation board in step with the chart. Non-fatal.
    try {
      await syncSlAllocationFromAgendaByRef(params.ref)
    } catch (syncErr) {
      console.error('[Agenda PUT] SL allocation sync failed (non-fatal):', syncErr)
    }

    // ── Driver WhatsApp notification ─────────────────────────────────────────
    // Assigning a driver from the dialog messages them straight away with the
    // booking details, via an approved template (a driver who has never written
    // to the ops number is outside WhatsApp's 24h window, where free-form text
    // is silently dropped). Non-fatal: a send failure never blocks the save.
    let whatsapp: DriverSendResult | null = null
    try {
      const newPhone = assignment === null ? '' : normalisePhone(assignment.driverPhone ?? '')
      const oldPhone = normalisePhone(previous?.driverPhone ?? '')

      // Attempted whenever a driver was named, even without a number — the lib
      // reports 'no-phone' back so the toast can say the driver wasn't reached
      // rather than leaving staff to assume the message went out.
      if (assignment !== null && (assignment.driverName || newPhone)) {
        const booking = await prisma.booking.findUnique({
          where:  { bookingRef: params.ref },
          select: {
            paxAdults: true,
            paxChildren: true,
            passengers: { where: { isLead: true }, take: 1, select: { name: true } },
          },
        })
        whatsapp = await sendDriverAssignment({
          bookingRef:    params.ref,
          driverName:    assignment.driverName ?? '',
          driverPhone:   newPhone,
          paxAdults:     booking?.paxAdults ?? 0,
          paxChildren:   booking?.paxChildren ?? 0,
          leadPassenger: booking?.passengers[0]?.name ?? null,
          vehicleType:   assignment.vehicleType  ?? null,
          vehiclePlate:  assignment.vehiclePlate ?? null,
          movements: [{
            date:        agendaItem.date,
            location:    agendaItem.location,
            fromPoint:   agendaItem.fromPoint,
            toPoint:     agendaItem.toPoint,
            details:     agendaItem.details,
            meetingTime: agendaItem.meetingTime,
          }],
        })
      }

      // A driver dropped or replaced on this movement is told only once they
      // hold no other movement on the booking — they may still be driving it.
      if (oldPhone && oldPhone !== newPhone) {
        const remaining = await prisma.assignment.findMany({
          where:  { agendaItem: { agenda: { booking: { bookingRef: params.ref } } } },
          select: { driverPhone: true },
        })
        const stillAssigned = remaining.some(r => normalisePhone(r.driverPhone ?? '') === oldPhone)
        if (!stillAssigned) {
          await sendDriverCancellation({
            bookingRef:  params.ref,
            driverName:  previous?.driverName ?? 'Driver',
            driverPhone: oldPhone,
          })
        }
      }
    } catch (waErr) {
      console.error('[Agenda PUT] Driver WhatsApp notification error (non-fatal):', waErr)
    }

    const updated = await prisma.agendaItem.findUnique({
      where: { id: itemId },
      include: { assignment: { include: ASSIGNMENT_INCLUDE } },
    })
    // The toast reports whether the driver was actually messaged, so staff never
    // assume a notification went out when the template send was skipped/failed.
    const waNote =
      !whatsapp                        ? ''
      : whatsapp.ok                    ? ' — WhatsApp sent to driver'
      : whatsapp.reason === 'duplicate' ? ' — driver already notified of these details'
      : whatsapp.reason === 'disabled'  ? ' — driver WhatsApp is switched off'
      : whatsapp.reason === 'no-phone'  ? ' — no driver phone number, WhatsApp not sent'
      : ' — WhatsApp to driver failed'

    await logAssignment(
      params.ref, agendaItem, previous,
      assignment === null ? null : (assignment as Record<string, string | null>),
      { id: session.user.id, name: session.user.name || session.user.email || null },
      waNote ? waNote.replace(/^ — /, '') : undefined,
    )

    return buildApiSuccess(
      { ...updated, whatsapp },
      `Assignment saved${waNote}`,
    )
  }

  // Marking a movement as a leisure or hotel-only day also releases any driver
  // already allocated to it — a day we do not drive must never hold a vehicle
  // booking. The two are mutually exclusive: a movement carries one reason for
  // having no driver, so setting either clears the other.
  // Same guard as the POST above: a six-digit year typed into the date field
  // is rejected here with a readable message instead of reaching the database.
  let editedDate: Date | undefined
  if (body.date) {
    try {
      editedDate = parseAgendaDate(body.date, -1)
    } catch (err: unknown) {
      return buildApiError(err instanceof Error ? err.message : 'Invalid date', 400)
    }
  }

  // No Driver Needed (the ground team does not drive it) is stored as BOTH
  // flags on — see resolveNoDriverNeeded in driver-requirement.ts. Turning it
  // off clears both.
  if (typeof body.noDriverNeeded === 'boolean') {
    body.isLeisure   = body.noDriverNeeded
    body.isHotelOnly = body.noDriverNeeded
  }
  const bothMarks = body.isLeisure === true && body.isHotelOnly === true

  // Agenda Confirmed seal: movement content is locked (allocation above is not).
  {
    const owner = await prisma.agendaItem.findUnique({
      where: { id: itemId },
      select: { agenda: { select: { booking: { select: { bookingRef: true } } } } },
    })
    const seal = await agendaSealFor(owner?.agenda.booking.bookingRef)
    if (seal) {
      return NextResponse.json({
        success: false, code: 'AGENDA_CONFIRMED', seal: { by: seal.by, at: seal.at },
        error: sealMessage(seal),
      }, { status: 423 })
    }
  }

  const markedNoDriver = body.isLeisure === true || body.isHotelOnly === true
  if (markedNoDriver) {
    await prisma.assignment.deleteMany({ where: { agendaItemId: itemId } })
  }

  const editedServiceType = normaliseServiceType(body.serviceType)
  const itemBefore = await prisma.agendaItem.findUnique({
    where: { id: itemId },
    select: { date: true, location: true, fromPoint: true, toPoint: true, details: true, mealPlan: true, meetingTime: true, serviceType: true, isLeisure: true, isHotelOnly: true },
  }).catch(() => null)

  const updated = await prisma.agendaItem.update({
    where: { id: itemId },
    data: {
      ...(body.isLeisure   !== undefined && { isLeisure:   body.isLeisure }),
      ...(body.isHotelOnly !== undefined && { isHotelOnly: body.isHotelOnly }),
      ...(!bothMarks && body.isLeisure   === true && { isHotelOnly: false }),
      ...(!bothMarks && body.isHotelOnly === true && { isLeisure:   false }),
      ...(editedDate && { date: editedDate }),
      ...(body.location !== undefined && { location: body.location }),
      ...(body.fromPoint !== undefined && { fromPoint: body.fromPoint }),
      ...(body.toPoint !== undefined && { toPoint: body.toPoint }),
      ...(body.details !== undefined && { details: body.details }),
      ...(body.mealPlan !== undefined && { mealPlan: body.mealPlan }),
      ...(body.meetingTime !== undefined && { meetingTime: normaliseClock(body.meetingTime) ?? null }),
      ...(editedServiceType && { serviceType: editedServiceType }),
    },
    include: { assignment: { include: ASSIGNMENT_INCLUDE } },
  }).catch((err: unknown) => {
    if (isCustomServiceTypeRejected(err instanceof Error ? err.message : String(err))) return null
    throw err
  })
  if (!updated) return buildApiError(CUSTOM_SERVICE_TYPE_NOT_READY, 400)

  if (itemBefore) {
    await logMovementEdit(params.ref, itemBefore as unknown as Record<string, unknown>,
      updated as unknown as Record<string, unknown>,
      { id: session.user.id, name: session.user.name || session.user.email || null })
  }

  // A Hotel Only change on one movement can complete (or reopen) the whole file
  // on the Sri Lanka Driver Allocation board. Non-fatal.
  if (body.isHotelOnly !== undefined) {
    try {
      await syncHotelOnlyFromAgendaByRef(params.ref)
    } catch (syncErr) {
      console.error('[Agenda PUT] Hotel Only sync failed (non-fatal):', syncErr)
    }
  }

  return buildApiSuccess(updated, 'Agenda item updated')
}
