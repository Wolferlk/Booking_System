/**
 * Automatic tour-confirmation send — now the Agenda Release gate.
 *
 * Until 2026-12-07 this emailed the agenda PDF to EVERY customer arriving in
 * 3 days, confirmed or not. The rule now (lib/agenda-release/*): only an
 * agenda Travel Experience has CONFIRMED (slide-to-confirm seal) goes to the
 * guest — by email and WhatsApp — from D-3; one confirmed late goes the moment
 * it is confirmed; an unconfirmed one is held and shown as "Held" everywhere.
 *
 * Kept as a thin wrapper so /api/cron/agenda-auto-send and the scheduler keep
 * their entry point. `auto_agenda_email_enabled` is still the master switch.
 */
import { runAgendaRelease } from '@/lib/agenda-release/engine'
import { LEGACY_SWITCH_KEY } from '@/lib/agenda-release/shared'

/** How many days before arrival the confirmed agenda goes out (Settings can override). */
export const AGENDA_LEAD_DAYS = Number(process.env.AGENDA_AUTO_EMAIL_LEAD_DAYS ?? '3')

export const SETTING_AGENDA_AUTO_EMAIL = LEGACY_SWITCH_KEY

export interface AgendaAutoSendResult {
  date:    string
  sent:    number
  skipped: number
  errors:  string[]
  held?:   number
  wouldSend?: { ref: string; trigger: string | null; to: string }[]
}

export async function runAgendaAutoSend(opts: { dryRun?: boolean } = {}): Promise<AgendaAutoSendResult> {
  const r = await runAgendaRelease({ dryRun: opts.dryRun, by: 'auto' })
  return {
    date: new Date().toISOString().slice(0, 10),
    sent: opts.dryRun ? r.wouldSend.length : r.sent,
    skipped: r.held,
    held: r.held,
    errors: r.skipped ? [r.skipped, ...r.errors] : r.errors,
    ...(opts.dryRun ? { wouldSend: r.wouldSend } : {}),
  }
}
