/**
 * Complaints hub — the morning digest (default 06:00 Asia/Colombo).
 *
 * One email to the teams (To) and the boss (CC) covering *yesterday*: every
 * complaint, its status, who acknowledged / resolved it and the resolution
 * note, plus whatever is still open from earlier days. Optional short WhatsApp
 * summary to the configured numbers. Off until Settings → Morning digest is on.
 *
 * Shares the auto-report tick (lib/reports/report-scheduler.ts and
 * /api/cron/auto-reports). The slot is claimed in settings before anything is
 * built, so both workers firing together still send exactly once.
 */
import { sendReportMail } from '@/lib/reports/report-mailer'
import { sendStaffWhatsApp } from './wa'
import {
  clockInTz, dateInTz, formatReportDate, shiftDate, zonedDayStart,
} from '@/lib/reports/report-window'
import { countryLabel, type OperationCountry } from '@/lib/country-detection'
import { getComplaintSettings, mutateComplaintSettings } from './settings'
import { computeStats, isMissingComplaintsTable, listCarriedOpen, listComplaints } from './store'
import { APP_URL, SEV_COLOR, SRC_COLOR } from './notify'
import {
  categoryLabel, SOURCE_META, STATUS_LABEL,
  type Complaint, type ComplaintSettings, type ComplaintStats,
} from './types'

const GRACE_MIN = 6 * 60

const esc = (s: string | null | undefined) => (s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const fmtMin = (m: number | null) => m == null ? '—' : m < 60 ? `${m} min` : m < 1440 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} d`

export interface DigestData {
  date: string
  items: Complaint[]
  carried: Complaint[]
  stats: ComplaintStats
  teams: { id: string | null; name: string; color: string; total: number; resolved: number; open: number }[]
}

export async function collectDigest(date: string, s: ComplaintSettings): Promise<DigestData> {
  const tz = s.digest.timezone
  const start = zonedDayStart(date, tz)
  const end = zonedDayStart(shiftDate(date, 1), tz)
  const items = await listComplaints({ start, end }, 1000)
  const carried = await listCarriedOpen({ start, end }, 50)
  const stats = computeStats(items, carried.length, tz)
  const teamMap = new Map<string | null, DigestData['teams'][number]>()
  for (const c of items) {
    const t = s.teams.find(x => x.id === c.team)
    const key = t?.id ?? null
    const row = teamMap.get(key) ?? { id: key, name: t?.name ?? 'Unassigned', color: t?.color ?? '#94a3b8', total: 0, resolved: 0, open: 0 }
    row.total++
    if (c.status === 'RESOLVED') row.resolved++; else row.open++
    teamMap.set(key, row)
  }
  return { date, items, carried, stats, teams: Array.from(teamMap.values()).sort((a, b) => b.total - a.total) }
}

function tile(label: string, value: string | number, color: string, sub?: string): string {
  return `<td width="20%" style="padding:6px"><div style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:14px 10px;text-align:center">
<div style="font-size:26px;font-weight:800;color:${color};line-height:1">${value}</div>
<div style="font-size:11px;color:#64748b;margin-top:6px;text-transform:uppercase;letter-spacing:.06em">${label}</div>
${sub ? `<div style="font-size:10px;color:#94a3b8;margin-top:2px">${sub}</div>` : ''}</div></td>`
}

const STATUS_COLOR: Record<string, { bg: string; fg: string }> = {
  OPEN: { bg: '#fee2e2', fg: '#b91c1c' },
  ACKNOWLEDGED: { bg: '#fef3c7', fg: '#92400e' },
  RESOLVED: { bg: '#dcfce7', fg: '#166534' },
}

function row(c: Complaint, s: ComplaintSettings): string {
  const sev = SEV_COLOR[c.severity]
  const st = STATUS_COLOR[c.status]
  const team = s.teams.find(t => t.id === c.team)
  const who = [c.bookingRef, c.guestName, c.country ? countryLabel(c.country as OperationCountry) : null].filter(Boolean).join(' · ')
  const outcome = c.status === 'RESOLVED'
    ? `<div style="margin-top:6px;font-size:12px;color:#166534">✔ ${esc(c.resolutionNote)}<span style="color:#64748b"> — ${esc(c.resolvedByName ?? '')}</span></div>`
    : c.status === 'ACKNOWLEDGED'
      ? `<div style="margin-top:6px;font-size:12px;color:#92400e">👀 Acknowledged by ${esc(c.ackByName ?? '—')}${c.ackNote ? `: ${esc(c.ackNote)}` : ''}</div>`
      : `<div style="margin-top:6px;font-size:12px;color:#b91c1c">⚠ Nobody has picked this up yet</div>`
  return `<tr><td style="padding:12px 14px;border-bottom:1px solid #f1f5f9">
<div><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${SRC_COLOR[c.source]};margin-right:6px"></span>
<b style="font-size:14px">${esc(c.title)}</b></div>
<div style="font-size:12px;color:#64748b;margin-top:3px">${esc(who || 'Unmatched guest')} · ${esc(SOURCE_META[c.source].short)} · ${esc(categoryLabel(c.category))}${team ? ` · ${esc(team.name)}` : ''}</div>
${c.quote ? `<div style="font-size:12px;color:#334155;font-style:italic;margin-top:5px">“${esc(c.quote.slice(0, 220))}${c.quote.length > 220 ? '…' : ''}”</div>` : ''}
${outcome}
</td><td style="padding:12px 14px;border-bottom:1px solid #f1f5f9;text-align:right;vertical-align:top;white-space:nowrap">
<span style="display:inline-block;padding:3px 8px;border-radius:999px;background:${sev.bg};color:${sev.fg};font-size:10px;font-weight:700">${sev.label}</span><br>
<span style="display:inline-block;margin-top:5px;padding:3px 8px;border-radius:999px;background:${st.bg};color:${st.fg};font-size:10px;font-weight:700">${STATUS_LABEL[c.status].toUpperCase()}</span>
</td></tr>`
}

export function renderDigestHtml(d: DigestData, s: ComplaintSettings, opts: { test?: boolean } = {}): string {
  const st = d.stats
  const rate = st.total ? Math.round((st.resolved / st.total) * 100) : 100
  const dayLabel = formatReportDate(d.date, { weekday: true })
  const mood = !st.total ? { emoji: '🌤️', line: 'A quiet day — no guest complaints came in.' }
    : rate === 100 ? { emoji: '🏆', line: 'Every complaint from yesterday is resolved. Great work, team!' }
      : st.open ? { emoji: '🚨', line: `${st.open} complaint${st.open > 1 ? 's are' : ' is'} still waiting for someone to pick ${st.open > 1 ? 'them' : 'it'} up.` }
        : { emoji: '🛠️', line: 'Everything is acknowledged — a few still need closing.' }

  const order = { OPEN: 0, ACKNOWLEDGED: 1, RESOLVED: 2 } as const
  const sorted = d.items.slice().sort((a, b) => order[a.status] - order[b.status] || a.severity.localeCompare(b.severity))
  const srcBar = (['AI_CALL', 'FORM', 'WHATSAPP'] as const).map(k => {
    const n = st.bySource[k]
    const pct = st.total ? Math.max(n ? 6 : 0, Math.round((n / st.total) * 100)) : 0
    return `<tr><td style="font-size:12px;color:#334155;padding:4px 0;width:120px">${SOURCE_META[k].label}</td>
<td style="padding:4px 8px"><div style="background:#f1f5f9;border-radius:999px;height:10px"><div style="width:${pct}%;background:${SRC_COLOR[k]};height:10px;border-radius:999px"></div></div></td>
<td style="font-size:12px;font-weight:700;width:30px;text-align:right">${n}</td></tr>`
  }).join('')

  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 10px"><tr><td align="center">
<table role="presentation" width="680" cellpadding="0" cellspacing="0" style="max-width:680px">
${opts.test ? '<tr><td style="background:#fef9c3;color:#854d0e;font-size:12px;padding:8px 14px;border-radius:10px;margin-bottom:8px">TEST SEND — the real digest goes to the configured recipients.</td></tr>' : ''}
<tr><td style="background:linear-gradient(135deg,#0f172a,#4c1d95 60%,#be185d);border-radius:18px;padding:26px 28px;color:#fff">
  <div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;opacity:.75">Complaints morning brief</div>
  <div style="font-size:24px;font-weight:800;margin-top:6px">${esc(dayLabel)}</div>
  <div style="font-size:15px;margin-top:10px;opacity:.95">${mood.emoji} ${esc(mood.line)}</div>
  <div style="margin-top:16px;background:rgba(255,255,255,.15);border-radius:999px;height:12px"><div style="width:${rate}%;background:#4ade80;height:12px;border-radius:999px"></div></div>
  <div style="font-size:12px;margin-top:6px;opacity:.85">${rate}% resolved · median time to acknowledge ${fmtMin(st.medianAckMin)} · to resolve ${fmtMin(st.medianResolveMin)}</div>
</td></tr>
<tr><td style="padding-top:10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${tile('Complaints', st.total, '#0f172a')}${tile('Resolved', st.resolved, '#16a34a')}${tile('Acknowledged', st.acknowledged, '#d97706')}${tile('Still open', st.open, '#dc2626')}${tile('High severity', st.high, '#be185d')}
</tr></table></td></tr>
<tr><td style="padding-top:8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="50%" style="padding:6px;vertical-align:top"><div style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:14px 16px">
<div style="font-size:12px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">Where they came from</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${srcBar}</table></div></td>
<td width="50%" style="padding:6px;vertical-align:top"><div style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:14px 16px">
<div style="font-size:12px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px">By team</div>
${d.teams.length ? d.teams.map(t => `<div style="font-size:12px;padding:3px 0"><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${t.color};margin-right:6px"></span><b>${esc(t.name)}</b> — ${t.total} · <span style="color:#16a34a">${t.resolved} resolved</span>${t.open ? ` · <span style="color:#dc2626">${t.open} open</span>` : ''}</div>`).join('') : '<div style="font-size:12px;color:#94a3b8">No complaints</div>'}
${st.byCategory.length ? `<div style="font-size:11px;color:#64748b;margin-top:8px">Top issue: <b>${esc(categoryLabel(st.byCategory[0].category))}</b> (${st.byCategory[0].count})</div>` : ''}
</div></td></tr></table></td></tr>
${sorted.length ? `<tr><td style="padding:8px 6px 0"><div style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden">
<div style="padding:12px 14px;font-size:12px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid #f1f5f9">Yesterday's complaints</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${sorted.slice(0, 120).map(c => row(c, s)).join('')}</table>
${sorted.length > 120 ? `<div style="padding:10px 14px;font-size:12px;color:#64748b">+ ${sorted.length - 120} more in OPS</div>` : ''}</div></td></tr>` : ''}
${d.carried.length ? `<tr><td style="padding:12px 6px 0"><div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:14px;overflow:hidden">
<div style="padding:12px 14px;font-size:12px;font-weight:700;color:#9a3412;text-transform:uppercase;letter-spacing:.06em">Still open from earlier days (${d.carried.length})</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${d.carried.slice(0, 25).map(c => row(c, s)).join('')}</table></div></td></tr>` : ''}
<tr><td align="center" style="padding:22px 0 8px">
<a href="${APP_URL}/dashboard/complaints?date=${d.date}" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;padding:12px 24px;border-radius:12px;font-weight:700;font-size:14px">Open the Complaints board →</a>
<div style="font-size:11px;color:#94a3b8;margin-top:12px">Sent automatically by OPS · Settings → Complaints → Morning digest</div>
</td></tr>
</table></td></tr></table></body></html>`
}

function digestWhatsApp(d: DigestData): string {
  const st = d.stats
  const lines = [
    `☀️ *Complaints brief — ${formatReportDate(d.date, { weekday: true })}*`,
    `Total ${st.total} · ✅ ${st.resolved} resolved · 👀 ${st.acknowledged} ack · 🔴 ${st.open} open`,
    `AI calls ${st.bySource.AI_CALL} · Forms ${st.bySource.FORM} · WhatsApp ${st.bySource.WHATSAPP}`,
  ]
  const open = d.items.filter(c => c.status !== 'RESOLVED').slice(0, 6)
  if (open.length) {
    lines.push('', '*Needs action:*')
    for (const c of open) lines.push(`• ${c.bookingRef ?? 'Guest'} — ${c.title}`)
  }
  if (d.carried.length) lines.push('', `⏳ ${d.carried.length} still open from earlier days`)
  lines.push('', `${APP_URL}/dashboard/complaints?date=${d.date}`)
  return lines.join('\n')
}

export function digestRecipients(s: ComplaintSettings): { to: string[]; cc: string[] } {
  const to = new Set(s.digest.to)
  if (s.digest.includeTeams) for (const t of s.teams) for (const e of t.emails) to.add(e)
  const cc = s.digest.bossEmails.filter(e => !to.has(e))
  if (!to.size && cc.length) return { to: cc, cc: [] }
  return { to: Array.from(to), cc }
}

export interface DigestRunResult {
  status: 'ok' | 'error' | 'skipped'
  reason?: string
  recipients: number
  whatsappOk?: number
  /** Digest WhatsApp numbers outside the 24 h window (or that errored). */
  whatsappFailed?: number
  date?: string
  error?: string
}

export async function sendComplaintDigest(opts: {
  date?: string; overrideTo?: string[]; test?: boolean; force?: boolean; now?: Date
} = {}): Promise<DigestRunResult> {
  const s = await getComplaintSettings()
  const now = opts.now ?? new Date()
  const today = dateInTz(now, s.digest.timezone)
  const date = opts.date ?? shiftDate(today, -1)

  let data: DigestData
  try {
    data = await collectDigest(date, s)
  } catch (err) {
    if (isMissingComplaintsTable(err)) return { status: 'skipped', reason: 'tables not created', recipients: 0 }
    throw err
  }

  const rcpt = opts.overrideTo?.length ? { to: opts.overrideTo, cc: [] } : digestRecipients(s)
  if (!rcpt.to.length) return { status: 'skipped', reason: 'no recipients', recipients: 0 }

  const st = data.stats
  const subject = `${opts.test ? '[TEST] ' : ''}Complaints brief · ${formatReportDate(date)} — ${st.total} total, ${st.resolved} resolved, ${st.open} open`
  const sent = await sendReportMail({ to: rcpt.to, cc: rcpt.cc, subject, html: renderDigestHtml(data, s, { test: opts.test }) })

  let whatsappOk = 0
  let whatsappFailed = 0
  if (!opts.test && !opts.overrideTo?.length) {
    const text = digestWhatsApp(data)
    // Free text only — reaches numbers that messaged us in the last 24 h; the
    // rest are counted as not sent instead of a false "ok".
    for (const p of s.digest.whatsapp) {
      const a = await sendStaffWhatsApp({ phone: p, text, label: 'Complaints digest' }).catch(() => null)
      if (a?.ok) whatsappOk++
      else whatsappFailed++
    }
  }
  return { status: 'ok', recipients: sent.recipients, whatsappOk, whatsappFailed, date }
}

/** Called every minute by the auto-report tick. Sends at most once per local day. */
export async function runDueComplaintDigest(now: Date = new Date()): Promise<DigestRunResult | null> {
  const s = await getComplaintSettings()
  if (!s.digest.enabled) return null
  const today = dateInTz(now, s.digest.timezone)
  const { hour, minute } = clockInTz(now, s.digest.timezone)
  const late = hour * 60 + minute - (s.digest.hour * 60 + s.digest.minute)
  if (late < 0 || late > GRACE_MIN || s.digest.lastRunKey === today) return null

  // Claim the day before building anything — the loser of a race stands down.
  let claimed = false
  await mutateComplaintSettings(cur => {
    if (cur.digest.lastRunKey === today) return cur
    claimed = true
    return { ...cur, digest: { ...cur.digest, lastRunKey: today, lastRunAt: new Date().toISOString() } }
  })
  if (!claimed) return null

  try {
    const r = await sendComplaintDigest({ now })
    await mutateComplaintSettings(cur => ({
      ...cur, digest: { ...cur.digest, lastStatus: r.status, lastError: r.reason ?? null, lastRunAt: new Date().toISOString() },
    }))
    return r
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    await mutateComplaintSettings(cur => ({
      ...cur, digest: { ...cur.digest, lastStatus: 'error', lastError: msg.slice(0, 400) },
    })).catch(() => {})
    return { status: 'error', error: msg, recipients: 0 }
  }
}
