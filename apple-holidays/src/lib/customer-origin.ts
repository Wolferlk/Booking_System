/**
 * "Customer Came From" worked out from the booking itself, without AI.
 *
 * The AI used to read the raw flight list and take the first departure airport.
 * That is wrong whenever the inbound flight is missing: a booking holding only
 * the flight home (KUL → MAA) came out as "Malaysia". Its answer was also cached
 * for good, so flights added later never corrected it.
 *
 * Here every airport is mapped to its country and the trip is read as a whole:
 * a round trip names the home country outright, and a lone flight is judged by
 * whether it is the way in or the way home. Pure, so it can run on every read.
 * The AI is only needed when this returns null.
 */
import { airport, airportByName, searchAirports } from './ops-geo'

export interface OriginFlight {
  flightNo?: string | null
  date?: Date | string | null
  depTime?: string | null
  fromApt?: string | null
  toApt?: string | null
}

export interface OriginInput {
  flights: OriginFlight[]
  arrivalDate?: Date | string | null
  departureDate?: Date | string | null
  operationCountry?: string | null
  agentCountry?: string | null
  contactCountry?: string | null
  contactPhone?: string | null
  nationalities?: (string | null | undefined)[]
}

export interface DerivedOrigin {
  country: string
  iso2: string
  city: string | null
  confidence: 'high' | 'medium' | 'low'
  reasoning: string
}

const DAY = 86_400_000

const NAME_TO_ISO: Record<string, string> = {
  'sri lanka': 'LK', 'sri lankan': 'LK', vietnam: 'VN', vietnamese: 'VN', singapore: 'SG', singaporean: 'SG',
  malaysia: 'MY', malaysian: 'MY', thailand: 'TH', cambodia: 'KH', laos: 'LA', myanmar: 'MM', indonesia: 'ID',
  philippines: 'PH', brunei: 'BN', india: 'IN', indian: 'IN', maldives: 'MV', nepal: 'NP', bangladesh: 'BD',
  pakistan: 'PK', 'united arab emirates': 'AE', uae: 'AE', qatar: 'QA', oman: 'OM', kuwait: 'KW', bahrain: 'BH',
  'saudi arabia': 'SA', israel: 'IL', 'hong kong': 'HK', macau: 'MO', macao: 'MO', taiwan: 'TW', china: 'CN',
  japan: 'JP', 'south korea': 'KR', 'united kingdom': 'GB', uk: 'GB', british: 'GB', ireland: 'IE', france: 'FR',
  germany: 'DE', netherlands: 'NL', belgium: 'BE', switzerland: 'CH', austria: 'AT', italy: 'IT', spain: 'ES',
  portugal: 'PT', denmark: 'DK', sweden: 'SE', norway: 'NO', finland: 'FI', poland: 'PL', 'czech republic': 'CZ',
  czechia: 'CZ', hungary: 'HU', greece: 'GR', turkey: 'TR', turkiye: 'TR', russia: 'RU', 'united states': 'US',
  usa: 'US', canada: 'CA', brazil: 'BR', australia: 'AU', australian: 'AU', 'new zealand': 'NZ',
  'south africa': 'ZA', kenya: 'KE', ethiopia: 'ET', egypt: 'EG', mauritius: 'MU', seychelles: 'SC',
}

/** Airports our flights use that the map gazetteer (ops-geo) does not carry. */
const EXTRA_AIRPORTS: Record<string, string> = {
  KTI: 'KH', IXM: 'IN', IXE: 'IN', GAU: 'IN', RPR: 'IN', BBI: 'IN', RJA: 'IN', GOP: 'IN', BHO: 'IN', DIB: 'IN',
  ATQ: 'IN', IDR: 'IN', VNS: 'IN', NAG: 'IN', IMF: 'IN', NMI: 'IN', PAT: 'IN', IXR: 'IN', STV: 'IN', BDQ: 'IN',
  IXB: 'IN', CNN: 'IN', CCJ: 'IN', UDR: 'IN', JDH: 'IN', SXR: 'IN', IXA: 'IN', TIR: 'IN', VGA: 'IN', HBX: 'IN',
  RAJ: 'IN', DED: 'IN', IXJ: 'IN', JLR: 'IN', TRZ: 'IN', HDO: 'IN', PBH: 'BT', TFU: 'CN', YIW: 'CN', HGH: 'CN',
  XMN: 'CN', NNG: 'CN', DUS: 'DE', HAM: 'DE', BER: 'DE', MED: 'SA', DMM: 'SA', OTP: 'RO', LCA: 'CY', GYD: 'AZ',
  ABJ: 'CI', FUK: 'JP', CTS: 'JP', POM: 'PG', OOL: 'AU', CHC: 'NZ', BHX: 'GB', EDI: 'GB', EAS: 'ES',
  TAS: 'UZ', ALA: 'KZ', TBS: 'GE', EVN: 'AM', CRK: 'PH', PKR: 'NP',
}

const DIAL_TO_ISO: [string, string][] = [
  ['971', 'AE'], ['974', 'QA'], ['968', 'OM'], ['965', 'KW'], ['973', 'BH'], ['966', 'SA'], ['960', 'MV'],
  ['977', 'NP'], ['880', 'BD'], ['852', 'HK'], ['972', 'IL'], ['91', 'IN'], ['94', 'LK'], ['92', 'PK'],
  ['84', 'VN'], ['65', 'SG'], ['60', 'MY'], ['66', 'TH'], ['62', 'ID'], ['63', 'PH'], ['61', 'AU'],
  ['64', 'NZ'], ['44', 'GB'], ['49', 'DE'], ['33', 'FR'], ['86', 'CN'], ['81', 'JP'], ['82', 'KR'],
]

const OPERATION_ISO: Record<string, string[]> = {
  VIETNAM: ['VN'], SRILANKA: ['LK'], SINGAPORE: ['SG', 'MY'], MALAYSIA: ['MY', 'SG'], SINGAPORE_MALAYSIA: ['SG', 'MY'],
}

/**
 * Countries our guests pass through (a Bangkok stop before Vietnam, a Gulf
 * connection). When a trip has a different country at each end and only one is on
 * this list, the other one is home.
 */
const STOPOVER = new Set(['TH', 'KH', 'LA', 'MM', 'MY', 'SG', 'VN', 'ID', 'HK', 'MO', 'AE', 'QA', 'OM', 'BH', 'KW', 'MV'])

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
const isoName = (iso: string) => {
  try { return regionNames.of(iso) ?? iso } catch { return iso }
}

/** Country hint text ("India", "Indian", "IN") → ISO code, or null. */
function countryToIso(value: string | null | undefined): string | null {
  const v = String(value ?? '').trim()
  if (/^[A-Za-z]{2}$/.test(v) && v.toUpperCase() !== 'UK') {
    const iso = v.toUpperCase()
    return isoName(iso) === iso ? null : iso
  }
  return NAME_TO_ISO[v.toLowerCase()] ?? null
}

/** Only numbers written with their country code; a bare local number says nothing. */
function phoneToIso(value: string | null | undefined): string | null {
  const raw = String(value ?? '').trim()
  const digits = raw.replace(/\D/g, '').replace(/^00/, '')
  if (/^\+|^00/.test(raw)) return DIAL_TO_ISO.find(([d]) => digits.startsWith(d))?.[1] ?? null
  if (/^91[6-9]\d{9}$/.test(digits)) return 'IN'
  if (/^947\d{8}$/.test(digits)) return 'LK'
  return null
}

interface Place { iso: string; city: string }

function airportPlace(value: string | null | undefined): Place | null {
  const text = String(value ?? '').replace(/[^\x20-\x7E]/g, ' ').trim()
  if (!text) return null
  const known = (code: string): Place | null => {
    const ref = airport(code)
    const iso = ref ? countryToIso(ref.country) : null
    if (ref && iso) return { iso, city: ref.city }
    return EXTRA_AIRPORTS[code] ? { iso: EXTRA_AIRPORTS[code], city: code } : null
  }
  if (/^[A-Za-z]{3}$/.test(text)) return known(text.toUpperCase())

  // "Hyderabad (HYD)", "DELHI (DEL)"
  const bracket = text.match(/\(([A-Z]{3})\)/)
  if (bracket && known(bracket[1])) return known(bracket[1])

  const named = airportByName(text)
  if (named) return known(named.iata)

  // Plain city names. Exact only: "Colombo Fort Hotel" is not an airport.
  const alias: Record<string, string> = { bangalore: 'BLR', hanoi: 'HAN', 'new delhi': 'DEL', saigon: 'SGN' }
  const lower = text.toLowerCase()
  if (alias[lower]) return known(alias[lower])
  const hit = searchAirports(text, 1)[0]
  return hit && hit.city.toLowerCase().replace(/\s/g, '') === lower.replace(/\s/g, '') ? known(hit.iata) : null
}

const dayOf = (value: Date | string | null | undefined): number | null => {
  if (!value) return null
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? null : Math.floor(t / DAY)
}

/**
 * New Year trips sometimes store the flight a year out (2 Jan 2026 on a trip
 * ending 2 Jan 2027). Move it only when that puts it inside the trip.
 */
function flightDay(date: OriginFlight['date'], arrive: number | null, depart: number | null): number | null {
  const day = dayOf(date)
  if (day == null || arrive == null || depart == null) return day
  const inTrip = (d: number) => d >= arrive - 2 && d <= depart + 2
  if (inTrip(day)) return day
  for (const years of [1, -1]) {
    const moved = new Date(day * DAY)
    moved.setUTCFullYear(moved.getUTCFullYear() + years)
    const d = Math.floor(moved.getTime() / DAY)
    if (inTrip(d)) return d
  }
  return day
}

export function deriveCustomerOrigin(input: OriginInput): DerivedOrigin | null {
  const arrive = dayOf(input.arrivalDate)
  const depart = dayOf(input.departureDate)
  const destination = OPERATION_ISO[input.operationCountry ?? ''] ?? []

  // "Sri Lanka" / +94 in the agent and contact fields is our own office: the store's
  // shared login and the AppleSystem agent address carry it whoever is travelling.
  // Only a passenger's nationality can say Sri Lanka.
  const hints = [
    ...(input.nationalities ?? []).map(countryToIso),
    ...[countryToIso(input.agentCountry), countryToIso(input.contactCountry), phoneToIso(input.contactPhone)]
      .filter(iso => iso !== 'LK'),
  ].filter((iso): iso is string => !!iso)

  const legs = input.flights
    .map(f => ({
      from: airportPlace(f.fromApt),
      to: airportPlace(f.toApt),
      day: flightDay(f.date, arrive, depart),
      time: /^\d{1,2}:\d{2}/.test(f.depTime ?? '') ? String(f.depTime).padStart(5, '0') : '',
    }))
    .filter((l): l is typeof l & { from: Place; to: Place } => !!l.from && !!l.to && l.from.iso !== l.to.iso)
    .sort((a, b) => (a.day ?? 0) - (b.day ?? 0) || a.time.localeCompare(b.time))

  const answer = (place: Place, confidence: DerivedOrigin['confidence'], reasoning: string): DerivedOrigin => ({
    country: isoName(place.iso), iso2: place.iso, city: place.city, confidence, reasoning,
  })

  if (legs.length > 0) {
    const first = legs[0]
    const last = legs[legs.length - 1]
    const start = first.from
    const end = last.to
    const arrivedOn = `The first flight in departs from ${start.city}, ${isoName(start.iso)}.`
    const wentHome = `The flight home lands in ${end.city}, ${isoName(end.iso)}.`

    // A lone or open-ended flight to a stopover country loses to the guest's own details.
    const oneWay = (place: Place, why: string): DerivedOrigin => {
      const home = hints.find(iso => !destination.includes(iso) && !STOPOVER.has(iso))
      if (!STOPOVER.has(place.iso) || !home) return answer(place, STOPOVER.has(place.iso) ? 'medium' : 'high', why)
      return {
        country: isoName(home), iso2: home, city: null, confidence: 'medium',
        reasoning: `The saved flight only shows a stop in ${place.city}; the customer's contact details are from ${isoName(home)}.`,
      }
    }

    if (start.iso === end.iso) {
      // A side trip out of the destination and back is not a journey from home.
      const wholeTrip = arrive != null && depart != null && first.day != null && last.day != null
        && first.day <= arrive + 1 && last.day >= depart - 1
      if (!destination.includes(start.iso) || wholeTrip) {
        return answer(start, 'high', `The trip starts from and returns to ${isoName(start.iso)} (${start.city}).`)
      }
    } else if (start.iso === destination[0]) {
      return oneWay(end, wentHome)
    } else if (end.iso === destination[0]) {
      return oneWay(start, arrivedOn)
    } else if (destination.includes(start.iso)) {
      return oneWay(end, wentHome)
    } else if (destination.includes(end.iso)) {
      return oneWay(start, arrivedOn)
    } else if (hints.includes(start.iso) || hints.includes(end.iso)) {
      return hints.includes(end.iso) ? answer(end, 'medium', wentHome) : answer(start, 'medium', arrivedOn)
    } else if (STOPOVER.has(start.iso) !== STOPOVER.has(end.iso)) {
      return STOPOVER.has(start.iso) ? answer(end, 'medium', wentHome) : answer(start, 'medium', arrivedOn)
    } else if (legs.length > 1) {
      return answer(end, 'medium', wentHome) // people end a trip at home more often than they start it there
    } else {
      // Nothing else to go on: judge by which end of the trip the flight sits at.
      const toStart = first.day != null && arrive != null ? Math.abs(first.day - arrive) : 0
      const toEnd = first.day != null && depart != null ? Math.abs(first.day - depart) : Infinity
      return toEnd < toStart ? answer(end, 'medium', wentHome) : answer(start, 'medium', arrivedOn)
    }
  }

  const hint = hints.find(iso => !destination.includes(iso))
  if (!hint) return null
  return {
    country: isoName(hint), iso2: hint, city: null, confidence: 'low',
    reasoning: 'No international flight is saved yet, so this comes from the customer or agent contact details.',
  }
}

/** True when `iso2` is the tour's own country, which is never an origin guessed by AI. */
export function isTourCountry(iso2: string, operationCountry: string | null | undefined): boolean {
  return !!iso2 && OPERATION_ISO[operationCountry ?? '']?.[0] === iso2
}

/** Changes whenever anything the AI was shown changes, so an old answer is not reused. */
export function originFingerprint(input: OriginInput): string {
  const text = JSON.stringify([
    input.flights.map(f => [f.flightNo, dayOf(f.date), f.depTime, f.fromApt, f.toApt]),
    dayOf(input.arrivalDate), dayOf(input.departureDate), input.operationCountry,
    input.agentCountry, input.contactCountry, input.contactPhone, input.nationalities,
  ])
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  return `v2-${hash.toString(36)}`
}
