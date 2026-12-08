/**
 * VN Suppliers settings.
 *   GET   everyone on the VN desk (the agenda needs `enabled`, the panel the CC + brand)
 *   PUT   admins: on/off, brand logo (Aahaas / Asia Charm), sender, default CC,
 *         guest contact, supplier workbook + daily sync, AI reply reading, decline alerts.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { vnDeskGuard } from '@/lib/vn-services/guard'
import { getVnSettings, saveVnSettings } from '@/lib/vn-services/settings'
import { normaliseSettings, type VnServicesSettings } from '@/lib/vn-services/settings-shared'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await vnDeskGuard('agenda:read')
  if ('error' in g) return g.error
  try {
    return buildApiSuccess({ settings: await getVnSettings(true), isAdmin: g.isAdmin })
  } catch (err) {
    console.error('[vn-suppliers settings GET] failed:', err)
    return buildApiError('Could not load settings', 500)
  }
}

export async function PUT(req: NextRequest) {
  const g = await vnDeskGuard('admin')
  if ('error' in g) return g.error
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return buildApiError('Nothing to save')
  // Only keys the user sent; each cleaned by normaliseSettings.
  const clean = normaliseSettings(body)
  const patch: Partial<VnServicesSettings> = {}
  for (const k of Object.keys(body) as (keyof VnServicesSettings)[]) {
    if (k in clean) (patch as Record<string, unknown>)[k] = clean[k]
  }
  try {
    const saved = await saveVnSettings(patch)
    console.log(`[vn-suppliers] settings changed by ${g.actor.name ?? g.actor.id}: ${Object.keys(patch).join(', ')}`)
    return buildApiSuccess({ settings: saved, isAdmin: true }, 'Settings saved')
  } catch (err) {
    console.error('[vn-suppliers settings PUT] failed:', err)
    return buildApiError('Could not save settings', 500)
  }
}
