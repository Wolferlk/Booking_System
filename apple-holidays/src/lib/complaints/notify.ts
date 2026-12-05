/**
 * Complaints hub — "a new complaint just came in" alerts to the owning team.
 *
 * Email goes through the same Graph report mailer as the auto-reports; WhatsApp
 * through the internal-audience sender. Nothing leaves unless Settings → Auto
 * alerts is ON; a complaint below the minimum severity is marked skipped. Each
 * complaint is claimed (pending → sending) before anything is sent, so the timer
 * and the HTTP cron can never page a team twice.
 *
 * WhatsApp note: Meta only delivers free-form text to a number that messaged
 * the business in the last 24 h. The approved `ops_complaint_alert` template
 * (see ./wa.ts) is used first; numbers outside the window without it are
 * reported as NOT sent rather than counted as ok.
 */
import { sendReportMail } from '@/lib/reports/report-mailer'
import { countryLabel, type OperationCountry } from '@/lib/country-detection'
import { sendStaffWhatsApp, type WaAttempt } from './wa'
import {
  claimNotification, finishNotification, pendingNotifications, setNotifySkipped, addEvent,
} from './store'
import {
  categoryLabel, SEVERITY_RANK, SOURCE_META,
  type Complaint, type ComplaintSettings, type ComplaintTeam,
} from './types'

export const APP_URL = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? 'https://ops.aahaas.com').replace(/\/$/, '')

export const complaintLink = (c: Pick<Complaint, 'id'>) => `${APP_URL}/dashboard/complaints?open=${encodeURIComponent(c.id)}`

const esc = (s: string | null | undefined) => (s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const SEV_COLOR: Record<string, { bg: string; fg: string; label: string }> = {
  high:   { bg: '#fee2e2', fg: '#b91c1c', label: 'HIGH' },
  medium: { bg: '#fef3c7', fg: '#b45309', label: 'MEDIUM' },
  low:    { bg: '#e0f2fe', fg: '#0369a1', label: 'LOW' },
}
export const SRC_COLOR: Record<string, string> = { AI_CALL: '#7c3aed', FORM: '#d97706', WHATSAPP: '#059669' }

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: process.env.REPORT_TZ || 'Asia/Colombo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

export function renderAlertHtml(c: Complaint, team: ComplaintTeam | null): string {
  const sev = SEV_COLOR[c.severity]
  const src = SOURCE_META[c.source]
  const who = [c.guestName, c.bookingRef, c.country ? countryLabel(c.country as OperationCountry) : null].filter(Boolean).join(' · ')
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 18px rgba(15,23,42,.08)">
<tr><td style="background:linear-gradient(135deg,#e11d48,#7c3aed);padding:22px 26px;color:#fff">
  <div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.85">New guest complaint${team ? ` · ${esc(team.name)}` : ''}</div>
  <div style="font-size:21px;font-weight:700;margin-top:6px;line-height:1.3">${esc(c.title)}</div>
</td></tr>
<tr><td style="padding:20px 26px 6px">
  <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${sev.bg};color:${sev.fg};font-size:11px;font-weight:700">${sev.label}</span>
  <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#f1f5f9;color:${SRC_COLOR[c.source]};font-size:11px;font-weight:700;margin-left:6px">${esc(src.short)}</span>
  <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:#f1f5f9;color:#334155;font-size:11px;font-weight:600;margin-left:6px">${esc(categoryLabel(c.category))}</span>
  <div style="margin-top:14px;font-size:14px;color:#334155"><b>${esc(who || 'Guest not matched to a booking')}</b>${c.phone ? ` · +${esc(c.phone.replace(/^\+/, ''))}` : ''}</div>
  <div style="font-size:12px;color:#64748b;margin-top:2px">Raised ${esc(fmtTime(c.raisedAt))}${c.repeatCount > 1 ? ` · said ${c.repeatCount}×` : ''}</div>
</td></tr>
${c.quote ? `<tr><td style="padding:14px 26px 0"><div style="background:#f8fafc;border-left:4px solid ${SRC_COLOR[c.source]};border-radius:10px;padding:12px 14px;font-size:14px;font-style:italic;color:#1e293b">“${esc(c.quote).slice(0, 900)}”</div></td></tr>` : ''}
${c.details ? `<tr><td style="padding:14px 26px 0;font-size:13px;color:#475569;white-space:pre-line">${esc(c.details).slice(0, 1500)}</td></tr>` : ''}
<tr><td style="padding:22px 26px 26px">
  <a href="${complaintLink(c)}" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;padding:11px 20px;border-radius:10px;font-weight:600;font-size:14px">Open &amp; acknowledge →</a>
  <div style="font-size:11px;color:#94a3b8;margin-top:14px">You get this because your team owns ${esc(categoryLabel(c.category))} complaints in OPS → Complaints.</div>
</td></tr>
</table></td></tr></table></body></html>`
}

function waText(c: Complaint, team: ComplaintTeam | null): string {
  const icon = c.severity === 'high' ? '🔴' : c.severity === 'medium' ? '🟠' : '🔵'
  const who = [c.bookingRef, c.guestName].filter(Boolean).join(' · ')
  return [
    `${icon} *New complaint* (${SOURCE_META[c.source].short}${team ? ` → ${team.name}` : ''})`,
    `*${c.title}*`,
    who ? `👤 ${who}` : null,
    c.quote ? `💬 "${c.quote.slice(0, 280)}${c.quote.length > 280 ? '…' : ''}"` : c.details ? `📝 ${c.details.slice(0, 280)}` : null,
    `Severity: ${c.severity.toUpperCase()} · ${categoryLabel(c.category)}`,
    `👉 ${complaintLink(c)}`,
  ].filter(Boolean).join('\n')
}

function sendWa(phone: string, c: Complaint, team: ComplaintTeam | null): Promise<WaAttempt> {
  const params = [
    `${c.severity.toUpperCase()} · ${c.title}`,
    [c.bookingRef, c.guestName].filter(Boolean).join(' · ') || 'Guest not matched to a booking',
    complaintLink(c),
  ]
  return sendStaffWhatsApp({
    phone,
    text: waText(c, team),
    label: team?.name ?? 'Team',
    template: {
      params,
      rendered: `New guest complaint: ${params[0]}\nBooking / guest: ${params[1]}\n\nPlease open it and acknowledge:\n${params[2]}\n\nThank you.`,
    },
  })
}

export interface NotifyOutcome {
  state: 'sent' | 'partial' | 'failed' | 'skipped'
  emails: number
  /** Accepted by Meta (delivery shows later per wamid). */
  whatsappOk: number
  /** Not sent — outside the 24 h window with no template, or an API error. */
  whatsappFailed: number
  /** One row per number: how it went out, its wamid, or why it didn't. */
  wa?: WaAttempt[]
  error?: string
}

/** Send one complaint's alert now. `force` = the "Notify team" button (ignores switch + severity). */
export async function notifyComplaint(
  c: Complaint, s: ComplaintSettings, opts: { force?: boolean; by?: { id: string | null; name: string | null } } = {},
): Promise<NotifyOutcome> {
  const team = s.teams.find(t => t.id === c.team) ?? null
  const emails = Array.from(new Set([...(team?.emails ?? [])]))
  const cc = s.autoAlert.ccEmails
  const phones = team?.whatsapp ?? []
  const wantEmail = opts.force || s.autoAlert.email
  const wantWa = opts.force || s.autoAlert.whatsapp

  const out: NotifyOutcome = { state: 'skipped', emails: 0, whatsappOk: 0, whatsappFailed: 0 }
  const errors: string[] = []

  if (wantEmail && (emails.length || cc.length)) {
    try {
      const r = await sendReportMail({
        to: emails.length ? emails : cc,
        cc: emails.length ? cc : [],
        subject: `${c.severity === 'high' ? '🔴 ' : ''}Complaint: ${c.title}${c.bookingRef ? ` · ${c.bookingRef}` : ''}`,
        html: renderAlertHtml(c, team),
      })
      out.emails = r.recipients
    } catch (err) {
      errors.push(`email: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (wantWa && phones.length) {
    out.wa = []
    for (const p of phones) {
      const a = await sendWa(p, c, team).catch((err): WaAttempt => ({
        phone: p, ok: false, via: 'none', wamid: null, windowOpen: false, error: err instanceof Error ? err.message : String(err),
      }))
      out.wa.push(a)
      a.ok ? out.whatsappOk++ : out.whatsappFailed++
    }
  }

  const tried = (wantEmail && (emails.length || cc.length) ? 1 : 0) + (wantWa ? phones.length : 0)
  const ok = (out.emails ? 1 : 0) + out.whatsappOk
  out.state = !tried ? 'skipped' : ok === 0 ? 'failed' : errors.length || out.whatsappFailed ? 'partial' : 'sent'
  if (errors.length) out.error = errors.join(' | ').slice(0, 500)

  await finishNotification(c.id, out.state, { ...out, team: team?.id ?? null, at: new Date().toISOString() })
  await addEvent(c.id, 'notify', opts.by?.id ?? null, opts.by?.name ?? (opts.force ? null : 'Auto alert'),
    out.state === 'skipped' ? 'No team recipients configured' : null,
    { state: out.state, emails: out.emails, whatsappOk: out.whatsappOk, whatsappFailed: out.whatsappFailed, wa: out.wa ?? null, team: team?.name ?? null, error: out.error ?? null })
  return out
}

/** Work through every pending alert. Returns how many were actually sent. */
export async function notifyPending(s: ComplaintSettings): Promise<number> {
  const pending = await pendingNotifications(25)
  let sent = 0
  for (const c of pending) {
    if (!s.autoAlert.enabled || SEVERITY_RANK[c.severity] > SEVERITY_RANK[s.autoAlert.minSeverity] || c.status === 'RESOLVED') {
      await setNotifySkipped(c.id)
      continue
    }
    if (!(await claimNotification(c.id))) continue
    const r = await notifyComplaint(c, s)
    if (r.state === 'sent' || r.state === 'partial') sent++
  }
  return sent
}
