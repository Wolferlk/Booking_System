/** Verteil store orders → flight rows, and the backfill (no database): npx tsx scripts/check-b2c-verteil-flights.ts */
process.env.DATABASE_URL = 'mysql://none:none@127.0.0.1:1/none'
process.env.OPENAI_API_KEY = 'none'   // a module needs one to load; nothing is called
import assert from 'node:assert/strict'

const seg = (carrierCode: string, flightNumber: string, from: string, dep: string, to: string, arr: string) => ({
  carrierCode, flightNumber, dep: { stationCode: from, schedDateTime: dep }, arrival: { stationCode: to, schedDateTime: arr },
})
// Order 13766's shape, invented travellers.
const dataMap = {
  passengers: {
    PAX2: { ptc: 'ADT', individual: { givenNames: ['BEN'], surname: 'SAMPLE' } },
    PAX1: { ptc: 'CHD', individual: { givenNames: ['ANN MARY'], surname: 'SAMPLE' } },
  },
  paxSegments: { S1: { datedMarketingSegmentRefId: 'M1' }, S2: { datedMarketingSegmentRefId: 'M2' } },
  originDestinations: { 'MAN-CMB': { origin: 'MAN', dest: 'CMB' } },
  baggageAllowances: { a: { type: 'CHECKED', weightAllowances: [{ maxWeight: 40, totalMaxWeight: 40 }] } } as Record<string, unknown>,
  datedMarketingSegments: {
    M2: seg('GF', '144', 'BAH', '2026-12-31T23:45', 'CMB', '2027-01-01T09:45'),
    M1: seg('GF', '4', 'MAN', '2026-12-31T10:10', 'BAH', '2026-12-31T20:00'),
  },
}
const airOrders = [{
  bookingRefs: [{ bookingId: 'XXXXXX', bookingEntity: { org: { name: 'F1' } } }, { bookingId: 'EFYBLD', bookingEntity: { carrierCode: 'GF' } }],
  orderItems: [{ fareDetails: [{ fareComponents: [{ paxSegmentRefIds: ['S1', 'S2'], cabin: { cabinCode: 'Y', cabinName: 'ECONOMY' } }] }] }],
}]
const response = {
  data: {
    verteilOrderResponse: { airOrders, dataMap },
    ticketing: { response: { airOrders, dataMap, ticketDocInfos: [
      { paxRefId: 'PAX1', tickets: [{ ticketNumber: '072-1111111111', ticketDocType: 'E_TICKET' }] },
      { paxRefId: 'PAX2', tickets: [{ ticketNumber: '0722222222222', ticketDocType: 'E_TICKET' }] },
    ] } },
  },
}
const row = (order_id: number, res: unknown) => ({
  order_id, pnr: null, pnr_number: 'efybld', flight_provider: 'verteil', response_data: JSON.stringify(res),
  requested_data: JSON.stringify({ searchData: { routes: [{ from: 'MAN', fromCode: 'MAN', to: 'CMB', toCode: 'CMB', date: '2026-12-31' }] } }),
})

async function main() {
  const { ticketDataFromRow } = await import('../src/lib/flight-ticket/store-ticket')
  const d = ticketDataFromRow(13766, row(13766, response))
  assert.deepEqual(d.segments.map((s) => [s.flightNo, s.from.code, s.from.date, s.from.time, s.to.code, s.to.date, s.to.time, s.cabin, s.checkedBaggage]), [
    ['GF 4', 'MAN', '2026-12-31', '10:10', 'BAH', '2026-12-31', '20:00', 'Economy', '40 kg'],
    ['GF 144', 'BAH', '2026-12-31', '23:45', 'CMB', '2027-01-01', '09:45', 'Economy', '40 kg'],
  ])
  assert.deepEqual([d.bookingRef, d.airlinePnr, d.status], ['EFYBLD', 'EFYBLD', 'TICKETED'])
  assert.deepEqual(d.passengers, [
    { name: 'Ben Sample', type: 'Adult', eticket: '0722222222222' },
    { name: 'Ann Mary Sample', type: 'Child', eticket: '0721111111111' },
  ])
  // Before ticketing: the flights are there, no ticket number is made up.
  const held = ticketDataFromRow(1, row(1, { data: { verteilOrderResponse: { airOrders, dataMap } } }))
  assert.equal(held.segments.length, 2)
  assert.ok(held.status === null && held.passengers.every((p) => p.eticket === null))
  // Emirates: a 14th digit is the check digit; one that does not agree is not a ticket number.
  const digit14 = (n: string) => {
    const r = structuredClone(response)
    r.data.ticketing.response.ticketDocInfos[1].tickets[0].ticketNumber = n
    return ticketDataFromRow(1, row(1, r)).passengers[0].eticket
  }
  const base = '1761234567890'
  assert.equal(digit14(`${base}${Number(base) % 7}`), base)
  assert.equal(digit14(`${base}${(Number(base) + 1) % 7}`), null)
  // Legs with different allowances: none is claimed for all.
  const mixed = structuredClone(response)
  mixed.data.ticketing.response.dataMap.baggageAllowances.b = { type: 'CHECKED', weightAllowances: [{ unit: 'KG', totalMaxWeight: 25 }] }
  assert.equal(ticketDataFromRow(1, row(1, mixed)).segments[0].checkedBaggage, null)

  /* ── backfill, on fakes: 900 was placed, 901 has a store flight, 902 has none, 903 is locked ── */
  const { prisma } = await import('../src/lib/prisma')
  const { backfillStoreFlights } = await import('../src/lib/b2c-placement')
  const settings = new Map<string, string>([['b2c_placed:900', '{}']])
  const flights: any[] = []
  let storeReads = 0
  const bookings = ['900', '901', '902', '903'].map((ref) => ({ id: `id${ref}`, bookingRef: ref, isNumber: ref, flights: [] }))
  const stub = (model: string, fns: Record<string, unknown>) => Object.defineProperty(prisma, model, { configurable: true, value: fns })
  stub('booking', {
    findMany: async (q: any) => {
      assert.equal(q.where.agent, 'Aahaas B2C')
      assert.deepEqual(q.where.flights, { none: {} })
      return bookings.filter((b) => !flights.some((f) => f.bookingId === b.id)).map((b) => ({ ...b, flights: [] }))
    },
  })
  stub('systemSetting', {
    findMany: async (q: any) => q.where.key.in.filter((k: string) => settings.has(k)).map((key: string) => ({ key })),
    upsert: async (q: any) => { settings.set(q.where.key, q.create.value) },
  })
  stub('bookingEventLog', { create: async () => ({}) })
  stub('flight', { create: async (q: any) => { flights.push(q.data) } })
  const store = {
    configured: () => true,
    liveOrderId: async (id: number) => id,
    locked: async (id: string) => id === 'id903',
    flightRows: async (ids: number[]) => {
      storeReads++
      assert.deepEqual(ids, [901, 902])
      return [row(901, response)] as any
    },
  }

  assert.deepEqual(await backfillStoreFlights(store), { checked: 2, filled: ['901'], failed: 0 })
  assert.deepEqual(flights.map((f) => [f.bookingId, f.flightNo, f.fromApt, f.depTime, f.toApt, f.arrTime, f.notes]), [
    ['id901', 'GF 4', 'MAN', '10:10', 'BAH', '20:00', 'Aahaas store PNR EFYBLD · Airline PNR EFYBLD · Economy'],
    ['id901', 'GF 144', 'BAH', '23:45', 'CMB', '09:45', 'Aahaas store PNR EFYBLD · Airline PNR EFYBLD · Economy'],
  ])
  assert.ok(settings.has('b2c_flights_filled:901') && settings.has('b2c_flights_filled:902') && !settings.has('b2c_flights_filled:903'))
  // Next tick: all answered, so the store is not read — even if staff deleted the flights.
  flights.length = 0
  assert.deepEqual(await backfillStoreFlights(store), { checked: 0, filled: [], failed: 0 })
  assert.equal(storeReads, 1)
  console.log('ok: Verteil reader and flight backfill')
  process.exit(0)
}
main().catch((e) => { console.error(e); process.exit(1) })
