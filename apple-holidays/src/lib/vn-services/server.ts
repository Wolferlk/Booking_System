/**
 * Vietnam agenda services — reads and writes. Server only.
 *
 * The movement chart is deleted and recreated on every save, so a service is
 * stored against the booking with a snapshot of its movement and re-attached on
 * read (same rule as the includes, see lib/vn-includes/includes.ts):
 *
 *   1. to the row it is saved against, while that row still exists;
 *   2. else to the movement on the same date with the same activity;
 *   3. else to the only movement of the same service type on that date;
 *   4. else to the only movement on that date.
 *
 * What none of those place comes back as `unplaced`, so the chart shows it and
 * the operator moves or removes it — a booked supplier is never silently lost.
 *
 * Every write is scoped by `bookingRef` AND `id`: one request can only ever
 * change one booking's rows. Nothing here touches tickets, P&L, Accounts or any
 * automation, and nothing is sent to a supplier.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isMissingTable } from '@/lib/vn-includes/includes'
import { searchForm } from '@/lib/vn-includes/shared'
import {
  KIND_CONFIG, STATUS_CONFIG, isServiceKind, isServiceStatus,
  type ProviderSuggestion, type ServiceInput, type ServiceKind, type ServiceMeta, type ServiceStatus,
  type UnplacedService, type VnService,
} from './shared'

export { isMissingTable }

export interface ChartItemRef {
  id: string
  date: Date | string
  location?: string | null
  toPoint?: string | null
  serviceType?: string | null
  sortOrder?: number | null
}

type Row = Prisma.AgendaItemServiceGetPayload<Record<string, never>>

const day = (d: Date | string | null | undefined) =>
  d === null || d === undefined ? '' : (typeof d === 'string' ? d : d.toISOString()).slice(0, 10)
const activityKey = (s: string | null | undefined) => searchForm(String(s ?? ''))
const asDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`)

export function toService(r: Row): VnService {
  const meta = (r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta) ? r.meta : {}) as ServiceMeta
  return {
    id: r.id,
    bookingRef: r.bookingRef,
    agendaItemId: r.agendaItemId,
    kind: isServiceKind(r.kind) ? r.kind : 'TRANSPORT',
    status: isServiceStatus(r.status) ? r.status : 'PLANNED',
    title: r.title,
    providerName: r.providerName,
    contactName: r.contactName,
    contactPhone: r.contactPhone,
    contactEmail: r.contactEmail,
    serviceDate: day(r.serviceDate),
    endDate: r.endDate ? day(r.endDate) : null,
    timeFrom: r.timeFrom,
    timeTo: r.timeTo,
    adults: r.adults,
    children: r.children,
    quantity: r.quantity,
    meta,
    confirmationRef: r.confirmationRef,
    costAmount: r.costAmount === null ? null : Number(r.costAmount),
    currency: r.currency,
    notes: r.notes,
    position: r.position,
    requestedAt: r.requestedAt?.toISOString() ?? null,
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    createdByName: r.createdByName,
    updatedByName: r.updatedByName,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}

/** Where a stored service belongs on the current chart, or null. */
function placeOn(r: Pick<Row, 'agendaItemId' | 'itemDate' | 'itemActivity' | 'itemServiceType'>, items: ChartItemRef[], ids: Set<string>): string | null {
  if (r.agendaItemId && ids.has(r.agendaItemId)) return r.agendaItemId
  const date = day(r.itemDate)
  const sameDay = items.filter(i => day(i.date) === date)
  if (!sameDay.length) return null
  const want = activityKey(r.itemActivity)
  const byActivity = want ? sameDay.find(i => activityKey(i.toPoint) === want) : undefined
  if (byActivity) return byActivity.id
  const sameType = sameDay.filter(i => i.serviceType && i.serviceType === r.itemServiceType)
  if (sameType.length === 1) return sameType[0].id
  return sameDay.length === 1 ? sameDay[0].id : null
}

export async function loadServices(bookingRef: string, items: ChartItemRef[]): Promise<{
  byItem: Record<string, VnService[]>
  unplaced: UnplacedService[]
  installed: boolean
}> {
  let rows: Row[]
  try {
    rows = await prisma.agendaItemService.findMany({
      where: { bookingRef },
      orderBy: [{ itemDate: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }],
      take: 1000,
    })
  } catch (err) {
    if (isMissingTable(err)) return { byItem: {}, unplaced: [], installed: false }
    throw err
  }
  const ids = new Set(items.map(i => i.id))
  const byItem: Record<string, VnService[]> = {}
  const unplaced: UnplacedService[] = []
  for (const r of rows) {
    const target = placeOn(r, items, ids)
    const s = toService(r)
    if (target) (byItem[target] ??= []).push({ ...s, agendaItemId: target })
    else unplaced.push({ ...s, itemDate: day(r.itemDate), itemActivity: r.itemActivity })
  }
  return { byItem, unplaced, installed: true }
}

/**
 * The services of many bookings at once, keyed by the movement each sits on —
 * for the MC Report's VN Services column. Read-only. Unplaced services (no
 * movement on their day any more) are left out: the agenda's board lists them.
 */
export async function loadServicesForRefs(refs: string[]): Promise<{ installed: boolean; byItem: Record<string, VnService[]> }> {
  const wanted = Array.from(new Set(refs.map(r => r.trim()).filter(Boolean)))
  if (!wanted.length) return { installed: true, byItem: {} }
  let rows: Row[]
  try {
    rows = await prisma.agendaItemService.findMany({
      where: { bookingRef: { in: wanted } },
      orderBy: [{ itemDate: 'asc' }, { position: 'asc' }, { createdAt: 'asc' }],
      take: 5000,
    })
  } catch (err) {
    if (isMissingTable(err)) return { installed: false, byItem: {} }
    throw err
  }
  if (!rows.length) return { installed: true, byItem: {} }

  const withServices = Array.from(new Set(rows.map(r => r.bookingRef)))
  const items = await prisma.agendaItem.findMany({
    where: { agenda: { booking: { bookingRef: { in: withServices } } } },
    select: {
      id: true, date: true, location: true, toPoint: true, serviceType: true, sortOrder: true,
      agenda: { select: { booking: { select: { bookingRef: true } } } },
    },
    orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
  })
  const itemsByRef = new Map<string, ChartItemRef[]>()
  for (const i of items) {
    const ref = i.agenda?.booking?.bookingRef
    if (!ref) continue
    const list = itemsByRef.get(ref) ?? []
    list.push({ id: i.id, date: i.date, location: i.location, toPoint: i.toPoint, serviceType: i.serviceType, sortOrder: i.sortOrder })
    itemsByRef.set(ref, list)
  }
  const idsByRef = new Map<string, Set<string>>()
  itemsByRef.forEach((list, ref) => idsByRef.set(ref, new Set(list.map(i => i.id))))

  const byItem: Record<string, VnService[]> = {}
  for (const r of rows) {
    const list = itemsByRef.get(r.bookingRef) ?? []
    const target = placeOn(r, list, idsByRef.get(r.bookingRef) ?? new Set())
    if (target) (byItem[target] ??= []).push({ ...toService(r), agendaItemId: target })
  }
  return { installed: true, byItem }
}

export interface MovementSnapshot {
  id: string
  date: Date
  location: string | null
  toPoint: string | null
  serviceType: string | null
}

/** The movement a service is attached to, read from the database (never trusted from the client). */
export async function findMovement(bookingRef: string, agendaItemId: string): Promise<MovementSnapshot | null> {
  const item = await prisma.agendaItem.findFirst({
    where: { id: agendaItemId, agenda: { booking: { bookingRef } } },
    select: { id: true, date: true, location: true, toPoint: true, serviceType: true },
  })
  return item ?? null
}

type Actor = { id?: string | null; name?: string | null }

function stampsFor(status: ServiceStatus, prev?: { requestedAt: Date | null; confirmedAt: Date | null } | null) {
  const now = new Date()
  return {
    requestedAt: status === 'REQUESTED' || status === 'CONFIRMED' ? (prev?.requestedAt ?? now) : (prev?.requestedAt ?? null),
    confirmedAt: status === 'CONFIRMED' ? (prev?.confirmedAt ?? now) : null,
  }
}

function dataFrom(v: ServiceInput) {
  return {
    kind: v.kind,
    status: v.status ?? 'PLANNED',
    title: v.title,
    providerName: v.providerName ?? null,
    contactName: v.contactName ?? null,
    contactPhone: v.contactPhone ?? null,
    contactEmail: v.contactEmail ?? null,
    serviceDate: asDate(v.serviceDate),
    endDate: v.endDate ? asDate(v.endDate) : null,
    timeFrom: v.timeFrom ?? null,
    timeTo: v.timeTo ?? null,
    adults: v.adults ?? null,
    children: v.children ?? null,
    quantity: v.quantity ?? 1,
    meta: (v.meta ?? {}) as Prisma.InputJsonValue,
    confirmationRef: v.confirmationRef ?? null,
    costAmount: v.costAmount ?? null,
    currency: v.currency ?? 'VND',
    notes: v.notes ?? null,
  }
}

function snapshotOf(m: MovementSnapshot) {
  return {
    agendaItemId: m.id,
    itemDate: asDate(day(m.date)),
    itemServiceType: m.serviceType ? m.serviceType.slice(0, 64) : null,
    itemLocation: m.location ? m.location.slice(0, 191) : null,
    itemActivity: m.toPoint ?? null,
  }
}

/** Add one or several services (several tickets at once) to a movement, in one transaction. */
export async function createServices(bookingRef: string, movement: MovementSnapshot, inputs: ServiceInput[], actor: Actor): Promise<VnService[]> {
  const last = await prisma.agendaItemService.findFirst({
    where: { bookingRef, agendaItemId: movement.id },
    orderBy: { position: 'desc' },
    select: { position: true },
  })
  let position = (last?.position ?? -1) + 1
  const created = await prisma.$transaction(inputs.map(v => {
    const status = v.status ?? 'PLANNED'
    return prisma.agendaItemService.create({
      data: {
        bookingRef,
        ...snapshotOf(movement),
        ...dataFrom(v),
        ...stampsFor(status),
        position: position++,
        createdById: actor.id ?? null,
        createdByName: actor.name ?? null,
        updatedById: actor.id ?? null,
        updatedByName: actor.name ?? null,
      },
    })
  }))
  return created.map(toService)
}

export async function getService(bookingRef: string, id: string): Promise<Row | null> {
  return prisma.agendaItemService.findFirst({ where: { id, bookingRef } })
}

/** Replace a service's fields (full edit from the editor). */
export async function updateService(bookingRef: string, id: string, v: ServiceInput, actor: Actor): Promise<VnService | null> {
  const prev = await getService(bookingRef, id)
  if (!prev) return null
  const status = v.status ?? (isServiceStatus(prev.status) ? prev.status : 'PLANNED')
  const row = await prisma.agendaItemService.update({
    where: { id: prev.id },
    data: {
      ...dataFrom({ ...v, status }),
      ...stampsFor(status, prev),
      updatedById: actor.id ?? null,
      updatedByName: actor.name ?? null,
    },
  })
  return toService(row)
}

/** Just the status (and optionally the supplier's confirmation number) — the one-click pipeline. */
export async function setServiceStatus(bookingRef: string, id: string, status: ServiceStatus, confirmationRef: string | null | undefined, actor: Actor): Promise<{ before: ServiceStatus; after: VnService } | null> {
  const prev = await getService(bookingRef, id)
  if (!prev) return null
  const row = await prisma.agendaItemService.update({
    where: { id: prev.id },
    data: {
      status,
      ...stampsFor(status, prev),
      ...(confirmationRef !== undefined ? { confirmationRef: confirmationRef ? confirmationRef.slice(0, 191) : null } : {}),
      updatedById: actor.id ?? null,
      updatedByName: actor.name ?? null,
    },
  })
  return { before: isServiceStatus(prev.status) ? prev.status : 'PLANNED', after: toService(row) }
}

/** Move a service onto another movement of the same booking (used for unplaced ones too). */
export async function moveService(bookingRef: string, id: string, movement: MovementSnapshot, actor: Actor): Promise<VnService | null> {
  const prev = await getService(bookingRef, id)
  if (!prev) return null
  const row = await prisma.agendaItemService.update({
    where: { id: prev.id },
    data: { ...snapshotOf(movement), updatedById: actor.id ?? null, updatedByName: actor.name ?? null },
  })
  return toService(row)
}

/** Delete one service of this booking. Returns the row that was removed (for the log). */
export async function deleteService(bookingRef: string, id: string): Promise<Row | null> {
  const prev = await getService(bookingRef, id)
  if (!prev) return null
  // deleteMany with both keys: can never touch another booking's row.
  const res = await prisma.agendaItemService.deleteMany({ where: { id: prev.id, bookingRef } })
  return res.count === 1 ? prev : null
}

/**
 * A chart save recreated every movement under a new id — move each service
 * across. Non-fatal by design: the read re-attaches by date + activity anyway.
 */
export async function carryServices(bookingRef: string, pairs: [string, string][]): Promise<void> {
  if (!pairs.length) return
  try {
    const existing = await prisma.agendaItemService.findMany({
      where: { bookingRef, agendaItemId: { in: pairs.map(([oldId]) => oldId) } },
      select: { agendaItemId: true },
      distinct: ['agendaItemId'],
    })
    if (!existing.length) return
    const newIdFor = new Map(pairs)
    await prisma.$transaction(existing
      .filter(e => e.agendaItemId && newIdFor.has(e.agendaItemId))
      .map(({ agendaItemId }) => prisma.agendaItemService.updateMany({
        where: { bookingRef, agendaItemId: agendaItemId! },
        data: { agendaItemId: newIdFor.get(agendaItemId!)! },
      })))
  } catch (err) {
    if (!isMissingTable(err)) console.error('[vn-services] carry-over failed (non-fatal):', err)
  }
}

/**
 * Suppliers the editor offers: the ones this desk has used before for that kind
 * (most used first), then the partner directory — vehicle vendors for
 * transport, tour vendors for the rest. Read-only, capped, Vietnam only.
 */
export async function providerSuggestions(kind: ServiceKind | null, q = ''): Promise<ProviderSuggestion[]> {
  const out: ProviderSuggestion[] = []
  const seen = new Set<string>()
  const push = (s: ProviderSuggestion) => {
    const key = `${s.kind}|${searchForm(s.name)}`
    if (!s.name.trim() || seen.has(key)) return
    seen.add(key)
    out.push(s)
  }
  const like = q.trim() ? { contains: q.trim().slice(0, 60) } : undefined

  // 1. The VN Suppliers directory (synced from the desk's workbook).
  try {
    const dir = await prisma.vnSupplier.findMany({
      where: { isActive: true, ...(kind ? { kind } : {}), ...(like ? { name: like } : {}) },
      orderBy: { name: 'asc' },
      take: 300,
    })
    for (const d of dir) {
      if (!isServiceKind(d.kind)) continue
      push({
        kind: d.kind, name: d.name, contactName: d.contactName, phone: d.whatsapp || d.phone, email: d.email,
        uses: 0, lastUsed: null, source: 'directory', supplierId: d.id, city: d.city,
      })
    }
  } catch (err) {
    if (!isMissingTable(err)) console.warn('[vn-services] supplier directory failed (non-fatal):', err)
  }

  try {
    const history = await prisma.agendaItemService.groupBy({
      by: ['kind', 'providerName', 'contactName', 'contactPhone', 'contactEmail'],
      where: { providerName: like ? like : { not: null }, ...(kind ? { kind } : {}) },
      _count: { _all: true },
      _max: { updatedAt: true },
      orderBy: { _count: { id: 'desc' } },
      take: 40,
    })
    for (const h of history) {
      if (!h.providerName || !isServiceKind(h.kind)) continue
      push({
        kind: h.kind, name: h.providerName, contactName: h.contactName, phone: h.contactPhone, email: h.contactEmail,
        uses: h._count._all, lastUsed: h._max.updatedAt?.toISOString() ?? null, source: 'history',
      })
    }
  } catch (err) {
    if (!isMissingTable(err)) console.warn('[vn-services] provider history failed (non-fatal):', err)
  }

  try {
    if (!kind || kind === 'TRANSPORT') {
      const vendors = await prisma.vehicleVendor.findMany({
        where: { isActive: true, country: 'VIETNAM', ...(like ? { name: like } : {}) },
        select: { name: true, phone: true, email: true, whatsappPhone: true },
        orderBy: { name: 'asc' },
        take: 60,
      })
      for (const v of vendors) push({ kind: 'TRANSPORT', name: v.name, contactName: null, phone: v.whatsappPhone || v.phone, email: v.email, uses: 0, lastUsed: null, source: 'vehicle_vendor' })
    }
    if (!kind || kind !== 'TRANSPORT') {
      const vendors = await prisma.tourVendor.findMany({
        where: { isActive: true, country: 'VIETNAM', ...(like ? { name: like } : {}) },
        select: { name: true, phone: true, email: true, whatsappPhone: true },
        orderBy: { name: 'asc' },
        take: 60,
      })
      for (const v of vendors) push({ kind: kind ?? 'ANY', name: v.name, contactName: null, phone: v.whatsappPhone || v.phone, email: v.email, uses: 0, lastUsed: null, source: 'tour_vendor' })
    }
  } catch (err) {
    console.warn('[vn-services] partner directory failed (non-fatal):', err)
  }
  return out.slice(0, 400)
}

/** One line for the booking log — "Day Cruise · Cozy Bay (Cozy Travel) — Requested". */
export function serviceLogLine(s: { kind: string; title: string; providerName?: string | null; status?: string | null }): string {
  const k = isServiceKind(s.kind) ? KIND_CONFIG[s.kind].label : s.kind
  const st = isServiceStatus(s.status) ? ` — ${STATUS_CONFIG[s.status].label}` : ''
  return `${k} · ${s.title}${s.providerName ? ` (${s.providerName})` : ''}${st}`.slice(0, 400)
}
