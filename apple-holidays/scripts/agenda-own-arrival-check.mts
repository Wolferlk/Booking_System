// Replays VN44024 (QA 17 Dec): own-arrangement Hanoi hotel, day 1 "Hanoi" heading
// only, inclusions sell every airport run EXCEPT the Noi Bai pickup. The AI's
// "HAN Airport → Hanoi" arrival must become OWN_ARRANGEMENT; every sold run stays.
import { applyOwnArrangementDays } from '../src/lib/agenda-service-type.ts'

const it = (date: string, title: string, description = '') => ({ date, title, description })
const sources = [
  it('2026-12-25', 'Hanoi', 'Hanoi, the capital of Vietnam, is known for its centuries-old architecture'),
  it('2026-12-26', 'Hanoi', 'Day at leisure at the Hotel!'),
  it('2026-12-27', 'Hanoi', 'Day at leisure at the Hotel!'),
  it('2026-12-28', 'Hanoi -> Drop Off To -> Noi Bai International Airport -> Cat Bi International Airport -> Halong Bay', 'Ha Long Bay, in northeast Vietnam'),
  it('2026-12-29', 'Halong Bay', 'Day at leisure at the Hotel!'),
  it('2026-12-30', 'Halong Bay -> Drop Off To -> Cat Bi International Airport -> Da Nang International Airport -> Da Nang( City Center)', 'Da Nang is a coastal city'),
  it('2026-12-31', 'Da Nang( City Center)', 'Day at leisure at the Hotel!'),
  it('2027-01-01', 'Da Nang( City Center) -> Drop Off To -> Da Nang International Airport -> Tan Son Nhat International Airport -> Ho Chi Minh City (Saigon)', 'Ho Chi Minh City'),
  it('2027-01-02', 'Ho Chi Minh City (Saigon)', 'Day at leisure at the Hotel!'),
  it('2027-01-03', 'Ho Chi Minh City (Saigon) -> Drop Off to Tan Son Nhat International Airport', 'Transfer to airport for home bound flight'),
]
const stays = [
  { city: 'Hanoi', checkIn: '2026-12-25', checkOut: '2026-12-28', ownArrangement: true },
  { city: 'Halong Bay', checkIn: '2026-12-28', checkOut: '2026-12-30', ownArrangement: true },
  { city: 'Da Nang( City Center)', checkIn: '2026-12-30', checkOut: '2027-01-01', ownArrangement: false },
  { city: 'Ho Chi Minh City (Saigon)', checkIn: '2027-01-01', checkOut: '2027-01-03', ownArrangement: true },
]
const inclusions = `Drop off to Noi Bai International Airport
Pick up from Cat Bi International Airport
Drop off to Cat Bi International Airport
Pick up from Da Nang International Airport
Drop off to Da Nang International Airport
Pick up from Tan Son Nhat International Airport
Drop off to Tan Son Nhat International Airport
Accommodation on single/double or triple sharing basis as per the booking
Hanoi To Noi Bai International Airport Transfers on Private basis in A/C
Cat Bi International Airport To Halong Bay Transfers on Private basis in A/C
Halong Bay To Cat Bi International Airport Transfers on Private basis in A/C
Da Nang International Airport To Da Nang( City Center) Transfers on Private basis in A/C
Da Nang( City Center) To Da Nang International Airport Transfers on Private basis in A/C
Tan Son Nhat International Airport To Ho Chi Minh City (Saigon) Transfers on Private basis in A/C
Ho Chi Minh City (Saigon) To Tan Son Nhat International Airport Transfers on Private basis in A/C
Breakfast at BlueSun Danang Beach Hotel`
const row = (date: string, fromPoint: string, toPoint: string) => ({ date, fromPoint, toPoint, serviceType: 'PVT_TRANSFER', meetingTime: null as string | null })
const rows = [
  row('2026-12-25', 'HAN Airport', 'Hanoi'),
  row('2026-12-28', '', 'Noi Bai International Airport'),
  row('2026-12-28', 'Cat Bi International Airport', 'Halong Bay'),
  row('2026-12-30', '', 'Cat Bi International Airport'),
  row('2026-12-30', 'Da Nang International Airport', 'BlueSun Danang Beach Hotel'),
  row('2027-01-01', 'BlueSun Danang Beach Hotel', 'Da Nang International Airport'),
  row('2027-01-01', 'Tan Son Nhat International Airport', 'Ho Chi Minh City (Saigon)'),
  row('2027-01-03', 'Hotel in Ho Chi Minh City', 'Tan Son Nhat International Airport'),
]
const out = applyOwnArrangementDays(rows, sources, stays, { dayHeaders: true, inclusions })
let bad = 0
out.items.forEach((r, i) => {
  const want = i === 0 ? 'OWN_ARRANGEMENT' : 'PVT_TRANSFER'
  const ok = r.serviceType === want
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${r.date} ${r.fromPoint} → ${r.toPoint}: ${r.serviceType} (want ${want})`)
})
console.log(bad ? `${bad} FAILED` : 'all pass')
process.exit(bad ? 1 : 0)
