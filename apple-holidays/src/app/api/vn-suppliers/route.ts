/**
 * VN Suppliers directory.
 *   GET  ?kind=HOTEL&q=&inactive=1        list (+ usage stats) and the last sheet sync
 *   POST { ...supplier }                  add a supplier (MANUAL)
 *   PATCH { id, ...fields }               edit / switch on-off (sheet rows: on-off + notes only —
 *                                         the workbook is their source and the next sync overwrites)
 * Suppliers are never deleted here — switch them off.
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { isMissingTable } from '@/lib/vn-services/server'
import { cleanSupplierInput, getSyncMeta, listSuppliers, toSupplier } from '@/lib/vn-services/suppliers'
import { isServiceKind } from '@/lib/vn-services/shared'

export const dynamic = 'force-dynamic'

const NOT_INSTALLED = 'The VN Suppliers tables are not set up on this database yet — run prisma/sql/apply-vn-agenda-services.sh'

export async function GET(req: NextRequest) {
  const g = await vnDeskGuard('agenda:read')
  if ('error' in g) return g.error
  const sp = req.nextUrl.searchParams
  const kind = sp.get('kind')
  try {
    const [suppliers, sync] = await Promise.all([
      listSuppliers({ kind: isServiceKind(kind) ? kind : null, q: sp.get('q') ?? '', includeInactive: sp.get('inactive') === '1', withStats: true }),
      getSyncMeta(),
    ])
    return buildApiSuccess({ installed: true, suppliers, sync, canEdit: g.canEdit, isAdmin: g.isAdmin })
  } catch (err) {
    if (isMissingTable(err)) return buildApiSuccess({ installed: false, suppliers: [], sync: null, canEdit: g.canEdit, isAdmin: g.isAdmin })
    console.error('[vn-suppliers GET] failed:', err)
    return buildApiError('Could not load suppliers', 500)
  }
}

export async function POST(req: NextRequest) {
  const g = await vnDeskGuard('agenda:edit')
  if ('error' in g) return g.error
  const parsed = cleanSupplierInput(await req.json().catch(() => ({})))
  if (!parsed.ok) return buildApiError(parsed.error)
  try {
    const dupe = await prisma.vnSupplier.findFirst({ where: { kind: parsed.value.kind, name: parsed.value.name } })
    if (dupe) return buildApiError(`${parsed.value.name} is already in the directory${dupe.isActive ? '' : ' (switched off — switch it on instead)'}`, 409)
    const row = await prisma.vnSupplier.create({
      data: { ...parsed.value, source: 'MANUAL', createdById: g.actor.id ?? null, createdByName: g.actor.name ?? null, updatedByName: g.actor.name ?? null },
    })
    return buildApiSuccess(toSupplier(row), 'Supplier added')
  } catch (err) {
    if (isMissingTable(err)) return buildApiError(NOT_INSTALLED, 503)
    console.error('[vn-suppliers POST] failed:', err)
    return buildApiError('Could not add the supplier', 500)
  }
}

export async function PATCH(req: NextRequest) {
  const g = await vnDeskGuard('agenda:edit')
  if ('error' in g) return g.error
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const id = String(body.id ?? '').slice(0, 64)
  try {
    const prev = await prisma.vnSupplier.findUnique({ where: { id } })
    if (!prev) return buildApiError('Supplier not found', 404)

    // On / off only, or a sheet row (the workbook owns its details).
    if (prev.source === 'SHEET' || Object.keys(body).every(k => k === 'id' || k === 'isActive' || k === 'notes')) {
      const data: { isActive?: boolean; notes?: string | null; updatedByName: string | null } = { updatedByName: g.actor.name ?? null }
      if (typeof body.isActive === 'boolean') data.isActive = body.isActive
      if ('notes' in body) data.notes = String(body.notes ?? '').trim().slice(0, 4000) || null
      const row = await prisma.vnSupplier.update({ where: { id }, data })
      return buildApiSuccess(toSupplier(row), prev.source === 'SHEET' && Object.keys(body).some(k => !['id', 'isActive', 'notes'].includes(k))
        ? 'Saved on / off and notes — edit the other details in the supplier workbook'
        : 'Saved')
    }

    const parsed = cleanSupplierInput({ ...toSupplier(prev), ...body })
    if (!parsed.ok) return buildApiError(parsed.error)
    const row = await prisma.vnSupplier.update({ where: { id }, data: { ...parsed.value, updatedByName: g.actor.name ?? null } })
    return buildApiSuccess(toSupplier(row), 'Saved')
  } catch (err) {
    if (isMissingTable(err)) return buildApiError(NOT_INSTALLED, 503)
    console.error('[vn-suppliers PATCH] failed:', err)
    return buildApiError('Could not save the supplier', 500)
  }
}
