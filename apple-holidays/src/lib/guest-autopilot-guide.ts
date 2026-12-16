/**
 * Guest Autopilot — "How it works" for ONE booking.
 *
 * Read-only. Turns the live settings (send times, master switches, the
 * booking's own switches) + the booking's AI-call plan on the call server +
 * its real dates into the list of everything that will happen to the guest
 * once a WhatsApp number is on the booking: which message / call, on which
 * date, at what guest-local time, and whether it is on, off or waiting.
 *
 * It describes what the senders do — it never sends anything itself. Keep it
 * in step with: guest-automation.ts (allow request + reminders + AI-call
 * registration), portal-link-whatsapp(.ts|-scheduler.ts), agenda-release/,
 * reconfirmation/, customer-whatsapp-automation.ts (daily plan + feedback),
 * guest-email-automation.ts.
 */
import { prisma } from '@/lib/prisma'
import { getGuestAutoSwitches, SETTING_ENGAGE_ON_ASSIGN } from '@/lib/guest-auto-switches'
import { MAX_REMINDERS } from '@/lib/guest-automation'
import {
  SETTING_DAILY_BRIEFING, SETTING_FEEDBACK_REQUEST, getDefaultBriefingTime, getFeedbackRequestTime,
  getBookingBriefingTime, briefingTargetsSameDay, briefingTimezone,
} from '@/lib/customer-whatsapp-automation'
import { SETTING_PORTAL_WELCOME, SETTING_PORTAL_REMINDER } from '@/lib/portal-link-whatsapp'
import { getReleaseSettings } from '@/lib/agenda-release/store'
import { getSettings as getReconfirmSettings } from '@/lib/reconfirmation/store'
import { readAgendaSeal } from '@/lib/agenda-confirm'
import { getEffectiveGate } from '@/lib/agenda-gate'
import { guestEmailFeatureOn } from '@/lib/guest-email-automation'
import { isTestBookingForGuestMessages } from '@/lib/test-bookings'
import { getFlightOnlyMark } from '@/lib/b2b-flight-only'
import { teGet } from '@/lib/te/te-api'
import { DEFAULT_AI_CALL_TIME } from '@/lib/te/call-defaults'

export type GuideChannel = 'whatsapp' | 'call' | 'email' | 'system'
export type GuidePhase = 'setup' | 'before' | 'during' | 'after'
export type GuideState = 'on' | 'off' | 'waits'

export interface GuideStep {
  id: string
  phase: GuidePhase
  channel: GuideChannel[]
  title: string
  /** When, in words: "Day after booking · 10:00". */
  when: string
  /** First (or only) date it happens, YYYY-MM-DD, when known. */
  date: string | null
  /** Last date, for a daily step. */
  dateTo?: string | null
  detail: string
  state: GuideState
  /** Why off / what it waits for. */
  note?: string | null
}

export interface AutopilotGuide {
  bookingRef: string
  timezone: string
  today: string
  arrival: string | null
  departure: string | null
  createdAt: string
  blocked: string | null
  switches: { messages: boolean; calls: boolean; emails: boolean }
  emailFeature: boolean
  agendaConfirmed: { by: string | null; at: string | null } | null
  aiPlanSource: 'call-server' | 'default'
  steps: GuideStep[]
}

const DAY = 86_400_000
const ymd = (d: Date) => d.toISOString().slice(0, 10)
const shift = (day: string, n: number) => ymd(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY))
const pad = (n: number) => String(n).padStart(2, '0')
const hh = (h: number) => `${pad(h)}:00`
/** The trip-page link job runs once a day on ONE clock for every country (portal-link-whatsapp-scheduler.ts). */
const PORTAL_TZ = process.env.PORTAL_MSG_TZ || process.env.CUSTOMER_MSG_TZ || 'Asia/Colombo'
const PORTAL_AT = `${pad(Number(process.env.PORTAL_MSG_SEND_HOUR ?? '10'))}:${pad(Number(process.env.PORTAL_MSG_SEND_MINUTE ?? '0'))}`
const portalClock = `${PORTAL_AT} ${PORTAL_TZ === 'Asia/Colombo' ? 'Sri Lanka time' : PORTAL_TZ}`

async function flag(key: string): Promise<boolean> {
  const row = await prisma.systemSetting.findUnique({ where: { key } }).catch(() => null)
  return row?.value !== 'false'   // absent = ON, like every sender
}

interface AiPlan {
  mode: string
  callTime: string
  reconfirm: { enabled: boolean; daysBefore: number; callTime: string | null }
  postTour: { enabled: boolean; daysAfter: number; callTime: string | null }
  status: string | null
}

/** The booking's own plan on the AI-call server; the registration defaults when it has none (yet). */
async function aiPlanFor(ref: string): Promise<{ plan: AiPlan; source: 'call-server' | 'default' }> {
  const fallback: AiPlan = {
    mode: 'agenda', callTime: DEFAULT_AI_CALL_TIME,
    reconfirm: { enabled: true, daysBefore: 5, callTime: null },
    postTour: { enabled: true, daysAfter: 3, callTime: null },
    status: null,
  }
  try {
    const raw = await Promise.race([
      teGet<Record<string, unknown>>(`services/${encodeURIComponent(ref)}`),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000)),
    ])
    const s = (raw?.service ?? raw?.data ?? null) as Record<string, unknown> | null
    if (!s) return { plan: fallback, source: 'default' }
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 5) : null)
    const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d)
    return {
      source: 'call-server',
      plan: {
        mode: String(s.schedule_mode ?? s.mode ?? 'agenda'),
        callTime: str(s.call_time) ?? DEFAULT_AI_CALL_TIME,
        reconfirm: { enabled: s.reconfirm_enabled !== false && s.reconfirm_enabled !== 0, daysBefore: num(s.reconfirm_days_before, 5), callTime: str(s.reconfirm_call_time) },
        postTour: { enabled: s.post_tour_enabled !== false && s.post_tour_enabled !== 0, daysAfter: num(s.post_tour_days_after, 3), callTime: str(s.post_tour_call_time) },
        status: typeof s.status === 'string' ? s.status : null,
      },
    }
  } catch {
    return { plan: fallback, source: 'default' }
  }
}

export async function buildAutopilotGuide(bookingRef: string): Promise<AutopilotGuide | null> {
  const b = await prisma.booking.findUnique({
    where: { bookingRef },
    select: { bookingRef: true, operationCountry: true, arrivalDate: true, departureDate: true, createdAt: true, status: true, contactEmail: true },
  })
  if (!b) return null

  const tz = briefingTimezone(b.operationCountry, b.bookingRef)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date())
  const arr = b.arrivalDate ? ymd(b.arrivalDate) : null
  const dep = b.departureDate ? ymd(b.departureDate) : null

  const [
    switches, engageOn, dailyOn, feedbackOn, welcomeOn, reminderOn, defaultTime, ownTime, feedbackTime,
    release, reconfirm, seal, emailFeature, isTest, flightOnly, ai, gate,
  ] = await Promise.all([
    getGuestAutoSwitches(bookingRef),
    flag(SETTING_ENGAGE_ON_ASSIGN),
    flag(SETTING_DAILY_BRIEFING),
    flag(SETTING_FEEDBACK_REQUEST),
    flag(SETTING_PORTAL_WELCOME),
    flag(SETTING_PORTAL_REMINDER),
    getDefaultBriefingTime(),
    getBookingBriefingTime(bookingRef).catch(() => null),
    getFeedbackRequestTime(),
    getReleaseSettings(),
    getReconfirmSettings(),
    readAgendaSeal(bookingRef).catch(() => null),
    guestEmailFeatureOn().catch(() => false),
    isTestBookingForGuestMessages(bookingRef).catch(() => false),
    getFlightOnlyMark(bookingRef).catch(() => null),
    aiPlanFor(bookingRef),
    getEffectiveGate().catch(() => null),
  ])

  const blocked =
    ['CANCELLED', 'PENDING_CANCELLATION'].includes(b.status) ? 'This booking is cancelled — nothing goes to the guest.'
      : isTest ? 'Test booking — nothing automatic goes to the guest.'
      : (flightOnly as { flightOnly?: boolean } | null)?.flightOnly ? 'B2B flight-only booking — automatic messages and AI calls are switched off.'
      : null

  const sealed = seal?.sealed ? { by: seal.by?.name ?? null, at: seal.at } : null
  const msgs = switches.messages
  const calls = switches.calls
  const offMsg = 'Auto messages is OFF for this booking'
  const offCall = 'Auto AI calls is OFF for this booking'
  const st = (global: boolean, own: boolean, ownNote: string, globalNote = 'Switched off in Settings'): Pick<GuideStep, 'state' | 'note'> =>
    !global ? { state: 'off', note: globalNote } : !own ? { state: 'off', note: ownNote } : { state: 'on', note: null }
  const emailToo = emailFeature && switches.emails !== false && !!b.contactEmail
  const plusEmail = (ch: GuideChannel[]) => (emailToo ? [...ch, 'email' as const] : ch)
  // Agenda gate (lib/agenda-gate.ts): with Reconfirmation → "Only after TE confirms
  // the agenda" ON, the Autopilot below waits for the seal (trips from the gate's start date).
  const gated = !!gate && !sealed && (!gate.fromArrival || (!!arr && arr >= gate.fromArrival))
  const WAIT = { state: 'waits' as const, note: 'Waits for TE to confirm the agenda' }
  const waitIf = (on: boolean, s: Pick<GuideStep, 'state' | 'note'>): Pick<GuideStep, 'state' | 'note'> =>
    on && gated && s.state === 'on' ? WAIT : s

  const steps: GuideStep[] = []

  // ── Setup: the moment a guest WhatsApp number is saved ──────────────────
  steps.push({
    id: 'allow', phase: 'setup', channel: ['whatsapp'],
    title: 'Call-permission request ("Allow calls")',
    when: 'Right after the number is saved',
    date: null,
    detail: 'WhatsApp asks the guest to allow calls from us, so the AI can ring them on WhatsApp. Skipped if they already allow calls.',
    ...st(engageOn, calls, offCall, 'Start-on-assign is switched off in Settings'),
  })
  steps.push({
    id: 'register', phase: 'setup', channel: ['system'],
    title: 'Registered for AI calls',
    when: 'Same moment',
    date: null,
    detail: `The booking is put on the AI-call server with its plan: daily check-in at ${ai.plan.callTime}, reconfirmation ${ai.plan.reconfirm.daysBefore} days before, post-tour call ${ai.plan.postTour.daysAfter} days after.`,
    ...st(engageOn, calls, offCall, 'Start-on-assign is switched off in Settings'),
  })
  steps.push({
    id: 'reminders', phase: 'setup', channel: ['whatsapp'],
    title: `Up to ${MAX_REMINDERS} reminders to allow calls`,
    when: 'Every 24 h while not allowed',
    date: null,
    detail: `Not allowed yet? A fresh request (or a template text if Meta's limit is hit) after 24 h and 48 h. After ${MAX_REMINDERS} reminders + 24 h with no answer it is marked "no response"; staff can restart it.`,
    ...st(engageOn, calls, offCall, 'Start-on-assign is switched off in Settings'),
  })
  const created = ymd(b.createdAt)
  steps.push({
    id: 'portal-welcome', phase: 'setup', channel: plusEmail(['whatsapp']),
    title: 'Trip-page link — Welcome',
    when: `Day after the booking is created · ${portalClock}`,
    date: shift(created, 1),
    detail: 'Approved WhatsApp template: "your booking is confirmed, follow live updates on this link" (login-free trip page). No guest number → it goes to the operations numbers to pass on.',
    ...st(welcomeOn, msgs, offMsg),
  })

  // ── Before the trip ─────────────────────────────────────────────────────
  if (arr) {
    const rcOn = reconfirm.enabled
    steps.push({
      id: 'reconfirm', phase: 'before', channel: ['call'],
      title: 'AI reconfirmation calls',
      when: rcOn
        ? `D-${reconfirm.leadDays} · ${reconfirm.callTimes.join(' → ')} guest time`
        : `D-${ai.plan.reconfirm.daysBefore}${ai.plan.reconfirm.callTime ? ` · ${ai.plan.reconfirm.callTime}` : ''}`,
      date: shift(arr, -(rcOn ? reconfirm.leadDays : ai.plan.reconfirm.daysBefore)),
      detail: rcOn
        ? `The AI rings the guest to reconfirm the tour: up to ${reconfirm.callTimes.length} tries, at ${reconfirm.callTimes.join(', ')} guest time (not answered → the next time). Answered → "tour reconfirmed" email with the call summary${reconfirm.callConfirmEmail ? '' : ' (off)'}. Never answered → the final agenda goes by ${[reconfirm.fallbackEmail && 'email', reconfirm.fallbackWhatsapp && 'WhatsApp'].filter(Boolean).join(' + ') || '—'} instead.`
        : 'The AI-call server rings the guest once to reconfirm the tour (the Reconfirmation desk is switched off, so the server\'s own plan is used).',
      ...(!calls ? { state: 'off' as const, note: offCall }
        : rcOn && reconfirm.requireConfirmedAgenda && !sealed ? { state: 'waits' as const, note: 'Waits for TE to confirm the agenda' }
        : !rcOn && !ai.plan.reconfirm.enabled ? { state: 'off' as const, note: 'Reconfirmation call is off in this booking\'s AI plan' }
        : !rcOn && gate?.tourCalls && gated ? WAIT
        : { state: 'on' as const, note: null }),
    })
    steps.push({
      id: 'agenda-d3', phase: 'before', channel: [...(release.whatsapp ? ['whatsapp' as const] : []), ...(release.email ? ['email' as const] : [])],
      title: 'Confirmed agenda (PDF)',
      when: `D-${release.leadDays} · from ${hh(release.sendFrom)} guest time`,
      date: shift(arr, -release.leadDays),
      detail: `The movement chart TE confirmed goes to the guest as a PDF (email + WhatsApp template). Confirmed late? It goes as soon as it is confirmed, up to D-${release.lastDay}, between ${hh(release.sendFrom)} and ${hh(release.sendUntil)}.${release.resendOnChange ? ' Re-confirmed with changes after it went out → the updated agenda goes once more.' : ''}`,
      ...(!release.enabled ? { state: 'off' as const, note: 'Switched off in Settings' }
        : !sealed ? { state: 'waits' as const, note: 'Waits for TE to confirm the agenda' }
        : { state: 'on' as const, note: null }),
    })
    steps.push({
      id: 'portal-reminder', phase: 'before', channel: plusEmail(['whatsapp']),
      title: 'Trip-page link — Ready to travel?',
      when: `D-3 · ${portalClock}`,
      date: shift(arr, -3),
      detail: 'Approved WhatsApp template: "are you ready to travel? here are the latest updated details" with the trip-page link.',
      ...waitIf(!!gate?.tripPageReminder, st(reminderOn, msgs, offMsg)),
    })
  }

  // ── During the trip ─────────────────────────────────────────────────────
  if (arr && dep) {
    const time = ownTime && ownTime !== 'OFF' ? ownTime : defaultTime
    const sameDay = briefingTargetsSameDay(time)
    steps.push({
      id: 'daily-plan', phase: 'during', channel: plusEmail(['whatsapp']),
      title: 'Daily trip plan',
      when: sameDay ? `Every trip day · ${time} (that day's plan)` : `Evening before each trip day · ${time} (next day's plan)`,
      date: sameDay ? arr : shift(arr, -1),
      dateTo: sameDay ? dep : shift(dep, -1),
      detail: `One message per trip day from the movement chart: times, pick-up, driver/guide, hotel, meals.${ownTime && ownTime !== 'OFF' ? ` This booking has its own send time (${ownTime}).` : ''} Meta held it back? One automatic retry a few hours later.`,
      ...(ownTime === 'OFF' ? { state: 'off' as const, note: 'Daily plan turned OFF for this booking' } : waitIf(!!gate?.dailyWhatsapp, st(dailyOn, msgs, offMsg))),
    })
    steps.push({
      id: 'daily-call', phase: 'during', channel: ['call'],
      title: 'AI daily check-in call',
      when: `Each trip day · ${ai.plan.callTime}`,
      date: arr,
      dateTo: dep,
      detail: `The AI rings the guest${ai.plan.mode === 'agenda' ? ' on the days of the agenda' : ''} to ask how the day went. Issues and mood are recorded; a bad call raises an alert for the team. Unanswered calls are retried.`,
      ...waitIf(!!gate?.tourCalls, !calls ? { state: 'off' as const, note: offCall } : { state: 'on' as const, note: null }),
    })
    steps.push({
      id: 'feedback', phase: 'during', channel: plusEmail(['whatsapp']),
      title: 'Feedback form invite',
      when: `Departure day · ${feedbackTime}`,
      date: dep,
      detail: 'Link to the feedback page, once per trip.',
      ...st(feedbackOn, msgs, offMsg),
    })
  }

  // ── After ───────────────────────────────────────────────────────────────
  if (dep) {
    steps.push({
      id: 'post-tour', phase: 'after', channel: ['call'],
      title: 'AI post-tour call',
      when: `D+${ai.plan.postTour.daysAfter}${ai.plan.postTour.callTime ? ` · ${ai.plan.postTour.callTime}` : ` · ${ai.plan.callTime}`}`,
      date: shift(dep, ai.plan.postTour.daysAfter),
      detail: 'A last call to hear about the whole trip.',
      ...(!calls ? { state: 'off' as const, note: offCall }
        : !ai.plan.postTour.enabled ? { state: 'off' as const, note: 'Post-tour call is off in this booking\'s AI plan' }
        : { state: 'on' as const, note: null }),
    })
  }

  if (blocked) for (const s of steps) { s.state = 'off'; s.note = blocked }

  return {
    bookingRef: b.bookingRef,
    timezone: tz,
    today,
    arrival: arr,
    departure: dep,
    createdAt: b.createdAt.toISOString(),
    blocked,
    switches: { messages: msgs, calls, emails: switches.emails !== false },
    emailFeature,
    agendaConfirmed: sealed,
    aiPlanSource: ai.source,
    steps,
  }
}
