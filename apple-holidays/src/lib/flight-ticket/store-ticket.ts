/**
 * Ticket data from the Aahaas store's own flight booking — for when nobody has
 * the e-ticket PDF to hand. Read-only (`fetchFlightBookings` → b2cQuery guard).
 *
 * Provider responses (Sabre, TravelNext, Verteil) have no one shape, so this
 * follows AahaasFlow (n8n-project `aahaas-flow/flow.flights.js`): a segment is
 * any object carrying a departure and an arrival airport; an e-ticket number is
 * 13 digits under a key that says "ticket". What is found is used; what is not
 * stays null and becomes a warning.
 *
 * ⚠️ An e-ticket number is put beside a passenger only when the response pairs
 * them (a name next to the number), or when there is exactly one of each. A
 * guessed pairing would print someone else's ticket number on a ticket.
 */
import { fetchFlightBookings } from '@/lib/b2c-db'
import { cityForAirport } from './airports'
import type { FlightTicketData, TicketPassenger, TicketPoint, TicketSegment } from './types'

const AIRLINES: Record<string, string> = {
  UL: 'SriLankan Airlines', AI: 'Air India', IX: 'Air India Express', '6E': 'IndiGo', SG: 'SpiceJet', UK: 'Vistara',
  EK: 'Emirates', QR: 'Qatar Airways', EY: 'Etihad Airways', FZ: 'flydubai', G9: 'Air Arabia', WY: 'Oman Air',
  GF: 'Gulf Air', SV: 'Saudia', TK: 'Turkish Airlines', SQ: 'Singapore Airlines', TR: 'Scoot', MH: 'Malaysia Airlines',
  AK: 'AirAsia', D7: 'AirAsia X', OD: 'Batik Air Malaysia', TG: 'Thai Airways', FD: 'Thai AirAsia', CX: 'Cathay Pacific',
  VN: 'Vietnam Airlines', VJ: 'VietJet Air', QH: 'Bamboo Airways', MU: 'China Eastern', CA: 'Air China', CZ: 'China Southern',
  KE: 'Korean Air', OZ: 'Asiana Airlines', JL: 'Japan Airlines', NH: 'ANA', BA: 'British Airways', LH: 'Lufthansa',
  AF: 'Air France', KL: 'KLM', QF: 'Qantas', '8D': 'FitsAir', '8M': 'Myanmar Airways', BG: 'Biman Bangladesh',
  PK: 'PIA', KU: 'Kuwait Airways', MS: 'EgyptAir', ET: 'Ethiopian Airlines', MK: 'Air Mauritius', HM: 'Air Seychelles',
}

const parse = (v: unknown): unknown => {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'object') return v
  try {
    const once = JSON.parse(String(v))
    return typeof once === 'string' ? JSON.parse(once) : once
  } catch {
    return null
  }
}
const str = (v: unknown): string | null => {
  const t = String(v ?? '').trim()
  return t && t !== 'null' && t !== 'undefined' ? t : null
}
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
const pickKey = (o: Record<string, unknown>, re: RegExp) => Object.keys(o).find((k) => re.test(k))

function airportOf(v: unknown): string | null {
  if (typeof v === 'string') return /^[A-Z]{3}$/.test(v.trim().toUpperCase()) ? v.trim().toUpperCase() : null
  const o = obj(v)
  if (!o) return null
  for (const k of ['airport', 'airportCode', 'iataCode', 'code', 'locationCode', 'iata', 'IATALocationCode']) {
    const a = airportOf(o[k])
    if (a) return a
  }
  return null
}

/** "2026-11-10T08:15:00" / "2026-11-10 08:15" → { date, time }. */
function splitWhen(v: string | null): { date: string | null; time: string | null } {
  if (!v) return { date: null, time: null }
  const date = /(\d{4}-\d{2}-\d{2})/.exec(v)?.[1] ?? null
  const time = /(?:T|\s)([01]\d|2[0-3]):([0-5]\d)/.exec(v)
  return { date, time: time ? `${time[1]}:${time[2]}` : null }
}

function whenOf(o: Record<string, unknown>, side: 'departure' | 'arrival' | 'depart' | 'arrive'): string | null {
  const nestedKey = pickKey(o, new RegExp(`^${side}(ure)?$`, 'i'))
  const nested = nestedKey ? obj(o[nestedKey]) : null
  const date = nested ? str(nested.departureDate ?? nested.arrivalDate ?? nested.date) : null
  const time = nested ? str(nested.time) : null
  if (date && time && !/T|\d:\d/.test(date)) return `${date} ${time}`
  const dt = pickKey(o, new RegExp(`^${side}.*datetime$`, 'i'))
  const d = pickKey(o, new RegExp(`^${side}.*date$`, 'i'))
  const t = pickKey(o, new RegExp(`^${side}.*time$`, 'i'))
  const whole = [dt ? o[dt] : null, nested?.dateTime].map(str).find((v) => v && /\d{4}-\d{2}-\d{2}.\d{2}:\d{2}/.test(v))
  if (whole) return whole
  // Date and time in separate fields ("departureDate" + "departureTime").
  const dPart = str(d ? o[d] : null) ?? str(nested?.date)
  const tPart = str(t && t !== dt ? o[t] : null)
  if (dPart && tPart && /^\d{1,2}:\d{2}/.test(tPart)) return `${dPart.slice(0, 10)} ${tPart.slice(0, 5)}`
  return [dt ? o[dt] : null, dPart, nested?.dateTime].map(str).find(Boolean) ?? null
}

interface RawSegment { from: string; to: string; depart: string | null; arrive: string | null; carrier: string | null; number: string | null; cabin: string | null }

function segmentFrom(o: Record<string, unknown>): RawSegment | null {
  const depKey = pickKey(o, /^(departure|depart|origin|from)(airport|code|location)?$/i)
  const arrKey = pickKey(o, /^(arrival|arrive|destination|to)(airport|code|location)?$/i)
  if (!depKey || !arrKey) return null
  const from = airportOf(o[depKey])
  const to = airportOf(o[arrKey])
  if (!from || !to || from === to) return null
  const carrierKey = pickKey(o, /^(carrier|marketing|operating|airline)/i)
  const carrierRaw = carrierKey ? o[carrierKey] : null
  const carrierObj = obj(carrierRaw)
  const carrier = str(carrierObj ? carrierObj.marketing ?? carrierObj.code ?? carrierObj.airlineCode ?? carrierObj.carrierCode : carrierRaw)
  const numKey = pickKey(o, /^(flight)?(number|no)$|^marketingFlightNumber$|^flightNumber$/i)
  const number = str((numKey ? o[numKey] : null) ?? carrierObj?.marketingFlightNumber ?? carrierObj?.flightNumber)
  const cabinKey = pickKey(o, /^(cabin|cabinCode|cabinClass|cabinType|cabinTypeName|cabinName|bookingClass|class)$/i)
  return {
    from, to,
    depart: whenOf(o, 'departure') ?? whenOf(o, 'depart'),
    arrive: whenOf(o, 'arrival') ?? whenOf(o, 'arrive'),
    carrier: carrier && carrier.length <= 3 ? carrier.toUpperCase() : carrier,
    number,
    cabin: cabinKey ? str(obj(o[cabinKey])?.cabinName ?? (obj(o[cabinKey]) ? null : o[cabinKey])) : null,
  }
}

function walk(root: unknown, visit: (o: Record<string, unknown>) => void): void {
  let seen = 0
  const go = (node: unknown, depth: number) => {
    if (!node || depth > 9 || seen > 20_000) return
    seen += 1
    if (Array.isArray(node)) { for (const x of node) go(x, depth + 1); return }
    const o = obj(node)
    if (!o) return
    visit(o)
    for (const v of Object.values(o)) if (v && typeof v === 'object') go(v, depth + 1)
  }
  go(root, 0)
}

function segmentsOf(root: unknown): RawSegment[] {
  const out: RawSegment[] = []
  const keys = new Set<string>()
  walk(root, (o) => {
    const s = segmentFrom(o)
    if (!s) return
    const key = `${s.from}${s.to}${s.depart ?? ''}${s.number ?? ''}`
    if (!keys.has(key) && out.length < 12) { keys.add(key); out.push(s) }
  })
  // A searched journey (MAN → CMB, no number) beside its real flights is not a flight.
  return out.some((s) => s.number) ? out.filter((s) => s.number) : out
}

const norm = (n: string) => n.toLowerCase().replace(/[^a-z]/g, '')

/** Ticket numbers, and — where the response puts a name beside one — whose it is. */
function ticketsOf(root: unknown): { all: string[]; byName: Map<string, string> } {
  const all = new Set<string>()
  const byName = new Map<string, string>()
  walk(root, (o) => {
    let ticket: string | null = null
    for (const [k, v] of Object.entries(o)) {
      if ((typeof v === 'string' || typeof v === 'number') && /ticket/i.test(k)) {
        const t = String(v).replace(/[\s-]/g, '')
        if (/^\d{13}$/.test(t)) { ticket = t; all.add(t) }
      }
    }
    if (!ticket) return
    const first = str(o.firstName ?? o.givenName ?? o.first_name)
    const last = str(o.lastName ?? o.surname ?? o.last_name)
    const whole = str(o.passengerName ?? o.travelerName ?? o.name)
    const name = [first, last].filter(Boolean).join(' ') || whole
    if (name) byName.set(norm(name), ticket)
  })
  return { all: Array.from(all), byName }
}

function point(code: string, when: string | null): TicketPoint {
  const { date, time } = splitWhen(when)
  return { code, airport: null, city: cityForAirport(code), time, date }
}

/* ── The gateway's own PNR read (`data.fetchPnr`) ─────────────────────────────
 * Sabre GDS / NDC, Verteil and TravelNext all answer `flights/fetchPNR` in one
 * shape (n8n-project `flight-desk/pnr-facts.js` reads the same):
 *   travelers[]      givenName, surname, passengerCode / type
 *   flights[]        airlineCode, flightNumber, fromAirportCode, departureDate,
 *                    departureTime, …, cabinTypeName, durationInMinutes, meals[],
 *                    confirmationId (the airline's own locator)
 *   flightTickets[]  number, travelerIndex (1-based into travelers)
 *   fareOffers[]     checked / cabin baggage allowances
 *   fareRules[]      isRefundable, isChangeable
 * The generic walker above misses it ("fromAirportCode" is not "from"), which
 * is why the store booking used to print with no flight at all. */

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function pnrDetailOf(response: unknown): Record<string, unknown> | null {
  const r = obj(response)
  const cands = [obj(obj(r?.data)?.fetchPnr), obj(r?.fetchPnr), obj(r?.data), r]
  return cands.find((c) => c && arr(c.flights).some((f) => obj(f)?.fromAirportCode)) ?? null
}

const hhmm = (v: unknown) => /^([01]?\d|2[0-3]):[0-5]\d/.exec(str(v) ?? '')?.[0].padStart(5, '0') ?? null
const ymd = (v: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(str(v) ?? '')?.[0] ?? null
const minutes = (v: unknown) => {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return null
  const h = Math.floor(n / 60)
  const m = Math.round(n % 60)
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`
}
/** "30 kg", "2 pieces", "1 piece · 23 kg" — as the airline stated it, never converted. */
function allowance(a: unknown): string | null {
  const o = obj(a)
  if (!o) return null
  const kg = Number(o.totalWeightInKilograms) || Number(obj(arr(o.baggagePieces)[0])?.maximumWeightInKilograms) || 0
  const pcs = Number(o.maximumPieces) || Number(obj(arr(o.baggagePieces)[0])?.numberOfPieces) || 0
  if (kg && pcs) return `${pcs} piece${pcs > 1 ? 's' : ''} · ${kg} kg`
  return kg ? `${kg} kg` : pcs ? `${pcs} piece${pcs > 1 ? 's' : ''}` : null
}
const typeName = (raw: unknown) => {
  const t = (str(raw) ?? '').toUpperCase()
  return /^(ADT|ADULT)/.test(t) ? 'Adult' : /^(CHD|CNN|C\d\d|CHILD)/.test(t) ? 'Child' : /^(INF|INS|INFANT)/.test(t) ? 'Infant' : null
}
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s'-])[a-z]/g, (c) => c.toUpperCase())
/** Order-insensitive: the GDS stores "SURNAME/GIVEN", the store "Given Surname". */
const nameKey = (n: string) => n.toLowerCase().replace(/\b(mr|mrs|ms|miss|mstr|master|dr)\b/g, ' ').split(/[^a-z]+/).filter(Boolean).sort().join(' ')

export interface PnrTicketFacts {
  airlinePnr: string | null
  ticketed: boolean
  passengers: TicketPassenger[]
  segments: TicketSegment[]
  refundable: string | null
  dateChange: string | null
}

/** Ticket facts from a `fetchPnr` reply. Null when the response is not one. Pure. */
export function ticketFactsFromPnr(response: unknown, requestedPeople: TicketPassenger[] = []): PnrTicketFacts | null {
  const d = pnrDetailOf(response)
  if (!d) return null
  const travelers = arr(d.travelers).map(obj)
  const tickets = arr(d.flightTickets).map(obj).filter((t) => t && !/void|refund|exchang|cancel/i.test(String(t.ticketStatusName ?? '')))
  const ticketOf = (i: number) => tickets.map((t) => str(t?.number)?.replace(/[\s-]/g, '')).find((n, k) => n && /^\d{13}$/.test(n) && Number(tickets[k]?.travelerIndex) === i + 1) ?? null

  // The store's spelling of a name (proper case, as the guest typed it) beats the GDS's capitals.
  const byKey = new Map(requestedPeople.map((p) => [nameKey(p.name), p]))
  const passengers: TicketPassenger[] = travelers.map((t, i) => {
    const gds = [str(t?.givenName), str(t?.surname)].filter(Boolean).join(' ')
    const known = byKey.get(nameKey(gds))
    return {
      name: known?.name ?? titleCase(gds),
      type: typeName(t?.passengerCode ?? t?.type) ?? known?.type ?? null,
      eticket: ticketOf(i),
    }
  }).filter((p) => p.name)

  const offer = obj(arr(d.fareOffers)[0])
  const checked = allowance(offer?.checkedBaggageAllowance)
  const cabinBag = allowance(offer?.cabinBaggageAllowance)

  const segments: TicketSegment[] = arr(d.flights).map(obj).filter(Boolean).map((f) => {
    const carrier = str(f!.airlineCode)?.toUpperCase() ?? null
    const num = str(f!.flightNumber)
    const from = airportOf(f!.fromAirportCode) ?? ''
    const to = airportOf(f!.toAirportCode) ?? ''
    return {
      airline: str(f!.airlineName) ?? (carrier ? AIRLINES[carrier] ?? carrier : null),
      flightNo: num ? (carrier && !num.toUpperCase().startsWith(carrier) ? `${carrier} ${num}` : num.toUpperCase()) : null,
      cabin: str(f!.cabinTypeName),
      status: str(f!.flightStatusName),
      from: { code: from, airport: null, city: cityForAirport(from), time: hhmm(f!.departureTime), date: ymd(f!.departureDate) },
      to: { code: to, airport: null, city: cityForAirport(to), time: hhmm(f!.arrivalTime), date: ymd(f!.arrivalDate) },
      duration: minutes(f!.durationInMinutes),
      checkedBaggage: checked,
      cabinBaggage: cabinBag,
      meal: arr(f!.meals).map((m) => str(obj(m)?.description) ?? str(obj(m)?.code)).find(Boolean) ?? null,
    }
  }).filter((s) => s.from.code && s.to.code)
    .sort((a, b) => `${a.from.date ?? ''}${a.from.time ?? ''}`.localeCompare(`${b.from.date ?? ''}${b.from.time ?? ''}`))

  const rules = arr(d.fareRules).map(obj)
  const yesNo = (k: string, yes: string, no: string) =>
    rules.some((r) => r?.[k] === false) ? no : rules.length && rules.every((r) => r?.[k] === true) ? yes : null

  return {
    airlinePnr: arr(d.flights).map((f) => str(obj(f)?.confirmationId)?.toUpperCase()).find((c) => c && /^[A-Z0-9]{5,8}$/.test(c)) ?? null,
    ticketed: d.isTicketed === true || tickets.length > 0,
    passengers,
    segments,
    refundable: yesNo('isRefundable', 'Yes', 'No'),
    dateChange: yesNo('isChangeable', 'Permitted', 'Not permitted'),
  }
}

/* ── Verteil (NDC) orders ─────────────────────────────────────────────────────
 * No `fetchPnr`. The order (`data.verteilOrderResponse`) and, once ticketed,
 * the ticketing reply (`data.ticketing.response`) share one shape:
 *   dataMap.datedMarketingSegments{}  carrierCode, flightNumber,
 *                                     dep / arrival { stationCode, schedDateTime }
 *   dataMap.paxSegments{}             segment id → marketing segment id
 *   dataMap.passengers{}              ptc, individual { givenNames[], surname }
 *   airOrders[]                       bookingRefs[], fare components (cabin per segment)
 *   ticketDocInfos[]                  paxRefId → tickets[].ticketNumber
 * The generic walker used to land on the search block and the shopping offer
 * instead: a "TBA" row per journey beside the real flights, cabin
 * "[object Object]" and no PNR (order 13766). */

/** One value when every entry states the same, else null — never one leg's figure for all. */
const agreed = (values: (string | null)[]) => {
  const set = Array.from(new Set(values))
  return set.length === 1 ? set[0] : null
}

/** 13-digit e-ticket number. Emirates sends 14: the last is the check digit (first 13 mod 7), dropped only when it agrees. */
function eticketNumber(v: unknown): string | null {
  const n = (str(v) ?? '').replace(/[\s-]/g, '')
  if (/^\d{13}$/.test(n)) return n
  return /^\d{14}$/.test(n) && Number(n.slice(0, 13)) % 7 === Number(n[13]) ? n.slice(0, 13) : null
}

function verteilBaggage(dataMap: Record<string, unknown>, type: 'CHECKED' | 'CARRY_ON'): string | null {
  const entries = Object.values(obj(dataMap.baggageAllowances) ?? {}).map(obj).filter((b) => b?.type === type)
  return agreed(entries.map((b) => {
    const w = obj(arr(b!.weightAllowances)[0])
    const kg = w && /^(kg.*)?$/i.test(str(w.unit) ?? '') ? Number(w.totalMaxWeight ?? w.maxWeight) || 0 : 0
    const pcs = Number(obj(b!.pieceAllowance)?.totalQty) || 0
    if (kg && pcs) return `${pcs} piece${pcs > 1 ? 's' : ''} · ${kg} kg`
    return kg ? `${kg} kg` : pcs ? `${pcs} piece${pcs > 1 ? 's' : ''}` : null
  }))
}

/** Ticket facts from a Verteil order. Null when the response is not one. Pure. */
export function ticketFactsFromVerteil(response: unknown, requestedPeople: TicketPassenger[] = []): PnrTicketFacts | null {
  const data = obj(obj(response)?.data)
  const segmentsIn = (o: Record<string, unknown> | null) => Object.keys(obj(obj(o?.dataMap)?.datedMarketingSegments) ?? {}).length > 0
  // The ticketing reply is the later word on the same order.
  const ticketed = obj(obj(data?.ticketing)?.response)
  const order = [ticketed, obj(data?.verteilOrderResponse)].find(segmentsIn)
  if (!order) return null
  const map = obj(order.dataMap)!
  const airOrders = arr(order.airOrders).map(obj)

  const cabinOf = new Map<string, string>()
  const paxSegments = obj(map.paxSegments) ?? {}
  for (const item of airOrders.flatMap((o) => arr(o?.orderItems))) {
    for (const fare of arr(obj(item)?.fareDetails)) {
      for (const c of arr(obj(fare)?.fareComponents)) {
        const cabin = str(obj(obj(c)?.cabin)?.cabinName)
        if (!cabin) continue
        for (const ref of arr(obj(c)?.paxSegmentRefIds)) {
          const marketing = str(obj(paxSegments[String(ref)])?.datedMarketingSegmentRefId)
          if (marketing) cabinOf.set(marketing, /^eco$/i.test(cabin) ? 'Economy' : titleCase(cabin))
        }
      }
    }
  }

  const checked = verteilBaggage(map, 'CHECKED')
  const cabinBag = verteilBaggage(map, 'CARRY_ON')
  const segments: TicketSegment[] = Object.entries(obj(map.datedMarketingSegments)!).flatMap(([id, raw]) => {
    const s = obj(raw)
    const dep = obj(s?.dep)
    const arrival = obj(s?.arrival)
    const from = airportOf(dep?.stationCode)
    const to = airportOf(arrival?.stationCode)
    if (!from || !to) return []
    const carrier = str(s?.carrierCode)?.toUpperCase() ?? null
    const num = str(s?.flightNumber)
    return [{
      airline: carrier ? AIRLINES[carrier] ?? carrier : null,
      flightNo: num ? (carrier ? `${carrier} ${num}` : num) : null,
      cabin: cabinOf.get(id) ?? null,
      status: null,
      from: point(from, str(dep?.schedDateTime)),
      to: point(to, str(arrival?.schedDateTime)),
      duration: null,
      checkedBaggage: checked,
      cabinBaggage: cabinBag,
      meal: null,
    }]
  }).sort((a, b) => `${a.from.date ?? ''}${a.from.time ?? ''}`.localeCompare(`${b.from.date ?? ''}${b.from.time ?? ''}`))
  if (segments.length === 0) return null

  const ticketOf = new Map<string, string>()
  for (const doc of arr(ticketed?.ticketDocInfos).map(obj)) {
    for (const t of arr(doc?.tickets).map(obj)) {
      const n = eticketNumber(t?.ticketNumber)
      if (n && !/emd/i.test(String(t?.ticketDocType ?? ''))) ticketOf.set(String(doc?.paxRefId), n)
    }
  }
  const byKey = new Map(requestedPeople.map((p) => [nameKey(p.name), p]))
  const passengers: TicketPassenger[] = Object.entries(obj(map.passengers) ?? {}).map(([id, raw]) => {
    const person = obj(obj(raw)?.individual)
    const name = [...arr(person?.givenNames).map(str), str(person?.surname)].filter(Boolean).join(' ')
    const known = byKey.get(nameKey(name))
    return { name: known?.name ?? titleCase(name), type: typeName(obj(raw)?.ptc) ?? known?.type ?? null, eticket: ticketOf.get(id) ?? null }
  }).filter((p) => p.name)

  const airlineRef = airOrders.flatMap((o) => arr(o?.bookingRefs)).map(obj).find((r) => obj(r?.bookingEntity)?.carrierCode)
  return {
    airlinePnr: str(airlineRef?.bookingId)?.toUpperCase() ?? null,
    ticketed: ticketOf.size > 0,
    passengers,
    segments,
    refundable: null,
    dateChange: null,
  }
}

/** Null when the store has no flight booking for the order. */
export async function ticketDataFromStore(orderId: number): Promise<FlightTicketData | null> {
  const rows = await fetchFlightBookings([orderId])
  // The latest row is the live booking after a re-price or reissue.
  const row = rows[rows.length - 1]
  return row ? ticketDataFromRow(orderId, row) : null
}

/** One `aahaas_flight_bookingsv2` row → ticket data. Pure. */
export function ticketDataFromRow(
  orderId: number,
  row: { pnr: string | null; pnr_number?: string | null; requested_data: string | null; response_data: string | null },
): FlightTicketData {
  const requested = obj(parse(row.requested_data)) ?? {}
  const response = parse(row.response_data)
  const warnings: string[] = []

  const people = Array.isArray(parse(requested.allPassengers)) ? (parse(requested.allPassengers) as unknown[])
    : Object.values(obj(requested.passengers) ?? {}).flatMap((g) => (Array.isArray(g) ? g : []))
  const { all: tickets, byName } = ticketsOf(response)

  const requestedPeople: TicketPassenger[] = people
    .map((p) => obj(p))
    .filter((p): p is Record<string, unknown> => Boolean(p))
    .map((p) => {
      const first = str(p.firstName ?? p.givenName)
      const last = str(p.lastName ?? p.surname)
      const name = [first, last].filter(Boolean).join(' ')
      const rawType = (str(p.type ?? p.passengerType ?? p.ptc) ?? '').toUpperCase()
      const type = /^(ADT|ADULT)/.test(rawType) ? 'Adult' : /^(CHD|CNN|CHILD)/.test(rawType) ? 'Child' : /^(INF|INFANT)/.test(rawType) ? 'Infant' : str(p.type)
      return { name, type, eticket: byName.get(norm(name)) ?? null }
    })
    .filter((p) => p.name)

  // The gateway's PNR read pairs every ticket with its traveller — exact, so it wins.
  const pnr = ticketFactsFromPnr(response, requestedPeople) ?? ticketFactsFromVerteil(response, requestedPeople)
  const passengers = pnr?.passengers.length ? pnr.passengers : requestedPeople

  if (!pnr && passengers.length === 1 && !passengers[0].eticket && tickets.length === 1) passengers[0].eticket = tickets[0]
  if (!pnr && tickets.length > 0 && passengers.some((p) => !p.eticket)) {
    warnings.push(`E-ticket numbers on file (${tickets.join(', ')}) could not be matched to passengers — upload the e-ticket PDF or type them in.`)
  }

  // Confirmed segments from the response; else the itinerary the request carried; else the searched routes.
  let raw = pnr?.segments.length ? [] : segmentsOf(response)
  if (raw.length === 0 && !pnr?.segments.length) raw = segmentsOf(parse(requested.revalidationData) ?? requested)
  const segments: TicketSegment[] = pnr?.segments.length ? pnr.segments : raw.map((s) => ({
    airline: s.carrier ? AIRLINES[s.carrier] ?? s.carrier : null,
    flightNo: s.number ? `${s.carrier && !s.number.startsWith(s.carrier) ? `${s.carrier} ` : ''}${s.number}` : null,
    cabin: s.cabin && s.cabin.length > 2 ? s.cabin : s.cabin === 'Y' ? 'Economy' : s.cabin === 'C' || s.cabin === 'J' ? 'Business' : s.cabin === 'F' ? 'First' : null,
    status: null,
    from: point(s.from, s.depart),
    to: point(s.to, s.arrive),
    duration: null,
    checkedBaggage: null,
    cabinBaggage: null,
    meal: null,
  }))
  if (segments.length === 0) {
    const routes = (obj(requested.searchData)?.routes ?? []) as unknown[]
    for (const r of Array.isArray(routes) ? routes : []) {
      const o = obj(r)
      const from = airportOf(o?.fromCode ?? o?.from)
      const to = airportOf(o?.toCode ?? o?.to)
      if (!from || !to) continue
      segments.push({
        airline: null, flightNo: null, cabin: null, status: null,
        from: point(from, str(o?.date)), to: point(to, null),
        duration: null, checkedBaggage: null, cabinBaggage: null, meal: null,
      })
    }
    if (segments.length) warnings.push('Only the searched route is on file — flight number and times are missing. Upload the e-ticket PDF.')
  }
  if (segments.length === 0) warnings.push('No flight could be read from the store booking — upload the e-ticket PDF.')
  if (segments.length && segments.every((s) => !s.checkedBaggage)) warnings.push('Baggage is not on the store booking — it prints as "—" unless you add it or upload the e-ticket PDF.')

  const contact = obj(requested.contactInformation)
  const airlineLocator = (() => {
    let found: string | null = null
    walk(response, (o) => {
      if (found) return
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === 'string' && /(airline|vendor|carrier)(record)?locator|airlinePnr|airlineConfirmation/i.test(k) && /^[A-Z0-9]{5,8}$/i.test(v.trim())) {
          found = v.trim().toUpperCase()
          return
        }
      }
    })
    return found
  })()

  return {
    orderId: String(orderId),
    bookingRef: (row.pnr?.trim() || row.pnr_number?.trim())?.toUpperCase() || null,
    airlinePnr: pnr?.airlinePnr ?? airlineLocator,
    status: pnr?.ticketed || tickets.length ? 'TICKETED' : null,
    issuedOn: null,
    passengers,
    segments,
    contact: {
      phone: str(contact?.formattedPhoneNumber) ?? str(contact?.phoneNumber),
      email: str(contact?.email)?.toLowerCase() ?? null,
    },
    refundable: pnr?.refundable ?? null,
    dateChange: pnr?.dateChange ?? null,
    source: 'store',
    warnings,
  }
}
