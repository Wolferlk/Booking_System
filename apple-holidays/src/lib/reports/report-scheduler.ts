/**
 * In-process tick for auto-reports (VM / always-on deployments).
 *
 * Unlike the other schedulers in this codebase, this one cannot bake the send
 * time into a cron expression — the times are user-configured at runtime and
 * change whenever someone edits a schedule. So it ticks every minute and lets
 * `runDueSchedules()` decide, which also gives free catch-up after a restart.
 *
 * On Vercel/Amplify there is no long-lived process; `/api/cron/auto-reports`
 * plays the same role. Both share the `claimRunSlot()` guard, so running both
 * at once is safe.
 */
import * as cron from 'node-cron'
import type { ScheduledTask } from 'node-cron'
import { runDueCallReport } from '@/lib/te/call-report-schedule'
import { bootBuildId, newerBuildOnDisk, rememberBootBuild } from '@/lib/build-freshness'
import { processRole } from '@/lib/process-role'
import { runDueSchedules } from './report-runner'

let task: ScheduledTask | null = null
let running = false
let missingDetailsRunning = false
let exiting = false

/**
 * A worker process that a deploy did not reload keeps running the old build
 * from memory, and so does every job it sends (see build-freshness.ts). When a
 * newer build has settled on disk, the worker exits between jobs, and pm2
 * starts it again on the new build.
 *
 * Only a production worker running under pm2 does this. A web process, an
 * `all` process or a local `next dev` never exits by itself, and without pm2
 * nothing would start the process again.
 */
function exitIfStaleWorker(): boolean {
  if (exiting) return true
  if (processRole() !== 'worker') return false
  if (process.env.NODE_ENV !== 'production' || process.env.pm_id === undefined) return false
  if (running || missingDetailsRunning) return false
  const newer = newerBuildOnDisk()
  if (!newer) return false
  exiting = true
  console.warn(`[ReportScheduler] worker is on build ${bootBuildId()} but build ${newer} is on disk — exiting so pm2 restarts it on the new build`)
  stopReportScheduler()
  // A short delay lets the log line flush before the process ends.
  setTimeout(() => process.exit(0), 2_000)
  return true
}

/**
 * Tour Missing Details (Settings → Tour Missing Details, OFF by default): the
 * daily D-10 round and the AI reply sweep. A round can take minutes (mail +
 * WhatsApp + AI per booking), so it runs beside the tick under its own guard
 * instead of holding every other report back.
 */
function kickMissingDetails(reason: string): void {
  if (missingDetailsRunning) return
  missingDetailsRunning = true
  import('@/lib/missing-details/runner')
    .then(m => m.runDueMissingDetails())
    .then(note => { if (note) console.log(`[ReportScheduler] ${reason} — tour missing details: ${note}`) })
    .catch(err => console.error('[ReportScheduler] tour missing details error:', err instanceof Error ? err.message : err))
    .finally(() => { missingDetailsRunning = false })
}

async function tick(reason: string): Promise<void> {
  if (exitIfStaleWorker()) return
  kickMissingDetails(reason)
  // A slow report must not stack ticks on top of itself.
  if (running) return
  running = true
  try {
    // The AI voice-call report shares this tick — same "send time is configured
    // at runtime" shape, and its own slot claim keeps it safe next to the HTTP cron.
    const callReport = await runDueCallReport()
      .catch(err => {
        console.error('[ReportScheduler] AI call report error:', err instanceof Error ? err.message : err)
        return null
      })
    if (callReport) {
      console.log(`[ReportScheduler] ${reason} — AI call report: ${callReport.status}${callReport.reason ? ` (${callReport.reason})` : ''}`)
    }

    // Complaints morning digest (default 06:00) — off until enabled in its settings.
    const digest = await import('@/lib/complaints/digest')
      .then(m => m.runDueComplaintDigest())
      .catch(err => {
        console.error('[ReportScheduler] complaints digest error:', err instanceof Error ? err.message : err)
        return null
      })
    if (digest) {
      console.log(`[ReportScheduler] ${reason} — complaints digest: ${digest.status}${digest.reason ? ` (${digest.reason})` : ''}`)
    }

    // MC Report automations (MC Report → Automate) — nothing fires unless one is switched on.
    const mcAuto = await import('@/lib/mc-auto-report/runner')
      .then(m => m.runDueMcAutomations())
      .catch(err => {
        console.error('[ReportScheduler] MC automations error:', err instanceof Error ? err.message : err)
        return []
      })
    for (const r of mcAuto) {
      console.log(`[ReportScheduler] ${reason} — MC automation "${r.name}": ${r.status}${r.reason ? ` (${r.reason})` : ''}`)
    }

    // Team Performance automations (Booking Logs → Team performance → Automate) — none fire until one is switched on.
    const teamPerf = await import('@/lib/team-performance/runner')
      .then(m => m.runDueTeamPerfAutomations())
      .catch(err => {
        console.error('[ReportScheduler] team performance automations error:', err instanceof Error ? err.message : err)
        return []
      })
    for (const r of teamPerf) {
      console.log(`[ReportScheduler] ${reason} — team performance "${r.name}": ${r.status}${r.reason ? ` (${r.reason})` : ''}`)
    }

    // File Arrival Change Report (QA #41, default 06:00) — off until enabled in Settings.
    const arrival = await import('@/lib/arrival-change-report/runner')
      .then(m => m.runDueArrivalReport())
      .catch(err => {
        console.error('[ReportScheduler] arrival change report error:', err instanceof Error ? err.message : err)
        return null
      })
    if (arrival) {
      console.log(`[ReportScheduler] ${reason} — arrival change report: ${arrival.status}${arrival.reason ? ` (${arrival.reason})` : ''}`)
    }

    const result = await runDueSchedules()
    if (result.fired.length) {
      for (const r of result.fired) {
        console.log(`[ReportScheduler] ${reason} — "${r.scheduleName}": ${r.status}${r.reason ? ` (${r.reason})` : ''}`)
      }
    }
  } catch (err) {
    console.error('[ReportScheduler] tick error:', err instanceof Error ? err.message : err)
  } finally {
    running = false
  }
}

export function startReportScheduler(): void {
  if (task) return // idempotent — instrumentation can run more than once in dev
  rememberBootBuild()
  try {
    task = cron.schedule('* * * * *', () => { void tick('tick') })
    console.log('[ReportScheduler] started — evaluating auto-report schedules every minute')
    // Boot catch-up: a deploy that lands after the send time still gets the report out.
    void tick('boot catch-up')
  } catch (err) {
    console.error('[ReportScheduler] start error:', err instanceof Error ? err.message : err)
  }
}

export function stopReportScheduler(): void {
  task?.stop()
  task = null
}
