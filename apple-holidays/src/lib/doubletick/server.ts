/**
 * DoubleTick booking groups — every read, write and send behind the desk.
 *
 * A booking gets one DoubleTick WhatsApp group. The mirror engine copies every
 * automatic guest message (pre-tour, on-tour, post-tour) into that group in
 * parallel with the one-to-one send. It READS whatsapp_messages and never
 * changes them, so no existing sender, report or dedupe check is touched: the
 * guest's own messages go out exactly as before, and the group copy is extra.
 *
 * Safe by default:
 *  - Nothing runs until DOUBLETICK_API_KEY is set, both doubletick_* tables
 *    exist, AND an admin turns the switch on (Settings on the desk).
 *  - Writes go only to doubletick_groups, doubletick_group_sends, two
 *    system_settings keys, Booking Logs lines, and — for a desk invite only —
 *    one whatsapp_messages row like every other guest send.
 *  - Each copy is claimed by a unique (linkId, dedupeKey) row BEFORE it is sent,
 *    so overlapping ticks can never post the same message twice.
 *  - Only messages the guest got after the group was linked are copied by
 *    themselves; older ones only through Catch-up, which staff confirm.
 *  - A DoubleTick group is never deleted from here. Unlinking stops the copying.
 */
import { createHash, randomBytes } from 'crypto'
import type { DoubleTickGroup, OperationCountry } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildApiError } from '@/lib/utils'
import { brandGuard } from '@/lib/customer-branding-server'
import { isGuestNumberOfBooking, normalisePhone, whatsappInboxCountry } from '@/lib/whatsapp'
import { briefingTimezone, deliverToGuest, nowInTz } from '@/lib/customer-whatsapp-automation'
import { messageTargetsFor } from '@/lib/guest-route'
import { logBookingEvent } from '@/lib/booking-logs'
import { findCandidates, previewGroupMessage } from '@/lib/wa-groups/server'
import {
  DoubleTickError, createGroup, doubleTickConfigured, getAiSummary, getGroupChat, getGroupInfo, listChannels,
  listGroups as listRemoteGroupsApi, listParticipants, pinMessage, plusNumber, removeParticipant as removeParticipantApi,
  sendGroupMedia, sendGroupText, updateGroupSettings, type DtChannel, type DtGroupInfo,
} from './api'
import {
  DEFAULT_STREAMS, DT_NOT_CONFIGURED, DT_SETUP_NEEDED, INVITE_TAG, KIND_LABEL, MIRROR_KINDS, STAGES, parseStreams,
  type AiSummary, type Candidate, type CatchUpItem, type DeskState, type GroupDetail, type GroupRow, type Participant,
  type QuickKind, type RemoteGroup, type Stage, type Streams, type TimelineEntry,
} from './shared'

// ── Access ───────────────────────────────────────────────────────────────────

/** Same desk roles as the WhatsApp groups and the Temp WhatsApp desk. */
const USE_ROLES = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']
/** The on/off switch, the sending number, removing a member, unlinking. */
const ADMIN_ROLES = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export const canUseDoubleTick = (role: string) => USE_ROLES.includes(role)
export const canAdminDoubleTick = (role: string) => ADMIN_ROLES.includes(role)

export class DtDeskError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export function doubleTickErrorResponse(err: unknown) {
  if (err instanceof DtDeskError || err instanceof DoubleTickError) return buildApiError(err.message, err.status)
  if ((err as { code?: string })?.code === 'P2021') {
    tablesState = null
    return buildApiError(DT_SETUP_NEEDED, 503)
  }
  console.error('[DoubleTick]', err)
  return buildApiError(err instanceof Error ? err.message.slice(0, 200) : 'Something went wrong', 500)
}

const scopeCountry = (role: string) => whatsappInboxCountry(role)
const bookingAllowed = (country: OperationCountry | null, role: string) => {
  const c = scopeCountry(role)
  return !c || country === c
}

// ── Setup checks ─────────────────────────────────────────────────────────────

let tablesState: boolean | null = null
let tablesCheckedAt = 0

/** Whether both doubletick_* tables exist. Asks information_schema, cached. */
export async function doubleTickTablesReady(): Promise<boolean> {
  if (tablesState === true) return true
  if (tablesState === false && Date.now() - tablesCheckedAt < 5 * 60_000) return false
  try {
    const rows = await prisma.$queryRaw<{ n: bigint | number }[]>`
      SELECT COUNT(*) AS n FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_name IN ('doubletick_groups', 'doubletick_group_sends')`
    tablesState = Number(rows[0]?.n ?? 0) === 2
  } catch {
    tablesState = false
  }
  tablesCheckedAt = Date.now()
  return tablesState
}

async function requireReady() {
  if (!doubleTickConfigured()) throw new DtDeskError(DT_NOT_CONFIGURED, 503)
  if (!(await doubleTickTablesReady())) throw new DtDeskError(DT_SETUP_NEEDED, 503)
}

// ── Settings ─────────────────────────────────────────────────────────────────

const KEY_ENABLED = 'doubletick_enabled'
const KEY_WABA = 'doubletick_waba_number'
const KEY_ENGINE = 'doubletick_engine_last'

async function readSetting(key: string): Promise<string | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key } }).catch(() => null)
  return row?.value ?? null
}

async function writeSetting(key: string, value: string) {
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

/** The mirror is OFF until an admin switches it on. */
export async function mirrorEnabled(): Promise<boolean> {
  return (await readSetting(KEY_ENABLED)) === 'true'
}

export async function sendingNumber(): Promise<string | null> {
  const v = (await readSetting(KEY_WABA)) || process.env.DOUBLETICK_WABA_NUMBER?.trim() || ''
  return plusNumber(v) || null
}

export async function saveSettings(p: { enabled?: boolean; wabaNumber?: string }) {
  if (typeof p.enabled === 'boolean') await writeSetting(KEY_ENABLED, p.enabled ? 'true' : 'false')
  if (typeof p.wabaNumber === 'string') {
    const n = plusNumber(p.wabaNumber)
    if (p.wabaNumber.trim() && n.length < 9) throw new DtDeskError('That sending number does not look right.')
    await writeSetting(KEY_WABA, n)
  }
}

let channelCache: { at: number; list: DtChannel[]; error: string | null } | null = null

async function channels(): Promise<{ list: DtChannel[]; error: string | null }> {
  if (!doubleTickConfigured()) return { list: [], error: null }
  if (channelCache && Date.now() - channelCache.at < 5 * 60_000) return channelCache
  try {
    channelCache = { at: Date.now(), list: await listChannels(), error: null }
  } catch (err) {
    channelCache = { at: Date.now() - 4 * 60_000, list: [], error: err instanceof Error ? err.message : 'DoubleTick unreachable' }
  }
  return channelCache
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const APP_URL = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? 'https://ops.aahaas.com').replace(/\/$/, '')
const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const addDaysIso = (day: string, n: number) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000))
const newId = () => `dt${Date.now().toString(36)}${randomBytes(6).toString('hex')}`
const shortDay = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })

function tripStageOf(arrival: Date | null, departure: Date | null): GroupRow['tripStage'] {
  if (!arrival || !departure) return null
  const today = isoDay(new Date())
  if (today < isoDay(arrival)) return 'upcoming'
  if (today > isoDay(departure)) return 'finished'
  return 'in-trip'
}

function absoluteUrl(u: string | null | undefined): string | null {
  const v = (u ?? '').trim()
  if (!v) return null
  if (/^https:\/\//i.test(v)) return v
  if (v.startsWith('/')) return `${APP_URL}${v}`
  return null
}

function fileNameOf(url: string): string {
  const last = url.split('?')[0].split('/').pop() ?? 'document.pdf'
  try { return decodeURIComponent(last) } catch { return last }
}

const normBody = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 40)

/** Which group stream a guest message belongs to, or null when it is never copied. */
export function classifyMessage(senderName: string | null, createdAt: Date, trip: { arrival: Date | null; departure: Date | null }): { stage: Stage; kind: string } | null {
  const tag = (senderName ?? '').trim()
  if (tag.startsWith(INVITE_TAG) || tag.startsWith('[GROUP-INVITE]')) return null
  const hit = MIRROR_KINDS.find(k => tag.startsWith(k.prefix))
  if (hit) {
    if (hit.stage !== 'date') return { stage: hit.stage, kind: hit.kind }
    const day = isoDay(createdAt)
    if (trip.arrival && day < isoDay(trip.arrival)) return { stage: 'pre', kind: hit.kind }
    if (trip.departure && day > isoDay(trip.departure)) return { stage: 'post', kind: hit.kind }
    return { stage: 'on', kind: hit.kind }
  }
  // A typed reply (staff name or the AI agent's display name), never a system tag.
  if (tag && !tag.startsWith('[') && !/auto-send|^system$/i.test(tag)) return { stage: 'chat', kind: 'chat' }
  return null
}

async function bookingBasics(ref: string) {
  return prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: {
      bookingRef: true, isNumber: true, status: true, operationCountry: true, arrivalDate: true, departureDate: true,
      contactWhatsapp: true, contactPhone: true, agentWhatsapp: true, agentPhone: true,
      passengers: { where: { isLead: true }, take: 1, select: { name: true } },
    },
  })
}

type LinkRow = DoubleTickGroup

async function accessibleLink(id: string, role: string): Promise<{ link: LinkRow; booking: NonNullable<Awaited<ReturnType<typeof bookingBasics>>> }> {
  await requireReady()
  const link = await prisma.doubleTickGroup.findFirst({ where: { id, archivedAt: null } })
  if (!link) throw new DtDeskError('Group not found', 404)
  const booking = await bookingBasics(link.bookingRef)
  if (!booking) throw new DtDeskError('The booking of this group was not found', 404)
  if (!bookingAllowed(booking.operationCountry, role)) throw new DtDeskError('Forbidden', 403)
  return { link, booking }
}

async function applyInfo(linkId: string, info: DtGroupInfo) {
  return prisma.doubleTickGroup.update({
    where: { id: linkId },
    data: {
      status: info.status === 'SUCCESS' || info.status === 'FAILED' ? info.status : 'PENDING',
      inviteLink: info.inviteLink, participants: info.participants, lastSyncAt: new Date(),
      ...(info.status === 'FAILED' ? { lastError: 'DoubleTick could not create this group on WhatsApp.' } : {}),
    },
  })
}

// ── Reads ────────────────────────────────────────────────────────────────────

export async function getDeskState(role: string): Promise<DeskState> {
  const configured = doubleTickConfigured()
  const tablesReady = await doubleTickTablesReady()
  const [enabled, wabaNumber, ch, engineRaw] = await Promise.all([mirrorEnabled(), sendingNumber(), channels(), readSetting(KEY_ENGINE)])
  let stats = { groups: 0, live: 0, sentToday: 0, failedToday: 0 }
  if (tablesReady) {
    const today = new Date(`${isoDay(new Date())}T00:00:00.000Z`)
    const [groups, live, sentToday, failedToday] = await Promise.all([
      prisma.doubleTickGroup.count({ where: { archivedAt: null } }),
      prisma.doubleTickGroup.count({ where: { archivedAt: null, paused: false, status: 'SUCCESS' } }),
      prisma.doubleTickGroupSend.count({ where: { status: 'sent', createdAt: { gte: today } } }),
      prisma.doubleTickGroupSend.count({ where: { status: 'failed', createdAt: { gte: today } } }),
    ])
    stats = { groups, live, sentToday, failedToday }
  }
  let engine: DeskState['engine'] = { lastRunAt: null, lastResult: null }
  try { if (engineRaw) engine = JSON.parse(engineRaw) } catch { /* ignore */ }
  return {
    configured, tablesReady, enabled, wabaNumber,
    channels: ch.list, channelError: ch.error, canAdmin: canAdminDoubleTick(role), stats, engine,
  }
}

export async function listGroupRows(role: string): Promise<GroupRow[]> {
  await requireReady()
  const links = await prisma.doubleTickGroup.findMany({ where: { archivedAt: null }, orderBy: { updatedAt: 'desc' }, take: 300 })
  if (!links.length) return []
  const refs = Array.from(new Set(links.map(l => l.bookingRef)))
  const [bookings, counts, last] = await Promise.all([
    prisma.booking.findMany({
      where: { bookingRef: { in: refs } },
      select: { bookingRef: true, isNumber: true, operationCountry: true, arrivalDate: true, departureDate: true, passengers: { where: { isLead: true }, take: 1, select: { name: true } } },
    }),
    prisma.doubleTickGroupSend.groupBy({ by: ['linkId', 'status'], where: { linkId: { in: links.map(l => l.id) } }, _count: { _all: true } }),
    prisma.doubleTickGroupSend.groupBy({ by: ['linkId'], where: { linkId: { in: links.map(l => l.id) }, status: 'sent' }, _max: { createdAt: true } }),
  ])
  const byRef = new Map(bookings.map(b => [b.bookingRef, b]))
  return links.flatMap(l => {
    const b = byRef.get(l.bookingRef)
    if (b && !bookingAllowed(b.operationCountry, role)) return []
    if (!b && scopeCountry(role)) return []
    const count = (s: string) => counts.find(c => c.linkId === l.id && c.status === s)?._count._all ?? 0
    return [{
      id: l.id, bookingRef: l.bookingRef, shownRef: b?.isNumber || l.bookingRef, leadName: b?.passengers[0]?.name ?? null,
      country: b?.operationCountry ?? null,
      arrival: b ? isoDay(b.arrivalDate) : null, departure: b ? isoDay(b.departureDate) : null,
      tripStage: b ? tripStageOf(b.arrivalDate, b.departureDate) : null,
      subject: l.subject, status: l.status, participants: l.participants, paused: l.paused, streams: parseStreams(l.streams),
      lastSentAt: last.find(x => x.linkId === l.id)?._max.createdAt?.toISOString() ?? null,
      sent: count('sent'), failed: count('failed'),
    }]
  })
}

const remoteCache = new Map<string, { at: number; timeline: TimelineEntry[]; timelineError: string | null; participants: Participant[] | null; participantError: string | null }>()

export async function getGroupDetail(id: string, role: string, opts: { fresh?: boolean } = {}): Promise<GroupDetail> {
  let { link, booking } = await accessibleLink(id, role)

  // Pick up DoubleTick's creation status and invite link.
  const stale = !link.lastSyncAt || Date.now() - link.lastSyncAt.getTime() > (link.status === 'SUCCESS' ? 5 * 60_000 : 20_000)
  if (opts.fresh || stale) {
    try { link = await applyInfo(link.id, await getGroupInfo(link.groupId)) } catch (err) {
      link = await prisma.doubleTickGroup.update({ where: { id: link.id }, data: { lastSyncAt: new Date(), lastError: err instanceof Error ? err.message.slice(0, 300) : 'DoubleTick unreachable' } })
    }
  }

  const sends = await prisma.doubleTickGroupSend.findMany({ where: { linkId: link.id }, orderBy: { createdAt: 'desc' }, take: 200 })
  const coverage = { pre: 0, on: 0, post: 0, chat: 0, desk: 0 } as GroupDetail['coverage']
  for (const s of sends) if (s.status === 'sent' && s.stage in coverage) coverage[s.stage as keyof typeof coverage]++

  // What the group itself shows, from DoubleTick (members' messages too). Cached briefly.
  let remote = remoteCache.get(link.id)
  if (opts.fresh || !remote || Date.now() - remote.at > 25_000) {
    remote = { at: Date.now(), timeline: [], timelineError: null, participants: null, participantError: null }
    if (link.status === 'SUCCESS') {
      const end = isoDay(new Date())
      const days = Math.min(29, Math.max(1, Math.ceil((Date.now() - link.createdAt.getTime()) / 86400000) + 1))
      const [chat, people] = await Promise.allSettled([
        getGroupChat({ groupId: link.groupId, wabaNumber: link.wabaNumber, startDate: addDaysIso(end, -days), endDate: end }),
        listParticipants(link.groupId),
      ])
      if (chat.status === 'fulfilled') {
        remote.timeline = chat.value.map(m => ({
          id: `dt-${m.messageId}`, side: m.senderType === 'CUSTOMER' ? 'member' : 'ops',
          stage: null, kind: null, body: m.text, mediaUrl: m.mediaUrl, mediaType: m.type, status: 'sent', detail: m.messageId,
          senderName: m.senderName ?? m.from, pinned: m.isPinned, trigger: null, at: m.receivedAt,
        }))
      } else remote.timelineError = chat.reason instanceof Error ? chat.reason.message : 'Could not read the group chat'
      if (people.status === 'fulfilled') remote.participants = people.value
      else remote.participantError = people.reason instanceof Error ? people.reason.message : 'Could not read the members'
    }
    remoteCache.set(link.id, remote)
  }

  // Our own sends, merged with the group's copy of them (same DoubleTick message id).
  const ours: TimelineEntry[] = sends.map(s => ({
    id: s.id, side: 'ops', stage: s.stage as TimelineEntry['stage'], kind: s.kind, body: s.body, mediaUrl: s.mediaUrl, mediaType: s.mediaType,
    status: s.status, detail: s.detail, senderName: s.sentByName ?? (s.trigger === 'auto' ? 'Auto copy' : null),
    pinned: s.pinned, trigger: s.trigger, at: s.createdAt.toISOString(),
  }))
  const ourIds = new Map(sends.filter(s => s.dtMessageId).map(s => [s.dtMessageId!, s.id]))
  const pinnedRemote = new Set(remote.timeline.filter(t => t.pinned && t.detail && ourIds.has(t.detail)).map(t => ourIds.get(t.detail!)!))
  for (const o of ours) if (pinnedRemote.has(o.id)) o.pinned = true
  const theirs = remote.timeline.filter(t => !(t.detail && ourIds.has(t.detail)))
  const timeline = [...ours, ...theirs].sort((a, b) => a.at.localeCompare(b.at)).slice(-250)

  const targets = await messageTargetsFor(booking.bookingRef, booking).catch(() => [])
  const counts = await prisma.doubleTickGroupSend.groupBy({ by: ['status'], where: { linkId: link.id }, _count: { _all: true } })
  const last = sends.find(s => s.status === 'sent')

  return {
    id: link.id, bookingRef: link.bookingRef, shownRef: booking.isNumber || link.bookingRef, leadName: booking.passengers[0]?.name ?? null,
    country: booking.operationCountry, arrival: isoDay(booking.arrivalDate), departure: isoDay(booking.departureDate),
    tripStage: tripStageOf(booking.arrivalDate, booking.departureDate),
    subject: link.subject, status: link.status, participants: link.participants, paused: link.paused, streams: parseStreams(link.streams),
    lastSentAt: last?.createdAt.toISOString() ?? null,
    sent: counts.find(c => c.status === 'sent')?._count._all ?? 0, failed: counts.find(c => c.status === 'failed')?._count._all ?? 0,
    groupId: link.groupId, wabaNumber: link.wabaNumber, inviteLink: link.inviteLink, pinDaily: link.pinDaily,
    mirrorFrom: link.mirrorFrom.toISOString(), origin: link.origin, createdByName: link.createdByName, lastError: link.lastError,
    createdAt: link.createdAt.toISOString(), coverage, timeline, timelineError: remote.timelineError,
    participantList: remote.participants, participantError: remote.participantError,
    targets: targets.map(t => ({ who: t.who, phone: t.phone })),
  }
}

export async function findGroupCandidates(q: string, role: string): Promise<Candidate[]> {
  await requireReady()
  const rows = await findCandidates({ q, window: 'upcoming', role })
  const linked = await prisma.doubleTickGroup.findMany({ where: { archivedAt: null, bookingRef: { in: rows.map(r => r.bookingRef) } }, select: { bookingRef: true } })
  const has = new Set(linked.map(l => l.bookingRef))
  return rows.map(r => ({
    bookingRef: r.bookingRef, isNumber: r.isNumber, leadName: r.leadName, status: r.status, country: r.country,
    arrival: r.arrival, departure: r.departure, hasGroup: has.has(r.bookingRef),
  }))
}

export async function listRemoteGroups(): Promise<RemoteGroup[]> {
  await requireReady()
  const waba = await sendingNumber()
  if (!waba) throw new DtDeskError('Pick the DoubleTick sending number in Settings first.')
  const [groups, links] = await Promise.all([
    listRemoteGroupsApi(waba),
    prisma.doubleTickGroup.findMany({ where: { archivedAt: null }, select: { groupId: true, bookingRef: true } }),
  ])
  const linked = new Map(links.map(l => [l.groupId, l.bookingRef]))
  return groups.map(g => ({ groupId: g.groupId, subject: g.subject, status: g.status, participants: g.participants, linkedTo: linked.get(g.groupId) ?? null }))
}

export function defaultSubject(b: { bookingRef: string; isNumber: string | null; arrivalDate: Date; departureDate: Date; passengers: { name: string }[] }): string {
  const lead = (b.passengers[0]?.name ?? '').replace(/\s+/g, ' ').trim()
  return [b.isNumber || b.bookingRef, lead, `${shortDay(b.arrivalDate)}–${shortDay(b.departureDate)}`].filter(Boolean).join(' · ').slice(0, 128)
}

export async function suggestSubject(ref: string, role: string): Promise<string> {
  const b = await bookingBasics(ref)
  if (!b || !bookingAllowed(b.operationCountry, role)) throw new DtDeskError('Booking not found', 404)
  return defaultSubject(b)
}

// ── Writes ───────────────────────────────────────────────────────────────────

interface Actor { name: string; role: string }

async function assertNoActiveGroup(ref: string) {
  const existing = await prisma.doubleTickGroup.findFirst({ where: { bookingRef: ref, archivedAt: null }, select: { id: true } })
  if (existing) throw new DtDeskError('This booking already has a DoubleTick group. Open it from the list.', 409)
}

export async function createBookingGroup(p: { bookingRef: string; subject?: string; streams?: Partial<Streams>; joinApproval?: boolean }, actor: Actor): Promise<string> {
  await requireReady()
  const b = await bookingBasics(p.bookingRef)
  if (!b || !bookingAllowed(b.operationCountry, actor.role)) throw new DtDeskError('Booking not found', 404)
  await assertNoActiveGroup(b.bookingRef)
  const waba = await sendingNumber()
  if (!waba) throw new DtDeskError('Pick the DoubleTick sending number in Settings first.')

  const subject = (p.subject?.trim() || defaultSubject(b)).slice(0, 128)
  const wanted = `ops-${b.bookingRef.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30)}-${randomBytes(3).toString('hex')}`
  const { groupId } = await createGroup({
    wabaNumber: waba, subject, groupId: wanted, joinApprovalMode: p.joinApproval ? 'approval_required' : 'auto_approve',
    description: 'Your trip group. Daily plans, documents and updates for your journey are shared here, and our team is here to help.',
  })
  const streams = { ...DEFAULT_STREAMS, ...(p.streams ?? {}) }
  const id = newId()
  await prisma.doubleTickGroup.create({
    data: {
      id, bookingRef: b.bookingRef, groupId, wabaNumber: waba, subject, status: 'PENDING',
      streams: JSON.stringify(streams), origin: 'created', createdByName: actor.name,
    },
  })
  await getGroupInfo(groupId).then(info => applyInfo(id, info)).catch(() => undefined)
  await logBookingEvent({
    bookingRef: b.bookingRef, section: 'messages', action: 'doubletick-group', status: 'ok', source: 'doubletick',
    summary: `DoubleTick WhatsApp group created: ${subject}`, actor: { name: actor.name },
  }).catch(() => undefined)
  return id
}

export async function linkExistingGroup(p: { bookingRef: string; groupId: string; streams?: Partial<Streams> }, actor: Actor): Promise<string> {
  await requireReady()
  const b = await bookingBasics(p.bookingRef)
  if (!b || !bookingAllowed(b.operationCountry, actor.role)) throw new DtDeskError('Booking not found', 404)
  await assertNoActiveGroup(b.bookingRef)
  const taken = await prisma.doubleTickGroup.findFirst({ where: { groupId: p.groupId, archivedAt: null }, select: { bookingRef: true } })
  if (taken) throw new DtDeskError(`That group is already linked to ${taken.bookingRef}.`, 409)
  const waba = await sendingNumber()
  if (!waba) throw new DtDeskError('Pick the DoubleTick sending number in Settings first.')
  const info = await getGroupInfo(p.groupId)
  const id = newId()
  await prisma.doubleTickGroup.create({
    data: {
      id, bookingRef: b.bookingRef, groupId: info.groupId || p.groupId, wabaNumber: waba, subject: (info.subject || p.groupId).slice(0, 191),
      status: info.status === 'SUCCESS' || info.status === 'FAILED' ? info.status : 'PENDING', inviteLink: info.inviteLink,
      participants: info.participants, streams: JSON.stringify({ ...DEFAULT_STREAMS, ...(p.streams ?? {}) }),
      origin: 'linked', createdByName: actor.name, lastSyncAt: new Date(),
    },
  })
  await logBookingEvent({
    bookingRef: b.bookingRef, section: 'messages', action: 'doubletick-group', status: 'ok', source: 'doubletick',
    summary: `DoubleTick WhatsApp group linked: ${info.subject || p.groupId}`, actor: { name: actor.name },
  }).catch(() => undefined)
  return id
}

export async function updateGroupLink(id: string, role: string, p: { streams?: Partial<Streams>; paused?: boolean; pinDaily?: boolean; subject?: string }) {
  const { link } = await accessibleLink(id, role)
  const data: Record<string, unknown> = {}
  if (p.streams) {
    const cur = parseStreams(link.streams)
    for (const s of STAGES) if (typeof p.streams[s] === 'boolean') cur[s] = p.streams[s]!
    data.streams = JSON.stringify(cur)
  }
  if (typeof p.paused === 'boolean') {
    data.paused = p.paused
    // Coming back from a pause copies only what is new, not what was held back.
    if (!p.paused && link.paused) data.mirrorFrom = new Date()
  }
  if (typeof p.pinDaily === 'boolean') data.pinDaily = p.pinDaily
  if (typeof p.subject === 'string' && p.subject.trim() && p.subject.trim() !== link.subject) {
    if (link.status !== 'SUCCESS') throw new DtDeskError('The group is still being created on WhatsApp; rename it in a minute.')
    await updateGroupSettings(link.groupId, { wabaNumber: link.wabaNumber, subject: p.subject.trim() })
    data.subject = p.subject.trim().slice(0, 128)
  }
  if (Object.keys(data).length) await prisma.doubleTickGroup.update({ where: { id }, data })
}

export async function unlinkGroup(id: string, actor: Actor) {
  const { link } = await accessibleLink(id, actor.role)
  await prisma.doubleTickGroup.update({ where: { id }, data: { archivedAt: new Date() } })
  remoteCache.delete(id)
  await logBookingEvent({
    bookingRef: link.bookingRef, section: 'messages', action: 'doubletick-group', status: 'ok', source: 'doubletick',
    summary: `DoubleTick group unlinked (the WhatsApp group itself was kept): ${link.subject}`, actor: { name: actor.name },
  }).catch(() => undefined)
}

// ── Sending ──────────────────────────────────────────────────────────────────

interface Outgoing { body: string | null; mediaUrl: string | null; mediaType: string | null }

/** Posts one message into the group. Returns DoubleTick's message id. */
async function deliver(groupId: string, m: Outgoing): Promise<string | null> {
  const guard = await brandGuard('whatsapp', 'guest')
  const text = guard.text((m.body ?? '').trim())
  const url = absoluteUrl(m.mediaUrl)
  if (url) {
    const kind = m.mediaType === 'image' ? 'image' : 'document'
    const filename = kind === 'document' ? guard.file(fileNameOf(url)) : undefined
    if (text.length > 3000) {
      await sendGroupText(groupId, text)
      return (await sendGroupMedia(groupId, { kind, url, filename })).messageId
    }
    return (await sendGroupMedia(groupId, { kind, url, caption: text || undefined, filename })).messageId
  }
  if (!text) throw new DtDeskError('Nothing to send')
  return (await sendGroupText(groupId, text)).messageId
}

const isTransient = (err: unknown) => err instanceof DoubleTickError && (err.status === 429 || err.status >= 500)

/** Claims, sends and records one copy. Returns 'sent' | 'failed' | 'dup'. */
async function postOnce(link: LinkRow, item: { sourceId: string | null; dedupeKey: string; stage: string; kind: string; trigger: string; sentByName?: string | null } & Outgoing): Promise<'sent' | 'failed' | 'dup'> {
  const id = newId()
  try {
    await prisma.doubleTickGroupSend.create({
      data: {
        id, linkId: link.id, bookingRef: link.bookingRef, groupId: link.groupId, sourceId: item.sourceId, dedupeKey: item.dedupeKey,
        stage: item.stage, kind: item.kind, trigger: item.trigger, body: item.body, mediaUrl: item.mediaUrl, mediaType: item.mediaType,
        status: 'sending', sentByName: item.sentByName ?? null,
      },
    })
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002') return 'dup'
    throw err
  }
  try {
    const dtMessageId = await deliver(link.groupId, item)
    let pinned = false
    let detail: string | null = null
    if (item.kind === 'daily' && link.pinDaily && dtMessageId) {
      try { await pinMessage(link.groupId, dtMessageId, 1); pinned = true } catch (err) {
        detail = `Sent; not pinned: ${err instanceof Error ? err.message.slice(0, 160) : 'pin refused'}`
      }
    }
    await prisma.doubleTickGroupSend.update({ where: { id }, data: { status: 'sent', dtMessageId, pinned, detail } })
    return 'sent'
  } catch (err) {
    const msg = err instanceof Error ? err.message.slice(0, 400) : 'Send failed'
    await prisma.doubleTickGroupSend.update({ where: { id }, data: { status: isTransient(err) ? 'retry' : 'failed', detail: msg } })
    return 'failed'
  }
}

interface SourceRow { id: string; bookingRef: string; phone: string; body: string | null; mediaUrl: string | null; mediaType: string | null; senderName: string | null; createdAt: Date }

/** The guest messages of one booking that this group should carry, oldest first. */
async function pendingCopies(link: LinkRow, booking: NonNullable<Awaited<ReturnType<typeof bookingBasics>>>, since: Date, streams: Streams) {
  const rows: SourceRow[] = await prisma.whatsAppMessage.findMany({
    where: { bookingRef: link.bookingRef, direction: 'outbound', createdAt: { gte: since }, status: { not: 'pending' } },
    orderBy: { createdAt: 'asc' },
    take: 400,
    select: { id: true, bookingRef: true, phone: true, body: true, mediaUrl: true, mediaType: true, senderName: true, createdAt: true },
  })
  if (!rows.length) return []
  const done = await prisma.doubleTickGroupSend.findMany({
    where: { linkId: link.id, createdAt: { gte: new Date(since.getTime() - 86400000) } },
    select: { dedupeKey: true, kind: true, createdAt: true },
  })
  const seen = new Set(done.map(d => d.dedupeKey))
  const guestCache = new Map<string, boolean>()
  const isGuest = async (phone: string) => {
    const p = normalisePhone(phone)
    if (!guestCache.has(p)) guestCache.set(p, await isGuestNumberOfBooking(booking, p).catch(() => false))
    return guestCache.get(p)!
  }
  const NEAR = 30 * 60_000
  const trip = { arrival: booking.arrivalDate, departure: booking.departureDate }
  const picked: (SourceRow & { stage: Stage; kind: string; dedupeKey: string })[] = []
  const classified = rows.map(r => ({ r, c: classifyMessage(r.senderName, r.createdAt, trip) }))

  for (const { r, c } of classified) {
    if (!c || !streams[c.stage]) continue
    if (!normBody(r.body) && !absoluteUrl(r.mediaUrl)) continue
    const guest = await isGuest(r.phone)
    // Typed replies are copied only from the guest's own chat, never the agent's.
    if (c.kind === 'chat' && !guest) continue
    const dedupeKey = hash(`${c.kind}|${normBody(r.body)}|${r.mediaUrl ?? ''}`)
    if (seen.has(dedupeKey)) continue
    // The agent's copy of an automatic message: skip it when the guest's copy is there too.
    if (!guest) {
      const near = (t: Date) => Math.abs(t.getTime() - r.createdAt.getTime()) < NEAR
      const guestTwin = await (async () => {
        for (const o of classified) {
          if (o.r.id !== r.id && o.c?.kind === c.kind && near(o.r.createdAt) && await isGuest(o.r.phone)) return true
        }
        return false
      })()
      if (guestTwin || done.some(d => d.kind === c.kind && near(d.createdAt))) continue
    }
    seen.add(dedupeKey)
    picked.push({ ...r, stage: c.stage, kind: c.kind, dedupeKey })
  }
  return picked
}

export async function previewCatchUp(id: string, role: string, sinceDay: string): Promise<CatchUpItem[]> {
  const { link, booking } = await accessibleLink(id, role)
  const since = catchUpSince(sinceDay)
  const items = await pendingCopies(link, booking, since, parseStreams(link.streams))
  return items.slice(0, 60).map(i => ({
    sourceId: i.id, stage: i.stage, kind: i.kind, at: i.createdAt.toISOString(),
    preview: normBody(i.body).slice(0, 160) || '(file)', hasMedia: Boolean(absoluteUrl(i.mediaUrl)),
  }))
}

function catchUpSince(day: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new DtDeskError('Pick a start date')
  const d = new Date(`${day}T00:00:00.000Z`)
  if (Date.now() - d.getTime() > 120 * 86400000) throw new DtDeskError('Catch-up reaches back 120 days at most.')
  return d
}

export async function runCatchUp(id: string, actor: Actor, sinceDay: string, onlyIds?: string[]) {
  const { link, booking } = await accessibleLink(id, actor.role)
  if (link.status !== 'SUCCESS') throw new DtDeskError('The group is not ready on WhatsApp yet.')
  const items = (await pendingCopies(link, booking, catchUpSince(sinceDay), parseStreams(link.streams)))
    .filter(i => !onlyIds?.length || onlyIds.includes(i.id))
    .slice(0, 40)
  let sent = 0, failed = 0
  for (const i of items) {
    const r = await postOnce(link, { sourceId: i.id, dedupeKey: i.dedupeKey, stage: i.stage, kind: i.kind, trigger: 'catchup', sentByName: actor.name, body: i.body, mediaUrl: i.mediaUrl, mediaType: i.mediaType })
    if (r === 'sent') sent++
    if (r === 'failed') failed++
    await new Promise(res => setTimeout(res, 350))
  }
  remoteCache.delete(id)
  if (sent) {
    await logBookingEvent({
      bookingRef: link.bookingRef, section: 'messages', action: 'doubletick-copy', status: failed ? 'failed' : 'ok', source: 'doubletick',
      summary: `DoubleTick group caught up: ${sent} earlier message${sent === 1 ? '' : 's'} posted${failed ? `, ${failed} failed` : ''}`, actor: { name: actor.name },
    }).catch(() => undefined)
  }
  return { sent, failed }
}

export async function sendFromDesk(id: string, actor: Actor, p: { text?: string; quick?: QuickKind; date?: string }) {
  const { link, booking } = await accessibleLink(id, actor.role)
  if (link.status !== 'SUCCESS') throw new DtDeskError('The group is not ready on WhatsApp yet.')
  let text = (p.text ?? '').trim()
  let kind = 'desk'
  if (p.quick) {
    const tz = briefingTimezone(booking.operationCountry, booking.bookingRef)
    const today = nowInTz(tz).date
    const arr = isoDay(booking.arrivalDate), dep = isoDay(booking.departureDate)
    const date = p.date && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : today < arr ? arr : today > dep ? dep : today
    const prev = await previewGroupMessage(booking.bookingRef, p.quick, date, undefined)
    if (!prev.text) throw new DtDeskError(prev.empty || 'Nothing to send for that yet')
    text = prev.text
    kind = p.quick
  }
  if (!text) throw new DtDeskError('Type a message first')
  if (text.length > 4096) throw new DtDeskError('That message is too long for WhatsApp (4,096 characters).')
  const r = await postOnce(link, {
    sourceId: null, dedupeKey: `desk-${newId()}`, stage: 'desk', kind, trigger: 'manual', sentByName: actor.name,
    body: text, mediaUrl: null, mediaType: null,
  })
  remoteCache.delete(id)
  if (r !== 'sent') {
    const last = await prisma.doubleTickGroupSend.findFirst({ where: { linkId: link.id }, orderBy: { createdAt: 'desc' }, select: { detail: true } })
    throw new DtDeskError(last?.detail || 'DoubleTick did not send it', 502)
  }
}

export async function retrySend(id: string, sendId: string, actor: Actor) {
  const { link } = await accessibleLink(id, actor.role)
  const s = await prisma.doubleTickGroupSend.findFirst({ where: { id: sendId, linkId: link.id } })
  if (!s) throw new DtDeskError('Message not found', 404)
  if (s.status === 'sent' || s.status === 'sending') throw new DtDeskError('That message was already sent.')
  await resend(link, s.id, s, actor.name)
  remoteCache.delete(id)
}

async function resend(link: LinkRow, sendId: string, s: Outgoing & { kind: string }, by?: string) {
  // Claim the retry so two clicks or ticks cannot both send it.
  const claimed = await prisma.doubleTickGroupSend.updateMany({ where: { id: sendId, status: { in: ['failed', 'retry'] } }, data: { status: 'sending' } })
  if (!claimed.count) return
  try {
    const dtMessageId = await deliver(link.groupId, s)
    await prisma.doubleTickGroupSend.update({ where: { id: sendId }, data: { status: 'sent', dtMessageId, detail: by ? `Resent by ${by}` : 'Resent automatically' } })
  } catch (err) {
    await prisma.doubleTickGroupSend.update({ where: { id: sendId }, data: { status: 'failed', detail: err instanceof Error ? err.message.slice(0, 400) : 'Send failed' } })
  }
}

export async function sendInvite(id: string, actor: Actor, phone: string) {
  const { link, booking } = await accessibleLink(id, actor.role)
  if (!link.inviteLink) throw new DtDeskError('DoubleTick has not given an invite link for this group yet. Press Refresh in a minute.')
  const targets = await messageTargetsFor(booking.bookingRef, booking)
  const target = targets.find(t => normalisePhone(t.phone) === normalisePhone(phone))
  if (!target) throw new DtDeskError('That number is not one of this booking\'s contacts.')
  const text = `You're invited to the WhatsApp group for your trip: *${link.subject}*\n\nEveryone travelling can join, and your daily plan and trip updates will be shared there too.\n\nTap to join: ${link.inviteLink}`
  const lead = booking.passengers[0]?.name ?? null
  const r = await deliverToGuest({ phone: target.phone, text, guestName: lead, bookingRef: booking.bookingRef, tag: INVITE_TAG })
  if (!r.ok) throw new DtDeskError(r.reason || 'The invite could not be sent on WhatsApp.', 502)
  await prisma.whatsAppMessage.create({
    data: { bookingRef: booking.bookingRef, phone: normalisePhone(target.phone), direction: 'outbound', body: text, waMessageId: r.waMessageId, status: 'sent', senderName: `${INVITE_TAG} ${actor.name}`.slice(0, 190) },
  })
  await logBookingEvent({
    bookingRef: booking.bookingRef, section: 'messages', action: 'doubletick-invite', status: 'ok', source: 'doubletick',
    summary: `DoubleTick group invite sent to the ${target.who} on WhatsApp`, actor: { name: actor.name },
  }).catch(() => undefined)
  return { who: target.who }
}

export async function removeMember(id: string, actor: Actor, phone: string) {
  const { link } = await accessibleLink(id, actor.role)
  await removeParticipantApi(link.groupId, phone)
  remoteCache.delete(id)
  await logBookingEvent({
    bookingRef: link.bookingRef, section: 'messages', action: 'doubletick-member', status: 'ok', source: 'doubletick',
    summary: `Removed ${plusNumber(phone)} from the DoubleTick group`, actor: { name: actor.name },
  }).catch(() => undefined)
}

export async function groupSummary(id: string, role: string, days: number): Promise<AiSummary> {
  const { link } = await accessibleLink(id, role)
  const end = isoDay(new Date())
  const start = addDaysIso(end, -(Math.min(7, Math.max(1, Math.round(days))) - 1))
  return getAiSummary(link.groupId, start, end)
}

// ── The mirror engine ────────────────────────────────────────────────────────

/** How far back each tick looks, so a held-back (pending → sent) message is still caught. */
const LOOKBACK_MS = 6 * 3600_000
const SENDS_PER_TICK = 30
const TICK_BUDGET_MS = 50_000

export interface MirrorResult { ready: boolean; idle?: string; groups: number; sent: number; failed: number; settled: number; retried: number }

let running = false
let lastEngineWrite = 0

export async function runDoubleTickMirror(): Promise<MirrorResult> {
  const out: MirrorResult = { ready: false, groups: 0, sent: 0, failed: 0, settled: 0, retried: 0 }
  if (!doubleTickConfigured()) return { ...out, idle: 'no API key' }
  if (!(await doubleTickTablesReady())) return { ...out, idle: 'tables not created' }
  out.ready = true
  if (!(await mirrorEnabled())) return { ...out, idle: 'switched off' }
  if (running) return { ...out, idle: 'previous run still going' }
  running = true
  const started = Date.now()
  try {
    const links = await prisma.doubleTickGroup.findMany({ where: { archivedAt: null, paused: false } })
    out.groups = links.length

    // Groups still being created on WhatsApp: ask DoubleTick how they got on.
    for (const l of links.filter(x => x.status === 'PENDING').slice(0, 5)) {
      try {
        const updated = await applyInfo(l.id, await getGroupInfo(l.groupId))
        Object.assign(l, updated)
        out.settled++
      } catch { /* next tick */ }
    }

    let budget = SENDS_PER_TICK
    // DoubleTick's own hiccups (429/5xx) get one more go a few minutes later.
    const retries = await prisma.doubleTickGroupSend.findMany({
      where: { status: 'retry', updatedAt: { lt: new Date(Date.now() - 3 * 60_000) }, createdAt: { gte: new Date(Date.now() - LOOKBACK_MS) } },
      take: 5,
    })
    for (const s of retries) {
      const link = links.find(l => l.id === s.linkId)
      if (!link || link.status !== 'SUCCESS') continue
      await resend(link, s.id, s)
      out.retried++
      budget--
    }

    for (const link of links.filter(x => x.status === 'SUCCESS')) {
      if (budget <= 0 || Date.now() - started > TICK_BUDGET_MS) break
      const booking = await bookingBasics(link.bookingRef)
      if (!booking || ['CANCELLED', 'PENDING_CANCELLATION'].includes(String(booking.status))) continue
      const since = new Date(Math.max(link.mirrorFrom.getTime(), Date.now() - LOOKBACK_MS))
      const items = await pendingCopies(link, booking, since, parseStreams(link.streams))
      const sentKinds = new Set<string>()
      for (const i of items) {
        if (budget <= 0 || Date.now() - started > TICK_BUDGET_MS) break
        const r = await postOnce(link, { sourceId: i.id, dedupeKey: i.dedupeKey, stage: i.stage, kind: i.kind, trigger: 'auto', body: i.body, mediaUrl: i.mediaUrl, mediaType: i.mediaType })
        if (r === 'dup') continue
        budget--
        if (r === 'sent') { out.sent++; sentKinds.add(KIND_LABEL[i.kind]?.label ?? i.kind) } else out.failed++
        await new Promise(res => setTimeout(res, 300))
      }
      if (sentKinds.size) {
        remoteCache.delete(link.id)
        const kinds = Array.from(sentKinds)
        await logBookingEvent({
          bookingRef: link.bookingRef, section: 'messages', action: 'doubletick-copy', status: 'ok', source: 'scheduler',
          summary: `Copied to the DoubleTick group: ${kinds.join(', ')}`,
        }).catch(() => undefined)
      }
    }
  } finally {
    running = false
  }
  if (out.sent || out.failed || out.settled || out.retried || !lastEngineWrite || Date.now() - lastEngineWrite > 15 * 60_000) {
    lastEngineWrite = Date.now()
    await writeSetting(KEY_ENGINE, JSON.stringify({
      lastRunAt: new Date().toISOString(),
      lastResult: `${out.groups} group${out.groups === 1 ? '' : 's'} · ${out.sent} copied · ${out.failed} failed`,
    })).catch(() => undefined)
  }
  return out
}

