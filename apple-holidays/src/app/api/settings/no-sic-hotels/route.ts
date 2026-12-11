import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { DEFAULT_NO_SIC_HOTELS, NO_SIC_HOTELS_KEY, parseNoSicHotels } from '@/lib/no-sic-hotels'

export const dynamic = 'force-dynamic'

/**
 * GET — hotels with no SIC pickup, readable by any signed-in staff member: the
 * agenda editor hides "SIC Tour" / "SIC Transfer" for movements at them.
 * Edited by admins on Settings → Hotels with no SIC via /api/admin/settings
 * (key `no_sic_hotels`). A failed read gives an empty list — nothing is hidden.
 */
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: NO_SIC_HOTELS_KEY } })
    return buildApiSuccess(parseNoSicHotels(row?.value))
  } catch {
    return buildApiSuccess(DEFAULT_NO_SIC_HOTELS)
  }
}
