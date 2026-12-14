/**
 * Tour Missing Details — the daily round and the reply sweep.
 *
 * Both ride the shared per-minute auto-report tick (lib/reports/report-scheduler.ts
 * and /api/cron/auto-reports). Nothing runs while Settings → Tour Missing Details
 * is switched off (the default).
 *
 *  - Daily round, at the configured local time on the chosen weekdays: every
 *    live booking arriving within `triggerDays` that is missing something gets
 *    its first mail, or a reminder when the rhythm says one is due
 *    (daily / every N days / off; from `urgentDays` before arrival the reminder
 *    goes every round, marked URGENT; never more than `maxReminders`). The day
 *    is claimed in settings first, so two workers never both send.
 *  - Reply sweep, every `replyAi.everyMinutes`: reads new replies on every open
 *    thread and applies / queues what the AI finds (ai-reply.ts).
 */
import { clockInTz } from '@/lib/reports/report-window'
import { testBookingGuestBlockRefs } from '@/lib/test-bookings'
import { collectRows, todayIn } from './collect'
import { sendOutreach } from './outreach'
import { sweepReplies } from './ai-reply'
import { getMdConfig, mutateMdConfig, getOutreachStates, mutateOutreachState, event } from './store'
import { dayDiff, shiftDay, type MdRow, type MdRun, type MissingDetailsConfig, type OutreachState } from './shared'

const GRACE_MIN = 4 * 60

export type PlanAction = 'first' | 'reminder' | 'urgent' | 'skip' | 'resolve'

export interface PlanLine {
  bookingRef: string
  arrival: string
  daysToGo: number
  action: PlanAction
  reason: string
  missing: string[]
  hasEmail: boolean
  hasPhone: boolean
}

/** Is a reminder due today for a contacted booking? */
function reminderDue(s: OutreachState, today: string, daysToGo: number, cfg: MissingDetailsConfig): { due: boolean; urgent: boolean; why: string } {
  const urgent = daysToGo <= cfg.reminder.urgentDays
  if (s.reminders >= cfg.reminder.maxReminders) return { due: false, urgent, why: `Reached the ${cfg.reminder.maxReminders}-reminder limit — left to the desk` }
  if (s.lastSentDay === today) return { due: false, urgent, why: 'Already contacted today' }
  if (urgent) return { due: true, urgent, why: `Urgent (D-${daysToGo})` }
  if (cfg.reminder.mode === 'off') return { due: false, urgent, why: 'Reminders are off' }
  if (cfg.reminder.mode === 'daily') return { due: true, urgent, why: 'Daily reminder' }
  const since = s.lastSentDay ? dayDiff(s.lastSentDay, today) : 999
  return since >= cfg.reminder.everyDays
    ? { due: true, urgent, why: `Every ${cfg.reminder.everyDays} days` }
    : { due: false, urgent, why: `Next reminder in ${cfg.reminder.everyDays - since} day(s)` }
}

/** What the round would do today. Sends nothing. */
export async function planRound(cfg: MissingDetailsConfig, now: Date = new Date()): Promise<{ today: string; lines: PlanLine[]; rows: MdRow[] }> {
  const today = todayIn(cfg.timezone, now)
  const rows = await collectRows(cfg, {
    from: today,
    to: shiftDay(today, cfg.triggerDays),
    countries: cfg.countries.length ? cfg.countries : null,
  })
  const states = await getOutreachStates(rows.map(r => r.bookingRef))
  const tests = new Set((await testBookingGuestBlockRefs().catch(() => [] as string[])).map(t => t.toUpperCase()))

  const lines: PlanLine[] = rows.map(r => {
    const s = states.get(r.bookingRef.toUpperCase()) ?? null
    const base = {
      bookingRef: r.bookingRef, arrival: r.arrival, daysToGo: r.daysToGo, missing: r.missing.map(m => m.key),
      hasEmail: r.contacts.guestEmails.length > 0 || !!r.contacts.agentEmail,
      hasPhone: !!r.contacts.guestPhone || !!r.contacts.agentPhone,
    }
    if (!r.missing.length) {
      return s && !s.resolvedAt && (s.mails || s.whatsapps)
        ? { ...base, action: 'resolve' as const, reason: 'Everything received' }
        : { ...base, action: 'skip' as const, reason: 'Nothing missing' }
    }
    if (tests.has(r.bookingRef.toUpperCase())) return { ...base, action: 'skip' as const, reason: 'Test booking' }
    if (s?.paused) return { ...base, action: 'skip' as const, reason: `Paused${s.pausedBy ? ` by ${s.pausedBy}` : ''}` }
    if (!base.hasEmail && !base.hasPhone) return { ...base, action: 'skip' as const, reason: 'No email and no phone for guest or agent' }
    if (!s || (!s.mails && !s.whatsapps)) return { ...base, action: 'first' as const, reason: 'First request' }
    const d = reminderDue(s, today, r.daysToGo, cfg)
    return d.due
      ? { ...base, action: d.urgent ? 'urgent' as const : 'reminder' as const, reason: d.why }
      : { ...base, action: 'skip' as const, reason: d.why }
  })
  return { today, lines, rows }
}

export interface RoundResult { status: 'ok' | 'skipped' | 'error'; reason?: string; checked: number; firstMails: number; reminders: number; whatsapps: number; failed: number; lines: (PlanLine & { result?: string })[] }

export async function runRound(opts: { trigger: MdRun['trigger']; by?: string | null; now?: Date; cfg?: MissingDetailsConfig }): Promise<RoundResult> {
  const cfg = opts.cfg ?? await getMdConfig()
  const out: RoundResult = { status: 'ok', checked: 0, firstMails: 0, reminders: 0, whatsapps: 0, failed: 0, lines: [] }
  try {
    const plan = await planRound(cfg, opts.now)
    out.checked = plan.lines.length
    let sent = 0
    for (const line of plan.lines) {
      if (line.action === 'resolve') {
        await mutateOutreachState(line.bookingRef, s => s.resolvedAt ? null : ({
          ...s, resolvedAt: new Date().toISOString(), lastMissing: [], events: [...s.events, event('resolved', 'Everything received — no more reminders')],
        })).catch(() => null)
        out.lines.push({ ...line, result: 'resolved' })
        continue
      }
      if (line.action === 'skip') { out.lines.push(line); continue }
      if (sent >= cfg.maxPerRun) { out.lines.push({ ...line, action: 'skip', reason: `Run limit of ${cfg.maxPerRun} reached` }); continue }
      sent++
      const r = await sendOutreach(line.bookingRef, { trigger: 'auto', by: opts.by ?? null, cfg, now: opts.now })
      if (r.mailed) line.action === 'first' ? out.firstMails++ : out.reminders++
      out.whatsapps += r.whatsapps.filter(w => w.ok).length
      if (!r.ok) out.failed++
      out.lines.push({ ...line, result: r.ok ? `mail ${r.mailed ? '✓' : '—'} · WhatsApp ${r.whatsapps.filter(w => w.ok).length}` : `failed: ${r.reason}` })
      await new Promise(res => setTimeout(res, 250))
    }
  } catch (err) {
    out.status = 'error'
    out.reason = (err instanceof Error ? err.message : String(err)).slice(0, 400)
  }

  const run: MdRun = {
    at: new Date().toISOString(), trigger: opts.trigger, by: opts.by ?? null, status: out.status,
    note: out.reason ?? null, checked: out.checked, firstMails: out.firstMails, reminders: out.reminders,
    whatsapps: out.whatsapps, failed: out.failed,
  }
  await mutateMdConfig(c => ({
    ...c, lastRunAt: run.at, lastStatus: run.status, lastError: out.status === 'error' ? (out.reason ?? 'error') : null,
    history: [run, ...c.history].slice(0, 20),
  })).catch(e => console.error('[missing-details] could not record run:', e instanceof Error ? e.message : e))
  return out
}

/** Called every minute by the auto-report tick. */
export async function runDueMissingDetails(now: Date = new Date()): Promise<string | null> {
  const cfg = await getMdConfig()
  if (!cfg.enabled) return null
  const notes: string[] = []

  // Reply sweep — throttled, claimed so only one worker reads at a time.
  if (cfg.replyAi.enabled) {
    const last = cfg.lastReplySweepAt ? Date.parse(cfg.lastReplySweepAt) : 0
    if (now.getTime() - last >= cfg.replyAi.everyMinutes * 60_000) {
      const stamp = now.toISOString()
      const claimed = await mutateMdConfig(c => c.lastReplySweepAt === cfg.lastReplySweepAt ? { ...c, lastReplySweepAt: stamp } : null).catch(() => false)
      if (claimed) {
        const r = await sweepReplies().catch(err => { console.error('[missing-details] reply sweep:', err); return null })
        if (r && (r.newReplies || r.applied || r.suggested)) notes.push(`replies ${r.newReplies}, applied ${r.applied}, queued ${r.suggested}`)
      }
    }
  }

  // Daily round.
  const today = todayIn(cfg.timezone, now)
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay()
  const { hour, minute } = clockInTz(now, cfg.timezone)
  const late = hour * 60 + minute - (cfg.hour * 60 + cfg.minute)
  if (cfg.days.includes(weekday) && late >= 0 && late <= GRACE_MIN && cfg.lastRunKey !== today) {
    const claimed = await mutateMdConfig(c => c.lastRunKey === today ? null : { ...c, lastRunKey: today, lastRunAt: now.toISOString() }).catch(() => false)
    if (claimed) {
      const r = await runRound({ trigger: 'schedule', now, cfg: { ...cfg, lastRunKey: today } })
      notes.push(`round ${r.status}: ${r.firstMails} first, ${r.reminders} reminders, ${r.whatsapps} WhatsApp, ${r.failed} failed${r.reason ? ` (${r.reason})` : ''}`)
    }
  }
  return notes.length ? notes.join(' · ') : null
}
