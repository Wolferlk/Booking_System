/** Offline check of "Customer Came From". Run: npx tsx scripts/check-customer-origin.ts */
import { deriveCustomerOrigin, originFingerprint, type OriginInput } from '../src/lib/customer-origin'

const legs = (text: string) => text.split(',').filter(Boolean).map(l => {
  const [date, route] = l.trim().split(' ')
  const [fromApt, toApt] = route.split('-')
  return { date, fromApt, toApt }
})
const trip = (operationCountry: string, arrivalDate: string, departureDate: string, flights: string, rest: Partial<OriginInput> = {}): OriginInput =>
  ({ operationCountry, arrivalDate, departureDate, flights: legs(flights), ...rest })

const cases: [string, OriginInput, string | null][] = [
  ['14881: only the flight home, dated a year early, wrong tour country', trip('SRILANKA', '2026-12-30', '2027-01-02', '2026-01-02 KUL-MAA', { contactCountry: 'LK', contactPhone: '+919999999999' }), 'IN'],
  ['same, without any phone', trip('SRILANKA', '2026-12-30', '2027-01-02', '2026-01-02 KUL-MAA'), 'IN'],
  ['round trip', trip('VIETNAM', '2026-12-04', '2026-12-12', '2026-12-04 DEL-HAN,2026-12-08 HAN-DAD,2026-12-12 SGN-DEL'), 'IN'],
  ['inbound flight missing', trip('VIETNAM', '2026-08-10', '2026-08-18', '2026-08-10 SGN-PQC,2026-08-18 HAN-CCU'), 'IN'],
  ['Bangkok stop first, home to India', trip('VIETNAM', '2026-09-24', '2026-10-03', '2026-09-24 BKK-PQC,2026-10-03 HAN-CCU'), 'IN'],
  ['on to the Maldives after the tour', trip('SRILANKA', '2026-12-10', '2026-12-15', '2026-12-10 DEL-CMB,2026-12-15 CMB-MLE'), 'IN'],
  ['Sri Lankan guest abroad', trip('VIETNAM', '2026-08-25', '2026-09-01', '2026-08-25 CMB-SGN,2026-09-01 SGN-CMB'), 'LK'],
  ['Cambodia side trip is not home', trip('VIETNAM', '2026-08-01', '2026-08-12', '2026-08-04 HAN-SAI,2026-08-07 SAI-SGN'), null],
  ['domestic flights only', trip('VIETNAM', '2026-07-17', '2026-07-23', '2026-07-17 SGN-PQC,2026-07-23 PQC-SGN'), null],
  ['our own office is not the customer', trip('VIETNAM', '2026-07-17', '2026-07-23', '', { agentCountry: 'Sri Lanka', contactPhone: '+94770000000' }), null],
  ['no flights, Indian mobile', trip('VIETNAM', '2026-07-17', '2026-07-23', '', { contactPhone: '919999999999' }), 'IN'],
]

let failed = 0
const check = (name: string, ok: boolean, got: unknown) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} -> ${got}`) }
for (const [name, input, want] of cases) {
  const got = deriveCustomerOrigin(input)?.iso2 ?? null
  check(name, got === want, got)
}
const base = cases[8][1]
check('fingerprint changes with the flights', originFingerprint(base) !== originFingerprint({ ...base, flights: base.flights.slice(1) }), 'changed')
process.exit(failed ? 1 : 0)
