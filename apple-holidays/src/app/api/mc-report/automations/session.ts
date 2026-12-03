import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { AUTO_MANAGE_ROLES, type AutoActor } from '@/lib/mc-auto-report/store'
import type { McAutoReport } from '@/lib/mc-auto-report/types'
import type { UserRole } from '@prisma/client'

export interface AutoSession {
  actor: AutoActor
  email: string | null
  /** The country a scoped user is locked to; null = may pick any. */
  lockedCountry: string | null
}

export async function autoSession(): Promise<{ s?: AutoSession; error?: Response }> {
  const session = await getServerSession(authOptions)
  if (!session?.user) return { error: buildApiError('Unauthorized', 401) }
  const role = session.user.role as UserRole
  if (!AUTO_MANAGE_ROLES.includes(role)) return { error: buildApiError('Forbidden', 403) }
  const country = (session.user as { country?: string }).country ?? null
  return {
    s: {
      actor: { id: session.user.id, name: session.user.name ?? null, role },
      email: session.user.email ?? null,
      lockedCountry: canSeeAllCountries(role, country as never) ? null : country,
    },
  }
}

/** A country-scoped user's automation always reads their own country. */
export function lockCountry<T extends Pick<McAutoReport, 'filters'>>(a: T, s: AutoSession): T {
  return s.lockedCountry ? { ...a, filters: { ...a.filters, country: s.lockedCountry } } : a
}
