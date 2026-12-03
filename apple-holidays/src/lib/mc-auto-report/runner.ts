/**
 * MC Report automations — send one, and the every-minute "is anything due?".
 *
 * Rides the auto-report tick (lib/reports/report-scheduler.ts in-process, and
 * /api/cron/auto-reports over HTTP). Each automation sends at most once per
 * local day: the day is claimed with a compare-and-swap before anything is
 * built, so two workers ticking together still send exactly once.
 *
 * Nothing is sent unless an automation exists AND is switched on.
 */
import { sendReportMail } from '@/lib/reports/report-mailer'
import { normalisePhone, sendViaMetaApi, sendWhatsAppText } from '@/lib/whatsapp'
import { clockInTz, dateInTz, dayOfWeek } from '@/lib/reports/report-window'
import { buildAutomation, type McAutoBuilt } from './build'
import { claimSlot, listAutomations, recordRun } from './store'
import type { McAutoReport, McAutoRunLog } from './types'

/** A send this late after its time still goes out (e.g. after a restart). */
const GRACE_MIN = 3 * 60
/** Graph refuses a sendMail payload much over ~4 MB; base64 adds a third. */
const MAX_ATTACH_BYTES = 2_800_000
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export interface McAutoSendResult {
  status: 'ok' | 'error' | 'skipped'
  reason?: string
  emails: number
  whatsapp: number
  whatsappFailed: number
  whatsappErrors: string[]
  movements: number
  tours: number
  window: string
}

export async function sendAutomation(a: McAutoReport, opts: {
  trigger: McAutoRunLog['trigger']
  by?: string | null
  /** Test send: these addresses / numbers only, never the saved recipients. */
  testEmails?: string[]
  testPhones?: string[]
  now?: Date
  /** Log the run on the automation (scheduled + manual sends do). */
  record?: boolean
}): Promise<McAutoSendResult> {
  const test = opts.trigger === 'test'
  const started = new Date()
  let built: McAutoBuilt | null = null
  const result: McAutoSendResult = { status: 'ok', emails: 0, whatsapp: 0, whatsappFailed: 0, whatsappErrors: [], movements: 0, tours: 0, window: '' }
  let error: string | null = null

  try {
    built = await buildAutomation(a, { now: opts.now, test })
    result.movements = built.stats.movements
    result.tours = built.stats.tours
    result.window = built.window.label

    if (!test && a.content.skipIfEmpty && built.stats.movements === 0) {
      result.status = 'skipped'
      result.reason = 'no matching movements'
    } else {
      const xlsx = built.excel
      const attachable = xlsx && xlsx.buffer.byteLength <= MAX_ATTACH_BYTES ? xlsx : null
      const notes: string[] = []
      if (xlsx && !attachable) notes.push(`Excel was ${(xlsx.buffer.byteLength / 1e6).toFixed(1)} MB — too large to attach`)

      // ── Email
      const to = test ? (opts.testEmails ?? []) : a.email.enabled ? a.email.to : []
      if (to.length) {
        const sent = await sendReportMail({
          to,
          cc: test ? [] : a.email.cc,
          bcc: test ? [] : a.email.bcc,
          subject: built.subject,
          html: built.html,
          attachments: attachable ? [{ name: attachable.filename, contentType: XLSX_TYPE, content: attachable.buffer }] : [],
        })
        result.emails = sent.recipients
      }

      // ── WhatsApp: summary text, then the Excel as a document.
      const phones = test ? (opts.testPhones ?? []) : a.whatsapp.enabled ? a.whatsapp.numbers : []
      for (const raw of phones) {
        const phone = normalisePhone(raw)
        if (!phone) continue
        try {
          const media = a.whatsapp.attachExcel && attachable
            ? { buffer: attachable.buffer, filename: attachable.filename, kind: 'document' as const, caption: `${a.emoji} ${a.name} — ${built.window.label}` }
            : undefined
          const meta = await sendViaMetaApi({ to: phone, message: built.whatsapp, media, audience: 'internal' })
          if (!meta) {
            // No Meta credentials: the notify proxy carries text only.
            const ok = await sendWhatsAppText(phone, built.whatsapp, 'Operations', { audience: 'internal' })
            if (!ok) throw new Error('WhatsApp is not configured on this server')
          }
          result.whatsapp++
        } catch (err) {
          result.whatsappFailed++
          const msg = err instanceof Error ? err.message : String(err)
          // 131047 / re-engagement: the number has not messaged us in 24 h.
          result.whatsappErrors.push(`${phone}: ${/131047|re-?engagement|24 ?h/i.test(msg) ? 'outside the 24-hour window — ask them to message the business number first' : msg.slice(0, 160)}`)
        }
      }

      if (!to.length && !phones.length) {
        result.status = 'skipped'
        result.reason = 'no recipients'
      } else if (result.emails === 0 && result.whatsapp === 0) {
        result.status = 'error'
        result.reason = result.whatsappErrors[0] ?? 'nothing was delivered'
      }
      if (notes.length) result.reason = [result.reason, ...notes].filter(Boolean).join(' · ')
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
    result.status = 'error'
    result.reason = error.slice(0, 300)
  }

  if (opts.record !== false && a.id) {
    const log: McAutoRunLog = {
      at: started.toISOString(), trigger: opts.trigger, by: opts.by ?? null, status: result.status,
      window: result.window, movements: result.movements, tours: result.tours,
      emails: result.emails, whatsapp: result.whatsapp, whatsappFailed: result.whatsappFailed,
      note: [result.reason, ...result.whatsappErrors].filter(Boolean).join(' · ').slice(0, 500) || null,
    }
    await recordRun(a.id, log, result.status === 'error' ? (result.reason ?? 'error') : null)
      .catch(e => console.error('[MC automation] could not record run:', e instanceof Error ? e.message : e))
  }
  return result
}

/** Is `a` due right now? Returns the local-day run key when it is. */
export function dueKey(a: McAutoReport, now: Date): string | null {
  if (!a.enabled) return null
  const tz = a.schedule.timezone
  const today = dateInTz(now, tz)
  if (!a.schedule.days.includes(dayOfWeek(today))) return null
  const { hour, minute } = clockInTz(now, tz)
  const late = hour * 60 + minute - (a.schedule.hour * 60 + a.schedule.minute)
  if (late < 0 || late > GRACE_MIN) return null
  if (a.lastRunKey === today) return null
  return today
}

/** Called every minute by the auto-report tick. */
export async function runDueMcAutomations(now: Date = new Date()): Promise<{ name: string; status: string; reason?: string }[]> {
  const all = await listAutomations()
  const out: { name: string; status: string; reason?: string }[] = []
  for (const a of all) {
    const key = dueKey(a, now)
    if (!key) continue
    if (!(await claimSlot(a.id, key))) continue
    const r = await sendAutomation(a, { trigger: 'schedule', now })
    out.push({ name: a.name, status: r.status, reason: r.reason })
  }
  return out
}
