/**
 * AI Mails timer — every 5 minutes (re-armed from the END of each run) pulls
 * replies to every tracked mail thread into AI Mails. Never sends a mail.
 * Settings key `ai_mails_reply_sweep` = 'false' keeps it idle.
 */
import { runMailReplySweep } from './reply-sweep'

const TICK_MS = 5 * 60_000
let timer: NodeJS.Timeout | null = null
let started = false

function arm(ms: number) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { void tick() }, ms)
  timer.unref?.()
}

async function tick() {
  try {
    const r = await runMailReplySweep()
    if (r.newMessages > 0 || r.errors.length) {
      console.log(`[AI Mails] reply sweep: ${r.newMessages} new repl${r.newMessages === 1 ? 'y' : 'ies'} in ${r.threads} thread(s)` +
        (r.errors.length ? ` — ${r.errors.length} error(s): ${r.errors[0]}` : ''))
    }
  } catch (err) {
    console.error('[AI Mails] reply sweep error:', err instanceof Error ? err.message : err)
  } finally {
    arm(TICK_MS)
  }
}

export function startAiMailsReplyScheduler(): void {
  if (started) return
  started = true
  arm(120_000)
  console.log('[AI Mails] reply sweep started — every 5 min')
}
