/**
 * Finds B2C bookings whose saved tour country nothing on the booking supports.
 *
 * Bookings imported before 26 Nov 2026 took the country of the first store line,
 * which could belong to an unrelated product: Singapore and Kuala Lumpur trips
 * were filed under Sri Lanka (16297, 14881). This only picks candidates from the
 * saved hotels, services and flights; the AI destination check decides.
 */
import { operationCountryFromAirportCode, operationCountryFromText } from './b2c-country'

export interface CountryAuditInput {
  operationCountry: string | null
  hotels: { hotel: string; city?: string | null }[]
  services: { title: string; description?: string | null }[]
  flights: { fromApt?: string | null; toApt?: string | null }[]
}

export function isCountryUnsupported(b: CountryAuditInput): boolean {
  if (!b.operationCountry) return false
  // Tickets only: the country is not taken from a service, so there is nothing to compare.
  const services = b.services.filter((s) => !/^flights?\b/i.test(s.title) && !/^flights\b/i.test(s.description ?? ''))
  if (services.length + b.hotels.length === 0) return false

  const seen: (string | null)[] = [
    ...b.hotels.map((h) => operationCountryFromText(h.hotel, h.city)),
    // The vendor is left out: a Sri Lankan supplier name says nothing about the trip.
    ...services.map((s) => operationCountryFromText(s.title, /Location:\s*([^\n·]*)/i.exec(s.description ?? '')?.[1])),
    ...b.flights.flatMap((f) => [operationCountryFromAirportCode(f.fromApt), operationCountryFromAirportCode(f.toApt)]),
  ]
  return !seen.some((c) => c === b.operationCountry ||
    (b.operationCountry === 'SINGAPORE_MALAYSIA' && (c === 'SINGAPORE' || c === 'MALAYSIA')))
}
