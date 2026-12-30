/**
 * File Arrival Change Report — data (QA #41).
 *
 * Which files arrive soon, and what happened to each of them in the last
 * N hours: who changed what, Apple System updates (with the file handler),
 * store updates, new TC versions, status changes and file-handler portal edits.
 *
 * Read-only. Every source is optional: a missing table is skipped, never an
 * error — the same rule as the Booking Logs page (lib/booking-logs.ts), whose
 * tables this reads.
 */
import { prisma } from '@/lib/prisma'
import { countryScope, type OperationCountry } from '@/lib/country-detection'
import { dateInTz, shiftDate } from '@/lib/reports/report-window'
import { testBookingWhere } from '@/lib/test-bookings'
import { isPlaceholderFileHandler } from '@/lib/file-handler-placeholder'
import type { ArrivalReportSettings } from './settings'

/** Who made a change. */
export type ChangeKind = 'staff' | 'apple' | 'store' | 'tc' | 'handler' | 'automation'

export const KIND_META: Record<ChangeKind, { label: string; color: string; bg: string; icon: string }> = {
  staff:      { label: 'OPS staff',          color: '#4338ca', bg: '#e0e7ff', icon: '👤' },
  apple:      { label: 'Apple System',       color: '#0369a1', bg: '#e0f2fe', icon: '🍎' },
  store:      { label: 'Aahaas store',       color: '#0f766e', bg: '#ccfbf1', icon: '🛒' },
  tc:         { label: 'New TC (OneDrive)',  color: '#9333ea', bg: '#f3e8ff', icon: '📄' },
  handler:    { label: 'File handler portal', color: '#b45309', bg: '#fef3c7', icon: '🗂️' },
  automation: { label: 'Automation',         color: '#475569', bg: '#f1f5f9', icon: '⚙️' },
}

/** Reasons a file goes to the top of the report. */
export type AttentionFlag = 'cancel' | 'amend' | 'apple' | 'sealed' | 'new' | 'soon'

export const FLAG_META: Record<AttentionFlag, { label: string; color: string; bg: string }> = {
  cancel: { label: 'Cancellation', color: '#b91c1c', bg: '#fee2e2' },
  amend:  { label: 'New TC version', color: '#7e22ce', bg: '#f3e8ff' },
  apple:  { label: 'Apple System changed it', color: '#0369a1', bg: '#e0f2fe' },
  sealed: { label: 'Changed after agenda confirmed', color: '#c2410c', bg: '#ffedd5' },
  new:    { label: 'New file', color: '#15803d', bg: '#dcfce7' },
  soon:   { label: 'Arrives within 1 day', color: '#be123c', bg: '#ffe4e6' },
}

export interface FieldChange { field: string; from: string | null; to: string | null }

export interface ReportChange {
  at: string
  kind: ChangeKind
  actor: string
  section: string
  title: string
  changes: FieldChange[]
  /** Same person + same action on the same file, folded together. */
  count: number
}

export interface ReportBooking {
  ref: string
  country: OperationCountry | null
  arrival: string
  departure: string
  daysToArrival: number
  status: string
  agent: string | null
  fileHandler: string | null
  lead: string | null
  pax: number
  changes: ReportChange[]
  flags: AttentionFlag[]
}

export interface ReportActor { name: string; kind: ChangeKind; changes: number; files: number }

export interface ArrivalReportData {
  generatedAt: string
  timezone: string
  today: string
  arrivalFrom: string
  arrivalTo: string
  since: string
  lookbackHours: number
  countries: OperationCountry[]
  bookings: ReportBooking[]
  stats: {
    arriving: number
    changedFiles: number
    changes: number
    byKind: Record<ChangeKind, number>
    attention: number
    appleFiles: number
    cancelled: number
  }
  actors: ReportActor[]
  sections: { section: string; count: number }[]
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Automatic housekeeping hidden by `hideRoutineAutomation`. */
const ROUTINE_ACTIONS = new Set([
  'auto_generated', 'flight_time_fill', 'release_held', 'release_sent', 'seal_held',
  'vn_service_all_done', 'leisure_auto',
])
const ROUTINE_ACTIVITY = new Set(['FLIGHTS_PROTECTED'])

const SECTION_LABEL: Record<string, string> = {
  overview: 'Overview', contact: 'Guest contact', passengers: 'Passengers', flights: 'Flights',
  accommodation: 'Hotels', agenda: 'Movement chart', messages: 'Messages', status: 'Status',
}
export const sectionLabel = (s: string) => SECTION_LABEL[s] ?? humanField(s)

function humanField(f: string): string {
  return f.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase())
}

const FIELD_SECTION: [RegExp, string][] = [
  [/^contact|^agent(Email|Phone|Whatsapp|Address)/i, 'contact'],
  [/^passenger|^pax|^leadGuest/i, 'passengers'],
  [/^flight/i, 'flights'],
  [/^accommodation|^hotel/i, 'accommodation'],
  [/^agenda|^itinerary/i, 'agenda'],
]
function sectionOfFields(fields: string[]): string {
  for (const [re, s] of FIELD_SECTION) if (fields.length && fields.every(f => re.test(f))) return s
  for (const [re, s] of FIELD_SECTION) if (fields.some(f => re.test(f))) return s
  return 'overview'
}

const short = (v: unknown, n = 140): string | null => {
  if (v == null || v === '') return null
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  const t = s.replace(/\s+/g, ' ').trim()
  if (/^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(t)) return t.slice(0, 10)
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

function asChanges(v: unknown): FieldChange[] {
  if (!Array.isArray(v)) return []
  return v
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object' && 'field' in c)
    .map(c => ({ field: humanField(String(c.field ?? '')), from: short(c.from), to: short(c.to) }))
    .filter(c => c.field && c.from !== c.to)
}

async function safe<T>(p: Promise<T>, fallback: T): Promise<T> {
  try { return await p } catch (err) {
    console.error('[arrival-report] source skipped:', err instanceof Error ? err.message : err)
    return fallback
  }
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** The shared automation account most background writers use. */
const isAutomationUser = (u: { name?: string | null; email?: string | null } | null | undefined) =>
  !u || u.email?.toLowerCase() === 'admin@apple.com' || /^super admin$/i.test(u.name ?? '')

const dayDiff = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

const ymd = (d: Date) => d.toISOString().slice(0, 10)

// ── Collect ──────────────────────────────────────────────────────────────────

export async function collectArrivalReport(s: ArrivalReportSettings, now: Date = new Date()): Promise<ArrivalReportData> {
  const tz = s.timezone
  const today = dateInTz(now, tz)
  const arrivalTo = shiftDate(today, s.arrivalDays)
  const since = new Date(now.getTime() - s.lookbackHours * 3_600_000)

  // ── The files: arriving today … today + N (stored as calendar dates at 00:00 UTC)
  const scope = s.countries.length
    ? Array.from(new Set(s.countries.flatMap(c => countryScope(c) ?? [c])))
    : null
  const test = await testBookingWhere('exclude')
  const rows = await prisma.booking.findMany({
    where: {
      AND: [
        { arrivalDate: { gte: new Date(`${today}T00:00:00Z`), lt: new Date(`${shiftDate(arrivalTo, 1)}T00:00:00Z`) } },
        ...(scope ? [{ operationCountry: { in: scope } }] : []),
        ...(test.clause ? [test.clause] : []),
      ],
    },
    select: {
      id: true, bookingRef: true, operationCountry: true, arrivalDate: true, departureDate: true,
      status: true, agent: true, fileHandler: true, paxAdults: true, paxChildren: true, createdAt: true,
      passengers: { select: { name: true, isLead: true }, orderBy: { isLead: 'desc' }, take: 1 },
    },
    orderBy: [{ arrivalDate: 'asc' }, { bookingRef: 'asc' }],
    take: 3000,
  })

  const byRef = new Map<string, ReportBooking & { _raw: Map<string, ReportChange>; _created: Date }>()
  for (const b of rows) {
    const arrival = ymd(b.arrivalDate)
    byRef.set(b.bookingRef, {
      ref: b.bookingRef,
      country: (b.operationCountry as OperationCountry | null) ?? null,
      arrival,
      departure: ymd(b.departureDate),
      daysToArrival: dayDiff(today, arrival),
      status: String(b.status),
      agent: b.agent,
      fileHandler: b.fileHandler && !isPlaceholderFileHandler(b.fileHandler) ? b.fileHandler.trim() : null,
      lead: b.passengers[0]?.name ?? null,
      pax: (b.paxAdults ?? 0) + (b.paxChildren ?? 0),
      changes: [],
      flags: [],
      _raw: new Map(),
      _created: b.createdAt,
    })
  }
  const refs = Array.from(byRef.keys())
  const flagSets = new Map<string, Set<AttentionFlag>>()
  const flag = (ref: string | null | undefined, f: AttentionFlag) => {
    if (!ref) return
    const set = flagSets.get(ref) ?? new Set<AttentionFlag>()
    set.add(f)
    flagSets.set(ref, set)
  }

  const add = (ref: string | null | undefined, c: Omit<ReportChange, 'count'>) => {
    const b = ref ? byRef.get(ref) : undefined
    if (!b) return
    // Fold repeats: the same person doing the same thing on the same file.
    const key = `${c.kind}|${c.actor}|${c.section}|${c.title}`
    const prev = b._raw.get(key)
    if (prev) {
      prev.count++
      if (c.at > prev.at) prev.at = c.at
      for (const ch of c.changes) {
        if (prev.changes.length < 6 && !prev.changes.some(p => p.field === ch.field && p.to === ch.to)) prev.changes.push(ch)
      }
      return
    }
    b._raw.set(key, { ...c, changes: c.changes.slice(0, 6), count: 1 })
  }

  const time = { gte: since, lte: now }

  for (const part of chunk(refs, 800)) {
    if (!part.length) continue

    // ── booking_event_logs — the detailed OPS log (agenda, hotels, flights, contact…)
    const events = await safe(prisma.bookingEventLog.findMany({
      where: { bookingRef: { in: part }, createdAt: time, NOT: { section: 'messages' } },
      select: { bookingRef: true, section: true, action: true, summary: true, changes: true, actorName: true, source: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 8000,
    }), [])
    for (const e of events) {
      if (s.hideRoutineAutomation && ROUTINE_ACTIONS.has(e.action)) continue
      const src = (e.source ?? 'user').toLowerCase()
      const kind: ChangeKind = src === 'user' ? 'staff' : 'automation'
      if (e.action === 'amended_confirmed' || e.action === 'unconfirmed') flag(e.bookingRef, 'sealed')
      add(e.bookingRef, {
        at: e.createdAt.toISOString(), kind,
        actor: e.actorName || (kind === 'staff' ? 'Unknown user' : humanField(src)),
        section: e.section, title: e.summary, changes: asChanges(e.changes),
      })
    }

    // ── activity_logs — Apple System syncs, store updates, older edits
    const acts = await safe(prisma.activityLog.findMany({
      where: { entityType: 'Booking', entityId: { in: part }, createdAt: time },
      select: { action: true, entityId: true, details: true, createdAt: true, user: { select: { name: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      take: 8000,
    }), [])
    for (const a of acts) {
      let d: Record<string, unknown> = {}
      try { d = a.details ? JSON.parse(a.details) : {} } catch { /* plain text */ }
      if (d.logged === true) continue // its detailed rows are in booking_event_logs
      if (d.guestAutomation) continue  // message switches — not a file change
      if (s.hideRoutineAutomation && ROUTINE_ACTIVITY.has(a.action)) continue
      const auto = isAutomationUser(a.user)
      const who = a.user?.name || a.user?.email || 'Unknown user'
      const at = a.createdAt.toISOString()
      const ref = a.entityId
      const op = typeof d.op === 'string' ? d.op : null
      const rawFields = Array.isArray(d.fields) ? (d.fields as unknown[]) : []
      const objs = asChanges(rawFields)
      const names = rawFields
        .map(f => typeof f === 'string' ? f : f && typeof f === 'object' && 'field' in (f as object) ? String((f as { field: unknown }).field ?? '') : '')
        .filter(f => f && f !== 'role')

      if (op === 'as_full_sync') {
        if (!names.length) continue // a check that found nothing to change
        flag(ref, 'apple')
        add(ref, {
          at, kind: 'apple',
          actor: auto ? 'Apple System (daily check)' : `Apple System · fetched by ${who}`,
          section: sectionOfFields(names),
          title: `Apple System updated ${names.slice(0, 4).map(humanField).join(', ')}${names.length > 4 ? ` +${names.length - 4} more` : ''}`,
          changes: objs,
        })
      } else if (op === 'as_watch_cancel_request' || (op ?? '').startsWith('as_watch')) {
        flag(ref, 'apple')
        flag(ref, 'cancel')
        add(ref, { at, kind: 'apple', actor: auto ? 'Apple System' : `Apple System · ${who}`, section: 'status', title: 'Apple System: cancellation requested', changes: objs })
      } else if (op === 'b2c_store_update') {
        add(ref, {
          at, kind: 'store', actor: auto ? 'Aahaas store (auto)' : `Aahaas store · applied by ${who}`,
          section: sectionOfFields(names),
          title: names.length ? `Store update: ${names.slice(0, 4).map(humanField).join(', ')}` : 'Store update applied',
          changes: objs,
        })
      } else if (typeof d.section === 'string' && typeof d.summary === 'string') {
        add(ref, { at, kind: auto ? 'automation' : 'staff', actor: auto ? 'System' : who, section: d.section, title: d.summary, changes: asChanges(d.changes) })
      } else if (names.length) {
        add(ref, {
          at, kind: auto ? 'automation' : 'staff', actor: auto ? 'System' : who,
          section: sectionOfFields(names),
          title: `Edited ${names.slice(0, 4).map(humanField).join(', ')}${names.length > 4 ? ` +${names.length - 4}` : ''}`,
          changes: objs,
        })
      } else if (a.action === 'BOOKING_CREATED') {
        add(ref, { at, kind: auto ? 'automation' : 'staff', actor: auto ? 'Import' : who, section: 'overview', title: 'File created', changes: [] })
      } else if (a.action !== 'BOOKING_UPDATED') {
        add(ref, { at, kind: auto ? 'automation' : 'staff', actor: auto ? 'System' : who, section: 'overview', title: humanField(a.action.toLowerCase()), changes: [] })
      }
    }

    // ── status_events + booking_versions
    const [status, versions] = await Promise.all([
      safe(prisma.statusEvent.findMany({
        where: { booking: { bookingRef: { in: part } }, createdAt: time },
        select: { fromState: true, toState: true, note: true, createdAt: true, actor: { select: { name: true, email: true } }, booking: { select: { bookingRef: true } } },
        orderBy: { createdAt: 'desc' }, take: 4000,
      }), []),
      safe(prisma.bookingVersion.findMany({
        where: { booking: { bookingRef: { in: part } }, createdAt: time },
        select: { versionNo: true, source: true, amendmentNote: true, createdById: true, createdAt: true, booking: { select: { bookingRef: true } } },
        orderBy: { createdAt: 'desc' }, take: 4000,
      }), []),
    ])
    for (const e of status) {
      const ref = e.booking.bookingRef
      const to = String(e.toState)
      if (to === 'CANCELLED' || to === 'PENDING_CANCELLATION') flag(ref, 'cancel')
      const auto = isAutomationUser(e.actor)
      add(ref, {
        at: e.createdAt.toISOString(), kind: auto ? 'automation' : 'staff', actor: auto ? 'System' : (e.actor?.name || 'Unknown user'),
        section: 'status', title: `Status → ${humanField(to.toLowerCase())}`,
        changes: [{ field: 'Status', from: e.fromState ? humanField(String(e.fromState).toLowerCase()) : null, to: humanField(to.toLowerCase()) }],
      })
    }
    const verUsers = Array.from(new Set(versions.map(v => v.createdById)))
    const users = verUsers.length
      ? await safe(prisma.user.findMany({ where: { id: { in: verUsers } }, select: { id: true, name: true, email: true } }), [])
      : []
    const userOf = new Map(users.map(u => [u.id, u]))
    for (const v of versions) {
      const ref = v.booking.bookingRef
      const src = (v.source ?? '').toLowerCase()
      const u = userOf.get(v.createdById)
      const note = short(v.amendmentNote, 220)
      if (v.versionNo > 1) flag(ref, 'amend')
      const kind: ChangeKind = src === 'onedrive' || src === 'email' || src === 'mail' ? 'tc'
        : src === 'b2c' ? 'store'
          : /^as|apple/.test(src) ? 'apple'
            : isAutomationUser(u) ? 'automation' : 'staff'
      if (kind === 'apple') flag(ref, 'apple')
      add(ref, {
        at: v.createdAt.toISOString(), kind,
        actor: kind === 'tc' ? `New TC via ${src === 'onedrive' ? 'OneDrive' : 'email'}` : kind === 'store' ? 'Aahaas store' : kind === 'apple' ? 'Apple System' : (u?.name || 'System'),
        section: 'overview',
        title: v.versionNo === 1 ? 'File created (V1)' : `Amendment — version V${v.versionNo}`,
        changes: note ? [{ field: 'Note', from: null, to: note }] : [],
      })
    }

    // ── file_handler_logs — edits made in the File Handler portal
    const fh = await safe(prisma.fileHandlerLog.findMany({
      where: { bookingRef: { in: part }, createdAt: time, action: { not: 'LOGIN' } },
      select: { action: true, bookingRef: true, details: true, fileHandlerName: true, createdAt: true },
      orderBy: { createdAt: 'desc' }, take: 4000,
    }), [])
    for (const r of fh) {
      add(r.bookingRef, {
        at: r.createdAt.toISOString(), kind: 'handler', actor: `${r.fileHandlerName} (file handler)`,
        section: 'flights', title: humanField(r.action.toLowerCase()),
        changes: r.details ? [{ field: 'Detail', from: null, to: short(r.details, 200) }] : [],
      })
    }
  }

  // ── Finish each file
  const actorMap = new Map<string, ReportActor & { _files: Set<string> }>()
  const sectionMap = new Map<string, number>()
  const byKind: Record<ChangeKind, number> = { staff: 0, apple: 0, store: 0, tc: 0, handler: 0, automation: 0 }
  let changes = 0

  const bookings: ReportBooking[] = []
  for (const b of Array.from(byRef.values())) {
    const list = Array.from(b._raw.values()).sort((x, y) => y.at.localeCompare(x.at))
    if (b._created >= since) flag(b.ref, 'new')
    if (list.length && b.daysToArrival <= 1) flag(b.ref, 'soon')
    for (const c of list) {
      changes += c.count
      byKind[c.kind] += c.count
      sectionMap.set(c.section, (sectionMap.get(c.section) ?? 0) + c.count)
      const key = `${c.kind}|${c.actor}`
      const a = actorMap.get(key) ?? { name: c.actor, kind: c.kind, changes: 0, files: 0, _files: new Set<string>() }
      a.changes += c.count
      a._files.add(b.ref)
      actorMap.set(key, a)
    }
    const order: AttentionFlag[] = ['cancel', 'amend', 'apple', 'sealed', 'new', 'soon']
    const flags = order.filter(f => flagSets.get(b.ref)?.has(f))
    const { _raw, _created, ...rest } = b
    void _raw; void _created
    bookings.push({ ...rest, changes: list, flags })
  }

  const actors = Array.from(actorMap.values())
    .map(({ _files, ...a }) => ({ ...a, files: _files.size }))
    .sort((a, b) => b.changes - a.changes)

  const changed = bookings.filter(b => b.changes.length)
  return {
    generatedAt: now.toISOString(),
    timezone: tz,
    today,
    arrivalFrom: today,
    arrivalTo,
    since: since.toISOString(),
    lookbackHours: s.lookbackHours,
    countries: s.countries,
    bookings,
    stats: {
      arriving: bookings.filter(b => b.status !== 'CANCELLED').length,
      changedFiles: changed.length,
      changes,
      byKind,
      attention: changed.filter(b => b.flags.length > 0).length,
      appleFiles: changed.filter(b => b.flags.includes('apple')).length,
      cancelled: changed.filter(b => b.flags.includes('cancel')).length,
    },
    actors,
    sections: Array.from(sectionMap.entries()).map(([section, count]) => ({ section, count })).sort((a, b) => b.count - a.count),
  }
}
