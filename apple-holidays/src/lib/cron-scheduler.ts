import { prisma } from './prisma'
import {
  getConfiguredMailboxes,
  extractEmailSourceTextForUser,
  autoSubscribe,
} from './mail-processor'
import { processMailboxEmail } from './incoming-mail-automation'
import { getLessCreditModeEnabled, RECENT_MAIL_WINDOW_MINUTES } from './mail-mode'
import { AUTO_MAIL_HARD_DISABLED, ONEDRIVE_AUTO_POLL_HARD_DISABLED } from './automation-switches'
import {
  upsertCachedMailMessage,
  syncMailboxEmailsToDb,
  listUnprocessedDbEmails,
} from './mail-cache'
import { fetchImapPayableEmails, fetchImapAttachments, IMAP_PNL_USER } from './imap-pnl'
import { startImapIdleWatcher } from './imap-idle-watcher'
import type { ProcessedEmail } from './mail-processor'

// ─────────────────────────────────────────────────────────────────────────────
// Individual email processor — same dedup + error pattern as the cron route
// ─────────────────────────────────────────────────────────────────────────────

async function processOne(
  email: ProcessedEmail,
  mailboxUser: string,
  kind: 'TOUR_CONFIRMATION' | 'PNL',
) {
  const dedupKey = `processed_email_${email.graphId}`
  const already = await prisma.systemSetting.findUnique({ where: { key: dedupKey } })
  if (already) return 'skipped'

  await upsertCachedMailMessage({ email, mailboxUser, mailboxKind: kind, status: 'RECEIVED' }).catch(() => {})

  const { rawText, attachments } = await extractEmailSourceTextForUser(mailboxUser, email)
  const result = await processMailboxEmail({ ...email, rawBody: rawText }, kind, attachments)

  if (result.status === 'PNL_WAITING') {
    // No matching TQ booking yet — store as WAITING so the next cron retries it
    // Do NOT write the dedup key, allowing future re-processing when TQ arrives
    await upsertCachedMailMessage({
      email, mailboxUser, mailboxKind: kind,
      bookingRef: result.bookingRef, status: 'WAITING',
    }).catch(() => {})
    console.log(`[Scheduler] PNL Tour No ${result.bookingRef} — waiting for TQ, will retry`)
    return 'waiting'
  }

  await prisma.systemSetting.upsert({
    where:  { key: dedupKey },
    update: { value: `${result.bookingRef}|${new Date().toISOString()}` },
    create: { key: dedupKey, value: `${result.bookingRef}|${new Date().toISOString()}` },
  })
  await upsertCachedMailMessage({
    email, mailboxUser, mailboxKind: kind,
    bookingRef: result.bookingRef, status: 'PROCESSED',
    processedAt: new Date().toISOString(),
  }).catch(() => {})

  console.log(`[Scheduler] ✓ ${kind} → booking ${result.bookingRef}`)
  return 'processed'
}

// ─────────────────────────────────────────────────────────────────────────────
// Graph mailbox batch (TQ + PNL via Microsoft Graph)
// ─────────────────────────────────────────────────────────────────────────────

async function runGraphMailboxes(lessCreditMode: boolean, cutoffMs: number) {
  const mailboxes = getConfiguredMailboxes()

  for (const mailbox of mailboxes) {
    await syncMailboxEmailsToDb({
      mailboxUser: mailbox.user,
      mailboxKind:  mailbox.kind,
      limit:        50,
      folder:       'inbox',
    }).catch(() => {})

    const dbEmails = await listUnprocessedDbEmails(mailbox.user, 25).catch(() => [] as ProcessedEmail[])
    const scoped = lessCreditMode
      ? dbEmails.filter(e => Date.now() - new Date(e.date).getTime() <= cutoffMs)
      : dbEmails

    for (const email of scoped) {
      try {
        await processOne(email, mailbox.user, mailbox.kind)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[Scheduler] Graph ${mailbox.kind} failed (${email.graphId}):`, msg)
        await upsertCachedMailMessage({ email, mailboxUser: mailbox.user, mailboxKind: mailbox.kind, status: 'ERROR' }).catch(() => {})
        await prisma.systemSetting.upsert({
          where:  { key: 'scheduler_last_error' },
          update: { value: `${new Date().toISOString()} | ${mailbox.user} | ${msg.slice(0, 500)}` },
          create: { key: 'scheduler_last_error', value: `${new Date().toISOString()} | ${mailbox.user} | ${msg.slice(0, 500)}` },
        })
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// IMAP payable mailbox (accounts.payable@aahaas.com) — PNL emails only
// ─────────────────────────────────────────────────────────────────────────────

async function runImapMailbox(lessCreditMode: boolean, cutoffMs: number) {
  if (!IMAP_PNL_USER) return

  // Skip if the same address is already handled by Graph
  const graphMailboxes = getConfiguredMailboxes()
  if (graphMailboxes.some(mb => mb.user === IMAP_PNL_USER)) return

  const emails = await fetchImapPayableEmails(25).catch(() => [])
  const scoped = lessCreditMode
    ? emails.filter(e => Date.now() - new Date(e.date).getTime() <= cutoffMs)
    : emails

  for (const email of scoped) {
    const dedupKey = `processed_email_${email.graphId}`
    const already = await prisma.systemSetting.findUnique({ where: { key: dedupKey } })
    if (already) continue

    try {
      await upsertCachedMailMessage({ email, mailboxUser: IMAP_PNL_USER, mailboxKind: 'PNL', status: 'RECEIVED' }).catch(() => {})

      const attachments = email.hasAttachments
        ? await fetchImapAttachments(email.graphId).catch(() => [])
        : []

      const result = await processMailboxEmail(email, 'PNL', attachments)

      if (result.status === 'PNL_WAITING') {
        await upsertCachedMailMessage({
          email, mailboxUser: IMAP_PNL_USER, mailboxKind: 'PNL',
          bookingRef: result.bookingRef, status: 'WAITING',
        }).catch(() => {})
        console.log(`[Scheduler] IMAP PNL Tour No ${result.bookingRef} — waiting for TQ, will retry`)
      } else {
        await prisma.systemSetting.upsert({
          where:  { key: dedupKey },
          update: { value: `${result.bookingRef}|${new Date().toISOString()}` },
          create: { key: dedupKey, value: `${result.bookingRef}|${new Date().toISOString()}` },
        })
        await upsertCachedMailMessage({
          email,
          mailboxUser: IMAP_PNL_USER,
          mailboxKind: 'PNL',
          bookingRef:  result.bookingRef,
          status:      'PROCESSED',
          processedAt: new Date().toISOString(),
        }).catch(() => {})
        console.log(`[Scheduler] ✓ IMAP PNL → booking ${result.bookingRef}`)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[Scheduler] IMAP PNL failed:', msg)
      await upsertCachedMailMessage({ email, mailboxUser: IMAP_PNL_USER, mailboxKind: 'PNL', status: 'ERROR' }).catch(() => {})
      await prisma.systemSetting.upsert({
        where:  { key: 'imap_scheduler_last_error' },
        update: { value: `${new Date().toISOString()} | ${IMAP_PNL_USER} | ${msg.slice(0, 500)}` },
        create: { key: 'imap_scheduler_last_error', value: `${new Date().toISOString()} | ${IMAP_PNL_USER} | ${msg.slice(0, 500)}` },
      })
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Top-level job runners
// ─────────────────────────────────────────────────────────────────────────────

async function jobProcessMailboxes() {
  if (AUTO_MAIL_HARD_DISABLED) {
    console.log('[Scheduler] auto mail reading permanently disabled in code — tick ignored')
    return
  }
  try {
    const mailSetting = await prisma.systemSetting.findUnique({ where: { key: 'auto_mail_enabled' } })
    if (mailSetting?.value !== 'true') {
      console.log('[Scheduler] process-mailboxes disabled — enable in Settings → Automation')
      return
    }
    console.log('[Scheduler] process-mailboxes started')
    const lessCreditMode = await getLessCreditModeEnabled()
    const cutoffMs = RECENT_MAIL_WINDOW_MINUTES * 60 * 1000
    await runGraphMailboxes(lessCreditMode, cutoffMs)
    await runImapMailbox(lessCreditMode, cutoffMs)
    console.log('[Scheduler] process-mailboxes done')
  } catch (err) {
    console.error('[Scheduler] process-mailboxes error:', err instanceof Error ? err.message : err)
  }
}

async function jobRenewWebhook() {
  console.log('[Scheduler] renew-webhook started')
  try {
    await autoSubscribe()
    console.log('[Scheduler] renew-webhook done')
  } catch (err) {
    console.error('[Scheduler] renew-webhook error:', err instanceof Error ? err.message : err)
  }
}

async function jobOneDrivePoll() {
  if (ONEDRIVE_AUTO_POLL_HARD_DISABLED) {
    console.log('[Scheduler] OneDrive auto-poll permanently disabled in code — tick ignored')
    return
  }
  try {
    const driveSetting = await prisma.systemSetting.findUnique({ where: { key: 'auto_onedrive_enabled' } })
    if (driveSetting?.value !== 'true') {
      console.log('[Scheduler] OneDrive poll disabled — enable in Settings → AI Token Controls')
      return
    }
    const { runOneDrivePoll } = await import('./onedrive-monitor')
    await runOneDrivePoll()
  } catch (err) {
    console.error('[Scheduler] OneDrive poll error:', err instanceof Error ? err.message : err)
  }
}

async function jobFeedbackSummary() {
  try {
    const { runAutoFeedbackSummaries } = await import('./send-feedback-summary')
    const result = await runAutoFeedbackSummaries()
    console.log(`[Scheduler] feedback-summary — sent: ${result.sent}, skipped: ${result.skipped}, errors: ${result.errors}`)
  } catch (err) {
    console.error('[Scheduler] feedback-summary error:', err instanceof Error ? err.message : err)
  }
}

async function jobCancellationMailWatch() {
  try {
    const { runCancellationMailWatch } = await import('./cancellation-mail-watcher')
    const r = await runCancellationMailWatch()
    if (r.sent || r.failed) {
      console.log(`[Scheduler] cancellation-mail — sent: ${r.sent}, failed: ${r.failed}, skipped: ${r.skipped}`)
    }
  } catch (err) {
    console.error('[Scheduler] cancellation-mail error:', err instanceof Error ? err.message : err)
  }
}

async function startAutoBookingCreateScheduler() {
  try {
    // node-cron scheduler: fires once daily at the configured time (default 04:00
    // AUTO_BOOKING_TZ). Started once at boot — no per-minute polling, timezone-aware,
    // with boot catch-up. Replaces the old setInterval + exact-minute-match approach.
    const { startAutoBookingScheduler } = await import('./auto-booking-scheduler')
    await startAutoBookingScheduler()
  } catch (err) {
    console.error('[Scheduler] auto-booking-create scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startAsImportCreateScheduler() {
  try {
    // node-cron scheduler: fires once daily at the configured time (default 06:00
    // AUTO_BOOKING_TZ) and imports yesterday's status-2 AppleSystem confirmations.
    // Started once at boot — timezone-aware, with boot catch-up.
    const { startAsImportScheduler } = await import('./as-import-scheduler')
    await startAsImportScheduler()
  } catch (err) {
    console.error('[Scheduler] as-import scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startAsWatchLiveScheduler() {
  try {
    // Near-realtime AppleSystem confirmation watch: a self-rescheduling timer that
    // sweeps a rolling create-date window every N minutes (configured in the UI)
    // and imports confirmations as they appear, instead of waiting for the 06:00
    // daily job. Idempotent — it can never duplicate an existing booking.
    const { startAsWatchScheduler } = await import('./as-watch-scheduler')
    await startAsWatchScheduler()
  } catch (err) {
    console.error('[Scheduler] as-watch scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startAsReconcileParityScheduler() {
  try {
    // AppleSystem parity reconciliation: every 15 min it re-lists the rolling
    // create-date window, imports any confirmation this system is missing,
    // refreshes any whose upstream row has been amended, and cancels any the
    // Apple System has withdrawn. The importers create; this one *verifies*.
    const { startAsReconcileScheduler } = await import('./as-reconcile-scheduler')
    await startAsReconcileScheduler()
  } catch (err) {
    console.error('[Scheduler] as-reconcile scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startB2cWatchLiveScheduler() {
  try {
    // Near-realtime Aahaas B2C watch: every N minutes (default 5) imports any
    // upcoming store order not yet in ops, instead of waiting for 00:30.
    // INSERT-only and idempotent on bookingRef.
    const { startB2cWatchScheduler } = await import('./b2c-watch-scheduler')
    await startB2cWatchScheduler()
  } catch (err) {
    console.error('[Scheduler] b2c-watch scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startB2cImportCreateScheduler() {
  try {
    // node-cron scheduler: fires once daily just after midnight (default 00:30
    // AUTO_BOOKING_TZ) and imports the Aahaas B2C orders booked that day whose
    // travel is still upcoming. Timezone-aware, with boot catch-up.
    const { startB2cImportScheduler } = await import('./b2c-import-scheduler')
    await startB2cImportScheduler()
  } catch (err) {
    console.error('[Scheduler] b2c-import scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startCustomerWhatsAppMessagingScheduler() {
  try {
    // node-cron scheduler: fires once daily at CUSTOMER_MSG_SEND_HOUR (default 18:00
    // = 6pm) in CUSTOMER_MSG_TZ. Started once at boot — timezone-aware, with boot
    // catch-up. Replaces the old setInterval(60s) + exact-minute-match approach.
    const { startCustomerWhatsAppScheduler } = await import('./customer-whatsapp-scheduler')
    await startCustomerWhatsAppScheduler()
  } catch (err) {
    console.error('[Scheduler] customer-messaging scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startPortalLinkWhatsAppMessagingScheduler() {
  try {
    // node-cron scheduler: fires once daily at PORTAL_MSG_SEND_HOUR (default 10:00)
    // in PORTAL_MSG_TZ and WhatsApps the customer trip-portal link — the welcome
    // the day after a booking is created, and the "ready to travel?" reminder
    // 3 days before arrival. Timezone-aware, with boot catch-up.
    const { startPortalLinkWhatsAppScheduler } = await import('./portal-link-whatsapp-scheduler')
    await startPortalLinkWhatsAppScheduler()
  } catch (err) {
    console.error('[Scheduler] portal-link WhatsApp scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startDriverLogAutoSendScheduler() {
  try {
    // node-cron scheduler: sends tomorrow's Sri Lanka Driver Advance Sheets at
    // DRIVER_LOG_SEND_HOUR (default 18:00 = 6pm the day before) in DRIVER_LOG_TZ
    // (Asia/Colombo). Backend-only — runs even with no user on the app. Gated by
    // the global driver_log_auto_send_enabled switch inside the run function.
    const { startDriverLogScheduler } = await import('./driver-log-scheduler')
    await startDriverLogScheduler()
  } catch (err) {
    console.error('[Scheduler] driver-log auto-send scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startDriverBriefReportSchedulerTask() {
  try {
    // node-cron scheduler: mails the D-3 → D-1 driver brief readiness report at
    // DRIVER_BRIEF_REPORT_HOUR (default 07:00) in DRIVER_BRIEF_REPORT_TZ
    // (Asia/Colombo). The once-a-day guard lives inside the run function, so
    // this and /api/cron/driver-brief-report can both be on.
    const { startDriverBriefReportScheduler } = await import('./driver-brief-report-scheduler')
    await startDriverBriefReportScheduler()
  } catch (err) {
    console.error('[Scheduler] driver-brief report scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startDriverAutoSchedulerTask() {
  try {
    // Driver-Auto: hourly node-cron tick that sends each country's open-trips
    // board link in its own morning window. Sends nothing unless a country's
    // autoSend switch is on (default off). Once-a-day guard is a UNIQUE index.
    const { startDriverAutoScheduler } = await import('./driver-auto/scheduler')
    await startDriverAutoScheduler()
  } catch (err) {
    console.error('[Scheduler] driver-auto scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startAgentDigestSchedulerTask() {
  try {
    // Agent Daily Digest: 5-minute node-cron tick; each rule sends at its own
    // local time, once a day, only when its autoSend switch is on (default off).
    const { startAgentDigestScheduler } = await import('./agent-digest/scheduler')
    await startAgentDigestScheduler()
  } catch (err) {
    console.error('[Scheduler] agent-digest scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startFileHandlerResolveSweepScheduler() {
  try {
    // Interval sweep: replaces the "30sundays Aahaas" placeholder file handler
    // with the real name from apple_quote_ai, for bookings created at least 10
    // minutes ago. Read-only against the quote DB; writes only fileHandler.
    const { startFileHandlerResolveScheduler } = await import('./file-handler-resolve-scheduler')
    startFileHandlerResolveScheduler()
  } catch (err) {
    console.error('[Scheduler] file-handler resolve scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startAgendaAutoGenerateTask() {
  try {
    // Movement chart auto-generate: a 30 s sweep that builds the chart for every
    // new booking about a minute after it lands (Apple System / B2C / manual),
    // so nobody waits on the spinner when they open the agenda. Only ever fills
    // an empty chart. Switch: ai_auto_agenda_generate (Settings → AI Token Controls).
    const { startAgendaAutoGenerateScheduler } = await import('./agenda-auto-generate-scheduler')
    startAgendaAutoGenerateScheduler()
  } catch (err) {
    console.error('[Scheduler] agenda auto-generate scheduler error:', err instanceof Error ? err.message : err)
  }
}

async function startAgendaFlightTimeTask() {
  try {
    const { startAgendaFlightTimeScheduler } = await import('./agenda-flight-time-scheduler')
    startAgendaFlightTimeScheduler()
  } catch (err) {
    console.error('[Scheduler] agenda flight-time sweep error:', err instanceof Error ? err.message : err)
  }
}

async function startAgendaAutoEmailScheduler() {
  try {
    // Agenda Release sweep (every 10 min): sends the CONFIRMED agenda (TE seal)
    // by email + WhatsApp from D-3 09:00 guest time, or as soon as TE confirms
    // late. Unconfirmed agendas are held. Gated by auto_agenda_email_enabled.
    const { startAgendaAutoSendScheduler } = await import('./agenda-auto-send-scheduler')
    await startAgendaAutoSendScheduler()
  } catch (err) {
    console.error('[Scheduler] agenda auto-email scheduler error:', err instanceof Error ? err.message : err)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ── Master switch ─────────────────────────────────────────────────────────────
const CRON_ENABLED = true

// ─────────────────────────────────────────────────────────────────────────────
// Scheduler entry point — called once from instrumentation.ts on server boot
// ─────────────────────────────────────────────────────────────────────────────

let started = false

export function startCronJobs() {
  if (!CRON_ENABLED) {
    console.log('[Scheduler] Hard-disabled — set CRON_ENABLED = true to re-enable')
    return
  }
  if (started) return
  started = true

  const TWO_MIN    = 2  * 60  * 1000
  const THREE_MIN  = 3  * 60  * 1000
  const FIVE_MIN   = 5  * 60  * 1000
  const SIX_HRS    = 6  * 3600 * 1000
  const TWELVE_HRS = 12 * 3600 * 1000

  // IMAP IDLE watcher — real-time push for accounts.payable@aahaas.com
  // Starts immediately; the 5-min cron below acts as a safety-net fallback.
  startImapIdleWatcher()

  // Delayed first runs so the server is fully ready before processing starts
  setTimeout(() => { jobRenewWebhook() },     15_000)   // 15 s after boot
  if (!AUTO_MAIL_HARD_DISABLED)          setTimeout(() => { jobProcessMailboxes() }, 30_000)   // 30 s after boot
  if (!ONEDRIVE_AUTO_POLL_HARD_DISABLED) setTimeout(() => { jobOneDrivePoll() },     60_000)   // 60 s after boot — OneDrive first run
  setTimeout(() => { jobCancellationMailWatch() }, 45_000)   // 45 s after boot

  // Auto-booking-create: node-cron daily job (timezone-aware, boot catch-up).
  // Started once at boot instead of a per-minute interval.
  void startAutoBookingCreateScheduler()

  // AppleSystem confirmations auto-import: node-cron daily job at 06:00
  // (timezone-aware, boot catch-up). Imports yesterday's status-2 confirmations.
  void startAsImportCreateScheduler()

  // AppleSystem live confirmation watch: interval-based sweep (default every 15
  // min, off until switched on in New Booking - AppleSystem > Live Watch) that
  // creates bookings within minutes of a confirmation rather than next morning.
  void startAsWatchLiveScheduler()

  // AppleSystem parity reconciliation: every 15 min, re-check the rolling
  // create-date window against AppleSystem and repair every way the two can
  // disagree — missing bookings imported, amended ones refreshed, withdrawn
  // ones cancelled. This is the job that guarantees no confirmation is missed;
  // the watch above is the fast path, this is the one that checks its work.
  void startAsReconcileParityScheduler()

  // AppleSystem daily cancellation check: once a day (default 07:00 Asia/Colombo)
  // finds quotations created in the last 2 days that AppleSystem now shows at
  // status 3, and sends each booking we hold for one to accounts as "requested
  // to cancel". Never cancels by itself. Amplify: /api/cron/as-cancel-sweep.
  void import('./as-cancel-sweep')
    .then((m) => m.startCancelSweepScheduler())
    .catch((err) => console.error('[Scheduler] as-cancel-sweep scheduler error:', err instanceof Error ? err.message : err))

  // Aahaas B2C order auto-import: node-cron daily job just after midnight
  // (timezone-aware, boot catch-up). Imports today's orders with upcoming travel.
  void startB2cImportCreateScheduler()

  // Aahaas B2C live watch: imports new store orders within minutes.
  void startB2cWatchLiveScheduler()

  // Customer WhatsApp messaging: node-cron daily job at 6pm (timezone-aware, boot
  // catch-up). Started once at boot instead of a per-minute interval.
  void startCustomerWhatsAppMessagingScheduler()

  // Customer trip-portal link on WhatsApp: node-cron daily job at 10am — welcome
  // the day after booking creation, "ready to travel?" 3 days before arrival.
  void startPortalLinkWhatsAppMessagingScheduler()

  // Driver Log auto-send: node-cron daily job at 6pm Sri Lanka (day before tour),
  // timezone-aware with boot catch-up. Backend-only, gated by a global switch.
  void startDriverLogAutoSendScheduler()
  void startDriverBriefReportSchedulerTask()
  void startDriverAutoSchedulerTask()
  void startAgentDigestSchedulerTask()

  // 30 Sundays placeholder file handler → the real handler from apple_quote_ai.
  // Interval sweep every 5 min over bookings created at least 10 min ago; the
  // quote row is written shortly after the booking lands, so it needs the delay.
  void startFileHandlerResolveSweepScheduler()

  // Tour-confirmation auto-email: node-cron daily job, sends the agenda PDF to
  // customers arriving in 3 days. Timezone-aware with boot catch-up.
  void startAgendaAutoEmailScheduler()

  // New booking → movement chart built in the background ~1 min later.
  void startAgendaAutoGenerateTask()

  // Flights added / corrected after the chart was built → its EMPTY airport
  // meeting times are filled from Settings → Airport Pickup Timings. Flight
  // writes are caught at once by a Prisma hook; this 5-min sweep is the net.
  void startAgendaFlightTimeTask()

  // Complaints hub: every 2 min pull new AI-call alerts, poor feedback forms and
  // AI-detected WhatsApp complaints into ops_complaints; page the owning team
  // when Settings → Auto alerts is on (default off). Idle until its tables exist.
  void import('./complaints/scheduler')
    .then(m => m.startComplaintScheduler())
    .catch(err => console.error('[Scheduler] complaints sweep error:', err instanceof Error ? err.message : err))

  // VN Suppliers: every 10 min read supplier email replies (OpenAI approve /
  // reject per Settings) + the supplier workbook once a day. Never emails a
  // supplier. Idle until its tables exist / while switched off.
  void import('./vn-services/scheduler')
    .then(m => m.startVnSupplierScheduler())
    .catch(err => console.error('[Scheduler] VN suppliers sweep error:', err instanceof Error ? err.message : err))

  // AI Mails: every 5 min pull replies to every tracked mail thread (desk,
  // reconfirmation, agenda, guest automations …) into AI Mails. Read-only on
  // the mailbox; never sends. Settings key ai_mails_reply_sweep='false' stops it.
  void import('./ai-mails/scheduler')
    .then(m => m.startAiMailsReplyScheduler())
    .catch(err => console.error('[Scheduler] AI Mails reply sweep error:', err instanceof Error ? err.message : err))

  // Reconfirmation desk: every 2 min read AI reconfirmation-call results back;
  // with Settings → Automatic ON (default OFF) also open D-7 cases, place up to
  // 3 AI tries and send the final agenda by email + WhatsApp when they fail.
  void import('./reconfirmation/scheduler')
    .then(m => m.startReconfirmScheduler())
    .catch(err => console.error('[Scheduler] reconfirmation engine error:', err instanceof Error ? err.message : err))

  // DoubleTick booking groups: every minute copy the guest's automatic WhatsApp
  // messages (pre / on / post tour) into the booking's DoubleTick group. Idle
  // until DOUBLETICK_API_KEY, its tables and the desk switch are all in place.
  void import('./doubletick/scheduler')
    .then(m => m.startDoubleTickScheduler())
    .catch(err => console.error('[Scheduler] DoubleTick mirror error:', err instanceof Error ? err.message : err))

  // Auto mail reading and the OneDrive auto-poll are hard-disabled in code
  // (see automation-switches.ts) — don't even schedule their ticks, so no
  // repeating "disabled" noise ends up in the logs.
  if (!AUTO_MAIL_HARD_DISABLED)              setInterval(() => { jobProcessMailboxes() }, FIVE_MIN)
  if (!ONEDRIVE_AUTO_POLL_HARD_DISABLED)     setInterval(() => { jobOneDrivePoll() },     THREE_MIN)
  setInterval(() => { jobRenewWebhook() },         TWELVE_HRS)
  setInterval(() => { jobFeedbackSummary() },      SIX_HRS)
  // Cancellations approved in the Apple Accounts system land straight in the DB —
  // this picks the transition up and sends the cancellation notice.
  setInterval(() => { jobCancellationMailWatch() }, TWO_MIN)

  console.log('[Scheduler] Started — auto mail reading and OneDrive auto-poll are HARD-DISABLED in code (automation-switches.ts); webhook every 12 h, feedback summary every 6 h, cancellation mail watch every 2 min, auto-booking-create via node-cron daily (timezone-aware, boot catch-up), customer WhatsApp messaging via node-cron daily at 6pm (timezone-aware, boot catch-up)')
}
