/**
 * GET /api/bookings/[ref]/mail-thread
 *
 * The booking's mail thread: every ERP email it was built from (each revision's
 * confirmation), plus everything OPS has sent for it from Mail Box — one
 * timeline. Also the saved agenda days, so the "Agenda check with mail" view
 * can line the mail's day programme up against the chart.
 * Read-only. See src/lib/booking-mail-thread/server.ts.
 */
import { prisma } from '@/lib/prisma'
import { buildApiSuccess } from '@/lib/utils'
import { threadContext } from '@/lib/booking-mail-thread/guard'
import { agendaDays, invoiceMailboxAddress } from '@/lib/booking-mail-thread/server'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: { ref: string } }) {
  const ctx = await threadContext(params.ref)
  if ('error' in ctx) return ctx.error
  const { booking, emails, erpError } = ctx

  const sent = await prisma.mailThread.findMany({
    where: { bookingRef: booking.bookingRef },
    orderBy: { lastMessageAt: 'desc' },
    take: 40,
    select: {
      id: true, subject: true, toAddresses: true, ccAddresses: true, status: true, error: true,
      replyCount: true, unreadReplies: true, lastMessageAt: true, createdAt: true, sentByName: true,
    },
  })

  const firstMailbox = emails.find(e => e.isMailbox) ?? emails[0] ?? null
  return buildApiSuccess({
    booking: {
      bookingRef: booking.bookingRef,
      agent: booking.agent,
      cntl: booking.cntlNumber,
      arrivalDate: booking.arrivalDate,
      departureDate: booking.departureDate,
    },
    emails,
    sent,
    selected: firstMailbox?.id ?? null,
    agendaDays: agendaDays(booking),
    threading: !!invoiceMailboxAddress(),
    erpError,
  })
}
