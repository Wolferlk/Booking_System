/**
 * Settings → Leisure Days: auto-mark free / at-leisure movements.
 *
 * A chart row titled "Day at leisure at the Hotel!" needs no driver. Before
 * this, only the AI generator flagged such rows, and only when the model also
 * typed them Own Arrangement. Rows built any other way (email automation, the
 * booking save, OPS AI, a version restore, a row typed by hand) were left
 * unmarked, so they sat in the driver count as "pending".
 *
 * One switch in `system_settings` (`agenda_leisure_auto`, default ON):
 *  • ON  — every path that creates movements decides `isLeisure` with the
 *          broad rule (lib/leisure-day.ts `matchLeisureDay`), and the movement
 *          chart editor marks a row the moment its text becomes a free day.
 *  • OFF — the old behaviour: only the generator's classic rule, nothing else.
 *
 * An operator's explicit toggle always wins: a row saved as `isLeisure=false`
 * is never flipped by a save. Existing charts are only changed by the
 * "Mark existing charts" backfill below — previewed, row by row, by an admin.
 */
import { prisma } from '@/lib/prisma'
import { sealedRefSet } from '@/lib/agenda-confirm'
import { matchLeisureDay, type LeisureCandidate } from '@/lib/leisure-day'
import { logBookingEvent } from '@/lib/booking-logs'
import { movementLabel } from '@/lib/booking-logs-agenda'

export const LEISURE_AUTO_KEY = 'agenda_leisure_auto'

export interface LeisureAutoSettings {
  enabled: boolean
  updatedAt: string | null
  updatedBy: string | null
}

const DEFAULTS: LeisureAutoSettings = { enabled: true, updatedAt: null, updatedBy: null }

let cache: { at: number; value: LeisureAutoSettings } | null = null
const CACHE_MS = 30_000

export async function getLeisureAutoSettings(fresh = false): Promise<LeisureAutoSettings> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value
  let value = DEFAULTS
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: LEISURE_AUTO_KEY } })
    if (row?.value) {
      const raw = JSON.parse(row.value) as Partial<LeisureAutoSettings>
      value = {
        enabled: raw.enabled !== false,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
        updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
      }
    }
  } catch { /* unreadable → defaults (ON) */ }
  cache = { at: Date.now(), value }
  return value
}

/** After a write made elsewhere (Agenda Settings). */
export const clearLeisureAutoCache = () => { cache = null }

export async function leisureAutoEnabled(): Promise<boolean> {
  return (await getLeisureAutoSettings()).enabled
}

export async function saveLeisureAutoSettings(enabled: boolean, by: string): Promise<LeisureAutoSettings> {
  const value: LeisureAutoSettings = { enabled, updatedAt: new Date().toISOString(), updatedBy: by }
  await prisma.systemSetting.upsert({
    where: { key: LEISURE_AUTO_KEY },
    create: { key: LEISURE_AUTO_KEY, value: JSON.stringify(value) },
    update: { value: JSON.stringify(value) },
  })
  cache = { at: Date.now(), value }
  return value
}

/**
 * `isLeisure` for a movement being created by a path that has no opinion of
 * its own. Auto-mark OFF → `null` (unchanged: "never decided", the read-time
 * fallback still applies). ON → the broad rule's verdict, written explicitly.
 */
export function autoLeisureFlag(
  item: LeisureCandidate & { isHotelOnly?: boolean | null },
  enabled: boolean,
): boolean | null {
  if (!enabled) return null
  if (item.isHotelOnly === true) return false
  return matchLeisureDay(item, { broad: true }).leisure
}

// ── Backfill: mark existing charts ──────────────────────────────────────────

/** Bookings in these states are not worked any more — their charts are left alone. */
const DEAD_STATUSES = ['CANCELLED', 'PENDING_CANCELLATION'] as const

/** Cheap SQL pre-filter: a row can only read as leisure if one of these appears. */
const HINTS = ['leisure', 'free day', 'free time', 'free and easy', 'day free', 'own arrangement', 'relax', 'rest day', 'no activit', 'nothing']

/** Service types that are always a real service — not worth reading. */
const SKIP_TYPES = ['SIC_TOUR', 'PVT_TOUR', 'PVT_TRANSFER_TICKET', 'PVT_TRANSFER_SPA', 'INTERNAL_TOUR', 'MEAL_COUPON', 'PVT_TRANSFER_SIC_TOUR', 'PVT_TRANSFER_MEAL', 'FLIGHT']

const MAX_SCAN = 3000

export interface LeisureCandidateRow {
  id: string
  bookingRef: string
  bookingStatus: string
  country: string | null
  date: string
  location: string
  fromPoint: string | null
  toPoint: string | null
  serviceType: string
  phrase: string | null
  via: string | null
  /** null = never decided, false = saved unmarked (by the generator or a person). */
  isLeisure: boolean | null
  /** A driver / vendor / guide is on it — never marked here (that would release them). */
  assigned: string | null
  /** Someone switched the leisure mark off on this movement before. */
  unmarkedBy: string | null
}

export interface LeisureScan {
  from: string
  to: string | null
  scanned: number
  truncated: boolean
  rows: LeisureCandidateRow[]
  markable: number
  assigned: number
  unmarkedBefore: number
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)

/**
 * Find movements dated in [from, to] that read as a free day but are not
 * marked. Read-only.
 */
export async function scanLeisureCandidates(from: string, to: string | null): Promise<LeisureScan> {
  const fromD = new Date(`${from}T00:00:00.000Z`)
  const toD = to ? new Date(`${to}T23:59:59.999Z`) : null
  if (Number.isNaN(fromD.getTime()) || (toD && Number.isNaN(toD.getTime()))) throw new Error('Invalid date range')

  const raw = await prisma.agendaItem.findMany({
    where: {
      date: { gte: fromD, ...(toD && { lte: toD }) },
      AND: [
        { OR: [{ isLeisure: null }, { isLeisure: false }] },
        { OR: [{ isHotelOnly: null }, { isHotelOnly: false }] },
        { OR: HINTS.flatMap(h => [{ toPoint: { contains: h } }, { location: { contains: h } }, { details: { contains: h } }]) },
      ],
      serviceType: { notIn: SKIP_TYPES },
      agenda: { booking: { status: { notIn: DEAD_STATUSES as unknown as never[] } } },
    },
    orderBy: [{ date: 'asc' }],
    take: MAX_SCAN + 1,
    select: {
      id: true, date: true, location: true, fromPoint: true, toPoint: true, details: true,
      serviceType: true, isLeisure: true,
      assignment: { select: { driverName: true, vendorName: true, guideName: true, tourVendorName: true } },
      agenda: { select: { booking: { select: { bookingRef: true, status: true, operationCountry: true } } } },
    },
  })
  const truncated = raw.length > MAX_SCAN
  const list = raw.slice(0, MAX_SCAN)

  const hits = list.flatMap(r => {
    const m = matchLeisureDay(r, { broad: true })
    if (!m.leisure) return []
    const a = r.assignment
    const assigned = a ? [a.driverName, a.vendorName, a.guideName, a.tourVendorName].filter(Boolean).join(', ') || 'allocated' : null
    return [{
      id: r.id,
      bookingRef: r.agenda.booking.bookingRef,
      bookingStatus: String(r.agenda.booking.status),
      country: r.agenda.booking.operationCountry ? String(r.agenda.booking.operationCountry) : null,
      date: ymd(r.date),
      location: r.location,
      fromPoint: r.fromPoint,
      toPoint: r.toPoint,
      serviceType: String(r.serviceType),
      phrase: m.phrase,
      via: m.via,
      isLeisure: r.isLeisure,
      assigned,
      unmarkedBy: null as string | null,
    }]
  })

  // Who switched the mark off before? Movement edits are logged with the
  // movement's label ("16 Dec · Paracel Beach Hotel → Day at leisure…") and a
  // "Leisure" change to false. Row ids change on every chart save, so the label
  // is the stable key.
  const refs = Array.from(new Set(hits.map(h => h.bookingRef)))
  if (refs.length) {
    try {
      const logs = await prisma.bookingEventLog.findMany({
        where: { bookingRef: { in: refs }, section: 'agenda', action: 'updated', summary: { startsWith: 'Movement edited' } },
        select: { bookingRef: true, summary: true, changes: true, actorName: true },
        orderBy: { createdAt: 'desc' },
        take: 5000,
      })
      const off = new Map<string, string>()
      for (const l of logs) {
        const ch = Array.isArray(l.changes) ? l.changes as { field?: string; to?: string | null }[] : []
        if (!ch.some(c => c.field === 'Leisure' && String(c.to) === 'false')) continue
        const key = `${l.bookingRef}|${l.summary.replace(/^Movement edited · /, '')}`
        if (!off.has(key)) off.set(key, l.actorName || 'someone')
      }
      for (const h of hits) {
        h.unmarkedBy = off.get(`${h.bookingRef}|${movementLabel({ date: h.date, fromPoint: h.fromPoint, toPoint: h.toPoint, location: h.location })}`) ?? null
      }
    } catch { /* logs are optional — the scan still stands */ }
  }

  return {
    from, to,
    scanned: list.length,
    truncated,
    rows: hits,
    markable: hits.filter(h => !h.assigned).length,
    assigned: hits.filter(h => h.assigned).length,
    unmarkedBefore: hits.filter(h => h.unmarkedBy && !h.assigned).length,
  }
}

export interface LeisureApplyResult {
  requested: number
  marked: number
  skipped: { id: string; reason: string }[]
  bookings: number
}

const MAX_APPLY = 1000

/**
 * Mark the chosen movements as leisure days. Each row is re-read and re-checked
 * first: a row that changed since the preview, gained a driver, or was marked
 * Hotel Only meanwhile is skipped, never forced. Writes only by primary key and
 * only while the row is still unmarked.
 */
export async function applyLeisureMarks(ids: string[], actor: { id: string; name: string | null }): Promise<LeisureApplyResult> {
  const unique = Array.from(new Set(ids.filter(x => typeof x === 'string' && x))).slice(0, MAX_APPLY)
  const rows = await prisma.agendaItem.findMany({
    where: { id: { in: unique } },
    select: {
      id: true, agendaId: true, date: true, location: true, fromPoint: true, toPoint: true, details: true,
      serviceType: true, isLeisure: true, isHotelOnly: true,
      assignment: { select: { id: true } },
      agenda: { select: { booking: { select: { bookingRef: true } } } },
    },
  })
  const byId = new Map(rows.map(r => [r.id, r]))
  const skipped: { id: string; reason: string }[] = []
  const ok: typeof rows = []
  // Agenda Confirmed seal: TE-confirmed charts are never re-marked.
  const sealed = await sealedRefSet(rows.map(r => r.agenda.booking.bookingRef))
  for (const id of unique) {
    const r = byId.get(id)
    if (!r) { skipped.push({ id, reason: 'movement no longer exists (chart was re-saved)' }); continue }
    if (sealed.has(r.agenda.booking.bookingRef.toUpperCase())) { skipped.push({ id, reason: 'agenda confirmed by Travel Experience — locked' }); continue }
    if (r.isLeisure === true) { skipped.push({ id, reason: 'already a leisure day' }); continue }
    if (r.isHotelOnly === true) { skipped.push({ id, reason: 'marked Hotel Only' }); continue }
    if (r.assignment) { skipped.push({ id, reason: 'a driver / vendor is allocated' }); continue }
    if (!matchLeisureDay(r, { broad: true }).leisure) { skipped.push({ id, reason: 'no longer reads as a leisure day' }); continue }
    ok.push(r)
  }

  let marked = 0
  const touchedRefs = new Map<string, { agendaId: string; labels: string[] }>()
  for (const r of ok) {
    const res = await prisma.agendaItem.updateMany({
      where: { id: r.id, OR: [{ isLeisure: null }, { isLeisure: false }], AND: [{ OR: [{ isHotelOnly: null }, { isHotelOnly: false }] }] },
      data: { isLeisure: true },
    })
    if (res.count !== 1) { skipped.push({ id: r.id, reason: 'changed while saving' }); continue }
    marked++
    const ref = r.agenda.booking.bookingRef
    const entry = touchedRefs.get(ref) ?? { agendaId: r.agendaId, labels: [] }
    entry.labels.push(movementLabel({ date: r.date, location: r.location, fromPoint: r.fromPoint, toPoint: r.toPoint }))
    touchedRefs.set(ref, entry)
  }

  // Bump the chart so feeds watching updatedAt (MC Excel feed, open editors)
  // see the change, and log it on each booking.
  for (const [ref, t] of Array.from(touchedRefs.entries())) {
    await prisma.tourAgenda.update({ where: { id: t.agendaId }, data: { updatedAt: new Date() } }).catch(() => null)
    await logBookingEvent({
      bookingRef: ref, section: 'agenda', action: 'leisure_auto', actor, source: 'user',
      summary: `Leisure day marked (Settings → Leisure Days) · ${t.labels.length} movement${t.labels.length === 1 ? '' : 's'}`,
      changes: t.labels.map(label => ({ field: `Leisure · ${label}`.slice(0, 200), from: 'false', to: 'true' })),
    })
  }

  return { requested: unique.length, marked, skipped, bookings: touchedRefs.size }
}
