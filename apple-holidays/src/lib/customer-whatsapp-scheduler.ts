/**
 * Customer WhatsApp scheduler — pure Node backend, no OS cron, no GCP / Vercel cron.
 *
 * A node-cron tick every 5 minutes, started once at server boot from
 * instrumentation.ts (via cron-scheduler.ts):
 *   1. runDueCustomerDailyBriefings() — every booking is briefed once its own send
 *      time has passed in the guest's timezone. The time is a setting (WhatsApp
 *      Auto tab) with a per-booking override (Customer WhatsApp panel), so there
 *      is no single fire time to schedule — each tick evaluates due-ness itself.
 *   2. runCustomerFeedbackRequest() — on departure day, once the feedback time
 *      (default 15:00, WhatsApp Auto tab) has passed in the guest's timezone.
 *
 * Catch-up is built in: the first tick after a restart sends anything already due.
 * Per-trip-day dedupe inside the briefing sweep and once-per-trip dedupe for the
 * feedback invite mean nothing double-sends, including alongside the HTTP routes.
 */
import * as cron from 'node-cron'
import type { ScheduledTask } from 'node-cron'
import { prisma } from '@/lib/prisma'
import {
  runDueCustomerDailyBriefings,
  runCustomerFeedbackRequest,
} from './customer-whatsapp-automation'
import { runGroupAutomations } from './wa-groups/server'

// Timezone the node-cron tick and the Schedules "last run" date use.
const TZ = process.env.CUSTOMER_MSG_TZ || 'Asia/Ho_Chi_Minh'

const SETTING_LAST_RUN_DATE = 'customer_whatsapp_last_run_date'

let task: ScheduledTask | null = null
let ticking = false

/** Today's date (YYYY-MM-DD) and minutes past midnight in the scheduler timezone. */
function nowInTz(): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date())
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '00'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')),
  }
}

/**
 * Departure-day feedback invite — every tick. Due-ness (departure day + feedback
 * time, default 15:00, in the guest's own timezone) and once-per-trip dedupe are
 * decided per booking inside runCustomerFeedbackRequest().
 */
async function maybeRunFeedback(): Promise<void> {
  const r = await runCustomerFeedbackRequest()
  if (r.sent === 0) return
  // Shown as "last run" on the Schedules page.
  const today = nowInTz().date
  await prisma.systemSetting.upsert({
    where:  { key: SETTING_LAST_RUN_DATE },
    update: { value: today },
    create: { key: SETTING_LAST_RUN_DATE, value: today },
  })
}

async function tick(): Promise<void> {
  if (ticking) return   // a slow sweep must not overlap the next one
  ticking = true
  try {
    await runDueCustomerDailyBriefings().catch(err =>
      console.error('[CustomerWhatsAppScheduler] daily-briefing error:', err instanceof Error ? err.message : err))
    await maybeRunFeedback().catch(err =>
      console.error('[CustomerWhatsAppScheduler] feedback-request error:', err instanceof Error ? err.message : err))
    // Issued tickets → guest WhatsApp, once a day at 14:30 Colombo (Tickets Sent).
    await import('./ticket-sends')
      .then(m => m.runDueTicketSends())
      .catch(err =>
        console.error('[CustomerWhatsAppScheduler] ticket-sends error:', err instanceof Error ? err.message : err))
    await runGroupAutomations().catch(err =>
      console.error('[CustomerWhatsAppScheduler] group automation error:', err instanceof Error ? err.message : err))
    // B2B guests whose WhatsApp came in with the booking (no staff save, so the
    // journey never started): ask them to allow calls + register AI calls as
    // arrival nears (guest-automation.ts runArrivalEngageSweep).
    await import('./guest-automation')
      .then(m => m.runArrivalEngageSweep())
      .catch(err =>
        console.error('[CustomerWhatsAppScheduler] arrival-engage sweep error:', err instanceof Error ? err.message : err))
    // Guests who have not tapped Allow on the call-permission request: up to
    // two reminders, 24 h apart (guest-automation.ts).
    await import('./guest-automation')
      .then(m => m.runGuestApprovalReminders())
      .catch(err =>
        console.error('[CustomerWhatsAppScheduler] approval-reminder error:', err instanceof Error ? err.message : err))
    // Guests' extra WhatsApp numbers: keep their AI-call registrations in step
    // with the main number (guest-extra-numbers.ts).
    await import('./guest-extra-numbers')
      .then(m => m.runExtraNumbersSync())
      .catch(err =>
        console.error('[CustomerWhatsAppScheduler] extra-numbers sync error:', err instanceof Error ? err.message : err))
  } finally {
    ticking = false
  }
}

/** Called once at server boot (instrumentation.ts → cron-scheduler). */
export async function startCustomerWhatsAppScheduler(): Promise<void> {
  try {
    if (task) return   // already started — idempotent
    task = cron.schedule('*/5 * * * *', () => { void tick() }, { timezone: TZ })
    console.log('[CustomerWhatsAppScheduler] scheduled every 5 min — briefings at each booking\'s send time')
    void tick()   // boot catch-up
  } catch (err) {
    console.error('[CustomerWhatsAppScheduler] start error:', err instanceof Error ? err.message : err)
  }
}
