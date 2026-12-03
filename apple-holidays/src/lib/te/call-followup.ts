/**
 * AI Call Bot → Calls Overview — acknowledge / resolve a Bad AI call.
 *
 * A Bad verdict means a guest is unhappy *right now*. The board used to show it
 * and stop there; nothing recorded that somebody had seen it or fixed it. Each
 * answered call record (callKey = `<kind>:<id>`, the board's result uid) can now
 * carry one follow-up row in `te_call_followups`:
 *
 *   (no row) open  →  ACKNOWLEDGED  →  RESOLVED   (reopen → ACKNOWLEDGED)
 *
 * The complaints raised on the same call (`tbl_te_important_alerts`) are owned
 * by the call server, so they are moved through the call server's own
 * `PATCH alerts/:id` endpoint (same one the Alerts tab and the bell use) —
 * never written directly. That sync is best-effort: if the call server is down
 * the follow-up is still saved and the caller is told which alerts were missed.
 *
 * Raw SQL on purpose: the table is created by
 * prisma/sql/2026-12-02-te-call-followups.sql and this must keep working (and
 * the board must keep loading) on a server whose Prisma client was generated
 * before the model existed, or before the SQL was applied.
 */
import { Prisma } from '@prisma/client'
import { randomUUID } from 'crypto'
import { prisma } from '@/lib/prisma'

export type FollowUpStatus = 'ACKNOWLEDGED' | 'RESOLVED'
export type FollowUpAction = 'ack' | 'resolve' | 'reopen'

export interface CallFollowUp {
  callKey: string
  status: FollowUpStatus
  ackNote: string | null
  acknowledgedByName: string | null
  acknowledgedAt: string | null
  resolutionNote: string | null
  resolvedByName: string | null
  resolvedAt: string | null
}

export const FOLLOW_UP_NOT_INSTALLED =
  'Acknowledge / resolve is not set up on this database yet — run prisma/sql/apply-te-call-followups.sh.'

const CALL_KEY_RE = /^(on_tour|reconfirm|post_tour):(\d+)$/

export function parseCallKey(key: string): { kind: 'on_tour' | 'reconfirm' | 'post_tour'; id: bigint } | null {
  const m = CALL_KEY_RE.exec(key ?? '')
  return m ? { kind: m[1] as 'on_tour' | 'reconfirm' | 'post_tour', id: BigInt(m[2]) } : null
}

export function isMissingTable(err: unknown): boolean {
  const e = err as { code?: string; message?: string; meta?: { code?: string } }
  return e?.code === 'P2021' || e?.meta?.code === '1146' || /te_call_followups.*(doesn'?t exist|does not exist)|1146/i.test(e?.message ?? '')
}

interface Row {
  callKey: string
  status: string
  ackNote: string | null
  acknowledgedByName: string | null
  acknowledgedAt: Date | null
  resolutionNote: string | null
  resolvedByName: string | null
  resolvedAt: Date | null
  alertIds: unknown
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)
const toPublic = (r: Row): CallFollowUp => ({
  callKey: r.callKey,
  status: r.status === 'RESOLVED' ? 'RESOLVED' : 'ACKNOWLEDGED',
  ackNote: r.ackNote,
  acknowledgedByName: r.acknowledgedByName,
  acknowledgedAt: iso(r.acknowledgedAt),
  resolutionNote: r.resolutionNote,
  resolvedByName: r.resolvedByName,
  resolvedAt: iso(r.resolvedAt),
})

/** Follow-ups for the given call keys. `ready: false` = table not created yet. */
export async function loadFollowUps(callKeys: string[]): Promise<{ ready: boolean; map: Map<string, CallFollowUp> }> {
  const map = new Map<string, CallFollowUp>()
  const keys = Array.from(new Set(callKeys.filter(k => CALL_KEY_RE.test(k))))
  try {
    for (let i = 0; i < keys.length; i += 1000) {
      const chunk = keys.slice(i, i + 1000)
      const rows = await prisma.$queryRaw<Row[]>`
        SELECT callKey, status, ackNote, acknowledgedByName, acknowledgedAt,
               resolutionNote, resolvedByName, resolvedAt, alertIds
          FROM te_call_followups
         WHERE callKey IN (${Prisma.join(chunk)})`
      for (const r of rows) map.set(r.callKey, toPublic(r))
    }
    // An empty key list never touches the table — probe so `ready` is honest.
    if (!keys.length) await prisma.$queryRaw`SELECT 1 FROM te_call_followups LIMIT 1`
    return { ready: true, map }
  } catch (err) {
    if (isMissingTable(err)) return { ready: false, map }
    throw err
  }
}

async function loadRow(callKey: string): Promise<Row | null> {
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT callKey, status, ackNote, acknowledgedByName, acknowledgedAt,
           resolutionNote, resolvedByName, resolvedAt, alertIds
      FROM te_call_followups WHERE callKey = ${callKey} LIMIT 1`
  return rows[0] ?? null
}

// ── Call-server alert sync ───────────────────────────────────────────────────
const TE_BASE = (process.env.TE_BASE_URL ?? 'https://travel-parser-live.aahaas.com/v1/traveller-experience').replace(/\/$/, '')
const TE_SECRET = process.env.TE_WEBHOOK_SECRET ?? ''

async function patchAlert(id: number, body: Record<string, unknown>): Promise<boolean> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (TE_SECRET) headers['x-te-secret'] = TE_SECRET
    const res = await fetch(`${TE_BASE}/alerts/${id}`, {
      method: 'PATCH', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
    })
    return res.ok
  } catch { return false }
}

/** Same call-server alert PATCH, for the Complaints hub (never a direct DB write). */
export function patchTeAlert(id: number, body: Record<string, unknown>): Promise<boolean> {
  return patchAlert(id, body)
}

/** The alerts that belong to one answered call (same matching rule as the board). */
async function alertsForCall(scheduleId: bigint | null, conversationId: string | null) {
  if (scheduleId != null) {
    return prisma.tbl_te_important_alerts.findMany({ where: { schedule_id: scheduleId }, select: { id: true, status: true } })
  }
  if (conversationId) {
    return prisma.tbl_te_important_alerts.findMany({ where: { schedule_id: null, conversation_id: conversationId }, select: { id: true, status: true } })
  }
  return []
}

export interface ApplyInput {
  callKey: string
  action: FollowUpAction
  note: string | null
  verdict: string | null
  bookingRef: string
  scheduleId: bigint | null
  conversationId: string | null
  user: { id: string | null; name: string | null }
}

export interface ApplyResult {
  followUp: CallFollowUp | null
  alertsUpdated: number
  alertsFailed: number
}

export async function applyFollowUp(input: ApplyInput): Promise<ApplyResult> {
  const { callKey, action, note, verdict, bookingRef, scheduleId, conversationId, user } = input
  const existing = await loadRow(callKey)
  const now = new Date()

  if (action === 'reopen') {
    if (!existing || existing.status !== 'RESOLVED') return { followUp: existing ? toPublic(existing) : null, alertsUpdated: 0, alertsFailed: 0 }
    await prisma.$executeRaw`
      UPDATE te_call_followups
         SET status = 'ACKNOWLEDGED', resolutionNote = NULL, resolvedById = NULL, resolvedByName = NULL,
             resolvedAt = NULL, alertIds = NULL, updatedAt = ${now}
       WHERE callKey = ${callKey}`
    // Reopen only the alerts this follow-up closed.
    const ids = Array.isArray(existing.alertIds) ? (existing.alertIds as unknown[]).map(Number).filter(Number.isFinite)
      : typeof existing.alertIds === 'string' ? (JSON.parse(existing.alertIds) as unknown[]).map(Number).filter(Number.isFinite) : []
    let ok = 0, failed = 0
    for (const id of ids) (await patchAlert(id, { status: 'ack' })) ? ok++ : failed++
    const row = await loadRow(callKey)
    return { followUp: row ? toPublic(row) : null, alertsUpdated: ok, alertsFailed: failed }
  }

  // Alerts first, so the ids we closed can be stored with the resolution.
  const alerts = await alertsForCall(scheduleId, conversationId)
  const want = action === 'resolve' ? 'resolved' : 'ack'
  const targets = alerts.filter(a => {
    const st = (a.status ?? 'open').toLowerCase()
    return action === 'resolve' ? st !== 'resolved' : st === 'open'
  })
  let ok = 0, failed = 0
  const touched: number[] = []
  for (const a of targets) {
    const body: Record<string, unknown> = { status: want }
    if (action === 'resolve' && note) body.resolution_note = note
    if (await patchAlert(Number(a.id), body)) { ok++; touched.push(Number(a.id)) } else failed++
  }

  if (action === 'ack') {
    if (existing) {
      // Already acknowledged (or resolved) — acknowledging again only updates the note.
      if (note) await prisma.$executeRaw`UPDATE te_call_followups SET ackNote = ${note}, updatedAt = ${now} WHERE callKey = ${callKey}`
    } else {
      await prisma.$executeRaw`
        INSERT INTO te_call_followups
          (id, callKey, bookingRef, scheduleId, verdict, status, ackNote, acknowledgedById, acknowledgedByName, acknowledgedAt, createdAt, updatedAt)
        VALUES
          (${randomUUID()}, ${callKey}, ${bookingRef}, ${scheduleId}, ${verdict}, 'ACKNOWLEDGED', ${note}, ${user.id}, ${user.name}, ${now}, ${now}, ${now})
        ON DUPLICATE KEY UPDATE updatedAt = VALUES(updatedAt)`
    }
  } else {
    const alertJson = JSON.stringify(touched)
    // Resolving without a prior acknowledge counts as both.
    await prisma.$executeRaw`
      INSERT INTO te_call_followups
        (id, callKey, bookingRef, scheduleId, verdict, status,
         acknowledgedById, acknowledgedByName, acknowledgedAt,
         resolutionNote, resolvedById, resolvedByName, resolvedAt, alertIds, createdAt, updatedAt)
      VALUES
        (${randomUUID()}, ${callKey}, ${bookingRef}, ${scheduleId}, ${verdict}, 'RESOLVED',
         ${user.id}, ${user.name}, ${now},
         ${note}, ${user.id}, ${user.name}, ${now}, ${alertJson}, ${now}, ${now})
      ON DUPLICATE KEY UPDATE
        status = 'RESOLVED',
        acknowledgedById   = COALESCE(acknowledgedById, VALUES(acknowledgedById)),
        acknowledgedByName = COALESCE(acknowledgedByName, VALUES(acknowledgedByName)),
        acknowledgedAt     = COALESCE(acknowledgedAt, VALUES(acknowledgedAt)),
        resolutionNote = VALUES(resolutionNote),
        resolvedById   = VALUES(resolvedById),
        resolvedByName = VALUES(resolvedByName),
        resolvedAt     = VALUES(resolvedAt),
        alertIds       = VALUES(alertIds),
        updatedAt      = VALUES(updatedAt)`
  }

  const row = await loadRow(callKey)
  return { followUp: row ? toPublic(row) : null, alertsUpdated: ok, alertsFailed: failed }
}
