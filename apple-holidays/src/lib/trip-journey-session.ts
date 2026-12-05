/** Session gate + country scope for the Trip Journey APIs. */
import { getServerSession } from 'next-auth'
import type { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { userCountryScope, type OperationCountry } from '@/lib/country-detection'

/** Every staff desk can see the journey and record a manual mark. */
export const JOURNEY_ROLES: string[] = [
  'BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'GT_TE_USER', 'AC_USER', 'RS_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN',
]
/** Who may change the journey settings (due dates, what counts). */
export const JOURNEY_ADMIN_ROLES: string[] = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']

export interface JourneyViewer {
  id: string
  name: string
  role: string
  canManage: boolean
  /** null = every country. */
  countries: string[] | null
}

export async function journeyViewer(): Promise<JourneyViewer | Response> {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!JOURNEY_ROLES.includes(role)) return buildApiError('Forbidden', 403)
  const u = session.user as { country?: string; countries?: string[] }
  const countries = canSeeAllCountries(role, (u.country ?? 'ALL') as OperationCountry)
    ? null
    : userCountryScope(u.country, u.countries)
  return {
    id: session.user.id,
    name: session.user.name ?? session.user.email ?? 'Staff',
    role,
    canManage: JOURNEY_ADMIN_ROLES.includes(role),
    countries,
  }
}

export function inScope(viewer: JourneyViewer, country: string | null | undefined): boolean {
  return !viewer.countries || (!!country && viewer.countries.includes(country))
}
