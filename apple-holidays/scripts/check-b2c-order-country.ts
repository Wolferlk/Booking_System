/** Offline check of the rule-based B2C tour country. Run: npx tsx scripts/check-b2c-order-country.ts */
import { resolveOrderCountry } from '../src/lib/b2c-booking-map'

type Args = Parameters<typeof resolveOrderCountry>
const line = (category_id: number, product_name: string, product_country: string | null, product_city: string | null, service_location: string | null = null) =>
  ({ category_id, product_name, product_country, product_city, service_location, hotel_address: null, vendor_name: null }) as unknown as Args[0][number]
const flight = (originCode: string, destinationCode: string) => ({ originCode, destinationCode, route: [originCode, destinationCode] }) as unknown as Args[1][number]

const cases: [string, Args[0], Args[1], string | null, string | null][] = [
  ['14881: hotel carries a Kandy id, the rest is Kuala Lumpur', [
    line(4, 'ibis Styles Kuala Lumpur Fraser Business Park', 'LK', 'Kandy'),
    line(3, 'KL Tower observation Deck Entrance Only', 'MY', 'Kuala Lumpur', 'Kuala Lumpur'),
  ], [], 'MALAYSIA', 'Kuala Lumpur'],
  ['wrong hotel id alone, name says Hanoi', [line(4, 'Sunrise Hanoi Hotel', 'LK', 'Habarana')], [], 'VIETNAM', null],
  ['normal Sri Lanka order', [line(4, 'Cinnamon Red', 'LK', 'Colombo')], [], 'SRILANKA', 'Colombo'],
  ['flight only', [], [flight('MAA', 'SIN')], 'SINGAPORE', null],
]
let failed = 0
for (const [name, products, flights, country, city] of cases) {
  const got = resolveOrderCountry(products, flights)
  const ok = got.country === country && (flights.length > 0 || got.destinationLabel === city)
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} -> ${got.country} / ${got.destinationLabel}`)
}
process.exit(failed ? 1 : 0)
