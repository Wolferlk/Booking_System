/**
 * Which part of the app this Node process runs — set with OPS_PROCESS_ROLE.
 *
 *   (unset) / all  — web pages AND every background scheduler (the old setup).
 *   web            — web pages only. No schedulers, no "first reader after the
 *                    interval starts the sweep" kicks. Users never wait behind
 *                    a background job.
 *   worker         — every background scheduler. Run it as a second pm2
 *                    process on a port nothing routes to.
 *
 * Why: Node runs all JavaScript on one thread. While a background job is busy
 * (the VN Driver Sync reading a 20,000-row workbook, say), every page request
 * in the same process waits — on 2026-12-09 the site stopped answering for
 * 75 s – 2.5 min several times an hour while the server's other CPUs sat idle.
 *
 * Dependency-free on purpose: instrumentation.ts and the page-read kicks import
 * it without pulling in anything heavy.
 */
export type ProcessRole = 'all' | 'web' | 'worker'

export function processRole(): ProcessRole {
  const v = (process.env.OPS_PROCESS_ROLE ?? '').trim().toLowerCase()
  return v === 'web' || v === 'worker' ? v : 'all'
}

/** False only in a `web` process — background jobs belong to the worker there. */
export function runsBackgroundJobs(): boolean {
  return processRole() !== 'web'
}
