/**
 * Vietnam agenda services — booking requests emailed to suppliers, and every
 * way an answer comes back. Server only.
 *
 *   compose    The request panel builds the email (brand logo, tour code, lead
 *              guest + contact, pax ages, MC line date, hotel, pickup & drop,
 *              tour description) and staff may edit all of it before sending.
 *   send       From the OPS mailbox as a Mail Box thread (so replies are
 *              seen), CC = what staff chose (Settings → default CC pre-filled),
 *              with a confirmation link. Planned parts become Requested.
 *   answers    One path for all three sources, `applyAnswers`:
 *                - the supplier's link page (/supplier-confirm/<token>);
 *                - OpenAI reading the supplier's email reply (Settings → AI);
 *                - staff accepting an AI suggestion.
 *              Confirmed parts become CONFIRMED on the chart. A refusal is
 *              kept on the request, marks the part "needs reassign" and emails
 *              the sender + Settings → notify list.
 *   reassign   Staff move a refused part to another supplier: it goes back to
 *              Planned under the new supplier, ready to request again.
 *
 * Only a SHA-256 of the link token is stored. Nothing is emailed to a supplier
 * unless a staff member pressed Send.
 */
import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendTrackedMail, mailboxSenderAddress, normaliseAddresses } from '@/lib/mailbox/send'
import { syncThreadReplies, htmlToText } from '@/lib/mailbox/sync'
import { sendMailViaGraph } from '@/lib/send-mail'
import { logBookingEvent } from '@/lib/booking-logs'
import { to12h } from '@/lib/clock-time'
import { isMissingTable, toService } from './server'
import { getVnSettings } from './settings'
import { logoFor, senderFor, type VnServicesSettings } from './settings-shared'
import { classifyReply } from './ai-replies'
import {
  KIND_CONFIG, detailLines, longDate, nightsBetween, paxLabel, requestStatusFrom,
  type AiVerdict, type BookingContext, type PartAnswer, type PartResponse, type PublicRequestView,
  type RequestStatus, type ServiceKind, type SupplierRequest, type VnService,
} from './shared'

const DAY_MS = 86_400_000
export const CONFIRM_LINK_TOKEN = '{{CONFIRM_LINK}}'

export function appUrl(): string {
  return (process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://ops.aahaas.com').replace(/\/+$/, '')
}

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex')
const newToken = () => crypto.randomBytes(24).toString('base64url')

const esc = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const asResponses = (v: Prisma.JsonValue | null): Record<string, PartResponse> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as unknown as Record<string, PartResponse> : {}
const asIds = (v: Prisma.JsonValue): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const asVerdict = (v: Prisma.JsonValue | null): AiVerdict | null =>
  v && typeof v === 'object' && !Array.isArray(v) && 'decision' in v ? v as unknown as AiVerdict : null
const asStatus = (s: string): RequestStatus =>
  (['SENT', 'FAILED', 'PARTLY_CONFIRMED', 'CONFIRMED', 'DECLINED'] as const).includes(s as RequestStatus) ? s as RequestStatus : 'SENT'

type Actor = { id?: string | null; name?: string | null; email?: string | null }

// ── Context the email is built from ──────────────────────────────────────────

interface Movement { id: string; date: Date; location: string; fromPoint: string | null; toPoint: string | null; details: string | null }
interface Stay { hotel: string; city: string; checkIn: Date; checkOut: Date; address: string | null }

export interface EmailContext {
  booking: BookingContext
  sender: string
  logoUrl: string | null
  movements: Map<string, Movement>
  stays: Stay[]
}

const day = (d: Date | string) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10)

/** The booking facts a supplier needs. Guest contact only when Settings allow it. */
export async function bookingContextFor(bookingRef: string, settings?: VnServicesSettings): Promise<BookingContext & { stays: Stay[] }> {
  const s = settings ?? await getVnSettings()
  const b = await prisma.booking.findUnique({
    where: { bookingRef },
    select: {
      bookingRef: true, agent: true, paxAdults: true, paxChildren: true,
      contactPhone: true, contactWhatsapp: true, contactEmail: true,
      passengers: { select: { name: true, type: true, age: true, isLead: true, contact: true }, orderBy: [{ isLead: 'desc' }, { name: 'asc' }] },
      accommodations: { select: { hotel: true, city: true, checkIn: true, checkOut: true, address: true }, orderBy: { checkIn: 'asc' } },
    },
  })
  const pax = b?.passengers ?? []
  const lead = pax.find(p => p.isLead) ?? pax[0]
  const typeLabel = (t: string) => (/child/i.test(t) ? 'Child' : /infant/i.test(t) ? 'Infant' : 'Adult')
  const withAge = pax.filter(p => p.age != null)
  return {
    bookingRef,
    sender: senderFor(s),
    leadName: lead?.name ?? null,
    agent: b?.agent ?? null,
    paxAdults: b?.paxAdults ?? null,
    paxChildren: b?.paxChildren ?? null,
    childAges: pax.filter(p => /child/i.test(String(p.type)) && p.age != null).map(p => `${p.age} yrs`).join(', ') || null,
    paxAges: withAge.length ? withAge.map(p => `${typeLabel(String(p.type))} ${p.age}`).join(', ') : null,
    guestPhone: s.includeGuestContact ? (lead?.contact || b?.contactWhatsapp || b?.contactPhone || null) : null,
    guestEmail: s.includeGuestContact ? (b?.contactEmail || null) : null,
    stays: b?.accommodations ?? [],
  }
}

export async function emailContextFor(bookingRef: string, services: VnService[]): Promise<EmailContext> {
  const settings = await getVnSettings()
  const { stays, ...booking } = await bookingContextFor(bookingRef, settings)
  const ids = Array.from(new Set(services.map(s => s.agendaItemId).filter((x): x is string => !!x)))
  const items = ids.length ? await prisma.agendaItem.findMany({
    where: { id: { in: ids }, agenda: { booking: { bookingRef } } },
    select: { id: true, date: true, location: true, fromPoint: true, toPoint: true, details: true },
  }) : []
  const logo = logoFor(settings)
  return {
    booking,
    sender: senderFor(settings),
    logoUrl: logo ? `${appUrl()}${logo}` : null,
    movements: new Map(items.map(i => [i.id, i])),
    stays,
  }
}

const stayOnDate = (stays: Stay[], d: string) => stays.find(x => day(x.checkIn) <= d && d < day(x.checkOut))

// ── Email ────────────────────────────────────────────────────────────────────

export function requestSubject(sender: string, bookingRef: string, provider: string): string {
  return `${sender} - ${bookingRef} - ${provider.toUpperCase()} - Booking request / Đặt dịch vụ`.slice(0, 480)
}

/**
 * The supplier email. `link` may be CONFIRM_LINK_TOKEN while staff edit it;
 * the real link is put in at send time.
 */
export function renderRequestEmail(opts: {
  provider: string; services: VnService[]; ctx: EmailContext; link: string; note: string | null; senderName: string | null
}): string {
  const { provider, services, ctx, link, note, senderName } = opts
  const b = ctx.booking
  const cell = 'padding:6px 8px;border:1px solid #cbd5e1;vertical-align:top;font-size:12px'
  const head = `${cell};background:#c7d7f5;font-weight:bold;text-align:left;white-space:nowrap`
  const sorted = [...services].sort((x, y) => `${x.serviceDate} ${x.timeFrom ?? ''}`.localeCompare(`${y.serviceDate} ${y.timeFrom ?? ''}`))

  const rows = sorted.map(s => {
    const k = KIND_CONFIG[s.kind]
    const mv = s.agendaItemId ? ctx.movements.get(s.agendaItemId) : undefined
    const mcDate = mv ? day(mv.date) : s.serviceDate
    const when = s.kind === 'HOTEL'
      ? `${esc(longDate(s.serviceDate))} → ${esc(longDate(s.endDate))}<br/><span style="color:#64748b">${nightsBetween(s.serviceDate, s.endDate)} đêm / nights</span>`
      : `${esc(longDate(s.serviceDate))}${mcDate !== s.serviceDate ? `<br/><span style="color:#64748b">MC: ${esc(longDate(mcDate))}</span>` : ''}`
    const time = s.kind === 'HOTEL' ? '' : s.timeFrom ? `${esc(to12h(s.timeFrom))}${s.timeTo ? ` – ${esc(to12h(s.timeTo))}` : ''}` : ''
    const pickup = (s.meta?.pickupPoint as string) || mv?.fromPoint || null
    const drop = (s.meta?.dropPoint as string) || (s.kind === 'TRANSPORT' ? mv?.toPoint : null) || null
    const stay = s.kind === 'HOTEL' ? { hotel: s.providerName ?? '' } : stayOnDate(ctx.stays, s.serviceDate)
    const details = detailLines(s)
      .filter(d => !['Pickup point', 'Drop point'].includes(d.en))
      .map(d => `${esc(d.vi)} / ${esc(d.en)}: <b>${esc(d.value)}</b>`)
    if (s.notes) details.push(`Ghi chú / Note: ${esc(s.notes)}`)
    const description = mv?.details ? String(mv.details).replace(/\s+/g, ' ').trim().slice(0, 600) : ''
    return `<tr>
      <td style="${cell};white-space:nowrap"><b>${when}</b></td>
      <td style="${cell};white-space:nowrap">${time}</td>
      <td style="${cell}"><span style="color:#475569;font-size:11px">${esc(k.vi)} / ${esc(k.label)}</span><br/><b>${esc(s.kind === 'TICKET' && s.quantity > 1 ? `${s.quantity}× ` : '')}${esc(s.title)}</b>${mv?.toPoint && mv.toPoint !== s.title ? `<br/><span style="color:#64748b">${esc(mv.toPoint.slice(0, 200))}</span>` : ''}</td>
      <td style="${cell}">${pickup ? `<b>Đón / Pickup:</b> ${esc(pickup)}` : ''}${pickup && drop ? '<br/>' : ''}${drop ? `<b>Trả / Drop:</b> ${esc(drop)}` : ''}${!pickup && !drop ? '&nbsp;' : ''}</td>
      <td style="${cell}">${stay?.hotel ? esc(stay.hotel) : '&nbsp;'}</td>
      <td style="${cell}">${details.join('<br/>')}${description ? `${details.length ? '<br/>' : ''}<span style="color:#334155">${esc(description)}</span>` : ''}${!details.length && !description ? '&nbsp;' : ''}</td>
      <td style="${cell};white-space:nowrap">${esc(paxLabel(s.adults, s.children))}</td>
    </tr>`
  }).join('')

  const info = [
    ['Tour code', `<span style="background:#fde047;font-weight:bold;padding:1px 4px">${esc(b.bookingRef)}</span>`],
    ['Tên khách / Lead guest', b.leadName ? `${esc(b.leadName)} (Lead)` : '—'],
    ...(b.guestPhone || b.guestEmail ? [['Liên hệ khách / Guest contact', esc([b.guestPhone, b.guestEmail].filter(Boolean).join(' · '))]] : []),
    ['Số khách / No. of guests', esc(paxLabel(b.paxAdults, b.paxChildren))],
    ...(b.paxAges ? [['Tuổi khách / Pax ages', esc(b.paxAges)]] : b.childAges ? [['Tuổi trẻ em / Child age', esc(b.childAges)]] : []),
  ].map(([l, v]) => `<tr><td style="${cell};background:#f1f5f9;width:200px">${l}</td><td style="${cell}">${v}</td></tr>`).join('')

  const logo = ctx.logoUrl
    ? `<img src="${esc(ctx.logoUrl)}" alt="${esc(ctx.sender)}" style="max-height:56px;max-width:220px;display:block" />`
    : `<div style="font-size:22px;font-weight:800;letter-spacing:2px;color:#0f766e">${esc(ctx.sender)}</div>`

  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
  <table style="width:100%;border-collapse:collapse;margin-bottom:12px"><tr>
    <td style="padding:0 0 10px;border-bottom:3px solid #0f766e">${logo}</td>
  </tr></table>
  <p>Kính gửi Quý đối tác <b>${esc(provider)}</b>,<br/><span style="color:#64748b">Dear ${esc(provider)},</span></p>
  <p>${esc(ctx.sender)} đặt dịch vụ, vui lòng xác nhận thông tin dưới đây.<br/><span style="color:#64748b">Please confirm the booking below.</span></p>
  <table style="border-collapse:collapse;margin:8px 0 16px">${info}</table>
  <p style="font-weight:bold;margin:16px 0 6px">LỊCH TRÌNH / SCHEDULE :</p>
  <table style="border-collapse:collapse;width:100%">
    <tr><th style="${head}">Ngày / Date</th><th style="${head}">Giờ / Time</th><th style="${head}">Dịch vụ / Service</th><th style="${head}">Đón – Trả / Pickup – Drop</th><th style="${head}">Khách sạn / Hotel</th><th style="${head}">Chi tiết / Details</th><th style="${head}">Khách / Pax</th></tr>
    ${rows}
  </table>
  ${note ? `<p style="margin:16px 0;padding:10px 12px;background:#fff7ed;border-left:4px solid #fb923c">${esc(note).replace(/\n/g, '<br/>')}</p>` : ''}
  ${confirmButton(link)}
  <p>Trân trọng / Best regards<br/>${senderName ? `${esc(senderName)}<br/>` : ''}<b>${esc(ctx.sender)}</b></p>
</div>`
}

function confirmButton(link: string): string {
  return `<table style="margin:22px 0 8px" cellpadding="0" cellspacing="0"><tr><td style="border-radius:8px;background:#059669">
    <a href="${esc(link)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-weight:bold;text-decoration:none;font-size:15px">✔ Xác nhận đặt dịch vụ / Confirm booking</a>
  </td></tr></table>
  <p style="font-size:12px;color:#64748b;margin:0 0 18px">
    Bấm nút để xác nhận từng dịch vụ (kèm mã xác nhận), hoặc trả lời email này.<br/>
    Click the button to confirm each service (with your confirmation number), or simply reply to this email.
  </p>`
}

/**
 * Staff may edit the email in the panel. Their HTML is cleaned of anything
 * active (scripts, frames, forms, event handlers, javascript: links) and the
 * confirmation button is put back if they removed it.
 */
export function finaliseEditedHtml(html: string, link: string): string {
  let out = String(html).slice(0, 400_000)
    .replace(/<\s*(script|style|iframe|object|embed|form|input|button|textarea|select|link|meta|base)\b[\s\S]*?(<\s*\/\s*\1\s*>|\/?>)/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|')\s*(javascript|vbscript|data):[^"']*\2/gi, '$1="#"')
  const escToken = esc(CONFIRM_LINK_TOKEN)
  const has = out.includes(CONFIRM_LINK_TOKEN) || out.includes(escToken)
  out = out.split(CONFIRM_LINK_TOKEN).join(esc(link)).split(escToken).join(esc(link))
  if (!has) out += confirmButton(link)
  return out
}

// ── Compose / send ───────────────────────────────────────────────────────────

async function servicesFor(bookingRef: string, ids: string[]): Promise<VnService[]> {
  if (!ids.length) return []
  const rows = await prisma.agendaItemService.findMany({ where: { bookingRef, id: { in: ids.slice(0, 50) } } })
  return rows.map(toService).filter(s => s.status !== 'CANCELLED')
}

/** The email as it would go, with the link as a placeholder — for the panel's editor. */
export async function composeRequest(input: { bookingRef: string; providerName: string; serviceIds: string[]; note: string | null; senderName: string | null }) {
  const services = await servicesFor(input.bookingRef, input.serviceIds)
  const ctx = await emailContextFor(input.bookingRef, services)
  const settings = await getVnSettings()
  const supplier = await prisma.vnSupplier.findFirst({
    where: { name: input.providerName, isActive: true },
    select: { email: true, ccEmails: true },
  }).catch(() => null)
  return {
    subject: requestSubject(ctx.sender, input.bookingRef, input.providerName),
    html: renderRequestEmail({ provider: input.providerName, services, ctx, note: input.note, senderName: input.senderName, link: CONFIRM_LINK_TOKEN }),
    count: services.length,
    to: Array.from(new Set([...services.map(s => s.contactEmail), supplier?.email].filter((e): e is string => !!e))),
    cc: Array.from(new Set([...settings.defaultCc, ...String(supplier?.ccEmails ?? '').split(/[,;\s]+/).filter(e => e.includes('@'))])),
    sender: ctx.sender,
    logoUrl: ctx.logoUrl,
  }
}

export interface SendInput {
  bookingRef: string
  providerName: string
  serviceIds: string[]
  to: string[]
  cc: string[]
  note: string | null
  /** Staff-edited email (from composeRequest). Null = build it fresh. */
  bodyHtml?: string | null
  subject?: string | null
  actor: Actor
}

export async function sendSupplierRequest(input: SendInput): Promise<{ ok: true; request: SupplierRequest } | { ok: false; error: string }> {
  const to = normaliseAddresses(input.to).slice(0, 10)
  const cc = normaliseAddresses(input.cc).slice(0, 15)
  if (!to.length) return { ok: false, error: 'Add the supplier email address' }
  const bad = [...to, ...cc].find(a => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a))
  if (bad) return { ok: false, error: `"${bad}" is not an email address` }

  const services = await servicesFor(input.bookingRef, input.serviceIds)
  if (!services.length) return { ok: false, error: 'Pick at least one service that is not cancelled' }

  const ctx = await emailContextFor(input.bookingRef, services)
  const token = newToken()
  const link = `${appUrl()}/supplier-confirm/${token}`
  const lastDay = services.reduce((d, s) => (s.endDate ?? s.serviceDate) > d ? (s.endDate ?? s.serviceDate) : d, services[0].serviceDate)
  const expiresAt = new Date(Math.max(new Date(`${lastDay}T00:00:00Z`).getTime() + 7 * DAY_MS, Date.now() + 14 * DAY_MS))
  const subject = (input.subject?.replace(/\s+/g, ' ').trim() || requestSubject(ctx.sender, input.bookingRef, input.providerName)).slice(0, 480)
  const bodyHtml = input.bodyHtml?.trim()
    ? finaliseEditedHtml(input.bodyHtml, link)
    : renderRequestEmail({ provider: input.providerName, services, ctx, link, note: input.note, senderName: input.actor.name ?? null })

  // Written first, as FAILED, so a send that throws still leaves a record.
  const req = await prisma.agendaServiceRequest.create({
    data: {
      bookingRef: input.bookingRef,
      providerName: input.providerName.slice(0, 191),
      tokenHash: hashToken(token),
      serviceIds: services.map(s => s.id),
      toAddresses: to.join(', '),
      ccAddresses: cc.join(', '),
      subject,
      note: input.note,
      status: 'FAILED',
      error: 'Send not completed',
      expiresAt,
      sentById: input.actor.id ?? null,
      sentByName: input.actor.name ?? null,
      sentByEmail: input.actor.email ?? null,
    },
  })

  // The Mail Box thread lets the supplier's email replies be read back.
  let threadId: string | null = null
  try {
    const thread = await prisma.mailThread.create({
      data: {
        bookingRef: input.bookingRef, subject, toAddresses: to.join(', '), ccAddresses: cc.join(', '),
        mailboxUser: mailboxSenderAddress(), status: 'FAILED', error: 'Send not completed',
        sentByName: input.actor.name ?? null, sentByEmail: input.actor.email ?? null,
        operationCountry: 'VIETNAM', lastMessageAt: new Date(),
      },
    })
    threadId = thread.id
  } catch (err) {
    console.warn('[vn-services] mail thread not recorded (non-fatal):', err instanceof Error ? err.message : err)
  }

  let sent
  try {
    sent = await sendTrackedMail({ to, cc, subject, bodyHtml })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await prisma.agendaServiceRequest.update({ where: { id: req.id }, data: { status: 'FAILED', error: msg.slice(0, 2000) } })
    if (threadId) await prisma.mailThread.update({ where: { id: threadId }, data: { error: msg.slice(0, 2000) } }).catch(() => undefined)
    await logBookingEvent({
      bookingRef: input.bookingRef, section: 'agenda', action: 'vn_service_email', status: 'failed', reason: msg,
      summary: `Supplier email to ${input.providerName} failed`, actor: input.actor,
    })
    return { ok: false, error: `The email was not sent: ${msg.slice(0, 300)}` }
  }

  const now = new Date()
  await prisma.agendaServiceRequest.update({ where: { id: req.id }, data: { status: 'SENT', error: null, mailThreadId: threadId, sentAt: now } })
  if (threadId) {
    await prisma.$transaction([
      prisma.mailThread.update({
        where: { id: threadId },
        data: {
          status: 'SENT', error: null, conversationId: sent.conversationId,
          internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null, graphMessageId: sent.graphMessageId,
          lastMessageAt: now, lastSyncedAt: now,
        },
      }),
      prisma.mailThreadMessage.create({
        data: {
          threadId, direction: 'OUT', graphId: sent.graphMessageId,
          internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null,
          fromAddress: sent.mailboxUser, fromName: input.actor.name ?? '',
          toAddresses: to.join(', '), ccAddresses: cc.join(', '), subject, bodyHtml,
          bodyText: htmlToText(bodyHtml).slice(0, 100_000), hasAttachments: false, isRead: true, sentAt: now,
        },
      }),
    ]).catch(err => console.warn('[vn-services] mail thread update failed (non-fatal):', err))
  }

  await prisma.agendaItemService.updateMany({
    where: { bookingRef: input.bookingRef, id: { in: services.map(s => s.id) }, status: 'PLANNED' },
    data: { status: 'REQUESTED', requestedAt: now, updatedById: input.actor.id ?? null, updatedByName: input.actor.name ?? null },
  })

  await logBookingEvent({
    bookingRef: input.bookingRef, section: 'agenda', action: 'vn_service_email', status: 'ok',
    summary: `Booking request emailed to ${input.providerName} (${to.join(', ')}) for ${services.length} service${services.length === 1 ? '' : 's'}: ${services.map(s => s.title).join(', ')}`.slice(0, 500),
    actor: input.actor,
  })

  const fresh = await prisma.agendaServiceRequest.findUniqueOrThrow({ where: { id: req.id } })
  return { ok: true, request: toRequest(fresh, null) }
}

// ── Answers (supplier page, AI, staff) ───────────────────────────────────────

type ReqRow = Prisma.AgendaServiceRequestGetPayload<Record<string, never>>

export interface PartAnswerInput { serviceId: string; answer: PartAnswer; ref?: string | null; note?: string | null }

/**
 * Write answers for one request. Only parts it was sent for, on its booking,
 * not cancelled. A confirmed part becomes CONFIRMED (with the supplier's
 * number). A refusal stays on the request and notifies the desk.
 */
export async function applyAnswers(r: ReqRow, answers: PartAnswerInput[], by: string, source: 'supplier' | 'ai' | 'staff', actor?: Actor) {
  const ids = new Set(asIds(r.serviceIds))
  const mine = answers.filter(a => ids.has(a.serviceId))
  const services = await prisma.agendaItemService.findMany({ where: { bookingRef: r.bookingRef, id: { in: mine.map(a => a.serviceId) } } })
  const live = new Map(services.filter(s => s.status !== 'CANCELLED').map(s => [s.id, s]))
  const now = new Date()
  const responses = { ...asResponses(r.responses) }
  const confirmed: string[] = []
  const declined: { title: string; reason: string | null; isNew: boolean }[] = []

  await prisma.$transaction(async tx => {
    for (const a of mine) {
      const s = live.get(a.serviceId)
      if (!s) continue
      const ref = String(a.ref ?? '').trim().slice(0, 191) || null
      const note = String(a.note ?? '').trim().slice(0, 1000) || null
      const before = responses[a.serviceId]?.answer
      responses[a.serviceId] = { answer: a.answer, ref, note, at: now.toISOString(), by }
      if (a.answer === 'CONFIRMED') {
        confirmed.push(s.title)
        await tx.agendaItemService.updateMany({
          where: { id: s.id, bookingRef: r.bookingRef },
          data: {
            status: 'CONFIRMED', confirmedAt: s.confirmedAt ?? now, requestedAt: s.requestedAt ?? now,
            ...(ref ? { confirmationRef: ref } : {}),
            updatedById: actor?.id ?? null, updatedByName: `${source === 'supplier' ? 'Supplier' : source === 'ai' ? 'AI (email reply)' : 'Staff'}: ${by}`.slice(0, 191),
          },
        })
      } else {
        declined.push({ title: s.title, reason: note, isNew: before !== 'DECLINED' })
        // The supplier changed their mind after confirming — it is not confirmed any more.
        if (s.status === 'CONFIRMED') {
          await tx.agendaItemService.updateMany({
            where: { id: s.id, bookingRef: r.bookingRef },
            data: { status: 'REQUESTED', confirmedAt: null, updatedById: actor?.id ?? null, updatedByName: `Declined by ${by}`.slice(0, 191) },
          })
        }
      }
    }
    await tx.agendaServiceRequest.update({
      where: { id: r.id },
      data: {
        responses: responses as unknown as Prisma.InputJsonValue,
        ...(source === 'supplier' ? { responderName: by.slice(0, 191) } : {}),
        respondedAt: now,
        status: requestStatusFrom(Array.from(ids), responses),
      },
    })
  })

  const status = requestStatusFrom(Array.from(ids), responses)
  await logBookingEvent({
    bookingRef: r.bookingRef, section: 'agenda', action: 'vn_service_supplier',
    source: source === 'staff' ? undefined : source,
    actor: source === 'staff' ? actor : null,
    status: declined.length ? 'failed' : 'ok',
    summary: [
      `${r.providerName}${source === 'ai' ? ' (read by AI from the email reply)' : source === 'supplier' ? ` (${by})` : ` (entered by ${by})`}`,
      confirmed.length ? `confirmed: ${confirmed.join(', ')}` : null,
      declined.length ? `CANNOT do: ${declined.map(d => d.title).join(', ')}` : null,
    ].filter(Boolean).join(' — ').slice(0, 500),
    reason: declined.map(d => d.reason).filter(Boolean).join(' | ') || null,
  })

  const fresh = declined.filter(d => d.isNew)
  if (fresh.length) await notifyDecline(r, fresh).catch(err => console.warn('[vn-services] decline notice failed (non-fatal):', err))

  const remaining = await prisma.agendaItemService.count({ where: { bookingRef: r.bookingRef, status: { in: ['PLANNED', 'REQUESTED'] } } })
  const allDone = remaining === 0
  if (allDone && confirmed.length) {
    await logBookingEvent({
      bookingRef: r.bookingRef, section: 'agenda', action: 'vn_service_all_done', source: 'system', status: 'ok',
      summary: 'All VN services on this booking are confirmed by their suppliers',
    })
  }
  return { status, allDone, confirmed: confirmed.length, declined: declined.length }
}

/** Tell the desk a supplier declined: the sender + Settings → notify list, by email. */
async function notifyDecline(r: ReqRow, declined: { title: string; reason: string | null }[]) {
  const s = await getVnSettings()
  if (!s.notifyOnDecline) return
  const to = normaliseAddresses([r.sentByEmail, ...s.notifyEmails])
  if (!to.length) return
  const link = `${appUrl()}/dashboard/bookings/${encodeURIComponent(r.bookingRef)}/agenda`
  const desk = `${appUrl()}/dashboard/vn-suppliers?tab=requests&status=declined`
  await sendMailViaGraph({
    to: to[0], cc: to.slice(1), audience: 'internal',
    subject: `[VN] ${r.providerName} cannot do ${declined.length} service${declined.length === 1 ? '' : 's'} — ${r.bookingRef} — reassign needed`,
    bodyHtml: `<div style="font-family:Arial,sans-serif;font-size:14px">
      <p><b>${esc(r.providerName)}</b> declined on <b>${esc(r.bookingRef)}</b>:</p>
      <ul>${declined.map(d => `<li><b>${esc(d.title)}</b>${d.reason ? ` — ${esc(d.reason)}` : ''}</li>`).join('')}</ul>
      <p>Reassign these to another supplier:</p>
      <p><a href="${esc(link)}">Open the agenda</a> · <a href="${esc(desk)}">VN Suppliers → Declined</a></p>
    </div>`,
  })
  await prisma.agendaServiceRequest.update({ where: { id: r.id }, data: { notifiedAt: new Date() } })
}

// ── Email replies + AI ───────────────────────────────────────────────────────

type ThreadInfo = { replyCount: number; lastReply: SupplierRequest['lastReply'] }

function toRequest(r: ReqRow, t: ThreadInfo | null): SupplierRequest {
  return {
    id: r.id,
    providerName: r.providerName,
    serviceIds: asIds(r.serviceIds),
    toAddresses: r.toAddresses,
    ccAddresses: r.ccAddresses,
    subject: r.subject,
    status: asStatus(r.status),
    error: r.error,
    responses: asResponses(r.responses),
    responderName: r.responderName,
    openedAt: r.openedAt?.toISOString() ?? null,
    respondedAt: r.respondedAt?.toISOString() ?? null,
    expiresAt: r.expiresAt.toISOString(),
    sentAt: r.sentAt.toISOString(),
    sentByName: r.sentByName,
    replyCount: t?.replyCount ?? 0,
    lastReply: t?.lastReply ?? null,
    aiVerdict: asVerdict(r.aiVerdict),
    notifiedAt: r.notifiedAt?.toISOString() ?? null,
  }
}

const SYNC_EVERY_MS = 3 * 60_000
const OPEN_WINDOW_MS = 45 * DAY_MS
const AUTO_APPLY_MIN = 0.75

/**
 * Re-read one request's Mail Box thread (throttled) and, when there is a new
 * supplier reply, have OpenAI read it. A confident approve / reject is applied
 * straight away when Settings → AI auto-apply is on — only to parts the
 * supplier has not already answered on their link page.
 */
export async function checkReplies(r: ReqRow, settings: VnServicesSettings, force = false): Promise<ReqRow> {
  if (!r.mailThreadId) return r
  const thread = await prisma.mailThread.findUnique({
    where: { id: r.mailThreadId }, select: { id: true, lastSyncedAt: true, conversationId: true, status: true, createdAt: true },
  })
  if (!thread?.conversationId || thread.status === 'FAILED') return r
  if (Date.now() - thread.createdAt.getTime() > OPEN_WINDOW_MS) return r
  if (force || !thread.lastSyncedAt || Date.now() - thread.lastSyncedAt.getTime() > SYNC_EVERY_MS) {
    try {
      await syncThreadReplies(thread.id)
      await prisma.mailThread.update({ where: { id: thread.id }, data: { lastSyncedAt: new Date() } })
    } catch (err) {
      console.warn('[vn-services] reply sync skipped:', err instanceof Error ? err.message : err)
      if (force) throw err      // "Check the mailbox now" — show staff why, don't pretend it worked
    }
  }
  if (!settings.aiReplyCheck) return r
  const latest = await prisma.mailThreadMessage.findFirst({
    where: { threadId: thread.id, direction: 'IN' }, orderBy: { sentAt: 'desc' },
    select: { id: true, fromAddress: true, fromName: true, bodyText: true, sentAt: true },
  })
  if (!latest || latest.id === r.aiCheckedMessageId) return r

  // Claim this reply first, so the agenda load and the timer never both send it to OpenAI.
  const prevChecked = r.aiCheckedMessageId
  const claim = await prisma.agendaServiceRequest.updateMany({
    where: { id: r.id, aiCheckedMessageId: prevChecked },
    data: { aiCheckedMessageId: latest.id, aiCheckedAt: new Date() },
  })
  if (!claim.count) return r

  const ids = asIds(r.serviceIds)
  const svc = await prisma.agendaItemService.findMany({ where: { bookingRef: r.bookingRef, id: { in: ids } }, select: { id: true, title: true, serviceDate: true, kind: true } })
  let verdict: AiVerdict
  try {
    const v = await classifyReply({
      bookingRef: r.bookingRef, provider: r.providerName, from: latest.fromName || latest.fromAddress,
      parts: svc.map(s => ({ id: s.id, title: s.title, date: day(s.serviceDate), kind: s.kind })),
      replyText: latest.bodyText,
    })
    verdict = { ...v, messageId: latest.id, from: latest.fromName || latest.fromAddress, at: latest.sentAt.toISOString(), applied: false }
  } catch (err) {
    console.warn('[vn-services] AI reply check failed:', err instanceof Error ? err.message : err)
    // Let the next pass try again.
    await prisma.agendaServiceRequest.updateMany({ where: { id: r.id, aiCheckedMessageId: latest.id }, data: { aiCheckedMessageId: prevChecked } }).catch(() => undefined)
    return r
  }

  let updated = await prisma.agendaServiceRequest.update({
    where: { id: r.id },
    data: { aiVerdict: verdict as unknown as Prisma.InputJsonValue, aiCheckedMessageId: latest.id, aiCheckedAt: new Date() },
  })
  if (settings.aiAutoApply && verdict.confidence >= AUTO_APPLY_MIN && ['APPROVED', 'REJECTED', 'PARTIAL'].includes(verdict.decision)) {
    updated = await applyVerdict(updated, verdict, null) ?? updated
  }
  return updated
}

/** Turn a verdict into answers (parts not answered on the link page only). */
export async function applyVerdict(r: ReqRow, verdict: AiVerdict, actor: Actor | null): Promise<ReqRow | null> {
  const already = asResponses(r.responses)
  const answers: PartAnswerInput[] = []
  for (const id of asIds(r.serviceIds)) {
    if (already[id] && already[id].by && !String(already[id].by).startsWith('AI')) continue
    const part = verdict.parts.find(p => p.id === id)
    const d = part?.decision && part.decision !== 'UNKNOWN'
      ? part.decision
      : verdict.decision === 'APPROVED' ? 'APPROVED' : verdict.decision === 'REJECTED' ? 'REJECTED' : null
    if (!d) continue
    answers.push({
      serviceId: id,
      answer: d === 'APPROVED' ? 'CONFIRMED' : 'DECLINED',
      ref: part?.ref ?? verdict.confirmationRef,
      note: d === 'REJECTED' ? (verdict.reason || 'Declined by email') : null,
    })
  }
  if (answers.length) {
    await applyAnswers(r, answers, actor?.name ?? `AI · ${verdict.from}`, actor ? 'staff' : 'ai', actor ?? undefined)
  }
  return prisma.agendaServiceRequest.update({
    where: { id: r.id },
    data: { aiVerdict: { ...verdict, applied: true } as unknown as Prisma.InputJsonValue },
  })
}

/** This booking's requests, newest first, with replies read and AI-checked first. */
export async function loadRequests(bookingRef: string): Promise<{ installed: boolean; requests: SupplierRequest[] }> {
  let rows: ReqRow[]
  try {
    rows = await prisma.agendaServiceRequest.findMany({ where: { bookingRef }, orderBy: { sentAt: 'desc' }, take: 100 })
  } catch (err) {
    if (isMissingTable(err)) return { installed: false, requests: [] }
    throw err
  }
  const settings = await getVnSettings()
  const open = rows.filter(r => r.mailThreadId && (r.status === 'SENT' || r.status === 'PARTLY_CONFIRMED')).slice(0, 4)
  for (const r of open) {
    try {
      const u = await checkReplies(r, settings)
      rows = rows.map(x => (x.id === u.id ? u : x))
    } catch (err) {
      console.warn('[vn-services] reply check failed (non-fatal):', err instanceof Error ? err.message : err)
    }
  }
  return { installed: true, requests: await withThreads(rows) }
}

export async function withThreads(rows: ReqRow[]): Promise<SupplierRequest[]> {
  const threadIds = rows.map(r => r.mailThreadId).filter((x): x is string => !!x)
  const info = new Map<string, ThreadInfo>()
  if (threadIds.length) {
    try {
      const replies = await prisma.mailThreadMessage.findMany({
        where: { threadId: { in: threadIds }, direction: 'IN' },
        select: { threadId: true, fromAddress: true, fromName: true, bodyText: true, sentAt: true },
        orderBy: { sentAt: 'desc' },
        take: 500,
      })
      for (const id of threadIds) {
        const mine = replies.filter(x => x.threadId === id)
        const last = mine[0]
        info.set(id, {
          replyCount: mine.length,
          lastReply: last ? { at: last.sentAt.toISOString(), from: last.fromName || last.fromAddress, snippet: last.bodyText.replace(/\s+/g, ' ').trim().slice(0, 280) } : null,
        })
      }
    } catch (err) {
      console.warn('[vn-services] reading mail threads failed (non-fatal):', err instanceof Error ? err.message : err)
    }
  }
  return rows.map(r => toRequest(r, r.mailThreadId ? info.get(r.mailThreadId) ?? null : null))
}

/** Scheduler: every open request across all bookings — replies + AI. */
export async function runReplySweep(limit = 20): Promise<{ ready: boolean; checked: number }> {
  let rows: ReqRow[]
  try {
    rows = await prisma.agendaServiceRequest.findMany({
      where: { status: { in: ['SENT', 'PARTLY_CONFIRMED'] }, mailThreadId: { not: null }, sentAt: { gte: new Date(Date.now() - OPEN_WINDOW_MS) } },
      orderBy: { sentAt: 'desc' }, take: limit,
    })
  } catch (err) {
    if (isMissingTable(err)) return { ready: false, checked: 0 }
    throw err
  }
  const settings = await getVnSettings()
  if (!settings.enabled) return { ready: true, checked: 0 }
  let checked = 0
  for (const r of rows) {
    try { await checkReplies(r, settings); checked++ } catch (err) {
      console.warn('[vn-services] sweep: request skipped:', err instanceof Error ? err.message : err)
    }
  }
  return { ready: true, checked }
}

/** Staff: accept the AI's reading, or re-check now. */
export async function staffRequestAction(bookingRef: string, requestId: string, action: 'apply-ai' | 'recheck', actor: Actor) {
  const r = await prisma.agendaServiceRequest.findFirst({ where: { id: requestId, bookingRef } })
  if (!r) return null
  if (action === 'recheck') {
    const settings = await getVnSettings()
    await checkReplies(r, settings, true)   // new replies only — the same reply is never re-read
  } else {
    const v = asVerdict(r.aiVerdict)
    if (!v) return null
    await applyVerdict(r, v, actor)
  }
  const fresh = await prisma.agendaServiceRequest.findUniqueOrThrow({ where: { id: r.id } })
  return (await withThreads([fresh]))[0]
}

// ── Reassign ─────────────────────────────────────────────────────────────────

/** Move a part to another supplier: back to Planned under them, ready to request. */
export async function reassignService(bookingRef: string, serviceId: string, to: {
  providerName: string; contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null
}, actor: Actor): Promise<VnService | null> {
  const prev = await prisma.agendaItemService.findFirst({ where: { id: serviceId, bookingRef } })
  if (!prev) return null
  const name = to.providerName.replace(/\s+/g, ' ').trim().slice(0, 191)
  const row = await prisma.agendaItemService.update({
    where: { id: prev.id },
    data: {
      providerName: name,
      contactName: to.contactName?.slice(0, 191) ?? null,
      contactPhone: to.contactPhone?.slice(0, 64) ?? null,
      contactEmail: to.contactEmail?.slice(0, 191) ?? null,
      status: 'PLANNED', confirmationRef: null, requestedAt: null, confirmedAt: null,
      updatedById: actor.id ?? null, updatedByName: actor.name ?? null,
    },
  })
  await logBookingEvent({
    bookingRef, section: 'agenda', action: 'vn_service_reassign', actor,
    summary: `VN service reassigned: ${prev.title} — ${prev.providerName ?? 'no supplier'} → ${name}`.slice(0, 500),
    changes: [{ field: 'Supplier', from: prev.providerName, to: name }],
  })
  return toService(row)
}

// ── Supplier page ────────────────────────────────────────────────────────────

async function findByToken(token: string): Promise<ReqRow | null> {
  if (!token || token.length < 20 || token.length > 100) return null
  return prisma.agendaServiceRequest.findUnique({ where: { tokenHash: hashToken(token) } })
}

export async function publicView(token: string): Promise<PublicRequestView | null> {
  const r = await findByToken(token)
  if (!r || r.status === 'FAILED') return null
  if (!r.openedAt) await prisma.agendaServiceRequest.update({ where: { id: r.id }, data: { openedAt: new Date() } }).catch(() => undefined)
  const ids = asIds(r.serviceIds)
  const rows = await prisma.agendaItemService.findMany({ where: { bookingRef: r.bookingRef, id: { in: ids } } })
  const byId = new Map(rows.map(x => [x.id, toService(x)]))
  const settings = await getVnSettings()
  const { stays: _stays, ...booking } = await bookingContextFor(r.bookingRef, settings)
  const responses = asResponses(r.responses)
  const parts = ids.map(id => byId.get(id)).filter((s): s is VnService => !!s)
    .sort((x, y) => `${x.serviceDate} ${x.timeFrom ?? ''}`.localeCompare(`${y.serviceDate} ${y.timeFrom ?? ''}`))
    .map(s => ({
      id: s.id, kind: s.kind as ServiceKind, kindLabel: KIND_CONFIG[s.kind].label, kindVi: KIND_CONFIG[s.kind].vi,
      title: s.title, serviceDate: s.serviceDate, endDate: s.endDate,
      timeFrom: s.timeFrom ? to12h(s.timeFrom) : null, timeTo: s.timeTo ? to12h(s.timeTo) : null,
      pax: paxLabel(s.adults, s.children), quantity: s.quantity, details: detailLines(s), notes: s.notes,
      cancelled: s.status === 'CANCELLED', confirmationRef: s.confirmationRef, response: responses[s.id] ?? null,
    }))
  return {
    bookingRef: r.bookingRef,
    providerName: r.providerName,
    sender: senderFor(settings),
    sentByName: r.sentByName,
    leadName: booking.leadName ?? null,
    paxLabel: paxLabel(booking.paxAdults, booking.paxChildren),
    childAges: booking.paxAges ?? booking.childAges ?? null,
    note: r.note,
    expired: r.expiresAt.getTime() < Date.now(),
    respondedAt: r.respondedAt?.toISOString() ?? null,
    responderName: r.responderName,
    parts,
  }
}

export interface PublicAnswer { serviceId: string; answer: PartAnswer; ref?: string | null; note?: string | null }

export async function publicRespond(token: string, input: { name: string; note: string | null; answers: PublicAnswer[] }):
  Promise<{ ok: true; status: RequestStatus; allDone: boolean } | { ok: false; error: string; status?: number }> {
  const r = await findByToken(token)
  if (!r || r.status === 'FAILED') return { ok: false, error: 'This link is not valid', status: 404 }
  if (r.expiresAt.getTime() < Date.now()) return { ok: false, error: 'This link has expired — please reply to the email instead', status: 410 }

  const name = input.name.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!name) return { ok: false, error: 'Please enter your name' }
  const ids = new Set(asIds(r.serviceIds))
  const answers = input.answers.filter(a => ids.has(a.serviceId) && (a.answer === 'CONFIRMED' || a.answer === 'DECLINED'))
  if (!answers.length) return { ok: false, error: 'Please confirm or decline at least one service' }
  if (answers.some(a => a.answer === 'DECLINED' && !String(a.note ?? '').trim())) return { ok: false, error: 'Please tell us why a service cannot be done' }

  if (input.note) {
    await prisma.agendaServiceRequest.update({
      where: { id: r.id },
      data: { note: [r.note, `Supplier note (${name}): ${input.note.slice(0, 1000)}`].filter(Boolean).join('\n') },
    })
  }
  const res = await applyAnswers(r, answers, name, 'supplier')
  return { ok: true, status: res.status, allDone: res.allDone }
}
