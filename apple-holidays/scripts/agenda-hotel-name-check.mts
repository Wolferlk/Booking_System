/**
 * Hotel named on the booking → the agenda's stand-in points show it.
 * Pure — touches no database and no network.
 *
 *   npx tsx scripts/agenda-hotel-name-check.mts
 */
import assert from 'node:assert/strict'
import { planHotelNameSync, type ChartRow, type HotelStay } from '../src/lib/agenda-hotel-name-plan'

const stay = (id: string, city: string, hotel: string, checkIn: string, checkOut: string): HotelStay => ({ id, city, hotel, checkIn, checkOut })
const line = (date: string, location: string, fromPoint: string, toPoint: string): ChartRow =>
  ({ id: `${date} ${fromPoint}`, date, location, fromPoint, toPoint, details: 'Drop off at your hotel.' })
const run = (before: HotelStay[], after: HotelStay[], rows: ChartRow[], field: 'fromPoint' | 'toPoint' = 'fromPoint') => {
  const patches = planHotelNameSync(before, after, rows)
  return rows.map(r => patches.find(p => p.id === r.id)?.data[field] ?? r[field])
}

// VN44400 as saved on 31 Dec: three unnamed stays removed, three named ones added.
const before = [
  stay('a', 'Hanoi', '', '2026-03-01', '2026-03-04'),
  stay('b', 'Da Nang( City Center)', '', '2026-03-04', '2026-03-07'),
  stay('c', 'Ho Chi Minh City (Saigon)', '', '2026-03-07', '2026-03-10'),
]
const after = [
  stay('x', 'Hanoi', 'Hanoi QA Hotel', '2026-03-01', '2026-03-04'),
  stay('y', 'Da Nang', 'QA Danang Hotel', '2026-03-04', '2026-03-07'),
  stay('z', 'Ho Chi Minh City', 'QA Hochimin City Hotel', '2026-03-07', '2026-03-10'),
]
const H = 'Hanoi QA Hotel', D = 'QA Danang Hotel', S = 'QA Hochimin City Hotel'
assert.deepEqual(run(before, after, [
  line('2026-03-01', 'Hanoi', 'Hotel in Old Quarter', 'SIC - Hanoi Half day City Tour (Afternoon)'),
  line('2026-03-02', 'Hanoi', 'Hotel in Old Quarter', 'SIC - Halong Bay Full-day Luxury Cruise'),
  line('2026-03-03', 'Hanoi', 'Hotel in Old Quarter', 'Ninh Binh Experience'),
  line('2026-03-04', 'Da Nang', 'Hotel in Da Nang City Center', 'SIC-Marble mountain – Hoi An ancient town from Danang'),
  line('2026-03-05', 'Da Nang', 'Hotel in Da Nang City Center', 'Bana Hills'),
  line('2026-03-07', 'Ho Chi Minh City', 'Hotel in Ho Chi Minh City', 'SIC - Saigon City Half-day Tour'),
  line('2026-03-10', 'Ho Chi Minh City', 'Hotel in Ho Chi Minh City', 'SGN Airport'),
]), [H, H, H, D, D, S, S])

// The other area wordings found on live agendas.
for (const p of ['Hotel in Private area', 'Hotel city center', 'Hotel on Tran Hung Dao Street', 'Hotel booked by guest',
  'Hotel booked by guest - Hanoi', 'Hanoi Old Quarter Hotel', 'Hotel in the center like Tran Hung Dao street', 'Hotel Name', 'Hotel'])
  assert.deepEqual(run(before, after, [line('2026-03-02', 'Hanoi', p, 'City Tour')]), [H], p)
assert.deepEqual(run(before, after, [line('2026-03-01', 'Hanoi', 'HAN Airport', 'Hotel in Old Quarter')], 'toPoint'), [H])

// Changeover day: to the airport = the hotel they slept in; unclear = left alone.
assert.deepEqual(run(before, after, [line('2026-03-04', 'Hanoi', 'Hotel in Old Quarter', 'Noi Bai International Airport')]), [H])
assert.deepEqual(run(before, after, [line('2026-03-04', 'Da Nang', 'Hotel in Old Quarter', 'Bana Hills')]), ['Hotel in Old Quarter'])

// Not stand-ins: a pickup point, another town, a real hotel.
for (const p of ['Hanoi Old Quarter', 'Hotel in Halong Bay', 'Hotel in Hoi An Old Quarter', 'Hotel Clover 769 North Bridge Road',
  'Hotel Nikko', 'common pick up point near ( Old Quarter , Hoàn Kiếm )', 'Luxury Old Quarter Hotel & Gym - Hanoi'])
  assert.deepEqual(run(before, after, [line('2026-03-02', 'Hanoi', p, 'City Tour')]), [p], p)

// A stay that already had a name: an area description is not proof it is that hotel.
const named = [stay('a', 'Hanoi', 'Old Name Hotel', '2026-03-01', '2026-03-04')]
assert.deepEqual(run(named, [{ ...named[0], hotel: H }], [line('2026-03-02', 'Hanoi', 'Hotel in Old Quarter', 'City Tour')]), ['Hotel in Old Quarter'])

console.log('agenda hotel name: all checks passed')
