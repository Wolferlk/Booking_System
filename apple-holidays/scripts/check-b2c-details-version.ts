/**
 * Checks for "Change details" versions of the same store order (no database,
 * no store: both are faked in memory): npx tsx scripts/check-b2c-details-version.ts
 */
process.env.DATABASE_URL = 'mysql://none:none@127.0.0.1:1/none'
process.env.OPENAI_API_KEY = 'none'
import assert from 'node:assert/strict'

/* eslint-disable @typescript-eslint/no-explicit-any */
const OLD = 'Rajneesh Agarwal', NEW = 'Rajneesh Gupta', ID = 20000
const store = { versions: [] as any[], changes: [] as any[], lead: NEW, leadSource: 'confirmation', phone: '+919800000001' }

// The store reader, replaced before anything imports it.
const dbPath = require.resolve('../src/lib/b2c-db')
const real = require(dbPath)
require.cache[dbPath]!.exports = {
  ...real,
  isB2cConfigured: () => true,
  b2cQuery: async (sql: string) => {
    if (/information_schema\.TABLES/.test(sql)) return [{ n: 3 }]
    if (/FROM tbl_checkout_versions/.test(sql)) return store.versions
    if (/FROM tbl_checkout_line_changes/.test(sql)) return store.changes
    if (/checkouts_more_data_refresh/.test(sql)) return [{ n: 0 }]
    if (/tbl_checkout_ids/.test(sql)) return [{ id: ID, order_version: 2, checkout_status: 'Confirmed', checkout_date: '2026-12-01 10:00:00' }]
    return []
  },
  fetchOrderHeaderById: async () => ({ orderId: ID, order_id: ID, checkout_id: ID, arrival: '2027-03-01', departure: '2027-03-04', bookedDate: '2026-12-01', productLines: 1 }),
  fetchOrderProducts: async () => [{
    id: 1, order_id: ID, checkout_id: 501, category_id: 3, maincat_type: 'Lifestyle', product_id: 9, product_name: 'Kandy day tour',
    service_date: '2027-03-01', adult_quantity: 2, child_quantity: 0, quantity: 2, net_cost_amount: '80', net_total_amount: '100',
    net_seling_amount: '100', base_currency: 'USD', paid_currency: 'USD', product_country: 'LK', product_city: 'Kandy',
  }],
  fetchOrderCustomers: async () => [{ order_id: ID, customer_name: 'admin6611', customer_email: 'admin@it.aahaas.com', customer_phone: null, checkout_status: 'Confirmed', total_amount: '100', currency: 'USD' }],
  fetchFlightBookings: async () => [],
  fetchOrderTransportLegs: async () => [],
  fetchQuotationTrips: async () => new Map(),
  fetchOrderLineTravellers: async () => [],
  fetchPassengerDetails: async () => [],
  fetchOrderLineBookingNames: async () => [],
  fetchOrderLeadSources: async () => [{ order_id: ID, source: store.leadSource, lead_passenger: JSON.stringify({ name: store.lead, phone: store.phone }), name: null, email: null, phone: null }],
}

// Hotels, tickets and agenda: only whether they were asked for matters here.
const touched: string[] = []
const placementPath = require.resolve('../src/lib/b2c-placement')
const agendaPath = require.resolve('../src/lib/agenda-auto-generate')
const placement = require(placementPath), agenda = require(agendaPath)
require.cache[placementPath]!.exports = { ...placement, placeB2cOrder: async () => {
  touched.push('services')
  const none = { created: 0, own: 0, ownUpdated: 0, ownRemoved: 0 }
  return { orderId: ID, hotels: none, flights: none, tickets: { changes: [], needsHand: [] } }
} }
require.cache[agendaPath]!.exports = { ...agenda, rebuildUntouchedAgenda: async () => { touched.push('agenda'); return { state: 'none' } } }

const version = (n: number, lane: string, status = 'complete') => ({ checkout_id: ID, version: n, status, lane, reason: null, created_stamp: '2026-12-28 10:00:00', age_minutes: 60 })
const change = (n: number, type: string, note: string | null = null) => ({ version: n, checkout_line_id: n * 10, change_type: type, supplier_held: 0, note })

async function main() {
  const { prisma } = await import('../src/lib/prisma') as any
  const { onlyDetailsSince, renameEvidence } = await import('../src/lib/b2c-same-order')
  const { syncB2cBooking } = await import('../src/lib/b2c-booking-sync')
  let checks = 0
  const ok = (got: unknown, want: unknown, what: string) => { assert.deepEqual(got, want, what); checks++ }

  // ── The two decisions ──
  const v = (n: number, lane: string, status = 'complete') => ({ version: n, lane, status })
  ok(onlyDetailsSince([v(1, 'console'), v(2, 'details')], 1, 2), true, 'details only')
  ok(onlyDetailsSince([v(1, 'console'), v(2, 'console'), v(3, 'details')], 1, 3), false, 'a product version waits behind it')
  ok(onlyDetailsSince([v(1, 'console'), v(3, 'details')], 1, 3), false, 'a version is missing')
  ok(onlyDetailsSince([v(1, 'console'), v(2, 'details', 'failed')], 1, 2), false, 'not finished')
  const note = (t: string | null) => [{ changeType: 'renamed', note: t }]
  ok(renameEvidence(note(`Mr ${OLD} → ${NEW}`), `Mr. ${OLD.toUpperCase()}`), 'proven', 'title and case do not matter')
  ok(renameEvidence(note(`${OLD} -> ${NEW}`), 'Somebody Else'), 'renamed', 'typed in ops')
  ok(renameEvidence(note(`${OLD}a -> ${NEW}`), OLD), 'renamed', 'part of a longer name proves nothing')
  ok(renameEvidence(note(`${OLD} -> ${NEW}`), 'Rajneesh'), 'renamed', 'one word proves nothing')
  ok(renameEvidence(note(null), OLD), 'renamed', 'no note')
  ok(renameEvidence([{ changeType: 'repriced', note: OLD }], OLD), null, 'no rename')

  // ── Update Booking preview, whole path ──
  const settings = new Map<string, string>()
  let here = OLD, imported: string | undefined
  let settled: Record<string, unknown> = {}
  const booking = () => ({
    id: 'B', bookingRef: String(ID), version: 1, status: 'DRAFT', agent: 'Aahaas B2C', isNumber: String(ID),
    arrivalDate: new Date('2027-03-01'), departureDate: new Date('2027-03-04'), paxAdults: 2, paxChildren: 0, paxInfants: 0,
    quotedTotal: 100, currency: 'USD', contactEmail: 'g@x.com', contactPhone: store.phone, contactWhatsapp: store.phone,
    contactCountry: null, tourDestination: null, operationCountry: 'SRILANKA', itineraryItems: [],
    passengers: [{ id: 'P', name: here, isLead: true }],
    pnl: { id: 'L', lockedAt: null, isPnlData: imported ? { leadPassengerName: imported } : {}, paxAdults: 2, paxChildren: 0, lineItems: [] },
    ...settled,
  })
  prisma.booking = { findUnique: async () => booking(), findFirst: async () => booking() }
  prisma.systemSetting = {
    findUnique: async ({ where }: any) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
    create: async ({ data }: any) => { settings.set(data.key, data.value) },
    update: async ({ where, data }: any) => { settings.set(where.key, data.value) },
    upsert: async ({ where, create }: any) => { settings.set(where.key, create.value) },
    findMany: async () => [],
  }
  const lead = async (o: { here?: string; note?: string | null; imported?: string; baseline?: string; source?: string; renamed?: boolean }) => {
    here = o.here ?? OLD; imported = o.imported; store.leadSource = o.source ?? 'confirmation'
    store.versions = [version(1, 'console'), version(2, 'details')]
    store.changes = o.renamed === false ? [] : [change(2, 'renamed', o.note ?? null)]
    settings.clear()
    if (o.baseline) settings.set(`b2c_sync_state:${ID}`, JSON.stringify({ at: 'x', by: 'x', version: 1, changed: [], baseline: { leadPassenger: o.baseline }, itinerarySig: [] }))
    const r = await syncB2cBooking(String(ID), { mode: 'preview', actorId: 'x', actorName: 'x' })
    const c = r.changes.find((x) => x.key === 'leadPassenger')
    return c ? (c.recommended ? 'auto' : 'ask') : 'none'
  }
  const log = `${OLD} -> ${NEW}`
  ok(await lead({ note: log }), 'auto', 'the log names our lead')
  ok(await lead({ note: 'lead passenger changed', imported: OLD }), 'auto', 'known from the import')
  ok(await lead({ note: 'lead passenger changed' }), 'ask', 'nothing proves it: a person decides')
  ok(await lead({ note: log, here: 'Typed In Ops' }), 'ask', 'an ops edit is never overwritten by itself')
  ok(await lead({ note: log, source: 'payment-link' }), 'auto', 'paid booking: lead kept on the payment link')
  ok(await lead({ renamed: false, source: 'payment-link', imported: OLD }), 'none', 'a payment link alone renames nobody')
  ok(await lead({ note: log, here: NEW }), 'none', 'already right')
  ok(await lead({ note: log, here: 'Typed In Ops', imported: NEW }), 'none', 'edited here after the rename was read')
  ok(await lead({ note: log, baseline: NEW }), 'none', 'ops went back to the old name after the update')
  ok(await lead({ note: 'x', baseline: OLD }), 'auto', 'changed since the last update')

  // ── The sweep ──
  const { sweepRecentAmendments } = await import('../src/lib/b2c-amendment-sweep')
  // A booking already level with the store, so only the version is under test.
  here = NEW; imported = NEW; store.leadSource = 'confirmation'; settings.clear()
  store.changes = []
  const level = await syncB2cBooking(String(ID), { mode: 'preview', actorId: 'x', actorName: 'x' })
  for (const c of level.changes) {
    if (c.key === 'itinerary') settled.itineraryItems = level.itinerary!.next.map((n) => ({ ...n, date: new Date(n.date), inclusions: null, exclusions: null }))
    else if (c.key === 'pnl') settled.pnl = { ...booking().pnl, lockedAt: new Date() }
    else settled[c.key] = /Date$/.test(c.key) ? new Date(c.to!) : c.to
  }
  /** Runs one check; `newest` last, the earlier versions being what the store holds behind it. */
  const sweep = async (all: any[], changes: any[], keep = false) => {
    store.versions = all; store.changes = changes; touched.length = 0
    if (!keep) settings.clear()
    const out = (await sweepRecentAmendments({ automationUserId: 'x' })).filter((o) => o.version === all[all.length - 1].version)
    return { out, notice: JSON.parse(settings.get(`b2c_amendment:${ID}:v${all[all.length - 1].version}`) ?? '{}') }
  }
  const V1 = version(1, 'console'), D2 = version(2, 'details'), P2 = version(2, 'console'), D3 = version(3, 'details')

  let s = await sweep([V1, D2], [])
  ok([s.notice.detailsOnly, !!s.notice.appliedAt, !!s.notice.servicesSyncedAt, s.notice.needsHand], [true, true, true, []], 'remark only: filed and settled')
  ok(touched, [], 'remark only: hotels, tickets and agenda are not touched')

  s = await sweep([V1, D2], [change(2, 'renamed', log)])
  ok([touched.length, s.notice.needsHand.length, /tell the hotels/.test(s.notice.needsHand[0])], [0, 1, true], 'rename: the team is told who to inform')

  s = await sweep([V1, P2], [change(2, 'added')])
  ok([s.notice.detailsOnly, touched.join()], [undefined, 'services,agenda'], 'product version: everything is brought in step')

  s = await sweep([V1, P2, D3], [change(2, 'added')])
  ok([s.notice.detailsOnly, touched.includes('services')], [undefined, true], 'a product version nobody applied yet hides behind the details one')

  await sweep([V1, P2], [change(2, 'added')])
  s = await sweep([V1, P2, D3], [change(2, 'added')], true)
  ok([s.notice.detailsOnly, touched.length], [true, 0], 'product version already in step: details only')

  console.log(`${checks} checks passed`)
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
