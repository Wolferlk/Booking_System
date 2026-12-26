/**
 * Auto emails — an email copy of the automatic guest WhatsApp messages.
 *
 * Whenever a Guest / Tourist email is on the booking (Booking.contactEmail),
 * every automatic guest message also goes to it, word for word — the same way
 * the WhatsApp messages and AI calls run once a number is on file. Settings →
 * Customer Daily Trip Details → "Also email guests" is the kill-switch for all
 * bookings (ON by default since 2026-12-16; only 'false' turns it off):
 *
 *   daily:<YYYY-MM-DD>   the daily trip plan       (customer-whatsapp-automation.ts)
 *   feedback             the departure-day invite  (customer-whatsapp-automation.ts)
 *   portal:welcome       trip-page link, day after booking  (portal-link-whatsapp.ts)
 *   portal:reminder      trip-page link, 3 days before arrival
 *   ticket:<ticketId>    an issued ticket / voucher  (ticket-sends.ts)
 *
 * Per booking the Guest Autopilot has a "Guest email" switch (guest-auto-switches
 * kind `emails`, default ON). It is independent of "Auto messages": a guest with
 * WhatsApp muted, or with no WhatsApp at all, still gets the emails.
 *
 * Only automatic sends are copied: a desk's manual resend, a test copy or a
 * preview never emails. Test bookings never email. Each item goes once per
 * booking: the ledger is one `system_settings` row per booking
 * (guest_email_sent:<REF>), so no schema change.
 */
import { prisma } from '@/lib/prisma'
import { getGuestAutoSwitches } from '@/lib/guest-auto-switches'
import { FLIGHT_ONLY_ACTOR, getFlightOnlyMark } from '@/lib/b2b-flight-only'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import { logBookingEventOnce } from '@/lib/booking-logs'
import type { BrandAudience } from '@/lib/customer-branding'

/** Master kill-switch. Absent = ON; only the literal 'false' turns it off. */
export const SETTING_GUEST_EMAIL = 'auto_guest_email_enabled'
const LEDGER_PREFIX = 'guest_email_sent:'
/** A send that failed this many times is left alone (the sweeps tick every 5 min). */
const MAX_ATTEMPTS = 3
/** Ledger entries kept per booking — far more than one trip produces. */
const LEDGER_KEEP = 80

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/

interface LedgerEntry { at: string; to?: string; ok: boolean; attempts: number; error?: string }
type Ledger = Record<string, LedgerEntry>

const keyOf = (ref: string) => ref.trim().toUpperCase()

export async function guestEmailFeatureOn(): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_GUEST_EMAIL } }).catch(() => null)
  return row?.value !== 'false'
}

/** Every valid address in a contact-email field ("a@x.com; b@y.com" allowed). */
export function guestEmailAddresses(raw: string | null | undefined): string[] {
  const out = (raw ?? '')
    .split(/[,;\s]+/)
    .map(s => s.trim().replace(/^mailto:/i, ''))
    .filter(s => EMAIL_RE.test(s))
  return Array.from(new Set(out.map(s => s.toLowerCase())))
}

async function readLedger(bookingRef: string): Promise<Ledger> {
  const row = await prisma.systemSetting.findUnique({ where: { key: LEDGER_PREFIX + keyOf(bookingRef) } })
  if (!row?.value) return {}
  try { return JSON.parse(row.value) as Ledger } catch { return {} }
}

async function writeLedger(bookingRef: string, ledger: Ledger): Promise<void> {
  const entries = Object.entries(ledger).sort((a, b) => a[1].at.localeCompare(b[1].at)).slice(-LEDGER_KEEP)
  const key = LEDGER_PREFIX + keyOf(bookingRef)
  const value = JSON.stringify(Object.fromEntries(entries))
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
}

/** What the Guest Autopilot shows about email for one booking. */
export interface GuestEmailState {
  /** Settings master switch. */
  enabled: boolean
  /** First address on the booking, if any. */
  email: string | null
  /** Successful email sends so far, newest first (max 10). */
  sent: { key: string; at: string; to: string | null }[]
}

export async function guestEmailState(bookingRef: string, contactEmail: string | null | undefined): Promise<GuestEmailState> {
  const enabled = await guestEmailFeatureOn()
  const email = guestEmailAddresses(contactEmail)[0] ?? null
  const ledger = await readLedger(bookingRef).catch(() => ({} as Ledger))
  const sent = Object.entries(ledger)
    .filter(([, e]) => e.ok)
    .sort((a, b) => b[1].at.localeCompare(a[1].at))
    .slice(0, 10)
    .map(([key, e]) => ({ key, at: e.at, to: e.to ?? null }))
  return { enabled, email, sent }
}

/** Every recorded guest-email item for one booking (failed ones too), read-only. */
export async function guestEmailLedger(bookingRef: string): Promise<{ key: string; at: string; to: string | null; ok: boolean; error: string | null }[]> {
  const ledger = await readLedger(bookingRef).catch(() => ({} as Ledger))
  return Object.entries(ledger).map(([key, e]) => ({ key, at: e.at, to: e.to ?? null, ok: e.ok, error: e.error ?? null }))
}

/**
 * The booking's Guest email switch. A B2B flight-only booking marked before
 * email was part of that rule still has the switch ON until the sweep reaches
 * it; it counts as OFF from the start, unless staff set its switches by hand.
 */
async function guestEmailAllowed(bookingRef: string): Promise<boolean> {
  const sw = await getGuestAutoSwitches(bookingRef)
  if (!sw.emails) return false
  if (sw.changedBy && sw.changedBy !== FLIGHT_ONLY_ACTOR) return true
  const mark = await getFlightOnlyMark(bookingRef)
  return !(mark?.flightOnly && !mark.emailsOffAt)
}

/**
 * The guest's addresses if this item is due by email now, else null.
 * Cheap when the master switch is off (one settings read).
 */
export async function guestEmailDue(bookingRef: string, itemKey: string): Promise<string[] | null> {
  if (!(await guestEmailFeatureOn())) return null
  if (!(await guestEmailAllowed(bookingRef))) return null
  const b = await prisma.booking.findUnique({ where: { bookingRef }, select: { contactEmail: true } })
  const to = guestEmailAddresses(b?.contactEmail)
  if (!to.length) return null
  const prev = (await readLedger(bookingRef))[itemKey]
  if (prev && (prev.ok || prev.attempts >= MAX_ATTEMPTS)) return null
  if (await isTestBookingForGuestMessages(bookingRef)) return null
  return to
}

/**
 * Several items that go out together in one email (e.g. a day's batch of
 * tickets, `ticket:<id>` each). The guest's addresses + the keys still due, or
 * null when none is. Each key is still sent once only.
 */
export async function guestEmailDueItems(bookingRef: string, itemKeys: string[]): Promise<{ to: string[]; keys: string[] } | null> {
  if (!itemKeys.length || !(await guestEmailFeatureOn())) return null
  if (!(await guestEmailAllowed(bookingRef))) return null
  const b = await prisma.booking.findUnique({ where: { bookingRef }, select: { contactEmail: true } })
  const to = guestEmailAddresses(b?.contactEmail)
  if (!to.length) return null
  const ledger = await readLedger(bookingRef)
  const keys = itemKeys.filter(k => { const prev = ledger[k]; return !(prev && (prev.ok || prev.attempts >= MAX_ATTEMPTS)) })
  if (!keys.length) return null
  if (await isTestBookingForGuestMessages(bookingRef)) return null
  return { to, keys }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** WhatsApp text (*bold*, _italic_, bare links) → simple HTML. */
export function whatsappTextToHtml(text: string): string {
  return text.split('\n').map(line => {
    let h = esc(line)
    h = h.replace(/(https?:\/\/[^\s<]+)/g, u => `<a href="${u}" style="color:#2563eb">${u}</a>`)
    h = h.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,!?:;)]|$)/g, '$1<strong>$2</strong>')
    h = h.replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,!?:;)]|$)/g, '$1<em>$2</em>')
    return h || '&nbsp;'
  }).join('<br>')
}

function emailHtml(text: string, links: { label: string; url: string }[]): string {
  const files = links.length
    ? `<div style="margin-top:16px;padding-top:12px;border-top:1px solid #e2e8f0">
         <p style="margin:0 0 6px;font-weight:600">Your tickets / vouchers</p>
         ${links.map(l => `<p style="margin:2px 0"><a href="${esc(l.url)}" style="color:#2563eb">${esc(l.label)}</a></p>`).join('')}
       </div>`
    : ''
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.55;color:#0f172a;max-width:640px">
    ${whatsappTextToHtml(text)}
    ${files}
  </div>`
}

/**
 * Email one automatic message to the guest, if it is due (guestEmailDue).
 * Never throws; the WhatsApp side of the send must not depend on it.
 */
export async function emailGuestCopy(p: {
  bookingRef: string
  itemKey: string
  /** For the Booking Logs line, e.g. "Daily trip plan for 2026-12-10". */
  label: string
  subject: string
  text: string
  audience?: BrandAudience
  links?: { label: string; url: string }[]
  /** Already looked up by the caller (guestEmailDue). */
  to?: string[] | null
  /** More ledger keys this same email covers (guestEmailDueItems). */
  alsoKeys?: string[]
}): Promise<{ ok: boolean; skipped?: boolean; to?: string; error?: string }> {
  try {
    const to = p.to ?? await guestEmailDue(p.bookingRef, p.itemKey)
    if (!to?.length) return { ok: false, skipped: true }
    const ledger = await readLedger(p.bookingRef)
    const keys = [p.itemKey, ...(p.alsoKeys ?? []).filter(k => k !== p.itemKey)]
    try {
      const { sendMailViaGraph } = await import('@/lib/send-mail')
      await sendMailViaGraph({
        to: to[0], cc: to.slice(1), subject: p.subject,
        bodyHtml: emailHtml(p.text, p.links ?? []),
        audience: p.audience ?? 'guest',
        track: { kind: 'guest', bookingRef: p.bookingRef, label: 'Guest auto email' },
      })
    } catch (err) {
      const error = (err instanceof Error ? err.message : String(err)).slice(0, 300)
      const at = new Date().toISOString()
      for (const k of keys) ledger[k] = { at, to: to[0], ok: false, attempts: (ledger[k]?.attempts ?? 0) + 1, error }
      await writeLedger(p.bookingRef, ledger).catch(() => undefined)
      await logBookingEventOnce({
        bookingRef: p.bookingRef, section: 'messages', action: 'failed', status: 'failed', source: 'scheduler',
        summary: `${p.label} — email failed`, reason: error,
      }).catch(() => undefined)
      console.error(`[GuestEmail] ❌ ${p.bookingRef} ${p.itemKey}:`, error)
      return { ok: false, error }
    }
    const at = new Date().toISOString()
    for (const k of keys) ledger[k] = { at, to: to.join(', '), ok: true, attempts: (ledger[k]?.attempts ?? 0) + 1 }
    await writeLedger(p.bookingRef, ledger).catch(() => undefined)
    await logBookingEventOnce({
      bookingRef: p.bookingRef, section: 'messages', action: 'sent', status: 'ok', source: 'scheduler',
      summary: `${p.label} — emailed to ${to.join(', ')}`,
    }).catch(() => undefined)
    console.log(`[GuestEmail] ✅ ${p.bookingRef} ${p.itemKey} → ${to.join(', ')}`)
    return { ok: true, to: to.join(', ') }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    console.error(`[GuestEmail] ${p.bookingRef} ${p.itemKey}:`, error)
    return { ok: false, error }
  }
}

/**
 * Narrow a sweep's "Auto messages OFF" skip list: with the master on, a booking
 * whose emails switch is still on stays a candidate (it may get the email copy).
 * Returns the refs to keep skipping; unchanged when the master is off.
 */
export async function emailMutedFilter(messagesOff: string[]): Promise<string[]> {
  if (!messagesOff.length || !(await guestEmailFeatureOn())) return messagesOff
  const { guestAutoOffRefs } = await import('@/lib/guest-auto-switches')
  const emailsOff = new Set(await guestAutoOffRefs('emails').catch(() => [] as string[]))
  // Still skipped only when BOTH are off.
  return messagesOff.filter(r => emailsOff.has(r))
}

/** Extra OR branch for sweep candidates: bookings reachable by email only. */
export async function emailCandidateOr(): Promise<{ contactEmail: { contains: string } }[]> {
  return (await guestEmailFeatureOn()) ? [{ contactEmail: { contains: '@' } }] : []
}
