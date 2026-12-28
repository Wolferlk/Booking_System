/** Checks for the lead passenger on amendments (no database): npx tsx scripts/check-b2c-lead-rename.ts */
process.env.DATABASE_URL = 'mysql://none:none@127.0.0.1:1/none'
import assert from 'node:assert/strict'

async function main() {
  const { prisma } = await import('../src/lib/prisma')
  const { repairB2cLeadName } = await import('../src/lib/b2c-lead-name')
  const { earlierLeadNames } = await import('../src/lib/b2c-confirmed-lead')
  let lead = ''
  ;(prisma as any).booking = { findUnique: async () => ({ id: 'B', agent: 'Aahaas B2C', passengers: [{ id: 'P', name: lead }] }) }
  const run = async (here: string, store: string, last: string | null, chain: string[], via = 'confirmation', account: string | null = 'admin6611') => {
    lead = here
    return (await repairB2cLeadName({
      bookingRef: '1', newName: store, via, accountName: account, apply: false, actorId: 'x',
      earlierNames: earlierLeadNames(store, last, chain),
    })).status
  }
  const A = 'Rajneesh Agarwal', G = 'Rajneesh Gupta'
  const cases: [string, Promise<string> | (() => Promise<string>), string][] = [
    ['16767: name of the earlier order is replaced', () => run(A, G, null, [A]), 'would-rename'],
    ['title and case do not matter', () => run('Mr. RAJNEESH AGARWAL', G, null, [A]), 'would-rename'],
    ['works when the account has no name', () => run(A, G, null, [A], 'confirmation', null), 'would-rename'],
    ['store changed since the last update', () => run(A, G, A, []), 'would-rename'],
    ['typed in ops: kept', () => run('Somebody Else', G, null, [A]), 'unchanged'],
    ['ops went back to the old name after the update: kept', () => run(A, G, G, [A]), 'unchanged'],
    ['already right', () => run(G, G, null, [A]), 'unchanged'],
    ['weaker source never replaces a real name', () => run(A, G, null, [A], 'checkout-travellers'), 'unchanged'],
    ['account name still replaced', () => run('admin6611', G, null, [], 'checkout-travellers'), 'would-rename'],
    ['no history: kept', () => run(A, G, null, []), 'unchanged'],
  ]
  for (const [m, f, want] of cases) assert.equal(await (typeof f === 'function' ? f() : f), want, m)
  console.log(`${cases.length} checks passed`)
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
