/**
 * Tour Missing Details — one booking.
 *
 * GET                       state, timeline, thread messages, link, recipients, mail preview
 * POST { action }
 *   'send'      { email?, whatsapp? }   ask now (first mail or reminder in the thread)
 *   'pause' | 'resume'                  stop / restart the automatic reminders for this booking
 *   'check-replies'                     read new replies with AI now
 *   'apply-suggestion' { id, details? } apply a queued AI suggestion (optionally edited)
 *   'dismiss-suggestion' { id }
 *   'apply' { details }                 staff types the details in directly
 */
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { buildApiError, buildApiSuccess } from '@/lib/utils'
import { reconfirmViewer } from '@/lib/reconfirmation/session'
import { loadMdBooking, detectFor, extraNumbersOf, todayIn } from '@/lib/missing-details/collect'
import { previewOutreach, sendOutreach, sendAck } from '@/lib/missing-details/outreach'
import { processBookingReplies, decideSuggestion } from '@/lib/missing-details/ai-reply'
import { applyDetails, sanitiseDetails, hasAnyDetail } from '@/lib/missing-details/apply'
import { event, getMdConfig, getOutreachState, missingDetailsUrl, mutateOutreachState } from '@/lib/missing-details/store'
import { dayDiff, EMPTY_STATE, ymd } from '@/lib/missing-details/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function scoped(ref: string, countries: string[] | null) {
  const b = await loadMdBooking(ref)
  if (!b) return null
  if (countries && !countries.includes(String(b.operationCountry ?? ''))) return null
  return b
}

export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  const ref = decodeURIComponent(params.ref)
  const b = await scoped(ref, viewer.countries)
  if (!b) return buildApiError('Booking not found', 404)

  const cfg = await getMdConfig()
  const extra = await extraNumbersOf(b.bookingRef)
  const { missing, waived } = detectFor(b, cfg, extra)
  const state = (await getOutreachState(b.bookingRef)) ?? { ...EMPTY_STATE }
  const messages = state.threadId
    ? await prisma.mailThreadMessage.findMany({
      where: { threadId: state.threadId },
      orderBy: { sentAt: 'asc' },
      select: { id: true, direction: true, fromAddress: true, fromName: true, toAddresses: true, ccAddresses: true, subject: true, bodyText: true, bodyHtml: true, hasAttachments: true, sentAt: true },
      take: 60,
    }).catch(() => [])
    : []

  const wantPreview = req.nextUrl.searchParams.get('preview') === '1'
  const preview = wantPreview ? await previewOutreach(b.bookingRef).catch(() => null) : null

  return buildApiSuccess({
    booking: {
      bookingRef: b.bookingRef, isNumber: b.isNumber, status: b.status, country: b.operationCountry, agent: b.agent,
      fileHandler: b.fileHandler, leadName: b.passengers[0]?.name ?? null, destination: b.tourDestination,
      arrival: ymd(b.arrivalDate), departure: ymd(b.departureDate),
      daysToGo: dayDiff(todayIn(cfg.timezone), ymd(b.arrivalDate)),
      contactEmail: b.contactEmail, contactWhatsapp: b.contactWhatsapp, contactPhone: b.contactPhone,
      agentEmail: b.agentEmail, agentPhone: b.agentWhatsapp || b.agentPhone,
      flights: b.flights.map(f => ({ ...f, date: ymd(f.date) })),
      stays: b.accommodations.map(a => ({ id: a.id, city: a.city, hotel: a.hotel, checkIn: ymd(a.checkIn), checkOut: ymd(a.checkOut), ownArrangement: a.ownArrangement })),
    },
    missing, waived, state,
    link: missingDetailsUrl(b.bookingRef),
    messages: messages.map(m => ({ ...m, bodyHtml: m.direction === 'OUT' ? m.bodyHtml : '', bodyText: m.bodyText.slice(0, 4000) })),
    preview,
  })
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const viewer = await reconfirmViewer()
  if (viewer instanceof Response) return viewer
  const ref = decodeURIComponent(params.ref)
  const b = await scoped(ref, viewer.countries)
  if (!b) return buildApiError('Booking not found', 404)
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const action = String(body.action ?? '')
  const actor = { id: viewer.id, name: viewer.name }

  try {
    switch (action) {
      case 'send': {
        const cfg = await getMdConfig()
        const channels = {
          email: body.email === undefined ? cfg.channels.email : body.email === true,
          whatsapp: body.whatsapp === undefined ? cfg.channels.whatsapp : body.whatsapp === true,
        }
        if (!channels.email && !channels.whatsapp) return buildApiError('Pick email and/or WhatsApp')
        const r = await sendOutreach(b.bookingRef, { trigger: 'manual', by: viewer.name, channels, cfg })
        if (!r.ok) return buildApiError(r.reason ?? 'Nothing was sent', 422)
        return buildApiSuccess(r, r.reason ?? 'Sent')
      }
      case 'pause':
      case 'resume': {
        const paused = action === 'pause'
        await mutateOutreachState(b.bookingRef, s => ({
          ...s, paused, pausedBy: paused ? viewer.name : null,
          events: [...s.events, event(paused ? 'paused' : 'resumed', paused ? 'Automatic reminders paused' : 'Automatic reminders resumed', viewer.name)],
        }))
        return buildApiSuccess({ paused }, paused ? 'Paused' : 'Resumed')
      }
      case 'check-replies': {
        const r = await processBookingReplies(b.bookingRef, undefined, viewer.name)
        return buildApiSuccess(r, r.newReplies ? `${r.newReplies} new repl${r.newReplies === 1 ? 'y' : 'ies'} read` : 'No new replies')
      }
      case 'apply-suggestion':
      case 'dismiss-suggestion': {
        const id = String(body.id ?? '')
        const r = await decideSuggestion(b.bookingRef, id, action === 'apply-suggestion' ? 'apply' : 'dismiss', actor,
          body.details ? sanitiseDetails(body.details) : undefined)
        return buildApiSuccess(r, action === 'apply-suggestion' ? `Applied ${r.applied.length} item(s)` : 'Dismissed')
      }
      case 'apply': {
        const details = sanitiseDetails(body.details)
        if (!hasAnyDetail(details)) return buildApiError('Nothing to apply')
        const r = await applyDetails(b.bookingRef, details, 'staff', actor)
        await mutateOutreachState(b.bookingRef, s => ({
          ...s, events: [...s.events, event('staff-applied', `Staff added: ${r.applied.join('; ') || 'nothing new'}${r.skipped.length ? ` · skipped: ${r.skipped.join('; ')}` : ''}`, viewer.name, r.applied.length > 0)],
        }))
        if (r.applied.length && body.notify === true) await sendAck(b.bookingRef, r.filled, viewer.name).catch(() => false)
        return buildApiSuccess(r, r.applied.length ? `Saved ${r.applied.length} item(s)` : 'Nothing new was saved')
      }
      default:
        return buildApiError('Unknown action')
    }
  } catch (err) {
    return buildApiError(err instanceof Error ? err.message : 'Failed', 500)
  }
}
