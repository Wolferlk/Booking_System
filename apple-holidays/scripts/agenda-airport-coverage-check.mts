/**
 * Coverage safety net: airport lines the model re-worded are not added twice.
 * Pure — touches no database and no network.
 *
 *   npx tsx scripts/agenda-airport-coverage-check.mts
 */
import assert from 'node:assert/strict'
import { airportCoveredSources, airportDirectionOfRow, airportDirectionOfTitle } from '../src/lib/agenda-airport-coverage'

// Titles
assert.equal(airportDirectionOfTitle('Ho Chi Minh City (Saigon) -> Drop Off to Tan Son Nhat International Airport'), 'departure')
assert.equal(airportDirectionOfTitle('Noi Bai International Airport -> Hanoi Old Quarter Hotel - Private Transfer'), 'arrival')
assert.equal(airportDirectionOfTitle('Pick up from Da Nang Airport to Hoi An hotel'), 'arrival')
assert.equal(airportDirectionOfTitle('Transfer to Airport for departure | Private'), 'departure')
assert.equal(airportDirectionOfTitle('Arrival transfer from Phu Quoc Airport'), 'arrival')
assert.equal(airportDirectionOfTitle('SIC - Saigon City Half-day Tour'), null)
assert.equal(airportDirectionOfTitle('Flight HAN to SGN Airport'), null, 'a flight sector is not a road transfer')
assert.equal(airportDirectionOfTitle('Da Nang Airport to Hanoi Airport transfer'), null, 'airport to airport has no direction')

// Rows
assert.equal(airportDirectionOfRow({ fromPoint: 'Alagon City Hotel & Spa', toPoint: 'SGN Airport' }), 'departure')
assert.equal(airportDirectionOfRow({ fromPoint: 'HAN Airport', toPoint: 'Bonne Nuit Hotel' }), 'arrival')
assert.equal(airportDirectionOfRow({ fromPoint: 'HAN Airport', toPoint: 'SGN Airport', serviceType: 'FLIGHT' }), null)
assert.equal(airportDirectionOfRow({ fromPoint: 'Hotel', toPoint: 'Bana Hills' }), null)

// VN43915, 26 Dec: the model's own departure row stands for the confirmed line.
const vn43915Rows = [
  { date: '2026-12-25', fromPoint: 'Alagon City Hotel & Spa', toPoint: 'SIC-Cu Chi Tunnel & Mekong Delta Full day (Small group)', serviceType: 'SIC_TRANSFER' },
  { date: '2026-12-26', fromPoint: 'Alagon City Hotel & Spa', toPoint: 'SGN Airport', serviceType: 'PVT_TRANSFER' },
]
const vn43915Sources = [
  { date: '2026-12-25', title: 'SIC-Cu Chi Tunnel & Mekong Delta Full day (Small group)', textCovered: true },
  { date: '2026-12-26', title: 'Ho Chi Minh City (Saigon) -> Drop Off to Tan Son Nhat International Airport', textCovered: false },
]
assert.deepEqual([...airportCoveredSources(vn43915Sources, vn43915Rows)], [1])

// The departure row is on another date → still re-added.
assert.equal(airportCoveredSources(vn43915Sources, [{ ...vn43915Rows[1], date: '2026-12-25' }]).size, 0)
// Only an ARRIVAL row that day → the departure line is still re-added.
assert.equal(airportCoveredSources(vn43915Sources, [{ date: '2026-12-26', fromPoint: 'SGN Airport', toPoint: 'Alagon City Hotel & Spa' }]).size, 0)
// No airport row at all → re-added as before.
assert.equal(airportCoveredSources(vn43915Sources, [vn43915Rows[0]]).size, 0)
// Date objects on either side are fine.
assert.equal(airportCoveredSources(
  [{ ...vn43915Sources[1], date: new Date('2026-12-26T00:00:00Z') }],
  [{ ...vn43915Rows[1], date: new Date('2026-12-26T00:00:00Z') }],
).size, 1)

// Two confirmed departures the same day, one row that already matched the first by
// its words → the second is a real transfer the model dropped and is still re-added.
assert.equal(airportCoveredSources([
  { date: '2026-12-26', title: 'Alagon City Hotel to SGN Airport', textCovered: true },
  { date: '2026-12-26', title: 'Ho Chi Minh City (Saigon) -> Drop Off to Tan Son Nhat International Airport', textCovered: false },
], [vn43915Rows[1]]).size, 0)

// Two departure lines missed by words, one airport row → only one is covered.
assert.equal(airportCoveredSources([
  { date: '2026-12-26', title: 'Hotel A -> Drop Off to Tan Son Nhat International Airport', textCovered: false },
  { date: '2026-12-26', title: 'Hotel B -> Drop Off to Tan Son Nhat International Airport', textCovered: false },
], [vn43915Rows[1]]).size, 1)

console.log('agenda-airport-coverage-check: all assertions passed')
