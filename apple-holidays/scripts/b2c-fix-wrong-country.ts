/**
 * Correct the tour country of B2C bookings that were filed under the wrong one.
 *
 *   npx tsx scripts/b2c-fix-wrong-country.ts --scan                 # find them all, show only
 *   npx tsx scripts/b2c-fix-wrong-country.ts 14881 14880            # show only these
 *   npx tsx scripts/b2c-fix-wrong-country.ts 14881 14880 --apply --by=<your OPS login email>
 *
 * Same logic as the "Detect destination" button (`lib/b2c-destination-run.ts`).
 * Showing changes no booking; it parks each proposal for 30 minutes, and --apply
 * writes exactly those parked proposals. Run --apply within that time, for the refs
 * you agree with. Each change is logged as B2C_DESTINATION_APPLIED with the old values.
 *
 * Before saving, the old country, destination and hotel cities go to a backup file.
 *
 * Run it on the OPS server, from the app folder. Existing agendas are not touched.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function loadEnv(): void {
  let raw: string
  try { raw = readFileSync(join(process.cwd(), '.env'), 'utf8') } catch { return }
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m || process.env[m[1]] !== undefined) continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    process.env[m[1]] = v
  }
}

async function main() {
  const args = process.argv.slice(2)
  const scan = args.includes('--scan')
  let refs = Array.from(new Set(args.filter((a) => /^\d+$/.test(a))))
  const apply = args.includes('--apply')
  const by = args.find((a) => a.startsWith('--by='))?.slice(5).trim()
  if (scan && apply) throw new Error('Run --scan first, then --apply with the booking numbers it prints')
  if (!scan && refs.length === 0) throw new Error('Use --scan, or give booking numbers, e.g. 14881 14880')
  if (apply && !by) throw new Error('--apply needs --by=<your OPS login email>, for the activity log')

  loadEnv()
  const { prisma } = await import('../src/lib/prisma')
  const { detectB2cDestination, applyB2cDestination } = await import('../src/lib/b2c-destination-run')
  let failed = 0
  const agreed: string[] = []
  try {
    const user = apply ? await prisma.user.findUnique({ where: { email: by }, select: { id: true, name: true, email: true } }) : null
    if (apply && !user) throw new Error(`No OPS user with the email ${by}`)

    if (scan) {
      const { bookingSourceWhere } = await import('../src/lib/booking-source')
      const { isCountryUnsupported } = await import('../src/lib/b2c-country-audit')
      const rows = await prisma.booking.findMany({
        where: { AND: [bookingSourceWhere('B2C')!, { operationCountry: { not: null }, status: { not: 'CANCELLED' } }] },
        select: {
          bookingRef: true, operationCountry: true,
          accommodations: { select: { hotel: true, city: true } },
          itineraryItems: { select: { title: true, description: true } },
          flights: { select: { fromApt: true, toApt: true } },
        },
        orderBy: { arrivalDate: 'desc' },
      })
      refs = rows.filter((b) => isCountryUnsupported({
        operationCountry: b.operationCountry, hotels: b.accommodations, services: b.itineraryItems, flights: b.flights,
      })).map((b) => b.bookingRef)
      console.log(`${rows.length} B2C bookings with a country, ${refs.length} to check with AI\n`)
    }

    if (user) {
      const before = await prisma.booking.findMany({
        where: { bookingRef: { in: refs } },
        select: {
          id: true, bookingRef: true, operationCountry: true, tourDestination: true,
          accommodations: { select: { id: true, hotel: true, city: true } },
        },
      })
      const file = `b2c-country-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
      writeFileSync(file, JSON.stringify(before, null, 2))
      console.log(`Old values of ${before.length} bookings saved to ${join(process.cwd(), file)}\n`)
    }

    for (const ref of refs) {
      try {
        if (user) {
          const r = await applyB2cDestination(ref, { id: user.id, name: user.name || user.email })
          console.log(`${ref}  SAVED  ${r.operationCountry ?? '-'} / ${r.tourDestination ?? '-'}, ${r.hotelsUpdated} hotel cities${r.hotelsLocked ? ' (hotels locked)' : ''}`)
          continue
        }
        const p = await detectB2cDestination(ref)
        if (!p.ok || !p.plan) { failed++; console.log(`${ref}  AI could not decide: ${p.reason}`); continue }
        const next = p.plan.operationCountry
        const changes = !!next && next !== p.current.operationCountry
        if (scan && !changes) {
          console.log(`${ref}  left as ${p.current.operationCountry}${next ? ' (AI agrees)' : ' (AI finds no tour country, check by hand)'}`)
          continue
        }
        if (changes) agreed.push(ref)
        console.log(`${ref}  ${p.current.operationCountry ?? '-'} / ${p.current.tourDestination ?? '-'}  ->  ${p.plan.operationCountry ?? '-'} / ${p.plan.tourDestination ?? '-'}  (${Math.round(p.plan.confidence * 100)}%)`)
        for (const h of p.hotelChanges) console.log(`       ${h.hotel}: ${h.from || '-'} -> ${h.to}${p.hotelsLocked ? ' (locked, will not change)' : ''}`)
      } catch (err) {
        failed++
        console.log(`${ref}  FAILED  ${err instanceof Error ? err.message : err}`)
      }
    }
    if (!apply) {
      console.log('\nNo booking was changed.')
      if (agreed.length) {
        console.log(`${agreed.length} would change country. To save them, within 30 minutes (remove any you do not agree with):`)
        console.log(`\nnpx tsx scripts/b2c-fix-wrong-country.ts ${agreed.join(' ')} --apply --by=<your OPS login email>`)
      }
    }
  } finally {
    await prisma.$disconnect().catch(() => {})
  }
  if (failed) process.exitCode = 1
}

main().catch((err) => {
  console.error('Failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
