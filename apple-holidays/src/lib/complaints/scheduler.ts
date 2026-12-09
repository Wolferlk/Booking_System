/**
 * Complaints sweep timer — every 2 minutes, re-armed from the END of each run
 * so a slow AI pass never stacks. Does nothing (one quiet check) until the
 * ops_complaints tables exist. Serverless twin: /api/cron/complaints.
 * The 06:00 digest rides on the auto-report minute tick instead.
 */
import { runComplaintSweep } from './ingest'

const TICK_MS = 2 * 60_000
let timer: NodeJS.Timeout | null = null
let started = false
let warnedMissing = false

function arm(ms: number) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { void tick() }, ms)
  timer.unref?.()
}

async function tick() {
  try {
    const r = await runComplaintSweep()
    if (!r.ready) {
      if (!warnedMissing) console.log('[Complaints] tables not created yet — sweep idle (bash prisma/sql/apply-ops-complaints.sh)')
      warnedMissing = true
    } else {
      const n = r.added.calls + r.added.forms + r.added.whatsapp + (r.added.callRecheck ?? 0)
      if (n || r.notified || r.errors.length) {
        console.log(`[Complaints] +${r.added.calls} call, +${r.added.forms} form, +${r.added.whatsapp} WhatsApp, +${r.added.callRecheck ?? 0} call re-check; alerts sent ${r.notified}${r.errors.length ? `; errors: ${r.errors.join(' | ')}` : ''}`)
      }
    }
  } catch (err) {
    console.error('[Complaints] sweep error:', err instanceof Error ? err.message : err)
  } finally {
    arm(TICK_MS)
  }
}

export function startComplaintScheduler(): void {
  if (started) return
  started = true
  arm(60_000)
  console.log('[Complaints] sweep started — AI-call alerts, feedback forms and WhatsApp every 2 min')
}
