/** Session gate + country scope for /api/complaints/*. */
import { getServerSession } from 'next-auth'
import type { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { userCountryScope, type OperationCountry } from '@/lib/country-detection'
import { ComplaintError, COMPLAINTS_NOT_INSTALLED, isMissingComplaintsTable } from './store'
import { ComplaintSettingsError } from './settings'

/** Who may change teams, auto alerts and the digest. */
export const COMPLAINT_ADMIN_ROLES: string[] = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN', 'TE_USER', 'GT_TE_USER']

export interface ComplaintViewer {
  id: string
  name: string
  role: string
  canManage: boolean
  /** null = every country. */
  countries: string[] | null
}

export async function complaintViewer(): Promise<ComplaintViewer | Response> {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (role === 'CLIENT') return buildApiError('Forbidden', 403)
  const u = session.user as { country?: string; countries?: string[] }
  const countries = canSeeAllCountries(role, (u.country ?? 'ALL') as OperationCountry)
    ? null
    : userCountryScope(u.country, u.countries)
  return {
    id: session.user.id,
    name: session.user.name ?? 'Someone',
    role,
    canManage: COMPLAINT_ADMIN_ROLES.includes(role),
    countries,
  }
}

export function complaintError(err: unknown, where: string): Response {
  if (err instanceof ComplaintError) return buildApiError(err.message, err.status)
  if (err instanceof ComplaintSettingsError) return buildApiError(err.message, 400)
  if (isMissingComplaintsTable(err)) return buildApiError(COMPLAINTS_NOT_INSTALLED, 503)
  console.error(`[complaints] ${where}:`, err)
  return buildApiError(err instanceof Error ? err.message.slice(0, 300) : 'Something went wrong', 500)
}
