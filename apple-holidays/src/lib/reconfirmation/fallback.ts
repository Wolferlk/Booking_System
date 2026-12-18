/**
 * Reconfirmation desk — the written fallback.
 *
 * When the AI calls cannot reconfirm a tour (3 tries unanswered, the WhatsApp
 * call request never approved, or the guest cannot be called at all), the
 * final agenda goes out in writing:
 *
 *   • Email   — the agenda PDF with ALL details (drivers included — the same
 *               document as the agenda page's "Download with all details"),
 *               with the final-agenda notice. To the guest when we have a real
 *               guest address, else the agent (booking address, then the Mail
 *               Box agent directory); the agent and Settings → CC are copied.
 *   • WhatsApp — the same PDF to every number the booking's message route
 *               allows (guest / agent / both). Delivery ladder:
 *                 1. the approved `aahaas_final_agenda_reconfirm` template
 *                    (PDF header + the notice — reaches any number, cold);
 *                 2. inside the 24 h window → free text + the PDF;
 *                 3. the approved `aahaas_booking_details` template with a
 *                    short form of the notice.
 *
 * Every guest-facing send honours the test-booking register.
 */
import { prisma } from '@/lib/prisma'
import { AGENDA_INCLUDE, agendaGreetingName, buildAgendaFileName, type AgendaBooking } from '@/lib/agenda-mailer'
import { agendaPdfForSend } from '@/lib/agenda-page-pdf'
import { putUpload } from '@/lib/storage'
import { resolveAgentRecipients, sendMailViaGraph } from '@/lib/send-mail'
import { customerEmailForDisplay } from '@/lib/booking-source'
import { getGuestRoute, pickMessageTargets } from '@/lib/guest-route'
import { getExtraNumberDigits } from '@/lib/guest-extra-numbers'
import { getEmergencyContacts } from '@/lib/emergency-contacts'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import {
  isWithin24hWindow, listMetaTemplates, normalisePhone, sendViaMetaApi, sendViaMetaTemplate, uploadMetaMedia,
  type WaTemplateSummary,
} from '@/lib/whatsapp'
import { sendBookingDocTemplate, dateSpan, paxLabel, param, renderBody } from '@/lib/booking-details-template'
import {
  FINAL_AGENDA_NOTICE, REASON_META,
  type FallbackEmailResult, type FallbackReason, type FallbackWaResult,
} from './types'

export const WA_TAG = '[RECONFIRM]'

// ─── WhatsApp template ───────────────────────────────────────────────────────

export const RECONFIRM_TEMPLATE_NAME =
  process.env.WHATSAPP_RECONFIRM_TEMPLATE?.trim() || 'aahaas_final_agenda_reconfirm'
export const RECONFIRM_TEMPLATE_LANG =
  process.env.WHATSAPP_RECONFIRM_TEMPLATE_LANG?.trim() || 'en'

/** Submitted to Meta once (Reconfirmation → Settings → WhatsApp template). */
export const RECONFIRM_TEMPLATE_BODY =
  '*AppleHolidays - Final Agenda*\n\n' +
  'Hello {{1}}, we tried to reach you by phone to reconfirm your trip {{2}} ({{3}}) but could not get through, ' +
  'so we are sharing your final agenda in writing. Please find it attached.\n\n' +
  FINAL_AGENDA_NOTICE.join('\n\n')

export const RECONFIRM_TEMPLATE_EXAMPLES = ['Mr. Harre', 'IS48953', '23 Sep 2026 to 27 Sep 2026']
export const RECONFIRM_TEMPLATE_FOOTER = 'AppleHolidays Operations'

let tplCache: { at: number; all: WaTemplateSummary[] | null; error: string | null } | null = null

export async function reconfirmTemplateStatus(fresh = false): Promise<{ name: string; status: string | null; error: string | null }> {
  if (fresh || !tplCache || Date.now() - tplCache.at > 10 * 60_000) {
    try {
      tplCache = { at: Date.now(), all: await listMetaTemplates('ALL'), error: null }
    } catch (err) {
      tplCache = { at: Date.now(), all: tplCache?.all ?? null, error: err instanceof Error ? err.message : String(err) }
    }
  }
  const t = tplCache.all?.find(x => x.name === RECONFIRM_TEMPLATE_NAME && (x.language || 'en').startsWith(RECONFIRM_TEMPLATE_LANG))
    ?? tplCache.all?.find(x => x.name === RECONFIRM_TEMPLATE_NAME)
  return { name: RECONFIRM_TEMPLATE_NAME, status: t?.status ?? null, error: tplCache.error }
}

export function forgetReconfirmTemplateCache(): void { tplCache = null }

// ─── Facts ───────────────────────────────────────────────────────────────────

export function loadFallbackBooking(ref: string) {
  return prisma.booking.findUnique({ where: { bookingRef: ref }, include: AGENDA_INCLUDE })
}

function esc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function contextLine(reason: FallbackReason, attempts: number): string {
  switch (reason) {
    case 'NO_ANSWER':
      return `We tried to reach you by phone ${attempts > 1 ? `${attempts} times` : ''} to reconfirm your upcoming trip, but we were unable to get through.`.replace('  ', ' ')
    case 'NOT_APPROVED':
      return 'We tried to reconfirm your upcoming trip by WhatsApp call, but the call request was not approved, so we could not reach you.'
    case 'MANUAL':
      return 'Ahead of your upcoming trip, we are sharing your final agenda for your reference.'
    default:
      return 'We were unable to reach you by phone to reconfirm your upcoming trip.'
  }
}

/** The final-agenda email body. Also the on-screen preview. */
export function buildFallbackEmailHtml(booking: AgendaBooking, opts: { reason: FallbackReason; attempts: number; note?: string | null }): string {
  const name = esc(agendaGreetingName(booking))
  const ref = esc(booking.isNumber?.trim() || booking.bookingRef)
  const dates = esc(dateSpan(booking.arrivalDate, booking.departureDate))
  const pax = esc(paxLabel(booking.paxAdults, booking.paxChildren, booking.paxInfants))
  const firstItem = booking.tourAgenda?.items?.[0]
  const firstLine = firstItem
    ? `${new Date(firstItem.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })}${(firstItem.meetingTime || firstItem.timeFrom) ? ` · ${esc(String(firstItem.meetingTime || firstItem.timeFrom))}` : ''} — ${esc(firstItem.location || 'Arrival')}`
    : null
  const note = opts.note?.trim()
    ? `<p style="margin:0 0 16px;padding:12px 14px;background:#fffbeb;border-left:3px solid #d97706;border-radius:4px;white-space:pre-wrap">${esc(opts.note.trim())}</p>`
    : ''
  const contacts = getEmergencyContacts(booking.operationCountry)
    .map(c => `<div style="margin:2px 0">📞 ${esc(c.name)}: ${esc(c.phone)}</div>`).join('')

  return `
  <div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;font-size:14px;line-height:1.6;max-width:640px">
    <p style="margin:0 0 12px">Dear ${name},</p>
    <p style="margin:0 0 16px">Greetings from Apple Holidays!</p>
    <p style="margin:0 0 16px">${esc(contextLine(opts.reason, opts.attempts))} Please find attached the <strong>final agenda</strong> for your trip.</p>
    ${note}
    <div style="margin:0 0 18px;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px">
      <div style="margin:2px 0">📋 <strong>Booking Reference:</strong> ${ref}</div>
      <div style="margin:2px 0">📅 <strong>Travel Dates:</strong> ${dates}</div>
      <div style="margin:2px 0">👥 <strong>Passengers:</strong> ${pax}</div>
      ${firstLine ? `<div style="margin:2px 0">🚩 <strong>First service:</strong> ${firstLine}</div>` : ''}
    </div>
    <div style="margin:0 0 18px;padding:14px 16px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px">
      ${FINAL_AGENDA_NOTICE.map((p, i) => `<p style="margin:${i ? '10px' : '0'} 0 0">${i === 0 ? `<strong>${esc(p)}</strong>` : esc(p)}</p>`).join('')}
    </div>
    <p style="margin:0 0 16px">If anything in the agenda needs to be corrected, please reply to this email or message us on WhatsApp as soon as possible.</p>
    <p style="margin:0 0 4px"><strong>Emergency Contacts:</strong></p>
    <div style="margin:0 0 16px">${contacts}</div>
    <p style="margin:0 0 4px">Thank you!</p>
    <p style="margin:0"><strong>Apple Holidays Operations Team</strong></p>
  </div>`
}

export function fallbackSubject(booking: AgendaBooking): string {
  const ref = booking.isNumber?.trim() || booking.bookingRef
  return `Final Agenda — ${ref} | ${agendaGreetingName(booking)} | ${dateSpan(booking.arrivalDate, booking.departureDate)}`
}

/** WhatsApp free-text version (inside the 24 h window). */
export function buildFallbackWhatsappText(booking: AgendaBooking, reason: FallbackReason, attempts: number): string {
  const ref = booking.isNumber?.trim() || booking.bookingRef
  return [
    '*AppleHolidays — Final Agenda* 📋',
    '',
    `Hello ${agendaGreetingName(booking)},`,
    `${contextLine(reason, attempts)} Your final agenda for trip ${ref} (${dateSpan(booking.arrivalDate, booking.departureDate)}) is attached.`,
    '',
    ...FINAL_AGENDA_NOTICE.flatMap((p, i) => (i ? ['', p] : [`*${p}*`])),
  ].join('\n')
}

// ─── WhatsApp reply reconfirm (Settings → waReplyReconfirm) ─────────────────

const dm = (d: Date | string) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })

/**
 * What the guest should check before the trip — sent with the "reply YES" ask:
 * arrival flight (or a request for it), the first service, hotels, guests.
 */
export function replyAskFacts(booking: AgendaBooking): string[] {
  const out: string[] = []
  const f = booking.flights?.[0]
  out.push(f
    ? `✈️ Arrival flight: ${f.flightNo} on ${dm(f.date)}, landing ${f.arrTime || '—'} at ${f.toApt}`
    : '✈️ Arrival flight: we do not have it yet — please send your flight number and landing time')
  const first = booking.tourAgenda?.items?.[0]
  if (first) {
    const t = first.meetingTime || first.timeFrom
    out.push(`🚩 First service: ${dm(first.date)}${t ? ` at ${t}` : ''} — ${String(first.location || 'Arrival').replace(/\s+/g, ' ').slice(0, 140)}`)
  }
  const hotels = (booking.accommodations ?? []).filter(a => a.hotel?.trim() && !a.ownArrangement).slice(0, 4)
  if (hotels.length) out.push(`🏨 Hotels: ${hotels.map(h => `${h.hotel.trim()} (${h.city}, from ${dm(h.checkIn)})`).join('; ')}`)
  out.push(`👥 Guests: ${paxLabel(booking.paxAdults, booking.paxChildren, booking.paxInfants)}`)
  return out
}

export const REPLY_ASK_LINE = 'Please reply *YES* to reconfirm your trip. If anything needs to change (flight, pickup time, hotel, number of guests), reply with the change and our team will contact you.'

/** Free text (24 h window): the final agenda + the facts + "reply YES". */
export function buildReplyAskWhatsappText(booking: AgendaBooking, reason: FallbackReason, attempts: number): string {
  const ref = booking.isNumber?.trim() || booking.bookingRef
  return [
    '*AppleHolidays — Please reconfirm your trip* ✅',
    '',
    `Hello ${agendaGreetingName(booking)},`,
    `${contextLine(reason, attempts)} Your final agenda for trip ${ref} (${dateSpan(booking.arrivalDate, booking.departureDate)}) is attached.`,
    '',
    '*Please check:*',
    ...replyAskFacts(booking),
    '',
    `👉 ${REPLY_ASK_LINE}`,
    '',
    ...FINAL_AGENDA_NOTICE.flatMap((p, i) => (i ? ['', p] : [`*${p}*`])),
  ].join('\n')
}

/** {{6}} of the booking-details template for the reply ask — one line, ≤ 300 characters. */
function replyAskNote(booking: AgendaBooking): string {
  const first = booking.tourAgenda?.items?.[0]
  const t = first ? (first.meetingTime || first.timeFrom) : null
  const pickup = first ? ` First service ${dm(first.date)}${t ? ` ${t}` : ''}.` : ''
  return `Please reply YES to reconfirm this final agenda.${pickup} If anything must change (flight, pickup, hotel, guests), reply with it and our team will call you.`
}

/** {{6}} of the booking-details template — one line, ≤ 300 characters. */
const SHORT_NOTICE =
  'This is your FINAL agenda; all services run as per this confirmed schedule. ' +
  'As we could not reconfirm by phone, the ground team cannot be held responsible for services missed due to the guest or agent being unreachable.'

/**
 * The agenda PDF with all details. The agenda page's own "Download with all
 * details" copy when it is current (drawn in the browser — lib/agenda-page-pdf),
 * else the server-made PDF with all details.
 */
export async function buildFallbackPdf(booking: AgendaBooking): Promise<{ buffer: Buffer; filename: string; source: 'page' | 'system' }> {
  const items = booking.tourAgenda?.items ?? []
  const pdf = await agendaPdfForSend(booking.bookingRef, booking, items)
  return { buffer: pdf.buffer, filename: buildAgendaFileName(booking).replace(/\.pdf$/i, '_Final_Agenda.pdf'), source: pdf.source }
}

/**
 * Keep a copy of the sent PDF for the chat log, once per file, so OPS shows the
 * attachment next to the message (VN42219: the template carried the PDF to the
 * guest, but OPS logged text only and it read as "message only"). Best-effort.
 */
const storedPdfUrl = new WeakMap<Buffer, Promise<string | null>>()
function chatCopyOf(pdf: { buffer: Buffer; filename: string }): Promise<string | null> {
  const hit = storedPdfUrl.get(pdf.buffer)
  if (hit) return hit
  const base = (process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim() || '').replace(/\/+$/, '')
  const job = putUpload(`whatsapp/${Date.now()}-${pdf.filename}`, pdf.buffer, 'application/pdf')
    .then(stored => (stored.startsWith('http') || !base ? stored : `${base}${stored}`))
    .catch(err => {
    console.error('[reconfirm] storing the sent PDF failed:', err instanceof Error ? err.message : err)
    return null
  })
  storedPdfUrl.set(pdf.buffer, job)
  return job
}

// ─── Recipients ──────────────────────────────────────────────────────────────

const isAddress = (v: string | null | undefined): v is string => !!v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())

export interface FallbackRecipients {
  email: { to: string | null; cc: string[]; source: FallbackEmailResult['source']; reachesClient: boolean }
  whatsapp: { who: 'guest' | 'agent'; phone: string }[]
  testBooking: boolean
}

export async function resolveFallbackRecipients(booking: AgendaBooking, ccExtra: string[]): Promise<FallbackRecipients> {
  const route = await getGuestRoute(booking.bookingRef)
  const guestEmail = route.messages !== 'agent' ? customerEmailForDisplay(booking.agent, booking.contactEmail) : null
  const agent = await resolveAgentRecipients({ bookingRef: booking.bookingRef, agent: booking.agent, agentEmail: booking.agentEmail })
    .catch(() => null)
  const agentReal = agent && agent.source !== 'fallback' ? agent : null

  let to: string | null = null
  let source: FallbackEmailResult['source'] = null
  const cc: string[] = []
  if (isAddress(guestEmail)) {
    to = guestEmail.trim(); source = 'guest'
    if (agentReal && route.messages !== 'guest') cc.push(agentReal.to, ...agentReal.cc)
  } else if (agentReal) {
    to = agentReal.to; source = agentReal.source === 'booking' ? 'agent' : 'directory'
    cc.push(...agentReal.cc)
  }
  // No guest or agent address anywhere → no email at all. A copy that only
  // reaches our own inbox reconfirms nobody; the case goes to Needs attention
  // until someone adds an address or a WhatsApp number.
  const ccAll = Array.from(new Set([...cc, ...ccExtra].map(a => a.trim().toLowerCase()).filter(a => isAddress(a) && a !== to?.toLowerCase())))

  const testBooking = await isTestBookingForGuestMessages(booking.bookingRef).catch(() => false)
  // The guest's extra WhatsApp numbers get the final agenda too.
  // Same rule as the desk's readiness (reach.ts): a number needs at least 8 digits.
  const whatsapp = testBooking ? [] : pickMessageTargets(booking, route.messages, await getExtraNumberDigits(booking.bookingRef).catch(() => []))
    .filter(t => t.phone.replace(/\D/g, '').length >= 8)
  return { email: { to, cc: ccAll, source, reachesClient: !!to }, whatsapp, testBooking }
}

// ─── Sending ─────────────────────────────────────────────────────────────────

export async function sendFallbackEmail(p: {
  booking: AgendaBooking
  pdf: { buffer: Buffer; filename: string }
  to: string
  cc: string[]
  reason: FallbackReason
  attempts: number
  note?: string | null
  subjectPrefix?: string
}): Promise<void> {
  await sendMailViaGraph({
    to: p.to,
    cc: p.cc,
    audience: 'guest',
    track: { kind: 'reconfirm', bookingRef: p.booking.bookingRef, label: 'Reconfirmation · final agenda' },
    subject: `${p.subjectPrefix ?? ''}${fallbackSubject(p.booking)}`,
    bodyHtml: buildFallbackEmailHtml(p.booking, { reason: p.reason, attempts: p.attempts, note: p.note }),
    attachment: { name: p.pdf.filename, contentType: 'application/pdf', buffer: p.pdf.buffer },
  })
}

function waId(res: unknown, key: 'template' | 'media' | 'text'): string | null {
  const v = (res as Record<string, { messages?: { id?: string }[] } | undefined> | null)?.[key]
  return v?.messages?.[0]?.id ?? null
}

/** One WhatsApp delivery of the final agenda, down the ladder. Never throws. */
export async function sendFallbackWhatsapp(p: {
  booking: AgendaBooking
  pdf: { buffer: Buffer; filename: string }
  phone: string
  who: FallbackWaResult['who']
  reason: FallbackReason
  attempts: number
  senderName: string
  /**
   * WhatsApp reply reconfirm: ask the guest to reply YES. The order becomes
   * free text (24 h window, full facts) → booking template with the ask in
   * its note → the reconfirm template (no ask — it has fixed wording).
   */
  askReply?: boolean
}): Promise<FallbackWaResult> {
  const phone = normalisePhone(p.phone)
  const base: FallbackWaResult = { who: p.who, phone, ok: false, via: null }
  if (!phone || phone.length < 8) return { ...base, error: 'not a valid WhatsApp number (needs the country code)' }
  const ref = p.booking.isNumber?.trim() || p.booking.bookingRef
  const name = agendaGreetingName(p.booking)
  const dates = dateSpan(p.booking.arrivalDate, p.booking.departureDate)
  const errors: string[] = []

  const log = async (body: string, via: FallbackWaResult['via'], id: string | null) => {
    const mediaUrl = await chatCopyOf(p.pdf)
    await prisma.whatsAppMessage.create({
      data: {
        bookingRef: p.booking.bookingRef, phone, direction: 'outbound', body, waMessageId: id, status: 'sent',
        senderName: `${WA_TAG} ${p.senderName}`.trim(),
        mediaUrl, mediaType: mediaUrl ? 'document' : null, mediaMimeType: mediaUrl ? 'application/pdf' : null,
      },
    }).catch(() => {})
    return { ...base, ok: true, via, waMessageId: id }
  }

  // The dedicated template — cold delivery, full notice.
  const viaReconfirmTemplate = async (): Promise<FallbackWaResult | null> => {
    const tpl = await reconfirmTemplateStatus().catch(() => null)
    if (tpl?.status !== 'APPROVED') return null
    try {
      const params = [param(name, 'Guest'), param(ref), param(dates)]
      const mediaId = await uploadMetaMedia(p.pdf.buffer, p.pdf.filename)
      const res = await sendViaMetaTemplate({
        to: phone, templateName: RECONFIRM_TEMPLATE_NAME, lang: RECONFIRM_TEMPLATE_LANG,
        bodyParams: params, headerDocument: { id: mediaId, filename: p.pdf.filename },
      })
      if (res) return await log(renderBody(RECONFIRM_TEMPLATE_BODY, params), 'reconfirm_template', waId(res, 'template'))
      errors.push('WhatsApp is not configured on this server')
    } catch (err) {
      errors.push(`template: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200))
    }
    return null
  }

  // Inside the 24 h window — free text with the full notice + the PDF.
  const viaFreeText = async (): Promise<FallbackWaResult | null> => {
    if (!(await isWithin24hWindow(phone).catch(() => false))) return null
    try {
      const text = p.askReply
        ? buildReplyAskWhatsappText(p.booking, p.reason, p.attempts)
        : buildFallbackWhatsappText(p.booking, p.reason, p.attempts)
      const res = await sendViaMetaApi({ to: phone, message: text, media: { buffer: p.pdf.buffer, filename: p.pdf.filename, kind: 'document' } })
      if (res) return await log(text, 'free_text', waId(res, 'text'))
    } catch (err) {
      errors.push(`free text: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200))
    }
    return null
  }

  // The approved booking-documents template with the short notice (or the ask).
  const viaBookingTemplate = async (): Promise<FallbackWaResult | null> => {
    try {
      const sent = await sendBookingDocTemplate({
        bookingRef: p.booking.bookingRef,
        to: phone,
        document: { buffer: p.pdf.buffer, filename: p.pdf.filename, mimeType: 'application/pdf' },
        attachedLabel: 'Final Agenda (PDF)',
        // So the chat log keeps the PDF too (booking-details-template stores it when given a base URL).
        baseUrl: (process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim() || '').replace(/\/+$/, '') || undefined,
        note: p.askReply ? replyAskNote(p.booking) : SHORT_NOTICE,
        senderName: `${WA_TAG} ${p.senderName}`.trim(),
      })
      return { ...base, ok: true, via: 'booking_template', waMessageId: sent.waMessageId }
    } catch (err) {
      errors.push(`booking template: ${err instanceof Error ? err.message : String(err)}`.slice(0, 240))
    }
    return null
  }

  const ladder = p.askReply
    ? [viaFreeText, viaBookingTemplate, viaReconfirmTemplate]
    : [viaReconfirmTemplate, viaFreeText, viaBookingTemplate]
  for (const step of ladder) {
    const r = await step()
    if (r) return r
  }
  return { ...base, error: errors.join(' · ') || 'not sent' }
}

export function reasonText(reason: FallbackReason): string {
  return REASON_META[reason] ?? reason
}
