/** Checks for the store package on tickets (no database): npx tsx scripts/check-b2c-package.ts */
process.env.DATABASE_URL = 'mysql://none:none@127.0.0.1:1/none'
process.env.OPENAI_API_KEY = 'none'   // a module needs one to load; nothing is called
import assert from 'node:assert/strict'

async function main() {
  const { packageLabel, packageInNotes, withoutPackage } = await import('../src/lib/b2c-package')
  const { ticketFromLine } = await import('../src/lib/b2c-placement')
  const { planTicketSync } = await import('../src/lib/b2c-ticket-sync')
  let n = 0
  const eq = (a: unknown, b: unknown, m: string) => { assert.deepEqual(a, b, m); n++ }

  // Real rows of the store, 28 Dec 2026.
  const rows: [string | null, string | null, string, string | null][] = [
    ['Premium ticket', 'Premium ticket', 'Ice Cream Museum Entrance Ticket Only', 'Premium ticket'],
    [' Package Type ', 'Per Person', 'Ice Cream Museum Entrance Ticket Only', null],
    ['Package type', 'Non Peak - Per Person', 'Singapore Oceanarium', 'Non Peak'],
    ['Package type', 'Peak - Per Person', 'Singapore Oceanarium', 'Peak'],
    ['Non Peak', 'Per Person', 'Ticket - Marina Bay Sands Skypark', 'Non Peak'],
    ['Lantern boat ride + Indian dinner', 'Per Pax', 'SIC - Marble Mountain', 'Lantern boat ride + Indian dinner'],
    ['Tea Explorer Package: Per Pax', 'Per Pax', 'Tea Factory Tour', 'Tea Explorer Package'],
    ['Package Type', 'Quan Thanh Temple', 'Quan Thanh Temple-Entrance ticket Only', null],
    ['Entrance Ticket', 'Per Pax', 'Ambuluwawa Tower', null],
    ['3 Pax', 'Regular', 'PVT Transfer', null], ['Standard', 'Per Package', 'Kandy', null],
    ['Standard transfer', 'Per Pax', 'Ninh Binh', 'Standard transfer'],
    ['Vehicle Type', 'Van 9 seater', 'Half day Putrajaya', 'Van 9 seater'],
    ['Package Type', 'Package Name', 'Sentosa', null], [null, null, 'x', null],
    ['Toyota Alphard', '13 Seater', 'Private 3 hours', 'Toyota Alphard / 13 Seater'],
    ['A · B', null, 'x', 'A - B'],
  ]
  for (const [a, b, p, want] of rows) eq(packageLabel(a, b, p), want, `${a} | ${b}`)

  const line = (id: number, pkg: string | null, cost: number, over = {}) => ({
    id, order_id: 1, checkout_id: id, category_id: 3, maincat_type: 'Lifestyle', product_name: 'Ice Cream Museum Entrance Ticket Only',
    service_date: '2027-01-01', time_slot: '10:00-17:00', adult_quantity: 2, child_quantity: 1, quantity: 3, net_cost_amount: String(cost),
    base_currency: 'USD', package_name: pkg, package_type: 'Per Person', provider: 'aahaas', ...over,
  }) as any
  const tk = (l: any, over = {}) => { const t = ticketFromLine(l)!; return { id: 'T', type: t.type, category: t.category, qty: t.qty, totalCost: t.totalCost, currency: 'USD', status: 'DRAFT', activated: true, notes: t.notes, pnlLineId: null, worked: false, ...over } }
  const run = (t: any, l: any, drop = true) => planTicketSync({ tickets: [t], products: [l], pnlLines: [], drop })

  const made = ticketFromLine(line(1, 'Premium ticket', 132))!
  eq(packageInNotes(made.notes), 'Premium ticket', 'new ticket carries it')
  eq(made.type, 'Ice Cream Museum Entrance Ticket Only', 'ticket name unchanged')
  eq(run(tk(line(1, 'Premium ticket', 132)), line(1, 'Premium ticket', 132)).actions, [], 'second run is quiet')

  const old = tk(line(1, null, 132))
  let p: any = run(old, line(1, 'Premium ticket', 132))
  eq([p.actions.length, packageInNotes(p.actions[0].data.notes), 'totalCost' in p.actions[0].data, p.actions[0].facts], [1, 'Premium ticket', false, []], 'old draft: filled in, nothing else')
  p = run({ ...old, worked: true }, line(1, 'Premium ticket', 132))
  eq([packageInNotes(p.actions[0].data.notes), Object.keys(p.actions[0].data), p.needsHand], ['Premium ticket', ['notes'], []], 'worked ticket, same line: fact added only')
  p = run({ ...old, worked: true }, line(2, 'VIP ticket', 180))
  eq(packageInNotes(p.actions[0].data.notes), null, 'worked ticket on a new line: package not claimed')

  p = run(tk(line(1, 'Premium ticket', 132)), line(2, 'VIP ticket', 180))
  eq([p.actions[0].data.totalCost, p.actions[0].facts, packageInNotes(p.actions[0].data.notes)], [180, ['package Premium ticket → VIP ticket'], 'VIP ticket'], 'package-only amendment moves cost')
  p = run(tk(line(1, 'Premium ticket', 132)), line(2, null, 90))
  eq([p.actions[0].data.totalCost, packageInNotes(p.actions[0].data.notes)], [90, null], 'back to the normal ticket')
  p = run(tk(line(1, 'Premium ticket', 132), { worked: true }), line(2, 'VIP ticket', 180))
  eq([p.needsHand.length, 'totalCost' in p.actions[0].data, /Premium ticket → VIP ticket/.test(p.needsHand[0])], [1, false, true], 'bought ticket: flagged, not changed')
  p = run(tk(line(1, 'Premium ticket', 132), { qty: 5 }), line(2, 'VIP ticket', 180))
  eq([p.needsHand.length, 'totalCost' in p.actions[0].data], [1, false], 'hand-set quantity: cost flagged')
  p = run(tk(line(1, 'Premium ticket', 132)), line(2, 'VIP ticket', 120, { child_quantity: 0 }))
  eq([p.actions[0].data.qty, p.actions[0].data.totalCost, p.needsHand], [2, 120, []], 'package and pax together')

  eq(withoutPackage('lifestyle · package: premium ticket · time: 10:00'), 'lifestyle · time: 10:00', 'signature strip')
  console.log(`${n} checks passed`)
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
