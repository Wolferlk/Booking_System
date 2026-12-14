/**
 * Tour Missing Details — storage. No new table, no SQL:
 *
 *   system_settings `missing_details_config`   — the Settings card (one JSON row)
 *   system_settings `missing_details:<REF>`    — one row per booking that was
 *                                                contacted: thread handles, send
 *                                                counts, AI suggestions, timeline
 *
 * Both are written read → change → compare-and-swap, so the in-process tick, the
 * HTTP cron and a desk click landing together never lose each other's change.
 */
import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
import {
  cleanMdConfig, DEFAULT_MD_CONFIG, EMPTY_STATE,
  type MissingDetailsConfig, type OutreachEvent, type OutreachState,
} from './shared'

export const MD_CONFIG_KEY = 'missing_details_config'
export const MD_STATE_PREFIX = 'missing_details:'

const stateKey = (ref: string) => `${MD_STATE_PREFIX}${ref.trim().toUpperCase()}`

// ── Generic CAS on one system_settings row ──────────────────────────────────

async function casRow<T>(
  key: string,
  parse: (raw: string | null) => T,
  fn: (cur: T) => T | null,
): Promise<T | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await prisma.systemSetting.findUnique({ where: { key } })
    const cur = parse(row?.value ?? null)
    const next = fn(cur)
    if (next === null) return null
    const value = JSON.stringify(next)
    if (!row) {
      try {
        await prisma.systemSetting.create({ data: { key, value } })
        return next
      } catch { continue } // created by someone else first — re-read
    }
    const r = await prisma.systemSetting.updateMany({ where: { key, value: row.value }, data: { value } })
    if (r.count === 1) return next
  }
  throw new Error(`Could not save ${key} — it kept changing underneath (try again)`)
}

// ── Settings ─────────────────────────────────────────────────────────────────

function parseConfig(raw: string | null): MissingDetailsConfig {
  if (!raw) return { ...DEFAULT_MD_CONFIG }
  try { return cleanMdConfig(JSON.parse(raw)) } catch { return { ...DEFAULT_MD_CONFIG } }
}

export async function getMdConfig(): Promise<MissingDetailsConfig> {
  const row = await prisma.systemSetting.findUnique({ where: { key: MD_CONFIG_KEY } }).catch(() => null)
  return parseConfig(row?.value ?? null)
}

/** `fn` returning null = nothing to change (reported as false). */
export async function mutateMdConfig(fn: (c: MissingDetailsConfig) => MissingDetailsConfig | null): Promise<boolean> {
  const r = await casRow(MD_CONFIG_KEY, parseConfig, cur => {
    const next = fn(cur)
    return next ? cleanMdConfig(next) : null
  })
  return r !== null
}

/** Settings page save: keeps the run state, replaces everything else. */
export async function saveMdConfig(input: unknown): Promise<MissingDetailsConfig> {
  let saved: MissingDetailsConfig = DEFAULT_MD_CONFIG
  await mutateMdConfig(cur => {
    saved = cleanMdConfig({
      ...(input as object),
      lastRunKey: cur.lastRunKey, lastRunAt: cur.lastRunAt, lastStatus: cur.lastStatus,
      lastError: cur.lastError, lastReplySweepAt: cur.lastReplySweepAt, history: cur.history,
    }, cur)
    return saved
  })
  return saved
}

// ── Per-booking state ────────────────────────────────────────────────────────

function parseState(raw: string | null): OutreachState {
  if (!raw) return { ...EMPTY_STATE }
  try {
    const j = JSON.parse(raw) as Partial<OutreachState>
    return {
      ...EMPTY_STATE, ...j,
      processedReplyIds: Array.isArray(j.processedReplyIds) ? j.processedReplyIds : [],
      suggestions: Array.isArray(j.suggestions) ? j.suggestions : [],
      events: Array.isArray(j.events) ? j.events : [],
      lastMissing: Array.isArray(j.lastMissing) ? j.lastMissing : [],
    }
  } catch { return { ...EMPTY_STATE } }
}

/** Keeps the row bounded: the timeline and the processed-id list are capped. */
function trimState(s: OutreachState): OutreachState {
  return {
    ...s,
    events: s.events.slice(-80),
    processedReplyIds: s.processedReplyIds.slice(-200),
    suggestions: s.suggestions.slice(-30),
  }
}

export async function getOutreachState(ref: string): Promise<OutreachState | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: stateKey(ref) } }).catch(() => null)
  return row?.value ? parseState(row.value) : null
}

export async function getOutreachStates(refs: string[]): Promise<Map<string, OutreachState>> {
  const out = new Map<string, OutreachState>()
  if (!refs.length) return out
  for (let i = 0; i < refs.length; i += 500) {
    const keys = refs.slice(i, i + 500).map(stateKey)
    const rows = await prisma.systemSetting.findMany({ where: { key: { in: keys } } }).catch(() => [])
    for (const r of rows) out.set(r.key.slice(MD_STATE_PREFIX.length), parseState(r.value))
  }
  return out
}

/** Every booking ever contacted (for the reply sweep). */
export async function listOutreachRefs(): Promise<string[]> {
  const rows = await prisma.systemSetting.findMany({
    where: { key: { startsWith: MD_STATE_PREFIX } },
    select: { key: true },
  }).catch(() => [])
  return rows.map(r => r.key.slice(MD_STATE_PREFIX.length))
}

export async function mutateOutreachState(
  ref: string,
  fn: (s: OutreachState) => OutreachState | null,
): Promise<OutreachState | null> {
  return casRow(stateKey(ref), parseState, cur => {
    const next = fn(cur)
    return next ? trimState(next) : null
  })
}

export function event(kind: OutreachEvent['kind'], summary: string, by: string | null = null, ok = true): OutreachEvent {
  return { at: new Date().toISOString(), kind, by, summary: summary.slice(0, 500), ok }
}

export async function addOutreachEvent(ref: string, e: OutreachEvent, patch: Partial<OutreachState> = {}): Promise<void> {
  await mutateOutreachState(ref, s => ({ ...s, ...patch, events: [...s.events, e] })).catch(err =>
    console.warn('[missing-details] could not record event:', err instanceof Error ? err.message : err))
}

// ── Signed, login-free upload link ──────────────────────────────────────────

const SECRET =
  process.env.MISSING_DETAILS_LINK_SECRET ||
  process.env.PORTAL_LINK_SECRET ||
  process.env.NEXTAUTH_SECRET ||
  'apple-holidays-missing-details'

export function missingDetailsToken(ref: string): string {
  return crypto.createHmac('sha256', SECRET).update(`missing-details:${ref.trim().toUpperCase()}`).digest('hex').slice(0, 32)
}

export function verifyMissingDetailsToken(ref: string, token: string | null | undefined): boolean {
  if (!token) return false
  const expected = missingDetailsToken(ref)
  try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token)) } catch { return false }
}

export function appBaseUrl(): string {
  return (process.env.APP_URL ?? process.env.NEXTAUTH_URL ?? 'https://ops.aahaas.com').replace(/\/$/, '')
}

export function missingDetailsUrl(ref: string): string {
  return `${appBaseUrl()}/missing-details/${encodeURIComponent(ref)}?t=${missingDetailsToken(ref)}`
}
