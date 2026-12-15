/**
 * System mail tracking — every automatic mail becomes a Mail Box thread.
 *
 * Graph's `/sendMail` is fire-and-forget: no conversationId comes back, so a
 * guest's reply to (say) the reconfirmation final agenda could never be tied
 * to anything and the mail never showed on AI Mails. Here the shared senders
 * (send-mail.ts, reports/report-mailer.ts) send in two steps instead — create
 * the draft (returns conversationId + internetMessageId), then send it — and
 * record a `mail_threads` row + the OUT message. Replies are then pulled into
 * the same thread by the reply sweep (lib/ai-mails/reply-sweep.ts) and the
 * desk can answer in the thread from AI Mails.
 *
 * The thread is marked `sentByEmail = 'system:<kind>'` (no schema change), so
 * Mail Box's outbox and Team Performance can keep counting only people.
 *
 * Safety:
 *  - recording never throws and never blocks the mail;
 *  - if Graph refuses the draft/send step with an HTTP error, nothing left the
 *    mailbox, so the caller falls back to the plain `/sendMail` (delivery is
 *    never worse than before);
 *  - Settings key `ai_mails_track_system` = 'false' turns tracking off (the
 *    senders then behave exactly as before).
 */
import type { OperationCountry, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { SYSTEM_SENDER_PREFIX, type SystemMailKind } from '@/lib/ai-mails/shared'

export type { SystemMailKind }

export interface MailTrack {
  kind: SystemMailKind
  /** The booking the mail is about. Inferred from the subject when left out. */
  bookingRef?: string | null
  /** Shown as the sender on AI Mails. Defaults to the kind's label. */
  label?: string
}

export const SYSTEM_KIND_LABEL: Record<SystemMailKind, string> = {
  reconfirm: 'Reconfirmation (auto)',
  agenda: 'Agenda email',
  guest: 'Guest automation',
  booking: 'Booking mail (auto)',
  driver: 'Driver-Auto',
  alert: 'System alert',
  report: 'Report',
}

const TRACK_KEY = 'ai_mails_track_system'

/** Threads written by a person (desk, Missing Details, VN supplier) — i.e. not system mail. */
export const NOT_SYSTEM_THREAD: Prisma.MailThreadWhereInput = {
  OR: [{ sentByEmail: null }, { NOT: { sentByEmail: { startsWith: SYSTEM_SENDER_PREFIX } } }],
}

let cache: { at: number; on: boolean } | null = null

/** Settings switch, default ON. Cached for a minute; a read error counts as ON. */
export async function systemTrackingEnabled(): Promise<boolean> {
  if (cache && Date.now() - cache.at < 60_000) return cache.on
  let on = true
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: TRACK_KEY } })
    on = row?.value?.trim().toLowerCase() !== 'false'
  } catch {
    on = true
  }
  cache = { at: Date.now(), on }
  return on
}

// ─── Graph send that keeps the thread handles ───────────────────────────────

/** Graph answered with an HTTP error before the mail left — nothing was sent. */
export class GraphNotSentError extends Error {}

export interface GraphSendHandles {
  conversationId: string | null
  internetMessageId: string | null
  graphMessageId: string | null
}

/**
 * Create the draft, then send it. Throws GraphNotSentError when Graph refused
 * either step with an HTTP error (the draft is removed); a network failure
 * throws a plain Error (the outcome is unknown — the caller must not resend).
 */
export async function sendGraphMessageTracked(
  sender: string,
  token: string,
  message: Record<string, unknown>,
): Promise<GraphSendHandles> {
  const base = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}`
  const createRes = await fetch(`${base}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  })
  if (!createRes.ok) {
    throw new GraphNotSentError(`Graph create draft ${createRes.status}: ${(await createRes.text()).slice(0, 400)}`)
  }
  const created = await createRes.json() as { id?: string; conversationId?: string; internetMessageId?: string }
  if (!created.id) throw new GraphNotSentError('Graph accepted the draft but returned no message id')

  const sendRes = await fetch(`${base}/messages/${created.id}/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!sendRes.ok) {
    const err = await sendRes.text()
    await fetch(`${base}/messages/${created.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
    throw new GraphNotSentError(`Graph send ${sendRes.status}: ${err.slice(0, 400)}`)
  }
  return {
    conversationId: created.conversationId ?? null,
    internetMessageId: created.internetMessageId ?? null,
    graphMessageId: created.id,
  }
}

// ─── Recording ───────────────────────────────────────────────────────────────

const REF_IN_SUBJECT = /\b([A-Z]{2,3}-?\d{4,7})\b/g

async function resolveBooking(ref: string | null | undefined, subject: string): Promise<{ ref: string; country: OperationCountry | null } | null> {
  const candidates = ref?.trim()
    ? [ref.trim()]
    : Array.from(new Set(Array.from(subject.toUpperCase().matchAll(REF_IN_SUBJECT)).map(m => m[1]))).slice(0, 4)
  if (!candidates.length) return null
  try {
    const rows = await prisma.booking.findMany({
      where: { bookingRef: { in: candidates } },
      select: { bookingRef: true, operationCountry: true },
      take: 4,
    })
    const hit = candidates.map(c => rows.find(r => r.bookingRef.toUpperCase() === c.toUpperCase())).find(Boolean)
    if (hit) return { ref: hit.bookingRef, country: hit.operationCountry ?? null }
  } catch {
    // fall through
  }
  // An explicit ref is kept even when the booking row is not found (e.g. B2C refs).
  return ref?.trim() ? { ref: ref.trim().slice(0, 60), country: null } : null
}

function htmlToPlain(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim()
}

/**
 * Store one automatic mail as a thread (+ its OUT message). Never throws.
 * `handles` null with no error = delivered by the plain path (no conversation
 * to follow); `error` set = the mail did not leave (thread status FAILED).
 */
export async function recordSystemMail(p: {
  track: MailTrack
  sender: string
  to: string[]
  cc: string[]
  subject: string
  bodyHtml: string
  hasAttachments: boolean
  handles: GraphSendHandles | null
  error?: string | null
}): Promise<void> {
  try {
    const booking = await resolveBooking(p.track.bookingRef, p.subject)
    const now = new Date()
    const label = (p.track.label?.trim() || SYSTEM_KIND_LABEL[p.track.kind]).slice(0, 190)
    const html = p.bodyHtml.slice(0, 400_000)
    await prisma.mailThread.create({
      data: {
        bookingRef: booking?.ref ?? null,
        subject: p.subject.slice(0, 2000),
        toAddresses: p.to.join(', '),
        ccAddresses: p.cc.join(', '),
        conversationId: p.handles?.conversationId?.slice(0, 190) ?? null,
        internetMessageId: p.handles?.internetMessageId?.slice(0, 190) ?? null,
        graphMessageId: p.handles?.graphMessageId?.slice(0, 255) ?? null,
        mailboxUser: p.sender.slice(0, 320),
        status: p.error ? 'FAILED' : 'SENT',
        error: p.error ? p.error.slice(0, 2000) : null,
        sentByName: label,
        sentByEmail: `${SYSTEM_SENDER_PREFIX}${p.track.kind}`,
        operationCountry: booking?.country ?? null,
        lastMessageAt: now,
        lastSyncedAt: now,
        messages: {
          create: {
            direction: 'OUT',
            graphId: null,
            internetMessageId: p.handles?.internetMessageId?.slice(0, 190) ?? null,
            fromAddress: p.sender.slice(0, 320),
            fromName: label,
            toAddresses: p.to.join(', '),
            ccAddresses: p.cc.join(', '),
            subject: p.subject.slice(0, 2000),
            bodyHtml: html,
            bodyText: htmlToPlain(html).slice(0, 100_000),
            hasAttachments: p.hasAttachments,
            isRead: true,
            sentAt: now,
          },
        },
      },
    })
  } catch (err) {
    console.warn('[ai-mails] system mail sent but not recorded:', err instanceof Error ? err.message : err)
  }
}
