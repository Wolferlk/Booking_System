/**
 * Temp WhatsApp (WhatsApp Web desk): everything the routes do.
 *
 * The bridge (wa-web-bridge/) holds the phone connections; this file owns every
 * database read and write. Reads are light (selected columns, bounded windows,
 * short in-memory caches). Writes go only to the two temp_wa_* tables, to
 * system_settings when an admin changes this page's settings, and one Booking
 * Logs line per trip message sent. Nothing here changes a booking.
 *
 * A send is logged BEFORE it goes to the bridge, so a missing table or a DB
 * error stops the send instead of leaving an unrecorded message.
 */
import { randomBytes } from 'crypto'
import type { OperationCountry, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildApiError } from '@/lib/utils'
import { briefingDayLabel, whatsappInboxCountry } from '@/lib/whatsapp'
import { B2C_AGENT_NAME, isB2cBooking } from '@/lib/booking-source'
import {
  TAG_DAILY_BRIEFING, TAG_FEEDBACK_REQUEST,
  addDays, briefingTimezone, liveBookingWhere, nowInTz, sendDailyBriefingForBooking, sendFeedbackRequestForBooking,
} from '@/lib/customer-whatsapp-automation'
import { buildBookingPdf } from '@/lib/booking-whatsapp-delivery'
import { BOOKING_DOCS_TAG, paxLabel } from '@/lib/booking-details-template'
import { TRIP_TAGS, UNDELIVERED, getGuestBrief, kindOfMessage, previewGroupMessage, type CoverageRow } from '@/lib/wa-groups/server'
import type { GroupKind } from '@/lib/wa-groups/shared'
import { logBookingEvent } from '@/lib/booking-logs'
import { BridgeError, bridgeCall, bridgeConfigured, enc } from './bridge'
import { resetTempWaTablesCheck, tempWaTablesReady } from './dedupe'
import {
  KIND_INFO, QUEUE_KINDS, TEMP_SETUP_NEEDED, isAudience, isTempKind,
  type Audience, type BookingPack, type ChannelFilter, type ChatDetail, type ChatLinkLite, type ChatMessage, type ChatSummary,
  type CountryFilter, type DeskState, type ItemStatus, type MatchSuggestion, type PackItem, type PhoneSession,
  type PreviewResult, type QueueItem, type QueueResponse, type SendRequest, type SendResult, type TempKind,
} from './shared'

// ── Access ───────────────────────────────────────────────────────────────────

/** Same desk roles that may send trip material from the WhatsApp groups. */
const USE_ROLES = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']
/** Linking or removing a phone, and the page's settings. */
const ADMIN_ROLES = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export const canUseTempWa = (role: string) => USE_ROLES.includes(role)
export const canAdminTempWa = (role: string) => ADMIN_ROLES.includes(role)

export class TempWaError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export function tempWaErrorResponse(err: unknown) {
  if (err instanceof BridgeError || err instanceof TempWaError) return buildApiError(err.message, err.status)
  if ((err as { code?: string })?.code === 'P2021') {
    resetTempWaTablesCheck()
    return buildApiError(TEMP_SETUP_NEEDED, 503)
  }
  console.error('[TempWa]', err)
  return buildApiError(err instanceof Error ? err.message.slice(0, 200) : 'Something went wrong', 500)
}

/** The Vietnam-limited desk only sees Vietnam phones and bookings, as in the inbox. */
const scopeCountry = (role: string) => whatsappInboxCountry(role)
const sessionAllowed = (s: Pick<PhoneSession, 'country'>, role: string) => {
  const c = scopeCountry(role)
  return !c || s.country === c
}
const bookingAllowed = (country: OperationCountry | null, role: string) => {
  const c = scopeCountry(role)
  return !c || country === c
}

const SESSION_ID = /^[a-z0-9][a-z0-9-]{1,46}$/
const CHAT_JID = /^[0-9A-Za-z.:_-]+@(s\.whatsapp\.net|g\.us|lid)$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const dayStart = (d: string) => new Date(`${d}T00:00:00.000Z`)
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999Z`)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
const tail = (phone: string | null | undefined) => {
  const d = String(phone ?? '').replace(/\D/g, '')
  return d.length >= 7 ? d.slice(-9) : null
}
const shownRefOf = (b: { bookingRef: string; isNumber: string | null }) => b.isNumber || b.bookingRef

function chunk<T>(list: T[], size = 500): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ── Settings ─────────────────────────────────────────────────────────────────

const K_ENABLED = 'temp_wa_enabled'
const K_CAP = 'temp_wa_daily_cap'
const K_QUIET = 'temp_wa_quiet_hours'
const DEFAULT_CAP = 150

async function readSettings() {
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: [K_ENABLED, K_CAP, K_QUIET] } } })
  const get = (k: string) => rows.find(r => r.key === k)?.value
  const cap = Number(get(K_CAP))
  return {
    enabled: get(K_ENABLED) !== 'false',
    cap: Number.isFinite(cap) && cap >= 10 ? Math.min(300, Math.round(cap)) : DEFAULT_CAP,
    quiet: get(K_QUIET) !== 'false',
  }
}

export async function saveSettings(p: { enabled?: boolean; dailyCap?: number; quietHours?: boolean }) {
  const writes: [string, string][] = []
  if (typeof p.enabled === 'boolean') writes.push([K_ENABLED, String(p.enabled)])
  if (typeof p.dailyCap === 'number' && Number.isFinite(p.dailyCap)) writes.push([K_CAP, String(Math.max(10, Math.min(300, Math.round(p.dailyCap))))])
  if (typeof p.quietHours === 'boolean') writes.push([K_QUIET, String(p.quietHours)])
  for (const [key, value] of writes) {
    await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
  }
}

// ── Phones ───────────────────────────────────────────────────────────────────

export async function getDeskState(role: string): Promise<DeskState> {
  const [settings, tablesReady] = await Promise.all([readSettings(), tempWaTablesReady()])
  const canAdmin = canAdminTempWa(role)
  let sessions: PhoneSession[] = []
  let online = false
  let problem: string | null = null
  if (bridgeConfigured()) {
    try {
      const r = await bridgeCall<{ sessions: PhoneSession[] }>(`/sessions${canAdmin ? '?qr=1' : ''}`, { timeoutMs: 6000 })
      sessions = r.sessions.filter(s => sessionAllowed(s, role))
      online = true
    } catch (err) {
      problem = err instanceof Error ? err.message : 'The Temp WhatsApp service is not answering.'
    }
  } else {
    problem = 'Temp WhatsApp is not set up on this server yet.'
  }
  return {
    configured: bridgeConfigured(), online, tablesReady, enabled: settings.enabled, canAdmin,
    dailyCap: settings.cap, quietHours: settings.quiet, sessions, problem,
  }
}

async function requireSession(id: string, role: string): Promise<PhoneSession> {
  if (!SESSION_ID.test(id ?? '')) throw new TempWaError('Pick a phone first')
  const s = await bridgeCall<PhoneSession>(`/sessions/${enc(id)}`)
  if (!sessionAllowed(s, role)) throw new TempWaError('Phone not found', 404)
  return s
}

const PHONE_COUNTRIES = ['VIETNAM', 'SRILANKA', 'SINGAPORE_MALAYSIA']

export async function addPhone(label: string, country: string | null, actor: string): Promise<PhoneSession> {
  const clean = label.trim().slice(0, 60)
  if (!clean) throw new TempWaError('Give the phone a name, e.g. "Sri Lanka desk"')
  if (country && !PHONE_COUNTRIES.includes(country)) throw new TempWaError('Unknown country')
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'phone'
  const id = `${slug}-${randomBytes(2).toString('hex')}`
  return bridgeCall<PhoneSession>('/sessions', { method: 'POST', body: { id, label: clean, country, createdBy: actor } })
}

export async function phoneAction(
  id: string, action: string, role: string, patch?: { label?: string; country?: string | null },
): Promise<unknown> {
  await requireSession(id, role)
  if (action === 'rename') {
    if (patch?.country && !PHONE_COUNTRIES.includes(patch.country)) throw new TempWaError('Unknown country')
    return bridgeCall(`/sessions/${enc(id)}`, { method: 'PATCH', body: { label: patch?.label, country: patch?.country } })
  }
  if (!['start', 'stop', 'logout', 'refresh-groups'].includes(action)) throw new TempWaError('Unknown action')
  const r = await bridgeCall<Partial<PhoneSession>>(`/sessions/${enc(id)}/${action}`, { method: 'POST', timeoutMs: 20_000 })
  // Only an admin may see a QR code: anyone holding it can link a phone.
  return canAdminTempWa(role) ? r : { ...r, qrDataUrl: null }
}

// ── Chats ────────────────────────────────────────────────────────────────────

type LinkWithChat = ChatLinkLite & { sessionId: string; chatJid: string; chatName: string | null }

/** Links for these chats (or these bookings), with what the panel shows of each booking. */
async function readLinks(where: Prisma.TempWaChatLinkWhereInput, role: string): Promise<LinkWithChat[]> {
  if (!(await tempWaTablesReady())) return []
  const rows = await prisma.tempWaChatLink.findMany({ where, orderBy: { createdAt: 'asc' }, take: 3000 })
  if (!rows.length) return []
  const refs = Array.from(new Set(rows.map(r => r.bookingRef)))
  const bookings = new Map<string, { isNumber: string | null; operationCountry: OperationCountry | null; lead: string | null }>()
  for (const part of chunk(refs)) {
    const found = await prisma.booking.findMany({
      where: { bookingRef: { in: part } },
      select: { bookingRef: true, isNumber: true, operationCountry: true, passengers: { where: { isLead: true }, take: 1, select: { name: true } } },
    })
    for (const b of found) bookings.set(b.bookingRef, { isNumber: b.isNumber, operationCountry: b.operationCountry, lead: b.passengers[0]?.name ?? null })
  }
  return rows.flatMap(r => {
    const b = bookings.get(r.bookingRef)
    if (!b || !bookingAllowed(b.operationCountry, role)) return []
    return [{
      id: r.id, bookingRef: r.bookingRef, shownRef: b.isNumber || r.bookingRef, leadName: b.lead,
      audience: (isAudience(r.audience) ? r.audience : 'guest') as Audience,
      sessionId: r.sessionId, chatJid: r.chatJid, chatName: r.chatName,
    }]
  })
}

const lite = ({ id, bookingRef, shownRef, leadName, audience }: LinkWithChat): ChatLinkLite => ({ id, bookingRef, shownRef, leadName, audience })

export async function listChats(sessionId: string, role: string, q: string, groupsOnly: boolean): Promise<ChatSummary[]> {
  await requireSession(sessionId, role)
  const params = new URLSearchParams({ limit: '400' })
  if (q.trim()) params.set('q', q.trim().slice(0, 80))
  if (groupsOnly) params.set('groups', '1')
  const r = await bridgeCall<{ chats: Omit<ChatSummary, 'links'>[] }>(`/sessions/${enc(sessionId)}/chats?${params}`)
  const links = await readLinks({ sessionId, chatJid: { in: r.chats.map(c => c.jid) } }, role)
  const byJid = new Map<string, ChatLinkLite[]>()
  for (const l of links) byJid.set(l.chatJid, [...(byJid.get(l.chatJid) ?? []), lite(l)])
  return r.chats.map(c => ({ ...c, links: byJid.get(c.jid) ?? [] }))
}

export async function chatMessages(sessionId: string, jid: string, role: string): Promise<{ name: string; messages: ChatMessage[] }> {
  await requireSession(sessionId, role)
  if (!CHAT_JID.test(jid)) throw new TempWaError('Bad chat')
  const r = await bridgeCall<{ name: string; messages: ChatMessage[] }>(`/sessions/${enc(sessionId)}/chats/${enc(jid)}/messages?limit=80`)
  // Clears OPS's own unread badge only. No read receipt goes to the sender.
  bridgeCall(`/sessions/${enc(sessionId)}/chats/${enc(jid)}/seen`, { method: 'POST' }).catch(() => undefined)
  return r
}

export async function chatDetail(sessionId: string, jid: string, role: string): Promise<ChatDetail> {
  await requireSession(sessionId, role)
  if (!CHAT_JID.test(jid)) throw new TempWaError('Bad chat')
  const d = await bridgeCall<Omit<ChatDetail, 'links' | 'suggestions'>>(`/sessions/${enc(sessionId)}/chats/${enc(jid)}`)
  const links = (await readLinks({ sessionId, chatJid: d.jid }, role)).map(lite)
  const suggestions = await suggestBookings(d, role, new Set(links.map(l => l.bookingRef)))
  return { ...d, links, suggestions }
}

// ── Matching a chat to a booking ─────────────────────────────────────────────

interface PoolBooking {
  bookingRef: string
  isNumber: string | null
  operationCountry: OperationCountry | null
  arrival: string
  departure: string
  lead: string | null
  guestTails: string[]
  agentTails: string[]
}

const poolSelect = {
  bookingRef: true, isNumber: true, operationCountry: true, arrivalDate: true, departureDate: true,
  contactPhone: true, contactWhatsapp: true, agentPhone: true, agentWhatsapp: true,
  passengers: { where: { isLead: true }, take: 1, select: { name: true } },
} satisfies Prisma.BookingSelect

function toPool(b: Prisma.BookingGetPayload<{ select: typeof poolSelect }>): PoolBooking {
  const tails = (...v: (string | null)[]) => Array.from(new Set(v.flatMap(x => String(x ?? '').split(/[\/,;|]/)).map(tail).filter((x): x is string => Boolean(x))))
  return {
    bookingRef: b.bookingRef, isNumber: b.isNumber, operationCountry: b.operationCountry,
    arrival: isoDay(b.arrivalDate), departure: isoDay(b.departureDate), lead: b.passengers[0]?.name ?? null,
    guestTails: tails(b.contactWhatsapp, b.contactPhone),
    agentTails: tails(b.agentWhatsapp, b.agentPhone),
  }
}

const POOL_TTL_MS = 3 * 60_000
const poolCache = new Map<string, { at: number; pool: PoolBooking[]; drivers: Map<string, Set<string>> }>()

/** Trips in play (3 days back to 60 ahead), and the driver/guide numbers on them. Cached. */
async function matchPool(role: string) {
  const key = scopeCountry(role) ?? 'ALL'
  const hit = poolCache.get(key)
  if (hit && Date.now() - hit.at < POOL_TTL_MS) return hit
  const today = isoDay(new Date())
  const scope = scopeCountry(role)
  const rows = await prisma.booking.findMany({
    where: {
      AND: [await liveBookingWhere(), ...(scope ? [{ operationCountry: scope as OperationCountry }] : [])],
      departureDate: { gte: dayStart(addDays(today, -3)) },
      arrivalDate: { lte: dayEnd(addDays(today, 60)) },
    },
    select: poolSelect,
    take: 4000,
  })
  const items = await prisma.agendaItem.findMany({
    where: { date: { gte: dayStart(addDays(today, -3)), lte: dayEnd(addDays(today, 30)) }, assignment: { isNot: null } },
    select: {
      agenda: { select: { booking: { select: { bookingRef: true } } } },
      assignment: { select: { driverPhone: true, guidePhone: true, driver: { select: { phone: true } } } },
    },
    take: 12000,
  })
  const drivers = new Map<string, Set<string>>()
  for (const i of items) {
    const ref = i.agenda.booking.bookingRef
    for (const p of [i.assignment?.driverPhone, i.assignment?.guidePhone, i.assignment?.driver?.phone]) {
      for (const one of String(p ?? '').split(/[\/,;|]/)) {
        const t = tail(one)
        if (!t) continue
        if (!drivers.has(t)) drivers.set(t, new Set())
        drivers.get(t)!.add(ref)
      }
    }
  }
  const entry = { at: Date.now(), pool: rows.map(toPool), drivers }
  poolCache.set(key, entry)
  return entry
}

const REF_RE = /\b(?:IS|VN|SG|MY)[\s-]?\d{3,7}\b/gi
const NUM_RE = /\b\d{4,6}\b/g
const STOP = new Set(['trip', 'tour', 'group', 'family', 'driver', 'drivers', 'team', 'apple', 'holidays', 'aahaas', 'with', 'and',
  'the', 'mr', 'mrs', 'ms', 'miss', 'dr', 'sri', 'lanka', 'vietnam', 'singapore', 'malaysia', 'guest', 'guests', 'ops', 'pax', 'trips', 'tours'])
const nameTokens = (s: string | null | undefined) =>
  String(s ?? '').toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 3 && !STOP.has(w))
const normRef = (s: string) => s.replace(/[\s-]/g, '').toUpperCase()
const digitsOf = (s: string) => s.replace(/\D/g, '')

async function suggestBookings(
  d: Pick<ChatDetail, 'name' | 'desc' | 'isGroup' | 'phone' | 'participants'>, role: string, linked: Set<string>,
): Promise<MatchSuggestion[]> {
  const text = `${d.name} ${d.desc ?? ''}`
  const refTokens = new Set(Array.from(text.matchAll(REF_RE)).map(m => normRef(m[0])))
  const numTokens = new Set(text.match(NUM_RE) ?? [])
  const chatTails = new Set((d.isGroup ? d.participants.map(p => p.phone) : [d.phone]).map(tail).filter((x): x is string => Boolean(x)))
  const words = new Set(nameTokens(d.name))

  const { pool, drivers } = await matchPool(role)
  const candidates = new Map(pool.map(b => [b.bookingRef, b]))

  // A ref typed in the chat name may be outside the 60-day window: fetch it directly.
  const explicit = Array.from(refTokens)
  if (explicit.length) {
    const scope = scopeCountry(role)
    const extra = await prisma.booking.findMany({
      where: { OR: [{ bookingRef: { in: explicit } }, { isNumber: { in: explicit } }], ...(scope ? { operationCountry: scope as OperationCountry } : {}) },
      select: poolSelect, take: 10,
    })
    for (const b of extra) if (!candidates.has(b.bookingRef)) candidates.set(b.bookingRef, toPool(b))
  }

  const driverRefs = new Map<string, number>()
  for (const t of Array.from(chatTails)) for (const ref of Array.from(drivers.get(t) ?? [])) driverRefs.set(ref, (driverRefs.get(ref) ?? 0) + 1)

  const out: MatchSuggestion[] = []
  for (const b of Array.from(candidates.values())) {
    if (linked.has(b.bookingRef)) continue
    let score = 0
    const reasons: string[] = []
    let audience: Audience = 'guest'
    const refs = [b.bookingRef, b.isNumber].filter((x): x is string => Boolean(x))
    if (refs.some(r => refTokens.has(normRef(r)))) { score += 70; reasons.push('Booking ref in the chat name') }
    else if (refs.some(r => digitsOf(r).length >= 4 && numTokens.has(digitsOf(r)))) { score += 55; reasons.push('Booking number in the chat name') }
    const guestHit = b.guestTails.some(t => chatTails.has(t))
    if (guestHit) { score += 60; reasons.push(d.isGroup ? "Guest's number is in the group" : "It is the guest's number") }
    const dHits = driverRefs.get(b.bookingRef) ?? 0
    if (dHits) { score += 30 + Math.min(10, (dHits - 1) * 5); reasons.push(`Driver/guide number${dHits > 1 ? 's' : ''} in the chat`); if (!guestHit) audience = 'driver' }
    if (b.agentTails.some(t => chatTails.has(t))) { score += 25; reasons.push("Agent's number in the chat"); if (!guestHit && !dHits) audience = 'agent' }
    const leadHits = nameTokens(b.lead).filter(w => words.has(w)).length
    if (leadHits) { score += Math.min(30, leadHits * 15); reasons.push('Guest name in the chat name') }
    if (score < 30) continue
    out.push({
      bookingRef: b.bookingRef, shownRef: shownRefOf(b), leadName: b.lead, country: b.operationCountry,
      arrival: b.arrival, departure: b.departure, score: Math.min(99, score), reasons, audience,
    })
  }
  return out.sort((a, b) => b.score - a.score || a.arrival.localeCompare(b.arrival)).slice(0, 6)
}

export async function linkChat(
  p: { sessionId: string; chatJid: string; chatName?: string | null; ref: string; audience?: string },
  actor: string, role: string,
): Promise<ChatLinkLite> {
  await requireSession(p.sessionId, role)
  if (!CHAT_JID.test(p.chatJid)) throw new TempWaError('Bad chat')
  if (!(await tempWaTablesReady())) throw new TempWaError(TEMP_SETUP_NEEDED, 503)
  // The desk may type the IS number (IS48730) rather than the booking ref.
  const typed = p.ref.trim().replace(/\s+/g, '')
  const b = await prisma.booking.findFirst({
    where: { OR: [{ bookingRef: typed }, { isNumber: typed }] },
    orderBy: { createdAt: 'desc' },
    select: { bookingRef: true, isNumber: true, operationCountry: true, passengers: { where: { isLead: true }, take: 1, select: { name: true } } },
  })
  if (!b || !bookingAllowed(b.operationCountry, role)) throw new TempWaError(`No booking found for "${typed}"`, 404)
  const audience: Audience = isAudience(p.audience) ? p.audience : 'guest'
  const row = await prisma.tempWaChatLink.upsert({
    where: { sessionId_chatJid_bookingRef: { sessionId: p.sessionId, chatJid: p.chatJid, bookingRef: b.bookingRef } },
    create: { sessionId: p.sessionId, chatJid: p.chatJid, chatName: p.chatName?.slice(0, 191) ?? null, bookingRef: b.bookingRef, audience, linkedByName: actor.slice(0, 191) },
    update: { audience, chatName: p.chatName?.slice(0, 191) ?? undefined },
  })
  return { id: row.id, bookingRef: b.bookingRef, shownRef: shownRefOf(b), leadName: b.passengers[0]?.name ?? null, audience }
}

export async function unlinkChat(id: string, role: string): Promise<void> {
  if (!(await tempWaTablesReady())) throw new TempWaError(TEMP_SETUP_NEEDED, 503)
  const row = await prisma.tempWaChatLink.findUnique({ where: { id } })
  if (!row) return
  await requireSession(row.sessionId, role).catch(err => {
    // A phone that was logged out no longer exists on the bridge; its links may still be cleared.
    if (!(err instanceof BridgeError && err.status === 404)) throw err
  })
  const b = await prisma.booking.findUnique({ where: { bookingRef: row.bookingRef }, select: { operationCountry: true } })
  if (b && !bookingAllowed(b.operationCountry, role)) throw new TempWaError('Not found', 404)
  await prisma.tempWaChatLink.delete({ where: { id } })
}

// ── Who already got what ─────────────────────────────────────────────────────

const TAG_FOR: Record<TempKind, string> = {
  daily: TAG_DAILY_BRIEFING, day7: BOOKING_DOCS_TAG, day3: BOOKING_DOCS_TAG, driver: TRIP_TAGS.driver,
  flights: TRIP_TAGS.flights, hotels: TRIP_TAGS.hotels, itinerary: TRIP_TAGS.itinerary, feedback: TAG_FEEDBACK_REQUEST,
}

interface ApiRow { bookingRef: string; kind: TempKind; at: Date; body: string | null }
interface TempRow { bookingRef: string; kind: string; targetDate: string | null; status: string; createdAt: Date; sentByName: string | null; chatName: string | null; audience: string | null }

/** Cloud API sends from whatsapp_messages, by the same tags the automations write. */
async function readApiRows(refs: string[], kinds: TempKind[], fromDate: string): Promise<ApiRow[]> {
  if (!refs.length || !kinds.length) return []
  const out: ApiRow[] = []
  const wantDaily = kinds.includes('daily')
  const others: TempKind[] = kinds.filter(k => k !== 'daily')
  for (const part of chunk(refs)) {
    if (wantDaily) {
      const rows = await prisma.whatsAppMessage.findMany({
        where: { bookingRef: { in: part }, direction: 'outbound', senderName: { startsWith: TAG_DAILY_BRIEFING }, createdAt: { gte: dayStart(addDays(fromDate, -6)) } },
        select: { bookingRef: true, status: true, createdAt: true, body: true },
        take: 20000,
      })
      for (const r of rows) if (!UNDELIVERED.has(r.status)) out.push({ bookingRef: r.bookingRef, kind: 'daily', at: r.createdAt, body: r.body })
    }
    if (others.length) {
      const tags = Array.from(new Set(others.map(k => TAG_FOR[k])))
      const rows = await prisma.whatsAppMessage.findMany({
        where: {
          bookingRef: { in: part }, direction: 'outbound', createdAt: { gte: dayStart(addDays(fromDate, -120)) },
          OR: tags.map(t => ({ senderName: { startsWith: t } })),
        },
        select: { bookingRef: true, senderName: true, status: true, createdAt: true, body: true, waMessageId: true },
        take: 20000,
      })
      for (const r of rows) {
        if (UNDELIVERED.has(r.status)) continue
        const kind: TempKind | null = (r.senderName ?? '').startsWith(TAG_FEEDBACK_REQUEST) ? 'feedback' : kindOfMessage(r as CoverageRow)
        if (kind && others.includes(kind)) out.push({ bookingRef: r.bookingRef, kind, at: r.createdAt, body: null })
      }
    }
  }
  return out
}

async function readTempRows(refs: string[], kinds: TempKind[]): Promise<TempRow[]> {
  if (!refs.length || !kinds.length || !(await tempWaTablesReady())) return []
  const out: TempRow[] = []
  for (const part of chunk(refs)) {
    out.push(...await prisma.tempWaSend.findMany({
      where: { bookingRef: { in: part }, kind: { in: kinds }, status: { in: ['sent', 'failed'] }, createdAt: { gte: new Date(Date.now() - 120 * 86400000) } },
      select: { bookingRef: true, kind: true, targetDate: true, status: true, createdAt: true, sentByName: true, chatName: true, audience: true },
      orderBy: { createdAt: 'desc' },
      take: 20000,
    }) as TempRow[])
  }
  return out
}

function groupByRef<T extends { bookingRef: string | null }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) if (r.bookingRef) m.set(r.bookingRef, [...(m.get(r.bookingRef) ?? []), r])
  return m
}

function statusOf(kind: TempKind, date: string | null, temp: TempRow[], api: ApiRow[]): { status: ItemStatus; at: string | null; by: string | null } {
  const label = kind === 'daily' && date ? briefingDayLabel(`${date}T00:00:00.000Z`) : null
  const mine = temp.filter(r => r.kind === kind && (kind !== 'daily' || r.targetDate === date))
  const sent = mine.find(r => r.status === 'sent')
  if (sent) {
    const where = sent.chatName ? ` → ${sent.chatName}` : ''
    return { status: 'sent_temp', at: sent.createdAt.toISOString(), by: `${sent.sentByName ?? 'Desk'}${where}` }
  }
  const viaApi = api.filter(r => r.kind === kind && (!label || Boolean(r.body?.includes(label)))).sort((a, b) => b.at.getTime() - a.at.getTime())[0]
  if (viaApi) return { status: 'sent_api', at: viaApi.at.toISOString(), by: 'WhatsApp API' }
  const failed = mine.find(r => r.status === 'failed')
  if (failed) return { status: 'failed_temp', at: failed.createdAt.toISOString(), by: failed.sentByName }
  return { status: 'pending', at: null, by: null }
}

// ── Pending queue ────────────────────────────────────────────────────────────

const queueSelect = {
  bookingRef: true, isNumber: true, agent: true, operationCountry: true, arrivalDate: true, departureDate: true,
  contactWhatsapp: true, contactPhone: true,
  passengers: { where: { isLead: true }, take: 1, select: { name: true } },
} satisfies Prisma.BookingSelect

const COUNTRY_SETS: Record<CountryFilter, OperationCountry[]> = {
  SRILANKA: ['SRILANKA'],
  VIETNAM: ['VIETNAM'],
  SGMY: ['SINGAPORE_MALAYSIA', 'SINGAPORE', 'MALAYSIA'],
}

const QUEUE_LIMIT = 1500
const ITEM_LIMIT = 1500
const KIND_ORDER: Record<TempKind, number> = { day7: 0, day3: 1, driver: 2, daily: 3, feedback: 4, flights: 5, hotels: 6, itinerary: 7 }
const STATUS_ORDER: Record<ItemStatus, number> = { failed_temp: 0, pending: 1, sent_api: 2, sent_temp: 3 }

/** The day each queue kind falls due for a booking, as the automations time them. */
function dueDates(kind: TempKind, arr: string, dep: string, dates: string[]): string[] {
  switch (kind) {
    case 'daily': return dates.filter(d => d >= arr && d <= dep)
    case 'day7': return dates.filter(d => d === addDays(arr, -7))
    case 'day3': return dates.filter(d => d === addDays(arr, -3))
    case 'driver': return dates.filter(d => d === addDays(arr, -1))
    case 'feedback': return dates.filter(d => d === dep)
    default: return []
  }
}

export async function buildQueue(o: {
  role: string; from: string; days: number; countries: CountryFilter[]; channel: ChannelFilter | null; kinds: TempKind[]; q: string
}): Promise<QueueResponse> {
  if (!DATE.test(o.from)) throw new TempWaError('Pick a start day')
  const days = Math.max(1, Math.min(7, Math.round(o.days || 1)))
  const to = addDays(o.from, days - 1)
  const dates = Array.from({ length: days }, (_, i) => addDays(o.from, i))
  const kinds = o.kinds.filter(k => QUEUE_KINDS.includes(k))
  if (!kinds.length) return { items: [], counts: { total: 0, pending: 0, sentTemp: 0, sentApi: 0, noChat: 0 }, from: o.from, to, truncated: false }

  const and: Prisma.BookingWhereInput[] = [
    await liveBookingWhere(),
    { arrivalDate: { lte: dayEnd(addDays(to, 7)) } },
    { departureDate: { gte: dayStart(o.from) } },
  ]
  const scope = scopeCountry(o.role)
  if (scope) and.push({ operationCountry: scope as OperationCountry })
  if (o.countries.length) and.push({ operationCountry: { in: o.countries.flatMap(c => COUNTRY_SETS[c] ?? []) } })
  if (o.channel === 'B2C') and.push({ agent: B2C_AGENT_NAME })
  if (o.channel === 'B2B') and.push({ OR: [{ agent: null }, { agent: { not: B2C_AGENT_NAME } }] })
  const q = o.q.trim().slice(0, 60)
  if (q) and.push({ OR: [{ bookingRef: { contains: q } }, { isNumber: { contains: q } }, { passengers: { some: { isLead: true, name: { contains: q } } } }] })

  const bookings = await prisma.booking.findMany({ where: { AND: and }, select: queueSelect, orderBy: { arrivalDate: 'asc' }, take: QUEUE_LIMIT })

  const raw: { b: (typeof bookings)[number]; kind: TempKind; date: string }[] = []
  for (const b of bookings) {
    const arr = isoDay(b.arrivalDate)
    const dep = isoDay(b.departureDate)
    for (const kind of kinds) for (const date of dueDates(kind, arr, dep, dates)) raw.push({ b, kind, date })
  }
  const refs = Array.from(new Set(raw.map(r => r.b.bookingRef)))
  const [apiRows, tempRows, links] = await Promise.all([
    readApiRows(refs, kinds, o.from),
    readTempRows(refs, kinds),
    refs.length ? readLinks({ bookingRef: { in: refs } }, o.role) : Promise.resolve([] as LinkWithChat[]),
  ])
  const apiBy = groupByRef(apiRows)
  const tempBy = groupByRef(tempRows)
  const linkBy = groupByRef(links)

  const items: QueueItem[] = raw.map(({ b, kind, date }) => {
    const arr = isoDay(b.arrivalDate)
    const st = statusOf(kind, date, tempBy.get(b.bookingRef) ?? [], apiBy.get(b.bookingRef) ?? [])
    return {
      key: `${b.bookingRef}|${kind}|${date}`,
      bookingRef: b.bookingRef, shownRef: shownRefOf(b), leadName: b.passengers[0]?.name ?? null, agent: b.agent,
      channel: isB2cBooking(b.agent) ? 'B2C' : 'B2B', country: b.operationCountry,
      kind, date, arrival: arr, departure: isoDay(b.departureDate),
      dayNo: kind === 'daily' ? daysBetween(arr, date) + 1 : null,
      status: st.status, statusAt: st.at, statusBy: st.by,
      links: (linkBy.get(b.bookingRef) ?? []).map(l => ({ ...lite(l), sessionId: l.sessionId, chatJid: l.chatJid, chatName: l.chatName })),
      guestPhone: b.contactWhatsapp || b.contactPhone || null,
    }
  })
  items.sort((a, b) =>
    a.date.localeCompare(b.date) || STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.country ?? '').localeCompare(b.country ?? '') || a.shownRef.localeCompare(b.shownRef))

  return {
    items: items.slice(0, ITEM_LIMIT),
    counts: {
      total: items.length,
      pending: items.filter(i => i.status === 'pending' || i.status === 'failed_temp').length,
      sentTemp: items.filter(i => i.status === 'sent_temp').length,
      sentApi: items.filter(i => i.status === 'sent_api').length,
      noChat: items.filter(i => i.links.length === 0 && (i.status === 'pending' || i.status === 'failed_temp')).length,
    },
    from: o.from, to,
    truncated: bookings.length >= QUEUE_LIMIT || items.length > ITEM_LIMIT,
  }
}

// ── One booking, for the right panel ────────────────────────────────────────

async function readBookingFor(ref: string, role: string) {
  const b = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { ...queueSelect, status: true, paxAdults: true, paxChildren: true, paxInfants: true },
  })
  if (!b || !bookingAllowed(b.operationCountry, role)) throw new TempWaError('Booking not found', 404)
  return b
}

async function isLive(ref: string): Promise<boolean> {
  const row = await prisma.booking.findFirst({ where: { AND: [await liveBookingWhere(), { bookingRef: ref }] }, select: { id: true } })
  return Boolean(row)
}

export async function bookingPack(ref: string, role: string): Promise<BookingPack> {
  const b = await readBookingFor(ref, role)
  const arr = isoDay(b.arrivalDate)
  const dep = isoDay(b.departureDate)
  const localToday = nowInTz(briefingTimezone(b.operationCountry, b.bookingRef)).date
  const kinds: TempKind[] = ['daily', 'day7', 'day3', 'driver', 'flights', 'hotels', 'itinerary', 'feedback']

  // The daily plans that matter now: today and tomorrow on trip, else arrival day.
  const dailyDates = [localToday, addDays(localToday, 1)].filter(d => d >= arr && d <= dep)
  if (!dailyDates.length) dailyDates.push(localToday < arr ? arr : dep)

  const [live, apiRows, tempRows, history, brief, links] = await Promise.all([
    isLive(b.bookingRef),
    readApiRows([b.bookingRef], kinds, addDays(arr, -10) < localToday ? addDays(arr, -10) : localToday),
    readTempRows([b.bookingRef], kinds),
    tempWaTablesReady().then(ok => ok
      ? prisma.tempWaSend.findMany({ where: { bookingRef: b.bookingRef }, orderBy: { createdAt: 'desc' }, take: 30 })
      : []),
    getGuestBrief(b.bookingRef).catch(() => null),
    readLinks({ bookingRef: b.bookingRef }, role),
  ])

  const slot = (kind: TempKind, date: string | null): PackItem => {
    const st = statusOf(kind, date, tempRows, apiRows)
    return { kind, date, status: st.status, statusAt: st.at, statusBy: st.by, note: null }
  }
  const items: PackItem[] = [
    ...dailyDates.map(d => slot('daily', d)),
    slot('driver', addDays(arr, -1)),
    slot('day7', addDays(arr, -7)),
    slot('day3', addDays(arr, -3)),
    slot('flights', null),
    slot('hotels', null),
    slot('itinerary', null),
    slot('feedback', dep),
  ]

  return {
    bookingRef: b.bookingRef, shownRef: shownRefOf(b), leadName: b.passengers[0]?.name ?? null, agent: b.agent,
    channel: isB2cBooking(b.agent) ? 'B2C' : 'B2B', country: b.operationCountry, arrival: arr, departure: dep,
    pax: paxLabel(b.paxAdults, b.paxChildren, b.paxInfants), status: b.status, live, localToday, items,
    history: history.map(h => ({
      id: h.id, kind: h.kind, targetDate: h.targetDate, chatName: h.chatName, audience: h.audience, status: h.status,
      detail: h.detail, sentByName: h.sentByName, createdAt: h.createdAt.toISOString(),
    })),
    links: links.map(l => ({ ...lite(l), sessionId: l.sessionId, chatJid: l.chatJid, chatName: l.chatName })),
    brief,
  }
}

// ── Preview ──────────────────────────────────────────────────────────────────

export async function previewMessage(ref: string, kind: TempKind, date: string | null, role: string): Promise<PreviewResult> {
  await readBookingFor(ref, role)
  if (kind === 'daily') {
    if (!date || !DATE.test(date)) return { text: null, attachment: null, extraFiles: 0, empty: 'Pick a trip day' }
    const r = await sendDailyBriefingForBooking(ref, date, { force: true, allowEmpty: true, dryRun: true })
    return r.ok
      ? { text: r.message ?? '', attachment: null, extraFiles: r.attachments ?? 0, empty: null }
      : { text: null, attachment: null, extraFiles: 0, empty: r.reason ?? 'Nothing to send' }
  }
  if (kind === 'feedback') {
    const r = await sendFeedbackRequestForBooking(ref, { dryRun: true, force: true })
    return r.ok
      ? { text: r.message ?? '', attachment: null, extraFiles: 0, empty: null }
      : { text: null, attachment: null, extraFiles: 0, empty: r.reason ?? 'Nothing to send' }
  }
  const p = await previewGroupMessage(ref, kind as GroupKind, date ?? undefined, undefined)
  return { text: p.text, attachment: p.attachment, extraFiles: 0, empty: p.text ? null : (p.empty ?? 'Nothing to send') }
}

// ── Sending ──────────────────────────────────────────────────────────────────

const QUIET_FROM = 22 * 60
const QUIET_TO = 7 * 60
const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

export async function sendMessage(req: SendRequest, actor: { id: string | null; name: string }, role: string): Promise<SendResult> {
  const settings = await readSettings()
  if (!settings.enabled) throw new TempWaError('Temp WhatsApp is switched off in its settings.', 403)
  if (!(await tempWaTablesReady())) throw new TempWaError(TEMP_SETUP_NEEDED, 503)

  const session = await requireSession(req.sessionId, role)
  if (session.status !== 'open') throw new TempWaError('This phone is not connected. Reconnect it from the phone card first.', 409)
  if (!CHAT_JID.test(req.chatJid ?? '')) throw new TempWaError('Pick a chat first')

  const kind = req.kind
  if (kind !== 'free' && !isTempKind(kind)) throw new TempWaError('Unknown message type')
  const date = req.date && DATE.test(req.date) ? req.date : null
  if (kind === 'daily' && !date) throw new TempWaError('Pick the trip day for the daily plan')
  const text = String(req.text ?? '').trim().slice(0, 8000)
  const wantsDoc = Boolean(req.attach) && (kind === 'day7' || kind === 'day3')
  if (!text && !wantsDoc) throw new TempWaError('Nothing to send')

  let booking: Awaited<ReturnType<typeof readBookingFor>> | null = null
  if (req.ref) booking = await readBookingFor(req.ref, role)
  if (kind !== 'free') {
    if (!booking) throw new TempWaError('Pick the booking this message is for')
    if (!(await isLive(booking.bookingRef))) {
      throw new TempWaError('This booking is not live (cancelled, draft, replaced, guest messages off, or a test booking), so trip messages are not sent to it.', 409)
    }
  }

  // The chat's saved link decides who is in it; else what the desk picked.
  let audience: Audience = isAudience(req.audience) ? req.audience : 'guest'
  if (booking) {
    const link = await prisma.tempWaChatLink.findFirst({ where: { sessionId: session.id, chatJid: req.chatJid, bookingRef: booking.bookingRef } })
    if (link && isAudience(link.audience)) audience = link.audience
  }

  const sentToday = await prisma.tempWaSend.count({ where: { sessionId: session.id, status: 'sent', createdAt: { gte: dayStart(isoDay(new Date())) } } })
  if (sentToday >= settings.cap) {
    throw new TempWaError(`This phone has sent ${sentToday} messages today, the daily limit in Temp WhatsApp settings.`, 429)
  }

  if (settings.quiet && booking && audience === 'guest' && !req.confirm?.quiet) {
    const now = nowInTz(briefingTimezone(booking.operationCountry, booking.bookingRef))
    if (now.minutes >= QUIET_FROM || now.minutes < QUIET_TO) {
      return { ok: false, needsConfirm: 'quiet', message: `It is ${hhmm(now.minutes)} where the guest is (quiet hours 22:00–07:00). Send anyway?` }
    }
  }

  if (kind !== 'free' && booking && !req.confirm?.duplicate) {
    const [apiRows, tempRows] = await Promise.all([
      readApiRows([booking.bookingRef], [kind], date ?? isoDay(new Date())),
      readTempRows([booking.bookingRef], [kind]),
    ])
    const st = statusOf(kind, date, tempRows, apiRows)
    if (st.status === 'sent_temp' || st.status === 'sent_api') {
      const when = st.at ? new Date(st.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' }) : ''
      return {
        ok: false, needsConfirm: 'duplicate',
        message: `${KIND_INFO[kind].label}${date ? ` for ${date}` : ''} already went out${st.by ? ` (${st.by})` : ''}${when ? ` on ${when}` : ''}. Send it again?`,
      }
    }
  }

  let document: { base64: string; fileName: string; mimetype: string } | undefined
  if (wantsDoc && booking) {
    const pdf = await buildBookingPdf(booking.bookingRef, kind === 'day7' ? 'confirmation' : 'full', 'pdf')
    document = { base64: pdf.buffer.toString('base64'), fileName: pdf.filename, mimetype: pdf.mimeType }
  }

  const row = await prisma.tempWaSend.create({
    data: {
      sessionId: session.id, chatJid: req.chatJid, chatName: req.chatName?.slice(0, 191) ?? null,
      bookingRef: booking?.bookingRef ?? null, kind, targetDate: kind === 'daily' ? date : null,
      audience: booking ? audience : null, body: text || null, fileName: document?.fileName ?? null,
      status: 'sending', sentByName: actor.name.slice(0, 191),
    },
  })

  try {
    const r = await bridgeCall<{ id: string | null }>(`/sessions/${enc(session.id)}/send`, {
      method: 'POST', body: { jid: req.chatJid, text, ...(document ? { document } : {}) }, timeoutMs: 120_000,
    })
    await prisma.tempWaSend.update({ where: { id: row.id }, data: { status: 'sent', waMessageId: r.id } })
    if (booking && kind !== 'free') {
      await logBookingEvent({
        bookingRef: booking.bookingRef, section: 'messages', action: 'sent', status: 'ok',
        summary: `${KIND_INFO[kind].label}${date ? ` for ${date}` : ''} — sent via Temp WhatsApp to ${req.chatName || 'a WhatsApp chat'} (${session.label})`,
        actor: { id: actor.id, name: actor.name }, source: 'user',
      }).catch(() => undefined)
    }
    return { ok: true, id: row.id, waMessageId: r.id }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    await prisma.tempWaSend.update({ where: { id: row.id }, data: { status: 'failed', detail: detail.slice(0, 400) } }).catch(() => undefined)
    throw err
  }
}
