/**
 * VN Suppliers timer — every 10 minutes, re-armed from the END of each run:
 *   - reads supplier email replies on open requests and has OpenAI decide
 *     approve / reject (Settings → AI reply check; auto-apply when confident);
 *   - once a day (Settings → daily sync + hour, Vietnam time) re-reads the
 *     supplier workbook into the directory.
 * Never emails a supplier. Idle until the VN services tables exist and while
 * Settings → VN services is OFF.
 */
import { runReplySweep } from './requests'
import { maybeDailySync } from './suppliers'
import { getVnSettings } from './settings'

const TICK_MS = 10 * 60_000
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
    const s = await getVnSettings(true)
    if (s.enabled) {
      const r = await runReplySweep()
      if (!r.ready) {
        if (!warnedMissing) console.log('[VN Suppliers] tables not created yet — sweep idle (bash prisma/sql/apply-vn-agenda-services.sh)')
        warnedMissing = true
      } else {
        const sync = await maybeDailySync()
        if (sync) console.log(`[VN Suppliers] daily sheet sync: ${sync.ok ? `+${sync.added} new, ${sync.updated} updated, ${sync.retired} retired` : `failed — ${sync.error}`}`)
      }
    }
  } catch (err) {
    console.error('[VN Suppliers] sweep error:', err instanceof Error ? err.message : err)
  } finally {
    arm(TICK_MS)
  }
}

export function startVnSupplierScheduler(): void {
  if (started) return
  started = true
  arm(90_000)
  console.log('[VN Suppliers] sweep started — supplier replies (AI) every 10 min, supplier sheet once a day')
}
