import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { sendViaMetaApi, sendViaMetaTemplate, sendViaNotifyProxy, normalisePhone, isWithin24hWindow, describeMetaSendError } from '@/lib/whatsapp'

export const dynamic = 'force-dynamic'
export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const driver = await prisma.driver.findUnique({ where: { id: params.id }, select: { phone: true, name: true } })
  if (!driver) return buildApiError('Driver not found', 404)

  const phone = normalisePhone(driver.phone)

  const messages = await prisma.whatsAppMessage.findMany({
    where: {
      phone,
      senderName: { startsWith: '[DRIVER]' },
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
  })

  return buildApiSuccess(messages)
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!['GT_USER', 'GT_VN_USER', 'GT_TE_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session.user.role)) {
    return buildApiError('Forbidden', 403)
  }

  const driver = await prisma.driver.findUnique({ where: { id: params.id }, select: { phone: true, name: true } })
  if (!driver) return buildApiError('Driver not found', 404)

  const { message, bookingRef } = await req.json() as { message: string; bookingRef?: string }
  if (!message?.trim()) return buildApiError('Message is required')

  const phone = normalisePhone(driver.phone)
  if (!phone) return buildApiError('This driver has no phone number', 422)
  const text = message.trim()
  const base = {
    bookingRef: bookingRef ?? 'MANUAL',
    phone,
    direction:  'outbound',
    body:       text,
    senderName: `[DRIVER] ${driver.name}`,
  }

  // WhatsApp accepts plain text to a number that has not written to us in the
  // last 24 h and then silently drops it (receipt 131047). This route used to
  // send it anyway and log "sent" — the desk saw a sent message the driver never
  // got (QA OD0043). Same rule as the global inbox (/api/whatsapp/send): outside
  // the window the text rides the re-engagement template, or is refused with a
  // reason instead of pretending.
  if (!(await isWithin24hWindow(phone))) {
    const reengage = process.env.WHATSAPP_REENGAGE_TEMPLATE?.trim()
    if (!reengage) {
      return buildApiError(
        `Not sent: ${driver.name} has not written to our WhatsApp in the last 24 hours, so WhatsApp would drop a plain message. ` +
        'Call the driver, or ask them to send us any WhatsApp message first, then try again.',
        422,
      )
    }
    try {
      const r = await sendViaMetaTemplate({
        to: phone, templateName: reengage,
        lang: process.env.WHATSAPP_REENGAGE_TEMPLATE_LANG?.trim() || 'en',
        bodyParams: [text], audience: 'internal',
      })
      if (!r) return buildApiError('No WhatsApp credentials configured', 500)
      const log = await prisma.whatsAppMessage.create({
        data: { ...base, status: 'sent', waMessageId: (r.template as { messages?: Array<{ id?: string }> })?.messages?.[0]?.id ?? null },
      })
      return buildApiSuccess(log, 'Sent via approved template (driver is outside the 24h window)')
    } catch (err) {
      return buildApiError(describeMetaSendError(err instanceof Error ? err.message : String(err)), 422)
    }
  }

  let waMessageId: string | null = null
  try {
    const meta = await sendViaMetaApi({ to: phone, message: text, audience: 'internal' })
    if (meta) {
      // Kept so the delivery receipts (delivered / read / failed) land on this row.
      waMessageId = (meta.text as { messages?: Array<{ id?: string }> })?.messages?.[0]?.id ?? null
    } else if (!(await sendViaNotifyProxy({ to: phone, message: text, name: driver.name, audience: 'internal' }))) {
      return buildApiError('No WhatsApp credentials configured', 500)
    }
  } catch (err) {
    return buildApiError(err instanceof Error ? describeMetaSendError(err.message) : 'Failed to send WhatsApp message', 502)
  }

  const log = await prisma.whatsAppMessage.create({ data: { ...base, status: 'sent', waMessageId } })

  return buildApiSuccess(log, 'Message sent')
}
