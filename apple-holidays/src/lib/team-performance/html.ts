/**
 * Team Performance — the emails.
 *
 * Two shapes from one report:
 *   renderTeamEmail      the team brief: star of the day, podium, awards,
 *                        leaderboard, category champions, hour heat strip and
 *                        (optionally) one card per person
 *   renderPersonEmail    one person's own report card, with where they stand
 *
 * Written for mail clients: nested tables, solid colours (Outlook drops rgba
 * and gradients, so every gradient has a solid `bgcolor` underneath), no flex.
 */
import { esc } from '@/lib/reports/email-kit'
import { HEADLINE, METRIC, METRIC_GROUPS, STAR_WORD, fmtMinutes, type MetricKey } from './metrics'
import type { PersonRow, TeamReport } from './compute'
import { clock, prettyDay } from './window'

export const APP_URL = (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? 'https://ops.aahaas.com').replace(/\/$/, '')

const INK = '#0f172a', BODY = '#334155', MUTED = '#64748b', FAINT = '#94a3b8', LINE = '#e2e8f0', WASH = '#f8fafc'
const GOOD = '#059669', BAD = '#dc2626', GOLD = '#d97706'

const n = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 1 })
const stars = (k: number) => `<span style="color:${GOLD};letter-spacing:1px">${'★'.repeat(k)}</span><span style="color:#e2e8f0;letter-spacing:1px">${'★'.repeat(5 - k)}</span>`
const initials = (name: string) => name.split(/[\s._]+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '?'
const PALETTE = ['#4f46e5', '#0f766e', '#0284c7', '#7c3aed', '#db2777', '#ea580c', '#059669', '#2563eb']
const colorOf = (key: string) => PALETTE[Array.from(key).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PALETTE.length]

function avatar(r: { key: string; name: string }, size = 36): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="${size}" height="${size}" align="center" valign="middle" bgcolor="${colorOf(r.key)}" style="width:${size}px;height:${size}px;border-radius:${size / 2}px;background:${colorOf(r.key)};color:#fff;font-weight:800;font-size:${Math.round(size * 0.38)}px;font-family:Segoe UI,Arial,sans-serif">${esc(initials(r.name))}</td></tr></table>`
}

function trendChip(delta: number | null): string {
  if (delta === null) return `<span style="font-size:11px;color:${FAINT}">new</span>`
  if (delta === 0) return `<span style="font-size:11px;color:${MUTED}">= prev</span>`
  const up = delta > 0
  return `<span style="display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;background:${up ? '#ecfdf5' : '#fef2f2'};color:${up ? GOOD : BAD}">${up ? '▲' : '▼'} ${Math.abs(delta)}%</span>`
}

function card(title: string, body: string, opts: { accent?: string; sub?: string } = {}): string {
  return `<tr><td style="padding:0 0 16px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;border-collapse:separate">
${opts.accent ? `<tr><td height="4" bgcolor="${opts.accent}" style="height:4px;line-height:4px;font-size:0;background:${opts.accent};border-radius:16px 16px 0 0">&nbsp;</td></tr>` : ''}
<tr><td style="padding:16px 20px 4px 20px;font-size:15px;font-weight:800;color:${INK}">${title}${opts.sub ? `<div style="font-size:12px;font-weight:400;color:${MUTED};padding-top:3px">${opts.sub}</div>` : ''}</td></tr>
<tr><td style="padding:10px 20px 18px 20px">${body}</td></tr>
</table></td></tr>`
}

function tiles(items: { label: string; value: string; note?: string; color?: string }[], perRow = 4): string {
  const rows: string[] = []
  for (let i = 0; i < items.length; i += perRow) {
    const cells = items.slice(i, i + perRow).map(t => `<td width="${Math.floor(100 / perRow)}%" valign="top" style="padding:4px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${WASH}" style="background:${WASH};border:1px solid ${LINE};border-radius:12px;border-collapse:separate"><tr><td style="padding:11px 12px">
<div style="font-size:10px;font-weight:700;color:${MUTED};text-transform:uppercase;letter-spacing:.07em">${t.label}</div>
<div style="font-size:24px;font-weight:800;color:${t.color ?? INK};padding-top:4px">${t.value}</div>
<div style="font-size:11px;color:${FAINT};padding-top:2px">${t.note ?? '&nbsp;'}</div>
</td></tr></table></td>`).join('')
    rows.push(`<tr>${cells}</tr>`)
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join('')}</table>`
}

/** 24 cells, shaded by volume — when the team (or a person) was busy. */
function hourStrip(byHour: number[], color = '#4f46e5'): string {
  const max = Math.max(1, ...byHour)
  const shade = (v: number) => {
    if (!v) return '#f1f5f9'
    const t = v / max
    return t > 0.75 ? color : t > 0.5 ? '#6366f1' : t > 0.25 ? '#a5b4fc' : '#e0e7ff'
  }
  const cells = byHour.map(v => `<td align="center" style="padding:1px"><div style="height:26px;line-height:26px;border-radius:4px;background:${shade(v)};font-size:9px;color:${v / max > 0.5 ? '#fff' : MUTED}">${v || ''}</div></td>`).join('')
  const labels = byHour.map((_, h) => `<td align="center" style="font-size:9px;color:${FAINT};padding-top:2px">${h % 3 === 0 ? String(h).padStart(2, '0') : ''}</td>`).join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed"><tr>${cells}</tr><tr>${labels}</tr></table>`
}

function groupBar(r: PersonRow): string {
  const total = METRIC_GROUPS.reduce((t, g) => t + r.pointsByGroup[g.id], 0)
  if (!total) return ''
  const cells = METRIC_GROUPS.filter(g => r.pointsByGroup[g.id] > 0)
    .map(g => `<td width="${Math.max(2, Math.round((r.pointsByGroup[g.id] / total) * 100))}%" height="8" bgcolor="${g.color}" style="background:${g.color};height:8px;line-height:8px;font-size:0">&nbsp;</td>`).join('')
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-radius:4px;overflow:hidden"><tr>${cells}</tr></table>`
}

function legend(): string {
  return METRIC_GROUPS.map(g => `<span style="font-size:11px;color:${MUTED};padding-right:10px"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${g.color}"></span> ${g.label}</span>`).join('')
}

function metricChips(r: PersonRow, keys: MetricKey[]): string {
  return keys.filter(k => r.counts[k] > 0)
    .map(k => `<span style="display:inline-block;margin:0 4px 4px 0;padding:3px 8px;border-radius:999px;background:${WASH};border:1px solid ${LINE};font-size:11px;color:${BODY}">${METRIC[k].emoji} <b style="color:${INK}">${n(r.counts[k])}</b> ${esc(METRIC[k].short)}</span>`).join('')
}

const hoursLine = (r: PersonRow, single: boolean) => {
  const parts: string[] = []
  if (r.first !== null && r.last !== null) parts.push(`${single ? '' : 'avg '}${clock(r.first)} → ${clock(r.last)}`)
  parts.push(`active ${fmtMinutes(r.activeMinutes)}`)
  if (r.onlineMinutes) parts.push(`online ${fmtMinutes(r.onlineMinutes)}`)
  if (!single) parts.push(`${r.activeDays} day${r.activeDays === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

function shell(opts: { eyebrow: string; title: string; sub: string; line: string; test?: boolean; body: string; footNote: string; cta: string }): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#eef2f7;font-family:Segoe UI,Arial,sans-serif;color:${INK}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef2f7" style="background:#eef2f7"><tr><td align="center" style="padding:22px 8px">
<table role="presentation" width="700" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:700px">
${opts.test ? `<tr><td style="padding:0 0 10px 0"><div style="background:#fef9c3;color:#854d0e;font-size:12px;padding:9px 14px;border-radius:10px">TEST SEND — the saved recipients did not get this copy.</div></td></tr>` : ''}
<tr><td style="padding:0 0 16px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#312e81" style="background:#312e81;background-image:linear-gradient(135deg,#1e1b4b 0%,#4338ca 55%,#7c3aed 100%);border-radius:20px;border-collapse:separate"><tr><td style="padding:26px 28px;color:#ffffff">
<div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#c7d2fe;font-weight:700">${opts.eyebrow}</div>
<div style="font-size:26px;font-weight:800;padding-top:6px;color:#ffffff">${opts.title}</div>
<div style="font-size:12px;color:#c7d2fe;padding-top:3px">${opts.sub}</div>
<div style="font-size:15px;padding-top:14px;color:#ffffff">${opts.line}</div>
</td></tr></table></td></tr>
${opts.body}
<tr><td align="center" style="padding:8px 0 6px 0">${opts.cta}
<div style="font-size:11px;color:${FAINT};padding-top:12px;line-height:1.7">${opts.footNote}</div>
</td></tr>
</table></td></tr></table></body></html>`
}

const button = (href: string, text: string, dark = true) =>
  `<a href="${href}" style="display:inline-block;background:${dark ? INK : '#ffffff'};color:${dark ? '#ffffff' : INK};${dark ? '' : `border:1px solid #cbd5e1;`}text-decoration:none;padding:12px 22px;border-radius:12px;font-weight:700;font-size:13px;margin:4px">${text}</a>`

function scoreNote(): string {
  return 'Score = points for each action (agenda confirmation 6 · allocation 2 · save 2 · booking moved forward 3 · doc send 3 · chat 2 · complaint resolved 8 …). Repeats on one booking in one day are capped so bursts do not inflate it. Stars compare with the team median for the same period. Active time = 5-minute blocks with recorded work or an open OPS tab in use.'
}

export interface RenderOpts {
  test?: boolean
  /** One card per person under the leaderboard. */
  details?: boolean
  /** Show at most this many leaderboard rows. */
  top?: number
  title?: string
}

// ─── Team email ──────────────────────────────────────────────────────────────

export function renderTeamEmail(rep: TeamReport, o: RenderOpts = {}): { subject: string; html: string } {
  const w = rep.window
  const single = w.days === 1
  const people = rep.people.filter(p => p.points > 0 || p.actions > 0)
  const byKey = new Map(rep.people.map(p => [p.key, p]))
  const star = rep.spotlight.star ? byKey.get(rep.spotlight.star) : null
  const t = rep.team
  const teamDelta = t.prevPoints > 0 ? Math.round(((t.points - t.prevPoints) / t.prevPoints) * 100) : null
  const periodWord = single ? 'day' : w.kind === 'week' ? 'week' : w.kind === 'month' ? 'month' : w.kind === 'year' ? 'year' : 'period'
  const countryText = rep.country && rep.country !== 'ALL' ? ` · ${rep.country.replace(/_/g, ' / ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase())}` : ''

  const line = people.length
    ? `${star ? `🏆 <b>${esc(star.name)}</b> led the ${periodWord} with <b>${n(star.points)}</b> points. ` : ''}${t.people} people · ${n(t.actions)} actions · ${n(t.points)} points${teamDelta !== null ? ` (${teamDelta >= 0 ? '▲' : '▼'} ${Math.abs(teamDelta)}% vs previous ${periodWord})` : ''}.`
    : `No recorded team activity for this ${periodWord}.`

  const parts: string[] = []

  // ── Star of the day
  if (star) {
    parts.push(card(`🏆 Star of the ${periodWord}`, `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="64" valign="top">${avatar(star, 54)}</td>
<td valign="top" style="padding-left:6px">
  <div style="font-size:20px;font-weight:800;color:${INK}">${esc(star.name)}</div>
  <div style="font-size:13px;padding-top:2px">${stars(star.stars)} <span style="color:${MUTED};font-size:12px">${STAR_WORD[star.stars]}</span></div>
  <div style="font-size:12px;color:${MUTED};padding-top:4px">${hoursLine(star, single)}</div>
</td>
<td width="110" align="right" valign="top"><div style="font-size:34px;font-weight:800;color:#4338ca;line-height:1">${n(star.points)}</div><div style="font-size:11px;color:${FAINT}">points</div><div style="padding-top:4px">${trendChip(star.deltaPct)}</div></td>
</tr></table>
<div style="padding-top:12px">${groupBar(star)}</div>
<div style="padding-top:10px">${metricChips(star, HEADLINE)}</div>
${star.highlights.length ? `<div style="padding-top:6px;font-size:12px;color:${BODY}">${star.highlights.map(esc).join(' &nbsp;·&nbsp; ')}</div>` : ''}`, { accent: GOLD }))
  }

  // ── Team tiles
  parts.push(card('📊 Team at a glance', tiles([
    { label: 'Agenda confirms', value: n(t.counts.agendaConfirm), color: '#4338ca' },
    { label: 'Allocations', value: n(t.counts.allocation), color: '#4338ca' },
    { label: 'Agenda saves', value: n(t.counts.agendaSave) },
    { label: 'Bookings advanced', value: n(t.counts.bookingAdvance), color: '#0f766e' },
    { label: 'Confirmation sends', value: n(t.counts.confirmationSend), color: '#0284c7' },
    { label: 'Chats handled', value: n(t.counts.waChat), note: `${n(t.counts.waMessage)} messages`, color: '#0284c7' },
    { label: 'Complaints resolved', value: n(t.counts.complaintResolve), note: `${n(t.counts.complaintAck)} acknowledged`, color: '#e11d48' },
    { label: 'Team active time', value: fmtMinutes(t.activeMinutes), note: t.onlineMinutes ? `${fmtMinutes(t.onlineMinutes)} online` : 'from recorded work' },
  ]), { sub: `${esc(w.label)} · ${t.people} active people · median score ${n(t.medianPoints)}` }))

  // ── Podium
  const top3 = people.slice(0, 3)
  if (top3.length >= 2) {
    const order = [top3[1], top3[0], top3[2]].filter(Boolean) as PersonRow[]
    const medal = (r: PersonRow) => (r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : '🥉')
    const height = (r: PersonRow) => (r.rank === 1 ? 70 : r.rank === 2 ? 50 : 36)
    const cells = order.map(r => `<td width="33%" align="center" valign="bottom" style="padding:0 6px">
<div style="font-size:26px">${medal(r)}</div>
<div style="font-size:13px;font-weight:800;color:${INK};padding-top:2px">${esc(r.name)}</div>
<div style="font-size:11px;color:${MUTED}">${n(r.points)} pts · ${stars(r.stars)}</div>
<div style="margin-top:6px;height:${height(r)}px;background:${r.rank === 1 ? '#fde68a' : r.rank === 2 ? '#e2e8f0' : '#fed7aa'};border-radius:10px 10px 0 0;font-size:20px;font-weight:800;color:${INK};line-height:${height(r)}px">${r.rank}</div>
</td>`).join('')
    parts.push(card('🏅 Podium', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table>`))
  }

  // ── Awards
  const awards: string[] = []
  const sp = rep.spotlight
  const award = (emoji: string, label: string, who: PersonRow | undefined, what: string) =>
    who ? `<td width="25%" valign="top" style="padding:4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${WASH}" style="background:${WASH};border:1px solid ${LINE};border-radius:12px;border-collapse:separate"><tr><td align="center" style="padding:12px 8px">
<div style="font-size:22px">${emoji}</div><div style="font-size:10px;font-weight:700;color:${MUTED};text-transform:uppercase;letter-spacing:.07em;padding-top:4px">${label}</div>
<div style="font-size:13px;font-weight:800;color:${INK};padding-top:4px">${esc(who.name)}</div><div style="font-size:11px;color:${MUTED}">${what}</div></td></tr></table></td>` : ''
  if (sp.mostImproved) awards.push(award('📈', 'Most improved', byKey.get(sp.mostImproved.key), `+${sp.mostImproved.deltaPct}% vs previous`))
  if (sp.earlyBird) awards.push(award('🌅', single ? 'First in' : 'Earliest start', byKey.get(sp.earlyBird.key), `${single ? '' : 'avg '}${clock(sp.earlyBird.minute)}`))
  if (sp.lateOwl) awards.push(award('🌙', single ? 'Last out' : 'Latest finish', byKey.get(sp.lateOwl.key), `${single ? '' : 'avg '}${clock(sp.lateOwl.minute)}`))
  if (sp.marathon) awards.push(award('⏱️', 'Most active time', byKey.get(sp.marathon.key), fmtMinutes(sp.marathon.minutes)))
  if (awards.filter(Boolean).length) parts.push(card('🎖️ Awards', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${awards.join('')}</tr></table>`))

  // ── Leaderboard
  if (people.length) {
    const top = o.top ?? 40
    const head = ['#', 'Person', 'Score', ...HEADLINE.map(k => METRIC[k].short), single ? 'In → Out' : 'Avg in → out', 'Active']
    const th = head.map((h, i) => `<th align="${i <= 1 ? 'left' : 'center'}" style="font-size:9px;font-weight:700;color:${MUTED};text-transform:uppercase;letter-spacing:.05em;padding:0 4px 7px 4px;border-bottom:1px solid ${LINE};white-space:nowrap">${esc(h)}</th>`).join('')
    const trs = people.slice(0, top).map(r => `<tr>
<td style="padding:8px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;font-weight:800;color:${r.rank <= 3 ? GOLD : MUTED}">${r.rank}</td>
<td style="padding:8px 4px;border-bottom:1px solid #f1f5f9"><div style="font-size:12px;font-weight:700;color:${INK};white-space:nowrap">${esc(r.name)}</div><div style="font-size:10px">${stars(r.stars)}</div></td>
<td align="center" style="padding:8px 4px;border-bottom:1px solid #f1f5f9"><div style="font-size:13px;font-weight:800;color:#4338ca">${n(r.points)}</div><div>${trendChip(r.deltaPct)}</div></td>
${HEADLINE.map(k => `<td align="center" style="padding:8px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;color:${r.counts[k] ? INK : '#cbd5e1'}">${r.counts[k] ? n(r.counts[k]) : '·'}</td>`).join('')}
<td align="center" style="padding:8px 4px;border-bottom:1px solid #f1f5f9;font-size:11px;color:${BODY};white-space:nowrap">${r.first !== null && r.last !== null ? `${clock(r.first)}–${clock(r.last)}` : '—'}</td>
<td align="center" style="padding:8px 4px;border-bottom:1px solid #f1f5f9;font-size:11px;color:${BODY};white-space:nowrap">${fmtMinutes(r.activeMinutes)}</td>
</tr>`).join('')
    parts.push(card('📋 Leaderboard', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>${people.length > top ? `<div style="font-size:11px;color:${FAINT};padding-top:8px">+ ${people.length - top} more in the attached Excel</div>` : ''}`,
      { sub: 'Ranked by score. ▲▼ compares with the previous period of the same length.' }))
  }

  // ── Category champions
  if (rep.leaders.length) {
    const rows = rep.leaders.filter(l => METRIC[l.metric].points > 0).map(l => `<tr>
<td style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;color:${BODY};white-space:nowrap">${METRIC[l.metric].emoji} ${esc(METRIC[l.metric].label)}</td>
<td style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;font-weight:700;color:${INK}">${esc(l.name)} <span style="color:#4338ca">${n(l.value)}</span></td>
<td style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:11px;color:${FAINT}">${l.runnerUp ? `then ${esc(l.runnerUp.name)} ${n(l.runnerUp.value)}` : ''}</td></tr>`).join('')
    parts.push(card('🥇 Category champions', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`))
  }

  // ── Hour strip
  if (t.actions) parts.push(card('🕒 When the team worked', hourStrip(t.byHour), { sub: `Actions per hour of the day (${esc(rep.timezone)})` }))

  // ── Day by day (multi-day)
  if (!single && t.byDay.length > 1) {
    const max = Math.max(1, ...t.byDay.map(d => d.points))
    const rows = t.byDay.slice(-62).map(d => `<tr>
<td style="padding:4px;font-size:11px;color:${BODY};white-space:nowrap" width="110">${esc(prettyDay(d.date))}</td>
<td style="padding:4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="${Math.max(2, Math.round((d.points / max) * 100))}%" height="10" bgcolor="#6366f1" style="background:#6366f1;height:10px;border-radius:5px;font-size:0;line-height:10px">&nbsp;</td><td style="font-size:0">&nbsp;</td></tr></table></td>
<td align="right" style="padding:4px;font-size:11px;color:${MUTED};white-space:nowrap" width="150">${n(d.points)} pts · ${d.people} people</td></tr>`).join('')
    parts.push(card('📅 Day by day', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`))
  }

  // ── Person cards
  if (o.details !== false && people.length) {
    const cards = people.slice(0, o.top ?? 40).map(r => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${LINE};border-radius:12px;border-collapse:separate;margin-bottom:10px"><tr><td style="padding:12px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="44" valign="top">${avatar(r, 36)}</td>
<td valign="top"><div style="font-size:14px;font-weight:800;color:${INK}">#${r.rank} ${esc(r.name)} <span style="font-size:11px">${stars(r.stars)}</span></div>
<div style="font-size:11px;color:${MUTED};padding-top:2px">${hoursLine(r, single)} · ${r.bookings} bookings</div></td>
<td width="80" align="right" valign="top"><div style="font-size:20px;font-weight:800;color:#4338ca">${n(r.points)}</div>${trendChip(r.deltaPct)}</td>
</tr></table>
<div style="padding-top:8px">${groupBar(r)}</div>
<div style="padding-top:8px">${metricChips(r, (Object.keys(METRIC) as MetricKey[]))}</div>
${r.highlights.length ? `<div style="font-size:11px;color:${BODY};padding-top:2px">${r.highlights.map(esc).join(' · ')}</div>` : ''}
${r.actions ? `<div style="padding-top:8px">${hourStrip(r.byHour, colorOf(r.key))}</div>` : ''}
</td></tr></table>`).join('')
    parts.push(card('👥 Everyone in detail', `<div style="padding-bottom:8px">${legend()}</div>${cards}`))
  }

  if (rep.warnings.length) {
    parts.push(`<tr><td style="padding:0 0 12px 0;font-size:11px;color:${FAINT}">Some sources could not be read: ${rep.warnings.map(esc).join(' · ')}</td></tr>`)
  }

  const html = shell({
    eyebrow: `${esc(o.title ?? 'Team performance')}${esc(countryText)}`,
    title: esc(w.label),
    sub: `${single ? prettyDay(w.fromDate) : `${esc(prettyDay(w.fromDate, false))} – ${esc(prettyDay(w.toDate, false))}`} · times in ${esc(rep.timezone)}`,
    line,
    test: o.test,
    body: parts.join(''),
    cta: `${button(`${APP_URL}/dashboard/logs?tab=team&from=${w.fromDate}&to=${w.toDate}`, 'Open Team Performance →')}${button(`${APP_URL}/dashboard/logs?from=${w.fromDate}`, 'Booking Logs', false)}`,
    footNote: `${esc(scoreNote())}<br>Sent automatically by OPS · Booking Logs → Team performance → Automate`,
  })
  const subject = `${star ? '🏆 ' : ''}Team performance · ${w.label}${countryText}${star ? ` · star: ${star.name}` : ''}`
  return { subject, html }
}

// ─── Personal email ──────────────────────────────────────────────────────────

export function renderPersonEmail(rep: TeamReport, r: PersonRow, o: RenderOpts & { teamSize: number } = { teamSize: 0 }): { subject: string; html: string } {
  const w = rep.window
  const single = w.days === 1
  const first = r.name.split(/\s+/)[0]
  const pace = rep.team.medianPoints > 0 ? Math.round((r.points / rep.team.medianPoints) * 100) : null
  const cheer = r.stars >= 5 ? 'An outstanding stretch — thank you! 🙌'
    : r.stars === 4 ? 'A strong performance — well done. 💪'
      : r.stars === 3 ? 'Right on team pace. 👍'
        : r.points > 0 ? 'A lighter one — every action counts. 🌱'
          : 'No recorded activity in this period.'

  const metricRows = (Object.keys(METRIC) as MetricKey[]).filter(k => r.counts[k] > 0).map(k => `<tr>
<td style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;color:${BODY}">${METRIC[k].emoji} ${esc(METRIC[k].label)}</td>
<td align="right" style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:13px;font-weight:800;color:${INK}">${n(r.counts[k])}</td>
<td align="right" style="padding:7px 4px;border-bottom:1px solid #f1f5f9;font-size:11px;color:${FAINT}">team ${n(rep.team.counts[k])}</td></tr>`).join('')

  const parts: string[] = []
  parts.push(card(`${stars(r.stars)} &nbsp;${esc(STAR_WORD[r.stars])}`, tiles([
    { label: 'Score', value: n(r.points), note: r.deltaPct === null ? 'no earlier data' : `${r.deltaPct >= 0 ? '▲' : '▼'} ${Math.abs(r.deltaPct)}% vs previous`, color: '#4338ca' },
    { label: 'Team rank', value: r.rank ? `#${r.rank}` : '—', note: `of ${o.teamSize || rep.team.people} active`, color: r.rank && r.rank <= 3 ? GOLD : INK },
    { label: 'Team pace', value: pace === null ? '—' : `${pace}%`, note: `median ${n(rep.team.medianPoints)} pts` },
    { label: 'Active time', value: fmtMinutes(r.activeMinutes), note: r.first !== null && r.last !== null ? `${single ? '' : 'avg '}${clock(r.first)} → ${clock(r.last)}` : '&nbsp;' },
  ]) + `<div style="padding-top:12px">${groupBar(r)}</div><div style="padding-top:6px">${legend()}</div>${r.highlights.length ? `<div style="padding-top:10px;font-size:13px;color:${INK}">${r.highlights.map(esc).join('<br>')}</div>` : ''}`, { accent: '#4338ca' }))

  if (metricRows) parts.push(card('🧾 What you did', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${metricRows}</table>`, { sub: `${r.actions} recorded actions on ${r.bookings} bookings` }))
  if (r.actions) parts.push(card('🕒 Your hours', hourStrip(r.byHour, colorOf(r.key)), { sub: `Actions per hour (${esc(rep.timezone)})${r.onlineMinutes ? ` · online ${fmtMinutes(r.onlineMinutes)}` : ''}` }))
  if (!single && r.byDay.length > 1) {
    const rows = r.byDay.map(d => `<tr>
<td style="padding:6px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;color:${BODY};white-space:nowrap">${esc(prettyDay(d.date))}</td>
<td align="right" style="padding:6px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;font-weight:700;color:#4338ca">${n(d.points)}</td>
<td align="right" style="padding:6px 4px;border-bottom:1px solid #f1f5f9;font-size:12px;color:${BODY}">${d.actions}</td>
<td align="right" style="padding:6px 4px;border-bottom:1px solid #f1f5f9;font-size:11px;color:${MUTED};white-space:nowrap">${d.first !== null && d.last !== null ? `${clock(d.first)}–${clock(d.last)}` : '—'}</td>
<td align="right" style="padding:6px 4px;border-bottom:1px solid #f1f5f9;font-size:11px;color:${MUTED}">${fmtMinutes(d.activeMinutes)}</td></tr>`).join('')
    parts.push(card('📅 Day by day', `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${['Day', 'Points', 'Actions', 'In → out', 'Active'].map((h, i) => `<th align="${i ? 'right' : 'left'}" style="font-size:9px;font-weight:700;color:${MUTED};text-transform:uppercase;padding:0 4px 6px 4px;border-bottom:1px solid ${LINE}">${h}</th>`).join('')}</tr>${rows}</table>`))
  }

  const html = shell({
    eyebrow: esc(o.title ?? 'Your performance'),
    title: `Hi ${esc(first)}, here&#39;s your ${single ? 'day' : esc(w.label)}`,
    sub: `${esc(w.label)} · times in ${esc(rep.timezone)}`,
    line: cheer,
    test: o.test,
    body: parts.join(''),
    cta: button(`${APP_URL}/dashboard/logs?actor=${encodeURIComponent(r.name)}&from=${w.fromDate}${w.days > 1 ? `&to=${w.toDate}` : ''}`, 'See my actions in Booking Logs →'),
    footNote: `${esc(scoreNote())}<br>Sent automatically by OPS`,
  })
  return { subject: `${r.stars >= 4 ? '⭐ ' : ''}Your performance · ${w.label} · ${n(r.points)} pts${r.rank ? ` · #${r.rank}` : ''}`, html }
}
