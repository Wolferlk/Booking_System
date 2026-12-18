/**
 * Customer WhatsApp automation:
 *  1. Daily trip briefing to guests mid-trip, at a configurable time (default
 *     18:00 in the guest's country) with an optional per-booking override.
 *     A time before noon sends that day's plan; noon or later sends tomorrow's.
 *  2. Departure-day feedback-form invite (link to the public /feedback/[ref] page),
 *     at the feedback time (default 15:00) in the guest's country
 *
 * Both are triggered from cron routes (/api/cron/customer-daily-briefing,
 * /api/cron/customer-feedback-request) for GCP/Vercel schedulers, plus the
 * in-process scheduler fallback in cron-scheduler.ts.
 */
import { prisma } from '@/lib/prisma'
import {
  sendWhatsAppText,
  sendWhatsAppMedia,
  normalisePhone,
  formatCustomerDailyBriefingMessage,
  formatFeedbackRequestMessage,
  briefingDayLabel,
  isWithin24hWindow,
} from '@/lib/whatsapp'
import { sendGuestMessageTemplate, GuestTemplateUnavailableError } from '@/lib/guest-message-template'
import type { OperationCountry, Prisma } from '@prisma/client'
import { SETTING_SUPER_PARTNERS, parseSuperPartners, isSuperPartner } from '@/lib/super-partners'
import { engagedB2cRefs } from '@/lib/b2c-guest-engage'
import { B2C_AGENT_NAME } from '@/lib/booking-source'
import { listVersionLinks } from '@/lib/b2c-version-links'
import { getCustomerBranding } from '@/lib/customer-branding-server'
import { shouldHideBrand, type BrandAudience } from '@/lib/customer-branding'
import { resolveVendorPhones } from '@/lib/vn-vendor-sync/registry'
import { guestAutoOffRefs, isGuestAutoOff } from '@/lib/guest-auto-switches'
import { logBookingEventOnce } from '@/lib/booking-logs'
import { testBookingRefs, isTestBookingForGuestMessages, TEST_BOOKING_GUEST_SKIP } from '@/lib/test-bookings'
import { sentViaTempWhatsApp } from '@/lib/temp-wa/dedupe'
import { contactCandidateOr, messageTargetsFor } from '@/lib/guest-route'
import { emailGuestCopy, guestEmailDue, emailMutedFilter, emailCandidateOr } from '@/lib/guest-email-automation'
import { isGuestFreeDay, resolveIsLeisure } from '@/lib/leisure-day'
import { dailyPlanHeld, GATE_HELD_REASON } from '@/lib/agenda-gate'

// Same fixed-offset convention as /api/cron/driver-notify (UTC+7 Vietnam default)
const TZ_OFFSET_HOURS = Number(process.env.CUSTOMER_MSG_TZ_OFFSET_HOURS ?? '7')
const TZ_OFFSET_MS = TZ_OFFSET_HOURS * 60 * 60 * 1000

export const SETTING_DAILY_BRIEFING = 'auto_whatsapp_daily_briefing_enabled'
export const SETTING_FEEDBACK_REQUEST = 'auto_whatsapp_feedback_request_enabled'

/** Global default send time for the daily briefing, "HH:MM" in the guest's country. */
export const SETTING_DAILY_BRIEFING_TIME = 'auto_whatsapp_daily_briefing_time'
/** Departure-day feedback invite send time, "HH:MM" in the guest's country (default 15:00). */
export const SETTING_FEEDBACK_REQUEST_TIME = 'auto_whatsapp_feedback_request_time'
export const DEFAULT_FEEDBACK_REQUEST_TIME = '15:00'
/** Per-booking override: key = prefix + bookingRef, value = "HH:MM" or "OFF". */
export const SETTING_BRIEFING_TIME_PREFIX = 'daily_briefing_time:'

export const TAG_DAILY_BRIEFING = '[DAILY-BRIEFING]'
/**
 * Test copies of a daily plan sent to a staff number (MC Report → Test send).
 * Deliberately NOT prefixed with TAG_DAILY_BRIEFING: `alreadySentForDay` must
 * never mistake a test copy for the guest's real plan and skip the guest.
 */
export const TAG_DAILY_BRIEFING_TEST = '[DAILY-BRIEFING-TEST]'
export const TAG_FEEDBACK_REQUEST = '[FEEDBACK-REQUEST]'

export interface AutomationRunResult {
  sent: number
  skipped: number
  errors: string[]
}

function localDateStr(daysAhead = 0): string {
  const localMs = Date.now() + TZ_OFFSET_MS + daysAhead * 24 * 60 * 60 * 1000
  return new Date(localMs).toISOString().slice(0, 10)
}

function dayBounds(dateStr: string): { start: Date; end: Date } {
  return {
    start: new Date(`${dateStr}T00:00:00.000Z`),
    end:   new Date(`${dateStr}T23:59:59.999Z`),
  }
}

/**
 * Bookings whose guests the automations may message. Aahaas B2C orders are
 * imported as DRAFT; the ones put on AI calls by `b2c-guest-engage.ts` (guest's
 * own WhatsApp, not cancelled in the store) count as live too.
 */
export async function liveBookingWhere(opts: { emailCopies?: boolean } = {}): Promise<Prisma.BookingWhereInput> {
  const live: Prisma.BookingWhereInput = { status: { notIn: ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT'] } }
  const engaged = await engagedB2cRefs().catch((err) => {
    console.error('[CustomerWhatsApp] B2C guest list unavailable (non-fatal):', err)
    return [] as string[]
  })
  // A B2C booking replaced by a newer store version is never messaged — the
  // guest gets the plan of the active booking only (b2c-version-links).
  const replaced = await listVersionLinks()
    .then((ls) => ls.filter((l) => l.state === 'superseded').map((l) => l.ref))
    .catch(() => [] as string[])
  const base: Prisma.BookingWhereInput = engaged.length === 0
    ? live
    : { OR: [live, { status: 'DRAFT', agent: B2C_AGENT_NAME, bookingRef: { in: engaged } }] }
  // Staff turned automatic guest messages OFF for these (OTP-confirmed, guest-auto-switches.ts).
  // The guest-message sweeps (emailCopies) keep a muted booking whose Guest email switch is still on.
  const messagesOff = await guestAutoOffRefs('messages').catch(() => [] as string[])
  const muted = opts.emailCopies ? await emailMutedFilter(messagesOff).catch(() => messagesOff) : messagesOff
  // Marked as a test booking (shared Test Bookings register) — never message the guest.
  const tests = await testBookingRefs().then(r => r.refs).catch(() => [] as string[])
  const excluded = [...replaced, ...muted, ...tests]
  return excluded.length ? { AND: [base, { bookingRef: { notIn: excluded } }] } : base
}

async function settingEnabled(key: string): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  // Default ON when the setting row doesn't exist yet
  return row?.value !== 'false'
}

// ─────────────────────────────────────────────────────────────────────────────
// Send-time settings
// ─────────────────────────────────────────────────────────────────────────────

const ENV_DEFAULT_TIME =
  `${String(Number(process.env.CUSTOMER_MSG_SEND_HOUR ?? '18')).padStart(2, '0')}:` +
  `${String(Number(process.env.CUSTOMER_MSG_SEND_MINUTE ?? '0')).padStart(2, '0')}`

/** "HH:MM" (24h) → normalised "HH:MM", or null if it isn't a valid time. */
export function normaliseBriefingTime(v: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((v ?? '').trim())
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

/** A send time before noon briefs that same day; noon or later briefs tomorrow. */
export function briefingTargetsSameDay(time: string): boolean {
  return timeToMinutes(time) < 12 * 60
}

export async function getDefaultBriefingTime(): Promise<string> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_DAILY_BRIEFING_TIME } })
  return normaliseBriefingTime(row?.value) ?? ENV_DEFAULT_TIME
}

/** Departure-day feedback invite time, guest's local time. Independent of the briefing time. */
export async function getFeedbackRequestTime(): Promise<string> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_FEEDBACK_REQUEST_TIME } })
  return normaliseBriefingTime(row?.value) ?? DEFAULT_FEEDBACK_REQUEST_TIME
}

/** The booking's own override: "HH:MM", "OFF" (no auto-send), or null (use the default). */
export async function getBookingBriefingTime(bookingRef: string): Promise<string | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_BRIEFING_TIME_PREFIX + bookingRef } })
  if (!row) return null
  return row.value === 'OFF' ? 'OFF' : normaliseBriefingTime(row.value)
}

/** Set ("HH:MM" / "OFF") or clear (null) a booking's send-time override. */
export async function setBookingBriefingTime(bookingRef: string, value: string | null): Promise<void> {
  const key = SETTING_BRIEFING_TIME_PREFIX + bookingRef
  if (value === null) {
    await prisma.systemSetting.deleteMany({ where: { key } })
    return
  }
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

/** Agents whose guests get the AppleHolidays-branded daily plan (defaults to MMT / MakeMyTrip). */
export async function getSuperPartners(): Promise<string[]> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_SUPER_PARTNERS } })
  return parseSuperPartners(row?.value)
}

/** The guest's timezone — the send time means local time where the trip is. */
export function briefingTimezone(country: OperationCountry | string | null | undefined, bookingRef: string): string {
  const c = country ?? ''
  const ref = bookingRef.toUpperCase()
  if (c === 'SRILANKA' || ref.startsWith('IS')) return 'Asia/Colombo'
  if (c === 'SINGAPORE' || c === 'MALAYSIA' || c === 'SINGAPORE_MALAYSIA' ||
      ref.startsWith('SG') || ref.startsWith('MY')) return 'Asia/Singapore'
  return process.env.CUSTOMER_MSG_TZ || 'Asia/Ho_Chi_Minh'
}

/** Current local date (YYYY-MM-DD) and minutes-past-midnight in a timezone. */
export function nowInTz(tz: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date())
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '00'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
  }
}

export function addDays(dateStr: string, n: number): string {
  return new Date(Date.parse(`${dateStr}T00:00:00.000Z`) + n * 86400000).toISOString().slice(0, 10)
}

/**
 * True if a briefing for this trip day already went out. Keyed on the day the
 * briefing is *about* (its body carries the long date), not the day it was sent,
 * so moving a booking between an evening and a morning time never double-sends.
 */
async function alreadySentForDay(bookingRef: string, targetDateStr: string): Promise<boolean> {
  const existing = await prisma.whatsAppMessage.findFirst({
    where: {
      bookingRef,
      direction: 'outbound',
      senderName: { startsWith: TAG_DAILY_BRIEFING },
      createdAt: { gte: new Date(Date.now() - 4 * 86400000) },
      body: { contains: briefingDayLabel(`${targetDateStr}T00:00:00.000Z`) },
    },
    select: { id: true },
  })
  if (existing) return true
  // The desk may have posted it into the guest's own WhatsApp group by hand
  // (Temp WhatsApp). Fail-open: any problem there answers false, as before.
  return sentViaTempWhatsApp(bookingRef, 'daily', targetDateStr)
}


// The link tokens live in `feedback-link.ts` so the printed QR card can derive
// the same URL without importing this module. Re-exported here because callers
// have always found them at this address.
export { feedbackLinkToken, verifyFeedbackLinkToken } from './feedback-link'
import { feedbackLinkToken } from './feedback-link'
import { guestDriver } from '@/lib/guest-driver'

/**
 * Free-form text only reaches a guest inside their 24h window; outside it Meta
 * answers 200 and drops it. There the guest-message template carries the text
 * instead (lines joined with " · ", long plans split into parts). Until that
 * template is approved this is exactly the old free-form send.
 *
 * A later template part failing leaves the rest queued as `pending`, which the
 * guest's next reply flushes (flushPendingConfirmations).
 */
export async function deliverToGuest(p: {
  phone: string
  text: string
  guestName: string | null
  bookingRef: string
  tag: string
  /** Settings → Customer Branding; an ordinary guest unless said otherwise. */
  audience?: BrandAudience
}): Promise<{ ok: boolean; waMessageId: string | null; reason?: string; unconfirmed?: boolean }> {
  const windowOpen = await isWithin24hWindow(p.phone)
  if (!windowOpen) {
    try {
      const sent = await sendGuestMessageTemplate({
        to: p.phone, guestName: p.guestName ?? 'Guest', bookingRef: p.bookingRef, text: p.text, audience: p.audience,
      })
      if (sent.unsent) {
        await prisma.whatsAppMessage.create({
          data: {
            bookingRef: p.bookingRef, phone: sent.phone, direction: 'outbound',
            body: sent.unsent, status: 'pending', senderName: p.tag,
          },
        })
      }
      return { ok: true, waMessageId: sent.sent[0]?.waMessageId ?? null }
    } catch (err) {
      if (!(err instanceof GuestTemplateUnavailableError)) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[CustomerWhatsApp] template send failed for ${p.bookingRef}:`, msg)
        return { ok: false, waMessageId: null, reason: `WhatsApp template send failed: ${msg.slice(0, 200)}` }
      }
      // Not approved yet — fall through to the free-form send, as before.
    }
  }
  const ok = await sendWhatsAppText(p.phone, p.text, p.guestName ?? undefined, { audience: p.audience })
  // Plain text outside the window is accepted by Meta and then dropped, so a
  // "sent" here proves nothing — callers can tell the desk that.
  return ok ? { ok, waMessageId: null, unconfirmed: !windowOpen } : { ok, waMessageId: null, reason: 'WhatsApp send failed' }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Daily briefing — tomorrow's itinerary to every guest mid-trip
// ─────────────────────────────────────────────────────────────────────────────

export interface SingleSendResult {
  ok: boolean
  reason?: string   // why it was skipped or failed (null when ok)
  message?: string  // the message body that was sent (for previews/logs)
  unconfirmed?: boolean  // went as plain text outside the 24h window, so Meta may drop it
  attachments?: number   // ticket/voucher files that follow the text (dry runs only)
}

/**
 * Send the "your plan for <date>" briefing to one booking's guest.
 * Shared by the daily cron (targetDate = tomorrow) and the manual per-booking
 * "send day N" button (targetDate = the chosen trip day).
 *
 * opts.force     — bypass the once-per-day dedupe (manual resend)
 * opts.allowEmpty — still send even if that day has nothing scheduled
 * opts.dryRun    — build and return the message without sending or logging it
 * opts.to        — send to this number instead of the booking's own contact
 * opts.test      — a staff test copy: needs `to`, logged under TAG_DAILY_BRIEFING_TEST
 *                  (so the guest's real send is never deduped away) and kept out of
 *                  the Booking Logs. The text is identical to the guest's;
 *                  `test.attachments: false` skips the ticket files.
 */
export interface DailyBriefingOpts {
  force?: boolean
  allowEmpty?: boolean
  dryRun?: boolean
  to?: string
  test?: { attachments?: boolean }
}

async function sendDailyBriefingForBookingInner(
  bookingRef: string,
  targetDateStr: string,
  opts: DailyBriefingOpts = {},
): Promise<SingleSendResult> {
  if (opts.test && !opts.dryRun && !(opts.to && normalisePhone(opts.to))) {
    return { ok: false, reason: 'A test send needs a test number' }
  }
  const b = await prisma.booking.findUnique({
    where: { bookingRef },
    include: {
      passengers: { where: { isLead: true }, take: 1 },
      flights: { orderBy: { depTime: 'asc' } },
      accommodations: { orderBy: { checkIn: 'asc' } },
      tickets: true,
      tourAgenda: {
        include: {
          items: {
            orderBy: [{ meetingTime: 'asc' }, { sortOrder: 'asc' }],
            include: { assignment: { include: { driver: true, guide: true, tourVendor: true } } },
          },
        },
      },
    },
  })
  if (!b) return { ok: false, reason: 'Booking not found' }

  // Guest email (on whenever an email is on file; Settings kill-switch): an automatic send also emails
  // the plan to the guest. Null when not due — then everything below is as before.
  const automaticSend = !opts.force && !opts.dryRun && !opts.test && !opts.to
  // Settings → "Guest contact only after agenda confirmed": an automatic plan
  // waits for TE's seal. Manual / test / preview sends are the desk's own call.
  const held = automaticSend ? await dailyPlanHeld(bookingRef, b.arrivalDate) : { whatsapp: false, email: false }

  const emailKey = `daily:${targetDateStr}`
  const emailTo = (automaticSend && !held.email)
    ? await guestEmailDue(bookingRef, emailKey).catch(() => null)
    : null

  // Automatic sends respect the booking's "auto messages OFF"; a manual
  // (forced) send from the panel is still the desk's own decision.
  // A held WhatsApp counts as "off" below, so only the email copy (if due) goes.
  const waOff = held.whatsapp || (!opts.force && !opts.dryRun && await isGuestAutoOff(bookingRef, 'messages'))
  if (held.whatsapp && !emailTo) {
    return { ok: false, reason: GATE_HELD_REASON }
  }
  if (waOff && !emailTo) {
    return { ok: false, reason: 'Automatic messages are turned off for this booking' }
  }

  // Test bookings: no guest plan, automatic or bulk. Only a staff test copy
  // (opts.test, to a staff number) and previews still work.
  if (!opts.test && !opts.dryRun && await isTestBookingForGuestMessages(bookingRef)) {
    return { ok: false, reason: TEST_BOOKING_GUEST_SKIP }
  }

  const waDone = !waOff && !opts.force && await alreadySentForDay(bookingRef, targetDateStr)
  if (waDone && !emailTo) {
    return { ok: false, reason: 'Already sent for this day' }
  }

  const onDay = (d: Date | string) => new Date(d).toISOString().slice(0, 10) === targetDateStr

  const agendaItems = (b.tourAgenda?.items ?? []).filter(i => onDay(i.date))
  const flights     = b.flights.filter(f => onDay(f.date))
  const checkIns    = b.accommodations.filter(a => onDay(a.checkIn))
  const checkOuts   = b.accommodations.filter(a => onDay(a.checkOut))
  const stayingAt   = b.accommodations.find(a =>
    new Date(a.checkIn).toISOString().slice(0, 10) <= targetDateStr &&
    new Date(a.checkOut).toISOString().slice(0, 10) > targetDateStr)
  const isDeparting = onDay(b.departureDate)

  const isArrival = onDay(b.arrivalDate)

  // Group this day's tickets by the agenda item they belong to. Booking-level
  // tickets (no agenda link) fall through and are ignored for per-movement display.
  const dayItemIds = new Set(agendaItems.map(i => i.id))
  const dayTickets = (b.tickets ?? []).filter(t =>
    t.activated && t.agendaItemId && dayItemIds.has(t.agendaItemId))

  // Leisure / own-arrangement rows with no service are not something scheduled
  // (VN43244 12 Dec: a converted transfer kept 08:00 and went out as "Pick-up").
  // A row with a ticket or a driver on it is a real service whatever its flag.
  const freeDayIds = new Set(agendaItems.filter(i =>
    isGuestFreeDay(i) &&
    !dayTickets.some(t => t.agendaItemId === i.id) &&
    !(i.assignment?.driverName?.trim() || i.assignment?.driver?.name?.trim()),
  ).map(i => i.id))

  // Leisure / Hotel Only = "no driver from us". With nobody of ours on the row
  // (no driver, guide, vendor or ticket) it is arranged elsewhere — VN43244
  // 10/11/14 Dec were MakeMyTrip's own supplier, yet the plan said
  // "Pick-up 07:00 · Private transfer" and the guest waited for our car.
  // Still listed (the guest has that service), never as our pick-up.
  const notArrangedIds = new Set(agendaItems.filter(i => {
    if (freeDayIds.has(i.id)) return false
    if (!(i.isHotelOnly === true || resolveIsLeisure(i))) return false
    if (dayTickets.some(t => t.agendaItemId === i.id)) return false
    const a = i.assignment
    return !(a && (
      a.driverName?.trim() || a.driver?.name?.trim() || a.driverPhone?.trim() ||
      a.guideName?.trim() || a.guide?.name?.trim() || a.guidePhone?.trim() ||
      a.tourVendorName?.trim() || a.tourVendor?.name?.trim() || a.tourVendorPhone?.trim()))
  }).map(i => i.id))

  const hasContent = agendaItems.some(i => !freeDayIds.has(i.id)) || flights.length > 0 ||
    checkIns.length > 0 || checkOuts.length > 0 || isDeparting
  if (!hasContent && !opts.allowEmpty) {
    return { ok: false, reason: 'Nothing scheduled for this day' }
  }

  const ticketLabel = (t: (typeof dayTickets)[number]) =>
    t.category?.trim() || t.type || 'Ticket'

  // The Excel gives Vietnam movements a vendor NAME only; the Vendor Register holds the number.
  const vendorPhones = b.operationCountry === 'VIETNAM'
    ? await resolveVendorPhones(agendaItems
        .filter(i => !contactPhone(i.assignment?.tourVendorPhone, i.assignment?.tourVendor?.whatsappPhone, i.assignment?.tourVendor?.phone))
        .map(i => i.assignment?.tourVendorName ?? i.assignment?.tourVendor?.name))
        .catch(() => new Map<string, string>())
    : new Map<string, string>()

  const movements = agendaItems.map(item => ({
    location:     item.location,
    fromPoint:    item.fromPoint,
    toPoint:      item.toPoint,
    meetingTime:  item.meetingTime,
    timeFrom:     item.timeFrom,
    timeTo:       item.timeTo,
    mealPlan:     item.mealPlan,
    serviceType:  item.serviceType,
    // Guests see a sheet-style "Vendor - manager: +84… / +84…" driver as its numbers only.
    driverName:   guestDriver(item.assignment?.driverName ?? item.assignment?.driver?.name ?? null, item.assignment?.driverPhone ?? item.assignment?.driver?.phone ?? null).name,
    driverPhone:  guestDriver(item.assignment?.driverName ?? item.assignment?.driver?.name ?? null, item.assignment?.driverPhone ?? item.assignment?.driver?.phone ?? null).phone,
    vehicleType:  item.assignment?.vehicleType ?? null,
    vehiclePlate: item.assignment?.vehiclePlate ?? null,
    guideName:    item.assignment?.guideName ?? item.assignment?.guide?.name ?? null,
    guidePhone:   contactPhone(item.assignment?.guidePhone,
                    item.assignment?.guide?.whatsappPhone, item.assignment?.guide?.phone),
    tourVendorName:  item.assignment?.tourVendorName ?? item.assignment?.tourVendor?.name ?? null,
    tourVendorPhone: contactPhone(item.assignment?.tourVendorPhone,
                    item.assignment?.tourVendor?.whatsappPhone, item.assignment?.tourVendor?.phone,
                    vendorPhones.get((item.assignment?.tourVendorName ?? item.assignment?.tourVendor?.name ?? '').trim())),
    tickets: dayTickets
      .filter(t => t.agendaItemId === item.id)
      .map(t => ({
        label:     ticketLabel(t),
        reference: t.reference ?? null,
        supplier:  t.supplier ?? null,
        confirmed: t.status === 'PURCHASED' || t.status === 'PAID',
        hasImage:  Boolean(t.fileUrl),
      })),
    freeDay: freeDayIds.has(item.id),
    notArranged: notArrangedIds.has(item.id),
  }))

  // Ticket/voucher files to send as media right after the text. fileUrl is a
  // relative /api/uploads/... path served publicly, so Meta can fetch it by link.
  const appUrl = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? '').replace(/\/$/, '')
  const skipFiles = opts.test?.attachments === false
  const attachments = appUrl && !skipFiles
    ? dayTickets
        .filter(t => t.fileUrl)
        .map(t => ({
          url:     t.fileUrl!.startsWith('http') ? t.fileUrl! : `${appUrl}${t.fileUrl}`,
          kind:    (t.fileType === 'image' ? 'image' : 'document') as 'image' | 'document',
          caption: `🎫 ${ticketLabel(t)}${t.reference ? ` · Ref ${t.reference}` : ''} — ${b.bookingRef}`,
          filename: t.fileName ?? `${ticketLabel(t)}.${t.fileType === 'image' ? 'jpg' : 'pdf'}`,
        }))
        .filter(a => /^https:\/\//i.test(a.url))
    : []

  // A Super Partner's guests get the branded plan — unless Settings →
  // Customer Branding has the name off for WhatsApp and no exception for them.
  const superPartner = isSuperPartner(b.agent, await getSuperPartners())
  const brandAudience: BrandAudience = superPartner ? 'superPartnerGuest' : 'guest'
  const branded = superPartner && !shouldHideBrand(await getCustomerBranding(), 'whatsapp', brandAudience)

  const msg = formatCustomerDailyBriefingMessage({
    bookingRef:  b.bookingRef,
    leadName:    b.passengers[0]?.name ?? null,
    leadPhone:   b.contactWhatsapp || b.contactPhone || null,
    date:        new Date(`${targetDateStr}T00:00:00.000Z`),
    isArrival,
    isDeparting,
    paxAdults:   b.paxAdults,
    paxChildren: b.paxChildren,
    paxInfants:  b.paxInfants,
    stayingAtHotel: stayingAt ? `${stayingAt.hotel} (${stayingAt.city})` : null,
    checkIns:  checkIns.map(a => ({ hotel: a.hotel, city: a.city })),
    checkOuts: checkOuts.map(a => ({ hotel: a.hotel, city: a.city })),
    flights: flights.map(f => ({
      flightNo: f.flightNo, fromApt: f.fromApt, toApt: f.toApt,
      depTime: f.depTime, arrTime: f.arrTime, airline: f.airline,
    })),
    movements,
    attachmentCount: attachments.length,
    branded,
  })

  if (opts.dryRun) return { ok: true, message: msg, attachments: attachments.length }

  // The email copy goes first and on its own: the guest may have no WhatsApp,
  // or WhatsApp may be muted / already sent for this day.
  let emailed = false
  if (emailTo) {
    const e = await emailGuestCopy({
      bookingRef: b.bookingRef, itemKey: emailKey, to: emailTo, audience: brandAudience,
      label: `Daily trip plan for ${targetDateStr}`,
      subject: `Your trip plan for ${briefingDayLabel(`${targetDateStr}T00:00:00.000Z`)} — ${b.bookingRef}`,
      text: msg,
      links: attachments.map(a => ({ label: a.caption, url: a.url })),
    })
    emailed = e.ok
  }
  if (waOff) {
    return emailed ? { ok: true, message: msg } : { ok: false, reason: 'Automatic messages are turned off for this booking' }
  }
  if (waDone) {
    return emailed ? { ok: true, message: msg } : { ok: false, reason: 'Already sent for this day' }
  }

  // Agent Contact card: the guest, the agent, or both get the plan.
  const phones = (opts.test || opts.to)
    ? [opts.to!]
    : (await messageTargetsFor(b.bookingRef, b)).map(t => t.phone)
  const targets = phones.filter(p => p && normalisePhone(p))
  if (!targets.length) {
    return emailed ? { ok: true, message: msg } : { ok: false, reason: 'No WhatsApp/phone contact on this booking' }
  }

  // A test copy is word-for-word the guest's message — only the log tag differs.
  const body = msg

  const guestName = b.passengers[0]?.name ?? 'Guest'
  const tag = `${opts.test ? TAG_DAILY_BRIEFING_TEST : TAG_DAILY_BRIEFING} ${guestName}`
  let anyOk = false
  let unconfirmed = false
  const failures: string[] = []
  for (const phone of targets) {
    const sent = await deliverToGuest({
      phone, text: body, guestName: b.passengers[0]?.name ?? null, bookingRef: b.bookingRef, tag, audience: brandAudience,
    })
    if (!sent.ok) { failures.push(sent.reason ?? 'send failed'); continue }
    anyOk = true
    if (sent.unconfirmed) unconfirmed = true

    // Logged as the plan itself (not the template wording) — alreadySentForDay
    // and the booking's customer panel both read this body. Test copies carry
    // their own tag, so neither of those ever counts them.
    await prisma.whatsAppMessage.create({
      data: {
        bookingRef:  b.bookingRef,
        phone:       normalisePhone(phone),
        direction:   'outbound',
        body,
        waMessageId: sent.waMessageId,
        status:      'sent',
        senderName:  tag,
      },
    })

    // Best-effort: send each ticket/voucher file as a photo/document. A media
    // failure never fails the briefing — the text (with ticket refs) is already out.
    for (const att of attachments) {
      try {
        await sendWhatsAppMedia(phone, att.url, att.kind, {
          caption:  att.caption,
          filename: att.filename,
          audience: brandAudience,
        })
      } catch (err) {
        console.error(`[CustomerBriefing] media send failed for ${b.bookingRef}:`, err)
      }
    }
  }
  if (!anyOk) return emailed ? { ok: true, message: body } : { ok: false, reason: failures.join('; '), message: body }

  return { ok: true, message: msg, unconfirmed, attachments: attachments.length }
}

/** First real phone number among the candidates ("—" and blanks are placeholders). */
export function contactPhone(...candidates: (string | null | undefined)[]): string | null {
  for (const c of candidates) {
    const v = c?.trim()
    if (v && /\d/.test(v)) return v
  }
  return null
}

/** "Run now" — sends tomorrow's plan to every guest mid-trip, ignoring send times. */
export async function runCustomerDailyBriefing(): Promise<AutomationRunResult> {
  const result: AutomationRunResult = { sent: 0, skipped: 0, errors: [] }

  if (!(await settingEnabled(SETTING_DAILY_BRIEFING))) {
    console.log('[CustomerBriefing] Disabled via settings')
    return result
  }

  const tomorrowStr = localDateStr(1)
  const { start: dayStart, end: dayEnd } = dayBounds(tomorrowStr)

  console.log(`[CustomerBriefing] Running for tomorrow = ${tomorrowStr}`)

  // Bookings whose trip covers tomorrow, with a reachable WhatsApp/phone contact
  const candidates = await prisma.booking.findMany({
    where: {
      AND: [await liveBookingWhere({ emailCopies: true })],
      arrivalDate:   { lte: dayEnd },
      departureDate: { gte: dayStart },
      OR: [...await contactCandidateOr(), ...await emailCandidateOr()],
    },
    select: { bookingRef: true },
  })

  console.log(`[CustomerBriefing] ${candidates.length} active bookings with contact info`)

  for (const { bookingRef } of candidates) {
    try {
      const r = await sendDailyBriefingForBooking(bookingRef, tomorrowStr)
      if (r.ok) { result.sent++; console.log(`[CustomerBriefing] ✅ ${bookingRef}`) }
      else result.skipped++
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      result.errors.push(`${bookingRef}: ${msg}`)
      console.error(`[CustomerBriefing] ❌ ${bookingRef}:`, msg)
    }
  }

  console.log(`[CustomerBriefing] Done — sent: ${result.sent}, skipped: ${result.skipped}, errors: ${result.errors.length}`)
  return result
}

// Bookings already looked at for a trip day and found to have nothing to send
// (empty day, no number, send failure). Lets the 5-minute sweep skip them for
// the rest of this process instead of reloading the whole booking every tick.
const settledThisProcess = new Set<string>()
/** `${ref}|${day}` held by the agenda gate → when to look again. */
const gateHeldRetryAt = new Map<string, number>()

/**
 * The scheduled sweep — call every few minutes. Each booking is briefed once its
 * own send time (override, else the global default) has passed in the guest's
 * timezone, for today's plan (morning time) or tomorrow's (afternoon/evening).
 */
export async function runDueCustomerDailyBriefings(): Promise<AutomationRunResult> {
  const result: AutomationRunResult = { sent: 0, skipped: 0, errors: [] }
  if (!(await settingEnabled(SETTING_DAILY_BRIEFING))) return result

  // Plans Meta held back a few hours ago get their one second try.
  await retryHeldBackDailyBriefings().catch(err =>
    console.error('[CustomerBriefing] held-back retry error:', err instanceof Error ? err.message : err))

  const defaultTime = await getDefaultBriefingTime()
  const overrideRows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: SETTING_BRIEFING_TIME_PREFIX } },
  })
  const overrides = new Map(overrideRows.map(r => [r.key.slice(SETTING_BRIEFING_TIME_PREFIX.length), r.value]))

  // Wide enough to cover "today" and "tomorrow" in every guest timezone.
  const utcToday = new Date().toISOString().slice(0, 10)
  const candidates = await prisma.booking.findMany({
    where: {
      AND: [await liveBookingWhere({ emailCopies: true })],
      arrivalDate:   { lte: new Date(`${addDays(utcToday, 2)}T23:59:59.999Z`) },
      departureDate: { gte: new Date(`${addDays(utcToday, -1)}T00:00:00.000Z`) },
      OR: [...await contactCandidateOr(), ...await emailCandidateOr()],
    },
    select: { bookingRef: true, operationCountry: true, arrivalDate: true, departureDate: true },
  })

  const due: { bookingRef: string; target: string }[] = []
  for (const b of candidates) {
    const override = overrides.get(b.bookingRef)
    if (override === 'OFF') continue
    const time = normaliseBriefingTime(override) ?? defaultTime
    const now = nowInTz(briefingTimezone(b.operationCountry, b.bookingRef))
    if (now.minutes < timeToMinutes(time)) continue

    const target = briefingTargetsSameDay(time) ? now.date : addDays(now.date, 1)
    const arr = b.arrivalDate.toISOString().slice(0, 10)
    const dep = b.departureDate.toISOString().slice(0, 10)
    if (target < arr || target > dep) continue
    if (settledThisProcess.has(`${b.bookingRef}|${target}`)) continue
    due.push({ bookingRef: b.bookingRef, target })
  }
  if (due.length === 0) return result

  // One query for everything already sent, instead of one per booking.
  const recent = await prisma.whatsAppMessage.findMany({
    where: {
      bookingRef: { in: due.map(d => d.bookingRef) },
      direction: 'outbound',
      senderName: { startsWith: TAG_DAILY_BRIEFING },
      createdAt: { gte: new Date(Date.now() - 4 * 86400000) },
    },
    select: { bookingRef: true, body: true },
  })

  for (const { bookingRef, target } of due) {
    const memoKey = `${bookingRef}|${target}`
    const label = briefingDayLabel(`${target}T00:00:00.000Z`)
    if (recent.some(m => m.bookingRef === bookingRef && m.body?.includes(label))) {
      settledThisProcess.add(memoKey)
      continue
    }
    const heldUntil = gateHeldRetryAt.get(memoKey)
    if (heldUntil && heldUntil > Date.now()) continue
    try {
      const r = await sendDailyBriefingForBooking(bookingRef, target)
      // Held for an unconfirmed agenda: look again in 30 min, so the plan still
      // goes the same day once TE confirms.
      if (!r.ok && r.reason === GATE_HELD_REASON) { gateHeldRetryAt.set(memoKey, Date.now() + 30 * 60_000); result.skipped++; continue }
      gateHeldRetryAt.delete(memoKey)
      settledThisProcess.add(memoKey)
      if (r.ok) { result.sent++; console.log(`[CustomerBriefing] ✅ ${bookingRef} → ${target}`) }
      else result.skipped++
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      result.errors.push(`${bookingRef}: ${msg}`)
      console.error(`[CustomerBriefing] ❌ ${bookingRef}:`, msg)
    }
  }

  if (result.sent || result.errors.length) {
    console.log(`[CustomerBriefing] Due sweep — sent: ${result.sent}, skipped: ${result.skipped}, errors: ${result.errors.length}`)
  }
  return result
}

// ─────────────────────────────────────────────────────────────────────────────
// 1b. Held-back plans — one automatic second try
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Meta sometimes refuses one message to a number that does get ours (131026 on
 * a number with earlier deliveries, or 131049, its per-guest limit). An
 * immediate resend hits the same wall; one a few hours later usually lands
 * (IS49254: plan refused 7 Dec 12:00, the same template accepted 8 Dec).
 *
 * So a plan refused that way is sent once more, RETRY_AFTER later, to the same
 * number, as the same text. Exactly once: the original row is claimed by
 * moving it to `retried` before sending, and the resend's tag carries
 * BRIEFING_RETRY_SUFFIX so it is never retried itself. When Meta refuses the
 * resend too, the booking's logs say so, so the desk calls the guest.
 *
 * Skipped when the guest already has that day's plan by another send (desk
 * resend, later briefing), when automatic messages are off for the booking,
 * and for test bookings. A number Meta says is not on WhatsApp is never retried.
 */
const BRIEFING_RETRY_AFTER_MS = 3 * 3_600_000
/** Older refusals are left alone — the day they describe is too close or gone. */
const BRIEFING_RETRY_WINDOW_MS = 12 * 3_600_000
export const BRIEFING_RETRY_SUFFIX = ' · auto-retry'

const DAY_LABEL_RE = /(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{1,2} [A-Z][a-z]+ \d{4}/

export async function retryHeldBackDailyBriefings(): Promise<{ retried: number; refusedAgain: number }> {
  const out = { retried: 0, refusedAgain: 0 }
  const now = Date.now()
  const { failureDetailsFor } = await import('@/lib/whatsapp-shared-inbox-sync')

  // Receipts reach OPS rows only when a chat syncs, so read Meta's verdict
  // from the receipts themselves: any not-yet-final row may be a refusal.
  const rows = await prisma.whatsAppMessage.findMany({
    where: {
      direction:   'outbound',
      senderName:  { startsWith: TAG_DAILY_BRIEFING },
      status:      { in: ['failed', 'sent', 'accepted', 'held'] },
      waMessageId: { not: null },
      createdAt:   { gte: new Date(now - BRIEFING_RETRY_WINDOW_MS - 12 * 3_600_000), lte: new Date(now - 10 * 60_000) },
    },
    select:  { id: true, bookingRef: true, phone: true, body: true, senderName: true, status: true, waMessageId: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
    take:    300,
  })
  if (rows.length === 0) return out
  const details = await failureDetailsFor(rows.map(r => r.waMessageId!))

  for (const row of rows) {
    const d = details.get(row.waMessageId!)
    if (!d) continue // not refused
    const isRetry = (row.senderName ?? '').endsWith(BRIEFING_RETRY_SUFFIX)
    const day = DAY_LABEL_RE.exec(row.body ?? '')?.[0] ?? null

    // The second try was refused too — tell the desk once, never send a third.
    if (isRetry) {
      await logBookingEventOnce({
        bookingRef: row.bookingRef, section: 'messages', action: 'failed', status: 'failed', source: 'scheduler',
        summary: `Daily trip plan${day ? ` for ${day}` : ''} — Meta refused the automatic resend too`,
        reason: `Call the guest on +${row.phone} or reach them another way. ${d.reason}`,
      }).catch(() => undefined)
      out.refusedAgain++
      continue
    }

    if (!d.heldBack) continue
    const age = now - row.createdAt.getTime()
    if (age < BRIEFING_RETRY_AFTER_MS || age > BRIEFING_RETRY_AFTER_MS + BRIEFING_RETRY_WINDOW_MS) continue
    if (!row.body?.trim()) continue

    // Already reached the guest another way (desk resend, a later send)?
    if (day) {
      const later = await prisma.whatsAppMessage.findFirst({
        where: {
          bookingRef: row.bookingRef, phone: row.phone, direction: 'outbound',
          createdAt: { gt: row.createdAt }, status: { notIn: ['failed', 'retried'] },
          body: { contains: day },
        },
        select: { id: true },
      })
      if (later) continue
    }
    if (await isGuestAutoOff(row.bookingRef, 'messages')) continue
    if (await isTestBookingForGuestMessages(row.bookingRef)) continue

    // Claim it first: two ticks (or two servers) must never both resend.
    const claim = await prisma.whatsAppMessage.updateMany({
      where: { id: row.id, status: row.status },
      data:  { status: 'retried' },
    })
    if (claim.count !== 1) continue

    const tag = `${row.senderName}${BRIEFING_RETRY_SUFFIX}`
    try {
      const booking = await prisma.booking.findUnique({
        where:  { bookingRef: row.bookingRef },
        select: { agent: true, passengers: { where: { isLead: true }, take: 1, select: { name: true } } },
      })
      // Same branding the first send used (Super Partner guests see the brand).
      const audience: BrandAudience = isSuperPartner(booking?.agent ?? null, await getSuperPartners())
        ? 'superPartnerGuest' : 'guest'
      const sent = await deliverToGuest({
        phone: row.phone, text: row.body, guestName: booking?.passengers[0]?.name ?? null,
        bookingRef: row.bookingRef, tag, audience,
      })
      if (!sent.ok) {
        await logBookingEventOnce({
          bookingRef: row.bookingRef, section: 'messages', action: 'failed', status: 'failed', source: 'scheduler',
          summary: `Daily trip plan${day ? ` for ${day}` : ''} — automatic resend failed`,
          reason: `${sent.reason ?? 'send failed'}. Call the guest on +${row.phone}.`,
        }).catch(() => undefined)
        continue
      }
      await prisma.whatsAppMessage.create({
        data: {
          bookingRef: row.bookingRef, phone: row.phone, direction: 'outbound',
          body: row.body, waMessageId: sent.waMessageId, status: 'sent', senderName: tag,
        },
      })
      await logBookingEventOnce({
        bookingRef: row.bookingRef, section: 'messages', action: 'sent', status: 'ok', source: 'scheduler',
        summary: `Daily trip plan${day ? ` for ${day}` : ''} — sent again automatically`,
        reason: `Meta held the first send back (${d.code ?? 'no code'}); resent ${Math.round(age / 3_600_000)} h later.`,
      }).catch(() => undefined)
      out.retried++
      console.log(`[CustomerBriefing] 🔁 resent held-back plan ${row.bookingRef} → ${row.phone}`)
    } catch (err) {
      console.error(`[CustomerBriefing] held-back resend ${row.bookingRef} failed:`, err instanceof Error ? err.message : err)
    }
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Feedback request — departure-day invite to the public feedback form, sent
//    at the feedback time (default 15:00) in the guest's own country time
// ─────────────────────────────────────────────────────────────────────────────

/** Refs (of those given) that already got a feedback invite in the last 3 days. */
async function feedbackRequestedRecently(refs: string[]): Promise<Set<string>> {
  if (!refs.length) return new Set()
  const rows = await prisma.whatsAppMessage.findMany({
    where: {
      bookingRef: { in: refs },
      direction:  'outbound',
      senderName: { startsWith: TAG_FEEDBACK_REQUEST },
      createdAt:  { gte: new Date(Date.now() - 3 * 86400000) },
    },
    select: { bookingRef: true },
  })
  return new Set(rows.map(r => r.bookingRef).filter((r): r is string => Boolean(r)))
}

/**
 * Send the post-departure feedback-form invite to one booking's guest.
 * opts.dryRun builds and returns the message without sending or logging it.
 */
async function sendFeedbackRequestForBookingInner(
  bookingRef: string,
  opts: { force?: boolean; dryRun?: boolean } = {},
): Promise<SingleSendResult> {
  const b = await prisma.booking.findUnique({
    where: { bookingRef },
    include: {
      passengers:   { where: { isLead: true }, take: 1 },
      guestFeedback: { select: { id: true } },
    },
  })
  if (!b) return { ok: false, reason: 'Booking not found' }
  if (b.guestFeedback && !opts.dryRun) return { ok: false, reason: 'Feedback already received' }
  // Guest email: an automatic invite is also emailed (null = not due → as before).
  const emailTo = (!opts.force && !opts.dryRun)
    ? await guestEmailDue(bookingRef, 'feedback').catch(() => null)
    : null
  const waOff = !opts.force && !opts.dryRun && await isGuestAutoOff(bookingRef, 'messages')
  if (waOff && !emailTo) {
    return { ok: false, reason: 'Automatic messages are turned off for this booking' }
  }
  if (!opts.dryRun && await isTestBookingForGuestMessages(bookingRef)) {
    return { ok: false, reason: TEST_BOOKING_GUEST_SKIP }
  }

  // One invite per trip: the sweep now ticks every 5 min from the send time on,
  // so look back a few days rather than at "today" in a fixed timezone.
  const waDone = !waOff && !opts.force && (await feedbackRequestedRecently([bookingRef])).has(bookingRef)
  if (waDone && !emailTo) {
    return { ok: false, reason: 'Already sent for this trip' }
  }

  const appUrl = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? '').replace(/\/$/, '')
  const formUrl = `${appUrl}/feedback/${encodeURIComponent(b.bookingRef)}?t=${feedbackLinkToken(b.bookingRef)}`
  const msg = formatFeedbackRequestMessage({
    bookingRef: b.bookingRef,
    leadName:   b.passengers[0]?.name ?? null,
    formUrl,
  })

  if (opts.dryRun) return { ok: true, message: msg }

  let emailed = false
  if (emailTo) {
    const superPartner = isSuperPartner(b.agent, await getSuperPartners().catch(() => [] as string[]))
    const e = await emailGuestCopy({
      bookingRef: b.bookingRef, itemKey: 'feedback', to: emailTo,
      audience: superPartner ? 'superPartnerGuest' : 'guest',
      label: 'Feedback request',
      subject: `We'd love your feedback — ${b.bookingRef}`,
      text: msg,
    })
    emailed = e.ok
  }
  if (waOff) {
    return emailed ? { ok: true, message: msg } : { ok: false, reason: 'Automatic messages are turned off for this booking' }
  }
  if (waDone) {
    return emailed ? { ok: true, message: msg } : { ok: false, reason: 'Already sent for this trip' }
  }

  // Agent Contact card: the guest, the agent, or both get the request.
  const targets = (await messageTargetsFor(b.bookingRef, b)).filter(t => normalisePhone(t.phone))
  if (!targets.length) {
    return emailed ? { ok: true, message: msg } : { ok: false, reason: 'No WhatsApp/phone contact on this booking' }
  }

  const tag = `${TAG_FEEDBACK_REQUEST} ${b.passengers[0]?.name ?? 'Guest'}`
  let anyOk = false
  const failures: string[] = []
  for (const { phone } of targets) {
    const sent = await deliverToGuest({
      phone, text: msg, guestName: b.passengers[0]?.name ?? null, bookingRef: b.bookingRef, tag,
    })
    if (!sent.ok) { failures.push(sent.reason ?? 'send failed'); continue }
    anyOk = true
    await prisma.whatsAppMessage.create({
      data: {
        bookingRef:  b.bookingRef,
        phone:       normalisePhone(phone),
        direction:   'outbound',
        body:        msg,
        waMessageId: sent.waMessageId,
        status:      'sent',
        senderName:  tag,
      },
    })
  }
  if (!anyOk) return emailed ? { ok: true, message: msg } : { ok: false, reason: failures.join('; '), message: msg }
  return { ok: true, message: msg }
}

/**
 * Departure-day feedback invite sweep. Safe to call every few minutes: a booking
 * is due once it is its departure day AND the feedback time (default 15:00) has
 * passed, both in the guest's own country time; each trip is invited once.
 * opts.ignoreTime ("Run now") sends to everyone departing today straight away.
 */
export async function runCustomerFeedbackRequest(
  opts: { ignoreTime?: boolean } = {},
): Promise<AutomationRunResult> {
  const result: AutomationRunResult = { sent: 0, skipped: 0, errors: [] }

  if (!(await settingEnabled(SETTING_FEEDBACK_REQUEST))) {
    console.log('[FeedbackRequest] Disabled via settings')
    return result
  }

  const sendTime = await getFeedbackRequestTime()
  const sendMinutes = timeToMinutes(sendTime)

  // Wide enough to cover "today" in every guest timezone; narrowed per booking below.
  const utcToday = new Date().toISOString().slice(0, 10)
  const rows = await prisma.booking.findMany({
    where: {
      AND: [await liveBookingWhere({ emailCopies: true })],
      departureDate: { gte: dayBounds(addDays(utcToday, -1)).start, lte: dayBounds(addDays(utcToday, 1)).end },
      guestFeedback: null,
      OR: [...await contactCandidateOr(), ...await emailCandidateOr()],
    },
    select: { bookingRef: true, departureDate: true, operationCountry: true },
  })

  const due = rows.filter(b => {
    if (!b.departureDate) return false
    const now = nowInTz(briefingTimezone(b.operationCountry, b.bookingRef))
    if (b.departureDate.toISOString().slice(0, 10) !== now.date) return false
    return opts.ignoreTime || now.minutes >= sendMinutes
  })
  const done = await feedbackRequestedRecently(due.map(b => b.bookingRef))
  const candidates = due.filter(b => !done.has(b.bookingRef))
  result.skipped += due.length - candidates.length

  if (candidates.length) {
    console.log(`[FeedbackRequest] ${candidates.length} departing booking(s) due (send time ${sendTime} local)`)
  }

  for (const { bookingRef } of candidates) {
    try {
      const r = await sendFeedbackRequestForBooking(bookingRef)
      if (r.ok) { result.sent++; console.log(`[FeedbackRequest] ✅ ${bookingRef}`) }
      else result.skipped++
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      result.errors.push(`${bookingRef}: ${msg}`)
      console.error(`[FeedbackRequest] ❌ ${bookingRef}:`, msg)
    }
  }

  if (candidates.length) {
    console.log(`[FeedbackRequest] Done — sent: ${result.sent}, skipped: ${result.skipped}, errors: ${result.errors.length}`)
  }
  return result
}

// ─────────────────────────────────────────────────────────────────────────────
// The trigger lives in customer-whatsapp-scheduler.ts: a 5-minute node-cron tick
// that calls runDueCustomerDailyBriefings() and runCustomerFeedbackRequest(); both
// decide due-ness per booking in the guest's timezone. The HTTP cron routes remain
// as an external fallback and must then be called every 5–15 min.
// ─────────────────────────────────────────────────────────────────────────────

// ── Booking Logs: why a daily plan / feedback request did not go out ─────────

/** Outcomes that are normal, not worth a log line. */
const QUIET_REASONS = /already sent|already received|booking not found/i

async function logGuestSendOutcome(bookingRef: string, kind: 'Daily trip plan' | 'Feedback request', day: string | null, r: SingleSendResult | null, err?: unknown) {
  const what = `${kind}${day ? ` for ${day}` : ''}`
  if (err !== undefined) {
    await logBookingEventOnce({
      bookingRef, section: 'messages', action: 'failed', status: 'failed', source: 'scheduler',
      summary: `${what} — failed`, reason: err instanceof Error ? err.message : String(err),
    })
    return
  }
  if (!r) return
  if (r.ok) {
    if (r.unconfirmed) {
      await logBookingEventOnce({
        bookingRef, section: 'messages', action: 'sent', status: 'ok', source: 'scheduler',
        summary: `${what} — sent as plain text`,
        reason: 'The guest is outside WhatsApp’s 24 h window, so WhatsApp may not deliver it.',
      })
    }
    return
  }
  if (r.reason && QUIET_REASONS.test(r.reason)) return
  const failed = /fail|error|not configured|rejected/i.test(r.reason ?? '')
  await logBookingEventOnce({
    bookingRef, section: 'messages', action: failed ? 'failed' : 'skipped', status: failed ? 'failed' : 'skipped', source: 'scheduler',
    summary: `${what} — ${failed ? 'failed' : 'not sent'}`, reason: r.reason ?? 'No reason given',
  })
}

export async function sendDailyBriefingForBooking(
  bookingRef: string,
  targetDateStr: string,
  opts: DailyBriefingOpts = {},
): Promise<SingleSendResult> {
  // Dry runs and staff test copies say nothing about the guest — keep them out of the Booking Logs.
  if (opts.dryRun || opts.test) return sendDailyBriefingForBookingInner(bookingRef, targetDateStr, opts)
  try {
    const r = await sendDailyBriefingForBookingInner(bookingRef, targetDateStr, opts)
    await logGuestSendOutcome(bookingRef, 'Daily trip plan', targetDateStr, r).catch(() => undefined)
    return r
  } catch (err) {
    await logGuestSendOutcome(bookingRef, 'Daily trip plan', targetDateStr, null, err).catch(() => undefined)
    throw err
  }
}

export async function sendFeedbackRequestForBooking(
  bookingRef: string,
  opts: { force?: boolean; dryRun?: boolean } = {},
): Promise<SingleSendResult> {
  if (opts.dryRun) return sendFeedbackRequestForBookingInner(bookingRef, opts)
  try {
    const r = await sendFeedbackRequestForBookingInner(bookingRef, opts)
    await logGuestSendOutcome(bookingRef, 'Feedback request', null, r).catch(() => undefined)
    return r
  } catch (err) {
    await logGuestSendOutcome(bookingRef, 'Feedback request', null, null, err).catch(() => undefined)
    throw err
  }
}
