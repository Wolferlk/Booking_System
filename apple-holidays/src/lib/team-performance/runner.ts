/**
 * Team Performance automations — send one, and the every-minute "is anything due?".
 *
 * Rides the auto-report tick (lib/reports/report-scheduler.ts in-process and
 * /api/cron/auto-reports over HTTP). Each automation sends at most once per
 * scheduled slot, claimed with a compare-and-swap before anything is built.
 */
import { sendReportMail } from '@/lib/reports/report-mailer'
import { buildTeamReport, type PersonRow, type TeamReport } from './compute'
import { renderPersonEmail, renderTeamEmail } from './html'
import { buildWorkbook } from './workbook'
import { claimSlot, listAutomations, recordRun, type RunLog, type TeamPerfAutomation } from './automations'
import { localParts, resolveAutoWindow } from './window'

const GRACE_MIN = 3 * 60
const MAX_ATTACH_BYTES = 2_800_000
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export interface SendResult {
  status: 'ok' | 'error' | 'skipped'
  reason?: string
  emails: number
  people: number
  window: string
}

async function excelFor(rep: TeamReport) {
  const x = await buildWorkbook(rep)
  return x.buffer.byteLength <= MAX_ATTACH_BYTES ? [{ name: x.filename, contentType: XLSX, content: Buffer.from(x.buffer) }] : []
}

export async function sendTeamPerfAutomation(a: TeamPerfAutomation, opts: {
  trigger: RunLog['trigger']
  by?: string | null
  testEmails?: string[]
  now?: Date
  record?: boolean
}): Promise<SendResult> {
  const test = opts.trigger === 'test'
  const started = new Date()
  const result: SendResult = { status: 'ok', emails: 0, people: 0, window: '' }
  const notes: string[] = []

  try {
    const window = resolveAutoWindow(a.window, a.schedule.timezone, opts.now)
    result.window = window.label
    const title = a.content.title || undefined

    if (a.audience === 'team') {
      const rep = await buildTeamReport({ window, country: a.country, only: a.people.length ? a.people : null })
      result.people = rep.people.length
      if (!test && a.content.skipIfEmpty && rep.team.actions === 0) {
        result.status = 'skipped'
        result.reason = 'no recorded activity'
      } else {
        const to = test ? (opts.testEmails ?? []) : a.email.to
        if (!to.length) { result.status = 'skipped'; result.reason = 'no "To" recipients' } else {
          const { subject, html } = renderTeamEmail(rep, { test, details: a.content.details, top: a.content.top, title })
          const sent = await sendReportMail({
            to, cc: test ? [] : a.email.cc, bcc: test ? [] : a.email.bcc,
            subject: test ? `[TEST] ${subject}` : subject, html,
            attachments: a.content.attachExcel ? await excelFor(rep) : [],
          })
          result.emails = sent.recipients
        }
      }
    } else {
      // Individual report cards: ranks use the whole team, each mail one person.
      const rep = await buildTeamReport({ window, country: a.country })
      const pick: PersonRow[] = a.people.length
        ? rep.people.filter(p => a.people.includes(p.key) || (p.userId && a.people.includes(p.userId)))
        : rep.people.filter(p => p.hasAccount && p.actions > 0)
      const missing = a.people.length ? a.people.length - pick.length : 0
      if (missing > 0) notes.push(`${missing} picked ${missing === 1 ? 'person had' : 'people had'} no activity`)
      const teamSize = rep.people.filter(p => p.actions > 0).length
      const list = test ? pick.slice(0, 2) : pick
      if (!list.length) { result.status = 'skipped'; result.reason = 'nobody to report on' }
      for (const r of list) {
        if (!test && a.content.skipIfEmpty && r.actions === 0) continue
        const to = test ? (opts.testEmails ?? []) : [...(a.sendToPerson && r.email ? [r.email] : []), ...a.email.to]
        if (!to.length) { notes.push(`${r.name}: no email address`); continue }
        try {
          const { subject, html } = renderPersonEmail(rep, r, { test, title, teamSize })
          const sent = await sendReportMail({
            to, cc: test ? [] : a.email.cc, bcc: test ? [] : a.email.bcc,
            subject: test ? `[TEST] ${subject} (${r.name})` : subject, html,
            attachments: a.content.attachExcel ? await excelFor({ ...rep, people: [r] }) : [],
          })
          result.emails += sent.recipients
          result.people++
        } catch (err) {
          notes.push(`${r.name}: ${(err instanceof Error ? err.message : String(err)).slice(0, 140)}`)
        }
      }
      if (list.length && result.people === 0 && result.status === 'ok') {
        result.status = notes.length ? 'error' : 'skipped'
        result.reason = notes[0] ?? 'nothing to send'
      }
    }
  } catch (err) {
    result.status = 'error'
    result.reason = (err instanceof Error ? err.message : String(err)).slice(0, 300)
  }
  if (notes.length) result.reason = [result.reason, ...notes].filter(Boolean).join(' · ').slice(0, 500)

  if (opts.record !== false && a.id && !test) {
    await recordRun(a.id, {
      at: started.toISOString(), trigger: opts.trigger, by: opts.by ?? null, status: result.status,
      window: result.window, emails: result.emails, people: result.people, note: result.reason ?? null,
    }).catch(e => console.error('[TeamPerf automation] could not record run:', e instanceof Error ? e.message : e))
  }
  return result
}

/** Does the schedule send on this local date? */
export function sendsOn(s: TeamPerfAutomation['schedule'], date: string): boolean {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay()
  const dom = Number(date.slice(8, 10))
  const [y, m] = date.split('-').map(Number)
  const wantDom = Math.min(s.monthDay, new Date(Date.UTC(y, m, 0)).getUTCDate())
  return s.frequency === 'daily' ? s.days.includes(dow)
    : s.frequency === 'weekly' ? dow === s.weekday
      : s.frequency === 'monthly' ? dom === wantDom
        : m === s.month && dom === wantDom
}

/** Is `a` due right now? Returns the slot key (local date) when it is. */
export function dueKey(a: TeamPerfAutomation, now: Date): string | null {
  if (!a.enabled) return null
  const s = a.schedule
  const { date, minute } = localParts(now, s.timezone)
  if (!sendsOn(s, date)) return null
  const late = minute - (s.hour * 60 + s.minute)
  if (late < 0 || late > GRACE_MIN) return null
  if (a.lastRunKey === date) return null
  return date
}

/** Next send as local "yyyy-mm-dd hh:mm" (for the UI). */
export function nextRunLabel(a: TeamPerfAutomation, now: Date = new Date()): string | null {
  if (!a.enabled) return null
  const s = a.schedule
  const at = s.hour * 60 + s.minute
  const hhmm = `${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`
  const { date: today, minute } = localParts(now, s.timezone)
  for (let i = 0; i < 400; i++) {
    const d = new Date(Date.parse(`${today}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10)
    if (!sendsOn(s, d)) continue
    if (i === 0 && (a.lastRunKey === d || minute > at + GRACE_MIN)) continue
    return `${d} ${hhmm}`
  }
  return null
}

/** Called every minute by the auto-report tick. */
export async function runDueTeamPerfAutomations(now: Date = new Date()): Promise<{ name: string; status: string; reason?: string }[]> {
  const all = await listAutomations()
  const out: { name: string; status: string; reason?: string }[] = []
  for (const a of all) {
    const key = dueKey(a, now)
    if (!key) continue
    if (!(await claimSlot(a.id, key))) continue
    const r = await sendTeamPerfAutomation(a, { trigger: 'schedule', now })
    out.push({ name: a.name, status: r.status, reason: r.reason })
  }
  return out
}
