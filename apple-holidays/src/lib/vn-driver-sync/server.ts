/**
 * VN Driver Sync — server side.
 *
 * Every 15 minutes (a setting):
 *   1. download the "(VN TEAM) Movement Chart" workbook from OneDrive via Microsoft Graph (./sheet.ts) — READ only;
 *   2. for every upcoming Vietnam booking, match its sheet rows to its system
 *      movements (./match.ts: rules, then OpenAI for the unsure ones);
 *   3. write the sheet's Vendors text onto the movement as its driver:
 *        driverName  = the full text ("Go Air - Driver's manager in Hanoi: +848… / +843… - Dương / Thảo Goair")
 *        driverPhone = the numbers only ("+84899802839 / +84368933597")
 *      Guests are only ever shown the numbers (src/lib/guest-driver.ts).
 *
 * What "safe" means, enforced in code:
 *   - Only `assignments.driverName / driverPhone` are written (and `waSentAt`
 *     cleared so a changed driver is briefed again). Never driverId, the
 *     vehicle vendor, the rate, the guide or the tour vendor.
 *   - Only when the movement has no driver at all, or still holds the exact
 *     text this sync wrote. A driver from the directory, a vehicle vendor, or
 *     a name someone typed is KEPT. Every write is compare-and-set.
 *   - Written on their own: matches at or above the auto-assign % (a setting,
 *     75 by default), plus HIGH-confidence ones below it (a switch, on by
 *     default). A line dated another day than the movement needs HIGH. The rest
 *     wait ("To review"). Mode SUGGEST writes nothing.
 *   - A sheet text without a phone number is never written.
 *   - A movement marked "No driver needed" is only suggested.
 *   - Only today and later. Every write keeps what was there before and can
 *     be undone, per movement or per run. At most `maxWrites` (a setting) per run.
 */
import { Prisma, type VnDriverSyncLink, type VnDriverSyncRun } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { agendaSealFor, noteHeld } from '@/lib/agenda-confirm'
import { isMissingTable } from '@/lib/vn-includes/includes'
import { fold } from '@/lib/vn-vendor-sync/match'
import { serviceTypeShortLabel, isSicType, isPrivateTransferType } from '@/lib/service-types'
import { parse12h } from '@/lib/clock-time'
import { extractPhones } from '@/lib/guest-driver'
import { readMovementSheet, serviceAccount, SheetAccessError, sheetServiceCode, type SheetRow } from './sheet'
import { runsBackgroundJobs } from '@/lib/process-role'
import { matchBooking, pairScore, type AiCacheEntry, type Movement, type Pick as MatchPick } from './match'
import {
  DEFAULT_AUTO_SCORE, DEFAULT_DAYS_AHEAD, DEFAULT_INTERVAL_MIN, DEFAULT_MAX_WRITES, DEFAULT_SHEET_URL, DRIVER_SYNC_SETTINGS, isMicrosoftLink, sheetIdOf, sheetUrlOf,
  type DriverSyncConfig, type DriverSyncEventInfo, type DriverSyncLinkInfo, type DriverSyncMode, type DriverSyncOverview,
  type DriverSyncRunInfo, type EventAction, type LinkStatus, type SheetState, type UnmatchedRow, type BookingSheetLine,
  type BookingMovement, type MatchMethod, lineKeyOf,
} from './shared'

export { isMissingTable }

const AI_CALLS_PER_RUN = 40
const STALE_LOCK_MS = 10 * 60_000
const CLOSED_STATUSES = ['CANCELLED', 'PENDING_CANCELLATION'] as const
const NOT_DRIVEN = new Set(['ACCOMMODATION', 'FLIGHT'])

// ── Settings ─────────────────────────────────────────────────────────────────

async function setSetting(key: string, value: string): Promise<void> {
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

export async function getDriverSyncConfig(): Promise<DriverSyncConfig> {
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: Object.values(DRIVER_SYNC_SETTINGS) } } })
  const map = new Map(rows.map(r => [r.key, r.value]))
  const mode = String(map.get(DRIVER_SYNC_SETTINGS.mode) ?? 'AUTO').toUpperCase()
  const interval = Number(map.get(DRIVER_SYNC_SETTINGS.intervalMin))
  const days = Number(map.get(DRIVER_SYNC_SETTINGS.daysAhead))
  const autoScore = Number(map.get(DRIVER_SYNC_SETTINGS.autoScore))
  const maxWrites = Number(map.get(DRIVER_SYNC_SETTINGS.maxWrites))
  return {
    mode: (['AUTO', 'SUGGEST', 'OFF'].includes(mode) ? mode : 'AUTO') as DriverSyncMode,
    intervalMin: Number.isFinite(interval) && interval >= 5 && interval <= 240 ? interval : DEFAULT_INTERVAL_MIN,
    daysAhead: Number.isFinite(days) && days >= 1 && days <= 400 ? days : DEFAULT_DAYS_AHEAD,
    useAi: map.get(DRIVER_SYNC_SETTINGS.useAi) !== 'false',
    // Always off: meeting times are owned by OPS and are never taken from the
    // VN sheet (same rule as the Excel MC import). The stored setting is ignored;
    // Undo of earlier TIME_FILLED events still works.
    fillTime: false,
    fillContact: map.get(DRIVER_SYNC_SETTINGS.fillContact) !== 'false',
    autoScore: Number.isFinite(autoScore) && autoScore >= 50 && autoScore <= 100 ? autoScore : DEFAULT_AUTO_SCORE,
    autoSure: map.get(DRIVER_SYNC_SETTINGS.autoSure) !== 'false',
    maxWrites: Number.isFinite(maxWrites) && maxWrites >= 50 && maxWrites <= 5000 ? maxWrites : DEFAULT_MAX_WRITES,
    sheet: map.get(DRIVER_SYNC_SETTINGS.sheet) || DEFAULT_SHEET_URL,
  }
}

export async function saveDriverSyncConfig(input: Partial<DriverSyncConfig>): Promise<DriverSyncConfig> {
  if (input.mode !== undefined) {
    if (!['AUTO', 'SUGGEST', 'OFF'].includes(input.mode)) throw new Error('Mode must be AUTO, SUGGEST or OFF')
    await setSetting(DRIVER_SYNC_SETTINGS.mode, input.mode)
  }
  if (input.intervalMin !== undefined) {
    const v = Number(input.intervalMin)
    if (!Number.isFinite(v) || v < 5 || v > 240) throw new Error('The interval must be between 5 and 240 minutes')
    await setSetting(DRIVER_SYNC_SETTINGS.intervalMin, String(Math.round(v)))
  }
  if (input.daysAhead !== undefined) {
    const v = Number(input.daysAhead)
    if (!Number.isFinite(v) || v < 1 || v > 400) throw new Error('Days ahead must be between 1 and 400')
    await setSetting(DRIVER_SYNC_SETTINGS.daysAhead, String(Math.round(v)))
  }
  if (input.useAi !== undefined) await setSetting(DRIVER_SYNC_SETTINGS.useAi, input.useAi ? 'true' : 'false')
  if (input.fillTime !== undefined) await setSetting(DRIVER_SYNC_SETTINGS.fillTime, input.fillTime ? 'true' : 'false')
  if (input.fillContact !== undefined) await setSetting(DRIVER_SYNC_SETTINGS.fillContact, input.fillContact ? 'true' : 'false')
  if (input.autoScore !== undefined) {
    const v = Number(input.autoScore)
    if (!Number.isFinite(v) || v < 50 || v > 100) throw new Error('The auto-assign match must be between 50% and 100%')
    await setSetting(DRIVER_SYNC_SETTINGS.autoScore, String(Math.round(v)))
  }
  if (input.autoSure !== undefined) await setSetting(DRIVER_SYNC_SETTINGS.autoSure, input.autoSure ? 'true' : 'false')
  if (input.maxWrites !== undefined) {
    const v = Number(input.maxWrites)
    if (!Number.isFinite(v) || v < 50 || v > 5000) throw new Error('The most drivers per sweep must be between 50 and 5000')
    await setSetting(DRIVER_SYNC_SETTINGS.maxWrites, String(Math.round(v)))
  }
  if (input.sheet !== undefined) {
    const link = String(input.sheet ?? '').trim()
    if (isMicrosoftLink(link)) {
      const current = (await getDriverSyncConfig()).sheet
      await setSetting(DRIVER_SYNC_SETTINGS.sheet, link)
      if (link !== current) await setSetting(DRIVER_SYNC_SETTINGS.sheetRef, '')
    } else {
      const id = sheetIdOf(link)
      if (!id) throw new Error('Paste the OneDrive / SharePoint share link to the Excel file (https://aahaas-my.sharepoint.com/…)')
      await setSetting(DRIVER_SYNC_SETTINGS.sheet, sheetUrlOf(id))
    }
  }
  return getDriverSyncConfig()
}

async function getSheetState(): Promise<SheetState | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: DRIVER_SYNC_SETTINGS.sheetState } })
  try { return row?.value ? JSON.parse(row.value) as SheetState : null } catch { return null }
}

// ── Small helpers ────────────────────────────────────────────────────────────

function vnToday(): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  return new Date(`${s}T00:00:00Z`)
}
const iso = (d: Date) => d.toISOString().slice(0, 10)
const clip = (s: string | null | undefined, n: number) => (s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s) : null)
const keyPart = (s: string | null | undefined) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 60)
const squash = (s: string | null | undefined) => fold(s).replace(/[^a-z0-9]+/g, '')
const digitsOf = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

// ── Sheet lines as stored on links ───────────────────────────────────────────
//
// A link keeps its sheet line as "route ¶ details" (route = "from → to"). For a
// person's pick and for the fit scores on the page, that is turned back into the
// shape the scorer reads. Location and meal are not stored, so they score neutral.

interface StoredLine { tab: string; row: number; date: string | null; details: string | null; time: string | null; service: string | null; text: string | null; phones: string[] }

function rowOfLine(l: StoredLine): SheetRow {
  const parts = (l.details ?? '').split(' ¶ ').map(x => x.trim()).filter(Boolean)
  const routed = parts.length > 0 && parts[0].includes(' → ')
  const [from, to] = routed ? parts[0].split(' → ') : [null, null]
  return {
    id: `${l.tab}!${l.row}`, tab: l.tab, row: l.row, refs: [], date: l.date,
    details: (routed ? parts.slice(1) : parts).join(' ') || null, meal: null, time: l.time,
    service: l.service, serviceCode: sheetServiceCode(l.service), location: null,
    from: from?.trim() || null, to: to?.trim() || null, route: routed ? parts[0] : null,
    guest: null, timeRaw: l.time, adults: null, children: null, text: l.text, driverText: null, phones: l.phones,
  }
}

const movementOfItem = (i: { id: string; date: Date; details: string | null; location: string | null; fromPoint: string | null; toPoint: string | null; meetingTime: string | null; mealPlan: string | null; serviceType: string | null }): Movement => ({
  id: i.id, date: iso(i.date), details: i.details, location: i.location, fromPoint: i.fromPoint, toPoint: i.toPoint,
  meetingTime: i.meetingTime, mealPlan: i.mealPlan, serviceType: i.serviceType,
})

/** The sync's pair score, marked down when the line sits on another day than the movement. */
function fitOf(row: SheetRow, m: Movement): number {
  let s = pairScore(row, m).score
  if (row.date && row.date !== m.date) {
    const off = Math.abs(Math.round((Date.parse(`${row.date}T00:00:00Z`) - Date.parse(`${m.date}T00:00:00Z`)) / 86_400_000))
    s *= off === 1 ? 0.7 : 0.35
  }
  return Math.round(s * 100) / 100
}

const routeDetailsOf = (r: SheetRow) => [r.route, r.details].filter(Boolean).join(' ¶ ')

/** Where a hand-picked line is in this read of the sheet — same text first (rows shift), then same row number. */
function findPinnedRow(link: VnDriverSyncLink, rows: SheetRow[]): SheetRow | null {
  if (!link.sheetTab) return null
  const want = squash(link.sheetDetails)
  const day = link.sheetDate ? iso(link.sheetDate) : null
  const tabRows = rows.filter(r => r.tab === link.sheetTab)
  return tabRows.find(r => r.row === link.sheetRow && squash(routeDetailsOf(r)) === want)
    ?? (want ? tabRows.find(r => squash(routeDetailsOf(r)) === want && (!day || r.date === day)) : undefined)
    ?? tabRows.find(r => r.row === link.sheetRow && (!day || r.date === day))
    ?? null
}

type Held = {
  driverId: string | null; vendorId: string | null; driverName: string | null
  tourVendorId?: string | null; tourVendorName?: string | null
}

/** The sync's text is on the movement: as its driver, or (ticket-only) as its tour vendor. */
const holdsOurs = (link: VnDriverSyncLink, a: Held | null | undefined) =>
  Boolean(link.appliedName) && Boolean(a) && (
    (!a!.driverId && !a!.vendorId && a!.driverName === link.appliedName)
    || (!a!.tourVendorId && a!.tourVendorName === link.appliedName)
  )

/** A pin still counts while the movement holds exactly what the pick wrote. */
const pinHolds = (link: VnDriverSyncLink, a: Held | null | undefined) => link.method === 'MANUAL' && holdsOurs(link, a)

type Item = {
  id: string; date: Date; location: string | null; fromPoint: string | null; toPoint: string | null; details: string | null
  mealPlan: string | null; meetingTime: string | null; serviceType: string | null; isLeisure: boolean | null; isHotelOnly: boolean | null
  assignment: {
    driverId: string | null; vendorId: string | null; driverName: string | null; driverPhone: string | null
    tourVendorId?: string | null; tourVendorName?: string | null; tourVendorPhone?: string | null
  } | null
}

/** Stable across chart saves (which re-create item ids): date + route. Same idea as VN Vendor Sync. */
function movementKeyOf(item: Pick<Item, 'date' | 'fromPoint' | 'toPoint' | 'location'>): string {
  return `${iso(item.date)}|${keyPart(item.fromPoint)}>${keyPart(item.toPoint) || keyPart(item.location)}`.slice(0, 240)
}

function labelOf(item: Item): string {
  const route = [item.fromPoint, item.toPoint].filter(Boolean).join(' → ') || item.location || ''
  return clip([iso(item.date), serviceTypeShortLabel(item.serviceType), item.meetingTime, route].filter(Boolean).join(' · '), 480) ?? ''
}

/** What the sheet would put on the movement. */
function targetOf(row: { driverText?: string | null; text?: string | null; phones: string[] }): { name: string | null; phone: string | null } {
  const name = clip((row.driverText ?? row.text)?.replace(/\s*\n\s*/g, ' · ') ?? null, 191)
  const phone = row.phones.length ? clip(row.phones.join(' / '), 191) : null
  return { name, phone }
}

// ── Ticket-only movements ────────────────────────────────────────────────────
//
// A "Ticket Only" movement (INTERNAL_TOUR) has no driver: the sheet's Vendors cell
// names who hands the guest the tickets ("Lan Thanh Vé PQ  0858192021", "Indian team").
// That goes on the movement's TOUR VENDOR (tourVendorName / tourVendorPhone), which the
// guest's day plan prints as name + number — never on the driver. A name with no number
// is still written: the guest needs to know who to look for.

const TICKET_ONLY = 'INTERNAL_TOUR'
export const isTicketOnly = (serviceType: string | null | undefined) => String(serviceType ?? '').toUpperCase() === TICKET_ONLY

const PHONE_RUN = /\+?\(?\d[\d\s().\-]{6,}\d/g

/** What the sheet puts on a ticket-only movement: the vendor name without its numbers, and the numbers. */
export function ticketTargetOf(row: { driverText?: string | null; text?: string | null; phones: string[] }): { name: string | null; phone: string | null } {
  const full = (row.driverText ?? row.text)?.replace(/\s*\n\s*/g, ' · ').trim() || null
  if (!full) return { name: null, phone: null }
  const bare = full.replace(PHONE_RUN, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(\s*[-–/·,:|]\s*)+$/g, '')
    .replace(/^(\s*[-–/·,:|]\s*)+/g, '')
    .trim()
  return { name: clip(bare || full, 191), phone: row.phones.length ? clip(row.phones.join(' / '), 191) : null }
}

/** Write the ticket vendor on one movement, compare-and-set on tourVendorName. `expected` = the value we read (null = empty). */
async function writeTicketVendor(agendaItemId: string, expected: string | null, t: { name: string; phone: string | null }): Promise<boolean> {
  const data = { tourVendorName: t.name, tourVendorPhone: t.phone }
  const where: Prisma.AssignmentWhereInput = expected === null
    ? { agendaItemId, tourVendorId: null, OR: [{ tourVendorName: null }, { tourVendorName: '' }] }
    : { agendaItemId, tourVendorId: null, tourVendorName: expected }
  const res = await prisma.assignment.updateMany({ where, data })
  if (res.count > 0) return true
  if (expected !== null) return false
  const exists = await prisma.assignment.findUnique({ where: { agendaItemId }, select: { id: true } })
  if (exists) return false
  try {
    await prisma.assignment.create({ data: { agendaItemId, ...data } })
    return true
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003', 'P2025'].includes(err.code)) return false
    throw err
  }
}

/**
 * Before ticket-only movements had their own path, the sync wrote the Vendors text as the
 * DRIVER. Put that driver back to what was there before the sync (only if it is still exactly
 * the sync's text) so the ticket vendor can take its place. Returns true when it was moved.
 */
async function takeBackDriverWrite(agendaItemId: string, link: VnDriverSyncLink): Promise<boolean> {
  if (!link.appliedName) return false
  const res = await prisma.assignment.updateMany({
    where: { agendaItemId, driverId: null, vendorId: null, driverName: link.appliedName },
    data: { driverName: link.prevName, driverPhone: link.prevPhone },
  })
  return res.count > 0
}

/** The movement already says what the sheet says (same text, or every sheet number already on it). */
function alreadySays(cur: { name: string | null; phone: string | null }, t: { name: string | null; phone: string | null }): boolean {
  if (!cur.name || !t.name) return false
  if (squash(cur.name) === squash(t.name)) return true
  const have = digitsOf(`${cur.name} ${cur.phone ?? ''}`)
  const want = (t.phone ?? '').split(' / ').map(digitsOf).filter(d => d.length >= 9)
  return want.length > 0 && want.every(d => have.includes(d.slice(-9)))
}

/** Write the driver on one movement, compare-and-set. `expected` = the driverName we read (null = empty). */
async function writeDriver(agendaItemId: string, expected: string | null, t: { name: string; phone: string | null }): Promise<boolean> {
  const data = { driverName: t.name, driverPhone: t.phone, waSentAt: null }
  const where: Prisma.AssignmentWhereInput = expected === null
    ? { agendaItemId, driverId: null, vendorId: null, OR: [{ driverName: null }, { driverName: '' }] }
    : { agendaItemId, driverId: null, driverName: expected }
  const res = await prisma.assignment.updateMany({ where, data })
  if (res.count > 0) return true
  if (expected !== null) return false
  const exists = await prisma.assignment.findUnique({ where: { agendaItemId }, select: { id: true } })
  if (exists) return false
  try {
    await prisma.assignment.create({ data: { agendaItemId, driverName: t.name, driverPhone: t.phone } })
    return true
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2003', 'P2025'].includes(err.code)) return false
    throw err
  }
}

/**
 * A chart save / agenda regenerate re-creates the items (new ids) and often rewrites the
 * route, so the movement gets a new key and the old link is never visited again. Its
 * agendaItemId then points at a deleted item and "Apply driver" can only fail. Drop such
 * links — only ones the sync never wrote through (no appliedName, so no undo history) and
 * only when the agenda item is really gone.
 */
const ORPHAN_DROPPABLE = new Set(['SUGGESTED', 'NO_NUMBER', 'IN_SYNC', 'KEPT_MANUAL'])
async function dropOrphanLinks(unseen: VnDriverSyncLink[]): Promise<void> {
  const cand = unseen.filter(l => l.agendaItemId && !l.appliedName && ORPHAN_DROPPABLE.has(l.status))
  if (!cand.length) return
  const alive = new Set((await prisma.agendaItem.findMany({
    where: { id: { in: cand.map(l => l.agendaItemId!) } }, select: { id: true },
  })).map(i => i.id))
  const gone = cand.filter(l => !alive.has(l.agendaItemId!)).map(l => l.id)
  if (gone.length) await prisma.vnDriverSyncLink.deleteMany({ where: { id: { in: gone }, appliedName: null } })
}

/** After an undo: drop an assignment row the sync created that now holds nothing. */
async function dropIfEmpty(agendaItemId: string): Promise<void> {
  await prisma.assignment.deleteMany({
    where: {
      agendaItemId,
      driverId: null, vendorId: null, vendorName: null, driverName: null, driverPhone: null,
      vehicleType: null, vehiclePlate: null, notes: null, driverRate: null,
      guideId: null, guideName: null, guidePhone: null,
      tourVendorId: null, tourVendorName: null, tourVendorPhone: null,
    },
  })
}

// ── The run ──────────────────────────────────────────────────────────────────

export type DriverSyncTrigger = 'CRON' | 'MANUAL' | 'STALE'

export interface RunResult extends DriverSyncRunInfo { changes: { bookingRef: string; label: string; action: EventAction; to: string | null }[] }

const inflight = new Map<string, Promise<RunResult | null>>()
export const isDriverSyncRunning = (scope = 'ALL') => inflight.has(scope)

export function runDriverSync(opts: { trigger: DriverSyncTrigger; bookingRef?: string | null; triggeredBy?: string | null }): Promise<RunResult | null> {
  const scope = opts.bookingRef?.trim().toUpperCase() || 'ALL'
  const existing = inflight.get(scope)
  if (existing) return existing
  const p = doRun({ ...opts, scope }).finally(() => inflight.delete(scope))
  inflight.set(scope, p)
  return p
}

function toRunInfo(r: VnDriverSyncRun): DriverSyncRunInfo {
  return {
    id: r.id, trigger: r.trigger, scope: r.scope, mode: r.mode, status: r.status as DriverSyncRunInfo['status'],
    startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null, durationMs: r.durationMs,
    sheetNote: r.sheetNote, sheetRows: r.sheetRows, bookings: r.bookings, movements: r.movements, matched: r.matched,
    applied: r.applied, updated: r.updated, suggested: r.suggested, keptManual: r.keptManual, inSync: r.inSync,
    noNumber: r.noNumber, noMatch: r.noMatch, aiCalls: r.aiCalls,
    error: r.error, triggeredBy: r.triggeredBy, undoneAt: r.undoneAt?.toISOString() ?? null, undoneBy: r.undoneBy,
  }
}

type Counted = 'applied' | 'updated' | 'suggested' | 'keptManual' | 'inSync' | 'noNumber' | 'noMatch'

async function doRun(opts: { trigger: DriverSyncTrigger; scope: string; triggeredBy?: string | null }): Promise<RunResult | null> {
  const config = await getDriverSyncConfig()
  const isAll = opts.scope === 'ALL'
  if (config.mode === 'OFF' && opts.trigger !== 'MANUAL') return null
  if (isAll) {
    const running = await prisma.vnDriverSyncRun.findFirst({
      where: { scope: 'ALL', status: 'RUNNING', startedAt: { gt: new Date(Date.now() - STALE_LOCK_MS) } }, select: { id: true },
    })
    if (running) return null
  }

  // "Sync now" while OFF still shows matches, but writes nothing.
  const mode: DriverSyncMode = config.mode === 'OFF' ? 'SUGGEST' : config.mode
  const started = Date.now()
  const run = await prisma.vnDriverSyncRun.create({
    data: { trigger: opts.trigger, scope: opts.scope, mode, status: 'RUNNING', triggeredBy: opts.triggeredBy ?? null },
  })
  const counts = { sheetRows: 0, bookings: 0, movements: 0, matched: 0, applied: 0, updated: 0, suggested: 0, keptManual: 0, inSync: 0, noNumber: 0, noMatch: 0, aiCalls: 0 }
  const changes: RunResult['changes'] = []
  const unmatched: UnmatchedRow[] = []

  const finish = async (data: Partial<Prisma.VnDriverSyncRunUpdateInput>): Promise<RunResult> => {
    const row = await prisma.vnDriverSyncRun.update({
      where: { id: run.id },
      data: { ...counts, ...data, finishedAt: new Date(), durationMs: Date.now() - started },
    })
    return { ...toRunInfo(row), changes: changes.slice(0, 60) }
  }

  try {
    // 1 — The sheet.
    let sheet: Awaited<ReturnType<typeof readMovementSheet>>
    try {
      sheet = await readMovementSheet(config.sheet)
    } catch (err) {
      const msg = err instanceof SheetAccessError ? err.message : `Could not read the sheet: ${err instanceof Error ? err.message : String(err)}`
      return await finish({ status: 'FAILED', error: clip(msg, 4000), sheetNote: clip(msg, 500) })
    }
    const prevState = await getSheetState()
    await setSetting(DRIVER_SYNC_SETTINGS.sheetState, JSON.stringify({
      at: new Date().toISOString(), hash: sheet.hash, source: sheet.source, rows: sheet.rows.length, tabs: sheet.tabs, title: sheet.title,
    } satisfies SheetState))
    counts.sheetRows = sheet.rows.length
    let sheetNoteExtra = ''
    const sheetNote = [
      `${sheet.rows.length} rows from ${sheet.tabs.length} tab(s)`,
      sheet.source === 'MICROSOFT_GRAPH' ? `OneDrive${sheet.title ? ` "${sheet.title}"` : ''}` : sheet.source === 'SERVICE_ACCOUNT' ? 'Google, service account' : 'Google, shared link',
      prevState?.hash === sheet.hash ? 'unchanged' : prevState ? 'changed since last read' : null,
      ...sheet.warnings,
    ].filter(Boolean).join(' · ')
    if (!sheet.tabs.length) return await finish({ status: 'FAILED', error: sheet.warnings.join(' '), sheetNote: clip(sheetNote, 500) })

    // 2 — Upcoming VN movements.
    const today = vnToday()
    const until = new Date(today.getTime() + config.daysAhead * 86_400_000)
    const lo = iso(new Date(today.getTime() - 86_400_000)), hi = iso(new Date(until.getTime() + 86_400_000))
    const rowsByRef = new Map<string, SheetRow[]>()
    for (const r of sheet.rows) {
      if (r.date && (r.date < lo || r.date > hi)) continue
      for (const ref of r.refs) rowsByRef.set(ref, [...(rowsByRef.get(ref) ?? []), r])
    }
    const bookings = await prisma.booking.findMany({
      where: {
        operationCountry: 'VIETNAM',
        status: { notIn: [...CLOSED_STATUSES] },
        ...(isAll ? {} : { bookingRef: opts.scope }),
        tourAgenda: { items: { some: { date: { gte: today, lte: until } } } },
      },
      select: {
        bookingRef: true, contactWhatsapp: true, contactPhone: true,
        passengers: { select: { name: true, isLead: true }, take: 20 },
        tourAgenda: {
          select: {
            items: {
              where: { date: { gte: today, lte: until } },
              orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
              select: {
                id: true, date: true, location: true, fromPoint: true, toPoint: true, details: true, mealPlan: true, meetingTime: true,
                serviceType: true, isLeisure: true, isHotelOnly: true,
                assignment: { select: { driverId: true, vendorId: true, driverName: true, driverPhone: true, tourVendorId: true, tourVendorName: true, tourVendorPhone: true } },
              },
            },
          },
        },
      },
      take: isAll ? 3000 : 1,
    })
    counts.bookings = bookings.length

    // Sheet rows for bookings the system does not have (or not upcoming) — tell the desk.
    if (isAll) {
      const known = new Set(bookings.map(b => b.bookingRef.toUpperCase()))
      const todayIso = iso(today)
      for (const [ref, rows] of Array.from(rowsByRef)) {
        if (known.has(ref)) continue
        for (const r of rows) {
          if (!r.phones.length || (r.date && r.date < todayIso)) continue
          unmatched.push(unmatchedOf(ref, r, 'Booking not found as an upcoming Vietnam booking in the system'))
        }
      }
    }

    const refs = bookings.map(b => b.bookingRef)
    const links = refs.length ? await prisma.vnDriverSyncLink.findMany({ where: { bookingRef: { in: refs } } }) : []
    const linkByKey = new Map(links.map(l => [`${l.bookingRef}::${l.movementKey}`, l]))
    const aiByRef = new Map<string, AiCacheEntry>()
    for (const l of links) if (l.aiHash && l.aiJson && !aiByRef.has(l.bookingRef)) aiByRef.set(l.bookingRef, { hash: l.aiHash, json: l.aiJson })

    const budget = { left: AI_CALLS_PER_RUN }
    let writes = 0
    const extra = { times: 0, contacts: 0 }
    const events: Prisma.VnDriverSyncEventCreateManyInput[] = []

    for (const b of bookings) {
      const items = (b.tourAgenda?.items ?? []).filter(i => !NOT_DRIVEN.has(String(i.serviceType ?? '').toUpperCase())) as Item[]
      const sheetRows = rowsByRef.get(b.bookingRef.toUpperCase()) ?? []
      const bookingLinks = links.filter(l => l.bookingRef === b.bookingRef)
      if (!items.length || (!sheetRows.length && !bookingLinks.length)) continue

      // Pairings a person pinned stay out of the matching: their movement and their line are taken,
      // so the rest of the booking is matched among what is left (one fix often fixes its neighbours).
      const pins = bookingLinks.filter(l => pinHolds(l, items.find(i => i.id === l.agendaItemId)?.assignment))
      const pinnedItems = new Set(pins.map(l => l.agendaItemId))
      const pinnedRows = new Set(pins.map(l => findPinnedRow(l, sheetRows)?.id).filter(Boolean))
      const movements: Movement[] = items.filter(i => !pinnedItems.has(i.id)).map(movementOfItem)
      const freeRows = sheetRows.filter(r => !pinnedRows.has(r.id))
      const result = freeRows.length && movements.length
        ? await matchBooking({ bookingRef: b.bookingRef, rows: freeRows, movements, useAi: config.useAi, cached: aiByRef.get(b.bookingRef) ?? null, budget })
        : { picks: new Map<string, MatchPick>(), unmatched: [], aiCalled: false, ai: null }
      if (result.aiCalled) counts.aiCalls++
      for (const u of result.unmatched) if (!u.row.date || u.row.date >= iso(today)) unmatched.push(unmatchedOf(b.bookingRef, u.row, u.why))
      const rowById = new Map(sheetRows.map(r => [r.id, r]))

      // Guest contact: only for a booking with none at all, from rows that matched for sure.
      if (mode === 'AUTO' && config.fillContact && sheetRows.length) {
        const sureRows = Array.from(result.picks.values()).filter(p => p.confidence === 'HIGH').map(p => rowById.get(p.rowId)).filter((r): r is SheetRow => Boolean(r))
        const ev = await fillGuestContact(run.id, b, sureRows)
        if (ev) { extra.contacts++; events.push(ev); changes.push({ bookingRef: b.bookingRef, label: 'Guest contact', action: 'CONTACT_FILLED', to: ev.toValue ?? null }) }
      }

      const keyCount = new Map<string, number>()
      const seenKeys = new Set<string>()
      for (const item of items) {
        const base = movementKeyOf(item)
        const n = (keyCount.get(base) ?? 0) + 1
        keyCount.set(base, n)
        const key = n > 1 ? `${base}#${n}` : base
        seenKeys.add(key)
        counts.movements++
        const pick = result.picks.get(item.id) ?? null
        const row = pick ? rowById.get(pick.rowId) ?? null : null
        if (pick && row) counts.matched++
        const outcome = await decide({
          runId: run.id, mode, bookingRef: b.bookingRef, item, key, pick, row, rows: sheetRows, ai: result.ai,
          link: linkByKey.get(`${b.bookingRef}::${key}`) ?? null, canWrite: writes < config.maxWrites,
          autoScore: config.autoScore, autoSure: config.autoSure,
        })
        if (outcome.wrote) writes++
        if (outcome.count) counts[outcome.count]++
        // Meeting time: only onto a movement that has none, only from a sure match.
        if (pick && row && pick.confidence === 'HIGH' && mode === 'AUTO' && config.fillTime && writes < config.maxWrites) {
          const ev = await fillMeetingTime(run.id, b.bookingRef, key, item, row)
          if (ev) { writes++; extra.times++; events.push(ev); changes.push({ bookingRef: b.bookingRef, label: ev.movementLabel ?? '', action: 'TIME_FILLED', to: ev.toValue ?? null }) }
        }
        for (const e of outcome.events) {
          events.push(e)
          if (['APPLIED', 'UPDATED', 'SUGGESTED', 'KEPT_MANUAL', 'SHEET_DROPPED'].includes(e.action)) {
            changes.push({ bookingRef: b.bookingRef, label: e.movementLabel ?? '', action: e.action as EventAction, to: e.toValue ?? null })
          }
        }
      }
      await dropOrphanLinks(bookingLinks.filter(l => !seenKeys.has(l.movementKey)))
    }

    for (let i = 0; i < events.length; i += 500) await prisma.vnDriverSyncEvent.createMany({ data: events.slice(i, i + 500) })
    if (extra.times || extra.contacts) {
      sheetNoteExtra = ` · filled ${extra.times} meeting time(s), ${extra.contacts} guest contact(s)`
    }

    unmatched.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.bookingRef.localeCompare(b.bookingRef))
    return await finish({
      status: 'SUCCESS', sheetNote: clip(sheetNote + sheetNoteExtra, 500),
      unmatchedJson: JSON.stringify(unmatched.slice(0, 500)),
      error: writes >= config.maxWrites ? `Write limit of ${config.maxWrites} reached — the rest wait for the next sweep` : null,
    })
  } catch (err) {
    const message = clip(err instanceof Error ? err.message : String(err), 4000)
    console.error('[VN Driver Sync] run failed:', message)
    return await finish({ status: 'FAILED', error: message }).catch(() => null)
  }
}

function unmatchedOf(bookingRef: string, r: SheetRow, why: string): UnmatchedRow {
  return {
    bookingRef, date: r.date, tab: r.tab, row: r.row, details: clip(r.details, 300), time: r.time, service: r.service,
    text: clip(r.driverText ?? r.text, 300) ?? '', why,
  }
}

// ── Gap filling: meeting time and guest contact ──────────────────────────────
//
// Both only fill what the system does NOT have — an empty meeting time, a
// booking with no guest phone at all — and only from a sure match. Each fill is
// one event (TIME_FILLED / CONTACT_FILLED) holding the value written, which is
// what "Undo" uses to take it back if nobody changed it since.

async function fillMeetingTime(runId: string, bookingRef: string, key: string, item: Item, row: SheetRow): Promise<Prisma.VnDriverSyncEventCreateManyInput | null> {
  if (item.meetingTime?.trim()) return null
  const time = row.time ? parse12h(row.time) : null
  if (!time) return null
  // Agenda Confirmed seal: a confirmed chart takes no time from the sheet.
  if (await agendaSealFor(bookingRef)) {
    await noteHeld(bookingRef, 'VN Driver Sync', `${labelOf(item)}: meeting time blank → ${time} (${row.tab} row ${row.row})`)
    return null
  }
  const res = await prisma.agendaItem.updateMany({ where: { id: item.id, OR: [{ meetingTime: null }, { meetingTime: '' }] }, data: { meetingTime: time } })
  if (!res.count) return null
  item.meetingTime = time
  return {
    runId, bookingRef, movementKey: key, movementLabel: labelOf(item), action: 'TIME_FILLED',
    fromValue: null, toValue: time, detail: `Meeting time from the sheet (${row.tab} row ${row.row})`, actor: null,
  }
}

const NAME_STOP = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'master', 'mstr', 'and', 'family', 'pax'])
const nameTokens = (s: string | null | undefined) =>
  fold(s).replace(/[^a-z\s]+/g, ' ').split(/\s+/).filter(t => t.length >= 3 && !NAME_STOP.has(t))

async function fillGuestContact(
  runId: string,
  b: { bookingRef: string; contactWhatsapp: string | null; contactPhone: string | null; passengers: { name: string | null; isLead: boolean | null }[] },
  sureRows: SheetRow[],
): Promise<Prisma.VnDriverSyncEventCreateManyInput | null> {
  if (b.contactWhatsapp?.trim() || b.contactPhone?.trim()) return null      // the system already has a contact
  // The guest cell the booking's rows agree on most.
  const tally = new Map<string, number>()
  for (const r of sureRows) if (r.guest && extractPhones(r.guest).length) tally.set(r.guest, (tally.get(r.guest) ?? 0) + 1)
  const guest = Array.from(tally.entries()).sort((x, y) => y[1] - x[1])[0]?.[0]
  if (!guest) return null
  const phones = extractPhones(guest)
  // Same guest? When the booking has passenger names, the sheet's name must share one.
  const sheetName = nameTokens(guest.replace(/\+?\(?\d[\d\s().\-]{6,}\d/g, ' '))
  const known = b.passengers.flatMap(p => nameTokens(p.name))
  if (known.length && sheetName.length && !sheetName.some(t => known.includes(t))) return null
  const first = phones[0]
  const whatsapp = first.trim().startsWith('+') ? `+${first.replace(/\D/g, '')}` : first.replace(/\D/g, '')
  const phone = clip(phones.join(' / '), 191)
  const res = await prisma.booking.updateMany({
    where: {
      bookingRef: b.bookingRef,
      AND: [{ OR: [{ contactWhatsapp: null }, { contactWhatsapp: '' }] }, { OR: [{ contactPhone: null }, { contactPhone: '' }] }],
    },
    data: { contactWhatsapp: whatsapp, contactPhone: phone },
  })
  if (!res.count) return null
  return {
    runId, bookingRef: b.bookingRef, movementKey: null, movementLabel: 'Guest contact', action: 'CONTACT_FILLED',
    fromValue: null, toValue: clip(`${whatsapp}${phone && phone !== whatsapp ? ` | ${phone}` : ''}`, 191),
    detail: clip(`Guest contact from the sheet: ${guest}`, 500), actor: null,
  }
}

/** Take back a meeting time / guest contact fill, if the value is still exactly what the sync wrote. */
async function undoFill(e: { bookingRef: string; movementKey: string | null; action: string; toValue: string | null }, agendaItemId: string | null): Promise<boolean> {
  if (e.action === 'TIME_FILLED' && agendaItemId && e.toValue) {
    return (await prisma.agendaItem.updateMany({ where: { id: agendaItemId, meetingTime: e.toValue }, data: { meetingTime: null } })).count > 0
  }
  if (e.action === 'CONTACT_FILLED' && e.toValue) {
    const [wa, ph] = e.toValue.split(' | ')
    return (await prisma.booking.updateMany({
      where: { bookingRef: e.bookingRef, contactWhatsapp: wa, ...(ph ? { contactPhone: ph } : { contactPhone: wa }) },
      data: { contactWhatsapp: null, contactPhone: null },
    })).count > 0
  }
  return false
}

// ── One movement ─────────────────────────────────────────────────────────────

interface DecideInput {
  runId: string
  mode: DriverSyncMode
  bookingRef: string
  item: Item
  key: string
  pick: MatchPick | null
  row: SheetRow | null
  /** Every sheet row of the booking — a pinned movement follows its own line among them. */
  rows: SheetRow[]
  ai: AiCacheEntry | null
  link: VnDriverSyncLink | null
  canWrite: boolean
  autoScore: number
  autoSure: boolean
}
type DecideOutput = { wrote: boolean; count: Counted | null; events: Prisma.VnDriverSyncEventCreateManyInput[] }

/** Sure enough to write without a person? (Settings → Auto-assign.) */
function sureEnough(p: DecideInput): boolean {
  const { pick, row } = p
  if (!pick || !row) return false
  if (pick.confidence === 'HIGH' && p.autoSure) return true
  // Another day in the sheet than on the movement: the % alone is not enough.
  if (row.date !== iso(p.item.date) && pick.confidence !== 'HIGH') return false
  return Math.round(pick.score * 100) >= p.autoScore
}

/** Why a match was left for a person. */
function whyNotSure(p: DecideInput): string {
  if (p.row && p.row.date !== iso(p.item.date)) return 'The sheet has another date than the movement — check and apply'
  return `Below the ${p.autoScore}% auto-assign match — check and apply`
}

async function decide(p: DecideInput): Promise<DecideOutput> {
  if (isTicketOnly(p.item.serviceType)) return decideTicket(p)
  const { pick, row, link, item } = p
  const label = labelOf(item)
  const events: Prisma.VnDriverSyncEventCreateManyInput[] = []
  const ev = (action: EventAction, extra: Partial<Prisma.VnDriverSyncEventCreateManyInput> = {}) =>
    events.push({ runId: p.runId, bookingRef: p.bookingRef, movementKey: p.key, movementLabel: label, action, actor: null, ...extra })
  const now = new Date()
  const a = item.assignment
  const cur = { name: a?.driverName?.trim() || null, phone: a?.driverPhone?.trim() || null, raw: a?.driverName ?? null }
  const before = { name: a?.driverName ?? null, phone: a?.driverPhone ?? null }   // snapshot for undo, taken before any write
  const fromDirectory = Boolean(a?.driverId || a?.vendorId)
  const ours = Boolean(link?.appliedName) && !fromDirectory && cur.raw === link!.appliedName

  const base: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = {
    agendaItemId: item.id, movementDate: new Date(`${iso(item.date)}T00:00:00Z`), movementLabel: label,
    movementText: clip(item.details, 2000), lastRunId: p.runId, lastSeenAt: now,
    aiHash: p.ai?.hash ?? link?.aiHash ?? null, aiJson: p.ai?.json ?? link?.aiJson ?? null,
  }
  const facts: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = row && pick ? {
    sheetTab: clip(row.tab, 191), sheetRow: row.row, sheetDate: row.date ? new Date(`${row.date}T00:00:00Z`) : null,
    sheetDetails: clip([row.route, row.details].filter(Boolean).join(' ¶ '), 4000), sheetTime: clip(row.time, 32), sheetService: clip(row.service, 191),
    sheetText: clip(row.driverText ?? row.text, 4000), phones: row.phones.length ? clip(row.phones.join(' / '), 191) : null,
    score: pick.score, confidence: pick.confidence, method: pick.method, reason: clip(pick.reason, 500),
  } : {}

  const save = async (status: LinkStatus, data: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = {}) => {
    const rowData = { ...base, ...facts, ...data, status }
    // Skip the write when nothing a person would see changed (6 000+ movements every 15 minutes).
    if (link && link.status === status && link.agendaItemId === item.id && link.sheetText === (rowData.sheetText ?? link.sheetText)
      && link.note === (rowData.note ?? null) && Number(link.score ?? -1) === Number(rowData.score ?? link.score ?? -1)
      && link.aiHash === (rowData.aiHash ?? null) && data.appliedName === undefined) return
    await prisma.vnDriverSyncLink.upsert({
      where: { bookingRef_movementKey: { bookingRef: p.bookingRef, movementKey: p.key } },
      create: { bookingRef: p.bookingRef, movementKey: p.key, ...rowData },
      update: rowData,
    })
  }

  // ── Pinned by a person: their line stays on this movement. If the sheet edits that line, follow it.
  if (link && ours && link.method === 'MANUAL') {
    const line = findPinnedRow(link, p.rows)
    if (!line) {
      if (link.status !== 'STALE') {
        await save('STALE', { note: 'The line picked by hand is no longer in the sheet — the driver was left as it is' })
        ev('SHEET_DROPPED', { fromValue: clip(link.appliedName, 191), detail: 'Picked line gone from the sheet; nothing was removed' })
      }
      return { wrote: false, count: 'noMatch', events }
    }
    const lineFacts: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = {
      sheetTab: clip(line.tab, 191), sheetRow: line.row, sheetDate: line.date ? new Date(`${line.date}T00:00:00Z`) : null,
      sheetDetails: clip(routeDetailsOf(line), 4000), sheetTime: clip(line.time, 32), sheetService: clip(line.service, 191),
      sheetText: clip(line.driverText ?? line.text, 4000), phones: line.phones.length ? clip(line.phones.join(' / '), 191) : null,
    }
    const t = targetOf(line)
    if (!t.name || !t.phone || alreadySays(cur, t)) {
      await save('APPLIED', { ...lineFacts, note: link.note })
      return { wrote: false, count: 'inSync', events }
    }
    if (p.mode === 'AUTO' && p.canWrite && await writeDriver(item.id, cur.raw, { name: t.name, phone: t.phone })) {
      await save('APPLIED', {
        ...lineFacts, appliedName: t.name, appliedPhone: t.phone, appliedAt: now, appliedBy: 'Auto sync (picked line)', appliedRunId: p.runId,
        note: 'The line picked by hand changed in the sheet — followed it',
      })
      ev('UPDATED', { fromValue: clip(cur.name, 191), toValue: t.name, score: link.score, detail: clip(`${t.phone} · follows the line picked by hand`, 500) })
      return { wrote: true, count: 'updated', events }
    }
    await save('SUGGESTED', { ...lineFacts, note: 'The line picked by hand now names another driver — check and apply' })
    return { wrote: false, count: 'suggested', events }
  }

  // ── No sheet row for this movement.
  if (!pick || !row) {
    if (!link) return { wrote: false, count: null, events }
    if (ours && link.status !== 'STALE') {
      await save('STALE', { note: 'The sheet no longer has this movement — the driver was left as it is' })
      ev('SHEET_DROPPED', { fromValue: clip(link.appliedName, 191), detail: 'No sheet row matches this movement any more; nothing was removed' })
      return { wrote: false, count: 'noMatch', events }
    }
    if (link.status === 'IGNORED' || link.status === 'STALE') return { wrote: false, count: null, events }
    await prisma.vnDriverSyncLink.delete({ where: { id: link.id } }).catch(() => undefined)
    return { wrote: false, count: 'noMatch', events }
  }

  const t = targetOf(row)
  const sheetChanged = Boolean(link?.sheetText) && squash(link!.sheetText) !== squash(row.driverText ?? row.text)

  // ── Ignored stays ignored unless the sheet now says something else.
  if (link?.status === 'IGNORED') {
    if (!sheetChanged) { await save('IGNORED', { note: link.note }); return { wrote: false, count: null, events } }
    await save('SUGGESTED', { note: `Was ignored; the sheet changed to "${clip(t.name, 120)}"` })
    ev('SUGGESTED', { fromValue: clip(link.sheetText, 191), toValue: t.name, score: pick.score, detail: 'The sheet changed an ignored movement' })
    return { wrote: false, count: 'suggested', events }
  }

  // ── Already says it.
  if (cur.name && alreadySays(cur, t)) {
    await save(ours ? 'APPLIED' : 'IN_SYNC', { note: fromDirectory ? 'Set from the driver directory — same contact as the sheet' : null })
    return { wrote: false, count: 'inSync', events }
  }

  // ── The sheet names someone but gives no number: nothing a guest could use.
  if (!t.phone || !t.name) {
    if (ours) {
      await save('STALE', { note: 'The sheet now has no phone number for this movement — the earlier driver was left' })
      if (link?.status !== 'STALE') ev('SHEET_DROPPED', { fromValue: clip(link?.appliedName, 191), toValue: t.name, detail: 'Sheet text has no number now; nothing was changed' })
      return { wrote: false, count: 'noNumber', events }
    }
    await save('NO_NUMBER', { note: t.name ? 'No phone number in the sheet text — not assigned' : 'Vendors cell is empty' })
    return { wrote: false, count: 'noNumber', events }
  }

  // ── Someone else's driver. Theirs wins.
  if ((cur.name || fromDirectory) && !ours) {
    const changed = link?.status !== 'KEPT_MANUAL' || sheetChanged
    await save('KEPT_MANUAL', { note: fromDirectory ? 'A driver / vehicle vendor from the directory is assigned' : `Assigned by hand: ${clip(cur.name, 150)}` })
    if (changed) ev('KEPT_MANUAL', { fromValue: clip(cur.name, 191), toValue: t.name, score: pick.score, detail: 'A different driver is already on the movement — not replaced' })
    return { wrote: false, count: 'keptManual', events }
  }

  // ── Empty, or still ours with an older sheet text: write when sure.
  const noDriverNeeded = item.isLeisure === true && item.isHotelOnly === true
  const sure = sureEnough(p) && p.mode === 'AUTO' && !noDriverNeeded
  if (sure && p.canWrite) {
    const ok = await writeDriver(item.id, ours ? cur.raw : null, { name: t.name, phone: t.phone })
    if (ok) {
      await save('APPLIED', {
        appliedName: t.name, appliedPhone: t.phone, appliedAt: now, appliedBy: 'Auto sync', appliedRunId: p.runId,
        ...(ours ? {} : { prevName: clip(before.name, 191), prevPhone: clip(before.phone, 191) }),
        note: pick.method === 'AI' ? 'Matched with AI help' : null,
      })
      ev(ours ? 'UPDATED' : 'APPLIED', { fromValue: clip(cur.name, 191), toValue: t.name, score: pick.score, detail: clip(`${t.phone} · ${pick.reason}`, 500) })
      return { wrote: true, count: ours ? 'updated' : 'applied', events }
    }
    await save('SUGGESTED', { note: 'The movement changed while syncing — check and apply' })
    return { wrote: false, count: 'suggested', events }
  }

  const why = noDriverNeeded ? 'The movement is marked "No driver needed"'
    : p.mode !== 'AUTO' ? 'Suggest mode — nothing is written automatically'
      : sure && !p.canWrite ? 'Write limit for this run reached — the next sweep assigns it'
        : whyNotSure(p)
  const isNew = link?.status !== 'SUGGESTED' || sheetChanged
  await save('SUGGESTED', { note: why })
  if (isNew) ev('SUGGESTED', { fromValue: clip(cur.name, 191), toValue: t.name, score: pick.score, detail: clip(`${why} · ${pick.reason}`, 500) })
  return { wrote: false, count: 'suggested', events }
}

/** The tour vendor already says what the sheet says: every sheet number is there, and the same name (or numbers alone). */
function ticketSays(cur: { name: string | null; phone: string | null }, t: { name: string | null; phone: string | null }): boolean {
  if (!cur.name || !t.name) return false
  const want = (t.phone ?? '').split(' / ').map(digitsOf).filter(d => d.length >= 9)
  const have = digitsOf(`${cur.name} ${cur.phone ?? ''}`)
  const numbersThere = want.every(d => have.includes(d.slice(-9)))
  return numbersThere && (squash(cur.name) === squash(t.name) || want.length > 0)
}

/**
 * A ticket-only movement (see `isTicketOnly`): the sheet's Vendors text goes on the TOUR VENDOR,
 * name and numbers, and a name without a number is written too. The same safety rules as for
 * drivers: only onto an empty tour vendor or one that still holds the sync's own text; a vendor
 * from the directory or one typed by hand is kept; on its own only when sure and in AUTO mode.
 */
async function decideTicket(p: DecideInput): Promise<DecideOutput> {
  const { pick, row, link, item } = p
  const label = labelOf(item)
  const events: Prisma.VnDriverSyncEventCreateManyInput[] = []
  const ev = (action: EventAction, extra: Partial<Prisma.VnDriverSyncEventCreateManyInput> = {}) =>
    events.push({ runId: p.runId, bookingRef: p.bookingRef, movementKey: p.key, movementLabel: label, action, actor: null, ...extra })
  const now = new Date()
  const a = item.assignment
  const cur = { name: a?.tourVendorName?.trim() || null, phone: a?.tourVendorPhone?.trim() || null, raw: a?.tourVendorName ?? null }
  const fromDirectory = Boolean(a?.tourVendorId)
  const ours = Boolean(link?.appliedName) && !fromDirectory && cur.raw === link!.appliedName
  // An older sync wrote this movement's Vendors text as its DRIVER.
  const legacy = Boolean(link?.appliedName) && !ours && !a?.driverId && !a?.vendorId && a?.driverName === link!.appliedName
  const pinned = link?.method === 'MANUAL' && (ours || legacy)

  const base: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = {
    agendaItemId: item.id, movementDate: new Date(`${iso(item.date)}T00:00:00Z`), movementLabel: label,
    movementText: clip(item.details, 2000), lastRunId: p.runId, lastSeenAt: now,
    aiHash: p.ai?.hash ?? link?.aiHash ?? null, aiJson: p.ai?.json ?? link?.aiJson ?? null,
  }
  const lineFactsOf = (l: SheetRow): Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> => ({
    sheetTab: clip(l.tab, 191), sheetRow: l.row, sheetDate: l.date ? new Date(`${l.date}T00:00:00Z`) : null,
    sheetDetails: clip(routeDetailsOf(l), 4000), sheetTime: clip(l.time, 32), sheetService: clip(l.service, 191),
    sheetText: clip(l.driverText ?? l.text, 4000), phones: l.phones.length ? clip(l.phones.join(' / '), 191) : null,
  })

  // The line: a pin follows its own line; otherwise what the matcher picked.
  let line: SheetRow | null = row && pick ? row : null
  let facts: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = line && pick
    ? { ...lineFactsOf(line), score: pick.score, confidence: pick.confidence, method: pick.method, reason: clip(pick.reason, 500) }
    : {}
  if (pinned) {
    line = findPinnedRow(link!, p.rows)
    facts = line ? lineFactsOf(line) : {}
  }

  // Once the vendor is moved off the driver, the link no longer holds a write anywhere.
  let cleared: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = {}
  const save = async (status: LinkStatus, data: Partial<Prisma.VnDriverSyncLinkUncheckedCreateInput> = {}) => {
    const rowData = { ...base, ...facts, ...cleared, ...data, status }
    if (link && link.status === status && link.agendaItemId === item.id && link.sheetText === (rowData.sheetText ?? link.sheetText)
      && link.note === (rowData.note ?? null) && Number(link.score ?? -1) === Number(rowData.score ?? link.score ?? -1)
      && link.aiHash === (rowData.aiHash ?? null) && rowData.appliedName === undefined) return
    await prisma.vnDriverSyncLink.upsert({
      where: { bookingRef_movementKey: { bookingRef: p.bookingRef, movementKey: p.key } },
      create: { bookingRef: p.bookingRef, movementKey: p.key, ...rowData },
      update: rowData,
    })
  }

  // ── No sheet line (or the pinned line is gone).
  if (!line) {
    if (!link) return { wrote: false, count: null, events }
    if ((ours || legacy) && link.status !== 'STALE') {
      await save('STALE', { note: pinned ? 'The line picked by hand is no longer in the sheet — the ticket vendor was left as it is' : 'The sheet no longer has this movement — the ticket vendor was left as it is' })
      ev('SHEET_DROPPED', { fromValue: clip(link.appliedName, 191), detail: 'No sheet line for this ticket-only movement any more; nothing was removed' })
      return { wrote: false, count: 'noMatch', events }
    }
    if (link.status === 'IGNORED' || link.status === 'STALE') return { wrote: false, count: null, events }
    await prisma.vnDriverSyncLink.delete({ where: { id: link.id } }).catch(() => undefined)
    return { wrote: false, count: 'noMatch', events }
  }

  const t = ticketTargetOf(line)
  const sheetChanged = Boolean(link?.sheetText) && squash(link!.sheetText) !== squash(line.driverText ?? line.text)
  const score = pick?.score ?? (link?.score === null || link?.score === undefined ? null : Number(link.score))

  // ── Ignored stays ignored unless the sheet now says something else.
  if (!pinned && link?.status === 'IGNORED') {
    if (!sheetChanged) { await save('IGNORED', { note: link.note }); return { wrote: false, count: null, events } }
    await save('SUGGESTED', { note: `Was ignored; the sheet changed to "${clip(t.name, 120)}"` })
    ev('SUGGESTED', { fromValue: clip(link.sheetText, 191), toValue: t.name, score, detail: 'The sheet changed an ignored ticket-only movement' })
    return { wrote: false, count: 'suggested', events }
  }

  // ── Written as the driver by the older sync: put the driver back first (AUTO only).
  if (legacy && p.mode === 'AUTO' && p.canWrite && await takeBackDriverWrite(item.id, link!)) {
    cleared = { appliedName: null, appliedPhone: null, prevName: null, prevPhone: null, appliedAt: null, appliedBy: null, appliedRunId: null }
    ev('UPDATED', {
      fromValue: clip(link!.appliedName, 191), toValue: clip(link!.prevName, 191), score,
      detail: 'Ticket only — the sheet\'s vendor was on the driver; driver put back, the vendor goes on the tour vendor',
    })
  }

  // ── Empty Vendors cell: nothing to write.
  if (!t.name) {
    if (ours) {
      if (link?.status !== 'STALE') ev('SHEET_DROPPED', { fromValue: clip(link?.appliedName, 191), detail: 'Vendors cell is empty now; nothing was changed' })
      await save('STALE', { note: 'The sheet\'s Vendors cell is empty now — the earlier ticket vendor was left' })
      return { wrote: false, count: 'noNumber', events }
    }
    await save('NO_NUMBER', { note: 'Ticket only — Vendors cell is empty' })
    return { wrote: false, count: 'noNumber', events }
  }

  // ── Already says it.
  if (ticketSays(cur, t)) {
    await save(ours ? 'APPLIED' : 'IN_SYNC', { note: fromDirectory ? 'Ticket vendor from the directory — same contact as the sheet' : 'Ticket only — on the tour vendor' })
    return { wrote: false, count: 'inSync', events }
  }

  // ── Someone else's ticket vendor. Theirs wins.
  if ((cur.name || fromDirectory) && !ours) {
    const changed = link?.status !== 'KEPT_MANUAL' || sheetChanged
    await save('KEPT_MANUAL', { note: fromDirectory ? 'A tour vendor from the directory is assigned' : `Ticket vendor set by hand: ${clip(cur.name, 150)}` })
    if (changed) ev('KEPT_MANUAL', { fromValue: clip(cur.name, 191), toValue: t.name, score, detail: 'A different ticket vendor is already on the movement — not replaced' })
    return { wrote: false, count: 'keptManual', events }
  }

  // ── Empty, or still ours with an older sheet text: write when sure (a pin is sure).
  const sure = p.mode === 'AUTO' && (pinned || sureEnough(p))
  if (sure && p.canWrite) {
    const ok = await writeTicketVendor(item.id, ours ? cur.raw : null, { name: t.name, phone: t.phone })
    if (ok) {
      const wasOurs = ours
      await save('APPLIED', {
        appliedName: t.name, appliedPhone: t.phone, appliedAt: now,
        appliedBy: pinned ? 'Auto sync (picked line)' : 'Auto sync', appliedRunId: p.runId,
        ...(wasOurs ? { prevName: link!.prevName, prevPhone: link!.prevPhone } : { prevName: clip(a?.tourVendorName ?? null, 191), prevPhone: clip(a?.tourVendorPhone ?? null, 191) }),
        note: pinned ? 'Ticket only — follows the line picked by hand' : `Ticket only — on the tour vendor${pick?.method === 'AI' ? ' · matched with AI help' : ''}`,
      })
      ev(wasOurs ? 'UPDATED' : 'APPLIED', {
        fromValue: clip(cur.name, 191), toValue: t.name, score,
        detail: clip(`Ticket vendor${t.phone ? ` · ${t.phone}` : ' (no number in the sheet)'}${pick ? ` · ${pick.reason}` : ''}`, 500),
      })
      return { wrote: true, count: wasOurs ? 'updated' : 'applied', events }
    }
    await save('SUGGESTED', { note: 'The movement changed while syncing — check and apply' })
    return { wrote: false, count: 'suggested', events }
  }

  const why = p.mode !== 'AUTO' ? 'Suggest mode — nothing is written automatically'
    : sure && !p.canWrite ? 'Write limit for this run reached — the next sweep assigns it'
      : whyNotSure(p)
  const isNew = link?.status !== 'SUGGESTED' || sheetChanged
  await save('SUGGESTED', { note: `Ticket only · ${why}` })
  if (isNew) ev('SUGGESTED', { fromValue: clip(cur.name, 191), toValue: t.name, score, detail: clip(`Ticket vendor · ${why}${pick ? ` · ${pick.reason}` : ''}`, 500) })
  return { wrote: false, count: 'suggested', events }
}

// ── Actions from the page ────────────────────────────────────────────────────

async function currentOf(agendaItemId: string | null) {
  if (!agendaItemId) return null
  return prisma.assignment.findUnique({ where: { agendaItemId }, select: { driverId: true, vendorId: true, driverName: true, driverPhone: true } })
}

/** Write the sheet's driver on a "To review" / "Kept yours" movement, by a person. */
export async function applyLink(linkId: string, actor: string): Promise<string> {
  const link = await prisma.vnDriverSyncLink.findUnique({ where: { id: linkId } })
  if (!link || !link.agendaItemId) throw new Error('That movement is gone — sync again')
  if (link.movementDate && link.movementDate < vnToday()) throw new Error('This movement is in the past')
  // The movement chart was rebuilt since this suggestion: the item it points at is gone.
  const alive = await prisma.agendaItem.findUnique({ where: { id: link.agendaItemId }, select: { id: true, serviceType: true } })
  if (!alive) {
    if (!link.appliedName) await prisma.vnDriverSyncLink.delete({ where: { id: link.id } }).catch(() => undefined)
    await runDriverSync({ trigger: 'MANUAL', bookingRef: link.bookingRef, triggeredBy: actor }).catch(() => null)
    throw new Error(`${link.bookingRef}'s movement chart was rebuilt since this suggestion — the booking was re-synced, reload and apply on the current movement`)
  }
  if (isTicketOnly(alive.serviceType)) return applyTicketLink(link, link.agendaItemId, actor)
  const t = targetOf({ text: link.sheetText, phones: (link.phones ?? '').split(' / ').filter(Boolean) })
  if (!t.name || !t.phone) throw new Error('The sheet gives no phone number for this movement — add one in the sheet first')
  const cur = await currentOf(link.agendaItemId)
  if (cur?.driverId || cur?.vendorId) throw new Error('A driver from the directory is assigned — change it in Assign Driver instead')
  const ok = await writeDriver(link.agendaItemId, cur?.driverName?.trim() ? cur.driverName : null, { name: t.name, phone: t.phone })
  if (!ok) throw new Error('The movement changed a moment ago — reload and try again')
  const ours = Boolean(link.appliedName) && cur?.driverName === link.appliedName
  await prisma.vnDriverSyncLink.update({
    where: { id: link.id },
    data: {
      status: 'APPLIED', appliedName: t.name, appliedPhone: t.phone, appliedAt: new Date(), appliedBy: actor, appliedRunId: null,
      ...(ours ? {} : { prevName: clip(cur?.driverName ?? null, 191), prevPhone: clip(cur?.driverPhone ?? null, 191) }),
      note: `Applied by ${actor}`,
    },
  })
  await prisma.vnDriverSyncEvent.create({
    data: { bookingRef: link.bookingRef, movementKey: link.movementKey, movementLabel: link.movementLabel, action: 'APPROVED', fromValue: clip(cur?.driverName ?? null, 191), toValue: t.name, score: link.score, detail: t.phone, actor },
  })
  return `Driver set: ${t.phone}`
}

/** "Apply" on a ticket-only movement: the sheet's vendor goes on the tour vendor (a name without a number is fine). */
async function applyTicketLink(link: VnDriverSyncLink, agendaItemId: string, actor: string): Promise<string> {
  const t = ticketTargetOf({ text: link.sheetText, phones: (link.phones ?? '').split(' / ').filter(Boolean) })
  if (!t.name) throw new Error('The sheet\'s Vendors cell is empty for this movement — fill it in the sheet first')
  const a = await prisma.assignment.findUnique({
    where: { agendaItemId },
    select: { driverId: true, vendorId: true, driverName: true, tourVendorId: true, tourVendorName: true, tourVendorPhone: true },
  })
  if (a?.tourVendorId) throw new Error('A tour vendor from the directory is assigned — change it on the agenda instead')
  // Written as the driver by the older sync: put the driver back first.
  let wasLegacy = false
  if (link.appliedName && a && !a.driverId && !a.vendorId && a.driverName === link.appliedName && a.tourVendorName !== link.appliedName) {
    wasLegacy = await takeBackDriverWrite(agendaItemId, link)
  }
  const curName = a?.tourVendorName?.trim() ? a.tourVendorName : null
  if (!await writeTicketVendor(agendaItemId, curName, { name: t.name, phone: t.phone })) throw new Error('The movement changed a moment ago — reload and try again')
  const ours = !wasLegacy && Boolean(link.appliedName) && curName === link.appliedName
  await prisma.vnDriverSyncLink.update({
    where: { id: link.id },
    data: {
      status: 'APPLIED', appliedName: t.name, appliedPhone: t.phone, appliedAt: new Date(), appliedBy: actor, appliedRunId: null,
      ...(ours ? {} : { prevName: clip(a?.tourVendorName ?? null, 191), prevPhone: clip(a?.tourVendorPhone ?? null, 191) }),
      note: `Ticket only — applied by ${actor}`,
    },
  })
  await prisma.vnDriverSyncEvent.create({
    data: { bookingRef: link.bookingRef, movementKey: link.movementKey, movementLabel: link.movementLabel, action: 'APPROVED', fromValue: clip(curName, 191), toValue: t.name, score: link.score, detail: `Ticket vendor${t.phone ? ` · ${t.phone}` : ''}`, actor },
  })
  return `Ticket vendor set: ${t.name}${t.phone ? ` · ${t.phone}` : ''}`
}

/** A sheet line of a booking, as the page shows it: from a link that holds it, else from the last sweep's "not placed" list. */
async function storedLineOf(bookingRef: string, key: string): Promise<StoredLine | null> {
  const m = key.match(/^(.+)!(\d+)~[0-9a-z]+$/)
  if (!m) return null
  const tab = m[1], row = Number(m[2])
  const candidates = await prisma.vnDriverSyncLink.findMany({ where: { bookingRef, sheetTab: tab, sheetRow: row }, orderBy: { updatedAt: 'desc' }, take: 50 })
  const held = candidates.find(c => lineKeyOf({ tab, row, date: c.sheetDate ? iso(c.sheetDate) : null, details: c.sheetDetails, text: c.sheetText }) === key)
  if (held) {
    return {
      tab, row, date: held.sheetDate ? iso(held.sheetDate) : null, details: held.sheetDetails, time: held.sheetTime, service: held.sheetService,
      text: held.sheetText, phones: (held.phones ?? '').split(' / ').map(x => x.trim()).filter(Boolean),
    }
  }
  const runs = await prisma.vnDriverSyncRun.findMany({
    where: { status: 'SUCCESS', scope: { in: ['ALL', bookingRef] }, unmatchedJson: { not: null } },
    orderBy: { startedAt: 'desc' }, take: 2, select: { unmatchedJson: true },
  })
  for (const r of runs) {
    let list: UnmatchedRow[] = []
    try { list = JSON.parse(r.unmatchedJson ?? '[]') } catch { list = [] }
    const u = list.find(x => x.bookingRef === bookingRef && lineKeyOf(x) === key)
    if (u) return { tab, row, date: u.date, details: u.details, time: u.time, service: u.service, text: u.text, phones: extractPhones(u.text) }
  }
  return null
}

/** An agenda item with its booking and its sync key (same key the sweep gives it). */
async function itemForPick(agendaItemId: string) {
  const item = await prisma.agendaItem.findUnique({
    where: { id: agendaItemId },
    select: {
      id: true, agendaId: true, date: true, location: true, fromPoint: true, toPoint: true, details: true, mealPlan: true, meetingTime: true,
      serviceType: true, isLeisure: true, isHotelOnly: true,
      agenda: { select: { booking: { select: { bookingRef: true } } } },
      assignment: { select: { driverId: true, vendorId: true, driverName: true, driverPhone: true, tourVendorId: true, tourVendorName: true, tourVendorPhone: true } },
    },
  })
  if (!item) return null
  const sameDay = await prisma.agendaItem.findMany({
    where: { agendaId: item.agendaId, date: item.date }, orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
    select: { id: true, date: true, fromPoint: true, toPoint: true, location: true, serviceType: true },
  })
  const count = new Map<string, number>()
  let key = movementKeyOf(item)
  for (const i of sameDay.filter(x => !NOT_DRIVEN.has(String(x.serviceType ?? '').toUpperCase()))) {
    const base = movementKeyOf(i)
    const n = (count.get(base) ?? 0) + 1
    count.set(base, n)
    if (i.id === item.id) { key = n > 1 ? `${base}#${n}` : base; break }
  }
  return { item, bookingRef: item.agenda.booking.bookingRef, key }
}

/**
 * A person fixes a match: sheet line `lineKey` goes on movement `itemId` (both of the card's booking),
 * the driver is written and the pairing is pinned — later sweeps keep it, follow that line if the
 * sheet edits it, and match the rest of the booking around it.
 */
export async function pickLink(p: { linkId: string; lineKey: string; itemId: string; replace?: boolean }, actor: string): Promise<string> {
  const src = await prisma.vnDriverSyncLink.findUnique({ where: { id: p.linkId } })
  if (!src) throw new Error('That movement is gone — sync again')
  const ref = src.bookingRef
  const line = await storedLineOf(ref, p.lineKey)
  if (!line) throw new Error('That sheet line is not known any more — sync the booking again')

  const found = await itemForPick(p.itemId)
  if (!found) throw new Error(`${ref}'s movement chart was rebuilt — reload and pick again`)
  const { item, key } = found
  if (found.bookingRef !== ref) throw new Error('That movement belongs to another booking')
  if (item.date < vnToday()) throw new Error('That movement is in the past')
  if (NOT_DRIVEN.has(String(item.serviceType ?? '').toUpperCase())) throw new Error('Hotel and flight rows take no driver — pick a transfer or tour')
  const a = item.assignment
  // Ticket only: the line goes on the tour vendor, and a name with no number is enough.
  const ticket = isTicketOnly(item.serviceType)
  const t = ticket ? ticketTargetOf({ text: line.text, phones: line.phones }) : targetOf({ text: line.text, phones: line.phones })
  if (ticket && !t.name) throw new Error(`Line #${line.row} has an empty Vendors cell — fill it in the sheet first`)
  if (!ticket && (!t.name || !t.phone)) throw new Error(`Line #${line.row} has no phone number — add one in the sheet first`)
  if (ticket ? a?.tourVendorId : (a?.driverId || a?.vendorId)) {
    throw new Error(ticket ? 'A tour vendor from the directory is on that ticket-only movement — change it on the agenda instead' : 'A driver from the directory is on that movement — change it in Assign Driver instead')
  }

  const rawCur = ticket ? a?.tourVendorName : a?.driverName
  const curName = rawCur?.trim() ? rawCur : null
  const curPhone = (ticket ? a?.tourVendorPhone : a?.driverPhone) ?? null
  const holder = curName ? await prisma.vnDriverSyncLink.findFirst({ where: { bookingRef: ref, agendaItemId: item.id, appliedName: curName } }) : null
  if (curName && !holder && !p.replace) throw new Error(`"${clip(curName, 80)}" was typed on that movement by hand — confirm to replace it`)

  // A ticket-only movement that an older sync gave the vendor as its driver: put that driver back.
  if (ticket && a?.driverName && !a.driverId && !a.vendorId) {
    const old = await prisma.vnDriverSyncLink.findFirst({ where: { bookingRef: ref, agendaItemId: item.id, appliedName: a.driverName } })
    if (old) await takeBackDriverWrite(item.id, old)
  }

  const same = curName !== null && squash(curName) === squash(t.name!) && (!t.phone || squash(curPhone) === squash(t.phone))
  const wrote = same || (ticket
    ? await writeTicketVendor(item.id, curName, { name: t.name!, phone: t.phone })
    : await writeDriver(item.id, curName, { name: t.name!, phone: t.phone }))
  if (!wrote) throw new Error('The movement changed a moment ago — reload and try again')

  const now = new Date()
  const label = labelOf(item as Item)
  const fit = fitOf(rowOfLine(line), movementOfItem(item))
  const prev = holder ? { prevName: holder.prevName, prevPhone: holder.prevPhone } : { prevName: clip(curName, 191), prevPhone: clip(curPhone, 191) }
  const data = {
    agendaItemId: item.id, movementDate: new Date(`${iso(item.date)}T00:00:00Z`), movementLabel: label, movementText: clip(item.details, 2000),
    sheetTab: clip(line.tab, 191), sheetRow: line.row, sheetDate: line.date ? new Date(`${line.date}T00:00:00Z`) : null,
    sheetDetails: clip(line.details, 4000), sheetTime: clip(line.time, 32), sheetService: clip(line.service, 191),
    sheetText: clip(line.text, 4000), phones: line.phones.length ? clip(line.phones.join(' / '), 191) : null,
    score: fit, confidence: 'HIGH', method: 'MANUAL' satisfies MatchMethod, reason: clip(`Picked by ${actor} — line #${line.row}`, 500),
    status: 'APPLIED' satisfies LinkStatus, note: `Pinned by ${actor} — the sync keeps this line on this movement`,
    appliedName: same ? curName : t.name, appliedPhone: same ? (curPhone ?? t.phone) : t.phone,
    appliedAt: now, appliedBy: actor, appliedRunId: null, ...prev, lastSeenAt: now,
  }
  await prisma.vnDriverSyncLink.upsert({
    where: { bookingRef_movementKey: { bookingRef: ref, movementKey: key } },
    create: { bookingRef: ref, movementKey: key, ...data },
    update: data,
  })
  // Older links on this same movement (an earlier route → an earlier key) are replaced by this one.
  // (Its undo history moved onto the pin through `prev` above.)
  await prisma.vnDriverSyncLink.deleteMany({ where: { bookingRef: ref, agendaItemId: item.id, NOT: { movementKey: key } } })

  const notes: string[] = []
  // The card it started from, when the line went to another movement: the sync's guess was wrong there.
  if (src.agendaItemId !== item.id && src.movementKey !== key) {
    if (src.appliedName && src.status === 'APPLIED') {
      if (await undoOne(src, actor, null)) notes.push(`the driver the sync wrote on ${clip(src.movementLabel?.replace(/^\d{4}-\d{2}-\d{2} · /, ''), 60)} was taken off`)
    } else if (!src.appliedName) {
      await prisma.vnDriverSyncLink.delete({ where: { id: src.id } }).catch(() => undefined)
    }
  }
  // The same line still suggested on another movement — that suggestion is dropped; one already written is flagged.
  const sameRow = await prisma.vnDriverSyncLink.findMany({ where: { bookingRef: ref, sheetTab: line.tab, sheetRow: line.row, NOT: { movementKey: key } } })
  const twins = sameRow.filter(o => lineKeyOf({ tab: o.sheetTab, row: o.sheetRow, date: o.sheetDate ? iso(o.sheetDate) : null, details: o.sheetDetails, text: o.sheetText }) === p.lineKey)
  for (const o of twins) {
    if (o.id === src.id) continue
    if (!o.appliedName && ['SUGGESTED', 'NO_NUMBER'].includes(o.status)) await prisma.vnDriverSyncLink.delete({ where: { id: o.id } }).catch(() => undefined)
    else if (o.status === 'APPLIED') notes.push(`line #${line.row} is also written on ${clip(o.movementLabel?.replace(/^\d{4}-\d{2}-\d{2} · /, ''), 60)} — check it`)
  }

  await prisma.vnDriverSyncEvent.create({
    data: {
      bookingRef: ref, movementKey: key, movementLabel: label, action: 'PICKED', fromValue: clip(curName, 191), toValue: clip(t.name, 191),
      score: fit, detail: clip(`Line #${line.row} → ${label} · ${t.phone}`, 500), actor,
    },
  })
  return [`Line #${line.row} pinned · ${ticket ? 'ticket vendor' : 'driver'} ${same ? 'already there' : `set: ${ticket ? [t.name, t.phone].filter(Boolean).join(' · ') : t.phone}`}`, ...notes].join(' · ')
}

/** Put back what was there before the sync wrote — only if nobody changed it since. */
async function undoOne(link: VnDriverSyncLink, actor: string, runId: string | null): Promise<boolean> {
  if (!link.agendaItemId || !link.appliedName) return false
  let res = await prisma.assignment.updateMany({
    where: { agendaItemId: link.agendaItemId, driverId: null, driverName: link.appliedName },
    data: { driverName: link.prevName, driverPhone: link.prevPhone },
  })
  // A ticket-only movement: the sync wrote the tour vendor, not the driver.
  if (!res.count) {
    res = await prisma.assignment.updateMany({
      where: { agendaItemId: link.agendaItemId, tourVendorId: null, tourVendorName: link.appliedName },
      data: { tourVendorName: link.prevName, tourVendorPhone: link.prevPhone },
    })
  }
  if (!res.count) return false
  await dropIfEmpty(link.agendaItemId)
  await prisma.vnDriverSyncLink.update({
    where: { id: link.id },
    data: { status: 'IGNORED', appliedName: null, appliedPhone: null, appliedAt: null, appliedBy: null, appliedRunId: null, note: `Undone by ${actor} — the sync will leave it alone` },
  })
  await prisma.vnDriverSyncEvent.create({
    data: { runId, bookingRef: link.bookingRef, movementKey: link.movementKey, movementLabel: link.movementLabel, action: 'UNDONE', fromValue: clip(link.appliedName, 191), toValue: clip(link.prevName, 191), actor },
  })
  return true
}

export async function undoLink(linkId: string, actor: string): Promise<string> {
  const link = await prisma.vnDriverSyncLink.findUnique({ where: { id: linkId } })
  if (!link?.appliedName) throw new Error('The sync has nothing to undo on this movement')
  // The meeting time it filled on this movement goes back too.
  const filled = await prisma.vnDriverSyncEvent.findFirst({ where: { bookingRef: link.bookingRef, movementKey: link.movementKey, action: 'TIME_FILLED' }, orderBy: { createdAt: 'desc' } })
  if (filled) await undoFill(filled, link.agendaItemId)
  if (!await undoOne(link, actor, null)) throw new Error('Someone changed the driver since — left as it is')
  return link.prevName || link.prevPhone ? `Put back: ${link.prevName ?? link.prevPhone}` : 'Driver cleared'
}

export async function undoRun(runId: string, actor: string): Promise<string> {
  const run = await prisma.vnDriverSyncRun.findUnique({ where: { id: runId } })
  if (!run) throw new Error('Run not found')
  if (run.undoneAt) throw new Error('This run was already undone')
  const links = await prisma.vnDriverSyncLink.findMany({ where: { appliedRunId: runId } })
  let done = 0, kept = 0, fills = 0
  for (const l of links) (await undoOne(l, actor, runId)) ? done++ : kept++
  const fillEvents = await prisma.vnDriverSyncEvent.findMany({ where: { runId, action: { in: ['TIME_FILLED', 'CONTACT_FILLED'] } } })
  for (const e of fillEvents) {
    const link = e.movementKey ? await prisma.vnDriverSyncLink.findUnique({ where: { bookingRef_movementKey: { bookingRef: e.bookingRef, movementKey: e.movementKey } }, select: { agendaItemId: true } }) : null
    if (await undoFill(e, link?.agendaItemId ?? null)) {
      fills++
      await prisma.vnDriverSyncEvent.create({ data: { runId, bookingRef: e.bookingRef, movementKey: e.movementKey, movementLabel: e.movementLabel, action: 'UNDONE', fromValue: e.toValue, toValue: null, detail: e.action === 'TIME_FILLED' ? 'Meeting time cleared' : 'Guest contact cleared', actor } })
    }
  }
  await prisma.vnDriverSyncRun.update({ where: { id: runId }, data: { undoneAt: new Date(), undoneBy: actor } })
  return `${done} driver(s) put back${fills ? ` · ${fills} meeting time / guest contact fill(s) cleared` : ''}${kept ? ` · ${kept} changed by a person since, left alone` : ''}`
}

export async function ignoreLink(linkId: string, actor: string): Promise<string> {
  const link = await prisma.vnDriverSyncLink.findUnique({ where: { id: linkId } })
  if (!link) throw new Error('Not found')
  await prisma.vnDriverSyncLink.update({ where: { id: linkId }, data: { status: 'IGNORED', note: `Ignored by ${actor}` } })
  await prisma.vnDriverSyncEvent.create({ data: { bookingRef: link.bookingRef, movementKey: link.movementKey, movementLabel: link.movementLabel, action: 'IGNORED', toValue: clip(link.sheetText, 191), actor } })
  return 'The sync will leave this movement alone'
}

export async function restoreLink(linkId: string, actor: string): Promise<string> {
  const link = await prisma.vnDriverSyncLink.findUnique({ where: { id: linkId } })
  if (!link) throw new Error('Not found')
  await prisma.vnDriverSyncLink.update({ where: { id: linkId }, data: { status: 'SUGGESTED', note: `Back in review (${actor})` } })
  await prisma.vnDriverSyncEvent.create({ data: { bookingRef: link.bookingRef, movementKey: link.movementKey, movementLabel: link.movementLabel, action: 'RESTORED', actor } })
  return 'Back in review — the next sync looks at it again'
}

// ── Due / backstop ───────────────────────────────────────────────────────────

export async function isDriverSyncDue(config?: DriverSyncConfig): Promise<boolean> {
  const cfg = config ?? await getDriverSyncConfig()
  if (cfg.mode === 'OFF') return false
  const last = await prisma.vnDriverSyncRun.findFirst({ where: { scope: 'ALL' }, orderBy: { startedAt: 'desc' }, select: { status: true, startedAt: true } })
  if (!last) return true
  if (last.status === 'RUNNING') return Date.now() - last.startedAt.getTime() > STALE_LOCK_MS
  const wait = last.status === 'FAILED' ? 5 * 60_000 : cfg.intervalMin * 60_000
  return Date.now() - last.startedAt.getTime() >= wait - 30_000
}

/** For hosting without a long-lived process (Amplify): the first reader after the interval starts the sweep. */
export async function kickIfDue(): Promise<void> {
  // A web-only process leaves the sweep to the worker process (process-role.ts).
  if (!runsBackgroundJobs()) return
  try {
    if (isDriverSyncRunning('ALL') || !await isDriverSyncDue()) return
    void runDriverSync({ trigger: 'STALE' }).catch(() => undefined)
  } catch (err) {
    if (!isMissingTable(err)) console.error('[VN Driver Sync] stale check failed:', err)
  }
}

// ── Page data ────────────────────────────────────────────────────────────────

/** Movement filters on the VN Driver Sync page — every one optional. */
export interface DriverSyncFilters {
  /** Which date the range applies to: the movement's own day, or the booking's arrival day. */
  dateBy?: 'movement' | 'arrival' | null
  /** Inclusive YYYY-MM-DD bounds. With no `from`, past movements stay hidden. */
  from?: string | null
  to?: string | null
  /** Free text over ref, system movement and sheet row. */
  q?: string | null
  conf?: 'HIGH' | 'MEDIUM' | 'NONE' | null
  method?: MatchMethod | null
  /** Driver on the movement right now. */
  driver?: 'has' | 'none' | null
  /** The sheet row carries a phone number. */
  phones?: 'yes' | 'no' | null
  /** 0–100. */
  minScore?: number | null
  sort?: 'date' | 'scoreDesc' | 'scoreAsc' | 'ref' | null
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const asDay = (s: string | null | undefined) => (s && DAY_RE.test(s) ? new Date(`${s}T00:00:00Z`) : null)

export async function driverSyncOverview(q: {
  canEdit: boolean; isAdmin: boolean; status?: string | null; ref?: string | null; page?: number; runId?: string | null
} & DriverSyncFilters): Promise<DriverSyncOverview> {
  const config = await getDriverSyncConfig()
  const sa = serviceAccount()
  const access = { kind: isMicrosoftLink(config.sheet) ? 'MICROSOFT' as const : 'GOOGLE' as const, serviceAccount: sa?.email ?? null, sheetUrl: config.sheet }
  const empty = { installed: false, canEdit: q.canEdit, isAdmin: q.isAdmin, config, access, sheet: null, totals: {}, runs: [], links: [], linkTotal: 0, events: [], unmatched: [], dayCounts: [], bookingSheets: {}, bookingMovements: {}, fits: {} }
  try {
    const today = vnToday()
    const ref = q.ref?.trim().toUpperCase() || null
    const page = Math.max(1, q.page ?? 1)
    const dateBy = q.dateBy === 'arrival' ? 'arrival' : 'movement'
    const from = asDay(q.from)
    const to = asDay(q.to)
    const text = q.q?.trim() || null

    // Arrival-day filter → the bookings arriving in that window.
    let arrivalRefs: string[] | null = null
    if (dateBy === 'arrival' && (from || to)) {
      const bookings = await prisma.booking.findMany({
        where: { arrivalDate: { ...(from ? { gte: from } : {}), ...(to ? { lt: new Date(to.getTime() + 86_400_000) } : {}) } },
        select: { bookingRef: true },
      })
      arrivalRefs = bookings.map(b => b.bookingRef)
    }

    // The date window on its own, so the quick-day chips can swap it for theirs.
    const dateClauses: Prisma.VnDriverSyncLinkWhereInput[] =
      dateBy === 'movement' && (from || to)
        ? [{ movementDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }]
        : arrivalRefs
          ? [{ bookingRef: { in: arrivalRefs } }, ...(from ? [] : [{ movementDate: { gte: today } }])]
          : [{ movementDate: { gte: today } }]
    // Every other filter except status.
    const rest: Prisma.VnDriverSyncLinkWhereInput[] = [
      ...(ref ? [{ bookingRef: { contains: ref } }] : []),
      ...(q.runId ? [{ appliedRunId: q.runId }] : []),
      ...(text ? [{ OR: [
        { bookingRef: { contains: text } }, { movementText: { contains: text } }, { movementLabel: { contains: text } },
        { sheetText: { contains: text } }, { sheetDetails: { contains: text } }, { phones: { contains: text } },
      ] }] : []),
      ...(q.conf === 'NONE' ? [{ confidence: null }] : q.conf ? [{ confidence: q.conf }] : []),
      ...(q.method ? [{ method: q.method }] : []),
      ...(q.phones === 'yes' ? [{ phones: { not: null } }, { NOT: { phones: '' } }] : q.phones === 'no' ? [{ OR: [{ phones: null }, { phones: '' }] }] : []),
      ...(q.minScore && q.minScore > 0 ? [{ score: { gte: q.minScore / 100 } }] : []),
    ]

    // Driver on the movement now — resolved against the live assignments, over every date the page can show.
    if (q.driver === 'has' || q.driver === 'none') {
      const earliest = from && from < today ? from : today
      const cand = await prisma.vnDriverSyncLink.findMany({ where: { AND: [...rest, { movementDate: { gte: earliest } }] }, select: { id: true, agendaItemId: true } })
      const itemIds = cand.map(c => c.agendaItemId).filter((x): x is string => Boolean(x))
      const withDriver = new Set(itemIds.length
        ? (await prisma.assignment.findMany({
          where: { agendaItemId: { in: itemIds }, OR: [{ driverId: { not: null } }, { vendorId: { not: null } }, { AND: [{ driverName: { not: null } }, { NOT: { driverName: '' } }] }] },
          select: { agendaItemId: true },
        })).map(a => a.agendaItemId)
        : [])
      rest.push({ id: { in: cand.filter(c => (c.agendaItemId ? withDriver.has(c.agendaItemId) : false) === (q.driver === 'has')).map(c => c.id) } })
    }
    const base = [...dateClauses, ...rest]

    const where: Prisma.VnDriverSyncLinkWhereInput = { AND: [...base, ...(q.status ? [{ status: q.status }] : [])] }
    const orderBy: Prisma.VnDriverSyncLinkOrderByWithRelationInput[] =
      q.sort === 'scoreDesc' ? [{ score: 'desc' }, { movementDate: 'asc' }]
        : q.sort === 'scoreAsc' ? [{ score: 'asc' }, { movementDate: 'asc' }]
          : q.sort === 'ref' ? [{ bookingRef: 'asc' }, { movementDate: 'asc' }, { movementLabel: 'asc' }]
            : [{ movementDate: 'asc' }, { bookingRef: 'asc' }, { movementLabel: 'asc' }]

    // Quick-day chips: the next 7 days (VN), counted on the chosen date with every other filter but the range.
    const week = Array.from({ length: 7 }, (_, i) => new Date(today.getTime() + i * 86_400_000))
    const weekEnd = new Date(today.getTime() + 7 * 86_400_000)
    const chipBase = rest
    const dayCountsP = (async () => {
      const statusWhere = q.status ? [{ status: q.status }] : []
      if (dateBy === 'movement') {
        const g = await prisma.vnDriverSyncLink.groupBy({
          by: ['movementDate'], where: { AND: [...chipBase, ...statusWhere, { movementDate: { gte: today, lt: weekEnd } }] }, _count: { _all: true },
        })
        const m = new Map(g.map(x => [x.movementDate ? iso(x.movementDate) : '', x._count._all]))
        return week.map(d => ({ date: iso(d), count: m.get(iso(d)) ?? 0 }))
      }
      const arriving = await prisma.booking.findMany({ where: { arrivalDate: { gte: today, lt: weekEnd } }, select: { bookingRef: true, arrivalDate: true } })
      const dayOf = new Map(arriving.map(b => [b.bookingRef, iso(b.arrivalDate)]))
      const g = arriving.length
        ? await prisma.vnDriverSyncLink.groupBy({ by: ['bookingRef'], where: { AND: [...chipBase, ...statusWhere, { bookingRef: { in: Array.from(dayOf.keys()) } }] }, _count: { _all: true } })
        : []
      const m = new Map<string, number>()
      for (const x of g) { const d = dayOf.get(x.bookingRef); if (d) m.set(d, (m.get(d) ?? 0) + x._count._all) }
      return week.map(d => ({ date: iso(d), count: m.get(iso(d)) ?? 0 }))
    })()

    const [runs, links, linkTotal, grouped, events, sheet, dayCounts] = await Promise.all([
      prisma.vnDriverSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: 15 }),
      prisma.vnDriverSyncLink.findMany({ where, orderBy, skip: (page - 1) * 50, take: 50 }),
      prisma.vnDriverSyncLink.count({ where }),
      // Status chips follow every other filter, so the counts match what clicking them shows.
      prisma.vnDriverSyncLink.groupBy({ by: ['status'], where: { AND: base }, _count: { _all: true } }),
      prisma.vnDriverSyncEvent.findMany({ where: { ...(ref ? { bookingRef: { contains: ref } } : {}), ...(q.runId ? { runId: q.runId } : {}) }, orderBy: { createdAt: 'desc' }, take: 40 }),
      getSheetState(),
      dayCountsP,
    ])
    const arrivals = links.length
      ? await prisma.booking.findMany({ where: { bookingRef: { in: Array.from(new Set(links.map(l => l.bookingRef))) } }, select: { bookingRef: true, arrivalDate: true, departureDate: true } })
      : []
    const tripOf = new Map(arrivals.map(b => [b.bookingRef, { arrival: iso(b.arrivalDate), departure: iso(b.departureDate) }]))
    const items = links.length
      ? await prisma.assignment.findMany({
        where: { agendaItemId: { in: links.map(l => l.agendaItemId).filter((x): x is string => Boolean(x)) } },
        select: { agendaItemId: true, driverId: true, vendorId: true, driverName: true, driverPhone: true, tourVendorId: true, tourVendorName: true, tourVendorPhone: true, driver: { select: { name: true, phone: true } } },
      })
      : []
    const byItem = new Map(items.map(i => [i.agendaItemId, i]))
    const lastAll = runs.find(r => r.scope === 'ALL' && r.status === 'SUCCESS')
    let allUnmatched: UnmatchedRow[] = []
    try { allUnmatched = lastAll?.unmatchedJson ? JSON.parse(lastAll.unmatchedJson) : [] } catch { allUnmatched = [] }
    const unmatched = ref ? allUnmatched.filter(u => u.bookingRef.includes(ref)) : allUnmatched

    // The review card: the agenda item as it is now, and every chart line the sync knows for the booking.
    const pageRefs = Array.from(new Set(links.map(l => l.bookingRef)))
    const itemIds = links.map(l => l.agendaItemId).filter((x): x is string => Boolean(x))
    // The movement picker: every upcoming driven movement of those bookings, from the earliest day on the page.
    const pickFrom = links.reduce<Date>((d, l) => (l.movementDate && l.movementDate < d ? l.movementDate : d), today)
    const [agendaItems, siblings, pageBookings] = await Promise.all([
      itemIds.length
        ? prisma.agendaItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, fromPoint: true, toPoint: true, location: true, meetingTime: true, serviceType: true } })
        : Promise.resolve([]),
      pageRefs.length
        ? prisma.vnDriverSyncLink.findMany({
          where: { bookingRef: { in: pageRefs } },
          select: {
            id: true, bookingRef: true, agendaItemId: true, status: true, method: true, appliedName: true, movementLabel: true,
            sheetTab: true, sheetRow: true, sheetDate: true, sheetTime: true, sheetService: true, sheetDetails: true, sheetText: true, phones: true,
          },
          take: 4000,
        })
        : Promise.resolve([]),
      pageRefs.length
        ? prisma.booking.findMany({
          where: { bookingRef: { in: pageRefs } },
          select: {
            bookingRef: true,
            tourAgenda: {
              select: {
                items: {
                  where: { date: { gte: pickFrom } }, orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
                  select: {
                    id: true, date: true, location: true, fromPoint: true, toPoint: true, details: true, mealPlan: true, meetingTime: true,
                    serviceType: true, isLeisure: true, isHotelOnly: true,
                    assignment: { select: { driverId: true, vendorId: true, driverName: true, tourVendorId: true, tourVendorName: true, driver: { select: { name: true } } } },
                  },
                },
              },
            },
          },
        })
        : Promise.resolve([]),
    ])
    const itemOf = new Map(agendaItems.map(i => [i.id, i]))
    const bookingSheets: Record<string, BookingSheetLine[]> = {}
    const seenLine = new Set<string>()
    // A line held by a pin (or written) wins over a stale suggestion of the same line.
    const rank = (x: typeof siblings[number]) => (x.method === 'MANUAL' ? 0 : x.status === 'APPLIED' ? 1 : 2)
    const keyOfLink = (x: { sheetTab: string | null; sheetRow: number | null; sheetDate: Date | null; sheetDetails: string | null; sheetText: string | null }) =>
      lineKeyOf({ tab: x.sheetTab, row: x.sheetRow, date: x.sheetDate ? iso(x.sheetDate) : null, details: x.sheetDetails, text: x.sheetText })
    const seenRowDay = new Set<string>()
    for (const s of siblings.filter(x => x.sheetRow !== null).sort((a, b) => rank(a) - rank(b))) {
      // Same content = same line (row numbers move when the sheet gets rows inserted).
      const k = `${s.bookingRef}|${keyOfLink(s)}`
      if (seenLine.has(k)) continue
      seenLine.add(k)
      seenRowDay.add(`${s.bookingRef}|${s.sheetTab}|${s.sheetRow}|${s.sheetDate ? iso(s.sheetDate) : ''}`)
      ;(bookingSheets[s.bookingRef] ??= []).push({
        tab: s.sheetTab, row: s.sheetRow, date: s.sheetDate ? iso(s.sheetDate) : null, time: s.sheetTime, service: s.sheetService,
        details: s.sheetDetails, text: s.sheetText, linkId: s.id, placedOn: s.movementLabel, why: null,
        key: keyOfLink(s), phones: s.phones || null, pinned: s.method === 'MANUAL',
      })
    }
    for (const u of allUnmatched) {
      if (!pageRefs.includes(u.bookingRef)) continue
      // An unplaced row carries no route, so its content differs from a link's copy — match on row + day.
      const k = `${u.bookingRef}|${u.tab}|${u.row}|${u.date ?? ''}`
      if (seenRowDay.has(k)) continue
      seenRowDay.add(k)
      ;(bookingSheets[u.bookingRef] ??= []).push({
        tab: u.tab, row: u.row, date: u.date, time: u.time, service: u.service, details: u.details, text: u.text, linkId: null, placedOn: null, why: u.why,
        key: lineKeyOf(u), phones: extractPhones(u.text).join(' / ') || null, pinned: false,
      })
    }
    for (const lines of Object.values(bookingSheets)) lines.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.row ?? 0) - (b.row ?? 0))

    // Movements per booking, with who drives them now and which line the sync put there.
    const bookingMovements: Record<string, BookingMovement[]> = {}
    const fits: DriverSyncOverview['fits'] = {}
    for (const b of pageBookings) {
      const items = (b.tourAgenda?.items ?? []).filter(i => !NOT_DRIVEN.has(String(i.serviceType ?? '').toUpperCase()))
      const linksHere = siblings.filter(s => s.bookingRef === b.bookingRef && s.agendaItemId)
      bookingMovements[b.bookingRef] = items.map((i): BookingMovement => {
        const a = i.assignment
        // A ticket-only movement holds its sheet vendor as the tour vendor, not a driver.
        const ticket = isTicketOnly(i.serviceType)
        const raw = ticket ? a?.tourVendorName : a?.driverName
        const name = raw?.trim() || (ticket ? null : a?.driver?.name) || null
        const own = linksHere.filter(s => s.agendaItemId === i.id).sort((x, y) => rank(x) - rank(y))[0]
        const fromDirectory = ticket ? Boolean(a?.tourVendorId) : Boolean(a?.driverId || a?.vendorId)
        return {
          id: i.id, date: iso(i.date), from: i.fromPoint, to: i.toPoint || i.location, time: i.meetingTime,
          service: i.serviceType ? serviceTypeShortLabel(i.serviceType) : null,
          kind: isSicType(i.serviceType) ? 'SIC' : isPrivateTransferType(i.serviceType) ? 'PRIVATE' : 'OTHER',
          noDriverNeeded: !ticket && i.isLeisure === true && i.isHotelOnly === true,
          ticketOnly: ticket,
          driverName: name, fromDirectory,
          ours: Boolean(name) && !fromDirectory && linksHere.some(s => s.agendaItemId === i.id && s.appliedName && s.appliedName === raw),
          linkId: own?.id ?? null, linkStatus: (own?.status as LinkStatus | undefined) ?? null,
          lineKey: own ? keyOfLink(own) : null, pinned: own?.method === 'MANUAL',
        }
      })
      // Every line x every movement, scored the way the sync scores - the page ranks both pickers with it.
      const byLine: Record<string, Record<string, number>> = {}
      const moves = items.map(movementOfItem)
      for (const ln of bookingSheets[b.bookingRef] ?? []) {
        if (!ln.key || !ln.tab || !ln.row) continue
        const row = rowOfLine({ tab: ln.tab, row: ln.row, date: ln.date, details: ln.details, time: ln.time, service: ln.service, text: ln.text, phones: [] })
        const m: Record<string, number> = {}
        for (const mv of moves) {
          // Lines more than two days off a movement are never it; skip the scoring.
          if (ln.date && Math.abs(Date.parse(`${ln.date}T00:00:00Z`) - Date.parse(`${mv.date}T00:00:00Z`)) > 2 * 86_400_000) continue
          const f = fitOf(row, mv)
          if (f >= 0.05) m[mv.id] = f
        }
        byLine[ln.key] = m
      }
      fits[b.bookingRef] = byLine
    }

    return {
      installed: true, canEdit: q.canEdit, isAdmin: q.isAdmin, config, access, sheet,
      totals: Object.fromEntries(grouped.map(g => [g.status, g._count._all])),
      runs: runs.map(toRunInfo),
      linkTotal,
      dayCounts,
      links: links.map((l): DriverSyncLinkInfo => {
        const a = l.agendaItemId ? byItem.get(l.agendaItemId) : undefined
        const ticket = isTicketOnly(l.agendaItemId ? itemOf.get(l.agendaItemId)?.serviceType : null)
        return {
          id: l.id, bookingRef: l.bookingRef, agendaItemId: l.agendaItemId,
          arrivalDate: tripOf.get(l.bookingRef)?.arrival ?? null, departureDate: tripOf.get(l.bookingRef)?.departure ?? null,
          movementDate: l.movementDate ? iso(l.movementDate) : null, movementLabel: l.movementLabel, movementText: l.movementText,
          sheet: { tab: l.sheetTab, row: l.sheetRow, date: l.sheetDate ? iso(l.sheetDate) : null, details: l.sheetDetails, time: l.sheetTime, service: l.sheetService, text: l.sheetText },
          phones: l.phones, score: l.score === null ? null : Number(l.score),
          confidence: (l.confidence as 'HIGH' | 'MEDIUM' | null) ?? null, method: (l.method as MatchMethod | null) ?? null,
          reason: l.reason, status: l.status as LinkStatus, note: l.note,
          lineKey: keyOfLink(l), pinned: l.method === 'MANUAL',
          ticketOnly: ticket,
          // Ticket only: what the movement's tour vendor says (that is where the sync writes it).
          now: ticket
            ? { driverName: a?.tourVendorName?.trim() || null, driverPhone: a?.tourVendorPhone ?? null, fromDirectory: Boolean(a?.tourVendorId) }
            : {
              driverName: a?.driverName ?? a?.driver?.name ?? null,
              driverPhone: a?.driverPhone ?? a?.driver?.phone ?? null,
              fromDirectory: Boolean(a?.driverId || a?.vendorId),
            },
          appliedAt: l.appliedAt?.toISOString() ?? null, appliedBy: l.appliedBy, prevName: l.prevName, updatedAt: l.updatedAt.toISOString(),
          system: (() => {
            const it = l.agendaItemId ? itemOf.get(l.agendaItemId) : undefined
            if (!it) return null
            return {
              from: it.fromPoint, to: it.toPoint || it.location, meetingTime: it.meetingTime,
              service: it.serviceType ? serviceTypeShortLabel(it.serviceType) : null,
              kind: isSicType(it.serviceType) ? 'SIC' as const : isPrivateTransferType(it.serviceType) ? 'PRIVATE' as const : 'OTHER' as const,
            }
          })(),
        }
      }),
      bookingSheets,
      bookingMovements,
      fits,
      events: events.map((e): DriverSyncEventInfo => ({
        id: e.id, runId: e.runId, bookingRef: e.bookingRef, movementLabel: e.movementLabel, action: e.action as EventAction,
        fromValue: e.fromValue, toValue: e.toValue, score: e.score === null ? null : Number(e.score), detail: e.detail, actor: e.actor,
        createdAt: e.createdAt.toISOString(),
      })),
      unmatched: unmatched.slice(0, 200),
    }
  } catch (err) {
    if (isMissingTable(err)) return empty
    throw err
  }
}
