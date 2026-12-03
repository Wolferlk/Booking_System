/**
 * Complaints hub settings — teams, auto-alert routing, the 6 AM digest and the
 * WhatsApp AI detector. One JSON document in `SystemSetting`, like the AI call
 * report schedule. Every outward send is OFF until someone turns it on.
 */
import { prisma } from '@/lib/prisma'
import { normalizeEmails } from '@/lib/reports/report-schedules'
import { DEFAULT_REPORT_TZ } from '@/lib/reports/report-window'
import { normalisePhone } from '@/lib/whatsapp'
import {
  COMPLAINT_SOURCES, type ComplaintSettings, type ComplaintSeverity, type ComplaintSource, type ComplaintTeam,
} from './types'

export const COMPLAINT_SETTINGS_KEY = 'ops_complaints_settings'

export const DEFAULT_COMPLAINT_SETTINGS: ComplaintSettings = {
  teams: [],
  fallbackTeamId: null,
  autoAlert: { enabled: false, minSeverity: 'medium', email: true, whatsapp: true, ccEmails: [] },
  digest: {
    enabled: false, hour: 6, minute: 0, timezone: DEFAULT_REPORT_TZ,
    to: [], bossEmails: [], whatsapp: [], includeTeams: true,
    lastRunKey: null, lastRunAt: null, lastStatus: null, lastError: null,
  },
  waDetect: { enabled: true },
  updatedAt: null,
  updatedBy: null,
}

export class ComplaintSettingsError extends Error {}

export async function getComplaintSettings(): Promise<ComplaintSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: COMPLAINT_SETTINGS_KEY } }).catch(() => null)
  if (!row?.value) return structuredClone(DEFAULT_COMPLAINT_SETTINGS)
  try {
    const p = JSON.parse(row.value) as Partial<ComplaintSettings>
    const d = DEFAULT_COMPLAINT_SETTINGS
    return {
      ...d,
      ...p,
      teams: Array.isArray(p.teams) ? p.teams : [],
      autoAlert: { ...d.autoAlert, ...(p.autoAlert ?? {}) },
      digest: { ...d.digest, ...(p.digest ?? {}) },
      waDetect: { ...d.waDetect, ...(p.waDetect ?? {}) },
    }
  } catch {
    return structuredClone(DEFAULT_COMPLAINT_SETTINGS)
  }
}

async function write(s: ComplaintSettings): Promise<void> {
  const value = JSON.stringify(s)
  await prisma.systemSetting.upsert({
    where: { key: COMPLAINT_SETTINGS_KEY },
    update: { value },
    create: { key: COMPLAINT_SETTINGS_KEY, value },
  })
}

/** Re-read right before writing so a concurrent save is not clobbered. */
export async function mutateComplaintSettings(fn: (s: ComplaintSettings) => ComplaintSettings): Promise<ComplaintSettings> {
  const next = fn(await getComplaintSettings())
  await write(next)
  return next
}

function phones(input: unknown): string[] {
  const list = Array.isArray(input) ? input : String(input ?? '').split(/[,;\n]+/)
  const out = new Set<string>()
  for (const raw of list) {
    const p = normalisePhone(String(raw ?? ''))
    if (p && p.length >= 8) out.add(p)
  }
  return Array.from(out).slice(0, 20)
}

const strList = (v: unknown, max = 30) =>
  (Array.isArray(v) ? v : []).map(x => String(x ?? '').trim()).filter(Boolean).slice(0, max)

const SEVERITIES: ComplaintSeverity[] = ['high', 'medium', 'low']
const clamp = (n: unknown, lo: number, hi: number, fb: number) => {
  const v = Number(n)
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.trunc(v))) : fb
}

function cleanTeam(t: Record<string, unknown>, i: number): ComplaintTeam {
  const name = String(t.name ?? '').trim().slice(0, 60)
  if (!name) throw new ComplaintSettingsError(`Team ${i + 1} needs a name.`)
  const id = String(t.id ?? '').trim().replace(/[^a-z0-9_-]/gi, '').slice(0, 40)
    || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
    || `team-${i + 1}`
  return {
    id,
    name,
    color: /^#[0-9a-f]{6}$/i.test(String(t.color)) ? String(t.color) : '#6366f1',
    emails: normalizeEmails(t.emails),
    whatsapp: phones(t.whatsapp),
    categories: strList(t.categories),
    countries: strList(t.countries),
    sources: strList(t.sources).filter((s): s is ComplaintSource => COMPLAINT_SOURCES.includes(s as ComplaintSource)),
  }
}

export async function saveComplaintSettings(input: Record<string, unknown>, actor: string | null): Promise<ComplaintSettings> {
  return mutateComplaintSettings(cur => {
    let teams = cur.teams
    if (Array.isArray(input.teams)) {
      teams = (input.teams as Record<string, unknown>[]).slice(0, 20).map(cleanTeam)
      const ids = new Set<string>()
      for (const t of teams) {
        while (ids.has(t.id)) t.id = `${t.id}-2`
        ids.add(t.id)
      }
    }
    const fallbackTeamId = input.fallbackTeamId !== undefined
      ? (teams.some(t => t.id === input.fallbackTeamId) ? String(input.fallbackTeamId) : null)
      : (teams.some(t => t.id === cur.fallbackTeamId) ? cur.fallbackTeamId : null)

    const a = (input.autoAlert ?? {}) as Record<string, unknown>
    const autoAlert = {
      enabled: typeof a.enabled === 'boolean' ? a.enabled : cur.autoAlert.enabled,
      minSeverity: SEVERITIES.includes(a.minSeverity as ComplaintSeverity) ? (a.minSeverity as ComplaintSeverity) : cur.autoAlert.minSeverity,
      email: typeof a.email === 'boolean' ? a.email : cur.autoAlert.email,
      whatsapp: typeof a.whatsapp === 'boolean' ? a.whatsapp : cur.autoAlert.whatsapp,
      ccEmails: a.ccEmails !== undefined ? normalizeEmails(a.ccEmails) : cur.autoAlert.ccEmails,
    }
    if (autoAlert.enabled && !teams.some(t => t.emails.length || t.whatsapp.length) && !autoAlert.ccEmails.length) {
      throw new ComplaintSettingsError('Add at least one team with an email or WhatsApp number before turning auto alerts on.')
    }

    const g = (input.digest ?? {}) as Record<string, unknown>
    const timezone = String(g.timezone ?? cur.digest.timezone).trim() || DEFAULT_REPORT_TZ
    try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }) } catch {
      throw new ComplaintSettingsError(`"${timezone}" is not a valid timezone.`)
    }
    const digest = {
      ...cur.digest,
      enabled: typeof g.enabled === 'boolean' ? g.enabled : cur.digest.enabled,
      hour: clamp(g.hour ?? cur.digest.hour, 0, 23, 6),
      minute: clamp(g.minute ?? cur.digest.minute, 0, 59, 0),
      timezone,
      to: g.to !== undefined ? normalizeEmails(g.to) : cur.digest.to,
      bossEmails: g.bossEmails !== undefined ? normalizeEmails(g.bossEmails) : cur.digest.bossEmails,
      whatsapp: g.whatsapp !== undefined ? phones(g.whatsapp) : cur.digest.whatsapp,
      includeTeams: typeof g.includeTeams === 'boolean' ? g.includeTeams : cur.digest.includeTeams,
    }
    const digestReach = digest.to.length + digest.bossEmails.length +
      (digest.includeTeams ? teams.reduce((n, t) => n + t.emails.length, 0) : 0)
    if (digest.enabled && !digestReach) {
      throw new ComplaintSettingsError('Add at least one recipient (team, To or boss) before turning the morning digest on.')
    }

    const w = (input.waDetect ?? {}) as Record<string, unknown>
    return {
      ...cur,
      teams,
      fallbackTeamId,
      autoAlert,
      digest,
      waDetect: { enabled: typeof w.enabled === 'boolean' ? w.enabled : cur.waDetect.enabled },
      updatedAt: new Date().toISOString(),
      updatedBy: actor,
    }
  })
}

/** First team whose rules match; then the fallback; then null. */
export function routeTeam(
  s: ComplaintSettings,
  c: { category: string; country: string | null; source: ComplaintSource },
): ComplaintTeam | null {
  const sgMy = ['SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA']
  const countryHit = (list: string[]) => !list.length || (!!c.country && (
    list.includes(c.country) || (sgMy.includes(c.country) && list.some(x => sgMy.includes(x)))
  ))
  const hit = s.teams.find(t =>
    (!t.categories.length || t.categories.includes(c.category)) &&
    countryHit(t.countries) &&
    (!t.sources.length || t.sources.includes(c.source)))
  return hit ?? s.teams.find(t => t.id === s.fallbackTeamId) ?? null
}
