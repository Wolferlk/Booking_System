/**
 * Vietnam agenda services — transport, restaurant, hotel, day cruise and
 * tickets booked on a movement. See src/lib/vn-services/.
 *
 *   GET                         services on the chart (by movement) + unplaced
 *   GET ?providers=KIND&q=…     supplier suggestions for the editor
 *   POST   { agendaItemId, services: [...] }                 add one or several
 *   PATCH  { id, action: 'update', service }                 full edit
 *   PATCH  { id, action: 'status', status, confirmationRef } pipeline step
 *   PATCH  { id, action: 'move', agendaItemId }              onto another movement
 *   DELETE ?id=…
 *
 * Vietnam bookings only. Writes need `agenda:edit`, touch only this booking's
 * rows in `agenda_item_services`, and are written to the booking log. Nothing
 * is sent to any supplier from here.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import type { UserRole } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { canSeeAllCountries, hasPermission } from '@/lib/rbac'
import { isInCountryScope } from '@/lib/country-detection'
import { isAssignLocked, assignLockMessage } from '@/lib/booking-assign-lock'
import { logBookingEvent } from '@/lib/booking-logs'
import {
  STATUS_CONFIG, isServiceKind, isServiceStatus, sanitiseServiceInput, type ServiceInput,
} from '@/lib/vn-services/shared'
import {
  createServices, deleteService, findMovement, isMissingTable, loadServices, moveService,
  providerSuggestions, serviceLogLine, setServiceStatus, updateService,
} from '@/lib/vn-services/server'

export const dynamic = 'force-dynamic'

const NOT_INSTALLED =
  'VN services are not set up on this database yet — run prisma/sql/apply-vn-agenda-services.sh. Nothing was changed.'

const MAX_PER_REQUEST = 20

async function guard(ref: string, need: 'agenda:read' | 'agenda:edit') {
  const session = await getServerSession(authOptions)
  if (!session) return { error: buildApiError('Unauthorized', 401) } as const
  const role = session.user.role as UserRole
  if (!hasPermission(role, need)) return { error: buildApiError('Forbidden', 403) } as const

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    select: { id: true, bookingRef: true, status: true, operationCountry: true },
  })
  if (!booking) return { error: buildApiError('Booking not found', 404) } as const

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as never) && userCountry && userCountry !== 'ALL'
    && !isInCountryScope(booking.operationCountry, userCountry)) {
    return { error: buildApiError('Forbidden', 403) } as const
  }
  const isVietnam = booking.operationCountry === 'VIETNAM' || (!booking.operationCountry && /^VN/i.test(booking.bookingRef))
  if (!isVietnam) return { error: buildApiError('VN services are for Vietnam bookings only', 400) } as const

  return { session, booking, actor: { id: session.user.id, name: session.user.name } } as const
}

export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await guard(params.ref, 'agenda:read')
  if ('error' in g) return g.error

  const sp = req.nextUrl.searchParams
  if (sp.has('providers')) {
    const k = sp.get('providers')
    return buildApiSuccess(await providerSuggestions(isServiceKind(k) ? k : null, sp.get('q') ?? ''))
  }

  const items = await prisma.agendaItem.findMany({
    where: { agenda: { bookingId: g.booking.id } },
    select: { id: true, date: true, location: true, toPoint: true, serviceType: true, sortOrder: true },
    orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
  })
  try {
    const { byItem, unplaced, installed } = await loadServices(g.booking.bookingRef, items)
    return buildApiSuccess({ installed, byItem, unplaced })
  } catch (err) {
    console.error('[vn-services GET] failed:', err)
    return buildApiError('Could not load VN services', 500)
  }
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await guard(params.ref, 'agenda:edit')
  if ('error' in g) return g.error
  if (isAssignLocked(g.booking.status)) return buildApiError(assignLockMessage(g.booking.status, g.booking.bookingRef), 409)

  const body = await req.json().catch(() => ({})) as { agendaItemId?: unknown; services?: unknown }
  if (typeof body.agendaItemId !== 'string' || !body.agendaItemId) {
    return buildApiError('Save the chart first — this movement has no id yet')
  }
  const raw = Array.isArray(body.services) ? body.services : []
  if (!raw.length) return buildApiError('Nothing to add')
  if (raw.length > MAX_PER_REQUEST) return buildApiError(`At most ${MAX_PER_REQUEST} services at once`)

  const clean: ServiceInput[] = []
  for (let i = 0; i < raw.length; i++) {
    const res = sanitiseServiceInput(raw[i])
    if (!res.ok) return buildApiError(raw.length > 1 ? `Row ${i + 1}: ${res.error}` : res.error)
    clean.push(res.value)
  }

  const movement = await findMovement(g.booking.bookingRef, body.agendaItemId)
  if (!movement) return buildApiError('That movement is no longer on the chart — reload the page', 409)

  try {
    const created = await createServices(g.booking.bookingRef, movement, clean, g.actor)
    await logBookingEvent({
      bookingRef: g.booking.bookingRef, section: 'agenda', action: 'vn_service_add',
      summary: created.length === 1
        ? `VN service added: ${serviceLogLine(created[0])}`
        : `${created.length} VN services added: ${created.map(c => c.title).join(', ')}`,
      actor: g.actor,
    })
    return buildApiSuccess(created, created.length === 1 ? 'Service added' : `${created.length} services added`)
  } catch (err) {
    if (isMissingTable(err)) return buildApiError(NOT_INSTALLED, 503)
    console.error('[vn-services POST] failed:', err)
    return buildApiError('Could not add the service', 500)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await guard(params.ref, 'agenda:edit')
  if ('error' in g) return g.error

  const body = await req.json().catch(() => ({})) as {
    id?: unknown; action?: unknown; service?: unknown; status?: unknown; confirmationRef?: unknown; agendaItemId?: unknown
  }
  if (typeof body.id !== 'string' || !body.id) return buildApiError('id is required')
  const ref = g.booking.bookingRef
  const locked = isAssignLocked(g.booking.status)

  try {
    if (body.action === 'status') {
      if (!isServiceStatus(body.status)) return buildApiError('Unknown status')
      // Requested to cancel: cancelling is fine, moving a service forward is not.
      if (locked && body.status !== 'CANCELLED') return buildApiError(assignLockMessage(g.booking.status, ref), 409)
      const conf = body.confirmationRef === undefined ? undefined : (body.confirmationRef ? String(body.confirmationRef) : null)
      const res = await setServiceStatus(ref, body.id, body.status, conf, g.actor)
      if (!res) return buildApiError('Service not found', 404)
      await logBookingEvent({
        bookingRef: ref, section: 'agenda', action: 'vn_service_status',
        summary: `VN service ${STATUS_CONFIG[res.before].label} → ${STATUS_CONFIG[res.after.status].label}: ${serviceLogLine({ ...res.after, status: null })}`,
        changes: [{ field: 'Status', from: STATUS_CONFIG[res.before].label, to: STATUS_CONFIG[res.after.status].label }],
        actor: g.actor,
      })
      return buildApiSuccess(res.after, `Marked ${STATUS_CONFIG[res.after.status].label.toLowerCase()}`)
    }

    if (body.action === 'move') {
      if (typeof body.agendaItemId !== 'string') return buildApiError('agendaItemId is required')
      const movement = await findMovement(ref, body.agendaItemId)
      if (!movement) return buildApiError('That movement is no longer on the chart — reload the page', 409)
      const moved = await moveService(ref, body.id, movement, g.actor)
      if (!moved) return buildApiError('Service not found', 404)
      await logBookingEvent({
        bookingRef: ref, section: 'agenda', action: 'vn_service_move',
        summary: `VN service moved to ${movement.date.toISOString().slice(0, 10)} ${movement.toPoint ?? movement.location ?? ''}: ${serviceLogLine(moved)}`,
        actor: g.actor,
      })
      return buildApiSuccess(moved, 'Service moved')
    }

    if (body.action === 'update') {
      if (locked) return buildApiError(assignLockMessage(g.booking.status, ref), 409)
      const res = sanitiseServiceInput(body.service)
      if (!res.ok) return buildApiError(res.error)
      const updated = await updateService(ref, body.id, res.value, g.actor)
      if (!updated) return buildApiError('Service not found', 404)
      await logBookingEvent({
        bookingRef: ref, section: 'agenda', action: 'vn_service_edit',
        summary: `VN service edited: ${serviceLogLine(updated)}`,
        actor: g.actor,
      })
      return buildApiSuccess(updated, 'Service saved')
    }

    return buildApiError('Unknown action')
  } catch (err) {
    if (isMissingTable(err)) return buildApiError(NOT_INSTALLED, 503)
    console.error('[vn-services PATCH] failed:', err)
    return buildApiError('Could not save the service', 500)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: { ref: string } }) {
  const g = await guard(params.ref, 'agenda:edit')
  if ('error' in g) return g.error
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return buildApiError('id is required')
  try {
    const removed = await deleteService(g.booking.bookingRef, id)
    if (!removed) return buildApiError('Service not found', 404)
    await logBookingEvent({
      bookingRef: g.booking.bookingRef, section: 'agenda', action: 'vn_service_delete',
      summary: `VN service removed: ${serviceLogLine(removed)}`,
      actor: g.actor,
    })
    return buildApiSuccess({ id }, 'Service removed')
  } catch (err) {
    if (isMissingTable(err)) return buildApiError(NOT_INSTALLED, 503)
    console.error('[vn-services DELETE] failed:', err)
    return buildApiError('Could not remove the service', 500)
  }
}
