/**
 * Team Performance — settings, one `system_settings` row (`team_perf_settings`).
 *
 * No table, nothing to migrate. Read often (every report, every presence ping),
 * so it is cached in-process for a minute.
 */
import { prisma } from '@/lib/prisma'
import { METRIC_KEYS, METRIC, type MetricKey } from './metrics'

const KEY = 'team_perf_settings'
export const DEFAULT_TZ = process.env.REPORT_TZ || 'Asia/Colombo'

export interface TeamPerfSettings {
  timezone: string
  /** Points per metric — overrides METRIC[k].points. */
  points: Partial<Record<MetricKey, number>>
  /** Accounts never shown or ranked (bots, shared logins). Matched on name, case-insensitive. */
  excludeNames: string[]
  /** Record "online" time from open OPS tabs (one tiny write per person per 5 min). */
  presence: boolean
  /** A working day is counted from the first action; minutes of activity below this make it a "light day". */
  minActiveMinutes: number
  updatedAt?: string
  updatedBy?: string | null
}

export const DEFAULT_SETTINGS: TeamPerfSettings = {
  timezone: DEFAULT_TZ,
  points: {},
  excludeNames: ['Super Admin', 'developer', 'System', 'Automatic', 'Excel MC'],
  presence: true,
  minActiveMinutes: 30,
}

function validTz(tz: unknown): string | null {
  if (typeof tz !== 'string' || !tz) return null
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return tz } catch { return null }
}

export function sanitizeSettings(raw: unknown, base: TeamPerfSettings = DEFAULT_SETTINGS): TeamPerfSettings {
  const r = (raw ?? {}) as Partial<TeamPerfSettings>
  const points: Partial<Record<MetricKey, number>> = {}
  const src = (r.points && typeof r.points === 'object') ? r.points : base.points
  for (const k of METRIC_KEYS) {
    const v = Number((src as Record<string, unknown>)[k])
    if (Number.isFinite(v) && v >= 0 && v <= 100 && v !== METRIC[k].points) points[k] = Math.round(v * 10) / 10
  }
  const names = Array.isArray(r.excludeNames) ? r.excludeNames : base.excludeNames
  return {
    timezone: validTz(r.timezone) ?? base.timezone,
    points,
    excludeNames: Array.from(new Set(names.map(n => String(n).trim()).filter(Boolean))).slice(0, 50),
    presence: typeof r.presence === 'boolean' ? r.presence : base.presence,
    minActiveMinutes: Math.min(600, Math.max(0, Math.round(Number(r.minActiveMinutes ?? base.minActiveMinutes) || 0))),
  }
}

let cache: { at: number; value: TeamPerfSettings } | null = null

export async function getSettings(): Promise<TeamPerfSettings> {
  if (cache && Date.now() - cache.at < 60_000) return cache.value
  let value = DEFAULT_SETTINGS
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: KEY } })
    if (row) {
      const parsed = JSON.parse(row.value)
      value = { ...sanitizeSettings(parsed), updatedAt: parsed.updatedAt, updatedBy: parsed.updatedBy ?? null }
    }
  } catch { /* defaults */ }
  cache = { at: Date.now(), value }
  return value
}

export async function saveSettings(input: unknown, by: string | null): Promise<TeamPerfSettings> {
  const current = await getSettings()
  const next: TeamPerfSettings = { ...sanitizeSettings(input, current), updatedAt: new Date().toISOString(), updatedBy: by }
  const value = JSON.stringify(next)
  await prisma.systemSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } })
  cache = { at: Date.now(), value: next }
  return next
}

export function pointsFor(s: TeamPerfSettings, k: MetricKey): number {
  return s.points[k] ?? METRIC[k].points
}

export function isExcluded(s: TeamPerfSettings, name: string | null | undefined): boolean {
  const n = (name ?? '').trim().toLowerCase()
  if (!n) return true
  return s.excludeNames.some(x => {
    const e = x.toLowerCase()
    return n === e || n.startsWith(`${e} `) || n.startsWith(`${e}(`)
  })
}
