import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { sendAgentConfirmationEmail } from '@/lib/send-agent-email'
import { generateConfirmationPdf } from '@/lib/generate-booking-pdf'
import { putUpload } from '@/lib/storage'
import { emergencyContactsBlockFor } from '@/lib/guest-emergency-contacts'
import { isClientConfirmed } from '@/lib/state-machine'
import type { BookingStatus } from '@prisma/client'
import { messageTargetsFor, type RouteContacts } from '@/lib/guest-route'

export const dynamic = 'force-dynamic'
const META_API_VERSION = process.env.WHATSAPP_API_VERSION?.trim() || 'v20.0'

function computeQCStatus(booking: {
  status: string
  tourAgenda?: {
    items: Array<{
      serviceType?: string | null
      assignment?: { driverId?: string | null } | null
    }>
  } | null
  tickets: Array<{ activated: boolean; status: string }>
}) {
  const clientConfirmed = isClientConfirmed(booking.status as BookingStatus)

  const agendaItems = booking.tourAgenda?.items ?? []
  const driverItems = agendaItems.filter(i => i.serviceType !== 'OWN_ARRANGEMENT')
  const driverAllocationComplete =
    driverItems.length === 0 || driverItems.every(i => i.assignment?.driverId)

  const activeTickets = booking.tickets.filter(t => t.activated)
  const ticketsActivated =
    activeTickets.length === 0 || activeTickets.every(t => t.status === 'PURCHASED' || t.status === 'PAID')

  const allPass = clientConfirmed && driverAllocationComplete && ticketsActivated

  return {
    clientConfirmed,
    driverAllocationComplete,
    ticketsActivated,
    allPass,
    driverItemCount: driverItems.length,
    activeTicketCount: activeTickets.length,
  }
}

async function sendWhatsAppMessage(params: {
  to: string
  name: string
  message: string
  pdfBuffer?: Buffer
  pdfFilename?: string
}) {
  const accessToken   = process.env.WHATSAPP_ACCESS_TOKEN?.trim()
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()

  if (accessToken && phoneNumberId) {
    const baseUrl = `https://graph.facebook.com/${META_API_VERSION}/${phoneNumberId}`
    const headers = { Authorization: `Bearer ${accessToken}` }

    await fetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: params.to,
        type: 'text',
        text: { body: params.message },
      }),
    })

    if (params.pdfBuffer && params.pdfFilename) {
      const mediaForm = new FormData()
      mediaForm.append('messaging_product', 'whatsapp')
      const buf = params.pdfBuffer.buffer.slice(
        params.pdfBuffer.byteOffset,
        params.pdfBuffer.byteOffset + params.pdfBuffer.byteLength,
      ) as ArrayBuffer
      mediaForm.append('file', new Blob([buf], { type: 'application/pdf' }), params.pdfFilename)

      const uploadRes = await fetch(`${baseUrl}/media`, { method: 'POST', headers, body: mediaForm })
      const uploadJson = await uploadRes.json() as { id?: string }
      if (uploadJson.id) {
        await fetch(`${baseUrl}/messages`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: params.to,
            type: 'document',
            document: { id: uploadJson.id, filename: params.pdfFilename, caption: 'Tour confirmation PDF' },
          }),
        })
      }
    }
    return true
  }

  const notifySecret = process.env.WHATSAPP_NOTIFY_SECRET?.trim()
  if (notifySecret) {
    await fetch('https://travel-parser-live.aahaas.com/v1/notify/whatsapp', {
      method: 'POST',
      headers: { 'x-notify-secret': notifySecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: params.to, name: params.name, message: params.message }),
    })
    return true
  }

  return false
}

export async function POST(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!['TE_USER', 'BT_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session.user.role)) {
    return buildApiError('Forbidden', 403)
  }

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    include: {
      passengers:        { orderBy: [{ isLead: 'desc' }, { name: 'asc' }] },
      flights:           { orderBy: { date: 'asc' } },
      accommodations:    { orderBy: { checkIn: 'asc' } },
      itineraryItems:    { orderBy: { dayNo: 'asc' } },
      emergencyContacts: true,
      tourAgenda: {
        include: {
          items: {
            orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
            include: { assignment: true },
          },
        },
      },
      tickets: { orderBy: { createdAt: 'asc' } },
    },
  })

  if (!booking) return buildApiError('Booking not found', 404)

  const qc = computeQCStatus(booking)
  if (!qc.allPass) {
    return buildApiError('QC checks not all passed — cannot send Type-1 messages', 400)
  }

  const results: { email?: string; whatsapp?: string } = {}
  const now = new Date()

  // Send Type-1 email (tour confirmation to agent)
  try {
    await sendAgentConfirmationEmail(params.ref)
    results.email = 'sent'
    await prisma.booking.update({
      where: { bookingRef: params.ref },
      data: {
        qcPassedAt:        booking.qcPassedAt ?? now,
        qcAutoEmailSentAt: now,
      },
    })
  } catch (err) {
    results.email = `failed: ${err instanceof Error ? err.message : String(err)}`
  }

  // Send Type-1 WhatsApp (confirmation to customer)
  // Agent Contact card: the guest, the agent, or both get it.
  const waPhones = (await messageTargetsFor(params.ref, booking as unknown as RouteContacts))
    .map(t => t.phone.replace(/\D/g, '')).filter(Boolean)
  if (waPhones.length) {
    try {
      const lead = booking.passengers[0]
      const firstName = (lead?.name ?? 'Guest').split(' ')[0]
      const arrDate = booking.arrivalDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      const depDate = booking.departureDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      const paxLine = `${booking.paxAdults} Adults${booking.paxChildren > 0 ? `, ${booking.paxChildren} Children` : ''}`

      const message = `Hello ${firstName},
Greetings from Apple Holidays! 🌟

Please find the attached *Tour Confirmation* for your upcoming trip.

*Booking Reference:* ${params.ref}
*Travel Dates:* ${arrDate} – ${depDate}
*Passengers:* ${paxLine}

Kindly review the attached PDF and confirm:
✅ All passenger names & passport details are correct
✅ Accommodation and itinerary are as expected
✅ Flight details (if any) are accurate

We kindly request the following information:
1️⃣ Meal preference — Vegetarian or Non-Vegetarian?
2️⃣ Any special assistance required for seniors or infants?

${await emergencyContactsBlockFor((booking as unknown as { operationCountry?: string | null }).operationCountry)}

Please reply with your confirmation at the earliest.
Thank you! 🙏
*Apple Holidays Team*`

      const pdfBuffer = await generateConfirmationPdf(booking)
      const pdfFilename = `AppleHolidays-${params.ref}-TourConfirmation-${Date.now()}.pdf`
      await putUpload(`whatsapp/${pdfFilename}`, pdfBuffer, 'application/pdf')

      const failures: string[] = []
      let sentCount = 0
      for (const normPhone of waPhones) {
        try {
          await sendWhatsAppMessage({
            to: normPhone,
            name: lead?.name ?? 'Guest',
            message,
            pdfBuffer,
            pdfFilename,
          })
          sentCount++
          await prisma.whatsAppMessage.create({
            data: {
              bookingRef: params.ref,
              phone:      normPhone,
              direction:  'outbound',
              body:       message,
              status:     'sent',
              senderName: 'QC Auto-Send',
            },
          })
        } catch (err) {
          failures.push(`+${normPhone}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (!sentCount) throw new Error(failures.join('; '))

      results.whatsapp = failures.length ? `sent to ${sentCount} of ${waPhones.length} (${failures.join('; ')})` : 'sent'
      await prisma.booking.update({
        where: { bookingRef: params.ref },
        data: {
          qcPassedAt:    booking.qcPassedAt ?? now,
          qcAutoWaSentAt: now,
        },
      })
    } catch (err) {
      results.whatsapp = `failed: ${err instanceof Error ? err.message : String(err)}`
    }
  } else {
    results.whatsapp = 'no-phone'
  }

  // Record QC passed timestamp if not already set
  if (!booking.qcPassedAt) {
    await prisma.booking.update({
      where: { bookingRef: params.ref },
      data: { qcPassedAt: now },
    }).catch(() => {/* already updated above */})
  }

  return buildApiSuccess(results, 'QC Type-1 messages sent')
}

