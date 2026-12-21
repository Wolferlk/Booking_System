import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import type { Prisma } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { prisma } from '@/lib/prisma'
import { normalisePhone, whatsappInboxCountry } from '@/lib/whatsapp'
import { checkPhone } from '@/lib/phone-intl'
import { getExtraNumberDigits } from '@/lib/guest-extra-numbers'
import { attachReplyQuotes } from '@/lib/whatsapp-reply'
import { dropDuplicateInbound, syncInboundForPhones, syncDeliveryReceiptsForPhone } from '@/lib/whatsapp-shared-inbox-sync'

export const dynamic = 'force-dynamic'

/*
 * Booking mini chat — every message for this booking (QA #39, VN43793).
 *
 * The full-screen inbox reads a chat by PHONE. This panel used to read only rows
 * filed under this bookingRef. New messages are filed by findBookingByPhone,
 * which picks the NEWEST booking holding the number (guest or agent). So a
 * guest's PDF could land under another ref, or under UNKNOWN:<phone>, and show
 * in full screen but never here.
 *
 * Now the panel also reads the booking's guest numbers (main WhatsApp/phone +
 * extra numbers):
 *   - rows filed under UNKNOWN:<phone>, always;
 *   - rows filed under another booking, within this trip's window (booked → 30
 *     days after departure), unless the number is shared by many bookings
 *     (an agent's line typed as the guest contact). Then those other bookings'
 *     chats are left out, because they are not this guest's.
 * Each row keeps its bookingRef, so the panel can label "filed under …".
 *
 * It also pulls new replies + delivery receipts for those numbers, like the
 * inbox does on open. It runs at most once a minute per booking, and in the
 * background, because this panel polls every 3 s.
 */

const SHARED_NUMBER_BOOKINGS = 3          // a number on more bookings than this is someone's shared line
const CONTEXT_TTL_MS = 60_000
const SYNC_EVERY_MS = 60_000
const AFTER_TRIP_MS = 30 * 86_400_000
const BEFORE_TRIP_MS = 60 * 86_400_000

interface ChatContext {
  at: number
  /** Guest numbers (digits) whose rows under other refs may be shown. */
  ownPhones: string[]
  /** Every guest number, shared or not: UNKNOWN:<phone> rows + the sync use these. */
  allPhones: string[]
  from: Date
  to: Date
}

const contexts = new Map<string, ChatContext>()
const lastSync = new Map<string, number>()

/** Digits forms a stored number can take in whatsapp_messages.phone. */
function phoneForms(raw: string | null | undefined): string[] {
  const n = normalisePhone(raw ?? '')
  if (n.length < 7) return []
  const v = checkPhone(raw)
  return Array.from(new Set([n, v.state === 'valid' ? v.digits : ''].filter(p => p.length >= 7)))
}

async function contextFor(ref: string, b: {
  contactWhatsapp: string | null; contactPhone: string | null
  createdAt: Date; arrivalDate: Date; departureDate: Date
}): Promise<ChatContext> {
  const hit = contexts.get(ref)
  if (hit && Date.now() - hit.at < CONTEXT_TTL_MS) return hit

  const extras = await getExtraNumberDigits(ref).catch(() => [] as string[])
  const allPhones = Array.from(new Set(
    [b.contactWhatsapp, b.contactPhone, ...extras].flatMap(phoneForms),
  )).slice(0, 10)

  const ownPhones: string[] = []
  for (const p of allPhones) {
    const variants = [p, `+${p}`]
    const holders = await prisma.booking.count({
      where: { OR: [
        { contactWhatsapp: { in: variants } }, { contactPhone: { in: variants } },
        { agentWhatsapp: { in: variants } },   { agentPhone: { in: variants } },
      ] },
    })
    if (holders <= SHARED_NUMBER_BOOKINGS) ownPhones.push(p)
  }

  const from = new Date(Math.min(b.createdAt.getTime(), b.arrivalDate.getTime() - BEFORE_TRIP_MS))
  const to = new Date(b.departureDate.getTime() + AFTER_TRIP_MS)
  const ctx = { at: Date.now(), ownPhones, allPhones, from, to }
  contexts.set(ref, ctx)
  if (contexts.size > 500) contexts.delete(contexts.keys().next().value as string)
  return ctx
}

/** Background pull of new replies + receipts for the booking's numbers. */
function syncSoon(ref: string, phones: string[]) {
  if (!phones.length) return
  const last = lastSync.get(ref) ?? 0
  if (Date.now() - last < SYNC_EVERY_MS) return
  lastSync.set(ref, Date.now())
  if (lastSync.size > 2000) lastSync.delete(lastSync.keys().next().value as string)
  void Promise.allSettled([
    syncInboundForPhones(phones),
    ...phones.map(p => syncDeliveryReceiptsForPhone(p)),
  ]).then(rs => {
    for (const r of rs) if (r.status === 'rejected') console.warn(`[mini-chat ${ref}] sync failed:`, r.reason)
  })
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  if (!['TE_USER', 'BT_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(session.user.role)) {
    return buildApiError('Forbidden', 403)
  }

  const booking = await prisma.booking.findUnique({
    where:  { bookingRef: params.ref },
    select: {
      operationCountry: true, contactWhatsapp: true, contactPhone: true,
      createdAt: true, arrivalDate: true, departureDate: true,
    },
  })

  // The Vietnam desk reads only its own bookings' chats — same scope as the inbox.
  const scopeCountry = whatsappInboxCountry(session.user.role)
  if (scopeCountry && booking?.operationCountry !== scopeCountry) return buildApiError('Forbidden', 403)

  const or: Prisma.WhatsAppMessageWhereInput[] = [{ bookingRef: params.ref }]
  if (booking) {
    const ctx = await contextFor(params.ref, booking)
    syncSoon(params.ref, ctx.allPhones)
    if (ctx.allPhones.length) {
      or.push({ phone: { in: ctx.allPhones }, bookingRef: { in: ctx.allPhones.map(p => `UNKNOWN:${p}`) } })
    }
    if (ctx.ownPhones.length) {
      or.push({ phone: { in: ctx.ownPhones }, createdAt: { gte: ctx.from, lte: ctx.to } })
    }
  }

  // Older data can hold the same reply twice (overlapping syncs) — show it once.
  const messages = dropDuplicateInbound(await prisma.whatsAppMessage.findMany({
    where:   { OR: or },
    orderBy: { createdAt: 'asc' },
  }))

  return buildApiSuccess(await attachReplyQuotes(messages))
}
