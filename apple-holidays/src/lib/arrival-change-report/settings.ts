/**
 * File Arrival Change Report — settings (QA #41).
 *
 * One JSON row in `system_settings` (no table, no SQL). Off until someone
 * switches it on in Settings → File Arrival Change Report.
 */
import { prisma } from '@/lib/prisma'
import { normalizeEmails } from '@/lib/reports/report-schedules'
import type { OperationCountry } from '@/lib/country-detection'

export const ARRIVAL_REPORT_KEY = 'arrival_change_report'

export const REPORT_COUNTRIES: OperationCountry[] = ['VIETNAM', 'SRILANKA', 'SINGAPORE', 'MALAYSIA', 'SINGAPORE_MALAYSIA']

export interface ArrivalReportRun {
  at: string
  trigger: 'schedule' | 'manual' | 'test'
  by: string | null
  status: 'ok' | 'skipped' | 'error'
  note: string | null
  bookings: number
  changed: number
  changes: number
  recipients: number
}

export interface ArrivalReportSettings {
  enabled: boolean
  /** Local send time. */
  hour: number
  minute: number
  timezone: string
  to: string[]
  cc: string[]
  /** Files arriving from today up to today + N days. */
  arrivalDays: number
  /** Changes made in the last N hours (24 = since yesterday's report). */
  lookbackHours: number
  /** Empty = every country. */
  countries: OperationCountry[]
  /** Copy the file handler of every file Apple System updated (when their email is known). */
  ccFileHandlersOnAppleUpdates: boolean
  /** Also list the arriving files nobody touched. */
  showQuietFiles: boolean
  /** Hide automatic housekeeping (agenda auto-generate, flight-time fill, agenda release). */
  hideRoutineAutomation: boolean
  lastRunKey: string | null
  lastRunAt: string | null
  lastStatus: string | null
  lastError: string | null
  history: ArrivalReportRun[]
}

export const DEFAULT_ARRIVAL_REPORT: ArrivalReportSettings = {
  enabled: false,
  hour: 6,
  minute: 0,
  timezone: 'Asia/Colombo',
  // QA #41: Arusha, Sikkandar and Boss. The Boss's address is added in Settings.
  to: ['fathima.arusha@aahaas.com', 'sikkandar.shah@aahaas.com'],
  cc: [],
  arrivalDays: 7,
  lookbackHours: 24,
  countries: [],
  ccFileHandlersOnAppleUpdates: false,
  showQuietFiles: true,
  hideRoutineAutomation: true,
  lastRunKey: null,
  lastRunAt: null,
  lastStatus: null,
  lastError: null,
  history: [],
}

const clamp = (n: unknown, lo: number, hi: number, fb: number) => {
  const v = Number(n)
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.trunc(v))) : fb
}

function validTz(tz: unknown): string {
  const s = String(tz ?? '').trim()
  if (!s) return DEFAULT_ARRIVAL_REPORT.timezone
  try { new Intl.DateTimeFormat('en-GB', { timeZone: s }); return s } catch { return DEFAULT_ARRIVAL_REPORT.timezone }
}

/** Normalises anything (stored JSON or a request body) into valid settings. */
export function cleanArrivalReportSettings(raw: Partial<ArrivalReportSettings> | null | undefined, base = DEFAULT_ARRIVAL_REPORT): ArrivalReportSettings {
  const r = (raw ?? {}) as Partial<ArrivalReportSettings>
  const countries = (Array.isArray(r.countries) ? r.countries : base.countries)
    .filter((c): c is OperationCountry => REPORT_COUNTRIES.includes(c as OperationCountry))
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    hour: clamp(r.hour, 0, 23, base.hour),
    minute: clamp(r.minute, 0, 59, base.minute),
    timezone: validTz(r.timezone ?? base.timezone),
    to: r.to !== undefined ? normalizeEmails(r.to).slice(0, 30) : base.to,
    cc: r.cc !== undefined ? normalizeEmails(r.cc).slice(0, 30) : base.cc,
    arrivalDays: clamp(r.arrivalDays, 0, 30, base.arrivalDays),
    lookbackHours: clamp(r.lookbackHours, 1, 24 * 7, base.lookbackHours),
    countries: Array.from(new Set(countries)),
    ccFileHandlersOnAppleUpdates: typeof r.ccFileHandlersOnAppleUpdates === 'boolean' ? r.ccFileHandlersOnAppleUpdates : base.ccFileHandlersOnAppleUpdates,
    showQuietFiles: typeof r.showQuietFiles === 'boolean' ? r.showQuietFiles : base.showQuietFiles,
    hideRoutineAutomation: typeof r.hideRoutineAutomation === 'boolean' ? r.hideRoutineAutomation : base.hideRoutineAutomation,
    lastRunKey: r.lastRunKey !== undefined ? (r.lastRunKey ?? null) : base.lastRunKey,
    lastRunAt: r.lastRunAt !== undefined ? (r.lastRunAt ?? null) : base.lastRunAt,
    lastStatus: r.lastStatus !== undefined ? (r.lastStatus ?? null) : base.lastStatus,
    lastError: r.lastError !== undefined ? (r.lastError ?? null) : base.lastError,
    history: Array.isArray(r.history) ? r.history.slice(0, 20) : base.history,
  }
}

export async function getArrivalReportSettings(): Promise<ArrivalReportSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: ARRIVAL_REPORT_KEY } }).catch(() => null)
  if (!row?.value) return { ...DEFAULT_ARRIVAL_REPORT }
  try {
    return cleanArrivalReportSettings(JSON.parse(row.value))
  } catch {
    return { ...DEFAULT_ARRIVAL_REPORT }
  }
}

async function write(s: ArrivalReportSettings): Promise<void> {
  const value = JSON.stringify(s)
  await prisma.systemSetting.upsert({
    where: { key: ARRIVAL_REPORT_KEY },
    create: { key: ARRIVAL_REPORT_KEY, value },
    update: { value },
  })
}

/**
 * Read → change → write, retried when another worker wrote in between (the
 * in-process tick and the HTTP cron can both run). `fn` returning null means
 * "nothing to change" and is reported as false.
 */
export async function mutateArrivalReportSettings(fn: (s: ArrivalReportSettings) => ArrivalReportSettings | null): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await prisma.systemSetting.findUnique({ where: { key: ARRIVAL_REPORT_KEY } })
    let cur: ArrivalReportSettings
    try { cur = row?.value ? cleanArrivalReportSettings(JSON.parse(row.value)) : { ...DEFAULT_ARRIVAL_REPORT } } catch { cur = { ...DEFAULT_ARRIVAL_REPORT } }
    const next = fn(cur)
    if (!next) return false
    const value = JSON.stringify(cleanArrivalReportSettings(next))
    if (!row) {
      try {
        await prisma.systemSetting.create({ data: { key: ARRIVAL_REPORT_KEY, value } })
        return true
      } catch { continue } // someone created it first — re-read
    }
    // Compare-and-swap on the exact previous text.
    const r = await prisma.systemSetting.updateMany({ where: { key: ARRIVAL_REPORT_KEY, value: row.value }, data: { value } })
    if (r.count === 1) return true
  }
  return false
}

/** Settings page save: keeps the run state, replaces everything else. */
export async function saveArrivalReportSettings(input: Partial<ArrivalReportSettings>): Promise<ArrivalReportSettings> {
  const cur = await getArrivalReportSettings()
  const next = cleanArrivalReportSettings({
    ...input,
    lastRunKey: cur.lastRunKey, lastRunAt: cur.lastRunAt, lastStatus: cur.lastStatus, lastError: cur.lastError, history: cur.history,
  }, cur)
  await write(next)
  return next
}
