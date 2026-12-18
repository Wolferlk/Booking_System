/**
 * Agenda Release — the sender. Replaces the old "email every D-3 arrival" job:
 * only an agenda TE has CONFIRMED (the slide-to-confirm seal) ever goes to the
 * guest, by email and WhatsApp. See ./shared.ts for the full rule.
 *
 * Safety:
 *   • Fresh seal read right before sending; a chart that drifted from the
 *     confirmed fingerprint is NOT sent (held until TE re-confirms).
 *   • Per-booking claim + global tick lock, so two servers (or a laptop with
 *     the live .env) never double-send.
 *   • Test bookings, guest-automation-off and B2B flight-only bookings never send.
 *   • A channel staff already used for this same confirmed chart is skipped.
 *   • At most MAX_SENDS_PER_TICK bookings per tick; failures retry 3× / 30 min.
 */
import { prisma } from '@/lib/prisma'
import { agendaSealFor, chartFingerprint, noteHeld } from '@/lib/agenda-confirm'
import { AGENDA_INCLUDE, buildAgendaEmailHtml, buildAgendaFileName } from '@/lib/agenda-mailer'
import { generateAgendaPdf } from '@/lib/generate-agenda-pdf'
import { agendaPdfForSend } from '@/lib/agenda-page-pdf'
import { sendMailViaGraph } from '@/lib/send-mail'
import { sendBookingDocTemplate } from '@/lib/booking-details-template'
import { resolveFallbackRecipients } from '@/lib/reconfirmation/fallback'
import { logBookingEvent } from '@/lib/booking-logs'
import {
  FAILURE_RETRY_MS, MAX_FAILURES, RELEASE_WA_TAG, TRIGGER_LABEL, coveredBy, legacySentKey, sameDigits, shiftYmd,
  type ReleaseSend, type ReleaseTrigger, type ReleaseWa,
} from './shared'
import {
  RELEASE_BOOKING_SELECT, addReleaseEvent, buildViews, getReleaseEngine, getReleaseSettings, readRecord, saveRecord,
  writeReleaseEngine, type ReleaseRow,
} from './store'

const MAX_SENDS_PER_TICK = 10
const CLAIM_MS = 10 * 60_000
const CANCELLED = ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT']

export interface ReleaseTickResult {
  enabled: boolean
  checked: number
  sent: number
  held: number
  failed: number
  skipped: string | null
  dryRun: boolean
  /** dryRun: what would go now. */
  wouldSend: { ref: string; trigger: ReleaseTrigger | null; to: string }[]
  errors: string[]
}

let busy = false

/** One sweep. `onlyRef` narrows it to one booking (used right after TE confirms). */
export async function runAgendaRelease(opts: { dryRun?: boolean; by?: string; onlyRef?: string } = {}): Promise<ReleaseTickResult> {
  const settings = await getReleaseSettings()
  const out: ReleaseTickResult = { enabled: settings.enabled, checked: 0, sent: 0, held: 0, failed: 0, skipped: null, dryRun: !!opts.dryRun, wouldSend: [], errors: [] }
  if (!settings.enabled) return { ...out, skipped: 'switched off' }
  if (!opts.onlyRef && busy) return { ...out, skipped: 'a tick is already running' }

  const engine = await getReleaseEngine()
  if (!opts.onlyRef && !opts.dryRun && engine.lockUntil && Date.parse(engine.lockUntil) > Date.now()) return { ...out, skipped: 'locked by another run' }
  if (!opts.onlyRef && !opts.dryRun) {
    busy = true
    await writeReleaseEngine({ ...engine, lockUntil: new Date(Date.now() + 5 * 60_000).toISOString() }).catch(() => {})
  }

  try {
    const today = new Date().toISOString().slice(0, 10)
    const bookings = await prisma.booking.findMany({
      where: {
        ...(opts.onlyRef ? { bookingRef: opts.onlyRef } : {
          arrivalDate: { gte: new Date(`${shiftYmd(today, -1)}T00:00:00.000Z`), lte: new Date(`${shiftYmd(today, settings.leadDays + 2)}T23:59:59.999Z`) },
        }),
        status: { notIn: CANCELLED as never[] },
        cancelledAt: null,
      },
      select: RELEASE_BOOKING_SELECT,
      orderBy: { arrivalDate: 'asc' },
    })
    const rows = await buildViews(bookings as never, settings)
    out.checked = rows.length

    for (const row of rows) {
      if (row.state === 'HELD') {
        out.held++
        if (!opts.dryRun && !row.heldSince) await markHeld(row).catch(() => {})
        continue
      }
      if (!row.sendNow) continue
      if (opts.dryRun) {
        out.wouldSend.push({ ref: row.ref, trigger: row.trigger, to: recipientsText(row) })
        continue
      }
      if (out.sent + out.failed >= MAX_SENDS_PER_TICK) break
      const r = await deliverRelease(row.ref, row.trigger ?? 'd3', opts.by ?? 'auto').catch(err => ({ ok: false, message: err instanceof Error ? err.message : String(err) }))
      if (r.ok) out.sent++
      else { out.failed++; out.errors.push(`${row.ref}: ${r.message}`) }
    }
  } finally {
    if (!opts.onlyRef && !opts.dryRun) {
      busy = false
      const summary = `checked ${out.checked} · sent ${out.sent} · held ${out.held} (not confirmed)${out.failed ? ` · ${out.failed} failed` : ''}`
      await writeReleaseEngine({ lastTickAt: new Date().toISOString(), lastSummary: summary, lockUntil: null }).catch(() => {})
      // The Admin → Schedules page reads this date.
      const d = new Date().toISOString().slice(0, 10)
      await prisma.systemSetting.upsert({
        where: { key: 'agenda_auto_email_last_run_date' }, update: { value: d }, create: { key: 'agenda_auto_email_last_run_date', value: d },
      }).catch(() => {})
    }
  }
  return out
}

function recipientsText(row: ReleaseRow): string {
  return [row.recipients.email, ...row.recipients.whatsapp.map(w => `+${w.phone}`)].filter(Boolean).join(', ')
}

/** First sighting of "due but not confirmed": logged once, and shown on the seal card. */
async function markHeld(row: ReleaseRow): Promise<void> {
  const rec = await readRecord(row.ref)
  if (rec.heldSince) return
  rec.heldSince = new Date().toISOString()
  addReleaseEvent(rec, 'held', `D-${row.settings.leadDays} reached — guest agenda held: TE has not confirmed the agenda`)
  await saveRecord(rec)
  await logBookingEvent({
    bookingRef: row.ref, section: 'agenda', action: 'release_held', source: 'system', status: 'skipped',
    summary: 'Guest agenda send held — the agenda is not confirmed by Travel Experience yet',
  })
}

/**
 * Send the confirmed agenda for one booking now. Used by the sweep, by the
 * confirm slider (late confirmation) and by "Send now" on the agenda page.
 */
export async function deliverRelease(ref: string, trigger: ReleaseTrigger, by: string): Promise<{ ok: boolean; message: string; send?: ReleaseSend }> {
  const settings = await getReleaseSettings()

  // ── 1. Confirmed, and still the confirmed chart? ──
  const seal = await agendaSealFor(ref)
  if (!seal) return { ok: false, message: 'The agenda is not confirmed — nothing is sent to the guest until TE confirms it.' }
  const fp = await chartFingerprint(ref)
  if (!fp || !fp.count) return { ok: false, message: 'The chart is empty.' }
  if (seal.fingerprint && fp.fingerprint !== seal.fingerprint) {
    await noteHeld(ref, 'Guest agenda send', 'The chart differs from the confirmed one — not sent. Re-confirm it to release.')
    return { ok: false, message: 'The chart changed after it was confirmed — re-confirm it on the agenda page, then it goes.' }
  }

  // ── 2. Claim ──
  const rec = await readRecord(ref)
  if (rec.claim && Date.now() - Date.parse(rec.claim.at) < CLAIM_MS) return { ok: false, message: 'A send for this booking is already in progress.' }
  if (trigger !== 'send-now' && rec.failures >= MAX_FAILURES && rec.sends[0] && !rec.sends[0].email?.ok && !rec.sends[0].whatsapp.some(w => w.ok)) {
    return { ok: false, message: 'Gave up after 3 failed tries — use Send now.' }
  }
  if (trigger !== 'send-now' && rec.lastFailureAt && Date.now() - Date.parse(rec.lastFailureAt) < FAILURE_RETRY_MS) {
    return { ok: false, message: 'Waiting before the next retry.' }
  }
  rec.claim = { at: new Date().toISOString(), by }
  await saveRecord(rec)

  try {
    const booking = await prisma.booking.findUnique({ where: { bookingRef: ref }, include: AGENDA_INCLUDE })
    if (!booking) return { ok: false, message: 'Booking not found' }

    // ── 3. Who ──
    const rcpt = await resolveFallbackRecipients(booking, [])
    if (rcpt.testBooking) return { ok: false, message: 'Test booking — nothing is sent to the guest.' }
    const covered = coveredBy(rec.manual, seal.fingerprint)
    const skipped: string[] = []
    let emailTo: string | null = settings.email ? rcpt.email.to : null
    if (!settings.email) skipped.push('Email switched off in settings')
    if (emailTo && covered.some(c => c.channel === 'email' && c.to.trim().toLowerCase() === emailTo!.toLowerCase()) && trigger !== 'send-now') {
      skipped.push(`Email — ${emailTo} already got this confirmed agenda by hand`)
      emailTo = null
    }
    let waTargets = settings.whatsapp ? rcpt.whatsapp : []
    if (!settings.whatsapp) skipped.push('WhatsApp switched off in settings')
    if (trigger !== 'send-now') {
      waTargets = waTargets.filter(t => {
        const dup = covered.some(c => c.channel === 'whatsapp' && sameDigits(c.to, t.phone))
        if (dup) skipped.push(`WhatsApp +${t.phone.replace(/\D/g, '')} — already got it by hand`)
        return !dup
      })
    }
    if (!emailTo && !waTargets.length) {
      if (skipped.length) {
        addReleaseEvent(rec, 'skipped', skipped.join(' · '))
        rec.claim = null
        await saveRecord(rec)
        return { ok: true, message: 'Nothing left to send — every recipient already has this agenda.' }
      }
      return { ok: false, message: 'No email or WhatsApp to send to.' }
    }

    // ── 4. The PDF (one render for every channel) ──
    // The same document as the agenda page's "Download with all details"
    // (user, 18 Dec 2026): the page copy drawn in the browser when current,
    // else the server-made PDF with all details (lib/agenda-page-pdf). Only an
    // explicit Drivers = None setting still sends a copy without drivers.
    const items = booking.tourAgenda?.items ?? []
    let pdfSource: ReleaseSend['pdfSource']
    let pdf: Buffer
    if (settings.drivers === 'NONE') {
      pdf = await generateAgendaPdf(booking.bookingRef, booking as never, items as never, false)
      pdfSource = 'system-no-drivers'
    } else {
      const picked = await agendaPdfForSend(booking.bookingRef, booking, items)
      pdf = picked.buffer
      pdfSource = picked.source
    }
    const filename = buildAgendaFileName(booking)
    const isUpdate = trigger === 'update'
    const refLabel = booking.isNumber?.trim() || booking.bookingRef

    // ── 5. Email ──
    let email: ReleaseSend['email'] = null
    if (emailTo) {
      try {
        await sendMailViaGraph({
          to: emailTo,
          cc: rcpt.email.cc,
          audience: 'guest',
          track: { kind: 'agenda', bookingRef: booking.bookingRef, label: 'Agenda release (auto)' },
          subject: `${isUpdate ? 'Updated ' : ''}Tour Confirmation — ${refLabel}`,
          bodyHtml: buildAgendaEmailHtml(booking, isUpdate
            ? 'Your agenda has been updated. Please use this version — it replaces the one we sent earlier.'
            : undefined),
          attachment: { name: filename, contentType: 'application/pdf', buffer: pdf },
        })
        email = { to: emailTo, cc: rcpt.email.cc, ok: true, source: rcpt.email.source }
      } catch (err) {
        email = { to: emailTo, cc: rcpt.email.cc, ok: false, source: rcpt.email.source, error: (err instanceof Error ? err.message : String(err)).slice(0, 240) }
      }
    }

    // ── 6. WhatsApp ──
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim() || '').replace(/\/+$/, '') || undefined
    const whatsapp: ReleaseWa[] = []
    const guestName = booking.passengers?.[0]?.name ?? 'Guest'
    for (const t of waTargets) {
      const phone = t.phone.replace(/\D/g, '')
      try {
        const sent = await sendBookingDocTemplate({
          bookingRef: booking.bookingRef,
          to: phone,
          document: { buffer: pdf, filename, mimeType: 'application/pdf' },
          attachedLabel: `${isUpdate ? 'Updated ' : ''}Confirmed Agenda (PDF)`,
          note: isUpdate
            ? 'Your agenda was updated — please use this version. Reply here if anything needs a change.'
            : 'Your confirmed tour agenda. Please check the timings and reply here if anything needs a change.',
          senderName: `${t.who === 'agent' ? 'Agent' : 'Guest'} · ${t.who === 'agent' ? (booking.agent ?? 'Agent') : guestName}`,
          tag: RELEASE_WA_TAG,
          baseUrl,
        })
        whatsapp.push({ who: t.who, phone, ok: true, waMessageId: sent.waMessageId })
      } catch (err) {
        whatsapp.push({ who: t.who, phone, ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 240) })
      }
    }

    // ── 7. Record ──
    const send: ReleaseSend = {
      at: new Date().toISOString(), by, trigger,
      fingerprint: seal.fingerprint, confirmedBy: seal.by?.name ?? null, confirmedAt: seal.at,
      items: fp.count, email, whatsapp, skipped, pdfSource,
    }
    const reached = !!email?.ok || whatsapp.some(w => w.ok)
    const fresh = await readRecord(ref) // pick up a manual send recorded meanwhile
    fresh.sends.unshift(send)
    fresh.heldSince = null
    if (reached) { fresh.failures = 0; fresh.lastFailureAt = null }
    else { fresh.failures += 1; fresh.lastFailureAt = send.at }
    const line = [
      email ? `email ${email.ok ? '✓' : '✗'} ${email.to}` : null,
      ...whatsapp.map(w => `WhatsApp ${w.ok ? '✓' : '✗'} +${w.phone}`),
    ].filter(Boolean).join(' · ')
    addReleaseEvent(fresh, reached ? 'sent' : 'failed', `${TRIGGER_LABEL[trigger]} — ${line}`)
    fresh.claim = null
    await saveRecord(fresh)
    if (reached) {
      await prisma.systemSetting.upsert({
        where: { key: legacySentKey(booking.bookingRef) }, update: { value: send.at }, create: { key: legacySentKey(booking.bookingRef), value: send.at },
      }).catch(() => {})
    }
    await logBookingEvent({
      bookingRef: booking.bookingRef, section: 'agenda', action: reached ? 'release_sent' : 'release_failed',
      source: by === 'auto' ? 'system' : 'user', status: reached ? 'ok' : 'failed',
      summary: `${reached ? 'Confirmed agenda sent to the guest' : 'Confirmed agenda send failed'} · ${TRIGGER_LABEL[trigger]}`,
      reason: line,
      actor: by === 'auto' ? null : { name: by },
    })
    return { ok: reached, message: reached ? `Sent — ${line}` : `Every channel failed — ${line}`, send }
  } finally {
    // Release the claim on every early return too.
    const r = await readRecord(ref).catch(() => null)
    if (r?.claim) { r.claim = null; await saveRecord(r).catch(() => {}) }
  }
}

/**
 * Right after TE confirms: if the booking is already inside the send window
 * (D-3 has come, or the agenda was re-confirmed with changes after a send),
 * release it now instead of waiting for the next sweep. Fire-and-forget.
 */
export function releaseAfterConfirm(ref: string): void {
  void runAgendaRelease({ onlyRef: ref, by: 'auto' })
    .then(r => { if (r.sent || r.errors.length) console.log(`[agenda-release] ${ref} after confirm — sent ${r.sent}${r.errors.length ? `, ${r.errors.join('; ')}` : ''}`) })
    .catch(err => console.error(`[agenda-release] ${ref} after confirm:`, err instanceof Error ? err.message : err))
}
