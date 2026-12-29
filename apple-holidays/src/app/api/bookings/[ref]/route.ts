import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isB2cOrigin } from '@/lib/booking-source'
import { getFlightOnlyMark } from '@/lib/b2b-flight-only'
import { buildApiError, buildApiSuccess, computePNLTotals } from '@/lib/utils'
import { hasPermission, canSeeAllCountries } from '@/lib/rbac'
import { isClientPortalUnlocked } from '@/lib/utils'
import { logActivity, ACTION } from '@/lib/activity'
import { getAsExtras } from '@/lib/as-booking-extras'
import { partiesNeedRefresh, refreshBlankPartiesFromFlow } from '@/lib/flow-parties-refresh'
import { requireVerification, bookingTarget, VERIFY_ACTION } from '@/lib/action-verification'
import { detectCountryFromBookingIdentifiers, isInCountryScope } from '@/lib/country-detection'
import {
  PACKAGE_NOTE_FIELDS,
  recordFieldEdits,
  getFieldEdits,
  getPendingConflicts,
  type PackageNoteField,
} from '@/lib/booking-field-edits'
import type { UserRole } from '@prisma/client'
import { checkPhone, guessCountry, phoneProblem } from '@/lib/phone-intl'
import { syncAiCallsPhone, type AiCallSync } from '@/lib/contact-reach'
import { autoEngageGuest, type EngageOutcome } from '@/lib/guest-automation'
import { callsGoToAgent } from '@/lib/guest-route'
import { followCallNumber } from '@/lib/guest-route-sync'
import { logBookingSave, snapshotChildren } from '@/lib/booking-logs-save'
import { logBookingEvent } from '@/lib/booking-logs'
import { readHotelStays, syncHotelNamesToAgenda } from '@/lib/agenda-hotel-name-sync'
import { syncHotelMealsToAgenda, type HotelMealChange } from '@/lib/agenda-hotel-meal-sync'

export const dynamic = 'force-dynamic'
export async function GET(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: params.ref },
    include: {
      passengers: true,
      flights: { orderBy: { date: 'asc' } },
      accommodations: { orderBy: { checkIn: 'asc' } },
      itineraryItems: { orderBy: { dayNo: 'asc' } },
      emergencyContacts: true,
      tourAgenda: {
        include: {
          items: {
            orderBy: [{ date: 'asc' }, { sortOrder: 'asc' }],
            include: { assignment: true, tickets: true },
          },
        },
      },
      pnl: { include: { lineItems: { orderBy: { sortOrder: 'asc' } } } },
      payments: { orderBy: { createdAt: 'desc' } },
      changeRequests: {
        include: { raisedBy: { select: { id: true, name: true, role: true } } },
        orderBy: { createdAt: 'desc' },
      },
      statusEvents: {
        include: { actor: { select: { id: true, name: true, role: true } } },
        orderBy: { createdAt: 'desc' },
      },
      tickets: { orderBy: { createdAt: 'desc' } },
      customerFeedback: { include: { savedBy: { select: { id: true, name: true, role: true } } } },
      guestFeedback: { select: { submittedAt: true } },
      versions: { orderBy: { versionNo: 'desc' } },
      createdBy: { select: { id: true, name: true, role: true } },
    },
  })

  if (!booking) return buildApiError('Booking not found', 404)

  // Repair legacy rows where the country was inferred from the wrong field.
  // AppleSystem's IS number is authoritative: VN… always belongs to Vietnam.
  const detectedCountry = detectCountryFromBookingIdentifiers(booking.bookingRef, booking.isNumber)
  if (detectedCountry && booking.operationCountry !== detectedCountry) {
    await prisma.booking.update({
      where: { id: booking.id },
      data: { operationCountry: detectedCountry },
    })
    booking.operationCountry = detectedCountry
  }

  const userCountry = session.user.country as string | undefined
  if (role !== 'CLIENT' && !canSeeAllCountries(role, userCountry as any) && userCountry && userCountry !== 'ALL') {
    if (!isInCountryScope(booking.operationCountry, userCountry)) {
      return buildApiError('Forbidden', 403)
    }
  }

  if (role === 'CLIENT') {
    if (booking.clientUserId !== session.user.id) return buildApiError('Forbidden', 403)
    if (!isClientPortalUnlocked(booking.arrivalDate)) return buildApiError('Client portal not yet available', 403)
  }

  let responseData: Record<string, unknown> = { ...booking }
  // Strip the heavy docSnapshot from the versions list — only metadata is needed
  // to render the version selector. Full snapshots are fetched on demand.
  responseData.versions = (booking.versions ?? []).map(v => ({
    versionNo:     v.versionNo,
    source:        v.source,
    amendmentNote: v.amendmentNote,
    createdAt:     v.createdAt,
    isActive:      v.versionNo === booking.version,
  }))
  if ((role === 'GT_USER' || role === 'GT_VN_USER') && !isClientPortalUnlocked(booking.arrivalDate)) {
    responseData.pnl = null
  }

  if (responseData.pnl && (booking as Record<string, unknown>).pnl) {
    responseData.pnl = computePNLTotals(
      (booking as Record<string, unknown>).pnl as Parameters<typeof computePNLTotals>[0]
    )
  }

  // Determine PNL source: MAIL (from P&L mailbox), DRIVE (OneDrive), INTERNAL (manual)
  let pnlSource: 'MAIL' | 'DRIVE' | 'INTERNAL' | null = null
  if ((booking as Record<string, unknown>).pnl) {
    const pnlRaw = (booking as Record<string, unknown>).pnl as { sourceDocUrl?: string | null } | null
    if (pnlRaw?.sourceDocUrl && /sharepoint|onedrive/i.test(pnlRaw.sourceDocUrl)) {
      pnlSource = 'DRIVE'
    } else {
      const numericPart = params.ref.replace(/[^0-9]/g, '')
      const pnlMail = await prisma.mailMessage.findFirst({
        where: {
          mailboxKind: 'PNL',
          status: { in: ['PROCESSED', 'WAITING'] },
          OR: [
            { bookingRef: params.ref },
            ...(numericPart.length >= 4 ? [{ bookingRef: { contains: numericPart } }] : []),
          ],
        },
        select: { id: true },
      })
      pnlSource = pnlMail ? 'MAIL' : 'INTERNAL'
    }
  }
  responseData.pnlSource = pnlSource

  // Store orders are refreshed from the store, not AppleSystem — the page uses
  // this to show "Update Booking" instead of "Fetch Data from API". Judged on
  // every importer marker, so a B2C booking whose agent was overwritten still
  // counts. Uses data already loaded above; no extra query.
  responseData.isB2c = isB2cOrigin({
    agent: booking.agent,
    pnlData: booking.pnl?.isPnlData,
    statusNotes: booking.statusEvents.map((e) => e.note),
  })
  // Special B2B flight-only booking (agent-portal flight order) — header badge.
  // One indexed key read, B2C only; the mark is written by the B2C import.
  responseData.b2bFlightOnly = responseData.isB2c
    ? (await getFlightOnlyMark(params.ref).catch(() => null))?.flightOnly === true
    : false

  // Which package/notes fields were edited by hand, and whether a sync is
  // waiting on a replace/skip decision for any of them. Staff-only — a client
  // has no use for the provenance of the text and never resolves a conflict.
  if (role !== 'CLIENT') {
    const [noteFieldEdits, notePendingConflicts, asExtras] = await Promise.all([
      getFieldEdits(params.ref),
      getPendingConflicts(params.ref),
      getAsExtras(params.ref),
    ])
    responseData.noteFieldEdits = noteFieldEdits
    responseData.notePendingConflicts = notePendingConflicts
    // AppleSystem agent id / sales person / day routes (no columns for them).
    responseData.asExtras = asExtras

    // Agent ID / Sales Person / Guest still blank (n8n Small & Medium quotes
    // get them typed on the AI Quotation side after OPS imported the booking)
    // → ask Flow again. Blanks only, throttled, never fails the page; a slow
    // answer finishes in the background and shows on the next load.
    if (!responseData.isB2c) {
      const lead = booking.passengers.find((p) => p.isLead) ?? null
      const refreshInput = {
        bookingRef: params.ref,
        cntlNumber: booking.cntlNumber,
        extras: asExtras,
        lead: lead ? { id: lead.id, name: lead.name } : null,
      }
      if (partiesNeedRefresh(refreshInput)) {
        const refreshed = await Promise.race([
          refreshBlankPartiesFromFlow(refreshInput),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ])
        if (refreshed?.extras) responseData.asExtras = refreshed.extras
        if (refreshed?.leadName && lead) {
          responseData.passengers = booking.passengers.map((p) =>
            p.id === lead.id ? { ...p, name: refreshed.leadName } : p,
          )
        }
      }
    }
  }

  return buildApiSuccess(responseData)
}

export async function PUT(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  const isSuperAdmin = ['SUPER_ADMIN', 'ULTRA_SUPER_ADMIN'].includes(role)
  // GT, BT, TE, GT_TE can edit accommodation/vehicle fields during change requests
  const canEdit = isSuperAdmin || hasPermission(role, 'booking:edit') ||
    ['GT_USER', 'BT_USER', 'TE_USER', 'GT_TE_USER'].includes(role)

  // Vietnam Ground (Limited) is not a booking editor, but it does own two live
  // operations jobs: keeping the traveller's contact number right and keeping
  // the passenger list / meal preferences right. It reaches this route for
  // exactly those fields and is refused everything else, so the narrow surface
  // the booking page shows it cannot be widened by hand-crafting a payload.
  // Keep in step with `canEditContacts` / `canEditPassengers` on the page.
  const isVnGroundLimited = role === 'GT_VN_USER'
  if (!canEdit && !isVnGroundLimited) return buildApiError('Forbidden', 403)

  const booking = await prisma.booking.findUnique({ where: { bookingRef: params.ref } })
  if (!booking) return buildApiError('Booking not found', 404)

  const userCountry = session.user.country as string | undefined
  if (!canSeeAllCountries(role, userCountry as any) && userCountry && userCountry !== 'ALL' && !isInCountryScope(booking.operationCountry, userCountry)) {
    return buildApiError('Forbidden', 403)
  }

  const body = await req.json()

  if (isVnGroundLimited) {
    const VN_GROUND_FIELDS = new Set([
      'agentEmail', 'agentPhone', 'agentWhatsapp', 'agentAddress',
      'contactEmail', 'contactPhone', 'contactWhatsapp', 'contactAddress',
      'passengerUpdates', 'passengerAdds', 'passengerDeletes',
    ])
    const rejected = Object.keys(body as Record<string, unknown>)
      .filter(k => (body as Record<string, unknown>)[k] !== undefined && !VN_GROUND_FIELDS.has(k))
    if (rejected.length > 0) {
      return buildApiError(
        `Vietnam Ground can only change contact details and passengers — not ${rejected.join(', ')}`,
        403,
      )
    }
  }

  const {
    agentBookingId, cntlNumber, agent, fileHandler,
    arrivalDate, departureDate, paxAdults, paxChildren, paxInfants,
    quotedTotal, currency, terms, exclusions, policyNotes,
    amendmentNote,
    // Additional TC sections
    valueAddedServices, packageIncludes, packageExcludes,
    importantNotes, tips, otherNote, clientRequest,
    // TC identifier fields (editable by BT/GT/SA)
    isNumber,
    // Contact info fields (editable at any booking status)
    agentEmail, agentPhone, agentWhatsapp, agentAddress,
    contactEmail, contactPhone, contactWhatsapp, contactAddress,
    // Country (always editable)
    operationCountry,
    // Super Admin can also replace passengers, flights, accommodations
    passengers, flights, accommodations,
    // GT/BT/TE can update passenger details
    passengerUpdates,
    // GT/BT/TE can add/remove passengers
    passengerAdds, passengerDeletes,
    // GT/BT/TE can update accommodation room types and vehicle changes
    accommodationUpdates,
    // GT/BT/TE can delete accommodations
    accommodationDeletes,
    // GT/BT/TE can add new accommodations to a booking
    accommodationAdds,
    // TE/BT/SUPER_ADMIN can update individual flights (cancellations, reschedules)
    flightUpdates, flightAdds, flightDeletes,
  } = body

  // Flight updates are allowed at any booking status for emergency situations (cancelled/missing flights)
  const isFlightOnlyUpdate = (flightUpdates || flightAdds || flightDeletes) &&
    !agentBookingId && !agent && !fileHandler && !arrivalDate && !departureDate &&
    !paxAdults && !paxChildren && !paxInfants && !quotedTotal && !currency && !terms && !exclusions &&
    !policyNotes && !amendmentNote && !passengers && !passengerUpdates && !passengerAdds && !passengerDeletes &&
    !flights && !accommodations && !accommodationUpdates && !accommodationDeletes && !accommodationAdds

  // Contact info, country, and TC identifier updates are allowed at any booking status
  const isContactOnlyUpdate = (agentEmail !== undefined || agentPhone !== undefined || agentWhatsapp !== undefined || agentAddress !== undefined ||
    contactEmail !== undefined || contactPhone !== undefined || contactWhatsapp !== undefined || contactAddress !== undefined ||
    operationCountry !== undefined || isNumber !== undefined || agentBookingId !== undefined || cntlNumber !== undefined) &&
    !agent && !fileHandler && !arrivalDate && !departureDate &&
    !paxAdults && !paxChildren && !paxInfants && !quotedTotal && !currency && !terms && !exclusions &&
    !policyNotes && !amendmentNote && !passengers && !passengerUpdates && !passengerAdds && !passengerDeletes &&
    !flights && !accommodations &&
    !accommodationUpdates && !accommodationDeletes && !accommodationAdds && !flightUpdates && !flightAdds && !flightDeletes

  if (!isFlightOnlyUpdate && !isContactOnlyUpdate && !isSuperAdmin && !['DRAFT', 'CHANGE_REQUESTED', 'GT_REVIEW', 'GT_VERIFIED', 'BT_CONFIRMED', 'OPERATIONS_READY'].includes(booking.status)) {
    return buildApiError('Booking cannot be edited in current state')
  }

  // ── Phone / WhatsApp validation ─────────────────────────────────────────
  // These numbers drive the daily trip plan, feedback request and AI calls, so
  // a changed one must carry its country code. Unchanged legacy values are let
  // through (saving the email must not fail on an old agent landline).
  // WhatsApp is stored digits-only ("919535250259"), phone as "+91 9535250259".
  const phoneHint = guessCountry(booking.contactCountry)
  const phoneFields = { agentPhone, agentWhatsapp, contactPhone, contactWhatsapp } as Record<string, unknown>
  const phoneLabels: Record<string, string> = {
    agentPhone: 'Agent phone', agentWhatsapp: 'Agent WhatsApp',
    contactPhone: 'Guest phone', contactWhatsapp: 'Guest WhatsApp',
  }
  const cleanPhones: Record<string, string | null | undefined> = {}
  for (const [field, raw] of Object.entries(phoneFields)) {
    if (raw === undefined) { cleanPhones[field] = undefined; continue }
    const text = raw === null ? '' : String(raw).trim()
    const before = String((booking as unknown as Record<string, unknown>)[field] ?? '').trim()
    if (!text) { cleanPhones[field] = null; continue }
    const v = checkPhone(text, phoneHint)
    if (v.state !== 'valid') {
      if (text === before) { cleanPhones[field] = text; continue }
      return buildApiError(`${phoneLabels[field]}: ${phoneProblem(v)}`)
    }
    cleanPhones[field] = field.endsWith('Whatsapp') ? v.digits : v.pretty
  }

  // What the passengers / flights / hotels looked like before this save — for the
  // Booking Logs ("removed: TG330 HYD→BKK"). Read-only; skipped when untouched.
  const touchesChildren = ['passengers', 'passengerUpdates', 'passengerDeletes', 'flights', 'flightUpdates', 'flightDeletes',
    'accommodations', 'accommodationUpdates', 'accommodationDeletes'].some(k => (body as Record<string, unknown>)[k] !== undefined)
  const beforeChildren = touchesChildren ? await snapshotChildren(booking.id).catch(() => null) : null

  const updated = await prisma.booking.update({
    where: { bookingRef: params.ref },
    data: {
      ...(agentBookingId !== undefined && { agentBookingId }),
      ...(cntlNumber    !== undefined && { cntlNumber }),
      ...(isNumber      !== undefined && { isNumber }),
      ...(agent !== undefined && { agent }),
      ...(fileHandler !== undefined && { fileHandler }),
      ...(arrivalDate !== undefined && { arrivalDate: new Date(arrivalDate) }),
      ...(departureDate !== undefined && { departureDate: new Date(departureDate) }),
      ...(paxAdults !== undefined && { paxAdults: Number(paxAdults) }),
      ...(paxChildren !== undefined && { paxChildren: Number(paxChildren) }),
      ...(paxInfants !== undefined && { paxInfants: Number(paxInfants) }),
      ...(quotedTotal !== undefined && { quotedTotal: Number(quotedTotal) }),
      ...(currency !== undefined && { currency }),
      ...(terms !== undefined && { terms }),
      ...(exclusions !== undefined && { exclusions }),
      ...(policyNotes !== undefined && { policyNotes }),
      ...(amendmentNote !== undefined && { amendmentNote }),
      ...(valueAddedServices !== undefined && { valueAddedServices }),
      ...(packageIncludes    !== undefined && { packageIncludes }),
      ...(packageExcludes    !== undefined && { packageExcludes }),
      ...(importantNotes     !== undefined && { importantNotes }),
      ...(tips               !== undefined && { tips }),
      ...(otherNote          !== undefined && { otherNote }),
      ...(clientRequest      !== undefined && { clientRequest }),
      ...(agentEmail !== undefined && { agentEmail }),
      ...(cleanPhones.agentPhone !== undefined && { agentPhone: cleanPhones.agentPhone }),
      ...(cleanPhones.agentWhatsapp !== undefined && { agentWhatsapp: cleanPhones.agentWhatsapp }),
      ...(agentAddress !== undefined && { agentAddress }),
      ...(contactEmail !== undefined && { contactEmail }),
      ...(cleanPhones.contactPhone !== undefined && { contactPhone: cleanPhones.contactPhone }),
      ...(cleanPhones.contactWhatsapp !== undefined && { contactWhatsapp: cleanPhones.contactWhatsapp }),
      ...(contactAddress !== undefined && { contactAddress }),
      ...(operationCountry !== undefined && { operationCountry }),
      ...(isSuperAdmin && { version: { increment: 1 } }),
    },
  })

  // Mark whichever package/notes fields this save actually changed as
  // hand-edited, so the next AppleSystem sync asks before overwriting them
  // instead of silently winning. Marks live in `system_settings` (no schema
  // change), and a failure here must never lose the save that already
  // succeeded — it only costs the overwrite protection on that field.
  const noteEdits = PACKAGE_NOTE_FIELDS.flatMap((field) => {
    const next = (body as Record<string, unknown>)[field]
    if (next === undefined) return []
    const value = next === null || next === '' ? null : String(next)
    const before = (booking as unknown as Record<string, unknown>)[field]
    const prev = before === null || before === undefined || before === '' ? null : String(before)
    if (value === prev) return []
    return [{ field: field as PackageNoteField, value }]
  })
  if (noteEdits.length > 0) {
    await recordFieldEdits(
      params.ref,
      noteEdits,
      session.user.name || session.user.email || 'Unknown user',
    ).catch((err) => {
      console.error('[booking PUT] could not record note field edits:', err instanceof Error ? err.message : err)
    })
  }

  // Super Admin bulk replace passengers/flights/accommodations
  if (isSuperAdmin && passengers) {
    await prisma.passenger.deleteMany({ where: { bookingId: booking.id } })
    if (passengers.length > 0) {
      await prisma.passenger.createMany({
        data: passengers.map((p: Record<string, unknown>) => ({ ...p, bookingId: booking.id })),
      })
    }
  }

  if (passengerDeletes && Array.isArray(passengerDeletes) && passengerDeletes.length > 0) {
    await prisma.passenger.deleteMany({
      where: {
        bookingId: booking.id,
        id: { in: passengerDeletes as string[] },
      },
    })
  }

  if (passengerUpdates && Array.isArray(passengerUpdates)) {
    for (const upd of passengerUpdates as Record<string, unknown>[]) {
      if (!upd.id) continue
      await prisma.passenger.update({
        where: { id: upd.id as string },
        data: {
          ...(upd.name !== undefined && { name: upd.name as string }),
          ...(upd.type !== undefined && { type: upd.type as 'ADULT' | 'CHILD' }),
          ...(upd.age !== undefined && { age: upd.age === null || upd.age === '' ? null : Number(upd.age) }),
          ...(upd.passport !== undefined && { passport: upd.passport as string | null }),
          ...(upd.nationality !== undefined && { nationality: upd.nationality as string | null }),
          ...(upd.contact !== undefined && { contact: upd.contact as string | null }),
          ...(upd.isLead !== undefined && { isLead: Boolean(upd.isLead) }),
        },
      })
    }
  }

  if (passengerAdds && Array.isArray(passengerAdds) && passengerAdds.length > 0) {
    await prisma.passenger.createMany({
      data: (passengerAdds as Record<string, unknown>[]).map(p => ({
        bookingId: booking.id,
        name: (p.name as string) || '',
        type: (p.type as 'ADULT' | 'CHILD') || 'ADULT',
        age: p.age === null || p.age === '' || p.age === undefined ? null : Number(p.age),
        passport: (p.passport as string) || null,
        nationality: (p.nationality as string) || null,
        contact: (p.contact as string) || null,
        isLead: Boolean(p.isLead),
      })),
    })
  }

  if (isSuperAdmin && flights) {
    await prisma.flight.deleteMany({ where: { bookingId: booking.id } })
    if (flights.length > 0) {
      await prisma.flight.createMany({
        data: flights.map((f: Record<string, unknown>) => ({
          ...f,
          bookingId: booking.id,
          date: f.date ? new Date(f.date as string) : new Date(),
        })),
      })
    }
  }

  // Hotels as they were before any write below — the movement chart keeps its
  // own copy of the names (see lib/agenda-hotel-name-sync).
  const staysBefore = accommodations || accommodationUpdates || accommodationDeletes || accommodationAdds
    ? await readHotelStays(booking.id)
    : null

  if (isSuperAdmin && accommodations) {
    await prisma.accommodation.deleteMany({ where: { bookingId: booking.id } })
    if (accommodations.length > 0) {
      await prisma.accommodation.createMany({
        data: accommodations.map((a: Record<string, unknown>) => ({
          ...a,
          bookingId: booking.id,
          checkIn: a.checkIn ? new Date(a.checkIn as string) : new Date(),
          checkOut: a.checkOut ? new Date(a.checkOut as string) : new Date(),
        })),
      })
    }
  }

  // Hotel meal plans as they were before this save — the movement chart keeps
  // its own copy, which is brought in line after the writes below.
  const touchesHotels = Array.isArray(accommodationUpdates) || Array.isArray(accommodationDeletes)
    || (Array.isArray(accommodationAdds) && accommodationAdds.length > 0)
  const hotelsBefore = touchesHotels
    ? await prisma.accommodation.findMany({
        where: { bookingId: booking.id },
        select: { id: true, hotel: true, checkIn: true, checkOut: true, mealType: true },
      })
    : []

  // GT/BT/TE can update individual accommodation rooms (partial update by id)
  if (accommodationUpdates && Array.isArray(accommodationUpdates)) {
    for (const upd of accommodationUpdates as Record<string, unknown>[]) {
      if (!upd.id) continue
      await prisma.accommodation.update({
        where: { id: upd.id as string },
        data: {
          ...(upd.hotel !== undefined && { hotel: upd.hotel as string }),
          ...(upd.roomType !== undefined && { roomType: upd.roomType as string }),
          ...(upd.address !== undefined && { address: upd.address as string }),
          ...(upd.contact !== undefined && { contact: upd.contact as string }),
          ...(upd.mealType !== undefined && { mealType: String(upd.mealType ?? '').trim() || null }),
          // Who holds the reservation — drives whether pre-checking is required.
          ...(typeof upd.ownArrangement === 'boolean' && { ownArrangement: upd.ownArrangement }),
        },
      })
    }
  }

  // GT/BT/TE can delete accommodations by id
  if (accommodationDeletes && Array.isArray(accommodationDeletes) && accommodationDeletes.length > 0) {
    await prisma.accommodation.deleteMany({
      where: {
        bookingId: booking.id,
        id: { in: accommodationDeletes as string[] },
      },
    })
  }

  // GT/BT/TE can add new accommodations
  if (accommodationAdds && Array.isArray(accommodationAdds) && accommodationAdds.length > 0) {
    await prisma.accommodation.createMany({
      data: (accommodationAdds as Record<string, unknown>[]).map(a => ({
        bookingId: booking.id,
        city:     (a.city as string) || '',
        hotel:    (a.hotel as string) || '',
        checkIn:  a.checkIn  ? new Date(a.checkIn  as string) : new Date(),
        checkOut: a.checkOut ? new Date(a.checkOut as string) : new Date(),
        nights:   typeof a.nights === 'number' ? a.nights : Number(a.nights ?? 1),
        roomType: (a.roomType as string) || null,
        mealType: (a.mealType as string) || null,
        address:  (a.address  as string) || null,
        contact:  (a.contact  as string) || null,
        ownArrangement: a.ownArrangement === true,
      })),
    })
  }

  // A hotel changed → the movements naming the old one show the new one. Runs
  // before the meal sync, which looks for movements that name the hotel.
  const agendaHotels = staysBefore
    ? await syncHotelNamesToAgenda(booking.id, params.ref, staysBefore,
        { id: session.user.id, name: session.user.name || session.user.email || null })
    : { changed: 0, held: false }

  // A meal plan added, changed or removed on a hotel → the movement chart's
  // meal plans for those stay days follow (see lib/agenda-hotel-meal-sync).
  let agendaMealsSynced = 0
  if (touchesHotels) {
    const deleted = new Set(Array.isArray(accommodationDeletes) ? accommodationDeletes as string[] : [])
    const beforeById = new Map(hotelsBefore.map(h => [h.id, h]))
    const hotelsAfter = await prisma.accommodation.findMany({
      where: { bookingId: booking.id },
      select: { id: true, hotel: true, checkIn: true, checkOut: true, mealType: true },
    })
    const mealChanges: HotelMealChange[] = [
      ...hotelsBefore.filter(h => deleted.has(h.id)).map(h => ({
        hotel: h.hotel, checkIn: h.checkIn, checkOut: h.checkOut, before: h.mealType, after: null,
      })),
      ...hotelsAfter.map(h => ({
        hotel: h.hotel, checkIn: h.checkIn, checkOut: h.checkOut,
        before: beforeById.get(h.id)?.mealType ?? null, after: h.mealType,
      })),
    ]
    agendaMealsSynced = await syncHotelMealsToAgenda(booking.id, params.ref, mealChanges,
      { id: session.user.id, name: session.user.name || session.user.email || null })
  }

  // TE/BT/SUPER_ADMIN: update individual flights (reschedule, cancellation, missing flights)
  if (flightDeletes && Array.isArray(flightDeletes)) {
    for (const id of flightDeletes as string[]) {
      await prisma.flight.deleteMany({ where: { id, bookingId: booking.id } })
    }
  }

  if (flightUpdates && Array.isArray(flightUpdates)) {
    for (const upd of flightUpdates as Record<string, unknown>[]) {
      if (!upd.id) continue
      await prisma.flight.update({
        where: { id: upd.id as string },
        data: {
          ...(upd.flightNo !== undefined && { flightNo: upd.flightNo as string }),
          ...(upd.date !== undefined && { date: new Date(upd.date as string) }),
          ...(upd.fromApt !== undefined && { fromApt: upd.fromApt as string }),
          ...(upd.depTime !== undefined && { depTime: upd.depTime as string }),
          ...(upd.toApt !== undefined && { toApt: upd.toApt as string }),
          ...(upd.arrTime !== undefined && { arrTime: upd.arrTime as string }),
          ...(upd.airline !== undefined && { airline: upd.airline as string }),
          ...(upd.notes !== undefined && { notes: upd.notes as string }),
        },
      })
    }
  }

  if (flightAdds && Array.isArray(flightAdds) && flightAdds.length > 0) {
    await prisma.flight.createMany({
      data: (flightAdds as Record<string, unknown>[]).map(f => ({
        bookingId: booking.id,
        flightNo: f.flightNo as string,
        date: f.date ? new Date(f.date as string) : new Date(),
        fromApt: f.fromApt as string,
        depTime: f.depTime as string,
        toApt: f.toApt as string,
        arrTime: f.arrTime as string,
        airline: (f.airline as string) ?? null,
        notes: (f.notes as string) ?? null,
      })),
    })
  }

  await logActivity({
    userId: session.user.id,
    action: ACTION.BOOKING_UPDATED,
    entityType: 'Booking',
    entityId: params.ref,
    details: { fields: Object.keys(body), role, logged: true },
  })
  await logBookingSave({
    bookingRef: params.ref,
    before: booking as unknown as Record<string, unknown>,
    beforeChildren,
    body: body as Record<string, unknown>,
    saved: updated as unknown as Record<string, unknown>,
    actor: { id: session.user.id, name: session.user.name || session.user.email || null },
  })

  // The guest's WhatsApp moved → keep the AI-call service dialling the guest.
  // Daily plan + feedback read the booking live, so they follow automatically.
  let aiCallsSync: AiCallSync | null = null
  let guestEngage: EngageOutcome | null = null
  const nextWa = cleanPhones.contactWhatsapp
  // AI calls set to the agent (Agent Contact card): they follow the AGENT's
  // number, and a guest-number edit must not pull them back to the guest.
  const routedToAgent = await callsGoToAgent(params.ref)
  if (routedToAgent) {
    const follow = await followCallNumber({
      bookingRef: params.ref,
      before: booking, after: updated,
      routedBefore: true, routedAfter: true,
      actor: session.user.name || session.user.email || 'booking page',
    })
    aiCallsSync = follow.aiCallsSync
    guestEngage = follow.guestEngage
    if (aiCallsSync?.result === 'updated') {
      await logActivity({
        userId: session.user.id,
        action: ACTION.BOOKING_UPDATED,
        entityType: 'Booking',
        entityId: params.ref,
        details: { aiCallsPhone: { from: aiCallsSync.from, to: aiCallsSync.to }, routedToAgent: true, role },
      })
    }
  } else if (nextWa && nextWa !== (booking.contactWhatsapp ?? '').replace(/\D/g, '') && checkPhone(nextWa).state === 'valid') {
    aiCallsSync = await syncAiCallsPhone({
      bookingRef: params.ref,
      nextDigits: nextWa,
      previous: [booking.contactWhatsapp, booking.contactPhone],
    })
    // New guest number → ask the guest to allow calls, then register AI calls;
    // reminders follow from the scheduler. Never fails the save.
    guestEngage = await autoEngageGuest({
      bookingRef: params.ref,
      actor: session.user.name || session.user.email || 'booking page',
      trigger: 'number-assigned',
    }).catch((err): EngageOutcome => ({ status: 'skipped', reason: err instanceof Error ? err.message : String(err) }))
    if (aiCallsSync.result === 'updated') {
      await logActivity({
        userId: session.user.id,
        action: ACTION.BOOKING_UPDATED,
        entityType: 'Booking',
        entityId: params.ref,
        details: { aiCallsPhone: { from: aiCallsSync.from, to: aiCallsSync.to }, role },
      })
    }
  }

  return buildApiSuccess({ ...updated, aiCallsSync, guestEngage, agendaMealsSynced, agendaHotels }, 'Booking updated')
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { ref: string } },
) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)

  const role = session.user.role as UserRole
  if (role !== 'SUPER_ADMIN' && role !== 'ULTRA_SUPER_ADMIN') return buildApiError('Only Super Admin can delete bookings', 403)

  const booking = await prisma.booking.findUnique({ where: { bookingRef: params.ref } })
  if (!booking) return buildApiError('Booking not found', 404)

  // Two-step verification. A delete takes the passengers, flights, hotels,
  // agenda and PNL with it, so the code emailed to the signed-in user has to
  // come back here before a single row is touched.
  const body = await req.json().catch(() => ({}))
  const unverified = await requireVerification(body, {
    userId: session.user.id,
    action: VERIFY_ACTION.BOOKING_DELETE,
    target: bookingTarget(params.ref),
  })
  if (unverified) return unverified

  await prisma.booking.delete({ where: { bookingRef: params.ref } })

  await logActivity({
    userId: session.user.id,
    action: ACTION.BOOKING_DELETED,
    entityType: 'Booking',
    entityId: params.ref,
    details: { bookingRef: params.ref, status: booking.status, logged: true },
  })
  await logBookingEvent({
    bookingRef: params.ref, section: 'overview', action: 'deleted', summary: 'Booking deleted',
    reason: `Status was ${booking.status}`,
    actor: { id: session.user.id, name: session.user.name || session.user.email || null },
  })

  return buildApiSuccess(null, 'Booking permanently deleted')
}
