/**
 * File Arrival Change Report — the email (QA #41).
 *
 * Inline-styled tables only (Outlook / Gmail safe). Sections, top to bottom:
 *   hero + tiles → who changed things (mix bar) → act first → Apple System
 *   updates with file handler → team activity → day-by-day timeline → quiet
 *   files → links. Every change is also in the CSV attachment.
 */
import { countryFlag, countryLabel } from '@/lib/country-detection'
import { formatReportDate } from '@/lib/reports/report-window'
import {
  FLAG_META, KIND_META, sectionLabel,
  type ArrivalReportData, type ChangeKind, type ReportBooking, type ReportChange,
} from './collect'

export const APP_URL = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? 'https://ops.aahaas.com').replace(/\/$/, '')

const MAX_FILES = 150
const MAX_CHANGES_PER_FILE = 8
const MAX_APPLE_ROWS = 60

const esc = (s: string | null | undefined) => (s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const bookingUrl = (ref: string) => `${APP_URL}/dashboard/bookings/${encodeURIComponent(ref)}`

function clock(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}
function dayClock(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}

const statusLabel = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

function whenLabel(days: number): { text: string; color: string; bg: string } {
  if (days <= 0) return { text: 'Arrives today', color: '#be123c', bg: '#ffe4e6' }
  if (days === 1) return { text: 'Arrives tomorrow', color: '#c2410c', bg: '#ffedd5' }
  if (days <= 3) return { text: `In ${days} days`, color: '#a16207', bg: '#fef9c3' }
  return { text: `In ${days} days`, color: '#334155', bg: '#f1f5f9' }
}

const pill = (text: string, color: string, bg: string) =>
  `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${bg};color:${color};font-size:10px;font-weight:700;white-space:nowrap;margin:1px 2px 1px 0">${esc(text)}</span>`

const kindPill = (k: ChangeKind) => pill(`${KIND_META[k].icon} ${KIND_META[k].label}`, KIND_META[k].color, KIND_META[k].bg)

function tile(label: string, value: string | number, color: string, sub?: string): string {
  return `<td width="16%" style="padding:5px;vertical-align:top"><div style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:13px 6px;text-align:center">
<div style="font-size:24px;font-weight:800;color:${color};line-height:1">${value}</div>
<div style="font-size:10px;color:#64748b;margin-top:6px;text-transform:uppercase;letter-spacing:.06em">${esc(label)}</div>
${sub ? `<div style="font-size:10px;color:#94a3b8;margin-top:2px">${esc(sub)}</div>` : ''}</div></td>`
}

const card = (title: string, body: string, opts: { tint?: string; border?: string; titleColor?: string } = {}) =>
  `<tr><td style="padding:10px 5px 0"><div style="background:${opts.tint ?? '#fff'};border:1px solid ${opts.border ?? '#e2e8f0'};border-radius:16px;overflow:hidden">
<div style="padding:12px 16px;font-size:12px;font-weight:800;color:${opts.titleColor ?? '#475569'};text-transform:uppercase;letter-spacing:.07em;border-bottom:1px solid ${opts.border ?? '#f1f5f9'}">${title}</div>
${body}</div></td></tr>`

function fieldLines(c: ReportChange, max = 4): string {
  if (!c.changes.length) return ''
  const rows = c.changes.slice(0, max).map(f => {
    const from = f.from ? `<span style="color:#94a3b8;text-decoration:line-through">${esc(f.from)}</span> → ` : ''
    return `<div style="font-size:11px;color:#334155;margin-top:2px"><b>${esc(f.field)}:</b> ${from}<span style="color:#0f172a">${esc(f.to ?? '—')}</span></div>`
  }).join('')
  const more = c.changes.length > max ? `<div style="font-size:11px;color:#94a3b8">+${c.changes.length - max} more field(s)</div>` : ''
  return rows + more
}

function fileHeader(b: ReportBooking, tz: string): string {
  void tz
  const w = whenLabel(b.daysToArrival)
  const meta = [
    b.lead ? `👤 ${esc(b.lead)}${b.pax ? ` · ${b.pax} pax` : ''}` : (b.pax ? `${b.pax} pax` : null),
    b.agent ? `🏢 ${esc(b.agent)}` : null,
    `🗂️ File handler: <b>${esc(b.fileHandler ?? 'not set')}</b>`,
  ].filter(Boolean).join(' &nbsp;·&nbsp; ')
  return `<div><a href="${bookingUrl(b.ref)}" style="font-size:15px;font-weight:800;color:#0f172a;text-decoration:none">${countryFlag(b.country)} ${esc(b.ref)}</a>
&nbsp;${pill(w.text, w.color, w.bg)}${pill(statusLabel(b.status), '#475569', '#f1f5f9')}${b.flags.filter(f => f !== 'soon').map(f => pill(FLAG_META[f].label, FLAG_META[f].color, FLAG_META[f].bg)).join('')}</div>
<div style="font-size:11px;color:#64748b;margin-top:3px">${meta} &nbsp;·&nbsp; ${esc(formatReportDate(b.arrival))} → ${esc(formatReportDate(b.departure))}</div>`
}

function changeRow(c: ReportChange, tz: string): string {
  return `<tr>
<td style="padding:6px 8px 6px 0;vertical-align:top;width:44px;font-size:11px;color:#64748b;white-space:nowrap">${clock(c.at, tz)}</td>
<td style="padding:6px 0;vertical-align:top">
<div style="font-size:12px;color:#0f172a"><b>${esc(c.actor)}</b> <span style="color:#94a3b8">·</span> <span style="color:#64748b">${esc(sectionLabel(c.section))}</span>${c.count > 1 ? ` <span style="color:#6366f1;font-weight:700">×${c.count}</span>` : ''}</div>
<div style="font-size:12px;color:#334155;margin-top:1px">${esc(c.title)}</div>
${fieldLines(c)}
</td>
<td style="padding:6px 0 6px 6px;vertical-align:top;text-align:right;width:1%">${kindPill(c.kind)}</td>
</tr>`
}

function fileCard(b: ReportBooking, tz: string): string {
  const shown = b.changes.slice(0, MAX_CHANGES_PER_FILE)
  const hidden = b.changes.length - shown.length
  const accent = b.flags.includes('cancel') ? '#dc2626' : b.flags.includes('apple') ? '#0284c7' : b.flags.includes('amend') ? '#9333ea' : b.flags.includes('sealed') ? '#ea580c' : '#cbd5e1'
  return `<div style="border-left:4px solid ${accent};padding:10px 14px;margin:10px 14px;background:#fff;border-radius:10px;border-top:1px solid #f1f5f9;border-right:1px solid #f1f5f9;border-bottom:1px solid #f1f5f9">
${fileHeader(b, tz)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;border-top:1px dashed #e2e8f0">${shown.map(c => changeRow(c, tz)).join('')}</table>
${hidden > 0 ? `<div style="font-size:11px;color:#64748b;margin-top:4px">+ ${hidden} more change(s) — <a href="${bookingUrl(b.ref)}" style="color:#4f46e5">open the booking</a></div>` : ''}
</div>`
}

/**
 * The dark header. Bulletproof for every mail client (Gmail web/app, Outlook
 * desktop/web, Apple Mail): one solid colour as both `bgcolor` and
 * background-color on table cells (no gradient: Gmail/Outlook drop it and the
 * white text landed on a light background), every line its own <td> with its
 * own colour (Outlook ignores <div> styling), and the progress bar as table
 * cells instead of nested divs.
 */
const HERO_BG = '#1e3a8a'
const heroLine = (text: string, style: string) =>
  `<tr><td bgcolor="${HERO_BG}" style="background-color:${HERO_BG};font-family:Segoe UI,Arial,sans-serif;${style}">${text}</td></tr>`

function heroBlock(h: { scope: string; date: string; windowText: string; mood: string; pct: number; caption: string }): string {
  const pct = Math.min(100, Math.max(0, h.pct))
  const filled = pct ? Math.max(2, pct) : 0
  const bar = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#3b5998" style="background-color:#3b5998;border-radius:999px"><tr>
${filled ? `<td width="${filled}%" height="10" bgcolor="#5eead4" style="background-color:#5eead4;height:10px;font-size:0;line-height:0;border-radius:999px">&nbsp;</td>` : ''}
${filled < 100 ? `<td height="10" bgcolor="#3b5998" style="background-color:#3b5998;height:10px;font-size:0;line-height:0">&nbsp;</td>` : ''}
</tr></table>`
  return `<tr><td style="padding:0 5px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${HERO_BG}" style="background-color:${HERO_BG};border-radius:20px;border-collapse:separate">
<tr><td bgcolor="${HERO_BG}" style="background-color:${HERO_BG};border-radius:20px;padding:26px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${HERO_BG}" style="background-color:${HERO_BG}">
${heroLine(`<font color="#bfdbfe">File arrival change brief · ${esc(h.scope)}</font>`, 'font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#bfdbfe')}
${heroLine(`<font color="#ffffff">${esc(h.date)}</font>`, 'font-size:26px;font-weight:800;padding-top:6px;color:#ffffff')}
${heroLine(`<font color="#dbeafe">${esc(h.windowText)}</font>`, 'font-size:12px;padding-top:4px;color:#dbeafe')}
${heroLine(`<font color="#ffffff">${esc(h.mood)}</font>`, 'font-size:15px;padding-top:12px;color:#ffffff')}
${heroLine(bar, 'padding-top:14px;font-size:0;line-height:0')}
${heroLine(`<font color="#dbeafe">${esc(h.caption)}</font>`, 'font-size:11px;padding-top:5px;color:#dbeafe')}
</table>
</td></tr></table>
</td></tr>`
}

function mood(d: ArrivalReportData): { emoji: string; line: string } {
  const st = d.stats
  if (!st.changedFiles) return { emoji: '🌤️', line: 'A quiet night: nothing changed on the files arriving this week.' }
  if (st.cancelled) return { emoji: '🚨', line: `${st.cancelled} arriving file${st.cancelled > 1 ? 's have' : ' has'} a cancellation. Check those first.` }
  if (st.appleFiles) return { emoji: '🍎', line: `Apple System changed ${st.appleFiles} arriving file${st.appleFiles > 1 ? 's' : ''}. Their file handlers are listed below.` }
  return { emoji: '🛠️', line: `${st.changedFiles} of ${st.arriving} arriving files were worked on. Everything below is sorted by arrival day.` }
}

export function arrivalReportSubject(d: ArrivalReportData, opts: { test?: boolean } = {}): string {
  const st = d.stats
  const bits = [`${st.changedFiles} of ${st.arriving} files changed`]
  if (st.appleFiles) bits.push(`${st.appleFiles} Apple System update${st.appleFiles > 1 ? 's' : ''}`)
  if (st.cancelled) bits.push(`${st.cancelled} cancellation${st.cancelled > 1 ? 's' : ''}`)
  return `${opts.test ? '[TEST] ' : ''}File arrivals · ${formatReportDate(d.today, { weekday: true })} — ${bits.join(' · ')}`
}

export function renderArrivalReportHtml(d: ArrivalReportData, opts: { test?: boolean; showQuietFiles?: boolean } = {}): string {
  const tz = d.timezone
  const st = d.stats
  const m = mood(d)
  const changed = d.bookings.filter(b => b.changes.length)
  const scopeText = d.countries.length ? d.countries.map(c => `${countryFlag(c)} ${countryLabel(c)}`).join(', ') : 'All countries'
  const windowText = `Files arriving ${formatReportDate(d.arrivalFrom)} → ${formatReportDate(d.arrivalTo)} · changes since ${dayClock(d.since, tz)}`

  // ── Who changed things: one stacked bar
  const kinds = (Object.keys(KIND_META) as ChangeKind[]).filter(k => st.byKind[k] > 0)
  const mixBar = st.changes
    ? `<div style="padding:14px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-radius:999px;overflow:hidden"><tr>
${kinds.map(k => `<td style="background:${KIND_META[k].color};height:12px;width:${Math.max(2, Math.round((st.byKind[k] / st.changes) * 100))}%"></td>`).join('')}
</tr></table>
<div style="margin-top:8px">${kinds.map(k => `<span style="display:inline-block;margin:3px 12px 0 0;font-size:11px;color:#334155"><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${KIND_META[k].color};margin-right:5px"></span>${KIND_META[k].icon} ${esc(KIND_META[k].label)} <b>${st.byKind[k]}</b></span>`).join('')}</div>
</div>`
    : ''

  // ── Act first
  const attention = changed
    .filter(b => b.flags.length)
    .sort((a, b) => a.daysToArrival - b.daysToArrival || b.flags.length - a.flags.length)
  const attentionBody = attention.slice(0, 40).map(b => {
    const w = whenLabel(b.daysToArrival)
    const top = b.changes[0]
    return `<tr><td style="padding:9px 16px;border-bottom:1px solid #fde68a">
<div><a href="${bookingUrl(b.ref)}" style="font-weight:800;color:#0f172a;text-decoration:none">${countryFlag(b.country)} ${esc(b.ref)}</a> ${pill(w.text, w.color, w.bg)}${b.flags.filter(f => f !== 'soon').map(f => pill(FLAG_META[f].label, FLAG_META[f].color, FLAG_META[f].bg)).join('')}</div>
<div style="font-size:11px;color:#78350f;margin-top:3px">🗂️ ${esc(b.fileHandler ?? 'No file handler')} · ${b.changes.reduce((n, c) => n + c.count, 0)} change(s)${top ? ` · latest: ${esc(top.actor)}: ${esc(top.title)}` : ''}</div>
</td></tr>`
  }).join('')

  // ── Apple System updates with the file handler
  const appleRows: string[] = []
  for (const b of changed) {
    for (const c of b.changes.filter(x => x.kind === 'apple')) {
      appleRows.push(`<tr>
<td style="padding:8px 10px 8px 16px;border-bottom:1px solid #e0f2fe;vertical-align:top;white-space:nowrap"><a href="${bookingUrl(b.ref)}" style="font-weight:800;color:#0c4a6e;text-decoration:none">${esc(b.ref)}</a><div style="font-size:10px;color:#64748b">${esc(whenLabel(b.daysToArrival).text)}</div></td>
<td style="padding:8px 10px;border-bottom:1px solid #e0f2fe;vertical-align:top;font-size:12px;color:#0f172a"><b>${esc(b.fileHandler ?? 'not set')}</b></td>
<td style="padding:8px 16px 8px 10px;border-bottom:1px solid #e0f2fe;vertical-align:top"><div style="font-size:12px;color:#0f172a">${esc(c.title)}</div>${fieldLines(c, 5)}<div style="font-size:10px;color:#64748b;margin-top:3px">${esc(c.actor)} · ${clock(c.at, tz)}</div></td>
</tr>`)
    }
  }
  const appleBody = appleRows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:8px 10px 6px 16px;font-size:10px;color:#0369a1;text-transform:uppercase;letter-spacing:.06em">File</td><td style="padding:8px 10px 6px;font-size:10px;color:#0369a1;text-transform:uppercase;letter-spacing:.06em">File handler</td><td style="padding:8px 16px 6px 10px;font-size:10px;color:#0369a1;text-transform:uppercase;letter-spacing:.06em">What Apple System changed</td></tr>
${appleRows.slice(0, MAX_APPLE_ROWS).join('')}</table>
${appleRows.length > MAX_APPLE_ROWS ? `<div style="padding:8px 16px;font-size:11px;color:#0369a1">+ ${appleRows.length - MAX_APPLE_ROWS} more in the attached CSV</div>` : ''}`
    : ''

  // ── Team activity
  const topActors = d.actors.slice(0, 12)
  const maxA = topActors[0]?.changes ?? 1
  const actorsBody = topActors.map((a, i) => `<tr>
<td style="padding:5px 8px 5px 16px;font-size:12px;color:#94a3b8;width:20px">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td>
<td style="padding:5px 8px;font-size:12px;color:#0f172a;white-space:nowrap"><b>${esc(a.name)}</b><div style="font-size:10px;color:${KIND_META[a.kind].color}">${KIND_META[a.kind].icon} ${esc(KIND_META[a.kind].label)}</div></td>
<td style="padding:5px 8px;width:45%"><div style="background:#f1f5f9;border-radius:999px;height:9px"><div style="width:${Math.max(4, Math.round((a.changes / maxA) * 100))}%;background:${KIND_META[a.kind].color};height:9px;border-radius:999px"></div></div></td>
<td style="padding:5px 16px 5px 8px;font-size:11px;color:#334155;text-align:right;white-space:nowrap"><b>${a.changes}</b> on ${a.files} file${a.files > 1 ? 's' : ''}</td>
</tr>`).join('')
  const sectionsLine = d.sections.slice(0, 6).map(s => `${esc(sectionLabel(s.section))} <b>${s.count}</b>`).join(' &nbsp;·&nbsp; ')

  // ── Day by day
  const days = Array.from(new Set(d.bookings.map(b => b.arrival))).sort()
  let shownFiles = 0
  const dayBlocks = days.map(day => {
    const all = d.bookings.filter(b => b.arrival === day)
    const live = all.filter(b => b.status !== 'CANCELLED')
    const ch = all.filter(b => b.changes.length)
    if (!ch.length) return ''
    const room = Math.max(0, MAX_FILES - shownFiles)
    const list = ch.slice(0, room)
    shownFiles += list.length
    const dd = all[0]?.daysToArrival ?? 0
    const w = whenLabel(dd)
    return `<tr><td style="padding:14px 5px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate"><tr>
<td bgcolor="#1e293b" style="background-color:#1e293b;border-radius:12px 12px 0 0;padding:10px 16px;color:#ffffff;font-family:Segoe UI,Arial,sans-serif">
<font color="#ffffff"><span style="font-size:15px;font-weight:800;color:#ffffff">${esc(formatReportDate(day, { weekday: true }))}</span></font>
<font color="#cbd5e1"><span style="font-size:11px;color:#cbd5e1"> &nbsp;${esc(w.text)} · ${live.length} arriving · ${ch.length} changed</span></font>
</td></tr></table>
<div style="background:#f8fafc;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 12px 12px;padding:2px 0 8px">
${list.map(b => fileCard(b, tz)).join('')}
${ch.length > list.length ? `<div style="padding:4px 16px;font-size:11px;color:#64748b">+ ${ch.length - list.length} more changed file(s) this day — see the CSV</div>` : ''}
</div></td></tr>`
  }).join('')

  // ── Quiet files
  const quiet = opts.showQuietFiles !== false
    ? days.map(day => {
      const q = d.bookings.filter(b => b.arrival === day && !b.changes.length && b.status !== 'CANCELLED')
      if (!q.length) return ''
      return `<div style="padding:6px 16px;font-size:11px;color:#475569"><b>${esc(formatReportDate(day))}</b> (${q.length}): ${q.slice(0, 60).map(b => `<a href="${bookingUrl(b.ref)}" style="color:#64748b;text-decoration:none">${esc(b.ref)}</a>`).join(', ')}${q.length > 60 ? ` +${q.length - 60}` : ''}</div>`
    }).join('')
    : ''

  // Share of arriving files touched in the window, for the hero's bar + caption.
  const touchedPct = st.arriving ? Math.round((st.changedFiles / Math.max(1, st.arriving)) * 100) : 0

  // Mail clients (Gmail, Outlook) drop CSS gradients: every dark block carries a
  // solid background-color + bgcolor first, the gradient only as an extra layer,
  // and no text relies on `opacity` (white-on-light was unreadable in Gmail).
  return `<!doctype html><html><body style="margin:0;background:#eef2f7;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:22px 8px"><tr><td align="center">
<table role="presentation" width="720" cellpadding="0" cellspacing="0" style="max-width:720px">
${opts.test ? '<tr><td style="padding:0 5px 8px"><div style="background:#fef9c3;color:#854d0e;font-size:12px;padding:8px 14px;border-radius:10px">TEST SEND. The daily report goes to the recipients saved in Settings.</div></td></tr>' : ''}
${heroBlock({
    scope: scopeText,
    date: formatReportDate(d.today, { weekday: true }),
    windowText,
    mood: `${m.emoji} ${m.line}`,
    pct: touchedPct,
    caption: `${touchedPct}% of arriving files were touched in the last ${d.lookbackHours} h`,
  })}
<tr><td style="padding-top:8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${tile('Arriving', st.arriving, '#0f172a', `next ${Math.max(0, Math.round((Date.parse(d.arrivalTo) - Date.parse(d.arrivalFrom)) / 86_400_000))} days`)}
${tile('Files changed', st.changedFiles, '#4338ca')}
${tile('Changes', st.changes, '#0e7490')}
${tile('Apple System', st.appleFiles, '#0369a1', 'files updated')}
${tile('Staff edits', st.byKind.staff, '#7c3aed')}
${tile('Act first', st.attention, st.attention ? '#dc2626' : '#16a34a')}
</tr></table></td></tr>
${mixBar ? card('Who changed things', mixBar) : ''}
${attentionBody ? card(`⚡ Act first: ${attention.length} file${attention.length > 1 ? 's' : ''}`, `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${attentionBody}</table>${attention.length > 40 ? `<div style="padding:8px 16px;font-size:11px;color:#92400e">+ ${attention.length - 40} more below</div>` : ''}`, { tint: '#fffbeb', border: '#fde68a', titleColor: '#92400e' }) : ''}
${appleBody ? card(`🍎 Apple System updates: ${st.appleFiles} file${st.appleFiles > 1 ? 's' : ''}, with file handler`, appleBody, { tint: '#f0f9ff', border: '#bae6fd', titleColor: '#0369a1' }) : ''}
${actorsBody ? card('👥 Team activity', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0">${actorsBody}</table>${sectionsLine ? `<div style="padding:4px 16px 12px;font-size:11px;color:#64748b">Most changed: ${sectionsLine}</div>` : ''}`) : ''}
${dayBlocks ? `<tr><td style="padding:16px 5px 0;font-size:12px;font-weight:800;color:#475569;text-transform:uppercase;letter-spacing:.07em">🗓️ Day by day: every change, by arrival date</td></tr>${dayBlocks}` : ''}
${quiet ? card('😴 Arriving with no changes', `<div style="padding:6px 0 10px">${quiet}</div>`) : ''}
<tr><td align="center" style="padding:22px 0 6px">
<a href="${APP_URL}/dashboard/logs" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;padding:12px 22px;border-radius:12px;font-weight:700;font-size:13px;margin:4px">Open Booking Logs →</a>
<a href="${APP_URL}/dashboard/bookings" style="display:inline-block;background:#fff;color:#0f172a;border:1px solid #cbd5e1;text-decoration:none;padding:11px 22px;border-radius:12px;font-weight:700;font-size:13px;margin:4px">All Bookings</a>
<div style="font-size:11px;color:#94a3b8;margin-top:12px">Every change is in the attached CSV · Sent automatically by OPS · Settings → File Arrival Change Report</div>
</td></tr>
</table></td></tr></table></body></html>`
}

// ── CSV (opens in Excel) ─────────────────────────────────────────────────────

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function renderArrivalReportCsv(d: ArrivalReportData): string {
  const head = ['Arrival', 'Days to arrival', 'Booking', 'Country', 'Status', 'File handler', 'Lead guest', 'Agent',
    'Changed at', 'Changed by', 'Type', 'Section', 'Change', 'Times', 'Field details', 'Attention']
  const lines = [head.join(',')]
  for (const b of d.bookings) {
    for (const c of b.changes) {
      lines.push([
        b.arrival, b.daysToArrival, b.ref, countryLabel(b.country), statusLabel(b.status), b.fileHandler ?? '', b.lead ?? '', b.agent ?? '',
        dayClock(c.at, d.timezone), c.actor, KIND_META[c.kind].label, sectionLabel(c.section), c.title, c.count,
        c.changes.map(f => `${f.field}: ${f.from ?? ''} -> ${f.to ?? ''}`).join(' | '),
        b.flags.map(f => FLAG_META[f].label).join(' | '),
      ].map(csvCell).join(','))
    }
  }
  // BOM so Excel reads the names' accents correctly.
  return `﻿${lines.join('\r\n')}`
}
