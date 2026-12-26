/**
 * This booking's hotel stays marked "No SIC pickup" (QA #24, lib/no-sic-stays.ts).
 *
 *   GET                                        → { marks, listMarks, canMark }
 *         listMarks = stays at a hotel on the Agenda Settings "no SIC" list, only while that rule is ON
 *   PUT { hotel, checkIn, noSic: true, note? }  → marks that stay (it must be on the booking)
 *   PUT { key, noSic: false }                   → clears a mark (also one whose stay is gone)
 *
 * Writes only the one `system_settings` row `agenda_no_sic_{ref}`; never an
 * agenda line, accommodation or booking column.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries, hasPermission } from '@/lib/rbac'
import { countryScope } from '@/lib/country-detection'
import { logActivity } from '@/lib/activity'
import {
  noSicStaysSettingKey, parseNoSicStays, serializeNoSicStays, stayKeyOf, type NoSicStayMark,
} from '@/lib/no-sic-stays'
import { marksFromList, ruleOn } from '@/lib/agenda-settings'
import { loadOwnAgendaSettings } from '@/lib/agenda-settings-server'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

type Ctx = { params: { ref: string } }

async function resolve(ref: string) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return { error: buildApiError('Unauthorized', 401) }
  const role = session.user.role as UserRole
  if (role === 'CLIENT') return { error: buildApiError('Forbidden', 403) }

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { id: true, bookingRef: true, operationCountry: true },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) }

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, (userCountry ?? 'ALL') as never)) {
    const scope = countryScope(userCountry)
    if (scope && !scope.includes(booking.operationCountry as never)) return { error: buildApiError('Forbidden', 403) }
  }
  return { session, role, booking, canMark: hasPermission(role, 'agenda:edit') }
}

async function readMarks(bookingRef: string): Promise<NoSicStayMark[]> {
  const row = await prisma.systemSetting.findUnique({ where: { key: noSicStaysSettingKey(bookingRef) } })
  return parseNoSicStays(row?.value)
}

/** Stays whose hotel is on the Agenda Settings list. Empty while the rule is OFF (the default). */
async function readListMarks(bookingId: string): Promise<NoSicStayMark[]> {
  const settings = await loadOwnAgendaSettings()
  if (!ruleOn(settings, 'noSicHotels') || !settings.hotels.length) return []
  const stays = await prisma.accommodation.findMany({
    where: { bookingId },
    select: { hotel: true, checkIn: true, checkOut: true },
  })
  return marksFromList(
    stays.map(s => ({ hotel: s.hotel, checkIn: s.checkIn.toISOString(), checkOut: s.checkOut.toISOString() })),
    settings.hotels,
  )
}

export async function GET(_req: NextRequest, { params }: Ctx) {
  const r = await resolve(params.ref)
  if ('error' in r) return r.error
  try {
    const [marks, listMarks] = await Promise.all([readMarks(r.booking.bookingRef), readListMarks(r.booking.id)])
    return buildApiSuccess({ marks, listMarks, canMark: r.canMark })
  } catch {
    // A failed read hides nothing: every SIC option stays on offer.
    return buildApiSuccess({ marks: [], listMarks: [], canMark: r.canMark })
  }
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const r = await resolve(params.ref)
  if ('error' in r) return r.error
  if (!r.canMark) return buildApiError('Your role cannot change this agenda', 403)

  const body = await req.json().catch(() => ({})) as {
    hotel?: unknown; checkIn?: unknown; key?: unknown; noSic?: unknown; note?: unknown
  }
  const noSic = body.noSic === true
  const marks = await readMarks(r.booking.bookingRef)
  const by = (r.session.user.name || r.session.user.email || 'staff') as string

  let next: NoSicStayMark[]
  let label: string
  if (noSic) {
    const hotel = typeof body.hotel === 'string' ? body.hotel.trim() : ''
    const checkIn = typeof body.checkIn === 'string' ? body.checkIn.slice(0, 10) : ''
    if (!hotel || !checkIn) return buildApiError('Pick the hotel stay to mark')
    const key = stayKeyOf({ hotel, checkIn })

    const stays = await prisma.accommodation.findMany({
      where: { bookingId: r.booking.id },
      select: { hotel: true, checkIn: true, checkOut: true },
    })
    const stay = stays.find(s => stayKeyOf({ hotel: s.hotel, checkIn: s.checkIn.toISOString() }) === key)
    if (!stay) return buildApiError('That hotel stay is no longer on this booking — reload the page', 409)

    const mark: NoSicStayMark = {
      key,
      hotel: stay.hotel,
      checkIn: stay.checkIn.toISOString().slice(0, 10),
      checkOut: stay.checkOut.toISOString().slice(0, 10),
      note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '',
      by,
      at: new Date().toISOString(),
    }
    next = [...marks.filter(m => m.key !== key), mark]
    label = `${stay.hotel} marked: no SIC pickup`
  } else {
    const key = typeof body.key === 'string' && body.key
      ? body.key
      : typeof body.hotel === 'string' && typeof body.checkIn === 'string'
        ? stayKeyOf({ hotel: body.hotel, checkIn: body.checkIn })
        : ''
    if (!key) return buildApiError('Pick the hotel stay to clear')
    const gone = marks.find(m => m.key === key)
    if (!gone) return buildApiSuccess({ marks }, 'Already cleared')
    next = marks.filter(m => m.key !== key)
    label = `${gone.hotel}: SIC pickup available again`
  }

  const settingKey = noSicStaysSettingKey(r.booking.bookingRef)
  const value = serializeNoSicStays(next)
  await prisma.systemSetting.upsert({
    where: { key: settingKey },
    update: { value },
    create: { key: settingKey, value },
  })

  await logActivity({
    userId: r.session.user.id as string,
    action: 'AGENDA_NO_SIC_STAY',
    entityType: 'Booking',
    entityId: r.booking.id,
    details: { bookingRef: r.booking.bookingRef, noSic, label },
  }).catch(() => {})

  return buildApiSuccess({ marks: next }, label)
}
