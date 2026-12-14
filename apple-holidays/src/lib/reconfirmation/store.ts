/**
 * Reconfirmation desk — persistence.
 *
 * Everything lives in `system_settings`, one row per booking
 * (`reconfirm_case:<REF>`) plus a settings row and an engine heartbeat. No new
 * table, so nothing has to be applied to the live database before this runs,
 * and nothing here can be dropped by a schema push.
 */
import { prisma } from '@/lib/prisma'
import {
  DEFAULT_SETTINGS, normaliseCallTimes, windowOfCallTimes,
  type CaseEvent, type ReconfirmCase, type ReconfirmSettings,
} from './types'

export const CASE_PREFIX = 'reconfirm_case:'
export const SETTINGS_KEY = 'reconfirm_settings'
export const ENGINE_KEY = 'reconfirm_engine_state'

const MAX_EVENTS = 60

function parse<T>(value: string | null | undefined): T | null {
  if (!value) return null
  try { return JSON.parse(value) as T } catch { return null }
}

// ─── Settings ────────────────────────────────────────────────────────────────

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt
}

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)

export function normaliseSettings(raw: Partial<ReconfirmSettings> | null | undefined): ReconfirmSettings {
  const r = raw ?? {}
  // One try per call time; the call window follows the times. Settings saved
  // before call times existed get the defaults (09:00 / 13:00 / 18:00).
  const callTimes = normaliseCallTimes(r.callTimes)
  const { windowStart, windowEnd } = windowOfCallTimes(callTimes)
  return {
    enabled: r.enabled === true,
    leadDays: clampInt(r.leadDays, 1, 30, DEFAULT_SETTINGS.leadDays),
    maxAttempts: callTimes.length,
    callTimes,
    gapMinutes: clampInt(r.gapMinutes, 15, 24 * 60, DEFAULT_SETTINGS.gapMinutes),
    windowStart,
    windowEnd,
    autoFallback: r.autoFallback !== false,
    fallbackEmail: r.fallbackEmail !== false,
    fallbackWhatsapp: r.fallbackWhatsapp !== false,
    ccEmails: Array.isArray(r.ccEmails)
      ? Array.from(new Set(r.ccEmails.map(e => String(e).trim().toLowerCase()).filter(isEmail))).slice(0, 15)
      : [],
    countries: Array.isArray(r.countries) ? r.countries.map(String).filter(Boolean) : [],
    skipClientConfirmed: r.skipClientConfirmed === true,
    autoBuildAgenda: r.autoBuildAgenda !== false,
    requireConfirmedAgenda: r.requireConfirmedAgenda !== false,
    callConfirmEmail: r.callConfirmEmail !== false,
    waReplyReconfirm: r.waReplyReconfirm === true,
    waReplyWaitHours: clampInt(r.waReplyWaitHours, 1, 48, DEFAULT_SETTINGS.waReplyWaitHours),
    updatedAt: r.updatedAt ?? null,
    updatedBy: r.updatedBy ?? null,
  }
}

export async function getSettings(): Promise<ReconfirmSettings> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTINGS_KEY } }).catch(() => null)
  return normaliseSettings(parse<Partial<ReconfirmSettings>>(row?.value))
}

export async function saveSettings(next: Partial<ReconfirmSettings>, by: string): Promise<ReconfirmSettings> {
  const merged = normaliseSettings({ ...(await getSettings()), ...next, updatedAt: new Date().toISOString(), updatedBy: by })
  const value = JSON.stringify(merged)
  await prisma.systemSetting.upsert({ where: { key: SETTINGS_KEY }, update: { value }, create: { key: SETTINGS_KEY, value } })
  return merged
}

// ─── Cases ───────────────────────────────────────────────────────────────────

export function newCase(ref: string, arrival: string, by: string): ReconfirmCase {
  const now = new Date().toISOString()
  return {
    v: 1, ref, arrival, openedAt: now, openedBy: by,
    stage: 'QUEUED', pausedFrom: null,
    attempts: [], rows: {}, placed: [],
    nextAttemptAt: null, reason: null, fallback: null, done: null,
    events: [{ at: now, by, kind: 'open', text: 'Reconfirmation opened' }],
    updatedAt: now,
  }
}

export async function getCase(ref: string): Promise<ReconfirmCase | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: CASE_PREFIX + ref } })
  return parse<ReconfirmCase>(row?.value)
}

/** Every case, or only the given refs. */
export async function listCases(refs?: string[]): Promise<Map<string, ReconfirmCase>> {
  const where = refs
    ? { key: { in: refs.map(r => CASE_PREFIX + r) } }
    : { key: { startsWith: CASE_PREFIX } }
  const rows = await prisma.systemSetting.findMany({ where })
  const out = new Map<string, ReconfirmCase>()
  for (const r of rows) {
    const c = parse<ReconfirmCase>(r.value)
    if (c?.ref) out.set(c.ref, c)
  }
  return out
}

export function addEvent(c: ReconfirmCase, by: string, kind: CaseEvent['kind'], text: string): void {
  c.events.push({ at: new Date().toISOString(), by, kind, text: text.slice(0, 400) })
  if (c.events.length > MAX_EVENTS) c.events = c.events.slice(-MAX_EVENTS)
}

export async function saveCase(c: ReconfirmCase): Promise<void> {
  c.updatedAt = new Date().toISOString()
  const value = JSON.stringify(c)
  await prisma.systemSetting.upsert({
    where: { key: CASE_PREFIX + c.ref },
    update: { value },
    create: { key: CASE_PREFIX + c.ref, value },
  })
}

// ─── Engine heartbeat ────────────────────────────────────────────────────────

export interface EngineState { lastTickAt: string | null; lastSummary: string | null; lockUntil?: string | null }

export async function getEngineState(): Promise<EngineState> {
  const row = await prisma.systemSetting.findUnique({ where: { key: ENGINE_KEY } }).catch(() => null)
  return parse<EngineState>(row?.value) ?? { lastTickAt: null, lastSummary: null }
}

export async function writeEngineState(s: EngineState): Promise<void> {
  const value = JSON.stringify(s)
  await prisma.systemSetting.upsert({ where: { key: ENGINE_KEY }, update: { value }, create: { key: ENGINE_KEY, value } })
}

// ─── Guest-local time ────────────────────────────────────────────────────────

/** Minutes east of UTC for the country the guest is travelling in. */
export function tzOffsetMin(country: string | null | undefined, ref?: string): number {
  const c = country ?? ''
  if (c === 'VIETNAM' || /^VN/i.test(ref ?? '')) return 7 * 60
  if (c === 'SINGAPORE' || c === 'MALAYSIA' || c === 'SINGAPORE_MALAYSIA' || /^(SG|MY)/i.test(ref ?? '')) return 8 * 60
  return 330 // Sri Lanka and the default
}

/** yyyy-mm-dd in the guest's local time. */
export function localDate(offsetMin: number, at: Date = new Date()): string {
  return new Date(at.getTime() + offsetMin * 60_000).toISOString().slice(0, 10)
}

/** Fractional hour of day in the guest's local time. */
export function localHour(offsetMin: number, at: Date = new Date()): number {
  const d = new Date(at.getTime() + offsetMin * 60_000)
  return d.getUTCHours() + d.getUTCMinutes() / 60
}

/** The UTC instant of `hh:00` on a guest-local yyyy-mm-dd. */
export function localInstant(date: string, hour: number, offsetMin: number): Date {
  return new Date(Date.parse(`${date}T00:00:00Z`) + hour * 3_600_000 - offsetMin * 60_000)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}
