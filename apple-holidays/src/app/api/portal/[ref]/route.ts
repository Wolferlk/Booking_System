import { alignPickupText } from '@/lib/pickup-text'
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess, isClientPortalUnlocked } from '@/lib/utils'
import type { UserRole } from '@prisma/client'
import { guestDriver } from '@/lib/guest-driver'

export const dynamic = 'force-dynamic'
export async function GET(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    include: {
      passengers: true,
      flights: { orderBy: { date: 'asc' } },
      accommodations: { orderBy: { checkIn: 'asc' } },
      itineraryItems: { orderBy: { dayNo: 'asc' } },
      tourAgenda: {
        include: {
          items: {
            orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
            include: { assignment: true },
          },
        },
      },
      payments: { orderBy: { createdAt: 'desc' } },
      tickets: {
        where: { activated: true },
        orderBy: { createdAt: 'asc' },
        include: { agendaItem: { select: { date: true, location: true } } },
      },
    },
  })

  if (!booking) return buildApiError('Booking not found', 404)

  if (!isClientPortalUnlocked(booking.arrivalDate)) {
    return buildApiError('Client portal is not yet available (opens T−5)', 403)
  }

  // Strip cost/profit data for clients
  const role = session.user.role as UserRole
  const isStaff = ['BT_USER', 'GT_USER', 'GT_VN_USER', 'TE_USER', 'AC_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)

  // Build client-safe response
  const portalData = {
    bookingRef: booking.bookingRef,
    status: booking.status,
    arrivalDate: booking.arrivalDate,
    departureDate: booking.departureDate,
    paxAdults: booking.paxAdults,
    paxChildren: booking.paxChildren,
    agent: booking.agent,
    passengers: booking.passengers,
    flights: booking.flights,
    accommodations: booking.accommodations,
    itinerary: booking.itineraryItems,
    agenda: booking.tourAgenda
      ? {
          ...booking.tourAgenda,
          items: booking.tourAgenda.items.map(item => ({
            id: item.id,
            date: item.date,
            location: item.location,
            fromPoint: item.fromPoint,
            toPoint: item.toPoint,
            details: alignPickupText(item),
            mealPlan: item.mealPlan,
            meetingTime: item.meetingTime,
            serviceType: item.serviceType,
            assignment: item.assignment
              ? {
                  driverName: guestDriver(item.assignment.driverName, item.assignment.driverPhone).name,
                  driverPhone: guestDriver(item.assignment.driverName, item.assignment.driverPhone).phone,
                  vehicleType: item.assignment.vehicleType,
                  vehiclePlate: item.assignment.vehiclePlate,
                }
              : null,
          })),
        }
      : null,
    // Only share file-uploaded (purchased) tickets with clients — no cost data
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tickets: (booking as any).tickets
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((t: any) => t.status === 'PURCHASED' || t.status === 'PAID' || t.fileUrl)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((t: any) => ({
        id:        t.id,
        type:      t.type,
        qty:       t.qty,
        supplier:  t.supplier,
        reference: t.reference,
        status:    t.status,
        fileUrl:   t.fileUrl,
        fileName:  t.fileName,
        fileType:  t.fileType,
        agendaItem: t.agendaItem
          ? { date: t.agendaItem.date, location: t.agendaItem.location }
          : null,
      })),
    payments: booking.payments.map(p => ({
      id: p.id,
      type: p.type,
      label: p.label ?? null,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      method: p.method,
      paidAt: p.paidAt,
      refNumber: p.refNumber ?? null,
    })),
  }

  return buildApiSuccess(portalData)
}

export async function POST(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  // Client posting an update request
  const booking = await prisma.booking.findUnique({ where: { bookingRef: params.ref } })
  if (!booking) return buildApiError('Booking not found', 404)

  if (!isClientPortalUnlocked(booking.arrivalDate)) {
    return buildApiError('Portal not yet available', 403)
  }

  const { notes, targetField } = await req.json()
  if (!notes) return buildApiError('Notes are required')

  const changeRequest = await prisma.changeRequest.create({
    data: {
      bookingId: booking.id,
      raisedById: session.user.id,
      notes,
      targetField: targetField ?? 'client_request',
    },
  })

  return buildApiSuccess(changeRequest, 'Update request submitted')
}
