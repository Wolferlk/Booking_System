/**
 * DoubleTick group mirror timer — every minute, re-armed from the END of each
 * run so a slow pass never stacks. Idle (one quiet check) until the API key,
 * the doubletick_* tables and the admin switch are all in place.
 * Serverless twin: /api/cron/doubletick.
 */
import { runDoubleTickMirror } from './server'

const TICK_MS = 60_000
let timer: NodeJS.Timeout | null = null
let started = false
let lastIdle: string | null = null

function arm(ms: number) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { void tick() }, ms)
  timer.unref?.()
}

async function tick() {
  try {
    const r = await runDoubleTickMirror()
    if (r.idle) {
      if (r.idle !== lastIdle && r.idle !== 'previous run still going') console.log(`[DoubleTick] group mirror idle — ${r.idle}`)
      lastIdle = r.idle
    } else {
      lastIdle = null
      if (r.sent || r.failed || r.retried) console.log(`[DoubleTick] ${r.groups} groups · ${r.sent} copied · ${r.failed} failed · ${r.retried} retried`)
    }
  } catch (err) {
    console.error('[DoubleTick] mirror error:', err instanceof Error ? err.message : err)
  } finally {
    arm(TICK_MS)
  }
}

export function startDoubleTickScheduler(): void {
  if (started) return
  started = true
  arm(90_000)
  console.log('[DoubleTick] group mirror timer started — every minute (does nothing until switched on)')
}
