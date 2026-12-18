/**
 * Complaints hub — reads and writes of `ops_complaints` / `ops_complaint_events`.
 *
 * Raw SQL on purpose (same as te_call_followups / staff_notes): the tables are
 * created by prisma/sql/2026-12-03-ops-complaints.sql and the page must keep
 * loading — showing a setup hint — on a server where that has not run yet.
 */
import { Prisma } from '@prisma/client'
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import { patchTeAlert } from '@/lib/te/call-followup'
import { clockInTz } from '@/lib/reports/report-window'
import { loadTestBookings, testBookingGuestBlockRefs } from '@/lib/test-bookings'
import {
  COMPLAINT_SOURCES, SEVERITY_RANK,
  type Complaint, type ComplaintEvent, type ComplaintKind, type ComplaintSeverity, type ComplaintSource, type ComplaintStats, type ComplaintStatus,
} from './types'

export const COMPLAINTS_NOT_INSTALLED =
  'The Complaints tables are not created on this database yet — run prisma/sql/apply-ops-complaints.sh.'

export function isMissingComplaintsTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string; meta?: { code?: string } }
  return e?.code === 'P2021' || e?.meta?.code === '1146' ||
    /ops_complaint(s|_events).*(doesn'?t exist|does not exist)|1146/i.test(e?.message ?? '')
}

export class ComplaintError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

interface Row {
  id: string; sourceKey: string; source: string; bookingRef: string | null; guestName: string | null
  phone: string | null; country: string | null; category: string; severity: string; title: string
  details: string | null; quote: string | null; team: string | null; status: string; raisedAt: Date
  ackByName: string | null; ackAt: Date | null; ackNote: string | null
  resolvedByName: string | null; resolvedAt: Date | null; resolutionNote: string | null
  repeatCount: number | bigint; notifyState: string | null; notifiedAt: Date | null
  kind?: string | null
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)
const BASE_COLS = `id, sourceKey, source, bookingRef, guestName, phone, country, category, severity, title,
  details, quote, team, status, raisedAt, ackByName, ackAt, ackNote, resolvedByName, resolvedAt, resolutionNote,
  repeatCount, notifyState, notifiedAt`

/**
 * `ops_complaints.kind` — 'complaint' | 'request' (2026-12-18). A guest REQUEST
 * from the AI WhatsApp chat ("send the driver number", "flight delayed, move my
 * pickup") is not a complaint: it lives in its own "Guest requests" section.
 * Added by prisma/sql/2026-12-18-ops-complaints-kind.sql; until that runs every
 * row reads as a complaint and nothing is filed as a request (probed, cached).
 */
let kindColumn: { at: number; present: boolean } | null = null
export async function hasKindColumn(): Promise<boolean> {
  const ttl = kindColumn?.present ? 60 * 60_000 : 2 * 60_000
  if (kindColumn && Date.now() - kindColumn.at < ttl) return kindColumn.present
  let present = false
  try {
    const rows = await prisma.$queryRaw<{ n: bigint | number }[]>`
      SELECT COUNT(*) AS n FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ops_complaints' AND COLUMN_NAME = 'kind'`
    present = Number(rows[0]?.n ?? 0) > 0
  } catch { present = false }
  kindColumn = { at: Date.now(), present }
  return present
}

async function colsSql(): Promise<Prisma.Sql> {
  return Prisma.raw(`${BASE_COLS}, ${(await hasKindColumn()) ? 'kind' : "'complaint' AS kind"}`)
}

function toPublic(r: Row): Complaint {
  return {
    id: r.id,
    source: (COMPLAINT_SOURCES.includes(r.source as ComplaintSource) ? r.source : 'AI_CALL') as ComplaintSource,
    sourceKey: r.sourceKey,
    bookingRef: r.bookingRef,
    guestName: r.guestName,
    phone: r.phone,
    country: r.country,
    category: r.category,
    severity: (['high', 'medium', 'low'].includes(r.severity) ? r.severity : 'medium') as ComplaintSeverity,
    title: r.title,
    details: r.details,
    quote: r.quote,
    team: r.team,
    status: (['OPEN', 'ACKNOWLEDGED', 'RESOLVED'].includes(r.status) ? r.status : 'OPEN') as ComplaintStatus,
    raisedAt: new Date(r.raisedAt).toISOString(),
    ackByName: r.ackByName,
    ackAt: iso(r.ackAt),
    ackNote: r.ackNote,
    resolvedByName: r.resolvedByName,
    resolvedAt: iso(r.resolvedAt),
    resolutionNote: r.resolutionNote,
    repeatCount: Number(r.repeatCount ?? 1),
    notifyState: r.notifyState,
    notifiedAt: iso(r.notifiedAt),
    kind: r.kind === 'request' ? 'request' : 'complaint',
  }
}

// ─── Insert (from the sweep) ─────────────────────────────────────────────────

export interface NewComplaint {
  sourceKey: string
  source: ComplaintSource
  bookingRef: string | null
  guestName: string | null
  phone: string | null
  country: string | null
  category: string
  severity: ComplaintSeverity
  title: string
  details: string | null
  quote: string | null
  team: string | null
  status?: ComplaintStatus
  raisedAt: Date
  notifyState: 'pending' | 'skipped'
  /** 'request' only lands when the kind column exists (else it is filed as a complaint, as before). */
  kind?: ComplaintKind
}

/** INSERT IGNORE on sourceKey. Returns the new id, or null when it already existed. */
export async function insertComplaint(c: NewComplaint): Promise<string | null> {
  const id = randomUUID()
  const now = new Date()
  const kind: ComplaintKind = c.kind === 'request' && (await hasKindColumn()) ? 'request' : 'complaint'
  const n = kind === 'request'
    ? await prisma.$executeRaw`
    INSERT IGNORE INTO ops_complaints
      (id, sourceKey, source, kind, bookingRef, guestName, phone, country, category, severity, title, details, quote,
       team, status, raisedAt, notifyState, createdAt, updatedAt)
    VALUES
      (${id}, ${c.sourceKey}, ${c.source}, 'request', ${c.bookingRef}, ${c.guestName?.slice(0, 250) ?? null}, ${c.phone},
       ${c.country}, ${c.category}, ${c.severity}, ${c.title.slice(0, 250)}, ${c.details}, ${c.quote},
       ${c.team}, ${c.status ?? 'OPEN'}, ${c.raisedAt}, ${c.notifyState}, ${now}, ${now})`
    : await prisma.$executeRaw`
    INSERT IGNORE INTO ops_complaints
      (id, sourceKey, source, bookingRef, guestName, phone, country, category, severity, title, details, quote,
       team, status, raisedAt, notifyState, createdAt, updatedAt)
    VALUES
      (${id}, ${c.sourceKey}, ${c.source}, ${c.bookingRef}, ${c.guestName?.slice(0, 250) ?? null}, ${c.phone},
       ${c.country}, ${c.category}, ${c.severity}, ${c.title.slice(0, 250)}, ${c.details}, ${c.quote},
       ${c.team}, ${c.status ?? 'OPEN'}, ${c.raisedAt}, ${c.notifyState}, ${now}, ${now})`
  if (!n) return null
  await addEvent(id, 'raised', null, null, null, { source: c.source, ...(kind === 'request' ? { kind } : {}) })
  return id
}

export async function sourceKeysExisting(keys: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < keys.length; i += 500) {
    const chunk = keys.slice(i, i + 500)
    if (!chunk.length) continue
    const rows = await prisma.$queryRaw<{ sourceKey: string }[]>`
      SELECT sourceKey FROM ops_complaints WHERE sourceKey IN (${Prisma.join(chunk)})`
    for (const r of rows) out.add(r.sourceKey)
  }
  return out
}

/** An unresolved WhatsApp complaint (or request) from the same phone, same category, raised recently. */
export async function findRecentOpenByPhone(
  phone: string, category: string, sinceHours = 12, kind: ComplaintKind = 'complaint',
): Promise<{ id: string; severity: string } | null> {
  const since = new Date(Date.now() - sinceHours * 3600_000)
  const kindSql = (await hasKindColumn()) ? Prisma.sql`AND kind = ${kind}` : Prisma.empty
  const rows = await prisma.$queryRaw<{ id: string; severity: string }[]>`
    SELECT id, severity FROM ops_complaints
     WHERE phone = ${phone} AND source = 'WHATSAPP' AND category = ${category}
       AND status <> 'RESOLVED' AND raisedAt >= ${since} ${kindSql}
     ORDER BY raisedAt DESC LIMIT 1`
  return rows[0] ?? null
}

/** The guest said it again — fold it into the open case instead of a new one. */
export async function bumpRepeat(id: string, text: string, severity: ComplaintSeverity, currentSeverity: string): Promise<void> {
  const worse = SEVERITY_RANK[severity] < (SEVERITY_RANK[currentSeverity as ComplaintSeverity] ?? 1) ? severity : currentSeverity
  await prisma.$executeRaw`
    UPDATE ops_complaints SET repeatCount = repeatCount + 1, severity = ${worse}, updatedAt = ${new Date()}
     WHERE id = ${id}`
  await addEvent(id, 'repeat', null, null, text.slice(0, 2000), null)
}

export async function addEvent(
  complaintId: string, kind: string, byId: string | null, byName: string | null,
  note: string | null, meta: Record<string, unknown> | null,
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO ops_complaint_events (id, complaintId, kind, byId, byName, note, meta, createdAt)
    VALUES (${randomUUID()}, ${complaintId}, ${kind}, ${byId}, ${byName}, ${note},
            ${meta ? JSON.stringify(meta) : null}, ${new Date()})`
}

// ─── Reads ───────────────────────────────────────────────────────────────────

export interface ListFilters {
  start: Date
  end: Date
  source?: ComplaintSource | null
  status?: ComplaintStatus | 'ACTIVE' | null
  severity?: ComplaintSeverity | null
  team?: string | null
  q?: string | null
  /** null = every country. */
  countries?: string[] | null
  /** Country picked on the board (on top of the viewer's scope): stored values, or 'NONE' = no country. */
  pickCountry?: string[] | 'NONE' | null
  /**
   * Complaints on bookings in the test-booking register: 'exclude' (default —
   * every reader: board, carried-over, digest, daily report) · 'include' · 'only'.
   */
  tests?: 'exclude' | 'include' | 'only'
  /**
   * Also list complaints raised BEFORE the window that are still not resolved
   * (the board's "today" view: a pending complaint belongs to the current day,
   * not only to the day it was raised — 2026-12-18).
   */
  withPending?: boolean
  /** Complaints (default — every reader: board, digest, daily report), guest requests, or both. */
  kind?: ComplaintKind | 'all'
}

/**
 * Refs whose complaints count as test-booking complaints: the OPS bookingRefs of
 * registered test bookings plus the register keys themselves (IS48715, AHS14999).
 * Read on every list, so a booking marked as a test AFTER its complaint was filed
 * drops off too, and releasing the mark brings it back. Never throws — if the
 * register cannot be read nothing is hidden (fail-open, like every other list).
 */
export async function testComplaintRefs(): Promise<string[]> {
  try {
    const [refs, set] = await Promise.all([testBookingGuestBlockRefs(), loadTestBookings()])
    return Array.from(new Set([...refs, ...Array.from(set.marks.keys())].map(r => r.trim().toUpperCase()).filter(Boolean)))
  } catch (err) {
    console.error('[complaints] test-booking refs unreadable, hiding nothing:', err)
    return []
  }
}

function testsSql(mode: ListFilters['tests'], refs: string[]): Prisma.Sql | null {
  if (mode === 'include') return null
  if (mode === 'only') return refs.length ? Prisma.sql`UPPER(bookingRef) IN (${Prisma.join(refs)})` : Prisma.sql`1 = 0`
  return refs.length ? Prisma.sql`(bookingRef IS NULL OR UPPER(bookingRef) NOT IN (${Prisma.join(refs)}))` : null
}

/**
 * "Guest has not allowed AI calls on …" — the call bot's calls_not_allowed alert
 * (guest never tapped "Allow calls"). A call-permission notice, not a complaint:
 * the sweep no longer files it, and rows filed before that are hidden on read.
 */
export const NOT_ALLOWED_TITLE_PREFIX = 'Guest has not allowed AI calls'
const NOT_ALLOWED_SQL = Prisma.sql`title NOT LIKE ${`${NOT_ALLOWED_TITLE_PREFIX}%`}`

function whereSql(f: ListFilters, testRefs: string[], withWindow = true, kindPresent = false): Prisma.Sql {
  const parts: Prisma.Sql[] = [NOT_ALLOWED_SQL]
  const kind = f.kind ?? 'complaint'
  if (kind !== 'all') {
    if (kindPresent) parts.push(Prisma.sql`kind = ${kind}`)
    else if (kind === 'request') parts.push(Prisma.sql`1 = 0`)
  }
  const tests = testsSql(f.tests ?? 'exclude', testRefs)
  if (tests) parts.push(tests)
  if (withWindow) {
    parts.push(f.withPending
      ? Prisma.sql`((raisedAt >= ${f.start} AND raisedAt < ${f.end}) OR (raisedAt < ${f.start} AND status <> 'RESOLVED'))`
      : Prisma.sql`raisedAt >= ${f.start} AND raisedAt < ${f.end}`)
  }
  if (f.source) parts.push(Prisma.sql`source = ${f.source}`)
  if (f.status === 'ACTIVE') parts.push(Prisma.sql`status <> 'RESOLVED'`)
  else if (f.status) parts.push(Prisma.sql`status = ${f.status}`)
  if (f.severity) parts.push(Prisma.sql`severity = ${f.severity}`)
  if (f.team === '__none') parts.push(Prisma.sql`team IS NULL`)
  else if (f.team) parts.push(Prisma.sql`team = ${f.team}`)
  if (f.countries) {
    parts.push(f.countries.length
      ? Prisma.sql`(country IN (${Prisma.join(f.countries)}) OR country IS NULL)`
      : Prisma.sql`country IS NULL`)
  }
  if (f.pickCountry === 'NONE') parts.push(Prisma.sql`country IS NULL`)
  else if (f.pickCountry?.length) parts.push(Prisma.sql`country IN (${Prisma.join(f.pickCountry)})`)
  const q = f.q?.trim()
  if (q) {
    const like = `%${q.replace(/[%_]/g, m => `\\${m}`)}%`
    parts.push(Prisma.sql`(bookingRef LIKE ${like} OR guestName LIKE ${like} OR title LIKE ${like}
      OR details LIKE ${like} OR quote LIKE ${like} OR phone LIKE ${like})`)
  }
  return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, ' AND ')}` : Prisma.empty
}

const refsFor = (f: ListFilters) => (f.tests === 'include' ? Promise.resolve([]) : testComplaintRefs())

export async function listComplaints(f: ListFilters, limit = 500): Promise<Complaint[]> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT ${await colsSql()} FROM ops_complaints ${whereSql(f, await refsFor(f), true, await hasKindColumn())}
     ORDER BY FIELD(status, 'OPEN', 'ACKNOWLEDGED', 'RESOLVED'), FIELD(severity, 'high', 'medium', 'low'), raisedAt DESC
     LIMIT ${limit}`
  return rows.map(toPublic)
}

/** Still-unresolved complaints raised before the window (scope filters apply, window does not). */
export async function listCarriedOpen(f: ListFilters, limit = 100): Promise<Complaint[]> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT ${await colsSql()} FROM ops_complaints
      ${whereSql({ ...f, status: 'ACTIVE', source: f.source, severity: null, q: null }, await refsFor(f), false, await hasKindColumn())}
      AND raisedAt < ${f.start}
     ORDER BY FIELD(severity, 'high', 'medium', 'low'), raisedAt ASC
     LIMIT ${limit}`
  return rows.map(toPublic)
}

export async function getComplaint(id: string): Promise<Complaint | null> {
  const rows = await prisma.$queryRaw<Row[]>`SELECT ${await colsSql()} FROM ops_complaints WHERE id = ${id} LIMIT 1`
  return rows[0] ? toPublic(rows[0]) : null
}

export async function listEvents(id: string): Promise<ComplaintEvent[]> {
  const rows = await prisma.$queryRaw<{ id: string; kind: string; byName: string | null; note: string | null; meta: unknown; createdAt: Date }[]>`
    SELECT id, kind, byName, note, meta, createdAt FROM ops_complaint_events
     WHERE complaintId = ${id} ORDER BY createdAt ASC LIMIT 200`
  return rows.map(r => ({
    id: r.id,
    kind: r.kind,
    byName: r.byName,
    note: r.note,
    meta: typeof r.meta === 'string' ? safeJson(r.meta) : (r.meta as Record<string, unknown> | null),
    createdAt: new Date(r.createdAt).toISOString(),
  }))
}

function safeJson(s: string): Record<string, unknown> | null {
  try { return JSON.parse(s) as Record<string, unknown> } catch { return null }
}

function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = xs.slice().sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2)
}

export function computeStats(items: Complaint[], carriedOpen: number, timezone: string): ComplaintStats {
  const bySource = { AI_CALL: 0, FORM: 0, WHATSAPP: 0 } as Record<ComplaintSource, number>
  const cats = new Map<string, number>()
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, high: 0, medium: 0, low: 0 }))
  const ack: number[] = []
  const res: number[] = []
  for (const c of items) {
    bySource[c.source]++
    cats.set(c.category, (cats.get(c.category) ?? 0) + 1)
    const h = clockInTz(new Date(c.raisedAt), timezone).hour
    hourly[h][c.severity]++
    const raised = Date.parse(c.raisedAt)
    if (c.ackAt) ack.push(Math.max(0, (Date.parse(c.ackAt) - raised) / 60000))
    if (c.resolvedAt) res.push(Math.max(0, (Date.parse(c.resolvedAt) - raised) / 60000))
  }
  return {
    total: items.length,
    open: items.filter(c => c.status === 'OPEN').length,
    acknowledged: items.filter(c => c.status === 'ACKNOWLEDGED').length,
    resolved: items.filter(c => c.status === 'RESOLVED').length,
    high: items.filter(c => c.severity === 'high').length,
    bySource,
    byCategory: Array.from(cats, ([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count),
    medianAckMin: median(ack),
    medianResolveMin: median(res),
    carriedOpen,
    hourly,
  }
}

// ─── Actions ─────────────────────────────────────────────────────────────────

export interface ActionInput {
  id: string
  action: 'ack' | 'resolve' | 'reopen' | 'assign' | 'note' | 'kind'
  note: string | null
  team?: string | null
  /** action 'kind': move it to Complaints or Guest requests. */
  kind?: ComplaintKind
  user: { id: string | null; name: string | null }
}

/** For AI-call complaints, mirror the status onto the call server's alert. Best effort. */
async function syncCallAlert(c: Complaint, status: 'ack' | 'resolved', note: string | null): Promise<boolean | null> {
  if (c.source !== 'AI_CALL') return null
  const m = /^call:(\d+)$/.exec(c.sourceKey)
  if (!m) return null
  const body: Record<string, unknown> = { status }
  if (status === 'resolved' && note) body.resolution_note = note
  return patchTeAlert(Number(m[1]), body)
}

export async function applyComplaintAction(input: ActionInput): Promise<{ complaint: Complaint; alertSynced: boolean | null }> {
  const c = await getComplaint(input.id)
  if (!c) throw new ComplaintError('Complaint not found', 404)
  const now = new Date()
  const { user, note } = input
  let alertSynced: boolean | null = null

  switch (input.action) {
    case 'ack': {
      if (c.status === 'RESOLVED') throw new ComplaintError('Already resolved — reopen it first.')
      if (c.status === 'OPEN') {
        await prisma.$executeRaw`
          UPDATE ops_complaints SET status = 'ACKNOWLEDGED', ackById = ${user.id}, ackByName = ${user.name},
                 ackAt = ${now}, ackNote = ${note}, updatedAt = ${now}
           WHERE id = ${c.id} AND status = 'OPEN'`
        alertSynced = await syncCallAlert(c, 'ack', note)
      } else if (note) {
        await prisma.$executeRaw`UPDATE ops_complaints SET ackNote = ${note}, updatedAt = ${now} WHERE id = ${c.id}`
      }
      break
    }
    case 'resolve': {
      if (!note) throw new ComplaintError('Write what was done to resolve it.')
      if (c.status === 'RESOLVED') throw new ComplaintError('Already resolved.')
      // Resolving straight from Open counts as the acknowledge too.
      await prisma.$executeRaw`
        UPDATE ops_complaints SET status = 'RESOLVED',
               ackById = COALESCE(ackById, ${user.id}), ackByName = COALESCE(ackByName, ${user.name}),
               ackAt = COALESCE(ackAt, ${now}),
               resolvedById = ${user.id}, resolvedByName = ${user.name}, resolvedAt = ${now},
               resolutionNote = ${note}, updatedAt = ${now}
         WHERE id = ${c.id}`
      alertSynced = await syncCallAlert(c, 'resolved', note)
      break
    }
    case 'reopen': {
      if (c.status !== 'RESOLVED') throw new ComplaintError('Only a resolved complaint can be reopened.')
      await prisma.$executeRaw`
        UPDATE ops_complaints SET status = 'ACKNOWLEDGED', resolvedById = NULL, resolvedByName = NULL,
               resolvedAt = NULL, resolutionNote = NULL, updatedAt = ${now}
         WHERE id = ${c.id}`
      alertSynced = await syncCallAlert(c, 'ack', null)
      break
    }
    case 'assign': {
      await prisma.$executeRaw`UPDATE ops_complaints SET team = ${input.team ?? null}, updatedAt = ${now} WHERE id = ${c.id}`
      break
    }
    case 'kind': {
      const to = input.kind === 'request' ? 'request' : 'complaint'
      if (!(await hasKindColumn())) throw new ComplaintError('Guest requests are not set up on this database yet.')
      if (c.kind === to) throw new ComplaintError(to === 'request' ? 'Already a guest request.' : 'Already a complaint.')
      await prisma.$executeRaw`UPDATE ops_complaints SET kind = ${to}, updatedAt = ${now} WHERE id = ${c.id}`
      break
    }
    case 'note': {
      if (!note) throw new ComplaintError('Write a note first.')
      await prisma.$executeRaw`UPDATE ops_complaints SET updatedAt = ${now} WHERE id = ${c.id}`
      break
    }
  }

  await addEvent(c.id, input.action, user.id, user.name, note,
    input.action === 'assign' ? { from: c.team, to: input.team ?? null }
      : input.action === 'kind' ? { from: c.kind, to: input.kind === 'request' ? 'request' : 'complaint' }
      : alertSynced === false ? { alertSync: 'failed' } : null)
  const next = await getComplaint(c.id)
  return { complaint: next!, alertSynced }
}

// ─── Notify bookkeeping ──────────────────────────────────────────────────────

export async function pendingNotifications(limit = 20): Promise<Complaint[]> {
  // No team alert for a test booking's complaint (it stays 'pending', unsent, and is hidden on the board).
  const tests = testsSql('exclude', await testComplaintRefs()) ?? Prisma.sql`1 = 1`
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT ${await colsSql()} FROM ops_complaints WHERE notifyState = 'pending' AND ${NOT_ALLOWED_SQL} AND ${tests} ORDER BY raisedAt ASC LIMIT ${limit}`
  return rows.map(toPublic)
}

/** Claim a pending notification — only one worker wins. */
export async function claimNotification(id: string, force = false): Promise<boolean> {
  const n = force
    ? await prisma.$executeRaw`UPDATE ops_complaints SET notifyState = 'sending' WHERE id = ${id} AND (notifyState IS NULL OR notifyState <> 'sending')`
    : await prisma.$executeRaw`UPDATE ops_complaints SET notifyState = 'sending' WHERE id = ${id} AND notifyState = 'pending'`
  return n === 1
}

export async function finishNotification(id: string, state: string, log: Record<string, unknown>): Promise<void> {
  const now = new Date()
  await prisma.$executeRaw`
    UPDATE ops_complaints SET notifyState = ${state}, notifiedAt = ${now}, notifyLog = ${JSON.stringify(log)}, updatedAt = ${now}
     WHERE id = ${id}`
}

export async function setNotifySkipped(id: string): Promise<void> {
  await prisma.$executeRaw`UPDATE ops_complaints SET notifyState = 'skipped' WHERE id = ${id} AND notifyState = 'pending'`
}
