/**
 * Alert Auto Mail — the email. Table layout + inline styles only, so Outlook
 * (the team's client) renders it the same as Gmail. Pure: no I/O.
 */
import { colorMeta, severityMeta, type AlertMailType, type AlertSeverity, type AlertTier } from './types'

export interface AlertMailBooking {
  ref: string
  leadName: string | null
  agent: string | null
  fileHandler: string | null
  country: string | null
  status: string | null
  arrival: string | null
  departure: string | null
  paxAdults: number | null
  paxChildren: number | null
}

export interface AlertMailContent {
  type: AlertMailType
  severity: AlertSeverity
  title: string
  message: string | null
  booking: AlertMailBooking | null
  countdown: { daysToArrival: number; onTour: boolean; tier: AlertTier } | null
  changes: { field: string; from: string | null; to: string | null }[]
  source: string | null
  by: string | null
  at: string
  /** Other changes on this booking nobody has acknowledged yet (D-7). */
  otherOpen?: { summary: string; source: string; at: string }[]
  test?: boolean
  appUrl: string
}

const esc = (s: unknown) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const fmtDate = (iso: string | null) => iso
  ? new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  : '—'
const fmtWhen = (iso: string) => new Date(iso).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Colombo',
}) + ' (SL time)'

const COUNTRY: Record<string, string> = {
  VIETNAM: '🇻🇳 Vietnam', SRILANKA: '🇱🇰 Sri Lanka', SINGAPORE: '🇸🇬 Singapore',
  MALAYSIA: '🇲🇾 Malaysia', SINGAPORE_MALAYSIA: '🇸🇬🇲🇾 Singapore & Malaysia',
}

export function countdownLabel(c: { daysToArrival: number; onTour: boolean }): { big: string; small: string } {
  if (c.onTour) return { big: 'ON TOUR', small: 'guest is travelling now' }
  if (c.daysToArrival === 0) return { big: 'TODAY', small: 'guest arrives today' }
  if (c.daysToArrival === 1) return { big: 'D-1', small: 'guest arrives tomorrow' }
  return { big: `D-${c.daysToArrival}`, small: `guest arrives in ${c.daysToArrival} days` }
}

export function alertMailSubject(c: AlertMailContent): string {
  const parts = [
    c.test ? '[TEST]' : '',
    c.type.subjectPrefix,
    c.countdown ? countdownLabel(c.countdown).big : '',
    c.booking?.ref ?? '',
    '—',
    c.title,
  ].filter(Boolean)
  return parts.join(' ').replace(/\s+—\s+$/, '').slice(0, 220)
}

export function renderAlertMail(c: AlertMailContent): string {
  const col = colorMeta(c.type.color)
  const sev = severityMeta(c.severity)
  const b = c.booking
  const cd = c.countdown ? countdownLabel(c.countdown) : null
  const pax = b && (b.paxAdults || b.paxChildren)
    ? `${b.paxAdults ?? 0} adult${b.paxAdults === 1 ? '' : 's'}${b.paxChildren ? ` · ${b.paxChildren} child${b.paxChildren === 1 ? '' : 'ren'}` : ''}`
    : null

  const row = (label: string, value: string | null | undefined) => value
    ? `<tr><td style="padding:7px 0;color:#64748b;font-size:12px;width:120px;vertical-align:top;">${esc(label)}</td>
         <td style="padding:7px 0;color:#0f172a;font-size:13px;font-weight:600;">${esc(value)}</td></tr>`
    : ''

  const changeRows = c.changes.map(ch => `
    <tr>
      <td style="padding:9px 12px;border-top:1px solid #f1f5f9;font-size:12px;color:#475569;font-weight:700;vertical-align:top;">${esc(ch.field)}</td>
      <td style="padding:9px 12px;border-top:1px solid #f1f5f9;font-size:12px;color:#94a3b8;text-decoration:line-through;vertical-align:top;">${esc(ch.from ?? '—')}</td>
      <td style="padding:9px 4px;border-top:1px solid #f1f5f9;font-size:12px;color:#cbd5e1;vertical-align:top;">&rarr;</td>
      <td style="padding:9px 12px;border-top:1px solid #f1f5f9;font-size:12px;color:#0f172a;font-weight:700;vertical-align:top;">${esc(ch.to ?? '—')}</td>
    </tr>`).join('')

  const others = (c.otherOpen ?? []).slice(0, 6).map(o => `
    <tr><td style="padding:6px 0;font-size:12px;color:#334155;">
      <span style="display:inline-block;width:6px;height:6px;border-radius:3px;background:${col.hex};margin-right:8px;vertical-align:middle;"></span>
      ${esc(o.summary)} <span style="color:#94a3b8;">· ${esc(o.source)} · ${esc(fmtWhen(o.at))}</span>
    </td></tr>`).join('')

  const link = (href: string, label: string, primary: boolean) => `
    <a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:11px 20px;border-radius:8px;font-size:13px;font-weight:700;text-decoration:none;${
      primary ? `background:${col.hex};color:#ffffff;` : 'background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;'}">${esc(label)}</a>`

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(alertMailSubject(c))}</title></head>
<body style="margin:0;padding:0;background:#eef2f7;font-family:'Segoe UI',Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7;padding:28px 12px;">
<tr><td align="center">
<table role="presentation" width="620" cellpadding="0" cellspacing="0" style="max-width:620px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(15,23,42,0.08);">

  ${c.test ? `<tr><td style="background:#fef3c7;color:#92400e;font-size:12px;font-weight:700;text-align:center;padding:8px;">TEST SEND — sample content, nothing happened on a real booking</td></tr>` : ''}

  <!-- colour band -->
  <tr><td style="background:${col.hex};padding:0;height:6px;line-height:6px;font-size:0;">&nbsp;</td></tr>

  <!-- header -->
  <tr><td style="padding:24px 28px 8px 28px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="vertical-align:top;">
        <div style="font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#64748b;font-weight:700;">
          ${esc(c.type.emoji)}&nbsp; ${esc(c.type.name)}
          &nbsp;<span style="display:inline-block;padding:2px 9px;border-radius:999px;background:${sev.hex};color:#fff;font-size:10px;letter-spacing:1px;">${esc(sev.label.toUpperCase())}</span>
        </div>
        <div style="margin-top:10px;font-size:21px;line-height:1.3;color:#0f172a;font-weight:800;">${esc(c.title)}</div>
        ${b ? `<div style="margin-top:6px;font-size:13px;color:#475569;">
          <span style="font-family:Consolas,monospace;font-weight:700;color:#0f172a;background:#f1f5f9;padding:2px 8px;border-radius:5px;">${esc(b.ref)}</span>
          ${b.leadName ? `&nbsp; ${esc(b.leadName)}` : ''}</div>` : ''}
      </td>
      ${cd ? `<td style="vertical-align:top;width:120px;" align="right">
        <table role="presentation" cellpadding="0" cellspacing="0" style="border-radius:12px;background:${col.hex};"><tr><td align="center" style="padding:12px 16px;">
          <div style="font-size:24px;line-height:1;color:#ffffff;font-weight:900;letter-spacing:0.5px;">${esc(cd.big)}</div>
          <div style="margin-top:5px;font-size:10px;color:#ffffff;opacity:0.9;">${esc(cd.small)}</div>
        </td></tr></table>
      </td>` : ''}
    </tr></table>
  </td></tr>

  ${c.message ? `<!-- message -->
  <tr><td style="padding:12px 28px 4px 28px;">
    <div style="border-left:4px solid ${col.hex};background:#f8fafc;border-radius:0 8px 8px 0;padding:12px 16px;font-size:14px;line-height:1.6;color:#1e293b;white-space:pre-wrap;">${esc(c.message)}</div>
  </td></tr>` : ''}

  ${c.changes.length ? `<!-- changes -->
  <tr><td style="padding:18px 28px 0 28px;">
    <div style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#64748b;font-weight:700;margin-bottom:8px;">What changed</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:10px;border-collapse:separate;">
      <tr style="background:#f8fafc;">
        <td style="padding:8px 12px;font-size:10px;color:#94a3b8;font-weight:700;text-transform:uppercase;">Field</td>
        <td style="padding:8px 12px;font-size:10px;color:#94a3b8;font-weight:700;text-transform:uppercase;">Was</td>
        <td></td>
        <td style="padding:8px 12px;font-size:10px;color:#94a3b8;font-weight:700;text-transform:uppercase;">Now</td>
      </tr>
      ${changeRows}
    </table>
  </td></tr>` : ''}

  ${b ? `<!-- booking card -->
  <tr><td style="padding:18px 28px 0 28px;">
    <div style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#64748b;font-weight:700;margin-bottom:4px;">Booking</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${row('Arrival', fmtDate(b.arrival))}
      ${row('Departure', fmtDate(b.departure))}
      ${row('Country', b.country ? (COUNTRY[b.country] ?? b.country) : null)}
      ${row('Agent', b.agent)}
      ${row('File handler', b.fileHandler)}
      ${row('Pax', pax)}
      ${row('Status', b.status ? b.status.replace(/_/g, ' ') : null)}
    </table>
  </td></tr>` : ''}

  ${others ? `<!-- other open -->
  <tr><td style="padding:16px 28px 0 28px;">
    <div style="font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:#64748b;font-weight:700;margin-bottom:4px;">Also still open on this booking</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${others}</table>
  </td></tr>` : ''}

  <!-- who / when -->
  <tr><td style="padding:16px 28px 0 28px;font-size:12px;color:#64748b;">
    ${c.source ? `Source: <strong style="color:#334155;">${esc(c.source)}</strong> &nbsp;·&nbsp; ` : ''}
    ${c.by ? `By: <strong style="color:#334155;">${esc(c.by)}</strong> &nbsp;·&nbsp; ` : ''}
    ${esc(fmtWhen(c.at))}
  </td></tr>

  ${b ? `<!-- actions -->
  <tr><td style="padding:20px 28px 8px 28px;">
    ${link(`${c.appUrl}/dashboard/bookings/${encodeURIComponent(b.ref)}`, 'Open booking', true)}
    ${link(`${c.appUrl}/dashboard/bookings/${encodeURIComponent(b.ref)}/agenda`, 'Movement chart', false)}
  </td></tr>` : ''}

  <!-- footer -->
  <tr><td style="padding:18px 28px 22px 28px;border-top:1px solid #f1f5f9;">
    <div style="font-size:11px;color:#94a3b8;line-height:1.6;">
      Sent automatically by OPS · Alert Auto Mail.
      ${c.type.trigger === 'd7_amendment' ? 'The same change also shows in the OPS header (D-7 alert) until someone acknowledges it.' : ''}
      ${c.type.trigger === 'agenda_amended' ? 'It stays on the booking page, the Movement Chart, the Agenda Confirmation desk and All Bookings until someone acknowledges it.' : ''}
      Recipients are managed in Settings → Alert Auto Mail.
    </div>
  </td></tr>

</table>
</td></tr></table>
</body></html>`
}
