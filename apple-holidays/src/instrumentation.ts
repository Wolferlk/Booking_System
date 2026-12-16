// ── Master switch ─────────────────────────────────────────────────────────────
const BACKGROUND_AUTOMATION_ENABLED = true

export async function register() {
  if (!BACKGROUND_AUTOMATION_ENABLED) {
    console.log('[Instrumentation] Background automation is OFF — set BACKGROUND_AUTOMATION_ENABLED = true to re-enable')
    return
  }
  // Only run on the Node.js server side (not Edge or client)
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // OPS_PROCESS_ROLE=web → this process only serves pages; the background
    // jobs run in a separate OPS_PROCESS_ROLE=worker process (see process-role.ts).
    // Unset → both, exactly as before.
    const { processRole } = await import('@/lib/process-role')
    // Note the build this process boots on, before a later `next build` can
    // replace .next/BUILD_ID — run logs stamp it (lib/build-freshness.ts).
    const { rememberBootBuild } = await import('@/lib/build-freshness')
    rememberBootBuild()
    if (processRole() === 'web') {
      console.log('[Instrumentation] OPS_PROCESS_ROLE=web — background schedulers are NOT started in this process (the worker process runs them)')
      return
    }
    console.log(`[Instrumentation] OPS_PROCESS_ROLE=${processRole()} — starting background schedulers`)

    const { autoSubscribe } = await import('@/lib/mail-processor')
    await autoSubscribe()

    // Vercel cron jobs (vercel.json) only fire on Vercel infrastructure.
    // On self-hosted servers, start the background scheduler inside the process.
    if (!process.env.VERCEL) {
      const { startCronJobs } = await import('@/lib/cron-scheduler')
      startCronJobs()

      // NEW independent TQ auto-processor — checks confirm.booking@aahaas.com every
      // 5 min and processes only new mail (shares dedup keys, so no double token spend).
      const { startTqAutoScheduler } = await import('@/lib/tq-auto-scheduler')
      startTqAutoScheduler()

      // Auto-report schedules are configured at runtime, so this ticks every
      // minute and evaluates due times itself rather than baking in a cron expr.
      const { startReportScheduler } = await import('@/lib/reports/report-scheduler')
      startReportScheduler()

      // Booking Team Query Monitor — hourly sweep of the file-handler mailboxes
      // into the SharePoint query sheet. Interval is a runtime setting, so this
      // also ticks every minute and evaluates due-ness itself. Gated by the
      // query_monitor_enabled switch inside the tick.
      const { startQueryMonitorScheduler } = await import('@/lib/query-monitor/scheduler')
      startQueryMonitorScheduler()

      // Pre-Arrival Sync — refreshes bookings from AppleSystem N days before
      // arrival (default T−3). Gated by the as_presync_enabled switch inside the
      // job, and ships OFF, so booting this only arms the timer.
      const { startPreArrivalSyncScheduler } = await import('@/lib/as-prearrival-scheduler')
      void startPreArrivalSyncScheduler()

      // Upcoming Arrivals update check — daily (default 04:30), finds every
      // upcoming booking amended in AppleSystem and refreshes it through the
      // same safe path as "Fetch Data from API". Ships ON; switch and
      // auto-apply toggle live in New AS Booking → Upcoming Updates.
      const { startUpcomingSyncScheduler } = await import('@/lib/as-upcoming-scheduler')
      void startUpcomingSyncScheduler()

      // Checklist VN 2.1v — mirrors the VN desk's Excel checklist into OPS every
      // 2 hours (a setting). Read-only towards the workbook; a no-op until the
      // vn_sheet_checklist_* tables exist.
      const { startVnChecklistSheetScheduler } = await import('@/lib/vn-checklist-sheet/scheduler')
      startVnChecklistSheetScheduler()

      // VN Vendor Sync (Excel checklist → Tour Vendor) was retired on
      // 2026-11-12 — VN Driver Sync below replaces it.

      // VN Driver Sync — every 15 minutes (a setting), fills each upcoming VN
      // movement's driver from the VN team's Movement Chart workbook (OneDrive). Only
      // empty drivers (or ones it filled itself); a no-op until its tables exist.
      const { startVnDriverSyncScheduler } = await import('@/lib/vn-driver-sync/scheduler')
      startVnDriverSyncScheduler()

      // Excel → Agenda auto-update — keeps VN charts that were BUILT from the
      // Movement Chart Excel (Excel MC Generate) in step with it. Ships OFF
      // (vn_mc_auto_mode); never deletes, never overwrites OPS edits, never
      // touches drivers or sends WhatsApp. See lib/vn-mc-import/auto.ts.
      const { startMcAutoScheduler } = await import('@/lib/vn-mc-import/scheduler')
      startMcAutoScheduler()

      // MC Excel Feed — OPS movements → one Excel workbook (OPS columns only;
      // desk columns and rows are never touched). Ships OFF: a no-op until an
      // admin switches it on in Settings. See lib/mc-excel-feed/sync.ts.
      const { startMcExcelFeedScheduler } = await import('@/lib/mc-excel-feed/scheduler')
      startMcExcelFeedScheduler()
    }
  }
}
