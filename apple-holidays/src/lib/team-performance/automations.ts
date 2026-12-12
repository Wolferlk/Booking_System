/**
 * Team Performance automations — scheduled team briefs and personal report cards.
 *
 * One `system_settings` row per automation, `team_perf_auto:<id>` (no table).
 * The once-per-slot claim is a compare-and-swap on the row value, so the
 * in-process minute tick and the HTTP cron can both run without double sends.
 * Nothing is sent unless an automation exists AND is switched on.
 */
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import { AUTO_WINDOWS, type AutoWindow } from './window'
import { DEFAULT_TZ } from './settings'

export const AUTO_PREFIX = 'team_perf_auto:'
const MAX_AUTOMATIONS = 60
const MAX_HISTORY = 25

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly'

export interface RunLog {
  at: string
  trigger: 'schedule' | 'manual' | 'test'
  by: string | null
  status: 'ok' | 'error' | 'skipped'
  window: string
  emails: number
  people: number
  note: string | null
}

export interface TeamPerfAutomation {
  id: string
  name: string
  emoji: string
  enabled: boolean
  /** team = one brief for the whole team; individual = one report card per person. */
  audience: 'team' | 'individual'
  window: AutoWindow
  schedule: {
    frequency: Frequency
    /** daily: which weekdays (0 = Sun). */
    days: number[]
    /** weekly: weekday it goes out. */
    weekday: number
    /** monthly / yearly: day of month (clamped to the month's length). */
    monthDay: number
    /** yearly: month 1–12. */
    month: number
    hour: number
    minute: number
    timezone: string
  }
  country: string
  /** Person keys (OPS user ids). team: empty = everyone; individual: who gets a card (empty = everyone active). */
  people: string[]
  email: { to: string[]; cc: string[]; bcc: string[] }
  /** individual: send each card to that person's own OPS email too. */
  sendToPerson: boolean
  content: { details: boolean; attachExcel: boolean; top: number; skipIfEmpty: boolean; title: string }
  ownerId: string | null
  ownerName: string | null
  createdAt: string
  updatedAt: string
  lastRunKey: string | null
  lastRunAt: string | null
  lastStatus: RunLog['status'] | null
  lastError: string | null
  history: RunLog[]
}

export class AutoError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/
const emails = (v: unknown): string[] =>
  Array.from(new Set((Array.isArray(v) ? v : []).map(x => String(x).trim().toLowerCase()).filter(x => EMAIL.test(x)))).slice(0, 40)
const int = (v: unknown, lo: number, hi: number, d: number) => {
  const x = Math.round(Number(v))
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d
}
const validTz = (tz: unknown, d: string) => {
  if (typeof tz !== 'string' || !tz) return d
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return tz } catch { return d }
}

export function defaultWindowFor(f: Frequency): AutoWindow {
  return f === 'weekly' ? 'last_week' : f === 'monthly' ? 'last_month' : f === 'yearly' ? 'last_year' : 'yesterday'
}

export function blankAutomation(): Omit<TeamPerfAutomation, 'id' | 'ownerId' | 'ownerName' | 'createdAt' | 'updatedAt' | 'lastRunKey' | 'lastRunAt' | 'lastStatus' | 'lastError' | 'history'> {
  return {
    name: 'Daily team performance',
    emoji: '🏆',
    enabled: false,
    audience: 'team',
    window: 'yesterday',
    schedule: { frequency: 'daily', days: [1, 2, 3, 4, 5, 6], weekday: 1, monthDay: 1, month: 1, hour: 8, minute: 0, timezone: DEFAULT_TZ },
    country: 'ALL',
    people: [],
    email: { to: [], cc: [], bcc: [] },
    sendToPerson: true,
    content: { details: true, attachExcel: true, top: 40, skipIfEmpty: true, title: '' },
  }
}

export function sanitizeAutomation(raw: unknown, base = blankAutomation()) {
  const r = (raw ?? {}) as Partial<TeamPerfAutomation>
  const sch = (r.schedule ?? {}) as Partial<TeamPerfAutomation['schedule']>
  const em = (r.email ?? {}) as Partial<TeamPerfAutomation['email']>
  const ct = (r.content ?? {}) as Partial<TeamPerfAutomation['content']>
  const freq: Frequency = (['daily', 'weekly', 'monthly', 'yearly'] as const).includes(sch.frequency as Frequency) ? sch.frequency as Frequency : base.schedule.frequency
  const days = Array.isArray(sch.days) ? Array.from(new Set(sch.days.map(Number).filter(d => d >= 0 && d <= 6))).sort() : base.schedule.days
  return {
    name: String(r.name ?? base.name).trim().slice(0, 80) || base.name,
    emoji: String(r.emoji ?? base.emoji).slice(0, 8) || base.emoji,
    enabled: typeof r.enabled === 'boolean' ? r.enabled : base.enabled,
    audience: r.audience === 'individual' ? 'individual' as const : r.audience === 'team' ? 'team' as const : base.audience,
    window: AUTO_WINDOWS.some(w => w.id === r.window) ? r.window as AutoWindow : base.window,
    schedule: {
      frequency: freq,
      days: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
      weekday: int(sch.weekday, 0, 6, base.schedule.weekday),
      monthDay: int(sch.monthDay, 1, 31, base.schedule.monthDay),
      month: int(sch.month, 1, 12, base.schedule.month),
      hour: int(sch.hour, 0, 23, base.schedule.hour),
      minute: int(sch.minute, 0, 59, base.schedule.minute),
      timezone: validTz(sch.timezone, base.schedule.timezone),
    },
    country: typeof r.country === 'string' && /^[A-Z_]{2,24}$/.test(r.country) ? r.country : base.country,
    people: Array.isArray(r.people) ? Array.from(new Set(r.people.map(String).filter(Boolean))).slice(0, 200) : base.people,
    email: {
      to: em.to !== undefined ? emails(em.to) : base.email.to,
      cc: em.cc !== undefined ? emails(em.cc) : base.email.cc,
      bcc: em.bcc !== undefined ? emails(em.bcc) : base.email.bcc,
    },
    sendToPerson: typeof r.sendToPerson === 'boolean' ? r.sendToPerson : base.sendToPerson,
    content: {
      details: typeof ct.details === 'boolean' ? ct.details : base.content.details,
      attachExcel: typeof ct.attachExcel === 'boolean' ? ct.attachExcel : base.content.attachExcel,
      top: int(ct.top, 3, 200, base.content.top),
      skipIfEmpty: typeof ct.skipIfEmpty === 'boolean' ? ct.skipIfEmpty : base.content.skipIfEmpty,
      title: String(ct.title ?? base.content.title).slice(0, 80),
    },
  }
}

function parse(value: string): TeamPerfAutomation | null {
  try {
    const raw = JSON.parse(value) as TeamPerfAutomation
    if (!raw?.id) return null
    return {
      ...sanitizeAutomation(raw),
      id: raw.id, ownerId: raw.ownerId ?? null, ownerName: raw.ownerName ?? null,
      createdAt: raw.createdAt, updatedAt: raw.updatedAt,
      lastRunKey: raw.lastRunKey ?? null, lastRunAt: raw.lastRunAt ?? null,
      lastStatus: raw.lastStatus ?? null, lastError: raw.lastError ?? null,
      history: Array.isArray(raw.history) ? raw.history.slice(0, MAX_HISTORY) : [],
    }
  } catch { return null }
}

const keyOf = (id: string) => `${AUTO_PREFIX}${id}`

export async function listAutomations(): Promise<TeamPerfAutomation[]> {
  const rows = await prisma.systemSetting.findMany({ where: { key: { startsWith: AUTO_PREFIX } } })
  return rows.map(r => parse(r.value)).filter((a): a is TeamPerfAutomation => !!a)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

async function readRaw(id: string): Promise<{ value: string; a: TeamPerfAutomation } | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(id) } })
  if (!row) return null
  const a = parse(row.value)
  return a ? { value: row.value, a } : null
}

export async function getAutomation(id: string) {
  return (await readRaw(id))?.a ?? null
}

async function write(a: TeamPerfAutomation) {
  const key = keyOf(a.id)
  const value = JSON.stringify(a)
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

export async function saveAutomation(input: unknown, actor: { id: string; name: string | null }): Promise<TeamPerfAutomation> {
  const id = typeof (input as { id?: unknown })?.id === 'string' ? (input as { id: string }).id : ''
  if (id) {
    const existing = await getAutomation(id)
    if (!existing) throw new AutoError('Automation not found', 404)
    const next: TeamPerfAutomation = { ...existing, ...sanitizeAutomation(input, existing), updatedAt: new Date().toISOString() }
    await write(next)
    return next
  }
  const count = await prisma.systemSetting.count({ where: { key: { startsWith: AUTO_PREFIX } } })
  if (count >= MAX_AUTOMATIONS) throw new AutoError(`There are already ${MAX_AUTOMATIONS} automations — delete one first`)
  const now = new Date().toISOString()
  const next: TeamPerfAutomation = {
    ...sanitizeAutomation(input),
    id: randomUUID(), ownerId: actor.id, ownerName: actor.name,
    createdAt: now, updatedAt: now,
    lastRunKey: null, lastRunAt: null, lastStatus: null, lastError: null, history: [],
  }
  await write(next)
  return next
}

export async function deleteAutomation(id: string): Promise<void> {
  const existing = await getAutomation(id)
  if (!existing) throw new AutoError('Automation not found', 404)
  // Exact primary key — one row.
  await prisma.systemSetting.delete({ where: { key: keyOf(id) } })
}

async function casUpdate(id: string, fn: (a: TeamPerfAutomation) => TeamPerfAutomation | null): Promise<TeamPerfAutomation | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await readRaw(id)
    if (!cur) return null
    const next = fn(cur.a)
    if (!next) return null
    const res = await prisma.systemSetting.updateMany({
      where: { key: keyOf(id), value: cur.value },
      data: { value: JSON.stringify(next) },
    })
    if (res.count === 1) return next
  }
  return null
}

export async function claimSlot(id: string, runKey: string): Promise<boolean> {
  return !!(await casUpdate(id, a => (a.lastRunKey === runKey ? null : { ...a, lastRunKey: runKey, lastRunAt: new Date().toISOString() })))
}

export async function recordRun(id: string, log: RunLog): Promise<void> {
  await casUpdate(id, a => ({
    ...a,
    lastRunAt: log.at,
    lastStatus: log.status,
    lastError: log.status === 'error' ? log.note : null,
    history: [log, ...(a.history ?? [])].slice(0, MAX_HISTORY),
  }))
}
