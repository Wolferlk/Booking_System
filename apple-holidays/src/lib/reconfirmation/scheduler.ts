/**
 * Reconfirmation desk timer: one engine tick every 2 minutes, re-armed from
 * the END of each run so a slow tick never stacks. With Settings → Automatic
 * off, a tick only reads call results back (nothing goes out).
 */
import { runReconfirmEngine } from './engine'

const TICK_MS = 2 * 60_000
let timer: NodeJS.Timeout | null = null
let started = false

function arm(ms: number) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { void tick() }, ms)
  timer.unref?.()
}

async function tick() {
  try {
    const r = await runReconfirmEngine()
    if (r.opened || r.called || r.fallbacks || r.errors.length) {
      console.log(`[Reconfirm] opened ${r.opened} · called ${r.called} · fallback ${r.fallbacks}${r.errors.length ? ` · errors: ${r.errors.slice(0, 5).join(' | ')}` : ''}`)
    }
  } catch (err) {
    console.error('[Reconfirm] tick error:', err instanceof Error ? err.message : err)
  } finally {
    arm(TICK_MS)
  }
}

export function startReconfirmScheduler(): void {
  if (started) return
  started = true
  arm(90_000)
  console.log('[Reconfirm] engine started — tick every 2 min (Settings → Automatic decides whether it calls / sends)')
}
