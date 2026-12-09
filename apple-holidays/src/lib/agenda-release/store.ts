/**
 * Agenda Release — persistence and read views (server only, no PDF / mail code,
 * so the agenda page, AI Messages and Guest Reach can load it cheaply).
 * Sending lives in ./engine.ts. Vocabulary in ./shared.ts.
 */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { readAgendaSeals } from '@/lib/agenda-confirm'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { guestAutoOffRefs } from '@/lib/guest-auto-switches'
import { getFlightOnlyMarks } from '@/lib/b2b-flight-only'
import { assessReach, loadDirectory, loadExtras, loadRoutes } from '@/lib/reconfirmation/reach'
import { localDate, localHour, tzOffsetMin } from '@/lib/reconfirmation/store'
import {
  DEFAULT_RELEASE_SETTINGS, LEGACY_SWITCH_KEY, RELEASE_ENGINE_KEY, RELEASE_KEY_PREFIX, RELEASE_SETTINGS_KEY,
  deriveRelease, emptyRecord, legacySentKey, shiftYmd,
  type ManualAgendaSend, type ReleaseEvent, type ReleaseFacts, type ReleaseRecord, type ReleaseSettings, type ReleaseView,
} from './shared'

const keyOf = (ref: string) => `${RELEASE_KEY_PREFIX}${ref.trim().toUpperCase()}`
const CANCELLED = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']

function parseJson<T>(v: string | null | undefined): T | null {
  if (!v) return null
  try { return JSON.parse(v) as T } catch { return null }
}

// ─── Settings ────────────────────────────────────────────────────────────────

const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d
}

export function normaliseReleaseSettings(r: Partial<ReleaseSettings> | null | undefined, legacyOff = false): ReleaseSettings {
  const x = r ?? {}
  const d = DEFAULT_RELEASE_SETTINGS
  const envLead = Number(process.env.AGENDA_AUTO_EMAIL_LEAD_DAYS)
  const leadDays = clamp(x.leadDays, 1, 14, Number.isFinite(envLead) && envLead > 0 ? envLead : d.leadDays)
  const sendFrom = clamp(x.sendFrom, 0, 22, d.sendFrom)
  let sendUntil = clamp(x.sendUntil, 1, 24, d.sendUntil)
  if (sendUntil <= sendFrom) sendUntil = Math.min(24, sendFrom + 1)
  return {
    enabled: !legacyOff,
    email: x.email !== false,
    whatsapp: x.whatsapp !== false,
    leadDays,
    lastDay: clamp(x.lastDay, 0, leadDays, d.lastDay),
    sendFrom,
    sendUntil,
    drivers: x.drivers === 'ALL' || x.drivers === 'NONE' ? x.drivers : 'VIETNAM',
    resendOnChange: x.resendOnChange !== false,
    updatedAt: x.updatedAt ?? null,
    updatedBy: x.updatedBy ?? null,
  }
}

export async function getReleaseSettings(): Promise<ReleaseSettings> {
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: [RELEASE_SETTINGS_KEY, LEGACY_SWITCH_KEY] } } }).catch(() => [])
  const raw = rows.find(r => r.key === RELEASE_SETTINGS_KEY)?.value
  const legacy = rows.find(r => r.key === LEGACY_SWITCH_KEY)?.value
  return normaliseReleaseSettings(parseJson<Partial<ReleaseSettings>>(raw), legacy === 'false')
}

export async function saveReleaseSettings(next: Partial<ReleaseSettings>, by: string): Promise<ReleaseSettings> {
  const cur = await getReleaseSettings()
  const merged = normaliseReleaseSettings({ ...cur, ...next, updatedAt: new Date().toISOString(), updatedBy: by }, next.enabled === undefined ? !cur.enabled : !next.enabled)
  const value = JSON.stringify(merged)
  await prisma.systemSetting.upsert({ where: { key: RELEASE_SETTINGS_KEY }, update: { value }, create: { key: RELEASE_SETTINGS_KEY, value } })
  const sw = merged.enabled ? 'true' : 'false'
  await prisma.systemSetting.upsert({ where: { key: LEGACY_SWITCH_KEY }, update: { value: sw }, create: { key: LEGACY_SWITCH_KEY, value: sw } })
  return merged
}

// ─── Records ─────────────────────────────────────────────────────────────────

function parseRecord(ref: string, v: string | null | undefined): ReleaseRecord {
  const j = parseJson<Partial<ReleaseRecord>>(v)
  if (!j) return emptyRecord(ref)
  return {
    ...emptyRecord(ref), ...j, ref,
    sends: Array.isArray(j.sends) ? j.sends : [],
    manual: Array.isArray(j.manual) ? j.manual : [],
    events: Array.isArray(j.events) ? j.events : [],
  }
}

export async function readRecord(ref: string): Promise<ReleaseRecord> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(ref) } }).catch(() => null)
  return parseRecord(ref.trim().toUpperCase(), row?.value)
}

export async function readRecords(refs: string[]): Promise<Map<string, ReleaseRecord>> {
  const out = new Map<string, ReleaseRecord>()
  const keys = Array.from(new Set(refs.map(keyOf)))
  if (!keys.length) return out
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } } }).catch(() => [])
  for (const r of rows) {
    const ref = r.key.slice(RELEASE_KEY_PREFIX.length)
    out.set(ref, parseRecord(ref, r.value))
  }
  return out
}

export async function saveRecord(rec: ReleaseRecord): Promise<void> {
  rec.sends = rec.sends.slice(0, 10)
  rec.manual = rec.manual.slice(0, 20)
  rec.events = rec.events.slice(0, 40)
  const key = keyOf(rec.ref)
  const value = JSON.stringify(rec)
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
}

export function addReleaseEvent(rec: ReleaseRecord, kind: ReleaseEvent['kind'], text: string): void {
  rec.events.unshift({ at: new Date().toISOString(), kind, text: text.slice(0, 300) })
}

/**
 * The Send Movement Chart modal reports each staff send here, so the
 * automatic copy does not land on top of one a person already sent of the
 * same confirmed chart. Never throws — a send must not fail on bookkeeping.
 */
export async function recordManualAgendaSend(ref: string, m: Omit<ManualAgendaSend, 'at' | 'fingerprint'>): Promise<void> {
  try {
    const seals = await readAgendaSeals([ref])
    const seal = seals.get(ref.trim().toUpperCase())
    const rec = await readRecord(ref)
    rec.manual.unshift({ ...m, at: new Date().toISOString(), fingerprint: seal?.sealed ? seal.fingerprint : null })
    addReleaseEvent(rec, 'note', `${m.by} sent the agenda by ${m.channel} to ${m.to}${m.cc?.length ? ` (cc ${m.cc.join(', ')})` : ''}${seal?.sealed ? '' : ' (agenda was not confirmed)'}`)
    await saveRecord(rec)
  } catch (err) {
    console.warn('[agenda-release] recording a manual send failed (non-fatal):', err instanceof Error ? err.message : err)
  }
}

// ─── Engine heartbeat ────────────────────────────────────────────────────────

export interface ReleaseEngineState { lastTickAt: string | null; lastSummary: string | null; lockUntil?: string | null }

export async function getReleaseEngine(): Promise<ReleaseEngineState> {
  const row = await prisma.systemSetting.findUnique({ where: { key: RELEASE_ENGINE_KEY } }).catch(() => null)
  return parseJson<ReleaseEngineState>(row?.value) ?? { lastTickAt: null, lastSummary: null }
}

export async function writeReleaseEngine(s: ReleaseEngineState): Promise<void> {
  const value = JSON.stringify(s)
  await prisma.systemSetting.upsert({ where: { key: RELEASE_ENGINE_KEY }, update: { value }, create: { key: RELEASE_ENGINE_KEY, value } })
}

// ─── Views ───────────────────────────────────────────────────────────────────

export const RELEASE_BOOKING_SELECT = {
  bookingRef: true, isNumber: true, agent: true, status: true, cancelledAt: true, arrivalDate: true, departureDate: true,
  operationCountry: true, paxAdults: true, paxChildren: true, paxInfants: true,
  contactEmail: true, contactWhatsapp: true, contactPhone: true, agentEmail: true, agentWhatsapp: true, agentPhone: true,
  passengers: { select: { name: true }, orderBy: [{ isLead: 'desc' }, { name: 'asc' }], take: 1 },
  tourAgenda: { select: { _count: { select: { items: true } } } },
} satisfies Prisma.BookingSelect

type ReleaseBooking = {
  bookingRef: string; isNumber: string | null; agent: string | null; status: string; cancelledAt: Date | null
  arrivalDate: Date; departureDate: Date; operationCountry: string | null
  paxAdults: number; paxChildren: number; paxInfants: number
  contactEmail: string | null; contactWhatsapp: string | null; contactPhone: string | null
  agentEmail: string | null; agentWhatsapp: string | null; agentPhone: string | null
  passengers: { name: string | null }[]
  tourAgenda: { _count: { items: number } } | null
}

export interface ReleaseRow extends ReleaseView {
  isNumber: string | null
  guest: string
  agent: string | null
  country: string | null
  pax: string
}

/** Views for many bookings with a handful of queries. */
export async function buildViews(bookings: ReleaseBooking[], settingsIn?: ReleaseSettings): Promise<ReleaseRow[]> {
  if (!bookings.length) return []
  const refs = bookings.map(b => b.bookingRef)
  const upper = refs.map(r => r.trim().toUpperCase())
  const [settings, seals, records, legacyRows, testRefs, msgOff, flightOnly, routes, dir, extras] = await Promise.all([
    settingsIn ? Promise.resolve(settingsIn) : getReleaseSettings(),
    readAgendaSeals(refs),
    readRecords(refs),
    prisma.systemSetting.findMany({ where: { key: { in: refs.map(legacySentKey) } }, select: { key: true, value: true } }).catch(() => []),
    testBookingGuestBlockRefs().then(r => new Set(r.map(x => x.toUpperCase()))).catch(() => new Set<string>()),
    guestAutoOffRefs('messages').then(r => new Set(r.map(x => x.toUpperCase()))).catch(() => new Set<string>()),
    getFlightOnlyMarks(upper).catch(() => new Map()),
    loadRoutes(refs),
    loadDirectory(),
    loadExtras(refs),
  ])
  const legacy = new Map(legacyRows.map(r => [r.key.slice('agenda_auto_sent_'.length).toUpperCase(), r.value]))

  return bookings.map(b => {
    const REF = b.bookingRef.trim().toUpperCase()
    const off = tzOffsetMin(b.operationCountry, b.bookingRef)
    const isTest = testRefs.has(REF)
    const excluded = isTest ? 'Test booking — no automatic guest sends'
      : msgOff.has(REF) ? 'Guest automations are switched off for this booking'
      : flightOnly.get(REF)?.flightOnly ? 'B2B flight-only booking — no automatic guest sends'
      : null
    const reach = assessReach(b, routes.get(b.bookingRef), dir, { testBooking: isTest, extras: extras.get(b.bookingRef) })
    const seal = seals.get(REF)
    const facts: ReleaseFacts = {
      ref: b.bookingRef,
      arrival: b.arrivalDate.toISOString().slice(0, 10),
      today: localDate(off),
      hour: localHour(off),
      offsetMin: off,
      cancelled: CANCELLED.includes(b.status) || !!b.cancelledAt,
      excluded,
      agendaItems: b.tourAgenda?._count.items ?? 0,
      seal: seal ? { sealed: seal.sealed, fingerprint: seal.fingerprint, by: seal.by?.name ?? null, at: seal.at } : null,
      recipients: {
        email: settings.email ? reach.contacts.emailTo : null,
        whatsapp: settings.whatsapp ? reach.contacts.waTargets.map(t => ({ who: t.who, phone: t.phone.replace(/\D/g, '') })) : [],
      },
      legacySentAt: legacy.get(REF) ?? null,
    }
    const view = deriveRelease(facts, records.get(REF) ?? null, settings)
    return {
      ...view,
      isNumber: b.isNumber,
      guest: b.passengers[0]?.name ?? '—',
      agent: b.agent,
      country: b.operationCountry,
      pax: `${b.paxAdults}A${b.paxChildren ? ` ${b.paxChildren}C` : ''}${b.paxInfants ? ` ${b.paxInfants}I` : ''}`,
    }
  })
}

export async function releaseViewFor(ref: string): Promise<(ReleaseRow & { waStatus: Record<string, string> }) | null> {
  const b = await prisma.booking.findUnique({ where: { bookingRef: ref }, select: RELEASE_BOOKING_SELECT })
  if (!b) return null
  const [row] = await buildViews([b as unknown as ReleaseBooking])
  if (!row) return null
  // Delivery ticks for the WhatsApp copies that went out (sent → delivered → read).
  const ids = (row.lastSend?.whatsapp ?? []).map(w => w.waMessageId).filter((x): x is string => !!x)
  const waStatus: Record<string, string> = {}
  if (ids.length) {
    const msgs = await prisma.whatsAppMessage.findMany({ where: { waMessageId: { in: ids } }, select: { waMessageId: true, status: true } }).catch(() => [])
    for (const m of msgs) if (m.waMessageId) waStatus[m.waMessageId] = String(m.status ?? 'sent')
  }
  return { ...row, waStatus }
}

/** Arrivals from today-1 to today+`ahead` (UTC-wide; each row computes its own guest-local D-). */
export async function releaseBoard(opts: { ahead?: number; country?: string | null } = {}): Promise<{ rows: ReleaseRow[]; settings: ReleaseSettings; engine: ReleaseEngineState }> {
  const settings = await getReleaseSettings()
  const ahead = Math.min(30, Math.max(1, opts.ahead ?? settings.leadDays + 4))
  const today = new Date().toISOString().slice(0, 10)
  const bookings = await prisma.booking.findMany({
    where: {
      arrivalDate: { gte: new Date(`${shiftYmd(today, -1)}T00:00:00.000Z`), lte: new Date(`${shiftYmd(today, ahead)}T23:59:59.999Z`) },
      status: { notIn: CANCELLED as never[] },
      cancelledAt: null,
      ...(opts.country ? { operationCountry: opts.country as never } : {}),
    },
    select: RELEASE_BOOKING_SELECT,
    orderBy: { arrivalDate: 'asc' },
    take: 1500,
  })
  const [rows, engine] = await Promise.all([buildViews(bookings as unknown as ReleaseBooking[], settings), getReleaseEngine()])
  return { rows: rows.filter(r => r.dMinus >= 0 || r.lastSend), settings, engine }
}
