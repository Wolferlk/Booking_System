/**
 * Tour Missing Details — sending.
 *
 * ONE email thread per booking. The first mail starts a Graph conversation
 * (mailbox/send.ts sendTrackedMail) and is recorded as a Mail Box thread, so
 * the desk also sees it under Mail Box. Every later mail — reminders, the
 * urgent D-3 chase, "thank you, received" — is a reply INSIDE that same
 * conversation (replyInConversation), so guest, agent and CC'd team read one
 * running thread. If the conversation is gone from the mailbox, a new one is
 * started and remembered instead.
 *
 * WhatsApp carries the same upload link: free text inside the 24-hour window,
 * otherwise the approved template `apple_holidays_missing_details`.
 */
import { prisma } from '@/lib/prisma'
import {
  sendTrackedMail, replyInConversation, ThreadUnavailableError, type TrackedSendResult,
} from '@/lib/mailbox/send'
import { isWithin24hWindow, normalisePhone, sendViaMetaTemplate, sendWhatsAppText } from '@/lib/whatsapp'
import { messageTargetsFor, pickMessageTargets, type MessageTarget } from '@/lib/guest-route'
import { isGuestAutoOff } from '@/lib/guest-auto-switches'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import { isB2bFlightOnly } from '@/lib/b2b-flight-only'
import { logBookingEvent } from '@/lib/booking-logs'
import { loadMdBooking, detectFor, extraNumbersOf, todayIn, type MdBooking } from './collect'
import { resolveMdRecipients, type MdRecipients } from './recipients'
import { aiIntro, fallbackIntro, mailSubject, renderMailHtml, waAckText, waFreeText, waTemplateParams, type MailFacts, type MailKind } from './render'
import { addOutreachEvent, event, getMdConfig, getOutreachState, missingDetailsUrl, mutateOutreachState } from './store'
import { dayDiff, ymd, type MissingDetailsConfig, type MissingItem, type MissingKey, type OutreachState } from './shared'

export const WA_TEMPLATE_NAME = process.env.WHATSAPP_MISSING_DETAILS_TEMPLATE?.trim() || 'apple_holidays_missing_details'
export const WA_TEMPLATE_LANG = process.env.WHATSAPP_MISSING_DETAILS_TEMPLATE_LANG?.trim() || 'en'
export const WA_TAG = '[MISSING-DETAILS]'

export interface WaSendLine { phone: string; who: 'guest' | 'agent'; ok: boolean; via: 'text' | 'template' | null; error?: string }

export interface OutreachResult {
  ok: boolean
  reason?: string
  mailKind?: MailKind
  mailed: boolean
  mailError?: string
  to: string[]
  cc: string[]
  whatsapps: WaSendLine[]
  missing: MissingItem[]
}

export function factsFor(b: MdBooking, missing: MissingItem[], received: MissingKey[], state: OutreachState | null, cfg: MissingDetailsConfig, today: string): MailFacts {
  return {
    bookingRef: b.bookingRef,
    leadName: b.passengers[0]?.name ?? null,
    agent: b.agent,
    destination: b.tourDestination,
    arrival: ymd(b.arrivalDate),
    departure: ymd(b.departureDate),
    daysToGo: dayDiff(today, ymd(b.arrivalDate)),
    missing,
    received,
    reminderNo: (state?.reminders ?? 0) + 1,
    link: missingDetailsUrl(b.bookingRef),
    signature: cfg.signature,
  }
}

/** Items asked for last time that are no longer missing. */
function receivedSince(state: OutreachState | null, missing: MissingItem[]): MissingKey[] {
  if (!state) return []
  const now = new Set(missing.map(m => m.key))
  return state.lastMissing.filter(k => !now.has(k))
}

// ── Mail ─────────────────────────────────────────────────────────────────────

async function recordNewThread(b: MdBooking, sent: TrackedSendResult, subject: string, html: string, by: string | null): Promise<string | null> {
  try {
    const t = await prisma.mailThread.create({
      data: {
        bookingRef: b.bookingRef,
        subject,
        toAddresses: sent.to.join(', '),
        ccAddresses: sent.cc.join(', '),
        conversationId: sent.conversationId,
        internetMessageId: sent.internetMessageId,
        graphMessageId: sent.graphMessageId,
        mailboxUser: sent.mailboxUser,
        status: 'SENT',
        sentByName: by ?? 'Tour Missing Details (auto)',
        operationCountry: (b.operationCountry ?? null) as never,
      },
    })
    await recordOutMessage(t.id, sent, subject, html)
    return t.id
  } catch (err) {
    console.warn('[missing-details] could not record Mail Box thread:', err instanceof Error ? err.message : err)
    return null
  }
}

async function recordOutMessage(threadId: string | null, sent: TrackedSendResult, subject: string, html: string): Promise<void> {
  if (!threadId) return
  await prisma.mailThreadMessage.create({
    data: {
      threadId,
      direction: 'OUT',
      graphId: null,
      internetMessageId: sent.internetMessageId?.slice(0, 190) ?? null,
      fromAddress: sent.mailboxUser,
      fromName: 'Tour Missing Details',
      toAddresses: sent.to.join(', '),
      ccAddresses: sent.cc.join(', '),
      subject,
      bodyHtml: html.slice(0, 400_000),
      bodyText: '',
      isRead: true,
      sentAt: new Date(),
    },
  }).catch(() => undefined)
  await prisma.mailThread.update({ where: { id: threadId }, data: { lastMessageAt: new Date() } }).catch(() => undefined)
}

/**
 * Sends one mail for the booking, in its thread when there is one. Returns the
 * thread handles to remember. Throws on a Graph failure.
 */
async function sendMail(
  b: MdBooking, state: OutreachState | null, rcpt: MdRecipients, kind: MailKind, facts: MailFacts, cfg: MissingDetailsConfig, by: string | null,
): Promise<{ threadId: string | null; conversationId: string | null; mailboxUser: string | null; subject: string }> {
  const intro = await introFor(facts, kind, cfg)
  const html = renderMailHtml(facts, kind, intro)
  const audience = rcpt.guestTo.length ? 'guest' : 'agent'

  if (state?.conversationId) {
    try {
      const sent = await replyInConversation({
        conversationId: state.conversationId, mailboxUser: state.mailboxUser, to: rcpt.to, cc: rcpt.cc, bodyHtml: html, audience,
      })
      await recordOutMessage(state.threadId, sent, `RE: ${state.subject ?? mailSubject(facts, kind)}`, html)
      return { threadId: state.threadId, conversationId: state.conversationId, mailboxUser: sent.mailboxUser, subject: state.subject ?? mailSubject(facts, kind) }
    } catch (err) {
      if (!(err instanceof ThreadUnavailableError)) throw err
      // The earlier mail is gone from the mailbox — start a fresh thread below.
    }
  }
  const subject = mailSubject(facts, kind === 'ack' ? 'reminder' : kind)
  const sent = await sendTrackedMail({ to: rcpt.to, cc: rcpt.cc, subject, bodyHtml: html, audience })
  const threadId = await recordNewThread(b, sent, subject, html, by)
  return { threadId, conversationId: sent.conversationId, mailboxUser: sent.mailboxUser, subject }
}

function introFor(facts: MailFacts, kind: MailKind, cfg: MissingDetailsConfig): Promise<string> {
  return cfg.aiWrittenIntro ? aiIntro(facts, kind) : Promise.resolve(fallbackIntro(facts, kind))
}

// ── WhatsApp ─────────────────────────────────────────────────────────────────

async function waTargets(b: MdBooking, cfg: MissingDetailsConfig, extra: string[]): Promise<MessageTarget[]> {
  if (cfg.whatsappTo === 'route') return messageTargetsFor(b.bookingRef, b)
  return pickMessageTargets(b, cfg.whatsappTo, extra)
}

async function sendWhatsApps(b: MdBooking, facts: MailFacts, cfg: MissingDetailsConfig, urgent: boolean, extra: string[]): Promise<WaSendLine[]> {
  const out: WaSendLine[] = []
  const targets = await waTargets(b, cfg, extra)
  for (const t of targets) {
    const phone = normalisePhone(t.phone)
    if (!phone) continue
    const line: WaSendLine = { phone, who: t.who, ok: false, via: null }
    try {
      let body: string
      let waMessageId: string | null = null
      if (await isWithin24hWindow(phone).catch(() => false)) {
        body = waFreeText(facts, urgent)
        line.ok = await sendWhatsAppText(phone, body, facts.leadName ?? undefined, { audience: t.who === 'agent' ? 'agent' : 'guest' })
        line.via = 'text'
        if (!line.ok) line.error = 'WhatsApp text send failed'
      } else {
        const params = waTemplateParams(facts, t.who === 'agent' ? (b.agent ?? undefined) : undefined)
        const r = await sendViaMetaTemplate({
          to: phone, templateName: WA_TEMPLATE_NAME, lang: WA_TEMPLATE_LANG, bodyParams: params,
          audience: t.who === 'agent' ? 'agent' : 'guest',
        })
        if (!r) throw new Error('WhatsApp (Meta) is not configured')
        body = `Template ${WA_TEMPLATE_NAME}: ${params.join(' | ')}`
        waMessageId = ((r.template as { messages?: { id?: string }[] })?.messages?.[0]?.id) ?? null
        line.ok = true
        line.via = 'template'
      }
      if (line.ok) {
        await prisma.whatsAppMessage.create({
          data: {
            bookingRef: b.bookingRef, phone, direction: 'outbound', body, waMessageId, status: 'sent',
            senderName: `${WA_TAG} ${t.who === 'agent' ? 'Agent' : 'Guest'} · missing details${urgent ? ' (urgent)' : ''}`,
          },
        }).catch(() => undefined)
      }
    } catch (err) {
      line.ok = false
      line.error = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    }
    out.push(line)
  }
  return out
}

// ── Public entry points ──────────────────────────────────────────────────────

export interface SendOptions {
  trigger: 'auto' | 'manual'
  by: string | null
  channels?: { email: boolean; whatsapp: boolean }
  cfg?: MissingDetailsConfig
  now?: Date
}

/**
 * Ask for what is missing on one booking (first mail or a reminder — decided
 * from the state). Automatic runs skip test bookings, muted guests and B2B
 * flight-only marks; a manual send from the page skips only test bookings.
 */
export async function sendOutreach(ref: string, opts: SendOptions): Promise<OutreachResult> {
  const cfg = opts.cfg ?? await getMdConfig()
  const base: OutreachResult = { ok: false, mailed: false, to: [], cc: [], whatsapps: [], missing: [] }
  const b = await loadMdBooking(ref)
  if (!b) return { ...base, reason: 'Booking not found' }
  if (['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT'].includes(b.status)) return { ...base, reason: `Booking is ${b.status}` }
  if (await isTestBookingForGuestMessages(b.bookingRef)) return { ...base, reason: 'Test booking — nothing is sent to the guest or agent' }

  const extra = await extraNumbersOf(b.bookingRef)
  const { missing } = detectFor(b, cfg, extra)
  if (!missing.length) return { ...base, ok: true, reason: 'Nothing is missing on this booking' }

  const state = await getOutreachState(b.bookingRef)
  if (opts.trigger === 'auto' && state?.paused) return { ...base, missing, reason: 'Paused for this booking' }

  const today = todayIn(cfg.timezone, opts.now)
  const facts = factsFor(b, missing, receivedSince(state, missing), state, cfg, today)
  const urgent = facts.daysToGo <= cfg.reminder.urgentDays
  // First contact = nothing ever went out on any channel; every later round is a reminder.
  const firstContact = !state || (!state.mails && !state.whatsapps)
  const kind: MailKind = firstContact ? 'first' : urgent ? 'urgent' : 'reminder'
  const channels = opts.channels ?? cfg.channels
  const by = opts.by
  const result: OutreachResult = { ...base, missing, mailKind: kind }

  // Mail. Automatic runs leave a B2B flight-only booking alone while its Guest email switch is OFF.
  const mailMuted = opts.trigger === 'auto' && await isB2bFlightOnly(b.bookingRef)
    && await isGuestAutoOff(b.bookingRef, 'emails').catch(() => true)
  if (channels.email && !mailMuted) {
    const rcpt = await resolveMdRecipients(b, cfg)
    result.to = rcpt.to
    result.cc = rcpt.cc
    if (!rcpt.to.length) {
      result.mailError = 'No guest or agent email on this booking'
    } else {
      try {
        const handles = await sendMail(b, state, rcpt, kind, facts, cfg, by)
        result.mailed = true
        await mutateOutreachState(b.bookingRef, s => ({
          ...s,
          threadId: handles.threadId ?? s.threadId,
          conversationId: handles.conversationId ?? s.conversationId,
          mailboxUser: handles.mailboxUser ?? s.mailboxUser,
          subject: handles.subject,
          firstSentAt: s.firstSentAt ?? new Date().toISOString(),
          mails: s.mails + 1,
          events: [...s.events, event(kind === 'first' ? 'mail' : 'reminder',
            `${kind === 'first' ? 'First mail' : kind === 'urgent' ? 'URGENT reminder' : `Reminder ${(state?.reminders ?? 0) + 1}`} → ${rcpt.to.join(', ')}${rcpt.cc.length ? ` (cc ${rcpt.cc.join(', ')})` : ''}`, by)],
        })).catch(err => console.warn('[missing-details] mail sent but state not saved:', err instanceof Error ? err.message : err))
      } catch (err) {
        result.mailError = (err instanceof Error ? err.message : String(err)).slice(0, 300)
        await addOutreachEvent(b.bookingRef, event('error', `Mail failed: ${result.mailError}`, by, false))
      }
    }
  }

  // WhatsApp
  if (channels.whatsapp) {
    const muted = opts.trigger === 'auto' && (await isGuestAutoOff(b.bookingRef, 'messages').catch(() => false) || await isB2bFlightOnly(b.bookingRef).catch(() => false))
    if (!muted) {
      result.whatsapps = await sendWhatsApps(b, facts, cfg, urgent, extra)
      const okCount = result.whatsapps.filter(w => w.ok).length
      if (result.whatsapps.length) {
        await mutateOutreachState(b.bookingRef, s => ({
          ...s,
          firstSentAt: s.firstSentAt ?? (okCount ? new Date().toISOString() : null),
          whatsapps: s.whatsapps + okCount,
          events: [...s.events, event('whatsapp',
            result.whatsapps.map(w => `${w.who} +${w.phone} ${w.ok ? `✓ (${w.via})` : `✗ ${w.error ?? ''}`}`).join(' · '), by, okCount > 0)],
        }))
      }
    }
  }

  const anySent = result.mailed || result.whatsapps.some(w => w.ok)
  if (anySent) {
    await mutateOutreachState(b.bookingRef, s => ({
      ...s, lastSentAt: new Date().toISOString(), lastSentDay: today, lastMissing: missing.map(m => m.key), resolvedAt: null,
      reminders: kind === 'first' ? s.reminders : s.reminders + 1,
    }))
    await logBookingEvent({
      bookingRef: b.bookingRef, section: 'messages', action: 'missing_details_sent',
      summary: `Missing details requested (${kind}${result.mailed ? ', email' : ''}${result.whatsapps.some(w => w.ok) ? ', WhatsApp' : ''}): ${missing.map(m => m.key).join(', ')}`,
      actor: by ? { name: by } : null, source: opts.trigger === 'auto' ? 'automation' : 'user',
    })
  }
  result.ok = anySent
  if (!anySent) result.reason = result.mailError ?? (result.whatsapps.find(w => w.error)?.error) ?? 'Nothing could be sent (no email and no WhatsApp number)'
  return result
}

/**
 * "Thank you, received" — a reply in the booking's thread after details came
 * in (upload form or AI-read reply), listing what is still open. Only when the
 * booking already has a thread; never starts one.
 */
export async function sendAck(ref: string, receivedKeys: MissingKey[], by: string | null): Promise<boolean> {
  const cfg = await getMdConfig()
  if (!cfg.replyAi.ackReply) return false
  const state = await getOutreachState(ref)
  if (!state) return false
  const b = await loadMdBooking(ref)
  if (!b) return false
  const extra = await extraNumbersOf(ref)
  const { missing } = detectFor(b, cfg, extra)
  const received = Array.from(new Set([...receivedKeys, ...receivedSince(state, missing)])).filter(k => !missing.some(m => m.key === k))
  const facts = factsFor(b, missing, received, state, cfg, todayIn(cfg.timezone))

  // WhatsApp thank-you — the request often went out on WhatsApp only (no guest
  // email yet, e.g. VN42289), so there is no mail thread and the guest heard nothing back.
  const waOk = state.whatsapps > 0 ? await sendWhatsAppAck(b, facts, cfg, extra, by).catch(() => false) : false
  const mailOk = state.conversationId ? await sendMailAck(b, state, missing, facts, cfg, by) : false
  if (!mailOk && waOk) {
    await mutateOutreachState(ref, s => ({
      ...s, lastMissing: missing.map(m => m.key), resolvedAt: missing.length ? null : new Date().toISOString(),
    })).catch(() => null)
  }
  return mailOk || waOk
}

/** Thank-you on WhatsApp, free text inside the 24-hour window only (no template for it). */
async function sendWhatsAppAck(b: MdBooking, facts: MailFacts, cfg: MissingDetailsConfig, extra: string[], by: string | null): Promise<boolean> {
  if (!cfg.channels.whatsapp) return false
  if (await isGuestAutoOff(b.bookingRef, 'messages').catch(() => false)) return false
  const body = waAckText(facts)
  const lines: string[] = []
  let sent = 0
  for (const t of await waTargets(b, cfg, extra)) {
    const phone = normalisePhone(t.phone)
    if (!phone) continue
    if (!(await isWithin24hWindow(phone).catch(() => false))) { lines.push(`${t.who} +${phone} — outside 24h window, not sent`); continue }
    const ok = await sendWhatsAppText(phone, body, facts.leadName ?? undefined, { audience: t.who === 'agent' ? 'agent' : 'guest' }).catch(() => false)
    lines.push(`${t.who} +${phone} ${ok ? '✓' : '✗'}`)
    if (!ok) continue
    sent++
    await prisma.whatsAppMessage.create({
      data: { bookingRef: b.bookingRef, phone, direction: 'outbound', body, status: 'sent', senderName: `${WA_TAG} ${t.who === 'agent' ? 'Agent' : 'Guest'} · thank-you` },
    }).catch(() => undefined)
  }
  if (lines.length) await addOutreachEvent(b.bookingRef, event('ack', `WhatsApp thank-you: ${lines.join(' · ')}`, by, sent > 0)).catch(() => null)
  return sent > 0
}

async function sendMailAck(b: MdBooking, state: OutreachState, missing: MissingItem[], facts: MailFacts, cfg: MissingDetailsConfig, by: string | null): Promise<boolean> {
  const ref = b.bookingRef
  const rcpt = await resolveMdRecipients(b, cfg)
  if (!rcpt.to.length) return false
  try {
    await sendMail(b, state, rcpt, 'ack', facts, cfg, by)
    await mutateOutreachState(ref, s => ({
      ...s,
      lastMissing: missing.map(m => m.key),
      resolvedAt: missing.length ? null : new Date().toISOString(),
      events: [...s.events, event('ack', missing.length ? `Thank-you sent · still open: ${missing.map(m => m.key).join(', ')}` : 'Thank-you sent · everything received', by)],
    }))
    return true
  } catch (err) {
    await addOutreachEvent(ref, event('error', `Thank-you mail failed: ${err instanceof Error ? err.message : String(err)}`, by, false))
    return false
  }
}

/** The mail as it would go out now (nothing is sent). */
export async function previewOutreach(ref: string): Promise<{ subject: string; html: string; to: string[]; cc: string[]; kind: MailKind; waText: string; missing: MissingItem[] } | null> {
  const cfg = await getMdConfig()
  const b = await loadMdBooking(ref)
  if (!b) return null
  const extra = await extraNumbersOf(ref)
  const { missing } = detectFor(b, cfg, extra)
  const state = await getOutreachState(ref)
  const facts = factsFor(b, missing, receivedSince(state, missing), state, cfg, todayIn(cfg.timezone))
  const urgent = facts.daysToGo <= cfg.reminder.urgentDays
  const kind: MailKind = !missing.length ? 'ack' : !state || (!state.mails && !state.whatsapps) ? 'first' : urgent ? 'urgent' : 'reminder'
  const rcpt = await resolveMdRecipients(b, cfg)
  const intro = await introFor(facts, kind, cfg)
  return {
    subject: state?.subject ? `RE: ${state.subject}` : mailSubject(facts, kind),
    html: renderMailHtml(facts, kind, intro),
    to: rcpt.to, cc: rcpt.cc, kind, waText: waFreeText(facts, urgent), missing,
  }
}

/** Test send from Settings: renders a real booking, sends only to the typed address, touches no state. */
export async function sendTestMail(ref: string, to: string): Promise<void> {
  const cfg = await getMdConfig()
  const b = await loadMdBooking(ref)
  if (!b) throw new Error('Booking not found')
  const { missing } = detectFor(b, cfg, await extraNumbersOf(ref))
  const facts = factsFor(b, missing, [], null, cfg, todayIn(cfg.timezone))
  const intro = await introFor(facts, 'first', cfg)
  await sendTrackedMail({ to: [to], subject: `[TEST] ${mailSubject(facts, 'first')}`, bodyHtml: renderMailHtml(facts, 'first', intro), audience: 'guest' })
}

export { receivedSince }
