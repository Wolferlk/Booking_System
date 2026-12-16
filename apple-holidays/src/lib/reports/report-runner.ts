/**
 * Building, sending and logging one auto-report.
 *
 * `runSchedule()` is the only path that sends mail — the in-process scheduler,
 * the HTTP cron route and the dashboard's "Send now" button all funnel through
 * it, so there is exactly one place where the double-send guard, the run log and
 * the error handling live.
 */
import { randomUUID } from 'crypto'
import { hostname } from 'os'
import { bootBuildId } from '@/lib/build-freshness'
import { processRole } from '@/lib/process-role'
import openai, { logAiUsage } from '@/lib/openai'
import { withAsDeadline } from '@/lib/applesystem'
import { collectReportData, todayNewAndUpdated, type ReportData } from './report-data'
import { renderReportCsv, renderReportEmail, renderReportSubject } from './report-html'
import { renderPeriodEmail, renderPeriodSubject } from './period-html'
import { renderReportWorkbook } from './report-workbook'
import { baselineForecast, mergeAiForecast, type ComplaintFix, type GrowthIdea, type PeriodAdvice } from './period-outlook'
import { renderDailyWorkbook } from './daily-workbook'
import { collectReconcileData, type ReconcileReportData } from './reconcile-report-data'
import {
  renderReconcileCsv, renderReconcileEmail, renderReconcileSubject,
} from './reconcile-report-html'
import { collectSalesReportData, isEmptySalesReport, type SalesReportData } from './sales-report-data'
import { renderSalesCsv, renderSalesEmail, renderSalesSubject } from './sales-report-html'
import { renderSalesWorkbook } from './sales-workbook'
import { sendReportMail } from './report-mailer'
import { archiveSentReport, archivedEmailHtml, type ArchiveFile } from './report-archive'
import {
  appendRun, claimRunSlot, isAutoReportEnabled, listSchedules, recordScheduleRun,
  releaseRunSlot, type ReportRunLog, type ReportSchedule,
} from './report-schedules'
import {
  clockInTz, dateInTz, dayOfMonth, dayOfWeek, daysInMonth, formatClock,
  PERIOD_LABEL, shiftDate,
} from './report-window'

/**
 * How late a missed slot may still fire. Long enough to survive a deploy or a
 * cold serverless morning; short enough that a week-old outage doesn't dump a
 * stale report into everyone's inbox on recovery.
 */
const CATCHUP_GRACE_MINUTES = Number(process.env.REPORT_CATCHUP_GRACE_MINUTES ?? '720')

/**
 * The AI paragraph is optional garnish on every report, so it may never be the
 * reason one fails to send. The SDK's defaults (a ten-minute timeout, two
 * retries) would let one stalled completion outlive the request carrying it;
 * a paragraph that cannot be written in 20s is dropped and the mail goes
 * without it.
 */
const AI_REQUEST_OPTS = { timeout: 20_000, maxRetries: 0 }

/**
 * How long a send may wait on the Apple System before giving up on it.
 *
 * The only live Apple System read an ops report makes is the parity check, and
 * that already falls back to the reconciler's 15-minute ledger — and says so in
 * the mail — when the upstream cannot answer. Without a cap, though, the
 * default retry ladder spends up to 90s per call before that fallback kicks
 * in, which is longer than a "Send now" request survives behind the proxy. So
 * a report is always sent: with live Apple System figures when it answers in
 * time, from the ledger when it does not.
 *
 * A button press (test or manual send) has a person and a proxy waiting; the
 * scheduled sweep has neither, so it is allowed to be more patient.
 */
const SEND_AS_LIMITS = {
  interactive: {
    budgetMs: Number(process.env.REPORT_SEND_AS_BUDGET_MS || 25_000),
    timeoutMs: Number(process.env.REPORT_SEND_AS_TIMEOUT_MS || 20_000),
  },
  schedule: {
    budgetMs: Number(process.env.REPORT_CRON_AS_BUDGET_MS || 90_000),
    timeoutMs: Number(process.env.REPORT_CRON_AS_TIMEOUT_MS || 40_000),
  },
}

const DASHBOARD_URL = (process.env.NEXTAUTH_URL || '').replace(/\/$/, '')
  ? `${(process.env.NEXTAUTH_URL || '').replace(/\/$/, '')}/dashboard/reports`
  : null
const SALES_DASHBOARD_URL = DASHBOARD_URL ? `${DASHBOARD_URL}/sales` : null

export type RunTrigger = ReportRunLog['trigger']

export interface RunOutcome {
  scheduleId: string
  scheduleName: string
  status: 'ok' | 'error' | 'skipped'
  reason?: string
  recipients: number
  subject?: string
  counts: ReportRunLog['counts']
  error?: string
}

// ─── Due-time evaluation ──────────────────────────────────────────────────────

export interface DueCheck {
  due: boolean
  /** Local date that identifies this firing — also the double-send guard key. */
  runKey: string
  reason: string
  /** Minutes since the slot opened; negative means it has not opened yet. */
  minutesLate: number
}

/** Does `date` (yyyy-mm-dd, local) fall on the schedule's chosen day? */
function isScheduledDay(s: ReportSchedule, date: string): boolean {
  if (s.period === 'DAILY') return true
  if (s.period === 'WEEKLY') return dayOfWeek(date) === s.dayOfWeek
  // dayOfMonth 0 is the sentinel for "last day", so short months still get a report.
  const target = s.dayOfMonth === 0 ? daysInMonth(date) : s.dayOfMonth
  return dayOfMonth(date) === target
}

export function checkDue(s: ReportSchedule, now: Date = new Date()): DueCheck {
  const today = dateInTz(now, s.timezone)
  const { hour, minute } = clockInTz(now, s.timezone)
  const nowMinutes = hour * 60 + minute
  const slotMinutes = s.hour * 60 + s.minute

  if (!s.enabled) return { due: false, runKey: today, reason: 'disabled', minutesLate: 0 }
  if (!isScheduledDay(s, today)) return { due: false, runKey: today, reason: 'not a scheduled day', minutesLate: 0 }

  const minutesLate = nowMinutes - slotMinutes
  if (minutesLate < 0) {
    return { due: false, runKey: today, reason: `sends at ${formatClock(s.hour, s.minute)}`, minutesLate }
  }
  if (s.lastRunKey === today) {
    return { due: false, runKey: today, reason: 'already sent today', minutesLate }
  }
  if (minutesLate > CATCHUP_GRACE_MINUTES) {
    return { due: false, runKey: today, reason: 'missed slot — too late to catch up', minutesLate }
  }
  return { due: true, runKey: today, reason: 'due', minutesLate }
}

/** Next firing as an ISO instant, for the UI countdown. */
export function nextRunAt(s: ReportSchedule, now: Date = new Date()): string | null {
  if (!s.enabled) return null
  const { hour, minute } = clockInTz(now, s.timezone)
  const today = dateInTz(now, s.timezone)
  const past = hour * 60 + minute >= s.hour * 60 + s.minute

  for (let i = 0; i <= 400; i++) {
    const date = shiftDate(today, i)
    if (!isScheduledDay(s, date)) continue
    if (i === 0 && (past || s.lastRunKey === today)) continue
    return `${date}T${formatClock(s.hour, s.minute)}:00`
  }
  return null
}

export function describeCadence(s: ReportSchedule): string {
  const at = `${formatClock(s.hour, s.minute)} ${s.timezone}`
  if (s.period === 'DAILY') return `Every day at ${at}`
  if (s.period === 'WEEKLY') {
    const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][s.dayOfWeek] ?? 'Monday'
    return `Every ${day} at ${at}`
  }
  const dom = s.dayOfMonth === 0 ? 'the last day' : `day ${s.dayOfMonth}`
  return `Monthly on ${dom} at ${at}`
}

// ─── AI narrative ─────────────────────────────────────────────────────────────

/**
 * Three sentences of plain-English context above the numbers. Best-effort: the
 * report is the deliverable, so any AI failure is logged and dropped rather than
 * allowed to block the send.
 */
async function buildNarrative(d: ReportData): Promise<string | null> {
  if (!process.env.OPENAI_API_KEY) return null

  const facts = {
    period: PERIOD_LABEL[d.window.period],
    range: `${d.window.fromDate} to ${d.window.toDate}`,
    // "todayNewAndUpdated" is the mail's headline intake figure (the ribbon
    // tile and subject line), so the summary quotes the same number.
    created: { todayNewAndUpdated: todayNewAndUpdated(d), newSameDay: d.split.available ? d.split.todayCount : null, oldAmendments: d.split.available ? d.split.oldCount : null, previous: d.created.previousTotal, b2b: d.created.channel.b2b, b2c: d.created.channel.b2c, byCountry: d.created.byCountry.map(c => ({ c: c.label, n: c.bookings })) },
    // Files and guests named apart: the model once called 184 tours "184 guests".
    onGround: { tourFiles: d.onGround.total, guests: d.onGround.pax, byCountry: d.onGround.byCountry.map(c => ({ c: c.label, files: c.bookings })) },
    ...(d.opsBoard?.available && d.opsBoard.today && d.opsBoard.week ? {
      opsBoardToday: {
        liveFiles: d.opsBoard.today.live, guests: d.opsBoard.today.onGround.pax,
        b2bFiles: d.opsBoard.today.onGround.b2b, b2cFiles: d.opsBoard.today.onGround.b2c,
        hotelOnlyFiles: d.opsBoard.today.hotelOnly, cancelledFiles: d.opsBoard.today.cancelled,
        fullyReadyFiles: d.opsBoard.today.ready,
      },
      opsBoardNext7Days: {
        liveFiles: d.opsBoard.week.live, arrivingFiles: d.opsBoard.week.arrivals.files,
        hotelOnlyFiles: d.opsBoard.week.hotelOnly, cancelledFiles: d.opsBoard.week.cancelled,
        driverPendingFiles: d.opsBoard.week.checks.find(c => c.key === 'driver')?.pending ?? 0,
      },
    } : {}),
    // The integration's own health. Given to the model because a day where the
    // two systems disagree is the day the narrative should lead with it.
    appleSystemParity: {
      confirmedUpstream: d.parity.upstreamConfirmed,
      createdInSystem: d.parity.systemHeld,
      missing: d.parity.missing,
      autoImported: d.parity.createdByAutomation,
      autoRefreshed: d.parity.refreshed,
      autoCancelled: d.parity.cancelled,
      flaggedForReview: d.parity.flagged,
    },
    arrivingNext3Days: {
      total: d.readiness.total,
      tomorrow: d.readiness.tomorrow,
      notReady: d.readiness.notReady,
      tomorrowNotReady: d.readiness.tomorrowNotReady,
      pending: {
        clientConfirmation: d.readiness.pendingClient,
        driverAllocation: d.readiness.pendingDriver,
        tickets: d.readiness.pendingTickets,
        qc: d.readiness.pendingQc,
      },
    },
    // The D-10 breach counts, with the top reasons. Given to the model so the
    // narrative can say *why* a week is going wrong, not only that it is.
    guestReconfirmation: {
      travellingWithin10Days: d.reconfirm.total,
      pastDeadline: d.reconfirm.breached,
      withRecordedReason: d.reconfirm.explained,
      noReasonRecorded: d.reconfirm.unexplained,
      topReasons: d.reconfirm.byReason.slice(0, 3).map(r => ({ reason: r.label, n: r.count })),
    },
    complaints: { total: d.complaints.total, open: d.complaints.open, resolved: d.complaints.resolved, highOpen: d.complaints.highSeverityOpen, topCategories: d.complaints.byCategory.slice(0, 3) },
    upcoming: { total: d.upcoming.total, next7: d.upcoming.next7, next30: d.upcoming.next30 },
  }

  try {
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.2,
      max_tokens: 220,
      messages: [
        {
          role: 'system',
          content: 'You write the opening summary of a travel operations report for senior managers. '
            + 'Exactly three sentences, plain English, no markdown, no bullet points, no greeting. '
            + 'Sentence 1: booking intake and how it compares with the previous period. '
            + 'Sentence 2: what is happening on the ground and what arrives in the next three days. '
            + 'Sentence 3: the single thing that needs attention today — prefer an unready arrival '
            + '(missing client confirmation, driver, tickets or QC) over anything else, or state that nothing is outstanding. '
            + 'Only use the numbers given. Never invent a figure. Files (bookings) and guests (pax) are different units — never call a file count guests.',
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
    }, AI_REQUEST_OPTS)

    await logAiUsage({ callType: 'report_narrative', model: 'gpt-4o-mini', usage: res.usage, source: 'report' })
    return res.choices[0]?.message?.content?.trim() || null
  } catch (err) {
    console.warn('[Reports] narrative failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * The paragraph at the top of a weekly or monthly review.
 *
 * A different job from the daily narrative, and a different prompt. The daily
 * one says what happened this morning; this one says what *changed* and what it
 * implies — so it is given the deltas, the movers and the derived action list
 * rather than the raw section counts, and it is told to lead with direction.
 *
 * The model never decides what to do: `deriveActions()` does that from the
 * figures, reproducibly, and the paragraph is asked to explain the period the
 * actions sit in. An AI that invented next week's priority would be read as
 * management having set one.
 */
async function buildPeriodNarrative(d: ReportData): Promise<string | null> {
  const i = d.insights
  if (!process.env.OPENAI_API_KEY || !i) return null

  const periodWord = d.window.period === 'MONTHLY' ? 'month' : 'week'

  // What actually moved the total, by bookings rather than by percentage: a
  // market going 4 → 1 is "−75%" and three bookings, and a paragraph that blamed
  // a 60-booking fall on it was quoting the percentage and missing the cause.
  const net = i.totals.bookings - i.totals.previousBookings
  const drivers = (rows: typeof i.countryMovers, name: 'market' | 'partner') => rows
    .filter(m => m.delta !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 4)
    .map(m => ({
      [name]: m.label,
      before: m.previous,
      now: m.current,
      changeInBookings: m.delta,
      shareOfNetChangePct: net !== 0 && Math.sign(m.delta) === Math.sign(net) ? Math.round((m.delta / net) * 100) : null,
    }))

  const facts = {
    period: PERIOD_LABEL[d.window.period],
    range: `${d.window.fromDate} to ${d.window.toDate}`,
    comparedWith: i.comparable ? i.previousLabel : 'not comparable — no baseline on the same basis',
    intake: {
      b2bConfirmedInAppleSystem: i.totals.bookings,
      previousB2bConfirmed: i.comparable ? i.totals.previousBookings : null,
      netChangeInBookings: i.comparable ? net : null,
      guestsBooked: i.totals.pax,
      b2cStoreOrders: i.storeMix.available ? i.storeMix.b2c : null,
      previousB2cStoreOrders: i.storeMix.available ? i.storeMix.previousB2c : null,
      storeOrdersByBoard: i.storeMix.available
        ? { b2bPackages: i.storeMix.b2bPackages, b2bFlights: i.storeMix.b2bFlights, b2c: i.storeMix.b2c, all: i.storeMix.all }
        : null,
      testBookingsExcluded: d.testBookings.total,
      bookingsPerDay: i.runRate.current,
      previousBookingsPerDay: i.runRate.previous,
      busiest: i.busiest ? { when: i.busiest.label, bookings: i.busiest.bookings } : null,
      quietest: i.quietest ? { when: i.quietest.label, bookings: i.quietest.bookings } : null,
      avgLeadTimeDays: i.leadTime.avgDays,
      previousAvgLeadTimeDays: i.leadTime.previousAvgDays,
      avgPartySize: i.totals.avgPartySize,
      valueByCurrency: i.totals.byCurrency,
    },
    markets: i.countryMovers.slice(0, 6).map(m => ({ market: m.label, now: m.current, before: m.previous })),
    whatMovedTheTotal: i.comparable
      ? { markets: drivers(i.countryMovers, 'market'), partners: drivers(i.agentMovers, 'partner') }
      : null,
    partners: {
      top: i.agentMovers.filter(a => a.current > 0).slice(0, 5).map(a => ({ partner: a.label, now: a.current, before: a.previous })),
      newThisPeriod: i.newAgents,
      wentQuiet: i.lapsedAgents,
      topThreeSharePct: i.agentConcentrationPct,
    },
    delivered: i.delivery.available
      ? {
          toursOperated: i.delivery.toursOperated,
          guestsCarried: i.delivery.pax,
          guestDays: i.delivery.guestDays,
          toursStarted: i.delivery.arrivals,
          previousToursStarted: i.delivery.previousArrivals,
        }
      : null,
    attrition: i.cancellations.available
      ? {
          cancelled: i.cancellations.total,
          previousCancelled: i.cancellations.previousTotal,
          ratePct: i.cancellations.ratePct,
          shortNotice: i.cancellations.shortNotice,
          topReasons: i.cancellations.topReasons.slice(0, 3),
        }
      : null,
    serviceQuality: {
      complaints: i.quality.complaints,
      previousComplaints: i.quality.previousComplaints,
      per100Tours: i.quality.per100Tours,
      resolvedPct: i.quality.resolvedPct,
      recurringOpen: i.quality.recurringOpen,
      reconfirmCompliancePct: i.quality.reconfirmCompliancePct,
      unexplainedBreaches: i.quality.unexplainedBreaches,
    },
    integrity: d.window.period === 'MONTHLY'
      ? undefined
      : {
          appleSystemConfirmationsMissing: i.integrity.parityMissing,
          countCheckShortfall: i.integrity.countCheckShort,
          accountsLedgerNeverSwept: i.integrity.unswept,
        },
    guestFeedback: d.guestVoice.calls.available
      ? {
          aiCallsGood: d.guestVoice.calls.verdicts.good,
          aiCallsWarning: d.guestVoice.calls.verdicts.warning,
          aiCallsBad: d.guestVoice.calls.verdicts.bad,
          postTourRatingOutOf10: d.guestVoice.calls.postTour.avgRating,
        }
      : null,
    forwardBook: { total: d.upcoming.total, next7: d.upcoming.next7, next30: d.upcoming.next30 },
    actionsAlreadyListedInTheReport: i.actions.map(a => a.title),
  }

  try {
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.25,
      max_tokens: 330,
      messages: [
        {
          role: 'system',
          content: `You write the opening paragraph of a ${periodWord}ly business review for the senior management of a `
            + 'travel operator. Four to five sentences, plain English, no markdown, no bullet points, no greeting, no sign-off. '
            + `Sentence 1: what the ${periodWord} did on B2B intake (AppleSystem confirmations) and which way it moved against the comparison period — always give both numbers; mention B2C store orders separately if there are any. `
            + `Sentence 2: where that movement came from, using whatMovedTheTotal only — name the one or two markets or partners with the largest changeInBookings in the same direction as the total, and quote them in bookings (for example "Make My Trip fell by 34 bookings"). `
            + 'Never describe a market or partner by a percentage, and never call something the main driver when its shareOfNetChangePct is under 25 or null. '
            + `Sentence 3: what operations actually delivered (toursOperated and guestsCarried — these are different from guestsBooked, do not mix them), and how service quality and attrition read against the volume. `
            + `Sentence 4: the single most important thing to fix, taken from the actions already listed in the report — restate it in your own words, never invent a new one. `
            + 'Optionally one more sentence on the forward book. '
            + 'Only use the numbers given. Never invent a figure, a partner, a market or a cause. '
            + 'If a comparison is marked not comparable, say the period cannot be compared rather than describing a trend. '
            + 'Test bookings are already excluded from every figure; do not mention them. '
            + 'Write for someone deciding where to spend attention, not for someone auditing a spreadsheet.',
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
    }, AI_REQUEST_OPTS)

    await logAiUsage({ callType: 'report_period_narrative', model: 'gpt-4o-mini', usage: res.usage, source: 'report' })
    return res.choices[0]?.message?.content?.trim() || null
  } catch (err) {
    console.warn('[Reports] period narrative failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/** The model the monthly outlook is written with — once a month, so the better one. */
const ADVICE_MODEL = 'gpt-4o'

/**
 * The monthly outlook: a two-month booking forecast, fixes for what guests
 * complained about, and ways to grow — the closing section of the monthly mail.
 *
 * The numbers are not the model's. The forecast baseline and its range come
 * from `baselineForecast()`; the model may place its estimate inside that range
 * and say why, and anything outside it is dropped. Complaint themes are picked
 * from a list whose counts were made here, and the count printed is ours. Growth
 * ideas must each cite a figure from the report. What the model adds is the
 * reasoning — which is the part a spreadsheet cannot do.
 *
 * No guest names, phone numbers or emails are sent: complaint text goes as the
 * category, title and a trimmed description only.
 */
async function buildPeriodAdvice(d: ReportData, opts: { ai: boolean }): Promise<PeriodAdvice | null> {
  const i = d.insights
  if (d.window.period !== 'MONTHLY' || !i) return null

  const { forecast, method } = baselineForecast(d.history)
  const base: PeriodAdvice = {
    history: d.history, forecast, method, complaintFixes: [], growth: [], model: null, aiNote: null,
  }
  if (!opts.ai) return { ...base, aiNote: 'AI summaries are switched off on this schedule, so only the statistical forecast is shown.' }
  if (!process.env.OPENAI_API_KEY) return { ...base, aiNote: 'OpenAI is not configured on this server, so only the statistical forecast is shown.' }

  const gv = d.guestVoice
  const trim = (t: string | null | undefined, n: number) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

  // Every theme the model may name, with the count it will be printed with.
  const themes = new Map<string, number>()
  for (const c of d.complaints.byCategory) themes.set(`Complaint: ${c.category}`, c.total)
  for (const a of gv.calls.areaProblems) if (a.bad) themes.set(`On-tour call: ${a.area.toLowerCase()} rated bad`, a.bad)
  for (const a of gv.forms.areas) if (a.poor + a.average) themes.set(`Feedback form: ${a.area.toLowerCase()} average or poor`, a.poor + a.average)
  const mm = gv.calls.reconfirmMismatches
  const mismatch = mm.dates + mm.flight + mm.pax + mm.contact
  if (mismatch) themes.set('Pre-tour call: booking details did not match', mismatch)

  const facts = {
    month: d.window.fromDate.slice(0, 7),
    bookingHistory: d.history.map(h => ({ month: h.month, b2bConfirmed: h.bookings })),
    statisticalForecast: forecast.map(f => ({ month: f.month, baseline: f.baseline, low: f.low, high: f.high })),
    forwardBookArrivalsByMonth: d.upcoming.byMonth.map(m => ({ month: m.month, tours: m.bookings, guests: m.pax })),
    thisMonth: {
      b2bConfirmed: i.totals.bookings,
      previous: i.comparable ? i.totals.previousBookings : null,
      b2cStoreOrders: i.storeMix.available ? i.storeMix.b2c : null,
      previousB2cStoreOrders: i.storeMix.available ? i.storeMix.previousB2c : null,
      storeOrdersByBoard: i.storeMix.available
        ? { b2bPackages: i.storeMix.b2bPackages, b2bFlights: i.storeMix.b2bFlights, b2c: i.storeMix.b2c, all: i.storeMix.all }
        : null,
      avgLeadTimeDays: i.leadTime.avgDays,
      bookedWithin7Days: i.leadTime.within7,
      avgPartySize: i.totals.avgPartySize,
      topThreePartnerSharePct: i.agentConcentrationPct,
      cancellations: i.cancellations.total,
      cancellationRatePct: i.cancellations.ratePct,
      topCancellationReasons: i.cancellations.topReasons.slice(0, 4),
      toursOperated: i.delivery.toursOperated,
    },
    markets: i.countryMovers.slice(0, 8).map(m => ({ market: m.label, now: m.current, before: m.previous })),
    partners: i.agentMovers.slice(0, 10).map(a => ({ partner: a.label, now: a.current, before: a.previous })),
    partnersWentQuiet: i.lapsedAgents,
    newPartners: i.newAgents,
    guestVoice: {
      aiCalls: gv.calls.available
        ? {
            connected: gv.calls.verdicts.calls, good: gv.calls.verdicts.good, warning: gv.calls.verdicts.warning, bad: gv.calls.verdicts.bad,
            postTourAvgRatingOutOf10: gv.calls.postTour.avgRating, nps: gv.calls.postTour.nps,
            completionRatePct: gv.calls.completionRate,
          }
        : null,
      feedbackForms: gv.forms.available ? gv.forms.areas.filter(a => a.rated).map(a => ({ area: a.area, rated: a.rated, score: a.score })) : null,
    },
    themes: Array.from(themes.entries()).map(([theme, count]) => ({ theme, count })),
    complaintSamples: d.complaints.allItems.slice(0, 30).map(c => ({
      category: c.category, severity: c.severity, timesRaised: c.occurrences, title: trim(c.title, 120), details: trim(c.details, 220),
    })),
    callIssueSamples: gv.calls.issues.slice(0, 20).map(x => ({ level: x.level, reason: trim(x.reason, 160), detail: trim(x.detail, 200) })),
    guestRemarks: gv.forms.remarks.slice(0, 15).map(r => ({ overall: r.overall, remarks: trim(r.remarks, 220) })),
  }

  try {
    const res = await openai.chat.completions.create({
      model: ADVICE_MODEL,
      temperature: 0.3,
      max_tokens: 1600,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'You are the commercial and operations analyst for a destination management company (inbound tours in Sri Lanka, '
            + 'Vietnam, Singapore and Malaysia, sold mostly through B2B travel partners plus a direct B2C store). You write the closing '
            + '"outlook" of the monthly business review for senior management. Answer with one JSON object and nothing else:\n'
            + '{"forecast":[{"month":"yyyy-mm","expected":number,"reason":string}],'
            + '"complaintFixes":[{"theme":string,"rootCause":string,"fix":string,"owner":string}],'
            + '"growth":[{"title":string,"detail":string,"evidence":string}]}\n'
            + 'Rules:\n'
            + '- forecast: one entry per month in statisticalForecast. "expected" MUST be between that month\'s low and high. Move away '
            + 'from the baseline only for a reason visible in the data (forward-book arrivals, a partner gained or lost, last year\'s season, '
            + 'lead time) and state it in "reason" in one sentence with the numbers.\n'
            + '- complaintFixes: 3 to 5 entries, biggest first. "theme" must be copied exactly from the themes list. rootCause: the most '
            + 'likely cause given the samples. fix: concrete steps the team can start this month (who does what, a check, a supplier '
            + 'conversation, a script change) — not generic advice. owner: one of Ground Team, Booking Team, Travel Experience, '
            + 'Reservations, Accounts, Management.\n'
            + '- growth: 4 to 6 practical ideas to grow bookings or margin next quarter. Each must rest on a figure given here and quote it '
            + 'in "evidence" (for example "Top 3 partners hold 61% of bookings"). Prefer actions on named partners and markets.\n'
            + '- Never invent a number, partner, market or complaint. Plain English, short sentences, no markdown.',
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
    }, { timeout: 45_000, maxRetries: 0 })

    await logAiUsage({ callType: 'report_period_advice', model: ADVICE_MODEL, usage: res.usage, source: 'report' })

    const parsed = JSON.parse(res.choices[0]?.message?.content || '{}') as {
      forecast?: { month?: unknown; expected?: unknown; reason?: unknown }[]
      complaintFixes?: Partial<Record<keyof ComplaintFix, unknown>>[]
      growth?: Partial<Record<keyof GrowthIdea, unknown>>[]
    }
    const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')

    const complaintFixes: ComplaintFix[] = (parsed.complaintFixes ?? [])
      .map(f => ({ theme: str(f.theme, 120), rootCause: str(f.rootCause, 400), fix: str(f.fix, 600), owner: str(f.owner, 40) || 'Management' }))
      // A theme not on the list has no count behind it — dropped, not printed.
      .filter(f => themes.has(f.theme) && f.fix)
      .map(f => ({ ...f, count: themes.get(f.theme) ?? 0 }))
      .slice(0, 5)

    const growth: GrowthIdea[] = (parsed.growth ?? [])
      .map(g => ({ title: str(g.title, 120), detail: str(g.detail, 500), evidence: str(g.evidence, 200) }))
      .filter(g => g.title && g.detail && g.evidence)
      .slice(0, 6)

    return {
      ...base,
      forecast: mergeAiForecast(forecast, parsed.forecast),
      complaintFixes,
      growth,
      model: ADVICE_MODEL,
    }
  } catch (err) {
    console.warn('[Reports] period advice failed:', err instanceof Error ? err.message : err)
    return { ...base, aiNote: 'The AI outlook could not be written for this send, so only the statistical forecast is shown.' }
  }
}

/**
 * The workbook, or null.
 *
 * Never allowed to sink a send: the review is the deliverable and the rows are
 * the appendix, so a workbook that cannot be written costs the attachment and
 * the footer chip that advertises it — `renderPeriodEmail` is told it is not
 * there and says so, rather than promising a file nobody received.
 */
async function buildWorkbook(data: ReportData): Promise<{ buffer: Buffer; sheets: string[] } | null> {
  try {
    return await renderReportWorkbook(data)
  } catch (err) {
    console.warn('[Reports] workbook build failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * The daily workbook, or null — same contract as `buildWorkbook`: a file that
 * cannot be written falls back to the CSV attachment, it never sinks the send.
 */
async function buildDailyWorkbook(data: ReportData): Promise<{ buffer: Buffer; sheets: string[] } | null> {
  try {
    return await renderDailyWorkbook(data)
  } catch (err) {
    console.warn('[Reports] daily workbook build failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Why the systems disagree, in plain English.
 *
 * The model is given *only* the counts and the causes `deriveFindings()` already
 * proved from the rows — never the raw data — and is asked to explain, not to
 * investigate. That boundary is the point: an explanation that invents a cause
 * is worse than no explanation, because somebody will act on it. The findings
 * themselves are rendered whether or not this succeeds, so a failure here costs
 * the prose and nothing else.
 */
async function buildReconcileNarrative(d: ReconcileReportData): Promise<string | null> {
  if (!process.env.OPENAI_API_KEY) return null

  const facts = {
    period: PERIOD_LABEL[d.window.period],
    range: `${d.window.fromDate} to ${d.window.toDate}`,
    balanced: d.balanced,
    b2b: {
      appleSystem: {
        confirmed: d.b2b.as.confirmed,
        notConfirmed: d.b2b.as.unconfirmed,
        otherStatuses: d.b2b.as.other,
        confirmationsWithNoIsNumber: d.b2b.as.unnumbered,
        reachable: d.b2b.as.available,
      },
      bookingSystem: {
        createdInWindow: d.b2b.ops.created,
        holdsConfirmations: d.b2b.ops.held,
        missingConfirmations: d.b2b.ops.missing.length,
        cancelledInWindow: d.b2b.ops.cancelled,
      },
      accounts: {
        reachable: d.b2b.accounts.available,
        confirmationsWithPnl: d.b2b.accounts.withPnl,
        confirmationsWithInvoice: d.b2b.accounts.withInvoice,
        producedInWindow: {
          pnlBookingsByOrigin: d.b2b.accounts.output.pnls.bookingsByOrigin,
          invoiceBookingsByOrigin: d.b2b.accounts.output.invoices.bookingsByOrigin,
        },
      },
      verdict: d.b2b.check.verdict,
    },
    b2c: d.b2c.available
      ? {
          orders: d.b2c.orders,
          filedInOps: d.b2c.opsHeld,
          withPnl: d.b2c.withPnl,
          invoiced: d.b2c.withInvoice,
          verdict: d.b2c.check.verdict,
        }
      : { unavailable: d.b2c.error },
    provenCauses: d.findings.map(f => ({ severity: f.severity, cause: f.title, explanation: f.detail })),
  }

  try {
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.1,
      max_tokens: 320,
      messages: [
        {
          role: 'system',
          content: 'You explain a daily reconciliation between four systems — the Apple System (upstream '
            + 'confirmations), the booking system, the accounts system (P&Ls and invoices) and the Aahaas B2C '
            + 'storefront — to senior managers. Three to five sentences, plain English, no markdown, no bullet '
            + 'points, no greeting. If everything balances, say so in one sentence and stop. Otherwise: state '
            + 'which count is short and by how much, then explain why using ONLY the causes listed in '
            + '"provenCauses", then say what should be done first. Never invent a cause, a number or a booking '
            + 'reference that is not in the data you are given. If the data does not explain the gap, say '
            + 'plainly that the cause is not evident from the counts and that the named bookings need checking '
            + 'by hand.',
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
    }, AI_REQUEST_OPTS)

    await logAiUsage({ callType: 'reconcile_narrative', model: 'gpt-4o-mini', usage: res.usage, source: 'report' })
    return res.choices[0]?.message?.content?.trim() || null
  } catch (err) {
    console.warn('[Reports] reconciliation explanation failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Three sentences above the sales figures. Given only the counts the mail
 * prints and the highlights `deriveHighlights()` already chose — the model
 * explains the day, it never picks the priority.
 */
async function buildSalesNarrative(d: SalesReportData): Promise<string | null> {
  if (!process.env.OPENAI_API_KEY) return null
  const c = d.pipeline.counts
  const pv = d.pipeline.previous
  const facts = {
    range: `${d.window.fromDate} to ${d.window.toDate}`,
    comparedWith: `${d.window.previous.fromDate} to ${d.window.previous.toDate}`,
    team: d.pipeline.team?.label ?? 'every office team',
    b2cStore: d.store.available ? { orders: d.store.orders, before: d.store.previousOrders, valueByCurrency: d.store.value, topCategories: d.store.byCategory.slice(0, 3).map(c => ({ category: c.category, orders: c.orders })) } : null,
    // Agency orders on the same store — reported apart, never part of the B2C figures.
    b2bStore: d.store.available && d.store.split ? { orders: d.store.b2b.orders, before: d.store.b2b.previousOrders, valueByCurrency: d.store.b2b.value, byChannel: d.store.b2b.byChannel.map(c => ({ channel: c.label, orders: c.orders })) } : null,
    b2cBookingsFiled: { now: d.bookings.total, before: d.bookings.previousTotal, guests: d.bookings.pax, topMarkets: d.bookings.markets.slice(0, 3).map(m => ({ market: m.label, bookings: m.bookings })) },
    quotations: d.pipeline.available ? {
      newQuotes: c.newQuotes, before: pv?.newQuotes ?? null, amendments: c.amendments,
      confirmed: c.confirmations, confirmedBefore: pv?.confirmations ?? null,
      conversionPct: c.conversion === null ? null : Math.round(c.conversion * 100),
      calls: c.calls.total, answered: c.calls.connected, newAgencies: c.signups.agencies,
      agenciesUsingAi: c.adoption.activeAgencies,
    } : null,
    highlightsAlreadyInTheReport: d.highlights.map(h => h.title),
  }
  try {
    const res = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      temperature: 0.2,
      max_tokens: 240,
      messages: [
        {
          role: 'system',
          content: 'You write the opening summary of a travel sales report for the directors. '
            + 'Exactly three sentences, plain English, no markdown, no bullet points, no greeting. '
            + 'This report is B2C first: never mention partners or invoices. B2B portal and AI Chat orders on the same store are given apart as b2bStore — never add them into the B2C figures. '
            + 'Sentence 1: what the Aahaas B2C store sold (orders and value) and how it compares with the previous period — give both numbers; if b2bStore has orders, add them in the same sentence as "plus N Aahaas B2B orders". '
            + 'Sentence 2: the quotation pipeline — quotes, confirmations and calls — and which category or market drove the day. '
            + 'Sentence 3: the single most important thing to act on, restated from the highlights already in the report — never invent a new one. '
            + 'Only use the numbers given. Never invent a figure, a partner or a cause. Money is never added across currencies.',
        },
        { role: 'user', content: JSON.stringify(facts) },
      ],
    }, AI_REQUEST_OPTS)
    await logAiUsage({ callType: 'sales_report_narrative', model: 'gpt-4o-mini', usage: res.usage, source: 'report' })
    return res.choices[0]?.message?.content?.trim() || null
  } catch (err) {
    console.warn('[Reports] sales narrative failed:', err instanceof Error ? err.message : err)
    return null
  }
}

// ─── Building ─────────────────────────────────────────────────────────────────

/**
 * A rendered report, in the three forms the send path needs, plus the two
 * verdicts about it the runner acts on.
 *
 * `counts`, `isEmpty` and `window` are computed here rather than in
 * `runSchedule()` on purpose: they are the only things the send path needs to
 * know about a report's *content*, and putting them on the result is what lets
 * one send path serve two entirely different report shapes.
 */
export interface BuiltReport {
  data: ReportData | ReconcileReportData | SalesReportData
  subject: string
  html: string
  csv: string
  /** Local date range the report covers — names the CSV and the run log. */
  window: { fromDate: string; toDate: string }
  counts: ReportRunLog['counts']
  /** True when the window holds nothing worth anyone's inbox. */
  isEmpty: boolean
  /** Basename for the attachment, without the extension. */
  csvName: string
  /**
   * The multi-sheet Excel workbook, on the reports that carry one.
   *
   * Weekly and monthly reports print no individual bookings — the analysis is
   * the mail, the rows are this file. The daily report attaches its own styled
   * workbook (`daily-workbook.ts`): an overview, then B2B, B2C, Hotel Only,
   * Cancelled and the board for today and the next 7 days on separate tabs.
   * Null means the report has no workbook (reconciliation) or it failed to
   * build — either way the CSV is attached instead.
   */
  workbook?: { buffer: Buffer; sheets: string[] } | null
}

type BuildShape = Pick<
  ReportSchedule,
  'name' | 'reportType' | 'period' | 'timezone' | 'countries' | 'sections' | 'subjectPrefix' | 'aiSummary' | 'maxRows'
> & Partial<Pick<ReportSchedule, 'attachCsv' | 'dayOfWeek' | 'salesTeam'>>

export interface BuildOptions {
  now?: Date
  testSend?: boolean
  anchorDate?: string | null
  /**
   * SALES only: a free date range (`yyyy-mm-dd`, inclusive) instead of the
   * schedule's period. The other report types ignore it.
   */
  range?: { fromDate?: string | null; toDate?: string | null } | null
}

export async function buildReport(s: BuildShape, opts: BuildOptions = {}): Promise<BuiltReport> {
  if (s.reportType === 'SALES') return buildSalesReport(s, opts)
  return s.reportType === 'RECONCILIATION'
    ? buildReconciliation(s, opts)
    : buildOpsReport(s, opts)
}

async function buildSalesReport(s: BuildShape, opts: BuildOptions): Promise<BuiltReport> {
  const data = await collectSalesReportData({
    period: s.period,
    timezone: s.timezone,
    countries: s.countries,
    now: opts.now,
    anchorDate: opts.anchorDate,
    sendDay: s.dayOfWeek,
    range: opts.range,
    maxRows: s.maxRows,
    team: s.salesTeam ?? null,
  })
  const narrative = s.aiSummary ? await buildSalesNarrative(data) : null

  // Same contract as the ops workbooks: a file that cannot be written costs the
  // attachment (the CSV goes instead), never the send.
  let workbook: BuiltReport['workbook'] = null
  try {
    workbook = await renderSalesWorkbook(data)
  } catch (err) {
    console.warn('[Reports] sales workbook build failed:', err instanceof Error ? err.message : err)
  }

  const c = data.pipeline.counts
  return {
    data,
    subject: renderSalesSubject(data, { prefix: s.subjectPrefix ?? undefined, testSend: opts.testSend }),
    html: renderSalesEmail(data, {
      sections: s.sections,
      narrative,
      dashboardUrl: SALES_DASHBOARD_URL,
      scheduleName: s.name,
      testSend: opts.testSend,
      maxRows: s.maxRows,
      workbookAttached: !!workbook && s.attachCsv !== false,
      workbookSheets: workbook?.sheets ?? [],
    }),
    csv: renderSalesCsv(data),
    workbook,
    window: { fromDate: data.window.fromDate, toDate: data.window.toDate },
    // Mapped onto the shared run-log shape: bookings, quotations, calls and
    // confirmations — the four numbers the history list shows for a sales run.
    counts: {
      created: data.bookings.total,
      onGround: c.newQuotes,
      complaints: c.calls.total,
      upcoming: c.confirmations,
    },
    isEmpty: isEmptySalesReport(data),
    csvName: data.pipeline.team ? `sales-report-${data.pipeline.team.key}` : 'sales-report',
  }
}

async function buildOpsReport(s: BuildShape, opts: BuildOptions): Promise<BuiltReport> {
  const data = await collectReportData({
    period: s.period,
    timezone: s.timezone,
    countries: s.countries,
    now: opts.now,
    anchorDate: opts.anchorDate,
    sendDay: s.dayOfWeek,
    maxRows: s.maxRows,
  })

  // A week or a month is a business review, not a longer morning: it gets the
  // analytical layout and the workbook, and prints no individual bookings. The
  // daily report is untouched. `insights` is the switch rather than the period
  // alone, because a periodic run whose analytics failed has nothing to review
  // and is better served by the layout that still works.
  const periodic = data.window.period !== 'DAILY' && data.insights !== null

  const narrative = s.aiSummary
    ? periodic ? await buildPeriodNarrative(data) : await buildNarrative(data)
    : null

  // The monthly outlook rides on the same switch as the narrative: a schedule
  // that turned AI off gets the statistical forecast only.
  if (periodic && data.window.period === 'MONTHLY') {
    data.advice = await buildPeriodAdvice(data, { ai: !!s.aiSummary })
  }

  // Built once, here: the mail lists the sheet names it is promising, so a
  // workbook that could not be written must not be advertised in the footer.
  const workbook = periodic ? await buildWorkbook(data) : await buildDailyWorkbook(data)

  return {
    data,
    subject: periodic
      ? renderPeriodSubject(data, { prefix: s.subjectPrefix ?? undefined, testSend: opts.testSend })
      : renderReportSubject(data, { prefix: s.subjectPrefix ?? undefined, testSend: opts.testSend }),
    html: periodic
      ? renderPeriodEmail(data, {
          sections: s.sections,
          narrative,
          dashboardUrl: DASHBOARD_URL,
          scheduleName: s.name,
          testSend: opts.testSend,
          workbookAttached: !!workbook && s.attachCsv !== false,
          workbookSheets: workbook?.sheets ?? [],
        })
      : renderReportEmail(data, {
          sections: s.sections,
          narrative,
          dashboardUrl: DASHBOARD_URL,
          scheduleName: s.name,
          testSend: opts.testSend,
        }),
    csv: renderReportCsv(data),
    workbook,
    window: { fromDate: data.window.fromDate, toDate: data.window.toDate },
    counts: {
      created: data.created.total,
      onGround: data.onGround.total,
      complaints: data.complaints.total,
      upcoming: data.upcoming.total,
    },
    isEmpty: isEmptyOpsReport(data),
    csvName: periodic
      ? `${data.window.period === 'MONTHLY' ? 'monthly' : 'weekly'}-business-review`
      : 'ops-report',
  }
}

async function buildReconciliation(s: BuildShape, opts: BuildOptions): Promise<BuiltReport> {
  const data = await collectReconcileData({
    period: s.period,
    timezone: s.timezone,
    now: opts.now,
    anchorDate: opts.anchorDate,
    sendDay: s.dayOfWeek,
    maxRows: s.maxRows,
  })

  // Asked for only when there is something to explain — a balanced day needs no
  // paragraph, and paying for one on every quiet morning is waste.
  if (s.aiSummary && !data.balanced) {
    data.narrative = await buildReconcileNarrative(data)
  }

  return {
    data,
    subject: renderReconcileSubject(data, { prefix: s.subjectPrefix ?? undefined, testSend: opts.testSend }),
    html: renderReconcileEmail(data, {
      sections: s.sections,
      dashboardUrl: DASHBOARD_URL,
      scheduleName: s.name,
      testSend: opts.testSend,
    }, s.maxRows),
    csv: renderReconcileCsv(data),
    window: { fromDate: data.window.fromDate, toDate: data.window.toDate },
    // Mapped onto the shared run-log shape: `created` carries the upstream
    // confirmation count and `complaints` the number of proven causes, which is
    // what makes a run row readable at a glance in the history list.
    counts: {
      created: data.b2b.as.confirmed,
      onGround: data.b2c.orders,
      complaints: data.findings.length,
      upcoming: data.b2b.check.pnlShort + data.b2b.check.invoiceShort + data.b2b.check.opsShort,
    },
    isEmpty: isEmptyReconciliation(data),
    csvName: 'reconciliation',
  }
}

/** True when the window holds nothing worth anyone's inbox. */
function isEmptyOpsReport(d: ReportData): boolean {
  // A parity gap is never "empty". On a genuinely quiet day the AppleSystem
  // integration losing a confirmation is the *only* thing that happened, and
  // suppressing the mail would hide precisely the failure it was added to catch.
  if (d.parity.available && !d.parity.inParity) return false
  if (d.parity.cancelled > 0 || d.parity.flagged > 0) return false

  // Imminent arrivals count as content even on a dead day — an unallocated
  // driver for a tour landing tomorrow is exactly the mail nobody should miss.
  return d.created.total === 0 && d.complaints.total === 0
    && d.onGround.total === 0 && d.readiness.total === 0
}

/**
 * A reconciliation is empty only when there was genuinely nothing to reconcile
 * *and* the check could be completed.
 *
 * An unbalanced day is never empty — that is the mail. Neither is a day a
 * system could not be read on: "we could not check" has to reach somebody,
 * because the alternative is silence that looks exactly like success.
 */
function isEmptyReconciliation(d: ReconcileReportData): boolean {
  if (!d.balanced) return false
  if (d.b2b.check.unchecked || d.b2c.check.unchecked) return false
  if (d.findings.length > 0) return false
  return d.b2b.as.total === 0 && d.b2c.orders === 0 && d.b2b.ops.created === 0
}

// ─── Running ──────────────────────────────────────────────────────────────────

export interface RunScheduleOptions {
  trigger: RunTrigger
  triggeredBy?: string | null
  now?: Date
  /** Bypass the once-per-slot guard — used by "Send now". */
  force?: boolean
  /** Override the recipient list, e.g. to send a test to just yourself. */
  overrideTo?: string[]
  testSend?: boolean
  /**
   * `yyyy-mm-dd` inside a past period to send instead of the latest one — the
   * "send week 3" picker. A back-dated send never moves the schedule's
   * once-per-slot marker, so it cannot swallow the next real send.
   */
  anchorDate?: string | null
  /** SALES only: send a chosen date range instead of the schedule's period. */
  range?: { fromDate?: string | null; toDate?: string | null } | null
}

/** Which process and build sent a run. See ReportRunLog.sender. Never throws. */
function senderStamp(): ReportRunLog['sender'] {
  let host = ''
  try { host = hostname() } catch { /* leave blank */ }
  return { build: bootBuildId(), role: processRole(), host }
}

export async function runSchedule(s: ReportSchedule, opts: RunScheduleOptions): Promise<RunOutcome> {
  const startedAt = new Date()
  const now = opts.now ?? startedAt
  const runKey = dateInTz(now, s.timezone)
  const emptyCounts = { created: 0, onGround: 0, complaints: 0, upcoming: 0 }

  // Filled in once the report is built; a run that fails before that logs the
  // slot date instead, which is still enough to line the entry up with a schedule.
  let covered: { from: string; to: string } | null = null

  const finish = async (
    status: RunOutcome['status'],
    extra: Partial<RunOutcome> & { counts?: ReportRunLog['counts'] } = {},
  ): Promise<RunOutcome> => {
    const finishedAt = new Date()
    const outcome: RunOutcome = {
      scheduleId: s.id,
      scheduleName: s.name,
      status,
      recipients: extra.recipients ?? 0,
      counts: extra.counts ?? emptyCounts,
      ...(extra.reason ? { reason: extra.reason } : {}),
      ...(extra.subject ? { subject: extra.subject } : {}),
      ...(extra.error ? { error: extra.error } : {}),
    }

    await appendRun({
      id: randomUUID(),
      scheduleId: s.id,
      scheduleName: s.name,
      reportType: s.reportType,
      period: s.period,
      trigger: opts.trigger,
      triggeredBy: opts.triggeredBy ?? null,
      status,
      recipients: outcome.recipients,
      windowFrom: covered?.from ?? runKey,
      windowTo: covered?.to ?? runKey,
      counts: outcome.counts,
      error: outcome.error ?? extra.reason ?? null,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      sender: senderStamp(),
    }).catch(err => console.warn('[Reports] run log write failed:', err))

    return outcome
  }

  // Claim the slot before doing any work — see claimRunSlot().
  if (!opts.force) {
    if (!(await claimRunSlot(s.id, runKey))) {
      return finish('skipped', { reason: 'already sent for this slot' })
    }
  }

  try {
    const built = await withAsDeadline(
      opts.trigger === 'schedule' || opts.trigger === 'cron-http' ? SEND_AS_LIMITS.schedule : SEND_AS_LIMITS.interactive,
      () => buildReport(s, { now, testSend: opts.testSend, anchorDate: opts.anchorDate, range: opts.range }),
    )
    covered = { from: built.window.fromDate, to: built.window.toDate }

    const counts = built.counts

    if (s.skipIfEmpty && !opts.force && built.isEmpty) {
      await recordScheduleRun(s.id, {
        lastRunKey: runKey,
        lastRunAt: new Date().toISOString(),
        lastStatus: 'skipped',
        lastError: null,
        lastRecipients: 0,
      })
      return finish('skipped', { reason: 'nothing to report', counts })
    }

    const sent = await sendReportMail({
      to: opts.overrideTo?.length ? opts.overrideTo : s.to,
      cc: opts.overrideTo?.length ? [] : s.cc,
      bcc: opts.overrideTo?.length ? [] : s.bcc,
      replyTo: s.replyTo,
      subject: built.subject,
      html: built.html,
      // A workbook supersedes the CSV rather than joining it: two attachments
      // holding the same rows in two shapes is how a reader ends up quoting the
      // wrong one. The toggle still decides *whether* rows are attached.
      attachments: s.attachCsv
        ? [built.workbook
            ? {
                name: `${built.csvName}-${built.window.fromDate}-to-${built.window.toDate}.xlsx`,
                contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                content: built.workbook.buffer,
              }
            : {
                name: `${built.csvName}-${built.window.fromDate}-to-${built.window.toDate}.csv`,
                contentType: 'text/csv',
                content: built.csv,
              }]
        : [],
    })

    await recordScheduleRun(s.id, {
      lastRunKey: opts.force && (opts.testSend || opts.anchorDate || opts.range) ? s.lastRunKey : runKey,
      lastRunAt: new Date().toISOString(),
      lastStatus: 'ok',
      lastError: null,
      lastRecipients: sent.recipients,
    })

    console.log(`[Reports] "${s.name}" (${s.reportType} ${s.period}) sent to ${sent.recipients} recipient(s) — ${JSON.stringify(counts)}`)

    // File it in the SharePoint report archive beside the Accounts reports:
    // the workbook plus the email as sent. Only a real send to the schedule's
    // own recipients — not a test, not a "send to me". Never throws, time-boxed.
    if (!opts.testSend && !opts.overrideTo?.length) {
      const sentAt = new Date()
      const files: ArchiveFile[] = []
      if (built.workbook) {
        files.push({ ext: 'xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content: built.workbook.buffer })
      } else if (s.attachCsv && built.csv) {
        files.push({ ext: 'csv', contentType: 'text/csv', content: built.csv })
      }
      files.push({
        ext: 'html', suffix: ' - email', contentType: 'text/html; charset=utf-8',
        content: archivedEmailHtml(built.html, { subject: built.subject, to: s.to, cc: s.cc, sentAt }),
      })
      await archiveSentReport({
        category: s.reportType === 'RECONCILIATION'
          ? 'OPS Reconciliation'
          : s.reportType === 'SALES'
            ? `${PERIOD_LABEL[s.period] ?? 'Daily'} Sales Report`
            : `OPS ${PERIOD_LABEL[s.period] ?? 'Daily'} Report`,
        periodFrom: built.window.fromDate,
        periodTo: built.window.toDate,
        sentAt,
        files,
      })
    }
    return finish('ok', { recipients: sent.recipients, subject: built.subject, counts })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[Reports] "${s.name}" failed:`, message)

    // Hand the slot back so the next tick retries a transient Graph/DB failure.
    if (!opts.force) await releaseRunSlot(s.id, runKey).catch(() => {})

    await recordScheduleRun(s.id, {
      lastRunKey: s.lastRunKey,
      lastRunAt: new Date().toISOString(),
      lastStatus: 'error',
      lastError: message.slice(0, 500),
      lastRecipients: 0,
    }).catch(() => {})

    return finish('error', { error: message })
  }
}

export interface SweepResult {
  checked: number
  fired: RunOutcome[]
  masterSwitchOff?: boolean
}

/** Evaluate every schedule and run the ones whose slot has opened. */
export async function runDueSchedules(now: Date = new Date()): Promise<SweepResult> {
  if (!(await isAutoReportEnabled())) {
    return { checked: 0, fired: [], masterSwitchOff: true }
  }

  const schedules = await listSchedules()
  const fired: RunOutcome[] = []

  // Sequential on purpose: schedules share one JSON document, and parallel
  // read-modify-write on it would lose run-state updates.
  for (const s of schedules) {
    if (!checkDue(s, now).due) continue
    fired.push(await runSchedule(s, { trigger: 'schedule', now }))
  }

  return { checked: schedules.length, fired }
}
