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
import { sendTrackedMail, mailboxSenderAddress, normaliseAddresses, replyInConversation, ThreadUnavailableError, type TrackedSendResult } from '@/lib/mailbox/send'
import { syncThreadReplies, htmlToText } from '@/lib/mailbox/sync'
import { sendMailViaGraph } from '@/lib/send-mail'
import { logBookingEvent } from '@/lib/booking-logs'
import { to12h } from '@/lib/clock-time'
import { isMissingTable, toService } from './server'
import { getVnSettings } from './settings'
import { logoFor, senderFor, type VnServicesSettings } from './settings-shared'
import { classifyReply, stripQuoted } from './ai-replies'
import {
  KIND_CONFIG, detailLines, longDate, nightsBetween, paxLabel, requestStatusFrom,
  type AiVerdict, type BookingContext, type PartAnswer, type PartResponse, type PublicRequestView,
  type RequestStatus, type ServiceKind, type SupplierRequest, type ThreadEmail, type VnService,
} from './shared'

const DAY_MS = 86_400_000
export const CONFIRM_LINK_TOKEN = '{{CONFIRM_LINK}}'

export function appUrl(): string {
  return (process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://ops.aahaas.com').replace(/\/+$/, '')
}

export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex')
const newToken = () => crypto.randomBytes(24).toString('base64url')

/**
 * The supplier's confirm link is derived from the request id (HMAC with the
 * server secret), so a later email in the same thread — more services, a
 * reminder — carries the SAME link. Only its SHA-256 is stored, as before.
 */
function derivedToken(id: string): string | null {
  const secret = process.env.VN_SUPPLIER_LINK_SECRET || process.env.NEXTAUTH_SECRET || ''
  return secret ? crypto.createHmac('sha256', secret).update(`vn-supplier-request:${id}`).digest('base64url') : null
}
const newRequestId = () => `vr${crypto.randomBytes(12).toString('hex')}`

/** The request's confirm link. A request made before links were derived gets a new one (its old link stops working). */
async function linkFor(r: { id: string; tokenHash: string }): Promise<string> {
  let token = derivedToken(r.id)
  if (!token || hashToken(token) !== r.tokenHash) {
    token = token ?? newToken()
    await prisma.agendaServiceRequest.update({ where: { id: r.id }, data: { tokenHash: hashToken(token) } })
  }
  return `${appUrl()}/supplier-confirm/${token}`
}

const esc = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const asResponses = (v: Prisma.JsonValue | null): Record<string, PartResponse> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as unknown as Record<string, PartResponse> : {}
const asIds = (v: Prisma.JsonValue): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const asVerdict = (v: Prisma.JsonValue | null): AiVerdict | null =>
  v && typeof v === 'object' && !Array.isArray(v) && 'decision' in v ? v as unknown as AiVerdict : null
const asStatus = (s: string): RequestStatus =>
  (['SENT', 'FAILED', 'PARTLY_CONFIRMED', 'CONFIRMED', 'DECLINED', 'CANCELLED'] as const).includes(s as RequestStatus) ? s as RequestStatus : 'SENT'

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
export type RequestMode = 'REQUEST' | 'ADD' | 'REMINDER'

export function renderRequestEmail(opts: {
  provider: string; services: VnService[]; ctx: EmailContext; link: string; note: string | null; senderName: string | null
  /** ADD / REMINDER go as a reply in the supplier's existing thread. */
  mode?: RequestMode
}): string {
  const { provider, services, ctx, link, note, senderName } = opts
  const mode = opts.mode ?? 'REQUEST'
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
  ${mode === 'ADD'
    ? `<p style="margin:0 0 6px;display:inline-block;padding:4px 10px;border-radius:6px;background:#e0f2fe;color:#075985;font-weight:bold">➕ Dịch vụ bổ sung / Additional services</p>
  <p>${esc(ctx.sender)} đặt thêm dịch vụ cho cùng đoàn khách, vui lòng xác nhận các dịch vụ dưới đây.<br/><span style="color:#64748b">We would like to add the services below for the same guests. Please confirm them — the button shows every service of this booking.</span></p>`
    : mode === 'REMINDER'
      ? `<p style="margin:0 0 6px;display:inline-block;padding:4px 10px;border-radius:6px;background:#fef3c7;color:#92400e;font-weight:bold">⏰ Nhắc lại / Kind reminder</p>
  <p>Chúng tôi chưa nhận được xác nhận cho các dịch vụ dưới đây, vui lòng xác nhận giúp.<br/><span style="color:#64748b">We have not received your confirmation for the services below yet — could you please confirm?</span></p>`
      : `<p>${esc(ctx.sender)} đặt dịch vụ, vui lòng xác nhận thông tin dưới đây.<br/><span style="color:#64748b">Please confirm the booking below.</span></p>`}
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

/** The cancellation email — same look as the request, red banner, no confirm button. */
export function renderCancelEmail(opts: {
  provider: string; services: VnService[]; ctx: EmailContext; reason: string | null; senderName: string | null
}): string {
  const { provider, services, ctx, reason, senderName } = opts
  const cell = 'padding:6px 8px;border:1px solid #fecdd3;vertical-align:top;font-size:12px'
  const head = `${cell};background:#ffe4e6;font-weight:bold;text-align:left;white-space:nowrap`
  const sorted = [...services].sort((x, y) => `${x.serviceDate} ${x.timeFrom ?? ''}`.localeCompare(`${y.serviceDate} ${y.timeFrom ?? ''}`))
  const rows = sorted.map(s => {
    const k = KIND_CONFIG[s.kind]
    const when = s.kind === 'HOTEL' ? `${esc(longDate(s.serviceDate))} → ${esc(longDate(s.endDate))}` : esc(longDate(s.serviceDate))
    const time = s.kind !== 'HOTEL' && s.timeFrom ? `${esc(to12h(s.timeFrom))}${s.timeTo ? ` – ${esc(to12h(s.timeTo))}` : ''}` : '&nbsp;'
    return `<tr>
      <td style="${cell};white-space:nowrap"><b>${when}</b></td>
      <td style="${cell};white-space:nowrap">${time}</td>
      <td style="${cell}"><span style="color:#475569;font-size:11px">${esc(k.vi)} / ${esc(k.label)}</span><br/><b style="text-decoration:line-through">${esc(s.title)}</b></td>
      <td style="${cell};white-space:nowrap">${esc(paxLabel(s.adults, s.children))}</td>
      <td style="${cell};white-space:nowrap">${s.confirmationRef ? `#${esc(s.confirmationRef)}` : '&nbsp;'}</td>
    </tr>`
  }).join('')
  const logo = ctx.logoUrl
    ? `<img src="${esc(ctx.logoUrl)}" alt="${esc(ctx.sender)}" style="max-height:56px;max-width:220px;display:block" />`
    : `<div style="font-size:22px;font-weight:800;letter-spacing:2px;color:#0f766e">${esc(ctx.sender)}</div>`
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5">
  <table style="width:100%;border-collapse:collapse;margin-bottom:12px"><tr>
    <td style="padding:0 0 10px;border-bottom:3px solid #e11d48">${logo}</td>
  </tr></table>
  <p style="margin:0 0 10px;display:inline-block;padding:6px 12px;border-radius:6px;background:#e11d48;color:#ffffff;font-weight:bold;letter-spacing:1px">✖ HỦY DỊCH VỤ / CANCELLATION</p>
  <p>Kính gửi Quý đối tác <b>${esc(provider)}</b>,<br/><span style="color:#64748b">Dear ${esc(provider)},</span></p>
  <p>Vui lòng <b>HỦY</b> ${services.length > 1 ? `${services.length} dịch vụ` : 'dịch vụ'} dưới đây cho tour <span style="background:#fde047;font-weight:bold;padding:1px 4px">${esc(ctx.booking.bookingRef)}</span> và phản hồi xác nhận huỷ.<br/>
  <span style="color:#64748b">Please <b>CANCEL</b> the service${services.length > 1 ? 's' : ''} below for tour ${esc(ctx.booking.bookingRef)}${ctx.booking.leadName ? ` (${esc(ctx.booking.leadName)})` : ''} and reply to confirm the cancellation.</span></p>
  <table style="border-collapse:collapse;width:100%">
    <tr><th style="${head}">Ngày / Date</th><th style="${head}">Giờ / Time</th><th style="${head}">Dịch vụ / Service</th><th style="${head}">Khách / Pax</th><th style="${head}">Mã xác nhận / Conf. no.</th></tr>
    ${rows}
  </table>
  ${reason ? `<p style="margin:16px 0;padding:10px 12px;background:#fff1f2;border-left:4px solid #e11d48">Lý do / Reason: ${esc(reason).replace(/\n/g, '<br/>')}</p>` : ''}
  <p>Các dịch vụ khác của tour (nếu có) vẫn giữ nguyên.<br/><span style="color:#64748b">Any other services of this tour stay as booked.</span></p>
  <p>Xin cảm ơn / Thank you for your understanding.<br/>${senderName ? `${esc(senderName)}<br/>` : ''}<b>${esc(ctx.sender)}</b></p>
</div>`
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
  const rows = await prisma.agendaItemService.findMany({ where: { bookingRef, id: { in: ids.slice(0, 60) } } })
  return rows.map(toService).filter(s => s.status !== 'CANCELLED')
}

async function cancelledIdsOf(bookingRef: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows = await prisma.agendaItemService.findMany({ where: { bookingRef, id: { in: ids }, status: 'CANCELLED' }, select: { id: true } })
  return new Set(rows.map(r => r.id))
}

function expiryFor(services: VnService[], atLeast?: Date): Date {
  const lastDay = services.reduce((d, s) => (s.endDate ?? s.serviceDate) > d ? (s.endDate ?? s.serviceDate) : d, services[0]?.serviceDate ?? day(new Date()))
  const t = Math.max(new Date(`${lastDay}T00:00:00Z`).getTime() + 7 * DAY_MS, Date.now() + 14 * DAY_MS, atLeast?.getTime() ?? 0)
  return new Date(t)
}

const SYNC_EVERY_MS = 3 * 60_000
const OPEN_WINDOW_MS = 45 * DAY_MS
const AUTO_APPLY_MIN = 0.75

export interface SupplierThread {
  req: ReqRow
  threadId: string
  conversationId: string
  mailboxUser: string | null
}

/**
 * The supplier's open email thread on this booking: the newest request to them
 * that was sent (not FAILED) and has a Mail Box conversation. Everything else
 * for that supplier on this booking goes into it.
 */
export async function threadFor(bookingRef: string, providerName: string): Promise<SupplierThread | null> {
  const rows = await prisma.agendaServiceRequest.findMany({
    where: { bookingRef, providerName, status: { not: 'FAILED' }, mailThreadId: { not: null }, sentAt: { gte: new Date(Date.now() - OPEN_WINDOW_MS) } },
    orderBy: { sentAt: 'desc' }, take: 5,
  })
  for (const r of rows) {
    const t = await prisma.mailThread.findUnique({ where: { id: r.mailThreadId! }, select: { id: true, conversationId: true, mailboxUser: true, status: true } })
    if (t?.conversationId && t.status !== 'FAILED') return { req: r, threadId: t.id, conversationId: t.conversationId, mailboxUser: t.mailboxUser }
  }
  return null
}

/** Keep the Mail Box copy of what we sent, so the thread view shows every email. */
async function recordOut(threadId: string, sent: TrackedSendResult, subject: string, bodyHtml: string, actor: Actor) {
  const now = new Date()
  await prisma.$transaction([
    prisma.mailThread.update({ where: { id: threadId }, data: { lastMessageAt: now } }),
    prisma.mailThreadMessage.create({
      data: {
        threadId, direction: 'OUT', graphId: sent.graphMessageId,
        internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null,
        fromAddress: sent.mailboxUser, fromName: actor.name ?? '',
        toAddresses: sent.to.join(', '), ccAddresses: sent.cc.join(', '), subject, bodyHtml,
        bodyText: htmlToText(bodyHtml).slice(0, 100_000), hasAttachments: false, isRead: true, sentAt: now,
      },
    }),
  ]).catch(err => console.warn('[vn-services] thread copy not recorded (non-fatal):', err instanceof Error ? err.message : err))
}

/** What composing to this supplier would do: a new thread, or a reply adding / reminding in theirs. */
async function planFor(bookingRef: string, providerName: string, services: VnService[], newThread: boolean) {
  const thread = newThread ? null : await threadFor(bookingRef, providerName).catch(() => null)
  if (!thread) return { thread: null, mode: 'REQUEST' as RequestMode, fresh: services }
  const had = new Set(asIds(thread.req.serviceIds))
  const fresh = services.filter(s => !had.has(s.id))
  return { thread, mode: (fresh.length ? 'ADD' : 'REMINDER') as RequestMode, fresh }
}

/** The email as it would go, with the link as a placeholder — for the panel's editor. */
export async function composeRequest(input: { bookingRef: string; providerName: string; serviceIds: string[]; note: string | null; senderName: string | null; newThread?: boolean }) {
  const services = await servicesFor(input.bookingRef, input.serviceIds)
  const ctx = await emailContextFor(input.bookingRef, services)
  const settings = await getVnSettings()
  const supplier = await prisma.vnSupplier.findFirst({
    where: { name: input.providerName, isActive: true },
    select: { email: true, ccEmails: true },
  }).catch(() => null)
  const plan = await planFor(input.bookingRef, input.providerName, services, !!input.newThread)
  const prev = plan.thread?.req
  return {
    subject: prev ? `RE: ${prev.subject}` : requestSubject(ctx.sender, input.bookingRef, input.providerName),
    html: renderRequestEmail({ provider: input.providerName, services, ctx, note: input.note, senderName: input.senderName, link: CONFIRM_LINK_TOKEN, mode: plan.mode }),
    count: services.length,
    to: prev
      ? normaliseAddresses(prev.toAddresses.split(/[,;\s]+/))
      : Array.from(new Set([...services.map(s => s.contactEmail), supplier?.email].filter((e): e is string => !!e))),
    cc: prev
      ? normaliseAddresses(prev.ccAddresses.split(/[,;\s]+/))
      : Array.from(new Set([...settings.defaultCc, ...String(supplier?.ccEmails ?? '').split(/[,;\s]+/).filter(e => e.includes('@'))])),
    sender: ctx.sender,
    logoUrl: ctx.logoUrl,
    mode: plan.mode,
    /** Set when this goes as a reply in the supplier's existing thread. */
    thread: prev ? { requestId: prev.id, subject: prev.subject, sentAt: prev.sentAt.toISOString(), status: asStatus(prev.status), newParts: plan.fresh.length } : null,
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
  /** Start a new email thread even though the supplier has one on this booking. */
  newThread?: boolean
  actor: Actor
}

type SendResult = { ok: true; request: SupplierRequest; mode: RequestMode; inThread: boolean } | { ok: false; error: string }

export async function sendSupplierRequest(input: SendInput): Promise<SendResult> {
  const to = normaliseAddresses(input.to).slice(0, 10)
  const cc = normaliseAddresses(input.cc).slice(0, 15)
  if (!to.length) return { ok: false, error: 'Add the supplier email address' }
  const bad = [...to, ...cc].find(a => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a))
  if (bad) return { ok: false, error: `"${bad}" is not an email address` }

  const services = await servicesFor(input.bookingRef, input.serviceIds)
  if (!services.length) return { ok: false, error: 'Pick at least one service that is not cancelled' }

  const ctx = await emailContextFor(input.bookingRef, services)
  const plan = await planFor(input.bookingRef, input.providerName, services, !!input.newThread)
  if (plan.thread) {
    const res = await sendInThread(input, plan.thread, plan.mode, services, ctx, to, cc)
    if (res !== 'unavailable') return res
    // The earlier email is gone from the mailbox — fall through to a new thread.
  }
  return sendNewThread(input, services, ctx, to, cc)
}

/** More services / a reminder, as a reply in the supplier's thread. Same request, same confirm link. */
async function sendInThread(
  input: SendInput, thread: SupplierThread, mode: RequestMode, services: VnService[], ctx: EmailContext, to: string[], cc: string[],
): Promise<SendResult | 'unavailable'> {
  const prev = thread.req
  const link = await linkFor(prev)
  const bodyHtml = input.bodyHtml?.trim()
    ? finaliseEditedHtml(input.bodyHtml, link)
    : renderRequestEmail({ provider: input.providerName, services, ctx, link, note: input.note, senderName: input.actor.name ?? null, mode })

  let sent: TrackedSendResult
  try {
    sent = await replyInConversation({ conversationId: thread.conversationId, mailboxUser: thread.mailboxUser, to, cc, bodyHtml })
  } catch (err) {
    if (err instanceof ThreadUnavailableError) {
      console.warn('[vn-services] supplier thread unavailable, starting a new one:', err.message)
      return 'unavailable'
    }
    const msg = err instanceof Error ? err.message : String(err)
    await logBookingEvent({
      bookingRef: input.bookingRef, section: 'agenda', action: 'vn_service_email', status: 'failed', reason: msg,
      summary: `Supplier email (in thread) to ${input.providerName} failed`, actor: input.actor,
    })
    return { ok: false, error: `The email was not sent: ${msg.slice(0, 300)}` }
  }

  const now = new Date()
  const ids = Array.from(new Set([...asIds(prev.serviceIds), ...services.map(s => s.id)]))
  const cancelled = await cancelledIdsOf(input.bookingRef, ids)
  await prisma.agendaServiceRequest.update({
    where: { id: prev.id },
    data: {
      serviceIds: ids,
      toAddresses: to.join(', '),
      ccAddresses: cc.join(', '),
      status: requestStatusFrom(ids, asResponses(prev.responses), cancelled),
      expiresAt: expiryFor(services, prev.expiresAt),
      error: null,
      ...(input.note ? { note: [prev.note, input.note].filter(Boolean).join('\n').slice(0, 5000) } : {}),
    },
  })
  await recordOut(thread.threadId, sent, `RE: ${prev.subject}`, bodyHtml, input.actor)
  await prisma.agendaItemService.updateMany({
    where: { bookingRef: input.bookingRef, id: { in: services.map(s => s.id) }, status: 'PLANNED' },
    data: { status: 'REQUESTED', requestedAt: now, updatedById: input.actor.id ?? null, updatedByName: input.actor.name ?? null },
  })
  await logBookingEvent({
    bookingRef: input.bookingRef, section: 'agenda', action: 'vn_service_email', status: 'ok',
    summary: `${mode === 'ADD' ? 'Additional services' : 'Reminder'} emailed to ${input.providerName} in the same thread (${to.join(', ')}): ${services.map(s => s.title).join(', ')}`.slice(0, 500),
    actor: input.actor,
  })
  const fresh = await prisma.agendaServiceRequest.findUniqueOrThrow({ where: { id: prev.id } })
  return { ok: true, request: (await withThreads([fresh]))[0], mode, inThread: true }
}

async function sendNewThread(input: SendInput, services: VnService[], ctx: EmailContext, to: string[], cc: string[]): Promise<SendResult> {
  const id = newRequestId()
  const token = derivedToken(id) ?? newToken()
  const link = `${appUrl()}/supplier-confirm/${token}`
  const expiresAt = expiryFor(services)
  const subject = (input.subject?.replace(/\s+/g, ' ').trim().replace(/^RE:\s*/i, '') || requestSubject(ctx.sender, input.bookingRef, input.providerName)).slice(0, 480)
  const bodyHtml = input.bodyHtml?.trim()
    ? finaliseEditedHtml(input.bodyHtml, link)
    : renderRequestEmail({ provider: input.providerName, services, ctx, link, note: input.note, senderName: input.actor.name ?? null })

  // Written first, as FAILED, so a send that throws still leaves a record.
  const req = await prisma.agendaServiceRequest.create({
    data: {
      id,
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
    await prisma.mailThread.update({
      where: { id: threadId },
      data: {
        status: 'SENT', error: null, conversationId: sent.conversationId,
        internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null, graphMessageId: sent.graphMessageId,
        lastSyncedAt: now,
      },
    }).catch(err => console.warn('[vn-services] mail thread update failed (non-fatal):', err))
    await recordOut(threadId, sent, subject, bodyHtml, input.actor)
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
  return { ok: true, request: (await withThreads([fresh]))[0], mode: 'REQUEST', inThread: false }
}

// ── Cancel ───────────────────────────────────────────────────────────────────

export interface CancelResult {
  cancelled: string[]
  emailed: { provider: string; to: string[]; inThread: boolean; count: number }[]
  /** Parts NOT cancelled because their supplier could not be told. */
  held: { provider: string; count: number; why: string }[]
}

/**
 * Cancel parts. Parts a supplier already has (Requested / Confirmed) are
 * cancelled with them by email first — one email per supplier, in their thread
 * when there is one — and only cancelled here once that email went. Planned
 * parts (never sent) are just cancelled. `notify: false` cancels without email.
 */
export async function cancelServices(input: {
  bookingRef: string; serviceIds: string[]; reason: string | null; notify: boolean; actor: Actor
}): Promise<CancelResult> {
  const rows = await prisma.agendaItemService.findMany({
    where: { bookingRef: input.bookingRef, id: { in: input.serviceIds.slice(0, 60) }, status: { not: 'CANCELLED' } },
  })
  const services = rows.map(toService)
  const out: CancelResult = { cancelled: [], emailed: [], held: [] }
  if (!services.length) return out

  const ok = new Set<string>()
  const toTell = new Map<string, VnService[]>()
  for (const s of services) {
    const p = s.providerName?.trim()
    if (input.notify && p && (s.status === 'REQUESTED' || s.status === 'CONFIRMED')) toTell.set(p, [...(toTell.get(p) ?? []), s])
    else ok.add(s.id)
  }

  if (toTell.size) {
    const settings = await getVnSettings()
    const ctx = await emailContextFor(input.bookingRef, services)
    for (const [provider, list] of Array.from(toTell.entries())) {
      const res = await emailCancellation(input, provider, list, ctx, settings.defaultCc)
      if (res.ok) {
        list.forEach(s => ok.add(s.id))
        out.emailed.push({ provider, to: res.to, inThread: res.inThread, count: list.length })
      } else {
        out.held.push({ provider, count: list.length, why: res.error })
      }
    }
  }

  const ids = Array.from(ok)
  if (!ids.length) return out
  const stamp = `[Cancelled ${new Date().toISOString().slice(0, 10)}${input.actor.name ? ` by ${input.actor.name}` : ''}${input.reason ? `: ${input.reason}` : ''}]`
  await prisma.$transaction(services.filter(s => ok.has(s.id)).map(s => prisma.agendaItemService.update({
    where: { id: s.id },
    data: {
      status: 'CANCELLED',
      notes: [s.notes, stamp].filter(Boolean).join('\n').slice(0, 5000),
      updatedById: input.actor.id ?? null, updatedByName: `Cancelled by ${input.actor.name ?? 'staff'}`.slice(0, 191),
    },
  })))
  out.cancelled = ids

  // Requests covering these parts: recount without them (all cancelled → CANCELLED).
  const reqs = await prisma.agendaServiceRequest.findMany({ where: { bookingRef: input.bookingRef, status: { not: 'FAILED' } }, take: 200 })
  for (const r of reqs) {
    const rIds = asIds(r.serviceIds)
    if (!rIds.some(id => ok.has(id))) continue
    const cancelled = await cancelledIdsOf(input.bookingRef, rIds)
    await prisma.agendaServiceRequest.update({ where: { id: r.id }, data: { status: requestStatusFrom(rIds, asResponses(r.responses), cancelled) } })
  }

  const done = services.filter(s => ok.has(s.id))
  await logBookingEvent({
    bookingRef: input.bookingRef, section: 'agenda', action: 'vn_service_cancel', actor: input.actor,
    status: out.held.length ? 'failed' : 'ok',
    summary: [
      `${done.length} VN service${done.length === 1 ? '' : 's'} cancelled: ${done.map(s => `${s.title}${s.providerName ? ` (${s.providerName})` : ''}`).join(', ')}`,
      out.emailed.length ? `supplier told by email: ${out.emailed.map(e => e.provider).join(', ')}` : null,
      out.held.length ? `NOT cancelled (supplier not told): ${out.held.map(h => `${h.provider} — ${h.why}`).join('; ')}` : null,
    ].filter(Boolean).join(' — ').slice(0, 500),
    reason: input.reason,
  })
  return out
}

async function emailCancellation(
  input: { bookingRef: string; reason: string | null; actor: Actor }, provider: string, list: VnService[], ctx: EmailContext, defaultCc: string[],
): Promise<{ ok: true; to: string[]; inThread: boolean } | { ok: false; error: string }> {
  const bodyHtml = renderCancelEmail({ provider, services: list, ctx, reason: input.reason, senderName: input.actor.name ?? null })
  const thread = await threadFor(input.bookingRef, provider).catch(() => null)
  try {
    if (thread) {
      const to = normaliseAddresses(thread.req.toAddresses.split(/[,;\s]+/))
      const cc = normaliseAddresses([...thread.req.ccAddresses.split(/[,;\s]+/), input.actor.email])
      if (to.length) {
        try {
          const sent = await replyInConversation({ conversationId: thread.conversationId, mailboxUser: thread.mailboxUser, to, cc, bodyHtml })
          await recordOut(thread.threadId, sent, `RE: ${thread.req.subject}`, bodyHtml, input.actor)
          return { ok: true, to, inThread: true }
        } catch (err) {
          if (!(err instanceof ThreadUnavailableError)) throw err
          console.warn('[vn-services] cancel: thread unavailable, sending a new email:', err.message)
        }
      }
    }
    // No thread (or it is gone): a new email to the supplier's saved address.
    const supplier = await prisma.vnSupplier.findFirst({ where: { name: provider, isActive: true }, select: { email: true, ccEmails: true } }).catch(() => null)
    const to = normaliseAddresses([...(thread ? thread.req.toAddresses.split(/[,;\s]+/) : []), ...list.map(s => s.contactEmail), supplier?.email])
    if (!to.length) return { ok: false, error: 'no email address saved for this supplier' }
    const cc = normaliseAddresses([...defaultCc, ...String(supplier?.ccEmails ?? '').split(/[,;\s]+/), input.actor.email])
    const subject = `HỦY / CANCELLATION - ${requestSubject(ctx.sender, input.bookingRef, provider)}`.slice(0, 480)
    const sent = await sendTrackedMail({ to, cc, subject, bodyHtml })
    const t = await prisma.mailThread.create({
      data: {
        bookingRef: input.bookingRef, subject, toAddresses: sent.to.join(', '), ccAddresses: sent.cc.join(', '),
        mailboxUser: sent.mailboxUser, status: 'SENT', conversationId: sent.conversationId,
        internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null, graphMessageId: sent.graphMessageId,
        sentByName: input.actor.name ?? null, sentByEmail: input.actor.email ?? null,
        operationCountry: 'VIETNAM', lastMessageAt: new Date(), lastSyncedAt: new Date(),
      },
    }).catch(() => null)
    if (t) await recordOut(t.id, sent, subject, bodyHtml, input.actor)
    return { ok: true, to, inThread: false }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.warn('[vn-services] cancellation email failed:', msg)
    return { ok: false, error: `email failed: ${msg.slice(0, 200)}` }
  }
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
  const cancelledIds = await cancelledIdsOf(r.bookingRef, Array.from(ids))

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
        status: requestStatusFrom(Array.from(ids), responses, cancelledIds),
      },
    })
  })

  const status = requestStatusFrom(Array.from(ids), responses, cancelledIds)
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
    track: { kind: 'alert', bookingRef: r.bookingRef, label: 'VN supplier declined' },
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

type ThreadInfo = { replyCount: number; lastReply: SupplierRequest['lastReply']; emails: ThreadEmail[] }

/** What one of our emails was, from its own text (we never store the quoted history on OUT rows). */
function outKind(text: string): ThreadEmail['kind'] {
  if (/HỦY DỊCH VỤ|CANCELLATION/.test(text)) return 'CANCEL'
  if (/Additional services|Dịch vụ bổ sung/.test(text)) return 'ADD'
  if (/Kind reminder|Nhắc lại/.test(text)) return 'REMINDER'
  return 'REQUEST'
}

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
    emails: t?.emails ?? [],
  }
}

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
  const svc = await prisma.agendaItemService.findMany({ where: { bookingRef: r.bookingRef, id: { in: ids } }, select: { id: true, title: true, serviceDate: true, kind: true, status: true } })
  const livePart = svc.filter(s => s.status !== 'CANCELLED')
  const cancelledPart = svc.filter(s => s.status === 'CANCELLED')
  let verdict: AiVerdict
  try {
    const v = await classifyReply({
      bookingRef: r.bookingRef, provider: r.providerName, from: latest.fromName || latest.fromAddress,
      parts: livePart.map(s => ({ id: s.id, title: s.title, date: day(s.serviceDate), kind: s.kind })),
      cancelledParts: cancelledPart.map(s => ({ title: s.title, date: day(s.serviceDate), kind: s.kind })),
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
  const open = rows.filter(r => r.mailThreadId && (r.status === 'SENT' || r.status === 'PARTLY_CONFIRMED' || r.status === 'CANCELLED')).slice(0, 4)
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
      const all = await prisma.mailThreadMessage.findMany({
        where: { threadId: { in: threadIds } },
        select: { threadId: true, direction: true, fromAddress: true, fromName: true, bodyText: true, sentAt: true },
        orderBy: { sentAt: 'desc' },
        take: 600,
      })
      for (const id of threadIds) {
        const mine = all.filter(x => x.threadId === id)
        const replies = mine.filter(x => x.direction === 'IN')
        const last = replies[0]
        info.set(id, {
          replyCount: replies.length,
          lastReply: last ? { at: last.sentAt.toISOString(), from: last.fromName || last.fromAddress, snippet: last.bodyText.replace(/\s+/g, ' ').trim().slice(0, 280) } : null,
          emails: mine.slice(0, 30).reverse().map(m => {
            const inbound = m.direction === 'IN'
            const text = inbound ? stripQuoted(m.bodyText) : m.bodyText
            return {
              at: m.sentAt.toISOString(),
              direction: inbound ? 'IN' as const : 'OUT' as const,
              kind: inbound ? 'REPLY' as const : outKind(m.bodyText),
              from: m.fromName || m.fromAddress,
              snippet: text.replace(/\s+/g, ' ').trim().slice(0, inbound ? 220 : 120),
            }
          }),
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
      // CANCELLED too: the supplier's "noted, cancelled" reply is read and shown.
      where: { status: { in: ['SENT', 'PARTLY_CONFIRMED', 'CANCELLED'] }, mailThreadId: { not: null }, sentAt: { gte: new Date(Date.now() - OPEN_WINDOW_MS) } },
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
