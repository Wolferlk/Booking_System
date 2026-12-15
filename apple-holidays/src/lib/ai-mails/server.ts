/**
 * AI Mails — server reads over the Mail Box thread store.
 *
 * Read-only except `markThreadRead` (clears the unread badge, same as Mail Box).
 * Country scoping is the Mail Box outbox rule: a scoped desk sees its own
 * country's threads plus threads with no country (no booking attached).
 */
import { prisma } from '@/lib/prisma'
import { Prisma, type OperationCountry } from '@prisma/client'
import { canSeeAllCountries } from '@/lib/rbac'
import { isB2cBooking } from '@/lib/booking-source'
import { htmlToText } from '@/lib/mailbox/sync'
import { alwaysCcAddresses, getMailTestMode, internalRecipients } from '@/lib/mailbox/resolve'
import { mailboxSenderAddress } from '@/lib/mailbox/send'
import type { MailboxActor } from '@/lib/mailbox/guard'
import {
  classifySource, deriveState, splitAddresses, uniqAddresses,
  type MailMessageView, type MailRow, type MailsBoard, type MailThreadDetail,
} from './shared'

const MAX_ROWS = 1500
const MAX_DAYS = 93

function countryClause(actor: MailboxActor): Prisma.MailThreadWhereInput {
  const country = actor.country
  const scoped = country && country !== 'ALL' && !canSeeAllCountries(actor.role, country as OperationCountry)
  return scoped ? { OR: [{ operationCountry: null }, { operationCountry: country as OperationCountry }] } : {}
}

export function threadInScope(actor: MailboxActor, operationCountry: string | null): boolean {
  const country = actor.country
  if (!country || country === 'ALL') return true
  if (canSeeAllCountries(actor.role, country as OperationCountry)) return true
  return operationCountry == null || operationCountry === country
}

type ThreadLite = {
  id: string; bookingRef: string | null; subject: string; toAddresses: string; ccAddresses: string
  status: string; error: string | null; replyCount: number; unreadReplies: number
  createdAt: Date; lastMessageAt: Date; sentByName: string | null; sentByEmail: string | null; operationCountry: string | null
  templateId: string | null; agentId: string | null
}

interface BookingFacts { guestName: string | null; agent: string | null; country: string | null }

async function bookingFacts(refs: string[]): Promise<Map<string, BookingFacts>> {
  const out = new Map<string, BookingFacts>()
  if (!refs.length) return out
  const rows = await prisma.booking.findMany({
    where: { bookingRef: { in: refs } },
    select: {
      bookingRef: true, agent: true, operationCountry: true,
      passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
    },
  })
  for (const b of rows) {
    out.set(b.bookingRef, { guestName: b.passengers[0]?.name ?? null, agent: b.agent ?? null, country: b.operationCountry ?? null })
  }
  return out
}

function toRow(
  t: ThreadLite,
  facts: BookingFacts | undefined,
  last: { direction: string; fromName: string; fromAddress: string } | undefined,
  messageCount: number,
  preview: string,
  hasAttachments: boolean,
): MailRow {
  const lastDirection = last ? (last.direction === 'IN' ? 'IN' : 'OUT') : null
  return {
    id: t.id,
    bookingRef: t.bookingRef,
    subject: t.subject,
    to: splitAddresses(t.toAddresses),
    cc: splitAddresses(t.ccAddresses),
    status: t.status,
    error: t.error,
    replyCount: t.replyCount,
    unreadReplies: t.unreadReplies,
    messageCount,
    createdAt: t.createdAt.toISOString(),
    lastMessageAt: t.lastMessageAt.toISOString(),
    sentByName: t.sentByName,
    source: classifySource(t),
    state: deriveState(t, lastDirection),
    lastDirection,
    lastFromName: last?.fromName || null,
    lastFromAddress: last?.fromAddress || null,
    preview,
    country: t.operationCountry ?? facts?.country ?? null,
    guestName: facts?.guestName ?? null,
    agent: facts?.agent ?? null,
    channel: t.bookingRef ? (isB2cBooking(facts?.agent) ? 'B2C' : 'B2B') : null,
    hasAttachments,
  }
}

const SELECT_THREAD = {
  id: true, bookingRef: true, subject: true, toAddresses: true, ccAddresses: true, status: true, error: true,
  replyCount: true, unreadReplies: true, createdAt: true, lastMessageAt: true, sentByName: true, sentByEmail: true,
  operationCountry: true, templateId: true, agentId: true,
} as const

/** Every thread with activity inside [start, end). */
export async function loadMailsBoard(actor: MailboxActor, startIso: string | null, endIso: string | null): Promise<MailsBoard> {
  const now = new Date()
  let end = endIso ? new Date(endIso) : now
  let start = startIso ? new Date(startIso) : new Date(end.getTime() - 7 * 86_400_000)
  if (isNaN(end.getTime())) end = now
  if (isNaN(start.getTime()) || start >= end) start = new Date(end.getTime() - 7 * 86_400_000)
  if (end.getTime() - start.getTime() > MAX_DAYS * 86_400_000) start = new Date(end.getTime() - MAX_DAYS * 86_400_000)

  const where: Prisma.MailThreadWhereInput = {
    ...countryClause(actor),
    lastMessageAt: { gte: start },
    createdAt: { lt: end },
  }

  const [threads, unreadTotal] = await Promise.all([
    prisma.mailThread.findMany({ where, orderBy: { lastMessageAt: 'desc' }, take: MAX_ROWS + 1, select: SELECT_THREAD }),
    prisma.mailThread.count({ where: { ...countryClause(actor), unreadReplies: { gt: 0 } } }),
  ])
  const truncated = threads.length > MAX_ROWS
  const list = threads.slice(0, MAX_ROWS)
  const ids = list.map(t => t.id)

  // Light per-message metadata (no bodies), then a short preview of each thread's last message.
  const metas = ids.length
    ? await prisma.mailThreadMessage.findMany({
        where: { threadId: { in: ids } },
        select: { id: true, threadId: true, direction: true, fromName: true, fromAddress: true, sentAt: true, hasAttachments: true },
      })
    : []
  const lastBy = new Map<string, (typeof metas)[number]>()
  const countBy = new Map<string, number>()
  const attachBy = new Set<string>()
  for (const m of metas) {
    countBy.set(m.threadId, (countBy.get(m.threadId) ?? 0) + 1)
    if (m.hasAttachments) attachBy.add(m.threadId)
    const cur = lastBy.get(m.threadId)
    if (!cur || m.sentAt > cur.sentAt) lastBy.set(m.threadId, m)
  }

  const previews = new Map<string, string>()
  const lastIds = Array.from(lastBy.values()).map(m => m.id)
  for (let i = 0; i < lastIds.length; i += 500) {
    const chunk = lastIds.slice(i, i + 500)
    const rows = await prisma.$queryRaw<{ id: string; t: string | null; h: string | null }[]>`
      SELECT id, LEFT(bodyText, 400) AS t, LEFT(bodyHtml, 6000) AS h
      FROM mail_thread_messages WHERE id IN (${Prisma.join(chunk)})`
    for (const r of rows) {
      const text = (r.t && r.t.trim()) ? r.t : htmlToText(r.h ?? '')
      previews.set(r.id, text.replace(/\s+/g, ' ').trim().slice(0, 220))
    }
  }

  const facts = await bookingFacts(Array.from(new Set(list.map(t => t.bookingRef).filter((r): r is string => !!r))))

  const rows = list.map(t => {
    const last = lastBy.get(t.id)
    return toRow(t, t.bookingRef ? facts.get(t.bookingRef) : undefined, last, countBy.get(t.id) ?? 0, last ? previews.get(last.id) ?? '' : '', attachBy.has(t.id))
  })

  return { rows, start: start.toISOString(), end: end.toISOString(), truncated, unreadTotal }
}

/** One thread with every message and the reply-all defaults. Null when missing or out of scope. */
export async function loadThreadDetail(actor: MailboxActor, id: string, syncError: string | null = null): Promise<MailThreadDetail | null> {
  const t = await prisma.mailThread.findUnique({
    where: { id },
    select: { ...SELECT_THREAD, conversationId: true, mailboxUser: true, messages: { orderBy: { sentAt: 'asc' } } },
  })
  if (!t || !threadInScope(actor, t.operationCountry)) return null

  const facts = t.bookingRef ? (await bookingFacts([t.bookingRef])).get(t.bookingRef) : undefined
  const msgs = t.messages
  const last = msgs[msgs.length - 1]
  const lastText = last ? (last.bodyText?.trim() ? last.bodyText : htmlToText(last.bodyHtml)) : ''
  const row = toRow(t, facts, last, msgs.length, lastText.replace(/\s+/g, ' ').trim().slice(0, 220), msgs.some(m => m.hasAttachments))

  const messages: MailMessageView[] = msgs.map(m => ({
    id: m.id,
    direction: m.direction === 'IN' ? 'IN' : 'OUT',
    fromName: m.fromName,
    fromAddress: m.fromAddress,
    to: splitAddresses(m.toAddresses),
    cc: splitAddresses(m.ccAddresses),
    subject: m.subject,
    bodyHtml: m.bodyHtml,
    bodyText: m.bodyText,
    sentAt: m.sentAt.toISOString(),
    hasAttachments: m.hasAttachments,
    isRead: m.isRead,
  }))

  const mailbox = t.mailboxUser || mailboxSenderAddress()
  const [team, teamAlways, testMode] = await Promise.all([internalRecipients(), alwaysCcAddresses(), getMailTestMode()])
  const teamCc = team.filter(r => r.alwaysCc).map(r => ({ name: r.name, email: r.email, team: r.team }))

  // Reply-all: To = the thread's original To + anyone who wrote back.
  // CC = every other address that appeared anywhere (thread CC, each message's To / CC).
  const inbound = messages.filter(m => m.direction === 'IN')
  const replyTo = uniqAddresses([...splitAddresses(t.toAddresses), ...inbound.map(m => m.fromAddress)], [mailbox])
  const everyone = [
    ...splitAddresses(t.ccAddresses),
    ...messages.flatMap(m => [...m.to, ...m.cc]),
  ]
  const replyCc = uniqAddresses(everyone, [mailbox, ...replyTo, ...teamAlways])

  return {
    row,
    mailbox,
    hasConversation: !!t.conversationId,
    messages,
    replyTo,
    replyCc,
    teamCc,
    testMode,
    syncError,
  }
}

export async function markThreadRead(id: string): Promise<void> {
  await prisma.$transaction([
    prisma.mailThreadMessage.updateMany({ where: { threadId: id, direction: 'IN', isRead: false }, data: { isRead: true } }),
    prisma.mailThread.update({ where: { id }, data: { unreadReplies: 0 } }),
  ])
}
