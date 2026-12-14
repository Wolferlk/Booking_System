/**
 * Public (no login) — the guest's "add missing details" form.
 *
 * Access is the signed `?t=` token (HMAC of the ref, store.ts), as for the trip
 * portal and feedback links. The GET returns only what the form needs: first
 * name, dates and the list of what is missing — never the contact details or
 * anything else already on the booking.
 *
 * POST { details } → applyDetails('guest-link'): fill blanks only, flights added
 * inside the trip window, hotel names only on own-arrangement stays still
 * waiting for one. A thank-you then goes into the booking's mail thread.
 */
import { NextRequest, NextResponse } from 'next/server'
import { loadMdBooking, detectFor, extraNumbersOf, todayIn } from '@/lib/missing-details/collect'
import { applyDetails, hasAnyDetail, sanitiseDetails } from '@/lib/missing-details/apply'
import { sendAck } from '@/lib/missing-details/outreach'
import { event, getMdConfig, getOutreachState, mutateOutreachState, verifyMissingDetailsToken } from '@/lib/missing-details/store'
import { dayDiff, ymd } from '@/lib/missing-details/shared'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_SUBMITS = 40
const json = (data: unknown, status = 200) => NextResponse.json(data, { status })

async function gate(req: NextRequest, ref: string) {
  const token = req.nextUrl.searchParams.get('t')
  if (!verifyMissingDetailsToken(ref, token)) return null
  const b = await loadMdBooking(ref)
  if (!b || ['CANCELLED', 'PENDING_CANCELLATION', 'DRAFT'].includes(b.status)) return null
  return b
}

async function view(ref: string) {
  const b = await loadMdBooking(ref)
  if (!b) return null
  const cfg = await getMdConfig()
  const { missing } = detectFor(b, cfg, await extraNumbersOf(ref))
  const first = (b.passengers[0]?.name ?? '').replace(/^(mr|mrs|ms|miss|dr|master)\.?\s+/i, '').trim().split(/\s+/)[0] || null
  return {
    bookingRef: b.bookingRef,
    firstName: first,
    destination: b.tourDestination,
    arrival: ymd(b.arrivalDate),
    departure: ymd(b.departureDate),
    daysToGo: dayDiff(todayIn(cfg.timezone), ymd(b.arrivalDate)),
    tripOver: dayDiff(todayIn(cfg.timezone), ymd(b.departureDate)) < 0,
    missing: missing.map(m => ({ key: m.key, detail: m.detail, stayId: m.stayId ?? null, city: m.city ?? null, checkIn: m.checkIn ?? null, checkOut: m.checkOut ?? null })),
    signature: cfg.signature,
  }
}

export async function GET(req: NextRequest, { params }: { params: { ref: string } }) {
  const ref = decodeURIComponent(params.ref)
  const b = await gate(req, ref)
  if (!b) return json({ success: false, error: 'This link is not valid or has expired.' }, 404)
  return json({ success: true, data: await view(b.bookingRef) })
}

export async function POST(req: NextRequest, { params }: { params: { ref: string } }) {
  const ref = decodeURIComponent(params.ref)
  const b = await gate(req, ref)
  if (!b) return json({ success: false, error: 'This link is not valid or has expired.' }, 404)

  const state = await getOutreachState(b.bookingRef)
  if ((state?.uploads ?? 0) >= MAX_SUBMITS) {
    return json({ success: false, error: 'Too many submissions on this link — please reply to our email instead.' }, 429)
  }

  const body = await req.json().catch(() => ({})) as { details?: unknown }
  const details = sanitiseDetails(body.details)
  if (!hasAnyDetail(details)) return json({ success: false, error: 'Please fill in at least one detail.' }, 400)

  const res = await applyDetails(b.bookingRef, details, 'guest-link', { name: 'Guest (upload link)' })
  await mutateOutreachState(b.bookingRef, s => ({
    ...s,
    uploads: s.uploads + 1,
    events: [...s.events, event('upload',
      `Guest form: ${res.applied.join('; ') || 'nothing new'}${res.skipped.length ? ` · skipped: ${res.skipped.join('; ')}` : ''}`,
      'Guest (link)', res.applied.length > 0)],
  })).catch(() => null)
  if (res.applied.length) await sendAck(b.bookingRef, res.filled, 'Guest (link)').catch(() => false)

  return json({ success: true, data: { applied: res.applied, skipped: res.skipped, view: await view(b.bookingRef) } })
}
