/** Checks for the sold-as details on agenda rows (no database): npx tsx scripts/check-b2c-sold-lines.ts */
import assert from 'node:assert/strict'
import { buildSoldLines, matchSoldLines, parseQuoteLines, soldDocList, soldDocText, soldDocTexts, vehicleLabel, type StoreLine } from '../src/lib/b2c-sold-lines'

let n = 0
const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); n++ }
// Real rows of the store, 29 Dec 2026.
const row = (o: Partial<StoreLine>): StoreLine => ({ service_date: '2027-02-20', product_name: null, package_name: null, vehicle_label: null, ...o })
const airport = 'PVT Transfer - 01 Way Hanoi Airport – Hanoi Centre or Vice Versa Transfer (Daytime, No Guide)'
const cruise = 'SIC - Halong Bay Full Day Cruise (Sung Sot - Titop) incl. Kayak / Bamboo Boat with local lunch'

eq(vehicleLabel('Van 9 seater', 9), 'Van 9 seater', 'no repeat')
eq(vehicleLabel('Van 16 seater', 9), 'Van 16 seater (9 seats on this rate)', 'two different numbers')

// Order 17166: 4 seats picked, 8-pax rate booked.
const store = [
  row({ product_name: airport, lifestyle_id: 25171, package_id: 162938, package_name: '8 Pax', vehicle_label: 'Regular', total_occupancy: 8, max_adult_occupancy: 8, pickup_time: '08:00-09:00', adults: 2 }),
  row({ service_date: '2027-02-21', product_name: cruise, lifestyle_id: 24412, package_id: 158120, package_name: 'Deluxe cruise - Standard transfer with local lunch', vehicle_label: 'Per Pax', total_occupancy: 20, max_adult_occupancy: 20, pickup_time: '08:15-20:31', adults: 2, shared_ride: 1 }),
]
const quote = parseQuoteLines(JSON.stringify([
  { date: '2027-02-20', lines: [
    { type: 'TRANSFER', planned: 'Noi Bai Airport to Hanoi Transfer', state: 'PICKED', product: { lifestyle_id: 25171, category: 'Transport', vehicle: { name: 'Regular', seats: 4, package_id: 162934, pickup_window: '08:00-09:00', chosen_by: 'CUSTOMER' } } },
    { type: 'LIFESTYLE', planned: 'Water Puppet', state: 'REMOVED', product: { lifestyle_id: 24888 }, remark: { text: 'gone' } },
  ] },
  { date: '2027-02-21', lines: [
    { type: 'LIFESTYLE', planned: cruise, state: 'PICKED', product: { lifestyle_id: 24412, category: 'Tours', chosen_package: { package_id: 158120, label: 'Deluxe cruise - Standard transfer with local lunch', window: '08:15-20:31' } }, remark: { text: 'Ha Long Bay full-day cruise from Hanoi' } },
  ] },
]))
eq(quote.length, 2, 'removed line dropped')
const lines = buildSoldLines(store, quote)
eq([lines[0].vehicle, lines[0].bookedAs, lines[0].hours, lines[0].byHand, lines[0].package], ['Regular (4 seats)', 'Regular (8 seats)', '08:00-09:00', true, null], '17166 transfer')
eq([lines[1].vehicle, lines[1].package, lines[1].remark, lines[1].bookedAs], [null, 'Deluxe cruise - Standard transfer with local lunch', 'Ha Long Bay full-day cruise from Hanoi', null], '17166 cruise')
eq(buildSoldLines(store)[0].vehicle, 'Regular (8 seats)', 'no quotation: what the store booked')
eq(matchSoldLines([{ date: '2027-02-21', toPoint: cruise }, { date: '2027-02-20', toPoint: airport }, { date: '2027-02-22', toPoint: 'Day at leisure' }], lines).map((l) => l?.productId ?? null), [24412, 25171, null], 'rows find their line')
eq(matchSoldLines([{ date: '2027-02-23', toPoint: cruise }], lines)[0]?.productId, 24412, 'moved to another day, exact title')

// What is and is not a vehicle.
const veh = (o: Partial<StoreLine>) => buildSoldLines([row(o)])[0]
eq(veh({ product_name: 'SIC - Phu Quoc 4 Islands by Speedboat & Cable Car', package_name: 'One-way cable car', vehicle_label: 'Per Pax', total_occupancy: 4, shared_ride: 1 }).vehicle, null, 'cable car is a package')
eq(veh({ product_name: 'Aquatopia Water Park Entrance Ticket', package_name: 'Admission ticket', vehicle_label: 'Regular', total_occupancy: 50 }).vehicle, null, 'ticket')
eq(veh({ product_name: 'PVT Transfer - Full Day Ba Na Hills from Da Nang (Transfer + guide)', package_name: 'Including Indian lunch', vehicle_label: '2 pax', total_occupancy: 2 }), { ...veh({ product_name: 'PVT Transfer - Full Day Ba Na Hills from Da Nang (Transfer + guide)', package_name: 'Including Indian lunch', vehicle_label: '2 pax', total_occupancy: 2 }), vehicle: 'Private vehicle (2 seats)', package: 'Including Indian lunch' }, 'Ba Na Hills')
eq(veh({ product_name: 'Singapore City Tour', package_name: 'Package Type', vehicle_label: '13 Seater Van', total_occupancy: 11 }).vehicle, '13 Seater Van (11 seats on this rate)', 'named size')

// Order 17144: one product, both ways on one day.
const p2p = { lifestyle_id: 19147, lifestyle_name: 'Private One-Way Point-to-Point Transfer – Hotel / Sightseeing', package_id: 148760, package_name: 'Package Type', vehicle_label: 'Car', total_occupancy: 3 }
const legs = buildSoldLines([
  row({ ...p2p, product_name: 'Hotel to Universal Studios – Private Transfer' }),
  row({ ...p2p, product_name: 'Universal Studios to Hotel – Private Transfer' }),
])
eq(legs[0].package, null, '"Car" said once')
eq(matchSoldLines([
  { date: '2027-02-20', fromPoint: 'Universal Studios', toPoint: 'Hotel' },
  { date: '2027-02-20', fromPoint: 'Hotel', toPoint: 'Universal Studios' },
], legs).map((l) => l?.titles[0]), ['Universal Studios to Hotel – Private Transfer', 'Hotel to Universal Studios – Private Transfer'], 'direction kept')
// Documents.
const ninh = buildSoldLines([row({ product_name: 'SIC - Ninh Binh Day Tour (Hoa Lu - Tam Coc) with local lunch', lifestyle_id: 24413, package_name: 'Limousine transfer', vehicle_label: 'Per Pax', pickup_time: '07:30-18:20', adults: 2, shared_ride: 1 })])
eq(soldDocText({ ...ninh[0], remark: 'internal', byHand: true }), 'Package: Limousine transfer  ·  Runs 7:30 AM – 6:20 PM  ·  2 travelling', '17176, nothing internal')
eq(soldDocText(lines[0]), 'Vehicle: Private vehicle (4 seats)  ·  2 travelling', '17166 transfer: the vehicle the quotation picked')
eq(soldDocText({ ...ninh[0], bookedAs: 'Standard bus' }), 'Runs 7:30 AM – 6:20 PM  ·  2 travelling', 'package not settled: left out')
const picked = (name: string) => soldDocText(buildSoldLines(store, [{ ...quote[0], vehicle: { ...quote[0].vehicle!, name, seats: 6 } }])[0])
eq([picked('Regular'), picked('Van 6 seater')], ['Vehicle: Private vehicle (6 seats)  ·  2 travelling', 'Vehicle: Van 6 seater  ·  2 travelling'], '17230: 6 seats picked, 8 booked')
eq(soldDocText(buildSoldLines(store)[0]), 'Vehicle: Private vehicle (8 seats)  ·  2 travelling', '"Regular" is no name for a guest, no pickup window')
eq(soldDocText(legs[0]), 'Vehicle: Car (3 seats)', 'named vehicle')
eq(soldDocTexts([{ date: '2027-02-22', toPoint: 'Day at leisure' }, { date: '2027-02-21', toPoint: cruise }], lines).map(Boolean), [false, true], 'row texts')
eq(soldDocTexts([{ date: '2027-02-22' }], []), [''], 'other bookings')
eq(soldDocList(lines).map((l) => l.date), ['2027-02-20', '2027-02-21'], 'list')
console.log(`${n} checks passed`)
