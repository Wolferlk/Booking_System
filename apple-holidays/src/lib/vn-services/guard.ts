/**
 * Access check shared by the VN services routes: signed in, the permission
 * asked for, the booking in the user's country scope, and a Vietnam booking.
 */
import { getServerSession } from 'next-auth'
import type { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError } from '@/lib/utils'
import { canSeeAllCountries, hasPermission } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'

export async function vnServicesGuard(ref: string, need: 'agenda:read' | 'agenda:edit') {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) } as const
  const role = session.user.role as UserRole
  if (!hasPermission(role, need)) return { error: buildApiError('Forbidden', 403) } as const

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { id: true, bookingRef: true, status: true, operationCountry: true },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) } as const

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as never) && userCountry && userCountry !== 'ALL'
    && !isInCountryScope(booking.operationCountry, userCountry)) {
    return { error: buildApiError('Forbidden', 403) } as const
  }
  const isVietnam = booking.operationCountry === 'VIETNAM' || (!booking.operationCountry && /^VN/i.test(booking.bookingRef))
  if (!isVietnam) return { error: buildApiError('VN services are for Vietnam bookings only', 400) } as const

  return {
    session,
    booking,
    actor: { id: session.user.id, name: session.user.name, email: (session.user.email as string | undefined) ?? null },
  } as const
}

/**
 * Access check for the VN Suppliers desk (/dashboard/vn-suppliers and its
 * APIs): signed in, the permission asked for, and Vietnam in the user's scope.
 * `admin` = may change Settings (Country Admin for VN / all, or Ultra).
 */
export async function vnDeskGuard(need: 'agenda:read' | 'agenda:edit' | 'admin') {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) } as const
  const role = session.user.role as UserRole
  const userCountry = session.user.country as string | undefined
  const all = canSeeAllCountries(role, userCountry as never)
  if (!all && userCountry && userCountry !== 'ALL' && !isInCountryScope('VIETNAM', userCountry)) {
    return { error: buildApiError('The VN Suppliers desk is for the Vietnam team', 403) } as const
  }
  const ok = need === 'admin' ? isVnAdmin(role) : hasPermission(role, need)
  if (!ok) return { error: buildApiError(need === 'admin' ? 'Only an admin can change VN Suppliers settings' : 'Forbidden', 403) } as const
  return {
    session,
    role,
    canEdit: hasPermission(role, 'agenda:edit'),
    isAdmin: isVnAdmin(role),
    actor: { id: session.user.id, name: session.user.name, email: (session.user.email as string | undefined) ?? null },
  } as const
}

export const isVnAdmin = (role: UserRole) => role === 'SUPER_ADMIN' || role === 'ULTRA_SUPER_ADMIN'
