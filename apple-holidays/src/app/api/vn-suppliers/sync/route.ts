/**
 * POST — read the supplier workbook (SharePoint) into the directory now.
 * GET  — preview: what a sync would add, change and switch off, written nowhere.
 * Both read the workbook only; neither ever writes to it.
 */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { previewSuppliersFromSheet, syncSuppliersFromSheet } from '@/lib/vn-services/suppliers'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET() {
  const g = await vnDeskGuard('agenda:edit')
  if ('error' in g) return g.error
  try {
    const preview = await previewSuppliersFromSheet()
    if (!preview.meta.ok) return buildApiError(preview.meta.error ?? 'Could not read the supplier workbook', 502)
    return buildApiSuccess(preview)
  } catch (err) {
    console.error('[vn-suppliers preview] failed:', err)
    return buildApiError('Could not read the supplier workbook', 500)
  }
}

export async function POST() {
  const g = await vnDeskGuard('agenda:edit')
  if ('error' in g) return g.error
  try {
    const meta = await syncSuppliersFromSheet('manual')
    if (!meta.ok) return buildApiError(meta.error ?? 'Sync failed', 502)
    return buildApiSuccess(meta, `Synced — ${meta.added} new, ${meta.updated} updated, ${meta.retired} no longer listed`)
  } catch (err) {
    console.error('[vn-suppliers sync] failed:', err)
    return buildApiError('Could not read the supplier workbook', 500)
  }
}
