/**
 * POST /api/bookings/[ref]/mail-thread/reply
 *   { emailId, to[], cc[], html, attachAgendaPdf?, attachBookingPdf? }
 *
 * Sends the desk's message INTO the booking's ERP mail thread (see
 * src/lib/booking-mail-thread/server.ts for how it is threaded) and records it
 * as a Mail Box conversation, so it shows under Conversations and replies are
 * synced like any other Mail Box send.
 *
 * Rules that hold on the server whatever the browser sent:
 *   - the email must belong to this booking;
 *   - no-reply / system / ERP-inbox / our own address is ever mailed;
 *   - the sender's name is always signed at the bottom;
 *   - the always-copied team is re-added; test mode diverts everything.
 */
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { threadContext } from '@/lib/booking-mail-thread/guard'
import {
  blockedReason, readEmail, replySubject, sendThreadMail, signatureHtml, threadHeaders,
} from '@/lib/booking-mail-thread/server'
import { alwaysCcAddresses, getMailTestMode } from '@/lib/mailbox/resolve'
import { normaliseAddresses } from '@/lib/mailbox/send'
import { toStringArray } from '@/lib/mailbox/guard'
import { htmlToText } from '@/lib/mailbox/sync'
import { AGENDA_INCLUDE, buildAgendaFileName } from '@/lib/agenda-mailer'
import { generateAgendaPdf } from '@/lib/generate-agenda-pdf'
import { generateConfirmationPdf } from '@/lib/generate-booking-pdf'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export async function POST(req: Request, { params }: { params: { ref: string } }) {
  const ctx = await threadContext(params.ref)
  if ('error' in ctx) return ctx.error
  if (ctx.erpError) return buildApiError(ctx.erpError, 503)
  const { actor, booking } = ctx

  const body = await req.json().catch(() => null) as {
    emailId?: number; to?: string[]; cc?: string[]; html?: string
    attachAgendaPdf?: boolean; attachBookingPdf?: boolean
  } | null
  if (!body) return buildApiError('Invalid request body')

  const emailId = Number(body.emailId)
  if (!ctx.emails.some(e => e.id === emailId)) return buildApiError('That email does not belong to this booking', 404)
  const email = await readEmail(emailId).catch(() => null)
  if (!email) return buildApiError('The email could not be read', 404)

  const message = String(body.html ?? '').trim()
  if (!htmlToText(message).trim() && !body.attachAgendaPdf && !body.attachBookingPdf) {
    return buildApiError('Write a message first')
  }

  let to = normaliseAddresses(toStringArray(body.to))
  let cc = normaliseAddresses([...toStringArray(body.cc), ...(await alwaysCcAddresses())])
  if (!to.length) return buildApiError('Add at least one "To" recipient')
  const blocked = [...to, ...cc].map(e => ({ e, why: blockedReason(e) })).filter(x => x.why)
  if (blocked.length) {
    return buildApiError(`Not sent — ${blocked.map(b => `${b.e} is ${b.why}`).join('; ')}. Remove it and send again.`, 422)
  }

  const testMode = await getMailTestMode()
  if (testMode.enabled) {
    to = normaliseAddresses([testMode.to])
    cc = normaliseAddresses([testMode.cc])
  }

  const headers = await threadHeaders(email)
  const subject = replySubject(headers.subject || email.subject)
  const when = email.at ? new Date(email.at).toUTCString().replace(' GMT', '') : ''
  const quote = `<div style="margin-top:16px;padding:8px 10px;border-left:3px solid #cbd5e1;color:#64748b;font-family:Arial,Helvetica,sans-serif;font-size:12px">`
    + `In reply to: <strong>${esc(email.subject)}</strong><br>${esc(email.fromName || email.from)}${when ? ` · ${esc(when)}` : ''}</div>`
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1e293b;line-height:1.55">${message}</div>`
    + signatureHtml(actor) + quote

  const attachments: { name: string; contentType: string; buffer: Buffer }[] = []
  try {
    if (body.attachAgendaPdf) {
      const full = await prisma.booking.findUnique({ where: { bookingRef: booking.bookingRef }, include: AGENDA_INCLUDE })
      if (!full?.tourAgenda?.items.length) return buildApiError('This booking has no movement chart to attach yet')
      const pdf = await generateAgendaPdf(full.bookingRef, full as never, full.tourAgenda.items as never, false)
      attachments.push({ name: buildAgendaFileName(full), contentType: 'application/pdf', buffer: pdf })
    }
    if (body.attachBookingPdf) {
      const full = await prisma.booking.findUnique({
        where: { bookingRef: booking.bookingRef },
        include: {
          passengers: { orderBy: [{ isLead: 'desc' }, { name: 'asc' }] },
          flights: { orderBy: { date: 'asc' } },
          accommodations: { orderBy: { checkIn: 'asc' } },
          itineraryItems: { orderBy: { dayNo: 'asc' } },
          emergencyContacts: true,
          tourAgenda: { include: { items: { orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }], include: { assignment: true } } } },
        },
      })
      attachments.push({ name: `AppleHolidays-${booking.bookingRef}.pdf`, contentType: 'application/pdf', buffer: await generateConfirmationPdf(full) })
    }
  } catch (err) {
    return buildApiError(`Could not build the PDF: ${err instanceof Error ? err.message : 'unknown error'}`)
  }

  // Written first as FAILED, so an attempt that throws is still on record.
  const thread = await prisma.mailThread.create({
    data: {
      bookingRef: booking.bookingRef,
      subject,
      toAddresses: to.join(', '),
      ccAddresses: cc.join(', '),
      status: 'FAILED',
      error: 'Send not completed',
      sentByName: actor.name,
      sentByEmail: actor.email,
      operationCountry: booking.operationCountry ?? null,
      lastMessageAt: new Date(),
    },
  })

  try {
    const sent = await sendThreadMail({
      to, cc, subject, html,
      replyTo: actor.email || undefined,
      senderName: actor.name,
      inReplyTo: headers.internetMessageId,
      references: headers.references,
      attachments,
    })
    const now = new Date()
    await prisma.$transaction([
      prisma.mailThread.update({
        where: { id: thread.id },
        data: {
          status: 'SENT', error: null,
          mailboxUser: sent.mailboxUser,
          conversationId: sent.conversationId,
          internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null,
          graphMessageId: sent.graphMessageId,
          lastMessageAt: now, lastSyncedAt: now,
        },
      }),
      prisma.mailThreadMessage.create({
        data: {
          threadId: thread.id,
          direction: 'OUT',
          graphId: sent.graphMessageId,
          internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null,
          fromAddress: sent.mailboxUser,
          fromName: actor.name,
          toAddresses: sent.to.join(', '),
          ccAddresses: sent.cc.join(', '),
          subject,
          bodyHtml: html,
          bodyText: htmlToText(html).slice(0, 100_000),
          hasAttachments: attachments.length > 0,
          isRead: true,
          sentAt: now,
        },
      }),
    ])
    const where = headers.ok ? 'in the booking thread' : 'as a reply (not threaded by headers)'
    return buildApiSuccess(
      { threadId: thread.id, threaded: headers.ok, to: sent.to, cc: sent.cc, testMode: testMode.enabled },
      testMode.enabled ? `Test mode is ON — sent to ${sent.to.join(', ')} instead` : `Sent ${where} to ${sent.to.join(', ')}`,
    )
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Send failed'
    await prisma.mailThread.update({ where: { id: thread.id }, data: { status: 'FAILED', error: msg.slice(0, 2000) } })
    return buildApiError(msg, 502)
  }
}
