/**
 * The lead guest's name on Apple System amendments — runs the real sync against
 * an in-memory booking. No database, no network:
 *   npx tsx scripts/check-as-lead-guest.ts
 */
import assert from 'node:assert/strict'
import net from 'node:net'

process.env.DATABASE_URL = 'mysql://none:none@127.0.0.1:1/none'
process.env.OPENAI_API_KEY = 'none' // modules only need it to load
net.Socket.prototype.connect = function () { throw new Error('network is blocked in this check') } as never
globalThis.fetch = (async () => { throw new Error('network is blocked in this check') }) as never

type Row = Record<string, any>
let booking: Row, passengers: Row[], settings: Map<string, string>, activity: Row[], imported: boolean, note: Row | null
let apple: string, flow: string | null, onWrite: (() => void) | null

const model = (own: Row = {}) => new Proxy(own, {
  get: (t, k: string) => t[k] ?? (async () => (k === 'findMany' ? [] : k === 'count' ? 0 : /Many$/.test(k) ? { count: 0 } : null)),
})
const prisma: Row = new Proxy({
  $transaction: async (ops: any) => Promise.all(ops),
  booking: model({
    findUnique: async () => ({ ...booking, passengers: passengers.map((p) => ({ ...p })) }),
    update: async ({ data }: Row) => Object.assign(booking, data),
  }),
  passenger: model({
    updateMany: async ({ where, data }: Row) => {
      onWrite?.()
      const hit = passengers.filter((p) => p.id === where.id && p.name === where.name)
      hit.forEach((p) => Object.assign(p, data))
      return { count: hit.length }
    },
  }),
  systemSetting: model({
    findUnique: async ({ where }: Row) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key), updatedAt: new Date() } : null),
    upsert: async ({ where, create }: Row) => { settings.set(where.key, create.value); return {} },
  }),
  statusEvent: model({ findFirst: async ({ where }: Row) => (imported && where.note.startsWith === 'Imported from AppleSystem' ? { id: 'e' } : null) }),
  activityLog: model({
    findFirst: async ({ where }: Row) => activity.find((a) => where.entityId.in.includes(a.entityId) && a.details.includes(where.details.contains)) ?? null,
  }),
  passengerSpecialNote: model({
    findUnique: async ({ where }: Row) => (note?.nameKey === where.bookingRef_nameKey.nameKey ? note : null),
    update: async ({ data }: Row) => Object.assign(note!, data),
  }),
} as Row, { get: (t, k: string) => (t[k] ??= model()) })

const quote = () => ({
  quotation_no: '501090', reference_id: '1', revision: 4,
  pnl: { quotation_info: { is_number: 'IS 49378', pax: { adult: 2, child: 0 }, currency: 'USD', agent_name: 'ANTS' }, cost: { total: 100 } },
  confirmation_voucher: { guest_name: apple },
  itinerary: [{ day: 1, date: '2027-01-05', route: 'A' }, { day: 2, date: '2027-01-06', route: 'B' }],
})
const stub = (path: string, exports: Row) => {
  const id = require.resolve(path)
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [] } as never
}
stub('../src/lib/prisma', { prisma, default: prisma })
stub('../src/lib/as-quote-lookup', {
  ASLookupError: class extends Error {},
  fetchQuoteForRef: async () => ({ quote: quote(), row: { is_number: 'IS 49378', quotation_no: '501090' } }),
})
const realFlow = require('../src/lib/flow-parties')
stub('../src/lib/flow-parties', {
  ...realFlow,
  withFlowParties: async (m: Row) => (m.flowParties ? m : realFlow.applyFlowParties(m, flow ? { guestName: flow } : null)),
})
const { syncBookingFromAs } = require('../src/lib/as-booking-sync')
const { largeChangeHold } = require('../src/lib/as-upcoming-sync')

const REF = 'IS49378'
const pax = (name: string, extra: Row = {}) => ({ id: `p-${name}`, name, isLead: true, passport: null, ...extra })
const last = () => JSON.parse(settings.get(`as_extras:${REF}`) ?? '{}').guestName ?? null

async function fresh(o: { here: Row[]; apple: string; last?: string; flow?: string; edited?: boolean; imported?: boolean; created?: string }) {
  passengers = o.here; apple = o.apple; flow = o.flow ?? null; imported = o.imported ?? true; note = null; onWrite = null
  settings = new Map(o.last ? [[`as_extras:${REF}`, JSON.stringify({ guestName: o.last })]] : [])
  activity = o.edited ? [{ entityId: REF, details: '{"fields":["passengerUpdates"]}' }] : [{ entityId: 'B', details: '{"op":"as_full_sync","seededPassengers":0}' }]
  booking = {
    id: 'B', bookingRef: REF, isNumber: REF, cntlNumber: '501090CNTL', agent: 'ANTS', status: 'DRAFT', version: 1,
    createdAt: new Date(o.created ?? '2026-10-14'), arrivalDate: new Date('2027-01-05'), departureDate: new Date('2027-01-06'),
    paxAdults: 2, paxChildren: 0, quotedTotal: 100, currency: 'USD', itineraryItems: [], accommodations: [], emergencyContacts: [],
  }
}
/** One automatic check, exactly as as-upcoming-sync does it: preview, hold, apply the rest. */
async function auto() {
  const opts = { actorName: 'check', mode: 'upcoming' }
  const p = await syncBookingFromAs(REF, { ...opts, preview: true })
  const held = largeChangeHold(p, '2026-12-30')
  const r = await syncBookingFromAs(REF, {
    ...opts,
    selection: {
      fields: p.fields.map((f: Row) => f.field).filter((f: string) => !held.fields.has(f)),
      sections: p.sections.filter((s: Row) => !s.skipped).map((s: Row) => s.section), conflicts: [], fingerprint: p.fingerprint,
    },
  })
  return { held: held.fields.has('leadGuest') as boolean, changed: r.fields.some((f: Row) => f.field === 'leadGuest') as boolean, notes: held.notes as string[] }
}

const cases: [string, () => Promise<void>][] = [
  ['IS49378: older booking, untouched since import → renamed', async () => {
    await fresh({ here: [pax('Apple Holidays')], apple: 'Mr Piyush Pendke' })
    assert.deepEqual(await auto(), { held: false, changed: true, notes: [] })
    assert.equal(passengers[0].name, 'Mr Piyush Pendke'); assert.equal(last(), 'Mr Piyush Pendke')
    assert.equal('leadGuest' in booking, false)
  }],
  ['second change follows too, and a repeat run changes nothing', async () => {
    await fresh({ here: [pax('Asfar shaik')], apple: 'Asfar shaikh', last: 'Asfar shaik' })
    await auto(); apple = 'Asfar Ahmed'; await auto()
    assert.equal(passengers[0].name, 'Asfar Ahmed'); assert.equal((await auto()).changed, false)
  }],
  ['name typed in OPS is held, not replaced', async () => {
    await fresh({ here: [pax('Typed Here')], apple: 'New Name', last: 'Old Name' })
    const r = await auto()
    assert.equal(r.held, true); assert.equal(passengers[0].name, 'Typed Here'); assert.equal(last(), 'Old Name')
  }],
  ['held name can be taken by a person', async () => {
    await fresh({ here: [pax('Typed Here')], apple: 'New Name', last: 'Old Name' })
    const p = await syncBookingFromAs(REF, { actorName: 'x', mode: 'manual', preview: true })
    await syncBookingFromAs(REF, { actorName: 'x', mode: 'manual', selection: { fields: ['leadGuest'], sections: [], conflicts: [], fingerprint: p.fingerprint } })
    assert.equal(passengers[0].name, 'New Name')
  }],
  ['older booking with a passenger edit on record is held', async () => {
    await fresh({ here: [pax('ABC')], apple: 'New Name', edited: true })
    assert.equal((await auto()).held, true); assert.equal(passengers[0].name, 'ABC')
  }],
  ['origin cannot be shown (not an Apple import / before the log) → held', async () => {
    await fresh({ here: [pax('ABC')], apple: 'New Name', imported: false }); assert.equal((await auto()).held, true)
    await fresh({ here: [pax('ABC')], apple: 'New Name', created: '2026-03-01' }); assert.equal((await auto()).held, true)
  }],
  ['pre-arrival run (no selection) also keeps a typed name', async () => {
    await fresh({ here: [pax('Typed Here')], apple: 'New Name', last: 'Old Name' })
    const r = await syncBookingFromAs(REF, { actorName: 'x', mode: 'prearrival' })
    assert.equal(passengers[0].name, 'Typed Here'); assert.ok(r.declined.includes('leadGuest'))
  }],
  ['only the lead row changes, its other details stay', async () => {
    await fresh({ here: [pax('Old Name', { age: 40 }), pax('Wife', { isLead: false, passport: 'N1' })], apple: 'New Name', last: 'Old Name' })
    await auto()
    assert.deepEqual(passengers.map((p) => [p.name, p.age ?? null, p.passport]), [['New Name', 40, null], ['Wife', null, 'N1']])
  }],
  ['held: passport on file, or the new lead is already on the list', async () => {
    await fresh({ here: [pax('Old Name', { passport: 'N9' })], apple: 'New Name', last: 'Old Name' }); assert.equal((await auto()).held, true)
    await fresh({ here: [pax('Old Name'), pax('New Name', { isLead: false })], apple: 'Mr New Name', last: 'Old Name' }); assert.equal((await auto()).held, true)
  }],
  ['placeholder and blank names never replace a guest', async () => {
    for (const a of ['Miss Aahaas Enquiry', '']) {
      await fresh({ here: [pax('Real Guest')], apple: a, last: 'Real Guest' }); await auto()
      assert.equal(passengers[0].name, 'Real Guest'); assert.equal(last(), 'Real Guest')
    }
  }],
  ['AI Quotation name still replaces the Apple one', async () => {
    await fresh({ here: [pax('Aahaas Enquiry')], apple: 'Aahaas Enquiry', flow: 'Flow Guest', edited: true }); await auto()
    assert.equal(passengers[0].name, 'Flow Guest')
  }],
  ['edited while the sync ran → the edit wins', async () => {
    await fresh({ here: [pax('Old Name')], apple: 'New Name', last: 'Old Name' })
    onWrite = () => { passengers[0].name = 'Just Typed' }
    assert.equal((await auto()).changed, false); assert.equal(passengers[0].name, 'Just Typed'); assert.equal(last(), 'Old Name')
  }],
  ['special note moves with the name', async () => {
    await fresh({ here: [pax('Old Name')], apple: 'New Name', last: 'Old Name' })
    note = { nameKey: 'old name', note: 'Wheelchair' }; await auto()
    assert.equal(note.nameKey, 'new name')
  }],
]

async function main() {
  let failed = 0
  for (const [name, run] of cases) {
    try { await run(); console.log('ok  ', name) } catch (e) { failed++; console.log('FAIL', name, '\n', e) }
  }
  console.log(`${cases.length - failed}/${cases.length} passed`)
  process.exit(failed ? 1 : 0)
}
main()
