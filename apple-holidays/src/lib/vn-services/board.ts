/**
 * VN Suppliers desk — every VN service across bookings in a date window, with
 * where it stands: needs a supplier, to request, waiting, confirmed, or
 * declined → reassign. Read-only. Server only.
 */
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isMissingTable, toService } from './server'
import type { AiVerdict, PartResponse, VnService } from './shared'

export type BoardLane = 'NEED_SUPPLIER' | 'TO_REQUEST' | 'WAITING' | 'CONFIRMED' | 'DECLINED'

export interface BoardRow extends VnService {
  lane: BoardLane
  booking: { status: string; leadName: string | null; agent: string | null } | null
  request: {
    id: string; status: string; sentAt: string; sentByName: string | null; openedAt: string | null
    answer: PartResponse | null; aiVerdict: AiVerdict | null; notifiedAt: string | null
  } | null
  /** AI read a reply but did not apply it (question / unclear / not confident). */
  aiNeedsLook: boolean
}

export interface BoardData {
  installed: boolean
  from: string
  to: string
  rows: BoardRow[]
  counts: Record<BoardLane, number> & { total: number; bookings: number; aiNeedsLook: number; openedNotAnswered: number }
}

const asIds = (v: Prisma.JsonValue): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export async function loadBoard(opts: { from: string; to: string; q?: string }): Promise<BoardData> {
  const empty: BoardData = {
    installed: true, from: opts.from, to: opts.to, rows: [],
    counts: { NEED_SUPPLIER: 0, TO_REQUEST: 0, WAITING: 0, CONFIRMED: 0, DECLINED: 0, total: 0, bookings: 0, aiNeedsLook: 0, openedNotAnswered: 0 },
  }
  const q = opts.q?.trim()
  let services
  try {
    services = await prisma.agendaItemService.findMany({
      where: {
        status: { not: 'CANCELLED' },
        serviceDate: { gte: new Date(`${opts.from}T00:00:00Z`), lte: new Date(`${opts.to}T23:59:59Z`) },
        ...(q ? { OR: [{ bookingRef: { contains: q } }, { title: { contains: q } }, { providerName: { contains: q } }] } : {}),
      },
      orderBy: [{ serviceDate: 'asc' }, { timeFrom: 'asc' }],
      take: 1500,
    })
  } catch (err) {
    if (isMissingTable(err)) return { ...empty, installed: false }
    throw err
  }
  if (!services.length) return empty

  const refs = Array.from(new Set(services.map(s => s.bookingRef)))
  const [bookings, requests] = await Promise.all([
    prisma.booking.findMany({
      where: { bookingRef: { in: refs } },
      select: { bookingRef: true, status: true, agent: true, passengers: { where: { isLead: true }, select: { name: true }, take: 1 } },
    }),
    prisma.agendaServiceRequest.findMany({
      where: { bookingRef: { in: refs }, status: { not: 'FAILED' } },
      orderBy: { sentAt: 'desc' },
      select: { id: true, bookingRef: true, providerName: true, serviceIds: true, status: true, sentAt: true, sentByName: true, openedAt: true, responses: true, aiVerdict: true, notifiedAt: true },
    }).catch(err => { if (isMissingTable(err)) return []; throw err }),
  ])
  const bookingBy = new Map(bookings.map(b => [b.bookingRef, { status: String(b.status), leadName: b.passengers[0]?.name ?? null, agent: b.agent ?? null }]))
  const latestFor = new Map<string, (typeof requests)[number]>()
  for (const r of requests) for (const id of asIds(r.serviceIds)) if (!latestFor.has(id)) latestFor.set(id, r)

  const counts = { ...empty.counts }
  const rows: BoardRow[] = services.map(row => {
    const s = toService(row)
    const r = latestFor.get(s.id)
    const sameSupplier = !!r && !!s.providerName && r.providerName.toLowerCase() === s.providerName.toLowerCase()
    const responses = (r?.responses && typeof r.responses === 'object' && !Array.isArray(r.responses) ? r.responses : {}) as unknown as Record<string, PartResponse>
    const answer = r && sameSupplier ? responses[s.id] ?? null : null
    const verdict = r && sameSupplier && r.aiVerdict && typeof r.aiVerdict === 'object' ? r.aiVerdict as unknown as AiVerdict : null

    let lane: BoardLane
    if (s.status === 'CONFIRMED') lane = 'CONFIRMED'
    else if (answer?.answer === 'DECLINED') lane = 'DECLINED'
    else if (!s.providerName) lane = 'NEED_SUPPLIER'
    else if (s.status === 'REQUESTED') lane = 'WAITING'
    else lane = 'TO_REQUEST'

    const aiNeedsLook = lane === 'WAITING' && !!verdict && !verdict.applied
    counts[lane]++
    if (aiNeedsLook) counts.aiNeedsLook++
    if (lane === 'WAITING' && r?.openedAt && !answer) counts.openedNotAnswered++
    return {
      ...s,
      lane,
      booking: bookingBy.get(s.bookingRef) ?? null,
      request: r && sameSupplier ? {
        id: r.id, status: r.status, sentAt: r.sentAt.toISOString(), sentByName: r.sentByName,
        openedAt: r.openedAt?.toISOString() ?? null, answer, aiVerdict: verdict, notifiedAt: r.notifiedAt?.toISOString() ?? null,
      } : null,
      aiNeedsLook,
    }
  })
  counts.total = rows.length
  counts.bookings = refs.length
  return { installed: true, from: opts.from, to: opts.to, rows, counts }
}
