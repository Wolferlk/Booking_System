/**
 * POST /api/bookings/[ref]/whatsapp — send a customer their booking documents.
 *
 * Delivery goes through the APPROVED Meta template `aahaas_booking_details`
 * with the PDF in its DOCUMENT header, so it lands whether or not the customer
 * has messaged us in the last 24 hours. Nothing is queued and nobody is asked
 * to reply first; see lib/booking-details-template.ts for why that changed.
 *
 * Two things a template cannot carry, and what happens to them:
 *   • a Word (.docx) attachment — Meta accepts only a PDF in a template header
 *   • a send with no attachment at all — a document header needs a document
 * Both fall back to free-form, which WhatsApp only delivers inside the 24h
 * window. When that window is shut, a bare message goes out on the guest-message
 * template instead (lib/guest-message-template.ts). Until that template is
 * approved, and always for a Word file, we send the approved opener template (which
 * does land cold) and QUEUE the send: a template we push never reopens the
 * window — only the customer's own reply does — so the opener asks for one and
 * the queued document goes out on that inbound. The caller is told it is
 * queued, not sent.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { prisma } from '@/lib/prisma'
import { whatsappInboxCountry } from '@/lib/whatsapp'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import {
  isWithin24hWindow,
  deliverConfirmationNow,
  sendOpenerAndQueue,
  buildBookingPdf,
  type PdfType,
  type FileFormat,
} from '@/lib/booking-whatsapp-delivery'
import { sendBookingDocTemplate } from '@/lib/booking-details-template'
import { sendGuestMessageTemplate, GuestTemplateUnavailableError } from '@/lib/guest-message-template'
import { cleanWamid } from '@/lib/whatsapp-reply'

export const dynamic = 'force-dynamic'
// Rendering the document then uploading it to Meta takes far longer than the
// platform's default function timeout. Without this the request is killed mid-flight
// and the gateway serves its own HTML 502 in place of our JSON. Matches agenda/send.
export const maxDuration = 120

const DOC_LABEL: Record<PdfType, string> = {
  confirmation: 'Tour Confirmation (PDF)',
  full:         'Full Tour Details & Vouchers (PDF)',
}

function getPublicBaseUrl(req: NextRequest): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    req.nextUrl.origin
  ).replace(/\/+$/, '')
}

export async function POST(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!['TE_USER', 'BT_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session.user.role)) {
    return buildApiError('Forbidden', 403)
  }

  // The Vietnam desk sends only on its own bookings — same scope as the inbox.
  const scopeCountry = whatsappInboxCountry(session.user.role)
  if (scopeCountry) {
    const booking = await prisma.booking.findUnique({
      where:  { bookingRef: params.ref },
      select: { operationCountry: true },
    })
    if (booking?.operationCountry !== scopeCountry) return buildApiError('Forbidden', 403)
  }

  const { to, name, message, note, attachPdf, pdfType, fileFormat, replyTo: rawReplyTo } = await req.json() as {
    to:          string
    name:        string
    /** Free-form body — used only on the fallback path a template cannot cover. */
    message?:    string
    /** The desk's own line inside the template ({{6}}). */
    note?:       string
    attachPdf?:  boolean
    pdfType?:    PdfType
    /** 'word' attaches the .docx twin of the same document; defaults to PDF. */
    fileFormat?: FileFormat
    /** wamid of the message being replied to (quoted reply). Free-form text only. */
    replyTo?:    string
  }
  const replyTo = cleanWamid(rawReplyTo)

  if (!to) return buildApiError('Phone number is required')

  const type       = pdfType === 'full' ? 'full' : 'confirmation'
  const format     = fileFormat === 'word' ? 'word' : 'pdf'
  const senderName = session.user.name ?? session.user.email ?? 'Staff'
  const baseUrl    = getPublicBaseUrl(req)
  const attach     = attachPdf !== false
  const docLabel   = type === 'full' ? 'Full Details + Vouchers' : 'Tour Confirmation'

  try {
    // ── The normal path: template + PDF, delivered cold ───────────────────
    if (attach && format === 'pdf') {
      const pdf = await buildBookingPdf(params.ref, type as PdfType, 'pdf')
      const sent = await sendBookingDocTemplate({
        bookingRef:    params.ref,
        to,
        document:      pdf,
        attachedLabel: DOC_LABEL[type as PdfType],
        note,
        facts:         name?.trim() ? { guestName: name.trim() } : undefined,
        senderName,
        baseUrl,
      })
      return buildApiSuccess(
        { delivered: true, channel: 'template', waMessageId: sent.waMessageId },
        `WhatsApp ${docLabel} sent to ${sent.phone}`,
      )
    }

    // ── Fallback: no PDF to put in the header, so free-form or nothing ────
    if (!message) return buildApiError('A message is required for a free-form send')

    if (!(await isWithin24hWindow(to))) {
      // A bare message rides the guest-message template, which lands cold, so
      // the guest has it now rather than whenever they next write to us.
      if (!attach) {
        try {
          const sent = await sendGuestMessageTemplate({
            to, guestName: name || 'Guest', bookingRef: params.ref, text: message,
          })
          for (const part of sent.sent) {
            await prisma.whatsAppMessage.create({
              data: {
                bookingRef: params.ref, phone: sent.phone, direction: 'outbound',
                body: part.text, waMessageId: part.waMessageId, status: 'sent', senderName,
              },
            })
          }
          // A later part failed: the guest has the start, so the rest waits for their reply.
          if (sent.unsent) {
            await prisma.whatsAppMessage.create({
              data: {
                bookingRef: params.ref, phone: sent.phone, direction: 'outbound',
                body: sent.unsent, status: 'pending', senderName,
              },
            })
          }
          const parts = sent.sent.length
          return buildApiSuccess(
            { delivered: true, queued: Boolean(sent.unsent), channel: 'guest-template', parts },
            sent.unsent
              ? `Sent ${parts} part${parts === 1 ? '' : 's'} via WhatsApp template; the rest is queued until the guest replies.`
              : `Sent via WhatsApp template${parts > 1 ? ` in ${parts} parts` : ''} (24h window closed).`,
          )
        } catch (err) {
          if (!(err instanceof GuestTemplateUnavailableError)) throw err
          console.warn('[WhatsApp] guest template unavailable, falling back to opener + queue:', err.message)
        }
      }

      // Window shut. Send the approved opener template (it lands cold) and queue
      // this send — Meta reopens the window only on the CUSTOMER's own message,
      // so the opener asks them to reply and the queue flushes on that inbound.
      await sendOpenerAndQueue({
        ref: params.ref, to, name: name ?? 'Guest', message,
        attachPdf: attach, pdfType: type as PdfType, fileFormat: format as FileFormat,
        senderName, baseUrl,
      })
      return buildApiSuccess(
        { delivered: false, queued: true, channel: 'opener-queued' },
        attach
          ? `A ${format === 'word' ? 'Word file' : 'PDF'} can only be sent free-form, and this customer has not ` +
            `messaged us in the last 24 hours. We sent them the approved reply request — the ${docLabel} ` +
            `(${format === 'word' ? 'Word' : 'PDF'}) goes out automatically the moment they message back.`
          : 'A message with no attachment can only be sent inside the 24h window. We sent the approved reply ' +
            'request — this message goes out automatically the moment the customer messages back.',
      )
    }

    await deliverConfirmationNow({
      ref: params.ref, to, name: name ?? 'Guest', message,
      attachPdf: attach, pdfType: type as PdfType, fileFormat: format as FileFormat,
      senderName, baseUrl, replyTo,
    })
    return buildApiSuccess({ delivered: true, channel: 'freeform' }, `WhatsApp ${docLabel} sent to ${to}`)
  } catch (err) {
    // 422, not 502: a send that Meta refused is this request's problem, not an
    // upstream outage — and the proxy in front of us replaces a 5xx body with its
    // own HTML error page, which strips the one sentence telling the desk what to
    // fix (an unregistered template, a number not on WhatsApp).
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[WhatsApp] send failed:', msg)
    return buildApiError(msg, 422)
  }
}
