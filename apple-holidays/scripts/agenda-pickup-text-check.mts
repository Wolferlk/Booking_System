/**
 * Pickup time in the details = meeting time; two-way airport products are not added twice.
 * Pure — touches no database and no network.
 *
 *   npx tsx scripts/agenda-pickup-text-check.mts
 */
import assert from 'node:assert/strict'
import { alignPickupText } from '../src/lib/pickup-text'
import { airportCoveredSources, isTwoWayAirportTitle } from '../src/lib/agenda-airport-coverage'
import { transferLegOf } from '../src/lib/agenda-transfer-chain'

const row = (meetingTime: string | null, details: string, serviceType = 'PVT_TRANSFER') => ({ meetingTime, details, serviceType })

// 17197, 11 Jan
const d = '✈ Flight 6E 1632 (IndiGo) | HAN → CCU | Dep: 6:20 AM | Arr: 8:00 AM. Pickup from hotel lobby at 03:20 (3 hrs before departure). Please have passports ready.'
assert.equal(alignPickupText(row('02:20', d), '4 hours'), d.replace('03:20 (3 hrs before departure)', '02:20 (4 hours before departure)'))
assert.equal(alignPickupText(row('02:20', d)), d.replace('03:20 (3 hrs before departure)', '02:20'))
// Already right → untouched, in either notation.
assert.equal(alignPickupText(row('03:20', d), '4 hours'), d)
const pm = 'Pickup from hotel lobby at 4:05 PM (3 hours before departure). Bye.'
assert.equal(alignPickupText(row('16:05', pm)), pm)
assert.equal(alignPickupText(row('15:05', pm)), 'Pickup from hotel lobby at 3:05 PM. Bye.')
// No meeting time, a shared window, or an ordinary sentence → untouched.
assert.equal(alignPickupText(row(null, d)), d)
assert.equal(alignPickupText(row('02:20', d, 'SIC_TRANSFER')), d)
const tour = 'Pickup at 07:30 from your hotel. Lunch at 12:00.'
assert.equal(alignPickupText(row('08:00', tour)), tour)

// 17197 rows as the model wrote them, and the store's lines
const han = 'PVT Transfer - 01 Way Hanoi Airport – Hanoi Centre or Vice Versa Transfer (Daytime, No Guide)'
const dad = 'Da Nang Airport/Railway to Beach Hotel Transfer (Daytime, No Guide)'
const rows = [
  { date: '2027-01-04', fromPoint: 'DAD Airport', toPoint: 'The Sail Hotel Da Nang' },
  { date: '2027-01-08', fromPoint: 'The Sail Hotel Da Nang', toPoint: 'DAD Airport' },
  { date: '2027-01-08', fromPoint: 'HAN Airport', toPoint: 'Oriental Suites Hotel & Spa' },
  { date: '2027-01-11', fromPoint: 'Oriental Suites Hotel & Spa', toPoint: 'HAN Airport' },
]
assert.ok(isTwoWayAirportTitle(han)); assert.ok(!isTwoWayAirportTitle(dad))
for (const textCovered of [true, false]) {
  const src = [
    { date: '2027-01-04', title: dad, textCovered: true }, { date: '2027-01-08', title: dad, textCovered },
    { date: '2027-01-08', title: han, textCovered: false }, { date: '2027-01-11', title: han, textCovered: false },
  ]
  const got = airportCoveredSources(src, rows)
  assert.ok(got.has(2) && got.has(3), 'both Hanoi lines are already on the chart')
  // The model really dropped the Hanoi pickup: the Da Nang drop must not hide that.
  const lost = airportCoveredSources(src, rows.filter((_, i) => i !== 2))
  assert.ok(!lost.has(2), 'a dropped Hanoi transfer is still put back')
}
// Sold twice on one day with one row → one is still put back.
assert.equal(airportCoveredSources([
  { date: '2027-01-11', title: han, textCovered: false }, { date: '2027-01-11', title: han, textCovered: false }], rows).size, 1)
// Not a one-way B2C leg.
assert.equal(transferLegOf({ date: '2027-01-11', title: 'Hanoi Airport to Hanoi Centre or Vice Versa Transfer', description: null }, 0), null)
console.log('agenda-pickup-text-check: all assertions passed')
