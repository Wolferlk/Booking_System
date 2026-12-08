/**
 * POST — read the supplier workbook (SharePoint) into the directory now.
 * Reads the workbook only; never writes to it.
 */
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { syncSuppliersFromSheet } from '@/lib/vn-services/suppliers'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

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
