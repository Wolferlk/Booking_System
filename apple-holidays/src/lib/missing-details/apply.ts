/**
 * Tour Missing Details — writing what came in onto the booking.
 *
 * One path for all three sources (the guest's upload form, an AI-read email
 * reply, a staff click on a suggestion). The rules are deliberately narrow:
 *
 *  - FILL BLANKS ONLY. A contact field that already holds a value is never
 *    overwritten; a hotel name is only written on an own-arrangement stay that
 *    still has none.
 *  - Flights are ADDED, never edited or removed, and must fall inside the trip
 *    (5 days either side). A flight already on file (same number, same day) is
 *    skipped. New rows carry "Filed by …" in notes, which the TC re-sync keeps
 *    (data-protection.ts FILED_BY_NOTE), and the Prisma flight hook fills the
 *    empty airport times on the agenda as for any other flight write.
 *  - The agent's own number / address and our own domain are never taken as the
 *    guest's (an AI reading a signature block must not file the agent as guest).
 *
 * Every change is written to the booking log.
 */
import { prisma } from '@/lib/prisma'
import { checkPhone, guessCountry } from '@/lib/phone-intl'
import { logBookingEvent, type LogSection } from '@/lib/booking-logs'
import { mailboxSenderAddress } from '@/lib/mailbox/send'
import {
  dayDiff, emailsIn, hasDialableNumber, isEmailAddress, isUsableFlight, ownStayNameMissing, ymd,
  type ExtractedDetails, type MissingKey,
} from './shared'
import { isOwnArrangement } from '@/lib/own-arrangement'
import { readHotelStays, syncHotelNamesToAgenda } from '@/lib/agenda-hotel-name-sync'

export type ApplySource = 'guest-link' | 'email-ai' | 'staff'

export interface ApplyResult {
  applied: string[]
  skipped: string[]
  /** Which missing items this filled. */
  filled: MissingKey[]
}

const SOURCE_NOTE: Record<ApplySource, string> = {
  'guest-link': 'Filed by guest (missing-details link)',
  'email-ai': 'Filed by AI from email reply',
  staff: 'Filed by staff (missing-details)',
}

const OWN_DOMAINS = ['aahaas.com', 'appleholidays.lk', 'appleholidaysds.com']

const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')
const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n)
const TIME_RE = /^([01]?\d|2[0-3])[:.h]?([0-5]\d)$/

function cleanTime(v: string | null | undefined): string {
  const s = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '')
  const ampm = s.match(/^(\d{1,2})[:.]?(\d{2})?(am|pm)$/)
  if (ampm) {
    let h = Number(ampm[1]) % 12
    if (ampm[3] === 'pm') h += 12
    return `${String(h).padStart(2, '0')}:${ampm[2] ?? '00'}`
  }
  const m = s.match(TIME_RE)
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''
}

const cleanFlightNo = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
const cleanApt = (v: string) => {
  const s = clip(v, 60)
  return /^[a-z]{3}$/i.test(s) ? s.toUpperCase() : s
}

export async function applyDetails(
  bookingRef: string,
  details: ExtractedDetails,
  source: ApplySource,
  actor: { id?: string | null; name?: string | null } | null,
  extraNote = '',
): Promise<ApplyResult> {
  const result: ApplyResult = { applied: [], skipped: [], filled: [] }
  const b = await prisma.booking.findUnique({
    where: { bookingRef },
    select: {
      id: true, bookingRef: true, arrivalDate: true, departureDate: true, status: true,
      contactEmail: true, contactPhone: true, contactWhatsapp: true, contactCountry: true,
      agentEmail: true, agentPhone: true, agentWhatsapp: true,
      passengers: { where: { isLead: true }, take: 1, select: { nationality: true } },
      flights: { select: { flightNo: true, date: true } },
      accommodations: { select: { id: true, city: true, hotel: true, address: true, contact: true, ownArrangement: true, roomType: true, mealType: true } },
    },
  })
  if (!b) return { ...result, skipped: ['Booking not found'] }
  if (['CANCELLED', 'PENDING_CANCELLATION'].includes(b.status)) return { ...result, skipped: [`Booking is ${b.status}`] }

  const log = (section: LogSection, action: string, summary: string, changes?: { field: string; from: string | null; to: string | null }[]) =>
    logBookingEvent({
      bookingRef, section, action, summary: `${summary}${extraNote ? ` · ${extraNote}` : ''}`, changes,
      actor, source: source === 'staff' ? 'user' : source,
    })

  // ── Guest email ──
  const email = clip(details.guestEmail, 190).toLowerCase().replace(/^mailto:/, '')
  if (email) {
    const agentEmails = emailsIn(b.agentEmail)
    const domain = email.split('@')[1] ?? ''
    if (!isEmailAddress(email)) result.skipped.push(`Email "${email}" is not a valid address`)
    else if (emailsIn(b.contactEmail).length) result.skipped.push('Guest email already on file — not changed')
    else if (agentEmails.includes(email) || email === mailboxSenderAddress().toLowerCase() || OWN_DOMAINS.includes(domain)) {
      result.skipped.push(`"${email}" is the agent's / our own address — not saved as the guest's`)
    } else {
      await prisma.booking.update({ where: { id: b.id }, data: { contactEmail: email } })
      result.applied.push(`Guest email → ${email}`)
      result.filled.push('guest_email')
      await log('contact', 'missing_details_email', `Guest email added (${SOURCE_NOTE[source]})`, [{ field: 'contactEmail', from: null, to: email }])
    }
  }

  // ── Guest phone / WhatsApp ──
  const rawPhone = clip(details.guestPhone, 40)
  if (rawPhone) {
    const hint = guessCountry(b.contactCountry, b.passengers[0]?.nationality)
    const v = checkPhone(rawPhone, hint)
    const agentDigits = [b.agentPhone, b.agentWhatsapp].map(digits).filter(Boolean)
    const pick = v.state === 'valid' ? v.digits : v.state === 'no-country-code' && v.suggestion && source !== 'email-ai' ? v.suggestion.digits : null
    if (hasDialableNumber(b.contactWhatsapp) || hasDialableNumber(b.contactPhone)) {
      result.skipped.push('Guest phone already on file — not changed')
    } else if (!pick) {
      result.skipped.push(v.state === 'no-country-code'
        ? `Phone "${rawPhone}" has no country code — please add it`
        : `Phone "${rawPhone}" is not a valid number`)
    } else if (agentDigits.some(d => d && (d.endsWith(pick.slice(-9)) || pick.endsWith(d.slice(-9))))) {
      result.skipped.push(`"${rawPhone}" is the agent's number — not saved as the guest's`)
    } else {
      await prisma.booking.update({ where: { id: b.id }, data: { contactWhatsapp: pick, ...(b.contactPhone ? {} : { contactPhone: pick }) } })
      result.applied.push(`Guest WhatsApp → +${pick}`)
      result.filled.push('guest_phone')
      await log('contact', 'missing_details_phone', `Guest WhatsApp added (${SOURCE_NOTE[source]})`, [{ field: 'contactWhatsapp', from: null, to: `+${pick}` }])
    }
  }

  // ── Flights ──
  const arrival = ymd(b.arrivalDate)
  const departure = ymd(b.departureDate)
  const known = new Set(b.flights.filter(isUsableFlight).map(f => `${cleanFlightNo(f.flightNo)}|${ymd(f.date)}`))
  let added = 0
  for (const f of (details.flights ?? []).slice(0, 8)) {
    const flightNo = cleanFlightNo(String(f.flightNo ?? ''))
    const date = ymd(String(f.date ?? '').slice(0, 10))
    if (!flightNo || !date) { result.skipped.push(`Flight ${flightNo || '(no number)'} — number or date missing`); continue }
    if (dayDiff(arrival, date) < -5 || dayDiff(date, departure) < -5) {
      result.skipped.push(`Flight ${flightNo} on ${date} is outside the trip (${arrival} → ${departure})`)
      continue
    }
    const key = `${flightNo}|${date}`
    if (known.has(key)) { result.skipped.push(`Flight ${flightNo} on ${date} is already on file`); continue }
    const fromApt = cleanApt(String(f.fromApt ?? ''))
    const toApt = cleanApt(String(f.toApt ?? ''))
    await prisma.flight.create({
      data: {
        bookingId: b.id,
        flightNo,
        date: new Date(`${date}T00:00:00.000Z`),
        fromApt: fromApt || '—',
        depTime: cleanTime(f.depTime),
        toApt: toApt || '—',
        arrTime: cleanTime(f.arrTime),
        airline: clip(f.airline, 80) || null,
        notes: SOURCE_NOTE[source],
      },
    })
    known.add(key)
    added++
    result.applied.push(`Flight ${flightNo} ${date} ${fromApt || '?'}→${toApt || '?'} ${cleanTime(f.depTime) || ''}`.trim())
    await log('flights', 'missing_details_flight', `Flight ${flightNo} (${fromApt}→${toApt}, ${date}) added (${SOURCE_NOTE[source]})`)
  }
  if (added) {
    // Which flight items this satisfies is re-detected by the caller; mark both as candidates.
    result.filled.push('arrival_flight', 'departure_flight')
  }

  // ── Own-arrangement hotel names ──
  const staysBefore = details.hotels?.length ? await readHotelStays(b.id) : null
  for (const h of (details.hotels ?? []).slice(0, 12)) {
    const name = clip(h.hotel, 190)
    const stay = b.accommodations.find(a => a.id === h.stayId)
    if (!name || name.length < 3) continue
    if (!stay) { result.skipped.push(`Hotel "${name}" — stay not found on this booking`); continue }
    if (!isOwnArrangement(stay) || !ownStayNameMissing(stay.hotel)) {
      result.skipped.push(`${stay.city}: hotel already named "${stay.hotel}" — not changed`)
      continue
    }
    const address = clip(h.address, 500)
    const phone = clip(h.phone, 60)
    await prisma.accommodation.update({
      where: { id: stay.id },
      data: {
        hotel: name,
        ownArrangement: true,
        ...(address && !stay.address ? { address } : {}),
        ...(phone && !stay.contact ? { contact: phone } : {}),
      },
    })
    result.applied.push(`Hotel ${stay.city} → ${name}`)
    result.filled.push('own_hotel')
    await log('accommodation', 'missing_details_hotel', `Own-arrangement hotel in ${stay.city} named "${name}" (${SOURCE_NOTE[source]})`,
      [{ field: 'hotel', from: stay.hotel || null, to: name }])
  }
  // The agenda lines built without the name now show it (a confirmed agenda is
  // left alone and the change is logged as held).
  if (staysBefore && result.filled.includes('own_hotel')) {
    await syncHotelNamesToAgenda(b.id, b.bookingRef, staysBefore,
      { id: actor?.id ?? null, name: actor?.name ?? SOURCE_NOTE[source] })
  }

  result.filled = Array.from(new Set(result.filled))
  return result
}

/** Ensures an ExtractedDetails from an untrusted body has the right shapes. */
export function sanitiseDetails(raw: unknown): ExtractedDetails {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const flights = Array.isArray(r.flights) ? r.flights : []
  const hotels = Array.isArray(r.hotels) ? r.hotels : []
  return {
    guestEmail: clip(r.guestEmail, 190) || undefined,
    guestPhone: clip(r.guestPhone, 40) || undefined,
    flights: flights.slice(0, 8).map(x => {
      const f = (x ?? {}) as Record<string, unknown>
      return {
        flightNo: clip(f.flightNo, 20), date: clip(f.date, 10), fromApt: clip(f.fromApt, 60), depTime: clip(f.depTime, 10),
        toApt: clip(f.toApt, 60), arrTime: clip(f.arrTime, 10), airline: clip(f.airline, 80),
        direction: (['arrival', 'departure', 'other'].includes(String(f.direction)) ? f.direction : 'other') as 'arrival' | 'departure' | 'other',
      }
    }).filter(f => f.flightNo || f.date),
    hotels: hotels.slice(0, 12).map(x => {
      const h = (x ?? {}) as Record<string, unknown>
      return { stayId: clip(h.stayId, 40), hotel: clip(h.hotel, 190), address: clip(h.address, 500), phone: clip(h.phone, 60) }
    }).filter(h => h.stayId && h.hotel),
  }
}

export function hasAnyDetail(d: ExtractedDetails): boolean {
  return !!(d.guestEmail || d.guestPhone || d.flights?.length || d.hotels?.length)
}
