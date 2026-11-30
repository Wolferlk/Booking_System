/**
 * "Did the guest already get this through Temp WhatsApp?" — read by the Cloud
 * API automations (daily plan sweep, group sends) so a guest never gets the same
 * message twice from the two channels.
 *
 * Fail-open by design: if the Temp WhatsApp tables are not created yet, or the
 * check errors for any reason, the answer is "no" and every automation behaves
 * exactly as it did before this feature existed.
 *
 * Kept free of other app imports so customer-whatsapp-automation.ts can use it
 * without an import cycle.
 */
import { prisma } from '@/lib/prisma'

const TABLE = 'temp_wa_sends'
let ready: boolean | null = null
let checkedAt = 0

/** Whether the Temp WhatsApp tables exist. Asks information_schema (no error spam), cached. */
export async function tempWaTablesReady(): Promise<boolean> {
  if (ready === true) return true
  if (ready === false && Date.now() - checkedAt < 10 * 60_000) return false
  try {
    const rows = await prisma.$queryRaw<{ n: bigint | number }[]>`
      SELECT COUNT(*) AS n FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_name IN (${TABLE}, 'temp_wa_chat_links')`
    ready = Number(rows[0]?.n ?? 0) === 2
  } catch {
    ready = false
  }
  checkedAt = Date.now()
  return ready
}

/** Forget a "not ready" answer, e.g. right after the SQL was applied. */
export function resetTempWaTablesCheck(): void {
  if (ready === false) ready = null
}

/**
 * True when a guest chat (guest/family audience) got this kind through Temp
 * WhatsApp. `targetDate` narrows the daily plan to its trip day.
 */
export async function sentViaTempWhatsApp(bookingRef: string, kind: string, targetDate?: string | null): Promise<boolean> {
  try {
    if (!(await tempWaTablesReady())) return false
    const row = await prisma.tempWaSend.findFirst({
      where: {
        bookingRef, kind, status: 'sent', audience: 'guest',
        ...(targetDate ? { targetDate } : {}),
        createdAt: { gte: new Date(Date.now() - 120 * 86400000) },
      },
      select: { id: true },
    })
    return Boolean(row)
  } catch {
    return false
  }
}
