/**
 * Alert Auto Mail — the sender (server only).
 *
 *   sendD7AlertMail()   automatic: called by noteD7Amendment() when a NEW D-7
 *                       change is filed (repeats are already counted there,
 *                       not re-filed, so they are not re-mailed either).
 *   raiseIssueMail()    a staff member raised a custom issue on a booking.
 *   sendAlertTest()     Settings → "Test send" with sample content.
 *   previewAlertMail()  Settings → "Preview" (nothing is sent).
 *
 * Every attempt — sent, skipped (and why), failed — goes to the send log shown
 * in Settings. The automatic path never throws: an email must not fail the
 * booking save / Apple System sync that caused it.
 */
import { sendMailViaGraph } from '@/lib/send-mail'
import { prisma } from '@/lib/prisma'
import { resolveFileHandlerEmail } from '@/lib/agenda-email-config'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import { DEFAULT_REPORT_TZ, dateInTz } from '@/lib/reports/report-window'
import { appendAlertMailLog, getAlertMailSettings } from './settings'
import { alertMailSubject, renderAlertMail, type AlertMailBooking, type AlertMailContent } from './render'
import {
  AGENDA_AMENDED_TYPE_ID, D7_TYPE_ID, RECONFIRM_HUMAN_TYPE_ID, countryPasses, tierPasses,
  type AlertMailType, type AlertSeverity, type AlertTier,
} from './types'

const APP_URL = (process.env.NEXTAUTH_URL || 'https://ops.aahaas.com').replace(/\/+$/, '')
const DAY_MS = 86_400_000

export interface AlertSendResult {
  status: 'sent' | 'skipped' | 'error'
  reason: string | null
  to: string[]
  cc: string[]
}

// ── Booking facts ───────────────────────────────────────────────────────────

async function loadBooking(ref: string) {
  return prisma.booking.findFirst({
    where: { bookingRef: ref },
    select: {
      bookingRef: true, agent: true, fileHandler: true, status: true, operationCountry: true,
      arrivalDate: true, departureDate: true, paxAdults: true, paxChildren: true,
      passengers: { where: { isLead: true }, take: 1, select: { name: true } },
    },
  })
}
type LoadedBooking = NonNullable<Awaited<ReturnType<typeof loadBooking>>>

const toCard = (b: LoadedBooking): AlertMailBooking => ({
  ref: b.bookingRef,
  leadName: b.passengers[0]?.name ?? null,
  agent: b.agent,
  fileHandler: b.fileHandler,
  country: b.operationCountry,
  status: b.status,
  arrival: b.arrivalDate.toISOString(),
  departure: b.departureDate.toISOString(),
  paxAdults: b.paxAdults,
  paxChildren: b.paxChildren,
})

const dayKey = (d: Date) => d.toISOString().slice(0, 10)
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

function countdownFor(b: LoadedBooking): { daysToArrival: number; onTour: boolean; tier: AlertTier } {
  const today = dateInTz(new Date(), DEFAULT_REPORT_TZ)
  const daysToArrival = daysBetween(today, dayKey(b.arrivalDate))
  const tier: AlertTier = daysToArrival <= 1 ? 'CRITICAL' : daysToArrival <= 3 ? 'URGENT' : 'NOTICE'
  return { daysToArrival, onTour: daysToArrival < 0, tier }
}

// ── Recipients + send ───────────────────────────────────────────────────────

async function recipients(type: AlertMailType, fileHandler: string | null | undefined): Promise<{ to: string[]; cc: string[] }> {
  const to = [...type.to]
  const cc = type.cc.filter(a => !to.includes(a))
  if (type.ccFileHandler && fileHandler?.trim()) {
    const fh = await resolveFileHandlerEmail(fileHandler).catch(() => null)
    const email = fh?.email?.trim().toLowerCase()
    if (email && !to.includes(email) && !cc.includes(email)) cc.push(email)
  }
  return { to, cc }
}

async function deliver(
  type: AlertMailType,
  content: AlertMailContent,
  to: string[],
  cc: string[],
  log: { trigger: 'auto' | 'manual' | 'test'; by: string | null; note: string | null },
): Promise<AlertSendResult> {
  try {
    await sendMailViaGraph({
      audience: 'internal',
      track: {
        kind: type.trigger === 'reconfirm_human' ? 'reconfirm' : 'alert',
        bookingRef: content.booking?.ref ?? null,
        label: `Alert Auto Mail · ${type.name}`.slice(0, 190),
      },
      to: to[0],
      cc: [...to.slice(1), ...cc],
      subject: alertMailSubject(content),
      bodyHtml: renderAlertMail(content),
    })
    await appendAlertMailLog({
      typeId: type.id, typeName: type.name, emoji: type.emoji, bookingRef: content.booking?.ref ?? null,
      trigger: log.trigger, status: 'sent', note: log.note, to, cc, by: log.by,
    })
    return { status: 'sent', reason: null, to, cc }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.error(`[alert-mail] ${type.id} send failed:`, reason)
    await appendAlertMailLog({
      typeId: type.id, typeName: type.name, emoji: type.emoji, bookingRef: content.booking?.ref ?? null,
      trigger: log.trigger, status: 'error', note: reason.slice(0, 300), to, cc, by: log.by,
    })
    return { status: 'error', reason, to, cc }
  }
}

async function skip(type: AlertMailType, ref: string | null, trigger: 'auto' | 'manual', reason: string, by: string | null = null): Promise<AlertSendResult> {
  await appendAlertMailLog({
    typeId: type.id, typeName: type.name, emoji: type.emoji, bookingRef: ref,
    trigger, status: 'skipped', note: reason, to: [], cc: [], by,
  })
  return { status: 'skipped', reason, to: [], cc: [] }
}

// ── D-7 amendment (automatic) ───────────────────────────────────────────────

export interface D7MailItem {
  source: string
  summary: string
  changes: { field: string; from: string | null; to: string | null }[]
  by: string | null
  at: string
}

/**
 * Email one newly filed D-7 change. Never throws. Quiet when the type is off
 * or has no To address (not logged — that is the default state, and logging it
 * on every amendment would bury the real sends).
 */
export async function sendD7AlertMail(
  ref: string,
  item: D7MailItem,
  otherOpen: { summary: string; source: string; at: string }[] = [],
): Promise<AlertSendResult> {
  try {
    const type = (await getAlertMailSettings()).types.find(t => t.id === D7_TYPE_ID)
    if (!type || !type.enabled) return { status: 'skipped', reason: 'D-7 alert mail is off', to: [], cc: [] }
    if (!type.to.length) return { status: 'skipped', reason: 'No To address set', to: [], cc: [] }

    const b = await loadBooking(ref)
    if (!b) return skip(type, ref, 'auto', 'Booking not found')
    if (!countryPasses(type.countries, b.operationCountry)) return skip(type, b.bookingRef, 'auto', `Country ${b.operationCountry ?? '—'} not selected`)
    const countdown = countdownFor(b)
    if (!tierPasses(countdown.tier, type.minTier)) return skip(type, b.bookingRef, 'auto', `D-${countdown.daysToArrival} is outside the ${type.minTier} window`)
    if (type.skipTestBookings && await isTestBookingForGuestMessages(b.bookingRef)) {
      return skip(type, b.bookingRef, 'auto', 'Test booking')
    }

    const { to, cc } = await recipients(type, b.fileHandler)
    const severity: AlertSeverity = countdown.tier === 'CRITICAL' ? 'critical' : countdown.tier === 'URGENT' ? 'high' : 'normal'
    const content: AlertMailContent = {
      type, severity,
      title: item.summary,
      message: null,
      booking: toCard(b),
      countdown,
      changes: item.changes,
      source: item.source,
      by: item.by,
      at: item.at,
      otherOpen,
      appUrl: APP_URL,
    }
    return deliver(type, content, to, cc, { trigger: 'auto', by: item.by, note: item.summary.slice(0, 200) })
  } catch (err) {
    console.warn('[alert-mail] D-7 mail failed (non-fatal):', err instanceof Error ? err.message : err)
    return { status: 'error', reason: err instanceof Error ? err.message : String(err), to: [], cc: [] }
  }
}

// ── Reconfirmation: human needed (automatic) ────────────────────────────────

/**
 * The guest did not reply YES to the WhatsApp reconfirmation (lib/reconfirmation
 * engine). Goes to the type's To list; with no To set, to the booking's file
 * handler. Never throws.
 */
export async function sendReconfirmHumanMail(
  ref: string,
  input: { title: string; message: string | null; by: string | null },
): Promise<AlertSendResult> {
  try {
    const type = (await getAlertMailSettings()).types.find(t => t.id === RECONFIRM_HUMAN_TYPE_ID)
    if (!type || !type.enabled) return { status: 'skipped', reason: 'Reconfirmation alert mail is off', to: [], cc: [] }
    const b = await loadBooking(ref)
    if (!b) return skip(type, ref, 'auto', 'Booking not found')
    if (!countryPasses(type.countries, b.operationCountry)) return skip(type, b.bookingRef, 'auto', `Country ${b.operationCountry ?? '—'} not selected`)
    if (type.skipTestBookings && await isTestBookingForGuestMessages(b.bookingRef)) return skip(type, b.bookingRef, 'auto', 'Test booking')

    let { to, cc } = await recipients(type, b.fileHandler)
    if (!to.length && cc.length) { to = [cc[0]]; cc = cc.slice(1) }
    if (!to.length) return skip(type, b.bookingRef, 'auto', 'No To address and no file handler email — add one in Settings → Alert Auto Mail')
    const countdown = countdownFor(b)
    const content: AlertMailContent = {
      type,
      severity: countdown.tier === 'CRITICAL' ? 'critical' : type.severity,
      title: input.title,
      message: input.message,
      booking: toCard(b),
      countdown,
      changes: [],
      source: 'Reconfirmation desk',
      by: input.by,
      at: new Date().toISOString(),
      appUrl: APP_URL,
    }
    return deliver(type, content, to, cc, { trigger: 'auto', by: input.by, note: input.title.slice(0, 200) })
  } catch (err) {
    console.warn('[alert-mail] reconfirm human mail failed (non-fatal):', err instanceof Error ? err.message : err)
    return { status: 'error', reason: err instanceof Error ? err.message : String(err), to: [], cc: [] }
  }
}

// ── Amended after agenda confirm (automatic) ────────────────────────────────

/**
 * A NEW "amended after agenda confirmation" alert (lib/agenda-amendment-alert.ts)
 * → the team. Goes to the type's To list; with no To set, to the booking's file
 * handler. `exclude` drops addresses that already got the personal "please
 * review" mail (the confirming TE user). Never throws.
 */
export async function sendAgendaAmendedMail(
  ref: string,
  item: D7MailItem & { confirmedBy: string | null },
  opts: { exclude?: string[]; otherOpen?: { summary: string; source: string; at: string }[] } = {},
): Promise<AlertSendResult> {
  try {
    const type = (await getAlertMailSettings()).types.find(t => t.id === AGENDA_AMENDED_TYPE_ID)
    if (!type || !type.enabled) return { status: 'skipped', reason: 'Amended-after-confirm mail is off', to: [], cc: [] }
    const b = await loadBooking(ref)
    if (!b) return skip(type, ref, 'auto', 'Booking not found')
    if (!countryPasses(type.countries, b.operationCountry)) return skip(type, b.bookingRef, 'auto', `Country ${b.operationCountry ?? '—'} not selected`)
    if (type.skipTestBookings && await isTestBookingForGuestMessages(b.bookingRef)) return skip(type, b.bookingRef, 'auto', 'Test booking')

    const exclude = new Set((opts.exclude ?? []).map(e => e.trim().toLowerCase()))
    let { to, cc } = await recipients(type, b.fileHandler)
    to = to.filter(a => !exclude.has(a))
    cc = cc.filter(a => !exclude.has(a))
    if (!to.length && cc.length) { to = [cc[0]]; cc = cc.slice(1) }
    if (!to.length) {
      return skip(type, b.bookingRef, 'auto', exclude.size
        ? 'Only the confirming user to tell — they got the personal review mail'
        : 'No To address and no file handler email — add one in Settings → Alert Auto Mail')
    }
    const countdown = countdownFor(b)
    const content: AlertMailContent = {
      type,
      severity: countdown.tier === 'CRITICAL' ? 'critical' : type.severity,
      title: item.summary,
      message: `The agenda was confirmed and locked by ${item.confirmedBy ?? 'Travel Experience'}. The booking changed afterwards and the agenda was NOT updated automatically. Acknowledge it on OPS, then update the booking / agenda as needed.`,
      booking: toCard(b),
      countdown: countdown.daysToArrival <= 30 ? countdown : null,
      changes: item.changes,
      source: item.source,
      by: item.by,
      at: item.at,
      otherOpen: opts.otherOpen ?? [],
      appUrl: APP_URL,
    }
    return deliver(type, content, to, cc, { trigger: 'auto', by: item.by, note: item.summary.slice(0, 200) })
  } catch (err) {
    console.warn('[alert-mail] agenda-amended mail failed (non-fatal):', err instanceof Error ? err.message : err)
    return { status: 'error', reason: err instanceof Error ? err.message : String(err), to: [], cc: [] }
  }
}

// ── Custom issue (raised by staff) ──────────────────────────────────────────

export interface RaiseIssueInput {
  typeId: string
  bookingRef: string
  title: string
  message: string | null
  severity: AlertSeverity | null
  by: string | null
  /** Extra addresses picked in the raise dialog for this one mail. */
  extraCc?: string[]
}

/** Loud on bad input (the caller is a person waiting for the answer). */
export async function raiseIssueMail(input: RaiseIssueInput): Promise<AlertSendResult> {
  const type = (await getAlertMailSettings()).types.find(t => t.id === input.typeId)
  if (!type || type.trigger !== 'manual') throw new Error('Unknown issue type')
  if (!type.enabled) throw new Error(`"${type.name}" is switched off in Settings → Alert Auto Mail`)
  if (!type.to.length) throw new Error(`"${type.name}" has no To address yet — ask an admin to add one in Settings → Alert Auto Mail`)
  const b = await loadBooking(input.bookingRef.trim())
  if (!b) throw new Error(`Booking ${input.bookingRef} not found`)

  const { to, cc } = await recipients(type, b.fileHandler)
  for (const e of input.extraCc ?? []) if (!to.includes(e) && !cc.includes(e)) cc.push(e)
  const countdown = countdownFor(b)
  const content: AlertMailContent = {
    type,
    severity: input.severity ?? type.severity,
    title: input.title,
    message: input.message,
    booking: toCard(b),
    countdown: countdown.daysToArrival <= 14 && dayKey(b.departureDate) >= dateInTz(new Date(), DEFAULT_REPORT_TZ) ? countdown : null,
    changes: [],
    source: 'Raised by staff',
    by: input.by,
    at: new Date().toISOString(),
    appUrl: APP_URL,
  }
  return deliver(type, content, to, cc, { trigger: 'manual', by: input.by, note: input.title.slice(0, 200) })
}

// ── Test + preview ──────────────────────────────────────────────────────────

function sampleContent(type: AlertMailType, test: boolean): AlertMailContent {
  const arrival = new Date(Date.now() + 2 * DAY_MS)
  const departure = new Date(Date.now() + 8 * DAY_MS)
  const d7 = type.trigger === 'd7_amendment' || type.trigger === 'agenda_amended'
  return {
    type,
    severity: d7 ? 'high' : type.severity,
    title: d7 ? 'Arrival date changed by Apple System' : `Sample — ${type.name}`,
    message: d7 ? null : (type.description || 'What happened, what is needed and by when — written by the staff member raising it.'),
    booking: {
      ref: 'VN00000', leadName: 'Sample Guest', agent: 'Sample Travel Agent', fileHandler: 'File Handler',
      country: 'VIETNAM', status: 'CLIENT_CONFIRMED', arrival: arrival.toISOString(), departure: departure.toISOString(),
      paxAdults: 2, paxChildren: 1,
    },
    countdown: { daysToArrival: 2, onTour: false, tier: 'URGENT' },
    changes: d7 ? [
      { field: 'Arrival date', from: new Date(Date.now() + 4 * DAY_MS).toISOString().slice(0, 10), to: arrival.toISOString().slice(0, 10) },
      { field: 'Pax', from: '2 adults', to: '2 adults · 1 child' },
    ] : [],
    source: d7 ? 'Apple System update' : 'Raised by staff',
    by: d7 ? null : 'Staff member',
    at: new Date().toISOString(),
    otherOpen: d7 ? [{ summary: 'Hotel changed in Da Nang', source: 'Booking edit', at: new Date(Date.now() - 3_600_000).toISOString() }] : [],
    test,
    appUrl: APP_URL,
  }
}

export async function previewAlertMail(typeId: string): Promise<{ subject: string; html: string } | null> {
  const type = (await getAlertMailSettings()).types.find(t => t.id === typeId)
  if (!type) return null
  const c = sampleContent(type, true)
  return { subject: alertMailSubject(c), html: renderAlertMail(c) }
}

export async function sendAlertTest(typeId: string, to: string[], by: string | null): Promise<AlertSendResult> {
  const type = (await getAlertMailSettings()).types.find(t => t.id === typeId)
  if (!type) throw new Error('Unknown issue type')
  if (!to.length) throw new Error('Enter an email address for the test')
  return deliver(type, sampleContent(type, true), to, [], { trigger: 'test', by, note: 'Test send' })
}
