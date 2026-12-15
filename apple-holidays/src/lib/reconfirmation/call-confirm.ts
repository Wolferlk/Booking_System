/**
 * Reconfirmation desk — the "tour reconfirmed" email after an answered AI call.
 *
 * When the AI call reconfirms the tour, the final agenda is NOT sent (that is
 * only for guests the calls could not reach). Instead, IF the booking has a
 * guest / agent email address, a short note goes out: "your tour is
 * reconfirmed", the call summary, what the guest checked / asked for, and the
 * call transcript. No address → nothing is sent and nothing is flagged: the
 * call already reconfirmed the tour.
 *
 * Same recipients as the final agenda (guest → booking agent → Mail Box agent
 * directory, agent + Settings → CC copied); never our own inbox alone; never a
 * test booking.
 */
import { prisma } from '@/lib/prisma'
import { agendaGreetingName, type AgendaBooking } from '@/lib/agenda-mailer'
import { sendMailViaGraph } from '@/lib/send-mail'
import { getEmergencyContacts } from '@/lib/emergency-contacts'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import { teRefsOf } from '@/lib/guest-extra-numbers'
import { dateSpan, paxLabel } from '@/lib/booking-details-template'
import { loadFallbackBooking, resolveFallbackRecipients } from './fallback'
import { addEvent } from './store'
import type { CallConfirmMail, ReconfirmCase, ReconfirmSettings } from './types'

/** Wait this long after the call for the transcript to land before sending without it. */
export const TRANSCRIPT_WAIT_MS = 20 * 60_000
/** Only for calls answered recently — a deploy must not mail every old case. */
export const CONFIRM_MAIL_MAX_AGE_MS = 48 * 3_600_000
const RETRY_MS = 30 * 60_000
const MAX_TRIES = 3

export interface CallRecord {
  at: Date
  outcome: string | null
  summary: string | null
  datesOk: string | null
  flightOk: string | null
  paxOk: string | null
  contactOk: string | null
  requestedChange: string | null
  specialRequests: string | null
  lines: { who: 'agent' | 'guest'; text: string }[]
}

type Turn = { role?: string; speaker?: string; text?: string; message?: string; content?: string }

function normaliseLines(raw: unknown): CallRecord['lines'] {
  if (!raw) return []
  const out: CallRecord['lines'] = []
  const push = (role: string, text: string) => {
    const t = text.trim()
    if (!t) return
    const r = role.toLowerCase()
    if (['ai', 'agent', 'bot', 'assistant'].includes(r)) out.push({ who: 'agent', text: t })
    else if (['user', 'customer', 'human', 'passenger', 'caller', 'guest'].includes(r)) out.push({ who: 'guest', text: t })
    // system / tool lines are left out of a guest-facing email
  }
  if (Array.isArray(raw)) {
    for (const t of raw as Turn[]) {
      if (t && typeof t === 'object') push(String(t.role ?? t.speaker ?? ''), String(t.text ?? t.message ?? t.content ?? ''))
    }
    return out
  }
  if (typeof raw === 'string') {
    for (const line of raw.split('\n')) {
      const m = /^\s*([A-Za-z]+)\s*:\s*(.*)$/.exec(line)
      if (m) push(m[1], m[2])
    }
  }
  return out
}

/** The latest reconfirmation capture for this booking (main + extra numbers), since `since`. */
export async function loadCallRecord(ref: string, since: Date): Promise<CallRecord | null> {
  const refs = await teRefsOf(ref).catch(() => [ref])
  const r = await prisma.tbl_te_reconfirmation.findFirst({
    where: { booking_ref: { in: refs }, created_at: { gte: since } },
    orderBy: { created_at: 'desc' },
    select: {
      created_at: true, outcome: true, summary: true, dates_ok: true, flight_ok: true, pax_ok: true, contact_ok: true,
      requested_change: true, special_requests: true, transcript: true,
    },
  }).catch(() => null)
  if (!r) return null
  return {
    at: r.created_at,
    outcome: r.outcome,
    summary: r.summary,
    datesOk: r.dates_ok,
    flightOk: r.flight_ok,
    paxOk: r.pax_ok,
    contactOk: r.contact_ok,
    requestedChange: r.requested_change?.trim() || null,
    specialRequests: r.special_requests?.trim() || null,
    lines: normaliseLines(r.transcript),
  }
}

function esc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** The guest asked for a change / did not confirm — then the subject does not say "reconfirmed". */
function openPoint(rec: CallRecord | null): boolean {
  if (!rec) return false
  if (rec.requestedChange && !/^(no|none|n\/a|nil|-)\.?$/i.test(rec.requestedChange)) return true
  return /change|cancel|resched|callback|call_back|not_confirmed|unconfirmed|declin/i.test(rec.outcome ?? '')
}

const CHECK_LABELS: [keyof CallRecord, string][] = [
  ['datesOk', 'Travel dates'], ['flightOk', 'Flight details'], ['paxOk', 'Number of guests'], ['contactOk', 'Contact details'],
]

function checkWord(v: string | null): string | null {
  if (!v) return null
  if (/^(y|yes|true|ok|confirmed)$/i.test(v)) return '✅ Confirmed'
  if (/^(n|no|false)$/i.test(v)) return '⚠️ To be checked'
  return null
}

export function callConfirmSubject(booking: AgendaBooking, rec: CallRecord | null): string {
  const ref = booking.isNumber?.trim() || booking.bookingRef
  const head = openPoint(rec) ? 'Reconfirmation Call Summary' : 'Tour Reconfirmed'
  return `${head} — ${ref} | ${agendaGreetingName(booking)} | ${dateSpan(booking.arrivalDate, booking.departureDate)}`
}

export function buildCallConfirmHtml(booking: AgendaBooking, rec: CallRecord | null, callAt: string): string {
  const name = esc(agendaGreetingName(booking))
  const ref = esc(booking.isNumber?.trim() || booking.bookingRef)
  const dates = esc(dateSpan(booking.arrivalDate, booking.departureDate))
  const pax = esc(paxLabel(booking.paxAdults, booking.paxChildren, booking.paxInfants))
  const when = new Date(rec?.at ?? callAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo' })
  const open = openPoint(rec)

  const checks = rec
    ? CHECK_LABELS.map(([k, label]) => [label, checkWord(rec[k] as string | null)] as const).filter(([, w]) => !!w)
    : []
  const checksHtml = checks.length
    ? `<div style="margin:0 0 16px">${checks.map(([l, w]) => `<div style="margin:2px 0">${esc(l)}: <strong>${esc(w!)}</strong></div>`).join('')}</div>`
    : ''
  const asks = [
    rec?.requestedChange && open ? `<div style="margin:2px 0"><strong>Change requested:</strong> ${esc(rec.requestedChange)}</div>` : '',
    rec?.specialRequests && !/^(no|none|n\/a|nil|-)\.?$/i.test(rec.specialRequests) ? `<div style="margin:2px 0"><strong>Special requests:</strong> ${esc(rec.specialRequests)}</div>` : '',
  ].join('')
  const asksHtml = asks
    ? `<div style="margin:0 0 16px;padding:12px 14px;background:#fffbeb;border-left:3px solid #d97706;border-radius:4px">${asks}<div style="margin-top:6px;font-size:13px;color:#92400e">Our team will look into this and get back to you.</div></div>`
    : ''
  const summaryHtml = rec?.summary?.trim()
    ? `<p style="margin:0 0 6px"><strong>Call summary</strong></p><p style="margin:0 0 16px;white-space:pre-wrap">${esc(rec.summary.trim())}</p>`
    : ''
  const transcriptHtml = rec?.lines.length
    ? `<p style="margin:0 0 6px"><strong>Call transcript</strong></p>
       <div style="margin:0 0 18px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px">
         ${rec.lines.map(l => `<div style="margin:4px 0"><strong style="color:${l.who === 'agent' ? '#4f46e5' : '#0f766e'}">${l.who === 'agent' ? 'Apple Holidays' : 'Guest'}:</strong> ${esc(l.text)}</div>`).join('')}
       </div>`
    : ''
  const contacts = getEmergencyContacts(booking.operationCountry)
    .map(c => `<div style="margin:2px 0">📞 ${esc(c.name)}: ${esc(c.phone)}</div>`).join('')

  return `
  <div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;font-size:14px;line-height:1.6;max-width:640px">
    <p style="margin:0 0 12px">Dear ${name},</p>
    <p style="margin:0 0 16px">Greetings from Apple Holidays!</p>
    <p style="margin:0 0 16px">Thank you for taking our reconfirmation call on ${esc(when)}.${open
      ? ' Below is a summary of the call, including the points you raised.'
      : ' <strong>Your tour is reconfirmed</strong> — all services will run as per your confirmed schedule.'}</p>
    <div style="margin:0 0 18px;padding:14px 16px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px">
      <div style="margin:2px 0">📋 <strong>Booking Reference:</strong> ${ref}</div>
      <div style="margin:2px 0">📅 <strong>Travel Dates:</strong> ${dates}</div>
      <div style="margin:2px 0">👥 <strong>Passengers:</strong> ${pax}</div>
    </div>
    ${checksHtml}
    ${asksHtml}
    ${summaryHtml}
    ${transcriptHtml}
    <p style="margin:0 0 16px">If anything above is not correct, please reply to this email or message us on WhatsApp.</p>
    <p style="margin:0 0 4px"><strong>Emergency Contacts:</strong></p>
    <div style="margin:0 0 16px">${contacts}</div>
    <p style="margin:0 0 4px">Thank you!</p>
    <p style="margin:0"><strong>Apple Holidays Operations Team</strong></p>
  </div>`
}

/** Is the post-call email still to go for this case (automatic sends)? */
export function confirmMailDue(c: ReconfirmCase, now = Date.now()): boolean {
  if (c.stage !== 'DONE' || c.done?.method !== 'AI_CALL') return false
  const m = c.confirmMail
  if (m?.ok || m?.skipped) return false
  if ((m?.tries ?? 0) >= MAX_TRIES) return false
  if (m && now - Date.parse(m.at) < RETRY_MS) return false
  return now - Date.parse(c.done.at) <= CONFIRM_MAIL_MAX_AGE_MS
}

/**
 * Send (or skip) the "tour reconfirmed" email for one case and record it on
 * the case. `wait` = hold off while the transcript is not in yet (engine);
 * a staff press sends at once. Returns null when it chose to wait.
 */
export async function sendCallConfirmMail(
  c: ReconfirmCase, settings: ReconfirmSettings,
  opts: { by: string; wait?: boolean; test?: { email: string } },
): Promise<{ ok: boolean; message: string } | null> {
  const booking = await loadFallbackBooking(c.ref)
  if (!booking) return { ok: false, message: 'Booking not found' }
  const doneAt = c.done?.at ?? new Date().toISOString()
  const since = new Date(Math.min(Date.parse(c.openedAt), Date.parse(doneAt)) - 21 * 86_400_000)
  const rec = await loadCallRecord(c.ref, since)
  if (opts.wait && !rec?.lines.length && Date.now() - Date.parse(doneAt) < TRANSCRIPT_WAIT_MS) return null

  const subject = callConfirmSubject(booking, rec)
  const html = buildCallConfirmHtml(booking, rec, doneAt)

  if (opts.test) {
    await sendMailViaGraph({ to: opts.test.email, cc: [], audience: 'guest', subject: `[TEST] ${subject}`, bodyHtml: html, track: { kind: 'reconfirm', bookingRef: c.ref, label: 'Reconfirmation · call confirmed (test)' } })
    addEvent(c, opts.by, 'test', `Test copy of the call-confirmation email → ${opts.test.email}`)
    return { ok: true, message: `Test copy sent to ${opts.test.email}` }
  }

  const prev = c.confirmMail
  const base: Omit<CallConfirmMail, 'ok'> = {
    at: new Date().toISOString(), by: opts.by, to: null, cc: [], source: null,
    tries: (prev?.tries ?? 0) + 1, transcriptLines: rec?.lines.length ?? 0,
  }

  if (await isTestBookingForGuestMessages(c.ref).catch(() => false)) {
    c.confirmMail = { ...base, ok: false, skipped: 'Test booking — nothing sent to the guest' }
    addEvent(c, opts.by, 'note', 'Call-confirmation email not sent — test booking')
    return { ok: false, message: 'Test booking — nothing sent' }
  }

  const rcpt = await resolveFallbackRecipients(booking, settings.ccEmails)
  if (!rcpt.email.to) {
    c.confirmMail = { ...base, ok: false, skipped: 'No guest / agent email — the AI call already reconfirmed the tour' }
    addEvent(c, opts.by, 'note', 'No guest / agent email — call-confirmation email not needed (reconfirmed by the AI call)')
    return { ok: false, message: 'No guest / agent email on this booking — nothing to send (the call already reconfirmed it)' }
  }

  try {
    await sendMailViaGraph({ to: rcpt.email.to, cc: rcpt.email.cc, audience: 'guest', subject, bodyHtml: html, track: { kind: 'reconfirm', bookingRef: c.ref, label: 'Reconfirmation · call confirmed' } })
    c.confirmMail = { ...base, ok: true, to: rcpt.email.to, cc: rcpt.email.cc, source: rcpt.email.source }
    addEvent(c, opts.by, 'done', `Call-confirmation email → ${rcpt.email.to}${rec?.lines.length ? ` (with transcript, ${rec.lines.length} lines)` : ' (no transcript stored)'}`)
    return { ok: true, message: `Call-confirmation email sent to ${rcpt.email.to}` }
  } catch (err) {
    const error = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    c.confirmMail = { ...base, ok: false, to: rcpt.email.to, cc: rcpt.email.cc, source: rcpt.email.source, error }
    addEvent(c, opts.by, 'error', `Call-confirmation email failed: ${error}`)
    return { ok: false, message: `Email failed: ${error}` }
  }
}
