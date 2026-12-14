import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireMailbox, toStringArray } from '@/lib/mailbox/guard'
import {
  normaliseAddresses, replyInConversation, sendTrackedMail, ThreadUnavailableError, mailboxSenderAddress,
  type TrackedSendResult,
} from '@/lib/mailbox/send'
import { alwaysCcAddresses, getMailTestMode } from '@/lib/mailbox/resolve'
import { logBookingEvent } from '@/lib/booking-logs'
import { threadInScope } from '@/lib/ai-mails/server'
import { textToEmailHtml } from '@/lib/ai-mails/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

interface ReplyBody {
  to?: string[] | string
  cc?: string[] | string
  text?: string
  /** The original mail is gone from the mailbox — send this as a fresh mail (new thread). */
  startNew?: boolean
}

/**
 * Reply-all into the thread from AI Mails. Only ever sends on an explicit click.
 * - The team always-CC list (Mail Box → internal list) is re-added here, so a
 *   crafted request cannot drop the internal copy.
 * - Test mode (`use_test_data`) diverts To / CC to the test addresses, like Mail Box.
 * - The body is plain text from the composer, escaped into simple HTML here.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const gate = await requireMailbox('use')
  if ('error' in gate) return gate.error
  const actor = gate.actor

  const thread = await prisma.mailThread.findUnique({ where: { id: params.id } })
  if (!thread || !threadInScope(actor, thread.operationCountry)) return buildApiError('Mail not found', 404)
  const body = await req.json().catch(() => null) as ReplyBody | null
  if (!body) return buildApiError('Invalid request body')
  const text = String(body.text ?? '').trim()
  if (!text) return buildApiError('The message is empty')
  if (text.length > 20_000) return buildApiError('The message is too long')

  const mailbox = (thread.mailboxUser || mailboxSenderAddress()).toLowerCase()
  const notMailbox = (a: string) => a.toLowerCase() !== mailbox
  let to = normaliseAddresses(toStringArray(body.to)).filter(notMailbox)
  if (!to.length) return buildApiError('At least one "To" recipient is required')
  let cc = normaliseAddresses([...toStringArray(body.cc), ...(await alwaysCcAddresses())]).filter(notMailbox)

  const testMode = await getMailTestMode()
  if (testMode.enabled) {
    to = normaliseAddresses([testMode.to])
    cc = normaliseAddresses([testMode.cc])
  }

  const booking = thread.bookingRef
    ? await prisma.booking.findUnique({ where: { bookingRef: thread.bookingRef }, select: { contactEmail: true } })
    : null
  const guestMail = booking?.contactEmail?.trim().toLowerCase()
  const audience: 'guest' | 'agent' = guestMail && to.some(a => a.toLowerCase() === guestMail) ? 'guest' : 'agent'

  const bodyHtml = textToEmailHtml(text)
  const now = new Date()
  const startNew = body.startNew === true || !thread.conversationId

  let sent: TrackedSendResult
  let targetThreadId = thread.id
  try {
    if (!startNew) {
      sent = await replyInConversation({
        conversationId: thread.conversationId!, mailboxUser: thread.mailboxUser, to, cc, bodyHtml, audience,
      })
    } else {
      const subject = /^re:/i.test(thread.subject) ? thread.subject : `RE: ${thread.subject}`
      sent = await sendTrackedMail({ to, cc, subject, bodyHtml, audience, replyTo: actor.email || undefined })
      const created = await prisma.mailThread.create({
        data: {
          bookingRef: thread.bookingRef, subject, toAddresses: sent.to.join(', '), ccAddresses: sent.cc.join(', '),
          conversationId: sent.conversationId, internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null,
          graphMessageId: sent.graphMessageId, mailboxUser: sent.mailboxUser, status: 'SENT',
          sentByName: actor.name, sentByEmail: actor.email, operationCountry: thread.operationCountry,
          lastMessageAt: now, lastSyncedAt: now,
        },
      })
      targetThreadId = created.id
    }
  } catch (err) {
    if (err instanceof ThreadUnavailableError) {
      return Response.json({
        success: false, code: 'THREAD_GONE',
        error: 'The earlier email is no longer in the mailbox, so it cannot be replied to in the same thread. Nothing was sent.',
      }, { status: 409 })
    }
    const msg = err instanceof Error ? err.message : String(err)
    if (thread.bookingRef) {
      await logBookingEvent({
        bookingRef: thread.bookingRef, section: 'messages', action: 'ai_mail_reply', status: 'failed', reason: msg,
        summary: `AI Mails reply on "${thread.subject.slice(0, 120)}" failed`, actor: { name: actor.name },
      }).catch(() => undefined)
    }
    return buildApiError(`The email was not sent: ${msg.slice(0, 300)}`, 502)
  }

  // Record our message in the thread (the Sent Items copy is skipped by sync).
  await prisma.mailThreadMessage.create({
    data: {
      threadId: targetThreadId, direction: 'OUT', graphId: null,
      internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null,
      fromAddress: sent.mailboxUser, fromName: actor.name,
      toAddresses: sent.to.join(', '), ccAddresses: sent.cc.join(', '),
      subject: startNew ? (/^re:/i.test(thread.subject) ? thread.subject : `RE: ${thread.subject}`) : `RE: ${thread.subject.replace(/^re:\s*/i, '')}`,
      bodyHtml, bodyText: text, isRead: true, sentAt: now,
    },
  }).catch(err => console.warn('[ai-mails] reply sent but not recorded:', err instanceof Error ? err.message : err))

  // Answering a thread means its replies have been read.
  await prisma.mailThreadMessage.updateMany({ where: { threadId: thread.id, direction: 'IN', isRead: false }, data: { isRead: true } }).catch(() => undefined)
  await prisma.mailThread.update({
    where: { id: thread.id },
    data: startNew ? { unreadReplies: 0 } : { unreadReplies: 0, lastMessageAt: now },
  }).catch(() => undefined)

  if (thread.bookingRef) {
    await logBookingEvent({
      bookingRef: thread.bookingRef, section: 'messages', action: 'ai_mail_reply', status: 'ok',
      summary: `${startNew ? 'New mail' : 'Reply'} sent from AI Mails to ${sent.to.join(', ')}${sent.cc.length ? ` (cc ${sent.cc.length})` : ''}`,
      actor: { name: actor.name },
    }).catch(() => undefined)
  }

  return buildApiSuccess(
    { threadId: targetThreadId, newThread: startNew, to: sent.to, cc: sent.cc, testMode: testMode.enabled },
    testMode.enabled ? 'Sent to the TEST addresses (test mode is on).' : startNew ? 'Sent as a new mail.' : 'Reply sent in the thread.',
  )
}
