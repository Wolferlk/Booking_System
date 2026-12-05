/**
 * The guest's EXTRA WhatsApp numbers (Guest / Tourist Contact card).
 *
 *   GET  → { numbers: [{ phone, slot, teRef, status, note }], max }
 *   PUT  { extraWhatsapp: string[] } → saves the list, sends the "Allow calls"
 *        request to each newly added number, and brings their AI-call
 *        registrations in line with the main number (guest-extra-numbers.ts).
 *
 * Every extra number gets the same automatic WhatsApp and AI calls as the main
 * guest number. Same access as editing the booking's contact info.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries, hasPermission } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { guessCountry } from '@/lib/phone-intl'
import { logBookingEvent } from '@/lib/booking-logs'
import {
  MAX_EXTRA_NUMBERS, askExtraNumberToAllowCalls, cleanExtraNumbers, extraNumbersStatus,
  setExtraNumbers, syncExtraCallServices, type ExtraApproval,
} from '@/lib/guest-extra-numbers'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'

async function guard(ref: string, write: boolean) {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) }
  const role = session.user.role as UserRole
  if (role === 'CLIENT') return { error: buildApiError('Forbidden', 403) }
  if (write) {
    // Same people who can save the booking's contact info (booking PUT).
    const canEdit = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role) || hasPermission(role, 'booking:edit') ||
      ['GT_USER', 'BT_USER', 'TE_USER', 'GT_TE_USER', 'GT_VN_USER'].includes(role)
    if (!canEdit) return { error: buildApiError('Forbidden', 403) }
  }
  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: {
      bookingRef: true, operationCountry: true, contactCountry: true, contactWhatsapp: true, contactPhone: true,
      passengers: { where: { isLead: true }, select: { name: true }, take: 1 },
    },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) }
  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as Parameters<typeof canSeeAllCountries>[1]) && userCountry && userCountry !== 'ALL' &&
      !isInCountryScope(booking.operationCountry, userCountry)) {
    return { error: buildApiError('Forbidden', 403) }
  }
  return { session, booking }
}

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await guard(params.ref, false)
  if ('error' in g) return g.error
  return buildApiSuccess({ numbers: await extraNumbersStatus(g.booking.bookingRef), max: MAX_EXTRA_NUMBERS })
}

export async function PUT(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await guard(params.ref, true)
  if ('error' in g) return g.error
  const { session, booking } = g
  const body = await req.json().catch(() => ({})) as { extraWhatsapp?: unknown }

  const clean = cleanExtraNumbers(body.extraWhatsapp, guessCountry(booking.contactCountry))
  if ('error' in clean) return buildApiError(clean.error)
  if (clean.digits.length && !booking.contactWhatsapp && !booking.contactPhone) {
    return buildApiError('Save the main guest WhatsApp number first, then add extra numbers')
  }

  const actorName = session.user.name || session.user.email || 'booking page'
  const result = await setExtraNumbers(booking.bookingRef, clean.digits, {
    mainDigits: booking.contactWhatsapp ?? booking.contactPhone,
    actor: actorName,
  })

  // New numbers: ask them to allow WhatsApp calls (the call server asks again before each call).
  const approvals: { phone: string; stage: ExtraApproval; detail?: string }[] = []
  for (const n of result.added) {
    const a = await askExtraNumberToAllowCalls({
      bookingRef: booking.bookingRef, phone: n.phone, name: booking.passengers[0]?.name ?? null, actor: actorName,
    })
    approvals.push({ phone: n.phone, ...a })
  }

  const sync = await syncExtraCallServices(booking.bookingRef)

  if (result.added.length || result.removed.length) {
    await logBookingEvent({
      bookingRef: booking.bookingRef,
      section: 'contact',
      action: 'extra_whatsapp',
      summary: [
        result.added.length ? `Added extra guest WhatsApp ${result.added.map(n => `+${n.phone}`).join(', ')}` : null,
        result.removed.length ? `Removed extra guest WhatsApp ${result.removed.map(n => `+${n.phone}`).join(', ')}` : null,
      ].filter(Boolean).join(' · '),
      changes: [{
        field: 'Extra guest WhatsApp',
        from: [...result.numbers.filter(n => !result.added.includes(n)), ...result.removed].map(n => `+${n.phone}`).join(', ') || null,
        to: result.numbers.map(n => `+${n.phone}`).join(', ') || null,
      }],
      actor: { id: session.user.id, name: actorName },
    })
  }

  return buildApiSuccess({
    numbers: await extraNumbersStatus(booking.bookingRef),
    max: MAX_EXTRA_NUMBERS,
    added: result.added.map(n => n.phone),
    removed: result.removed.map(n => n.phone),
    approvals,
    calls: { calling: sync.calling, reason: sync.reason, errors: sync.errors },
  }, 'Extra WhatsApp numbers saved')
}
