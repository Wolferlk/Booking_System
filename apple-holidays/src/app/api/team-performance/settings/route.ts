/**
 * GET / PUT /api/team-performance/settings — timezone, points per metric,
 * excluded accounts, online-time tracking. Admin-only; PUT for all-country admins.
 */
import { NextRequest } from 'next/server'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { requireAdmin } from '@/lib/team-performance/access'
import { getSettings, saveSettings } from '@/lib/team-performance/settings'
import { METRICS } from '@/lib/team-performance/metrics'

export const dynamic = 'force-dynamic'

export async function GET() {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  return buildApiSuccess({ settings: await getSettings(), defaults: Object.fromEntries(METRICS.map(m => [m.key, m.points])) })
}

export async function PUT(req: NextRequest) {
  const v = await requireAdmin()
  if (v instanceof Response) return v
  if (!v.allCountries) return buildApiError('Only an all-country admin can change scoring', 403)
  const body = await req.json().catch(() => null)
  if (!body) return buildApiError('Invalid body')
  return buildApiSuccess({ settings: await saveSettings(body, v.name ?? v.email) })
}
