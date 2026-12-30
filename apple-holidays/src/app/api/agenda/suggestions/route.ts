import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { mergeSuggestions, seedSuggestions, isVietnamCountry, mealPlanFullName } from '@/lib/agenda-suggestions'
import type { TypeLook } from '@/lib/service-type-list'
import { loadServiceTypeList, lockedTyped, typedServiceTypes } from '@/lib/service-type-list-server'

export const dynamic = 'force-dynamic'

/** Values longer than this are one-off prose, not a reusable list entry. */
const MAX_LEN = 120
/** Rows kept per field — enough to cover the desk's repertoire, small to send. */
const PER_FIELD = 300

interface Row { value: string }

/**
 * Movement-field suggestions for the agenda editor.
 *
 * The curated seed list (src/lib/agenda-suggestions.ts) is merged with what the
 * desk has actually typed on past agendas for the same operation country, most
 * used first, so the dropdown keeps up with new products without a code change.
 * Nothing here restricts what may be saved — the fields stay free text.
 */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const country = req.nextUrl.searchParams.get('country') || ''

  const history = async (column: 'location' | 'fromPoint' | 'toPoint'): Promise<string[]> => {
    // Raw + GROUP BY: `distinct` on a TEXT column with a frequency order is not
    // expressible through the Prisma query API.
    const rows = await prisma.$queryRawUnsafe<Row[]>(
      `SELECT TRIM(i.\`${column}\`) AS value
         FROM agenda_items i
         JOIN tour_agendas a ON a.id = i.agendaId
         JOIN bookings b     ON b.id = a.bookingId
        WHERE b.operationCountry = ?
          AND i.\`${column}\` IS NOT NULL
          AND TRIM(i.\`${column}\`) <> ''
          AND CHAR_LENGTH(TRIM(i.\`${column}\`)) <= ?
        GROUP BY value
        ORDER BY COUNT(*) DESC
        LIMIT ?`,
      country, MAX_LEN, PER_FIELD,
    )
    return rows.map(r => r.value).filter(Boolean)
  }

  // Only countries we hold a seed list for get history too — elsewhere the
  // fields stay plain text boxes, exactly as before.
  const wanted = isVietnamCountry(country)
  let past = { location: [] as string[], fromPoint: [] as string[], toPoint: [] as string[] }
  if (wanted) {
    try {
      const [location, fromPoint, toPoint] = await Promise.all([
        history('location'), history('fromPoint'), history('toPoint'),
      ])
      past = { location, fromPoint, toPoint }
    } catch {
      // A suggestion list is a convenience — fall back to the seed list rather
      // than failing the editor.
    }
  }

  // Service types the desk typed in themselves — every country, most used first.
  // Built-in codes are left out; the page lists those itself.
  // Types made in Agenda settings come separately with their colour and icon;
  // names renamed or removed there are not offered again.
  let serviceTypes: string[] = []
  let addedServiceTypes: TypeLook[] = []
  let retiredServiceTypes: string[] = []
  try {
    const list = await loadServiceTypeList()
    addedServiceTypes = list.types.map(({ name, color, icon }) => ({ name, color, icon }))
    retiredServiceTypes = list.retired
    serviceTypes = lockedTyped(await typedServiceTypes(), list)
  } catch {
    // Convenience only — the built-in list still works.
  }

  // Meal plans the desk has typed — every country, most used first. Stored
  // codes ("BL") come back as their full name, so they fold into the built-in
  // entries on the page instead of listing twice.
  let mealPlans: string[] = []
  try {
    const rows = await prisma.$queryRawUnsafe<Row[]>(
      `SELECT TRIM(mealPlan) AS value
         FROM agenda_items
        WHERE mealPlan IS NOT NULL
          AND TRIM(mealPlan) <> ''
          AND CHAR_LENGTH(TRIM(mealPlan)) <= 60
        GROUP BY value
        ORDER BY COUNT(*) DESC
        LIMIT ?`,
      PER_FIELD,
    )
    mealPlans = mergeSuggestions(rows.map(r => mealPlanFullName(String(r.value))))
  } catch {
    // Convenience only — the built-in list still works.
  }

  return buildApiSuccess({
    serviceTypes,
    addedServiceTypes,
    retiredServiceTypes,
    mealPlans,
    location:  mergeSuggestions(past.location,  seedSuggestions('location',  country)),
    fromPoint: mergeSuggestions(past.fromPoint, seedSuggestions('fromPoint', country)),
    toPoint:   mergeSuggestions(past.toPoint,   seedSuggestions('toPoint',   country)),
  })
}
