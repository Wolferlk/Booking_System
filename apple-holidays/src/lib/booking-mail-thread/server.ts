/**
 * Booking mail thread — the ERP's B2B confirmation emails, opened from OPS.
 *
 * WHERE THE MAIL COMES FROM
 *   The ERP imports every tour confirmation from its invoice mailbox into
 *   invoice_processor.incoming_emails and turns it into an invoice. Each
 *   revision of a booking shares `generated_invoices.ledger_key = 'B:<ref>'`
 *   (B:IS49795, B:VN44151 …), so that key finds every email the booking was
 *   built from. Same rule as the ERP's own "Mail thread" pane
 *   (InvoiceMailThreadController), so both systems show the same thread.
 *   Read-only: this file never writes to the Accounts database.
 *
 * SENDING INTO THE THREAD
 *   A reply goes out from the Mail Box sender (confirm.booking@) through
 *   Microsoft Graph as a MIME message carrying In-Reply-To / References of the
 *   original, which is what mail clients use to file it under the same
 *   conversation. The original's Internet Message-ID is read (one GET) from the
 *   ERP invoice mailbox, named by ERP_INVOICE_MAILBOX or GRAPH_INVOICE_USER.
 *   When that is not configured or Graph cannot be reached, the mail still goes
 *   as "RE: <subject>" — it just is not threaded by headers — and the compose
 *   window says so before anything is sent.
 *
 *   Every send is recorded as a MailThread (+ OUT message) exactly like a
 *   normal Mail Box send, so it appears under Conversations and replies are
 *   picked up by the existing reply sync.
 */
import type mysql from 'mysql2/promise'
import { prisma } from '@/lib/prisma'
import { accountsQuery } from '@/lib/accounts-db'
import { getGraphToken } from '@/lib/mail-processor'
import { brandGuard } from '@/lib/customer-branding-server'
import { mailboxSenderAddress, normaliseAddresses } from '@/lib/mailbox/send'
import { serviceTypeLabel } from '@/lib/service-types'
import {
  extractMailFacts, isOwnArrangementHotel, normFlightNo, parseLooseDate, sameHotel,
  type MailCheck, type MailFacts,
} from './facts'

// ─── Kinds ───────────────────────────────────────────────────────────────────

const KINDS: [string, string, string][] = [
  ['AAMk', 'mailbox', 'Mailbox email'],
  ['AS-CON', 'as_api', 'Apple System API'],
  ['B2C-OR', 'b2c', 'Aahaas B2C order'],
  ['bulk-payment:', 'bulk', 'Bulk payment'],
  ['booking', 'cancel', 'Cancellation record'],
]

export function kindOf(messageId: string | null | undefined): { kind: string; label: string } {
  const id = String(messageId ?? '')
  for (const [prefix, kind, label] of KINDS) if (id.startsWith(prefix)) return { kind, label }
  return { kind: 'system', label: 'System record' }
}

// ─── Which emails belong to the booking ──────────────────────────────────────

interface EmailRow extends mysql.RowDataPacket {
  id: number
  message_id: string | null
  from_email: string | null
  from_name: string | null
  subject: string | null
  received_at: Date | null
  created_at: Date | null
  tour_ref: string | null
  has_attachments: number | null
}

export interface ThreadEmail {
  id: number
  kind: string
  kindLabel: string
  isMailbox: boolean
  /** Invoice revision this email produced (VN44151_R2/R2), when it made one. */
  invoice: string | null
  revision: number | null
  matchedBy: 'revision' | 'tour_ref'
  subject: string
  from: string
  fromName: string
  at: string | null
  hasAttachments: boolean
}

const EMAIL_COLS =
  'id, message_id, from_email, from_name, subject, received_at, created_at, tour_ref, has_attachments'

const iso = (d: Date | string | null | undefined) => {
  if (!d) return null
  const x = d instanceof Date ? d : new Date(d)
  return Number.isNaN(x.getTime()) ? null : x.toISOString()
}

/** Every ERP email behind this booking, newest first. Throws when the Accounts DB is unreachable. */
export async function bookingEmails(bookingRef: string, tourRef?: string | null): Promise<ThreadEmail[]> {
  const ref = bookingRef.trim()
  const revisions = await accountsQuery<mysql.RowDataPacket>(
    `SELECT id, invoice_number, revision_seq, email_id FROM generated_invoices
     WHERE ledger_key = ? AND email_id IS NOT NULL
     ORDER BY revision_seq DESC, id DESC LIMIT 40`,
    [`B:${ref}`],
  )
  const byEmail = new Map<number, { invoice: string; revision: number | null }>()
  for (const r of revisions) {
    const id = Number(r.email_id)
    if (!byEmail.has(id)) byEmail.set(id, { invoice: String(r.invoice_number), revision: r.revision_seq == null ? null : Number(r.revision_seq) })
  }

  const out = new Map<number, ThreadEmail>()
  const push = (e: EmailRow, matchedBy: ThreadEmail['matchedBy']) => {
    if (out.has(e.id)) return
    const k = kindOf(e.message_id)
    const rev = byEmail.get(e.id)
    out.set(e.id, {
      id: e.id,
      kind: k.kind,
      kindLabel: k.label,
      isMailbox: k.kind === 'mailbox',
      invoice: rev?.invoice ?? null,
      revision: rev?.revision ?? null,
      matchedBy,
      subject: String(e.subject ?? ''),
      from: String(e.from_email ?? '').toLowerCase(),
      fromName: String(e.from_name ?? ''),
      at: iso(e.received_at ?? e.created_at),
      hasAttachments: !!e.has_attachments,
    })
  }

  if (byEmail.size) {
    const rows = await accountsQuery<EmailRow>(
      `SELECT ${EMAIL_COLS} FROM incoming_emails WHERE id IN (?) AND deleted_at IS NULL`,
      [Array.from(byEmail.keys())],
    )
    rows.forEach(e => push(e, 'revision'))
  }

  // No real mail on any revision: the same tour reference may still have one.
  const tour = String(tourRef ?? '').trim()
  if (!Array.from(out.values()).some(e => e.isMailbox) && tour.length >= 5) {
    const rows = await accountsQuery<EmailRow>(
      `SELECT ${EMAIL_COLS} FROM incoming_emails
       WHERE deleted_at IS NULL AND tour_ref = ? AND message_id LIKE 'AAMk%'
       ORDER BY received_at DESC LIMIT 5`,
      [tour],
    )
    rows.forEach(e => push(e, 'tour_ref'))
  }

  return Array.from(out.values()).sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
}

// ─── One email ───────────────────────────────────────────────────────────────

export interface EmailDetail {
  id: number
  messageId: string
  kind: string
  kindLabel: string
  subject: string
  from: string
  fromName: string
  at: string | null
  html: string
  attachments: { name: string; size: number | null }[]
  parsed: {
    travelStart: string | null
    travelEnd: string | null
    pax: number | null
    guest: string | null
    fileHandler: string | null
    tourRef: string | null
    destination: string | null
  }
}

const escapeHtml = (s: string) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Reads one email — only when it belongs to the booking (the caller passes the thread list). */
export async function readEmail(id: number): Promise<EmailDetail | null> {
  const [e] = await accountsQuery<mysql.RowDataPacket>(
    `SELECT id, message_id, from_email, from_name, subject, received_at, created_at,
            body, body_html, body_preview, travel_start_date, travel_end_date,
            pax_count, number_of_guests, guest_name, file_handler, tour_ref, destination
     FROM incoming_emails WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
    [id],
  )
  if (!e) return null

  let html = String(e.body_html || e.body || '')
  if (!html.trim()) html = escapeHtml(String(e.body_preview ?? '')).replace(/\n/g, '<br>')
  else if (!/<[a-z][\s\S]*>/i.test(html)) html = escapeHtml(html).replace(/\n/g, '<br>')

  let attachments: EmailDetail['attachments'] = []
  try {
    const rows = await accountsQuery<mysql.RowDataPacket>(
      'SELECT filename, file_size FROM email_attachments WHERE email_id = ? LIMIT 20', [id],
    )
    attachments = rows.map(r => ({ name: String(r.filename ?? 'file'), size: r.file_size == null ? null : Number(r.file_size) }))
  } catch { /* the list is a nicety — the email still opens without it */ }

  const k = kindOf(e.message_id)
  const ymd = (d: unknown) => (d ? iso(d as Date)?.slice(0, 10) ?? null : null)
  return {
    id: Number(e.id),
    messageId: String(e.message_id ?? ''),
    kind: k.kind,
    kindLabel: k.label,
    subject: String(e.subject ?? ''),
    from: String(e.from_email ?? '').toLowerCase(),
    fromName: String(e.from_name ?? ''),
    at: iso(e.received_at ?? e.created_at),
    html,
    attachments,
    parsed: {
      travelStart: ymd(e.travel_start_date),
      travelEnd: ymd(e.travel_end_date),
      pax: e.pax_count != null ? Number(e.pax_count) : e.number_of_guests != null ? Number(e.number_of_guests) : null,
      guest: e.guest_name ? String(e.guest_name) : null,
      fileHandler: e.file_handler ? String(e.file_handler) : null,
      tourRef: e.tour_ref ? String(e.tour_ref) : null,
      destination: e.destination ? String(e.destination) : null,
    },
  }
}

// ─── The booking, as the checks and the inserts need it ──────────────────────

export const THREAD_BOOKING_INCLUDE = {
  passengers: { orderBy: [{ isLead: 'desc' as const }, { name: 'asc' as const }] },
  flights: { orderBy: { date: 'asc' as const } },
  accommodations: { orderBy: { checkIn: 'asc' as const } },
  tourAgenda: { include: { items: { orderBy: [{ date: 'asc' as const }, { sortOrder: 'asc' as const }] } } },
}

export function loadThreadBooking(ref: string) {
  return prisma.booking.findUnique({ where: { bookingRef: ref }, include: THREAD_BOOKING_INCLUDE })
}
export type ThreadBooking = NonNullable<Awaited<ReturnType<typeof loadThreadBooking>>>

const ymd = (d: Date | string | null | undefined) => iso(d)?.slice(0, 10) ?? null

export interface AgendaDay {
  date: string
  serviceType: string
  location: string
  fromPoint: string
  toPoint: string
  details: string
  isLeisure: boolean
}

export function agendaDays(b: ThreadBooking): AgendaDay[] {
  return (b.tourAgenda?.items ?? []).map(i => ({
    date: ymd(i.date) ?? '',
    serviceType: i.serviceType,
    location: i.location ?? '',
    fromPoint: i.fromPoint ?? '',
    toPoint: i.toPoint ?? '',
    details: (i.details ?? '').slice(0, 400),
    isLeisure: !!i.isLeisure,
  }))
}

const fmt = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—'

/** Booking-level checks: what the mail says against what OPS holds. */
export function checkBooking(b: ThreadBooking, email: EmailDetail, facts: MailFacts): MailCheck[] {
  const checks: MailCheck[] = []
  const arr = ymd(b.arrivalDate)
  const dep = ymd(b.departureDate)

  const mStart = email.parsed.travelStart ?? facts.days[0]?.date ?? null
  const mEnd = email.parsed.travelEnd ?? facts.days[facts.days.length - 1]?.date ?? null
  if (mStart || mEnd) {
    const same = (!mStart || mStart === arr) && (!mEnd || mEnd === dep)
    checks.push({
      key: 'dates', label: 'Travel dates', status: same ? 'ok' : 'warn',
      detail: same ? `${fmt(arr)} → ${fmt(dep)}` : `Mail ${fmt(mStart)} → ${fmt(mEnd)} · OPS ${fmt(arr)} → ${fmt(dep)}`,
    })
  }

  const opsPax = (b.paxAdults ?? 0) + (b.paxChildren ?? 0) + (b.paxInfants ?? 0)
  if (email.parsed.pax != null) {
    checks.push({
      key: 'pax', label: 'Passengers', status: email.parsed.pax === opsPax ? 'ok' : 'warn',
      detail: email.parsed.pax === opsPax ? `${opsPax} pax` : `Mail ${email.parsed.pax} · OPS ${opsPax}`,
    })
  }

  if (facts.flights.length) {
    const ops = new Set(b.flights.map(f => normFlightNo(f.flightNo)))
    const missing = facts.flights.filter(f => !ops.has(normFlightNo(f.no)))
    checks.push({
      key: 'flights', label: 'Flights', status: missing.length ? 'warn' : 'ok',
      detail: missing.length
        ? `${missing.length} of ${facts.flights.length} in the mail are not on the booking: ${missing.map(f => f.no).join(', ')}`
        : `All ${facts.flights.length} on the booking`,
    })
  } else if (b.flights.length === 0) {
    checks.push({ key: 'flights', label: 'Flights', status: 'info', detail: 'No flights in this mail or on the booking yet' })
  }

  const named = facts.hotels.filter(h => !/^own arrangement$/i.test(h.name.trim()))
  if (named.length) {
    const missing = named.filter(h => !b.accommodations.some(a => sameHotel(h.name, a.hotel)))
    checks.push({
      key: 'hotels', label: 'Hotels', status: missing.length ? 'warn' : 'ok',
      detail: missing.length
        ? `Not matched on the booking: ${missing.map(h => h.name.replace(/\s*\(own arrangement\)/i, '')).join(' · ')}`
        : `All ${named.length} match${named.some(h => isOwnArrangementHotel(h.name)) ? ' (own arrangement noted)' : ''}`,
    })
  }

  if (email.parsed.fileHandler && b.fileHandler
    && email.parsed.fileHandler.trim().toLowerCase() !== b.fileHandler.trim().toLowerCase()) {
    checks.push({ key: 'handler', label: 'File handler', status: 'info', detail: `Mail ${email.parsed.fileHandler} · OPS ${b.fileHandler}` })
  }
  return checks
}

// ─── Inserts for the composer ────────────────────────────────────────────────

const cell = 'padding:6px 8px;border:1px solid #e2e8f0;vertical-align:top;font-size:13px'
const head = 'padding:6px 8px;border:1px solid #e2e8f0;background:#f1f5f9;text-align:left;font-size:12px;color:#334155'

/** The saved movement chart as an email table. */
export function agendaHtml(b: ThreadBooking): string {
  const items = b.tourAgenda?.items ?? []
  if (!items.length) return '<p><em>The movement chart for this booking has not been made yet.</em></p>'
  const rows = items.map(i => {
    const route = [i.fromPoint, i.toPoint].filter(Boolean).join(' → ') || i.location || ''
    const time = i.meetingTime || [i.timeFrom, i.timeTo].filter(Boolean).join(' – ')
    const svc = i.isLeisure ? 'Leisure day' : serviceTypeLabel(i.serviceType)
    return `<tr><td style="${cell};white-space:nowrap">${escapeHtml(fmt(ymd(i.date)))}</td>`
      + `<td style="${cell}">${escapeHtml(svc)}</td>`
      + `<td style="${cell}">${escapeHtml(route)}${i.details ? `<br><span style="color:#64748b;font-size:12px">${escapeHtml(i.details.slice(0, 280))}</span>` : ''}</td>`
      + `<td style="${cell};white-space:nowrap">${escapeHtml(time || '—')}</td></tr>`
  }).join('')
  return `<p style="margin:12px 0 6px"><strong>Movement chart — ${escapeHtml(b.bookingRef)}</strong></p>`
    + `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:720px;font-family:Arial,Helvetica,sans-serif">`
    + `<thead><tr><th style="${head}">Date</th><th style="${head}">Service</th><th style="${head}">Movement</th><th style="${head}">Time</th></tr></thead>`
    + `<tbody>${rows}</tbody></table>`
}

/** Key booking facts as a compact block. */
export function bookingHtml(b: ThreadBooking): string {
  const lead = b.passengers.find(p => p.isLead) ?? b.passengers[0]
  const pax = [
    b.paxAdults ? `${b.paxAdults} Adult${b.paxAdults === 1 ? '' : 's'}` : '',
    b.paxChildren ? `${b.paxChildren} Child${b.paxChildren === 1 ? '' : 'ren'}` : '',
    b.paxInfants ? `${b.paxInfants} Infant${b.paxInfants === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(', ') || '—'
  const hotels = b.accommodations.map(a => `${escapeHtml(a.city)} — ${escapeHtml(a.hotel)} (${escapeHtml(fmt(ymd(a.checkIn)))} → ${escapeHtml(fmt(ymd(a.checkOut)))})`).join('<br>') || '—'
  const flights = b.flights.map(f => `${escapeHtml(f.flightNo)} · ${escapeHtml(fmt(ymd(f.date)))} · ${escapeHtml(f.fromApt)} ${escapeHtml(f.depTime)} → ${escapeHtml(f.toApt)} ${escapeHtml(f.arrTime)}`).join('<br>') || '—'
  const row = (k: string, v: string) => `<tr><td style="${cell};width:150px;color:#64748b">${k}</td><td style="${cell}">${v}</td></tr>`
  return `<p style="margin:12px 0 6px"><strong>Booking details — ${escapeHtml(b.bookingRef)}</strong></p>`
    + `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:720px;font-family:Arial,Helvetica,sans-serif"><tbody>`
    + row('Lead guest', escapeHtml(lead?.name ?? '—'))
    + row('Passengers', escapeHtml(pax))
    + row('Travel dates', `${escapeHtml(fmt(ymd(b.arrivalDate)))} → ${escapeHtml(fmt(ymd(b.departureDate)))}`)
    + row('Agent', escapeHtml(b.agent ?? '—'))
    + row('Hotels', hotels)
    + row('Flights', flights)
    + `</tbody></table>`
}

/** Always appended by the server: the person who sent it is named on every mail. */
export function signatureHtml(actor: { name: string; email: string }): string {
  return `<div style="margin-top:18px;padding-top:10px;border-top:1px solid #e2e8f0;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#334155">`
    + `Best regards,<br><strong>${escapeHtml(actor.name || 'Apple Holidays')}</strong><br>`
    + `<span style="color:#64748b">Apple Holidays · Operations${actor.email ? ` · ${escapeHtml(actor.email)}` : ''}</span></div>`
}

// ─── Thread headers from the ERP invoice mailbox ─────────────────────────────

export interface ThreadHeaders {
  ok: boolean
  internetMessageId: string | null
  references: string[]
  subject: string
  from: { email: string; name: string } | null
  to: { email: string; name: string }[]
  cc: { email: string; name: string }[]
  error: string | null
}

const headerCache = new Map<number, { at: number; ttl: number; value: ThreadHeaders }>()

export function invoiceMailboxAddress(): string {
  return (process.env.ERP_INVOICE_MAILBOX || process.env.GRAPH_INVOICE_USER || '').trim()
}

async function graphTokenForInvoiceMailbox(): Promise<string> {
  // The ERP's own app (GRAPH_CLIENT_*) is the one granted the invoice mailbox.
  try { return await getGraphToken('pnl') } catch { return getGraphToken('default') }
}

/** One GET per message, cached (a sent message never changes). Never throws. */
export async function threadHeaders(email: EmailDetail): Promise<ThreadHeaders> {
  const fallback: ThreadHeaders = {
    ok: false, internetMessageId: null, references: [], subject: email.subject,
    from: email.from ? { email: email.from, name: email.fromName } : null, to: [], cc: [], error: null,
  }
  if (!email.messageId.startsWith('AAMk')) {
    return { ...fallback, error: 'This record was not a real email, so there is no thread to reply in' }
  }
  const hit = headerCache.get(email.id)
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value

  const mailbox = invoiceMailboxAddress()
  if (!mailbox) {
    const v = { ...fallback, error: 'ERP_INVOICE_MAILBOX is not set on this server, so the reply cannot be threaded by headers' }
    return v
  }

  let value: ThreadHeaders
  try {
    const token = await graphTokenForInvoiceMailbox()
    const res = await fetch(
      `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(email.messageId)}`
      + '?$select=internetMessageId,subject,from,toRecipients,ccRecipients,internetMessageHeaders',
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
    )
    if (res.status === 404) throw new Error('The original email is no longer in the ERP mailbox')
    if (!res.ok) throw new Error(`Microsoft Graph answered ${res.status}`)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const m = await res.json() as any
    const addr = (r: any) => ({
      email: String(r?.emailAddress?.address ?? '').trim().toLowerCase(),
      name: String(r?.emailAddress?.name ?? '').trim(),
    })
    const refsHeader = (m.internetMessageHeaders ?? [])
      .find((h: any) => String(h?.name ?? '').toLowerCase() === 'references')?.value ?? ''
    const msgId = String(m.internetMessageId ?? '').trim()
    value = {
      ok: !!msgId,
      internetMessageId: msgId || null,
      references: Array.from(new Set<string>(String(refsHeader).match(/<[^<>\s]+>/g) ?? [])).slice(-20),
      subject: String(m.subject ?? email.subject),
      from: m.from ? addr(m.from) : fallback.from,
      to: (m.toRecipients ?? []).map(addr).filter((a: { email: string }) => a.email),
      cc: (m.ccRecipients ?? []).map(addr).filter((a: { email: string }) => a.email),
      error: null,
    }
    headerCache.set(email.id, { at: Date.now(), ttl: 7 * 86_400_000, value })
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    value = {
      ...fallback,
      error: /Graph answered|no longer/.test(msg) ? msg : 'The ERP mailbox could not be reached',
    }
    headerCache.set(email.id, { at: Date.now(), ttl: 10 * 60_000, value })
  }
  return value
}

// ─── Who may receive it ──────────────────────────────────────────────────────

const BLOCKED = [
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|noreply)/i,
  /^(mailer[-_.]?daemon|postmaster|bounces?)@/i,
  /^(notifications?|alerts?|system)@/i,
]
const SYSTEM_SENDERS = ['as-confirmations@appletechlabs.com', 'unknown@example.com']

export function blockedReason(email: string): string | null {
  const e = email.trim().toLowerCase()
  if (BLOCKED.some(re => re.test(e))) return 'automatic / no-reply address'
  if (SYSTEM_SENDERS.includes(e)) return 'system address'
  const inbox = invoiceMailboxAddress().toLowerCase()
  if (inbox && e === inbox) return 'the ERP invoice inbox (it would be re-imported as a new invoice mail)'
  if (e === mailboxSenderAddress().toLowerCase()) return 'our own sending address'
  return null
}

export interface ThreadPerson { email: string; name: string; role: 'from' | 'to' | 'cc' | 'sender' }

export function threadPeople(headers: ThreadHeaders, emails: ThreadEmail[]): { people: ThreadPerson[]; leftOut: { email: string; why: string }[] } {
  const rows: ThreadPerson[] = [
    ...(headers.from ? [{ ...headers.from, role: 'from' as const }] : []),
    ...headers.to.map(a => ({ ...a, role: 'to' as const })),
    ...headers.cc.map(a => ({ ...a, role: 'cc' as const })),
    // Every other real email of the booking adds its sender.
    ...emails.filter(e => e.isMailbox && e.from).map(e => ({ email: e.from, name: e.fromName, role: 'sender' as const })),
  ]
  const seen = new Set<string>()
  const people: ThreadPerson[] = []
  const leftOut: { email: string; why: string }[] = []
  for (const r of rows) {
    const e = r.email.trim().toLowerCase()
    if (!e || !e.includes('@') || seen.has(e)) continue
    seen.add(e)
    const why = blockedReason(e)
    if (why) leftOut.push({ email: e, why })
    else people.push({ ...r, email: e })
  }
  return { people, leftOut }
}

// ─── Sending ─────────────────────────────────────────────────────────────────

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n')
const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`)
const addrList = (list: string[]) => list.join(', ')
const cleanHeader = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()

export function replySubject(original: string): string {
  const s = original.trim() || 'Your booking'
  return /^(re|aw|sv)\s*:/i.test(s) ? s : `RE: ${s}`
}

export interface ThreadSendInput {
  to: string[]
  cc: string[]
  subject: string
  html: string
  replyTo?: string
  senderName: string
  inReplyTo: string | null
  references: string[]
  attachments: { name: string; contentType: string; buffer: Buffer }[]
}

/**
 * Builds the MIME message and sends it through Graph in two steps (create from
 * MIME → send) so the conversation id is captured for the reply sync.
 */
export async function sendThreadMail(input: ThreadSendInput) {
  const to = normaliseAddresses(input.to)
  if (!to.length) throw new Error('At least one "To" recipient is required')
  const toKeys = new Set(to.map(a => a.toLowerCase()))
  const cc = normaliseAddresses(input.cc).filter(a => !toKeys.has(a.toLowerCase()))

  const sender = mailboxSenderAddress()
  const guard = await brandGuard('email', 'agent')
  const subject = guard.text(input.subject)
  const html = guard.html(input.html)

  const boundary = `----=_ops_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`
  const display = cleanHeader(`${input.senderName} - Apple Holidays`).replace(/"/g, "'")
  const fromName = /^[\x20-\x7e]*$/.test(display) ? `"${display}"` : encWord(display)
  const headers = [
    `From: ${fromName} <${sender}>`,
    `To: ${addrList(to)}`,
    ...(cc.length ? [`Cc: ${addrList(cc)}`] : []),
    ...(input.replyTo ? [`Reply-To: ${cleanHeader(input.replyTo)}`] : []),
    `Subject: ${encWord(cleanHeader(subject))}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${cleanHeader(input.inReplyTo)}`] : []),
    ...(input.inReplyTo ? [`References: ${cleanHeader([...input.references, input.inReplyTo].join(' '))}`] : []),
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ]
  const parts = [
    `--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(`<html><body>${html}</body></html>`)}`,
    ...input.attachments.map(a => {
      const name = cleanHeader(guard.file(a.name)).replace(/"/g, '')
      return `--${boundary}\r\nContent-Type: ${a.contentType}; name="${encWord(name)}"\r\nContent-Disposition: attachment; filename="${encWord(name)}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(a.buffer)}`
    }),
  ]
  const mime = `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--\r\n`
  const payload = Buffer.from(mime).toString('base64')
  if (payload.length > 3_800_000) throw new Error('The mail is too large to send through Microsoft Graph (attachments over ~2.5 MB)')

  const token = await getGraphToken()
  const base = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}`
  const createRes = await fetch(`${base}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
    body: payload,
  })
  if (!createRes.ok) throw new Error(`Graph create message ${createRes.status}: ${(await createRes.text()).slice(0, 300)}`)
  const created = await createRes.json() as { id?: string; conversationId?: string; internetMessageId?: string }
  if (!created.id) throw new Error('Graph accepted the message but returned no id')

  const sendRes = await fetch(`${base}/messages/${created.id}/send`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
  if (!sendRes.ok) {
    const err = await sendRes.text()
    await fetch(`${base}/messages/${created.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
    throw new Error(`Graph send ${sendRes.status}: ${err.slice(0, 300)}`)
  }
  return {
    conversationId: created.conversationId ?? null,
    internetMessageId: created.internetMessageId ?? null,
    graphMessageId: created.id,
    mailboxUser: sender,
    to, cc,
  }
}

// ─── Re-exports the routes use ───────────────────────────────────────────────

export { extractMailFacts, parseLooseDate }
