/**
 * Booking refs for an agent's own booking ID ("NL2202296129180", the number the
 * voucher prints as "Agent ID"), which the `bookings` row usually does not hold.
 *
 * Apple System sends Make My Trip's agent number (143) in `agent_ref`, and that
 * is what lands in `bookings.agentBookingId` — ~1,100 Make My Trip bookings say
 * "143". The real NL number is kept in two other places, both searched here:
 *
 *   1. `system_settings` `as_extras:<bookingRef>` → JSON `agentId`
 *      (Apple System `relevant_parties.agent_id` / AI Quotation, every country —
 *      see as-booking-extras.ts). ~1,000 NL numbers.
 *   2. `vn_sheet_checklist_tours.agentRef` — the VN Excel checklist; `refKey` is
 *      ",VN43301,"-style, every ref the sheet row covers.
 *
 * Spaces are ignored on both sides, like the other ref searches. Read-only; a
 * failure in either source only means no extra matches from it.
 */
import { prisma } from '@/lib/prisma'
import { AS_EXTRAS_PREFIX } from '@/lib/as-booking-extras'

const squash = (s: string) => s.replace(/\s+/g, '').toUpperCase()

export async function refsByAgentRef(term: string): Promise<string[]> {
  const norm = term.replace(/\s+/g, '')
  if (norm.length < 4) return []
  const like = `%${norm.replace(/[\\%_]/g, c => `\\${c}`)}%`
  const refs = new Set<string>()

  // 1. Apple System agent ID kept beside the booking (as_extras JSON).
  try {
    const rows = await prisma.$queryRaw<{ key: string; value: string }[]>`
      SELECT \`key\`, \`value\` FROM system_settings
      WHERE \`key\` LIKE ${`${AS_EXTRAS_PREFIX}%`}
        AND REPLACE(\`value\`, ' ', '') LIKE ${like}
      LIMIT 200
    `
    const want = squash(norm)
    for (const r of rows) {
      // The LIKE also hits day-route text — only a match in agentId counts.
      let agentId: unknown
      try { agentId = (JSON.parse(r.value) as { agentId?: unknown }).agentId } catch { continue }
      if (typeof agentId === 'string' && squash(agentId).includes(want)) {
        refs.add(r.key.slice(AS_EXTRAS_PREFIX.length))
      }
    }
  } catch (err) {
    console.warn('[booking-agent-ref-search] as_extras lookup failed:', (err as Error).message)
  }

  // 2. VN Excel checklist.
  try {
    const rows = await prisma.$queryRaw<{ primaryRef: string | null; refKey: string | null }[]>`
      SELECT primaryRef, refKey FROM vn_sheet_checklist_tours
      WHERE REPLACE(agentRef, ' ', '') LIKE ${like}
      LIMIT 100
    `
    for (const r of rows) {
      if (r.primaryRef?.trim()) refs.add(r.primaryRef.trim())
      for (const k of (r.refKey ?? '').split(',')) if (k.trim()) refs.add(k.trim())
    }
  } catch (err) {
    console.warn('[booking-agent-ref-search] checklist lookup failed:', (err as Error).message)
  }

  return Array.from(refs)
}
