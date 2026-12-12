/**
 * Agenda Release scheduler — pure Node backend (no OS cron).
 *
 * Was: one shot a day at 09:00 Colombo emailing every D-3 arrival.
 * Now: a sweep every 10 minutes. Each booking decides for itself (guest-local
 * time, lib/agenda-release/shared.ts → deriveRelease) whether its CONFIRMED
 * agenda is due: D-3 from 09:00 guest time, or straight away when TE confirms
 * late. Unconfirmed agendas are only held and reported — never sent.
 *
 * The run function has its own cross-instance lock and per-booking claim, so a
 * second server cannot double-send. Master switch: `auto_agenda_email_enabled`.
 */
import * as cron from 'node-cron'
import type { ScheduledTask } from 'node-cron'
import { runAgendaRelease } from '@/lib/agenda-release/engine'
import { runAgendaCallGate } from '@/lib/agenda-gate'

const TZ = process.env.AGENDA_AUTO_EMAIL_TZ || 'Asia/Colombo'

let task: ScheduledTask | null = null

async function tick(reason: string): Promise<void> {
  try {
    const r = await runAgendaRelease({ by: 'auto' })
    if (!r.skipped && (r.sent || r.failed)) {
      console.log(`[AgendaRelease] ${reason} — checked ${r.checked}, sent ${r.sent}, held ${r.held}, failed ${r.failed}`)
    }
  } catch (err) {
    console.error('[AgendaRelease] tick error:', err instanceof Error ? err.message : err)
  }
  // Settings → "Guest contact only after agenda confirmed" → AI calls: pause the
  // call server for unconfirmed trips, resume once confirmed. Off = hands back
  // anything it paused, otherwise a no-op.
  try {
    const g = await runAgendaCallGate()
    if (g.paused || g.resumed || g.failed) {
      console.log(`[AgendaGate] ${reason} — paused ${g.paused}, resumed ${g.resumed}, failed ${g.failed}${g.errors.length ? ` (${g.errors.slice(0, 3).join('; ')})` : ''}`)
    }
  } catch (err) {
    console.error('[AgendaGate] tick error:', err instanceof Error ? err.message : err)
  }
}

export async function startAgendaAutoSendScheduler(): Promise<void> {
  try {
    if (task) return // idempotent
    task = cron.schedule('*/10 * * * *', () => { void tick('scheduled tick') }, { timezone: TZ })
    console.log('[AgendaRelease] sweep scheduled every 10 min — confirmed agendas only')
    setTimeout(() => { void tick('boot') }, 90_000)
  } catch (err) {
    console.error('[AgendaRelease] start error:', err instanceof Error ? err.message : err)
  }
}
