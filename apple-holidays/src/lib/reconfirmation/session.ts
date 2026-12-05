/** Session gate + country scope for /api/reconfirmation/*. */
import { getServerSession } from 'next-auth'
import type { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { userCountryScope, type OperationCountry } from '@/lib/country-detection'

/** Every staff desk that can open the page and work a booking. */
export const RECONFIRM_ROLES: string[] = [
  'BT_USER', 'GT_USER', 'TE_USER', 'GT_TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN',
]
/** Who may change Settings, run the engine and register the template. */
export const RECONFIRM_ADMIN_ROLES: string[] = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN', 'TE_USER', 'GT_TE_USER']

export interface ReconfirmViewer {
  id: string
  name: string
  role: string
  canManage: boolean
  countries: string[] | null
}

export async function reconfirmViewer(): Promise<ReconfirmViewer | Response> {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!RECONFIRM_ROLES.includes(role)) return buildApiError('Forbidden', 403)
  const u = session.user as { country?: string; countries?: string[] }
  const countries = canSeeAllCountries(role, (u.country ?? 'ALL') as OperationCountry)
    ? null
    : userCountryScope(u.country, u.countries)
  return {
    id: session.user.id,
    name: session.user.name ?? 'Staff',
    role,
    canManage: RECONFIRM_ADMIN_ROLES.includes(role),
    countries,
  }
}
