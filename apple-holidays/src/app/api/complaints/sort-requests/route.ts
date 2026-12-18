/**
 * POST /api/complaints/sort-requests   { apply?: boolean, ids?: string[] }
 *
 * WhatsApp items filed as COMPLAINTS before guest requests had their own section
 * (2026-12-18): the AI re-reads the unresolved ones and says which are only
 * requests ("send the driver number", "flight delayed, move my pickup").
 *
 *   apply false (default) → preview only, nothing changes: { candidates, checked }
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

const MAX_CHECK = 600

export async function POST(req: NextRequest) {
  const viewer = await complaintViewer()
  if (viewer instanceof Response) return viewer
  if (!viewer.canManage) return buildApiError('Only complaint managers can sort items', 403)
  if (!(await hasKindColumn())) return buildApiError('Guest requests are not set up on this database yet', 409)
  const body = (await req.json().catch(() => null)) as { apply?: boolean; ids?: unknown } | null

  try {
    if (body?.apply) {
      const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_CHECK) : []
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

    const rows = await prisma.$queryRaw<{ id: string; title: string; details: string | null; quote: string | null; bookingRef: string | null; raisedAt: Date; status: string }[]>`
      SELECT id, title, details, quote, bookingRef, raisedAt, status FROM ops_complaints
       WHERE source = 'WHATSAPP' AND kind = 'complaint' AND status <> 'RESOLVED'
         AND title NOT LIKE ${`${NOT_ALLOWED_TITLE_PREFIX}%`}
       ORDER BY raisedAt DESC LIMIT ${MAX_CHECK}`
    const verdicts = await classifyFiledKinds(rows)
    const candidates = rows
      .filter(r => verdicts.get(r.id) === 'request')
      .map(r => ({ id: r.id, title: r.title, quote: r.quote, bookingRef: r.bookingRef, raisedAt: new Date(r.raisedAt).toISOString(), status: r.status }))
    return buildApiSuccess({ checked: rows.length, candidates })
  } catch (err) {
    return complaintError(err, 'sort-requests')
  }
}
