/**
 * File Arrival Change Report — sending (QA #41).
 *
 * Daily at the configured time (default 06:00 Asia/Colombo) on the shared
 * auto-report tick (lib/reports/report-scheduler.ts and /api/cron/auto-reports).
 * The day is claimed in settings before anything is built, so the in-process
 * tick and the HTTP cron firing together still send exactly once.
 */
import { sendReportMail } from '@/lib/reports/report-mailer'
import { clockInTz, dateInTz } from '@/lib/reports/report-window'
import { getAgendaEmailConfig, resolveFileHandlerEmail } from '@/lib/agenda-email-config'
import { collectArrivalReport, type ArrivalReportData } from './collect'
import { arrivalReportSubject, renderArrivalReportCsv, renderArrivalReportHtml } from './render'
import {
  getArrivalReportSettings, mutateArrivalReportSettings,
  type ArrivalReportRun, type ArrivalReportSettings,
} from './settings'

/** A late server (deploy, restart) still sends within this many minutes. */
const GRACE_MIN = 4 * 60

export interface ArrivalReportSendResult {
  status: 'ok' | 'skipped' | 'error'
  reason?: string
  recipients: number
  bookings: number
  changed: number
  changes: number
  fileHandlersCc?: string[]
}

/** File handlers of the files Apple System changed, as email addresses (known ones only). */
async function appleHandlerEmails(d: ArrivalReportData): Promise<string[]> {
  const names = Array.from(new Set(d.bookings.filter(b => b.flags.includes('apple') && b.fileHandler).map(b => b.fileHandler!)))
  if (!names.length) return []
  const cfg = await getAgendaEmailConfig().catch(() => undefined)
  const out = new Set<string>()
  for (const n of names) {
    const r = await resolveFileHandlerEmail(n, cfg).catch(() => null)
    if (r?.email) out.add(r.email.toLowerCase())
  }
  return Array.from(out)
}

export async function sendArrivalReport(opts: {
  trigger: ArrivalReportRun['trigger']
  by?: string | null
  /** Test send: only these addresses, never the saved list or the file handlers. */
  testTo?: string[]
  now?: Date
  settings?: ArrivalReportSettings
}): Promise<ArrivalReportSendResult> {
  const s = opts.settings ?? await getArrivalReportSettings()
  const test = opts.trigger === 'test'
  const result: ArrivalReportSendResult = { status: 'ok', recipients: 0, bookings: 0, changed: 0, changes: 0 }

  try {
    const data = await collectArrivalReport(s, opts.now)
    result.bookings = data.stats.arriving
    result.changed = data.stats.changedFiles
    result.changes = data.stats.changes

    const to = test ? (opts.testTo ?? []) : s.to
    if (!to.length) {
      result.status = 'skipped'
      result.reason = 'no recipients'
    } else {
      let cc = test ? [] : s.cc
      if (!test && s.ccFileHandlersOnAppleUpdates) {
        result.fileHandlersCc = await appleHandlerEmails(data)
        cc = Array.from(new Set([...cc, ...result.fileHandlersCc]))
      }
      const csv = renderArrivalReportCsv(data)
      const sent = await sendReportMail({
        to,
        cc,
        subject: arrivalReportSubject(data, { test }),
        html: renderArrivalReportHtml(data, { test, showQuietFiles: s.showQuietFiles }),
        attachments: data.stats.changes
          ? [{ name: `file-arrival-changes-${data.today}.csv`, contentType: 'text/csv', content: Buffer.from(csv, 'utf8') }]
          : [],
      })
      result.recipients = sent.recipients
    }
  } catch (err) {
    result.status = 'error'
    result.reason = (err instanceof Error ? err.message : String(err)).slice(0, 400)
  }

  {
    const run: ArrivalReportRun = {
      at: new Date().toISOString(), trigger: opts.trigger, by: opts.by ?? null, status: result.status,
      note: result.reason ?? (result.fileHandlersCc?.length ? `File handlers copied: ${result.fileHandlersCc.join(', ')}` : null),
      bookings: result.bookings, changed: result.changed, changes: result.changes, recipients: result.recipients,
    }
    await mutateArrivalReportSettings(cur => ({
      ...cur,
      ...(test ? {} : { lastRunAt: run.at, lastStatus: run.status, lastError: result.status === 'error' ? (result.reason ?? 'error') : null }),
      history: [run, ...cur.history].slice(0, 20),
    })).catch(e => console.error('[arrival-report] could not record run:', e instanceof Error ? e.message : e))
  }
  return result
}

/** Called every minute by the auto-report tick. Sends at most once per local day. */
export async function runDueArrivalReport(now: Date = new Date()): Promise<ArrivalReportSendResult | null> {
  const s = await getArrivalReportSettings()
  if (!s.enabled) return null
  const today = dateInTz(now, s.timezone)
  const { hour, minute } = clockInTz(now, s.timezone)
  const late = hour * 60 + minute - (s.hour * 60 + s.minute)
  if (late < 0 || late > GRACE_MIN || s.lastRunKey === today) return null

  // Claim the day before building anything — the loser of a race stands down.
  const claimed = await mutateArrivalReportSettings(cur =>
    cur.lastRunKey === today ? null : { ...cur, lastRunKey: today, lastRunAt: new Date().toISOString() })
  if (!claimed) return null

  return sendArrivalReport({ trigger: 'schedule', now, settings: { ...s, lastRunKey: today } })
}
