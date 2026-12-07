/**
 * AI Messages — server side. Read-only: SELECTs on `whatsapp_messages`,
 * `bookings`, the test-booking register, and n8n's receipt table (through
 * whatsapp-shared-inbox-sync). Nothing here writes or sends.
 *
 * One row per OUTBOUND WhatsApp message in a date window, with who it was for,
 * what kind of send it was, where it got to (sent → delivered → read, or why
 * it failed), which template carried it and whether the person replied.
 */
import { prisma } from '@/lib/prisma'
import { rowsInScope } from '@/lib/whatsapp-message-report'
import { failureDetailsFor, receiptTimesFor, NON_RETRYABLE_FAILURES } from '@/lib/whatsapp-shared-inbox-sync'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { dateInTz, shiftDate, zonedDayStart } from '@/lib/reports/report-window'
import { TEMPLATE_GUEST_MESSAGE } from '@/lib/guest-message-template'
import { TEMPLATE_DRIVER_ASSIGN, TEMPLATE_DRIVER_CANCEL } from '@/lib/driver-assignment-whatsapp'
import { TEMPLATE_DRIVER_BOARD } from '@/lib/driver-auto/notify'
import { TEMPLATE_DRIVER_ADVANCE } from '@/lib/driver-log-notify'
import { TEMPLATE_SETTLEMENT_DOCS } from '@/lib/sl-settlement-docs-notify'
import { TEMPLATE_WELCOME, TEMPLATE_REMINDER } from '@/lib/portal-link-whatsapp'
import { TEMPLATE_BOOKING_DETAILS } from '@/lib/booking-details-template'
import { TEMPLATE_AGENT_DIGEST, TEMPLATE_AGENT_TICKETS, TEMPLATE_AGENT_DIGEST_PDF, TEMPLATE_AGENT_TICKETS_PDF } from '@/lib/agent-digest/server'
import { loadMovementWaConfig } from '@/lib/movement-whatsapp'
import {
  normaliseStatus, parseSender,
  type MessageDetail, type MessagesBoard, type SentMessage, type TemplateInfo, type ParsedSender,
} from './shared'

/** Widest window one board covers. */
export const MAX_DAYS = 31
/** Most rows one board loads; above this the response says `truncated`. */
const ROW_CAP = 6000
/** Receipt times are fetched for the list only up to this many messages. */
const RECEIPT_LIST_CAP = 4000

const DAY_MS = 86_400_000
const IN_CHUNK = 1000

async function inChunks<K, T>(keys: K[], fn: (chunk: K[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < keys.length; i += IN_CHUNK) out.push(...await fn(keys.slice(i, i + IN_CHUNK)))
  return out
}

/** Files that are not a booking: agent digests, the driver board, unlinked chats. */
function fileOf(ref: string): { bookingRef: string | null; fileLabel: string | null } {
  if (!ref) return { bookingRef: null, fileLabel: null }
  if (ref.startsWith('UNKNOWN:')) return { bookingRef: null, fileLabel: 'Unlinked chat' }
  if (ref === 'AGENT-DIGEST') return { bookingRef: null, fileLabel: 'Agent digest' }
  if (ref === 'DRIVER-BOARD') return { bookingRef: null, fileLabel: 'Driver board' }
  if (ref === 'COMPLAINT-ALERT') return { bookingRef: null, fileLabel: 'Complaint alert (staff)' }
  if (!/\d/.test(ref)) return { bookingRef: null, fileLabel: ref }
  return { bookingRef: ref, fileLabel: null }
}

/** The guest-message template wraps desk text — its first line is fixed wording. */
const GUEST_WRAPPER = /^Hello .+?, here is an update about your trip \(booking .+?\):/

/**
 * Which template carried this message.
 *
 * The row stores the text, not how it was sent. Some senders write the template
 * into the body ("[Template: x]", "… via template x", the guest-message wrapper)
 * — that is exact. Otherwise it follows each sender's own rule: free-form text
 * only reaches someone whose 24-hour window is open, so a send outside the
 * window went as that sender's template.
 */
function templateOf(
  p: ParsedSender,
  body: string,
  hasWamid: boolean,
  hasMedia: boolean,
  windowOpen: boolean,
  movementTemplate: string,
): TemplateInfo {
  const logged = /^\[Template:\s*([^\]]+)\]/.exec(body)?.[1] ?? /via template\s+\(?([a-z0-9_]+)/i.exec(body)?.[1]
  if (logged) return { name: logged.trim(), mode: 'template', source: 'logged' }
  if (GUEST_WRAPPER.test(body)) return { name: TEMPLATE_GUEST_MESSAGE, mode: 'template', source: 'logged' }

  const tpl = (name: string | null): TemplateInfo => ({ name, mode: 'template', source: 'inferred' })
  const free: TemplateInfo = { name: null, mode: 'free', source: 'inferred' }
  const byWindow = (name: string | null): TemplateInfo => (windowOpen ? free : tpl(name))

  switch (p.category) {
    case 'driver_assign':  return tpl(TEMPLATE_DRIVER_ASSIGN)
    case 'driver_cancel':  return tpl(TEMPLATE_DRIVER_CANCEL)
    case 'driver_board':   return tpl(TEMPLATE_DRIVER_BOARD)
    case 'agent_digest':
      return p.tag === 'AGENT-TICKETS'
        ? tpl(hasMedia ? TEMPLATE_AGENT_TICKETS_PDF : TEMPLATE_AGENT_TICKETS)
        : tpl(hasMedia ? TEMPLATE_AGENT_DIGEST_PDF : TEMPLATE_AGENT_DIGEST)
    case 'booking_docs':   return byWindow(TEMPLATE_BOOKING_DETAILS)
    // Always the approved template (lib/agenda-release/engine.ts → sendBookingDocTemplate).
    case 'agenda_release': return { name: TEMPLATE_BOOKING_DETAILS, mode: 'template', source: 'logged' }
    case 'portal':         return tpl(p.tag === 'PORTAL-REMINDER' ? TEMPLATE_REMINDER : TEMPLATE_WELCOME)
    // The brief goes as the template (it has a wamid); the long follow-up is free text.
    case 'movement':       return hasWamid ? tpl(movementTemplate) : free
    case 'driver_advance': return byWindow(TEMPLATE_DRIVER_ADVANCE)
    case 'driver_docs':    return byWindow(TEMPLATE_SETTLEMENT_DOCS)
    case 'daily_plan':
    case 'daily_plan_test':
    case 'feedback':
    case 'call_approval':
    case 'desk':           return byWindow(TEMPLATE_GUEST_MESSAGE)
    default:               return byWindow(null)
  }
}

export interface BoardOptions {
  from?: string | null
  to?: string | null
  tz: string
  role: string | null | undefined
}

export async function buildMessagesBoard(o: BoardOptions): Promise<MessagesBoard | { error: string }> {
  const DAY = /^\d{4}-\d{2}-\d{2}$/
  const today = dateInTz(new Date(), o.tz)
  const yesterday = shiftDate(today, -1)
  let from = o.from && DAY.test(o.from) ? o.from : yesterday
  let to = o.to && DAY.test(o.to) ? o.to : from
  if (to < from) [from, to] = [to, from]
  if (shiftDate(from, MAX_DAYS - 1) < to) return { error: `Pick a window of ${MAX_DAYS} days or less.` }

  const start = zonedDayStart(from, o.tz)
  const end = zonedDayStart(shiftDate(to, 1), o.tz)

  // ── Outbound rows in the window (newest first, capped) ───────────────────
  const raw = await prisma.whatsAppMessage.findMany({
    where:   { direction: 'outbound', createdAt: { gte: start, lt: end } },
    orderBy: { createdAt: 'desc' },
    take:    ROW_CAP + 1,
    select: {
      id: true, bookingRef: true, phone: true, body: true, waMessageId: true, status: true,
      senderName: true, mediaUrl: true, mediaType: true, createdAt: true,
    },
  })
  const truncated = raw.length > ROW_CAP
  const rows = await rowsInScope(o.role, truncated ? raw.slice(0, ROW_CAP) : raw)

  const phones = Array.from(new Set(rows.map(r => r.phone).filter(Boolean)))
  const refs = Array.from(new Set(rows.map(r => fileOf(r.bookingRef).bookingRef).filter((r): r is string => !!r)))
  const wamids = rows.map(r => r.waMessageId).filter((w): w is string => !!w)
  const failedWamids = rows.filter(r => r.status === 'failed' && r.waMessageId).map(r => r.waMessageId!)
  const receiptsLoaded = wamids.length <= RECEIPT_LIST_CAP

  const [inbound, bookings, testRefs, failures, receipts, movementCfg] = await Promise.all([
    // Replies: 24h before the window (was the window open?) to 24h after (did they reply?).
    inChunks(phones, c => prisma.whatsAppMessage.findMany({
      where:  { phone: { in: c }, direction: 'inbound', createdAt: { gte: new Date(start.getTime() - DAY_MS), lt: new Date(end.getTime() + DAY_MS) } },
      select: { phone: true, createdAt: true, senderName: true },
    })),
    inChunks(refs, c => prisma.booking.findMany({
      where:  { bookingRef: { in: c } },
      select: { bookingRef: true, operationCountry: true, agent: true, passengers: { where: { isLead: true }, take: 1, select: { name: true } } },
    })),
    testBookingGuestBlockRefs().catch(() => [] as string[]),
    failureDetailsFor(failedWamids),
    receiptsLoaded ? receiptTimesFor(wamids) : Promise.resolve(new Map()),
    loadMovementWaConfig().catch(() => null),
  ])

  // Inbound times per phone, ascending, + the chat's WhatsApp name.
  const inByPhone = new Map<string, number[]>()
  const chatName = new Map<string, string>()
  for (const m of inbound.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const list = inByPhone.get(m.phone) ?? []
    list.push(m.createdAt.getTime())
    inByPhone.set(m.phone, list)
    if (m.senderName && !/^\+?\d+$/.test(m.senderName)) chatName.set(m.phone, m.senderName)
  }
  const lastBefore = (list: number[] | undefined, t: number) => {
    if (!list) return null
    let found: number | null = null
    for (const x of list) { if (x <= t) found = x; else break }
    return found
  }
  const firstAfter = (list: number[] | undefined, t: number) => list?.find(x => x > t) ?? null

  const bk = new Map(bookings.map(b => [b.bookingRef.toUpperCase(), b]))
  const tests = new Set(testRefs.map(r => r.toUpperCase()))
  const movementTemplate = movementCfg?.templateName ?? 'apple_holidays_movement_brief'

  const messages: SentMessage[] = rows.map(r => {
    const t = r.createdAt.getTime()
    const ins = inByPhone.get(r.phone)
    const last = lastBefore(ins, t)
    const windowOpen = last != null && t - last < DAY_MS
    const reply = firstAfter(ins, t)
    const p = parseSender(r.senderName)
    const body = r.body ?? ''
    const file = fileOf(r.bookingRef)
    const b = file.bookingRef ? bk.get(file.bookingRef.toUpperCase()) : undefined
    const status = normaliseStatus(r.status)
    const fd = r.waMessageId ? failures.get(r.waMessageId) : undefined
    const hasMedia = !!(r.mediaUrl || r.mediaType)
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      phone: r.phone,
      bookingRef: file.bookingRef,
      fileLabel: file.fileLabel,
      customerName: b?.passengers[0]?.name ?? null,
      chatName: chatName.get(r.phone) ?? null,
      country: b?.operationCountry ?? null,
      agent: b?.agent ?? null,
      category: p.category,
      tag: p.tag,
      audience: p.audience,
      recipient: p.recipient,
      staff: p.staff,
      status,
      rawStatus: r.status,
      failure: status === 'failed' || status === 'retried'
        ? {
            code: fd?.code ?? null,
            reason: fd?.reason ?? (r.waMessageId ? 'WhatsApp did not say why.' : 'The send was refused before it reached WhatsApp (no message id).'),
            retryable: !(fd?.code != null && NON_RETRYABLE_FAILURES.has(fd.code)),
          }
        : null,
      // Meta 131047 = "plain text outside the 24h window" — proof it went as free text.
      template: fd?.code === 131047
        ? ({ name: null, mode: 'free', source: 'logged' } as TemplateInfo)
        : templateOf(p, body, !!r.waMessageId, hasMedia, windowOpen, movementTemplate),
      windowOpen,
      preview: body.replace(/\s+/g, ' ').trim().slice(0, 240),
      hasMedia,
      mediaType: r.mediaType,
      receipts: r.waMessageId ? receipts.get(r.waMessageId) ?? null : null,
      repliedAt: reply != null && reply - t < DAY_MS ? new Date(reply).toISOString() : null,
      isTest: p.category === 'daily_plan_test' || (!!file.bookingRef && tests.has(file.bookingRef.toUpperCase())),
      waMessageId: r.waMessageId,
    }
  })

  return {
    window: { from, to, today, yesterday, tz: o.tz },
    messages,
    truncated,
    receiptsLoaded,
  }
}

/** One message in full, with a few messages either side from the same chat. */
export async function messageDetail(id: string, role: string | null | undefined): Promise<MessageDetail | null> {
  const row = await prisma.whatsAppMessage.findUnique({
    where:  { id },
    select: { id: true, bookingRef: true, phone: true, body: true, mediaUrl: true, mediaType: true, mediaMimeType: true, createdAt: true, direction: true },
  })
  if (!row || row.direction !== 'outbound') return null
  if (!(await rowsInScope(role, [row])).length) return null

  const sel = { id: true, createdAt: true, direction: true, body: true, senderName: true, status: true } as const
  const [before, after] = await Promise.all([
    prisma.whatsAppMessage.findMany({ where: { phone: row.phone, createdAt: { lt: row.createdAt } }, orderBy: { createdAt: 'desc' }, take: 4, select: sel }),
    prisma.whatsAppMessage.findMany({ where: { phone: row.phone, createdAt: { gt: row.createdAt } }, orderBy: { createdAt: 'asc' }, take: 4, select: sel }),
  ])
  const ctx = (m: (typeof before)[number], self = false) => ({
    id: m.id, at: m.createdAt.toISOString(), direction: m.direction,
    preview: (m.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 160), senderName: m.senderName, status: m.status, self,
  })
  return {
    id: row.id,
    body: row.body ?? '',
    mediaUrl: row.mediaUrl,
    mediaType: row.mediaType,
    mediaMimeType: row.mediaMimeType,
    context: [
      ...before.reverse().map(m => ctx(m)),
      { id: row.id, at: row.createdAt.toISOString(), direction: 'outbound', preview: (row.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 160), senderName: null, status: '', self: true },
      ...after.map(m => ctx(m)),
    ],
  }
}
