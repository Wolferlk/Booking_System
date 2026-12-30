/**
 * POST /api/complaints/sort-requests   { apply?: boolean, ids?: string[], cursor?: { at, id } }
 *
 * WhatsApp items filed as COMPLAINTS before guest requests had their own section
 * (2026-12-18): the AI re-reads the unresolved ones and says which are only
 * requests ("send the driver number", "flight delayed, move my pickup").
 *
 *   apply false (default) → preview only, nothing changes: { candidates, checked,
 *                           total, next }. One batch per call; send `next` back as
 *                           `cursor` until it is null, so every item is read.
 *   apply true + ids      → moves exactly those ids (still WhatsApp complaints)
 *                           to Guest requests, one 'kind' event each.
 *
 * Managers only. Needs the kind column (prisma/sql/2026-12-18-ops-complaints-kind.sql).
 */
import { NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { complaintError, complaintViewer } from '@/lib/complaints/session'
import { addEvent, hasKindColumn, NOT_ALLOWED_TITLE_PREFIX } from '@/lib/complaints/store'
import { classifyFiledKinds } from '@/lib/complaints/ingest'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/** Read by the AI per call (4 prompts of 25). */
const CHECK_BATCH = 100
const MAX_MOVE = 200

export async function POST(req: NextRequest) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only complaint managers can sort items', 403)
  if (!(await hasKindColumn())) return buildApiError('Guest requests are not set up on this database yet', 409)
  const body = (await req.json().catch(() => null)) as { apply?: boolean; ids?: unknown; cursor?: { at?: unknown; id?: unknown } | null } | null

  try {
    if (body?.apply) {
      const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_MOVE) : []
      if (!ids.length) return buildApiError('Nothing picked to move')
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM ops_complaints
         WHERE id IN (${Prisma.join(ids)}) AND source = 'WHATSAPP' AND kind = 'complaint'`
      const move = rows.map(r => r.id)
      if (!move.length) return buildApiSuccess({ moved: 0 })
      const now = new Date()
      const moved = await prisma.$executeRaw`
        UPDATE ops_complaints SET kind = 'request', updatedAt = ${now}
         WHERE id IN (${Prisma.join(move)}) AND source = 'WHATSAPP' AND kind = 'complaint'`
      for (const id of move) {
        await addEvent(id, 'kind', viewer.id, viewer.name, 'Sorted: a guest request, not a complaint (AI re-check)', { from: 'complaint', to: 'request' })
      }
      return buildApiSuccess({ moved: Number(moved) })
    }

    const at = typeof body?.cursor?.at === 'string' ? new Date(body.cursor.at) : null
    const afterId = typeof body?.cursor?.id === 'string' ? body.cursor.id : null
    const after = at && !Number.isNaN(at.getTime()) && afterId
      ? Prisma.sql`AND (raisedAt < ${at} OR (raisedAt = ${at} AND id < ${afterId}))`
      : Prisma.empty
    const notAllowed = `${NOT_ALLOWED_TITLE_PREFIX}%`
    const [count] = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM ops_complaints
       WHERE source = 'WHATSAPP' AND kind = 'complaint' AND status <> 'RESOLVED' AND title NOT LIKE ${notAllowed}`
    const rows = await prisma.$queryRaw<{ id: string; title: string; details: string | null; quote: string | null; bookingRef: string | null; raisedAt: Date; status: string }[]>`
      SELECT id, title, details, quote, bookingRef, raisedAt, status FROM ops_complaints
       WHERE source = 'WHATSAPP' AND kind = 'complaint' AND status <> 'RESOLVED'
         AND title NOT LIKE ${notAllowed} ${after}
       ORDER BY raisedAt DESC, id DESC LIMIT ${CHECK_BATCH}`
    const verdicts = await classifyFiledKinds(rows)
    const candidates = rows
      // 'request' or null (neither): not a complaint. No verdict at all → left where it is.
      .filter(r => verdicts.has(r.id) && verdicts.get(r.id) !== 'complaint')
      .map(r => ({ id: r.id, title: r.title, quote: r.quote, bookingRef: r.bookingRef, raisedAt: new Date(r.raisedAt).toISOString(), status: r.status }))
    const last = rows.length === CHECK_BATCH ? rows[rows.length - 1] : null
    return buildApiSuccess({
      checked: rows.length,
      total: Number(count?.n ?? 0),
      candidates,
      next: last ? { at: new Date(last.raisedAt).toISOString(), id: last.id } : null,
    })
  } catch (err) {
    return complaintError(err, 'sort-requests')
  }
}
