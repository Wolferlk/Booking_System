/**
 * MC Report automations — persistence.
 *
 * One `system_settings` row per automation, `mc_auto_report:<id>`, holding the
 * JSON document. No new table: the live DB carries drift and is never pushed
 * to, and an automation is a small document read once a minute — the same
 * choice MC Report templates and auto-report schedules made.
 *
 * The send-slot claim is a compare-and-swap on the row's value (`updateMany`
 * WHERE key AND value = what we read). Two workers ticking at the same moment
 * both read the old value, only one UPDATE matches it, and the loser stands
 * down — so the in-process tick and the HTTP cron can both run safely.
 */
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'
import type { UserRole } from '@prisma/client'
import { blankAutomation, sanitizeAutomation, type McAutoReport, type McAutoRunLog } from './types'

export const AUTO_PREFIX = 'mc_auto_report:'
const MAX_AUTOMATIONS = 40
const MAX_HISTORY = 20

export const AUTO_MANAGE_ROLES: UserRole[] = [
  'TE_USER', 'GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'BT_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN',
]
const ADMIN_ROLES: UserRole[] = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export interface AutoActor { id: string; name: string | null; role: UserRole }

export class AutoError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

export function canEditAutomation(a: McAutoReport, actor: AutoActor): boolean {
  return !a.ownerId || a.ownerId === actor.id || ADMIN_ROLES.includes(actor.role)
}

function parse(value: string): McAutoReport | null {
  try {
    const raw = JSON.parse(value) as McAutoReport
    if (!raw?.id) return null
    // Re-sanitise on read so a document saved by an older build gains new defaults.
    const clean = sanitizeAutomation(raw, blankAutomation())
    return {
      ...clean,
      id: raw.id, ownerId: raw.ownerId ?? null, ownerName: raw.ownerName ?? null,
      createdAt: raw.createdAt, updatedAt: raw.updatedAt,
      lastRunKey: raw.lastRunKey ?? null, lastRunAt: raw.lastRunAt ?? null,
      lastStatus: raw.lastStatus ?? null, lastError: raw.lastError ?? null,
      history: Array.isArray(raw.history) ? raw.history.slice(0, MAX_HISTORY) : [],
    }
  } catch {
    return null
  }
}

const keyOf = (id: string) => `${AUTO_PREFIX}${id}`

export async function listAutomations(): Promise<McAutoReport[]> {
  const rows = await prisma.systemSetting.findMany({ where: { key: { startsWith: AUTO_PREFIX } } })
  return rows.map(r => parse(r.value)).filter((a): a is McAutoReport => !!a)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

async function readRaw(id: string): Promise<{ value: string; a: McAutoReport } | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(id) } })
  if (!row) return null
  const a = parse(row.value)
  return a ? { value: row.value, a } : null
}

export async function getAutomation(id: string): Promise<McAutoReport | null> {
  return (await readRaw(id))?.a ?? null
}

async function write(a: McAutoReport) {
  const key = keyOf(a.id)
  const value = JSON.stringify(a)
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

export async function saveAutomation(input: unknown, actor: AutoActor): Promise<McAutoReport> {
  const id = typeof (input as { id?: unknown })?.id === 'string' ? (input as { id: string }).id : ''
  if (id) {
    const existing = await getAutomation(id)
    if (!existing) throw new AutoError('Automation not found', 404)
    if (!canEditAutomation(existing, actor)) throw new AutoError('Only the person who made this automation (or an admin) can change it', 403)
    const next: McAutoReport = { ...sanitizeAutomation(input, existing), updatedAt: new Date().toISOString() }
    await write(next)
    return next
  }
  const count = await prisma.systemSetting.count({ where: { key: { startsWith: AUTO_PREFIX } } })
  if (count >= MAX_AUTOMATIONS) throw new AutoError(`There are already ${MAX_AUTOMATIONS} automations — delete one first`)
  const now = new Date().toISOString()
  const next: McAutoReport = {
    ...sanitizeAutomation(input),
    id: randomUUID(), ownerId: actor.id, ownerName: actor.name,
    createdAt: now, updatedAt: now,
    lastRunKey: null, lastRunAt: null, lastStatus: null, lastError: null, history: [],
  }
  await write(next)
  return next
}

export async function deleteAutomation(id: string, actor: AutoActor): Promise<void> {
  const existing = await getAutomation(id)
  if (!existing) throw new AutoError('Automation not found', 404)
  if (!canEditAutomation(existing, actor)) throw new AutoError('Only the person who made this automation (or an admin) can delete it', 403)
  // Exact key — one row.
  await prisma.systemSetting.delete({ where: { key: keyOf(id) } })
}

/**
 * Change run-state fields with a compare-and-swap, retrying on a lost race.
 * `fn` returns null to abandon (e.g. the slot is already claimed).
 */
async function casUpdate(id: string, fn: (a: McAutoReport) => McAutoReport | null): Promise<McAutoReport | null> {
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

/** Claim today's send before building anything. False = someone else has it. */
export async function claimSlot(id: string, runKey: string): Promise<boolean> {
  const r = await casUpdate(id, a => (a.lastRunKey === runKey ? null : { ...a, lastRunKey: runKey, lastRunAt: new Date().toISOString() }))
  return !!r
}

/** Undo a claim when the run could not start — the next tick retries. */
export async function releaseSlot(id: string, runKey: string): Promise<void> {
  await casUpdate(id, a => (a.lastRunKey === runKey ? { ...a, lastRunKey: null } : null))
}

export async function recordRun(id: string, log: McAutoRunLog, error: string | null): Promise<void> {
  await casUpdate(id, a => ({
    ...a,
    lastRunAt: log.at,
    lastStatus: log.status,
    lastError: error,
    history: [log, ...(a.history ?? [])].slice(0, MAX_HISTORY),
  }))
}
