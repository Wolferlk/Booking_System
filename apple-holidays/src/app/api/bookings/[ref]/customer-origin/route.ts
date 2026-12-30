/**
 * "Customer Came From" — the country the traveller flew in from (flights + AI).
 *
 * This used to live at `/api/bookings/[ref]/origin`, but that path was later
 * taken over by booking provenance (who filed the booking — see
 * `lib/booking-origin.ts`), which only exports GET. The booking page's
 * Re-detect button kept POSTing there, got an empty 405, and failed with
 * "Unexpected end of JSON input". The two features now have separate routes.
 *
 * The answer is worked out from the current flights on every read
 * (`lib/customer-origin.ts`), so it follows flights that are added or changed.
 * AI is only the fallback for flights those rules cannot read. Its answer is
 * cached under `customer_origin_<ref>` with a fingerprint of what it was shown,
 * and is dropped when that changes. Answers cached before fingerprints existed
 * are ignored: many named the tour's own country.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { identifyCustomerOrigin, type CustomerOrigin } from '@/lib/openai'
import { deriveCustomerOrigin, isTourCountry, originFingerprint, type OriginInput } from '@/lib/customer-origin'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

const cacheKey = (ref: string) => `customer_origin_${ref}`

interface CachedOrigin extends CustomerOrigin {
  detectedAt: string
  auto: boolean
  fingerprint?: string
}

const NOT_ENOUGH = 'Not enough information — add the international flight details first.'

async function loadOriginInput(ref: string): Promise<OriginInput | null> {
  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: {
      arrivalDate: true, departureDate: true, operationCountry: true,
      agentCountry: true, contactCountry: true, contactPhone: true, contactWhatsapp: true,
      flights: {
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        select: { flightNo: true, date: true, depTime: true, fromApt: true, toApt: true },
      },
      passengers: { orderBy: { id: 'asc' }, select: { nationality: true } },
    },
  })
  if (!booking) return null
  const { passengers, contactPhone, contactWhatsapp, ...rest } = booking
  return { ...rest, contactPhone: contactPhone || contactWhatsapp, nationalities: passengers.map(p => p.nationality) }
}

/** Staff only, and only for bookings in the user's country scope. */
async function authorise(ref: string) {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) }

  const role = session.user.role as UserRole
  if (role === 'CLIENT') return { error: buildApiError('Forbidden', 403) }

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { operationCountry: true },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) }

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as never) && userCountry && userCountry !== 'ALL') {
    if (!isInCountryScope(booking.operationCountry, userCountry)) return { error: buildApiError('Forbidden', 403) }
  }
  return { error: null }
}

/** GET — the origin from the booking as it stands now, else a still-valid AI answer. */
export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const { error } = await authorise(params.ref)
  if (error) return error

  const input = await loadOriginInput(params.ref)
  if (!input) return buildApiError('Booking not found', 404)

  const derived = deriveCustomerOrigin(input)
  if (derived) return buildApiSuccess(derived)

  const row = await prisma.systemSetting.findUnique({ where: { key: cacheKey(params.ref) } })
  if (!row) return buildApiSuccess(null)

  try {
    const cached = JSON.parse(row.value) as CachedOrigin
    return buildApiSuccess(cached.fingerprint === originFingerprint(input) ? cached : null)
  } catch {
    return buildApiSuccess(null)
  }
}

/** POST — detect again: the booking's own details first, AI only when they are not enough. */
export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const { error } = await authorise(params.ref)
  if (error) return error

  const input = await loadOriginInput(params.ref)
  if (!input) return buildApiError('Booking not found', 404)

  const derived = deriveCustomerOrigin(input)
  if (derived) return buildApiSuccess(derived, 'Customer origin detected')

  if (input.flights.length === 0) return buildApiError(NOT_ENOUGH, 422)

  let origin: CustomerOrigin
  try {
    // agentCountry / contactCountry are left out on purpose: having reached here,
    // all they can hold is our own office or the tour country.
    origin = await identifyCustomerOrigin(
      {
        flights: input.flights.map(f => ({
          flightNo: f.flightNo, date: f.date ? new Date(f.date).toISOString() : null,
          fromApt: f.fromApt, toApt: f.toApt,
        })),
        nationalities: input.nationalities,
        operationCountry: input.operationCountry,
      },
      params.ref,
    )
  } catch (err) {
    console.error('[POST /api/bookings/[ref]/customer-origin]', err)
    return buildApiError(err instanceof Error ? err.message : 'AI origin detection failed', 500)
  }
  if (!origin.iso2 || origin.country.toLowerCase() === 'null' || isTourCountry(origin.iso2, input.operationCountry)) {
    return buildApiError(NOT_ENOUGH, 422)
  }

  const payload: CachedOrigin = {
    ...origin,
    detectedAt: new Date().toISOString(),
    auto: req.nextUrl.searchParams.get('auto') === '1',
    fingerprint: originFingerprint(input),
  }
  await prisma.systemSetting.upsert({
    where: { key: cacheKey(params.ref) },
    create: { key: cacheKey(params.ref), value: JSON.stringify(payload) },
    update: { value: JSON.stringify(payload) },
  })

  return buildApiSuccess(payload, 'Customer origin detected')
}
