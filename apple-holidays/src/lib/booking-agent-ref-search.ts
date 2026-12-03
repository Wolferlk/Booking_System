/**
 * Booking refs for an agent's own booking ID, as the VN Excel checklist holds it.
 *
 * Apple System sends Make My Trip's agent number (143) in `agent_ref`, so ~1,100
 * Make My Trip bookings carry "143" as agentBookingId, and the real "NL…"
 * reference the agent quotes exists only in `vn_sheet_checklist_tours.agentRef`.
 * Searching those NL numbers on All Bookings therefore found nothing.
 *
 * `refKey` is ",VN43301,"-style: every ref the sheet row covers. Spaces are
 * ignored on both sides, like the other ref searches. Read-only; a failure here
 * only means no extra matches.
 */
import { prisma } from '@/lib/prisma'

export async function refsByChecklistAgentRef(term: string): Promise<string[]> {
  const norm = term.replace(/\s+/g, '')
  if (norm.length < 4) return []
  const like = `%${norm.replace(/[\\%_]/g, c => `\\${c}`)}%`
  try {
    const rows = await prisma.$queryRaw<{ primaryRef: string | null; refKey: string | null }[]>`
      SELECT primaryRef, refKey FROM vn_sheet_checklist_tours
      WHERE REPLACE(agentRef, ' ', '') LIKE ${like}
      LIMIT 100
    `
    const refs = new Set<string>()
    for (const r of rows) {
      if (r.primaryRef?.trim()) refs.add(r.primaryRef.trim())
      for (const k of (r.refKey ?? '').split(',')) if (k.trim()) refs.add(k.trim())
    }
    return Array.from(refs)
  } catch (err) {
    console.warn('[booking-agent-ref-search] checklist lookup failed:', (err as Error).message)
    return []
  }
}
