import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { loadSicTimingSettings } from '@/lib/sic-timing-rules-server'

export const dynamic = 'force-dynamic'

/**
 * GET — the VN SIC pickup-time rules, readable by any signed-in staff member:
 * the agenda editor's "Apply SIC times" button uses them. Edited by admins on
 * Settings → VN SIC Pickup Times via /api/admin/settings (key `sic_timing_rules`).
 */
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  return buildApiSuccess(await loadSicTimingSettings())
}
