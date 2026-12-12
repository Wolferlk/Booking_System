/**
 * Team Performance — who may look, and parsing the page's query string.
 *
 * Performance data is about colleagues, so it is admin-only:
 * ULTRA_SUPER_ADMIN sees everyone; SUPER_ADMIN sees everyone if assigned ALL,
 * otherwise only work on their own country's bookings.
 */
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canSeeAllCountries } from '@/lib/rbac'
import type { OperationCountry, UserRole } from '@prisma/client'
import { getSettings } from './settings'
import { isIsoDate, todayIn, windowFor, type DayWindow, type PeriodKind } from './window'

export interface Viewer { id: string; name: string | null; email: string | null; role: UserRole; country: string; allCountries: boolean }

export async function requireAdmin(): Promise<Viewer | Response> {
  const session = await getServerSession(authOptions)
  if (!session?.user) return Response.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  const role = session.user.role as UserRole
  if (role !== 'SUPER_ADMIN' && role !== 'ULTRA_SUPER_ADMIN') {
    return Response.json({ success: false, error: 'Team performance is for admins only' }, { status: 403 })
  }
  const country = String(session.user.country ?? 'ALL')
  return {
    id: session.user.id as string,
    name: session.user.name ?? null,
    email: session.user.email ?? null,
    role,
    country,
    allCountries: canSeeAllCountries(role, country as OperationCountry) || country === 'ALL',
  }
}

/** The country the viewer may look at: their pick, or their own when scoped. */
export function scopedCountry(v: Viewer, asked: string | null): string {
  if (!v.allCountries) return v.country
  return asked && /^[A-Z_]{2,24}$/.test(asked) ? asked : 'ALL'
}

export async function windowFromQuery(sp: URLSearchParams): Promise<DayWindow> {
  const s = await getSettings()
  const kind = (['day', 'week', 'month', 'year', 'custom'] as const).includes(sp.get('kind') as PeriodKind) ? sp.get('kind') as PeriodKind : null
  const from = sp.get('from'), to = sp.get('to'), anchor = sp.get('anchor')
  if (kind && kind !== 'custom') return windowFor(kind, isIsoDate(anchor) ? anchor : isIsoDate(from) ? from : todayIn(s.timezone))
  if (isIsoDate(from)) return windowFor(isIsoDate(to) && to !== from ? 'custom' : 'day', from, isIsoDate(to) ? to : from)
  return windowFor('day', todayIn(s.timezone))
}
