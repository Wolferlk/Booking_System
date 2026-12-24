/**
 * TravelQuoteGPT file handler for one B2C booking (see lib/b2c-file-handler).
 *
 *   GET            → { mark }  where the File Handler came from
 *   POST {}        → look it up now and fill the field (only if empty / still OPS's own)
 *   POST {use:true}→ replace a hand-typed name with TravelQuoteGPT's (booking:edit)
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { hasPermission } from '@/lib/rbac'
import { isInCountryScope, type OperationCountry } from '@/lib/country-detection'
import {
  FILE_HANDLER_KEY_PREFIX, getFileHandlerMark, resolveB2cFileHandlers, syncB2cFileHandlers, SOURCE_LABEL,
} from '@/lib/b2c-file-handler'
import { logBookingEvent } from '@/lib/booking-logs'

export const dynamic = 'force-dynamic'

async function scoped(ref: string, country: OperationCountry | undefined) {
  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { bookingRef: true, operationCountry: true, fileHandler: true },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) }
  if (country && country !== 'ALL' && !isInCountryScope(booking.operationCountry as OperationCountry, country)) {
    return { error: buildApiError('Forbidden — this booking belongs to another country.', 403) }
  }
  return { booking }
}

export async function GET(_req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  if (session.user.role === 'CLIENT') return buildApiError('Forbidden', 403)
  const { error } = await scoped(params.ref, session.user.country as OperationCountry | undefined)
  if (error) return error
  const mark = await getFileHandlerMark(params.ref)
  return buildApiSuccess({
    mark,
    sourceLabel: mark?.source ? SOURCE_LABEL[mark.source] : null,
    canEdit: hasPermission(session.user.role, 'booking:edit'),
  })
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return buildApiError('Unauthorized', 401)
  if (session.user.role === 'CLIENT' || !hasPermission(session.user.role, 'booking:edit')) return buildApiError('Forbidden', 403)
  const { booking, error } = await scoped(params.ref, session.user.country as OperationCountry | undefined)
  if (error) return error
  if (!/^\d+$/.test(booking!.bookingRef)) return buildApiError('Not a TravelQuoteGPT / store booking.', 400)
  const body = (await req.json().catch(() => ({}))) as { use?: boolean }
  const actor = { id: session.user.id, name: session.user.name || session.user.email || 'Unknown user' }

  try {
    if (body.use) {
      const h = (await resolveB2cFileHandlers([booking!.bookingRef])).get(booking!.bookingRef)
      if (!h) return buildApiError('TravelQuoteGPT has no file handler for this booking.', 404)
      await prisma.booking.update({ where: { bookingRef: booking!.bookingRef }, data: { fileHandler: h.name } })
      const key = FILE_HANDLER_KEY_PREFIX + booking!.bookingRef
      const value = JSON.stringify({
        name: h.name, email: h.email, source: h.source, portfolioId: h.portfolioId,
        written: h.name, manual: false, coveredBy: h.coveredBy ?? null, at: new Date().toISOString(),
      })
      await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
      await logBookingEvent({
        bookingRef: booking!.bookingRef,
        section: 'overview',
        action: 'b2c_file_handler',
        summary: `File handler set to TravelQuoteGPT's: ${h.name} (${SOURCE_LABEL[h.source]})`,
        changes: [{ field: 'fileHandler', from: booking!.fileHandler, to: h.name }],
        status: 'ok',
        actor,
        source: 'b2c-file-handler',
      }).catch(() => {})
      return buildApiSuccess({ name: h.name }, `File handler set to ${h.name}.`)
    }
    const r = await syncB2cFileHandlers([booking!.bookingRef], { actor })
    const mark = await getFileHandlerMark(booking!.bookingRef)
    const msg = r.written.length ? `File handler set to ${mark?.name}.`
      : r.manual.length ? `TravelQuoteGPT says ${mark?.name}; the name typed in OPS was kept.`
      : r.unresolved ? 'No TravelQuoteGPT quotation or handler found for this booking.'
      : 'Already up to date.'
    return buildApiSuccess({ mark }, msg)
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Could not read TravelQuoteGPT', 500)
  }
}
