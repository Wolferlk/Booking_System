import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { buildApiError } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { countryScope } from '@/lib/country-detection'
import { loadMcRows, mcCountryWhere } from '@/lib/mc-report-rows'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
// Every internal desk reads the movement chart: it is the one page that says who
// is being moved where, and Booking Team and Accounts were the two that could not
// open it. Assigning drivers from the chart is separately gated by ASSIGN_ROLES
// on the page, so widening the read here grants no new write.
const ALLOWED_ROLES: UserRole[] = [
  'TE_USER', 'GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'BT_USER', 'AC_USER',
  'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN',
]

/**
 * The movement chart. Auth and the country scope are decided here; the rows
 * themselves are built by `loadMcRows` (src/lib/mc-report-rows.ts), which the
 * automated MC reports share so a scheduled send matches the page.
 */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (!ALLOWED_ROLES.includes(role)) return buildApiError('Forbidden', 403)

  const userCountry = (session.user as any).country as string | undefined
  const { searchParams } = req.nextUrl
  const countryOverride = searchParams.get('country')

  let countryWhere: Record<string, unknown> | undefined
  if (!canSeeAllCountries(role, userCountry as any)) {
    // Country-scoped users see their whole scope (SG/MY users see the combined group)
    const scope = countryScope(userCountry)
    if (scope) countryWhere = { operationCountry: { in: scope } }
  } else if (countryOverride && countryOverride !== 'ALL') {
    countryWhere = mcCountryWhere(countryOverride)
  }

  /**
   * Test bookings — marked on the shared register in OPS or Accounts
   * (src/lib/test-bookings.ts) — are kept off the chart, the same as All
   * Bookings. `tests=include` / `tests=only` opt back in. Fail-open: if the
   * register cannot be read, nothing is hidden.
   */
  const testsParam = searchParams.get('tests')
  const tests = testsParam === 'only' || testsParam === 'include' ? testsParam : 'exclude'

  const { data, uncharted } = await loadMcRows({
    dateFrom:    searchParams.get('dateFrom'),
    dateTo:      searchParams.get('dateTo'),
    search:      searchParams.get('search'),
    serviceType: searchParams.get('serviceType'),
    countryWhere,
    tests,
  })

  // `data` stays the row array every caller reads; the extra list rides beside it.
  return Response.json({ success: true, data, uncharted })
}
