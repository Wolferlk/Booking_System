/**
 * AppleSystem fields the Booking table has no column for.
 *
 * The quote template carries a few things ops want on the booking page that the
 * `bookings` / `itinerary_items` tables cannot hold:
 *
 *   agentId      ← AI Quotation's agency reference, else relevant_parties.agent_id ("NL2200266119598")
 *   salesPerson  ← AI Quotation's sales person,     else relevant_parties.sales_person ("MMT")
 *                  (Apple drops both on every re-save — see flow-parties.ts)
 *   dayRoutes    ← itinerary[].route              ("Hanoi -> Da Nang( City Center)")
 *   guestEmail   ← the Client Email last read     (tells an email Apple gave us
 *                  from one typed in OPS — see contactEmail in as-booking-sync)
 *   guestName    ← the lead guest the last import / sync put on the booking
 *                  (same purpose — see as-lead-guest.ts)
 *
 * They live in `system_settings` under `as_extras:<bookingRef>` as one JSON
 * blob — the same no-migration approach as `as_sync_state:` in
 * `as-booking-sync.ts`. Adding columns to `bookings` would break every booking
 * read on a database the ALTER has not been run on, and the live DB carries
 * drift and must not be pushed to.
 *
 * Every read and write here is best-effort: a failure is logged and never fails
 * the import or sync that called it.
 */

import { prisma } from '@/lib/prisma'
import type { MappedBookingInput } from '@/lib/as-booking-map'
import { withFlowParties } from '@/lib/flow-parties'

export const AS_EXTRAS_PREFIX = 'as_extras:'

export interface AsDayRoute {
  dayNo: number
  date: string
  route: string
  /**
   * The day's narrative ("The Republic of Singapore…") on a day that sells
   * activities. Kept here, once per day, rather than glued onto every
   * activity's description — see `expandDay` in as-booking-map.
   */
  overview?: string
}

export interface AsBookingExtras {
  agentId: string | null
  salesPerson: string | null
  dayRoutes: AsDayRoute[]
  /** AppleSystem's own guest email, as last read. Not necessarily the booking's. */
  guestEmail?: string | null
  /** The lead guest name the last import / sync left on the booking. */
  guestName?: string | null
  updatedAt: string
}

function keyOf(bookingRef: string) {
  return `${AS_EXTRAS_PREFIX}${bookingRef}`
}

export async function getAsExtras(bookingRef: string): Promise<AsBookingExtras | null> {
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: keyOf(bookingRef) } })
    if (!row) return null
    const v = JSON.parse(row.value) as Partial<AsBookingExtras>
    return {
      agentId: v.agentId ?? null,
      salesPerson: v.salesPerson ?? null,
      dayRoutes: Array.isArray(v.dayRoutes) ? v.dayRoutes : [],
      guestEmail: v.guestEmail ?? null,
      guestName: v.guestName ?? null,
      updatedAt: v.updatedAt ?? row.updatedAt.toISOString(),
    }
  } catch (err) {
    console.error('[as-extras] read failed:', err)
    return null
  }
}

/**
 * Store the extras from a freshly mapped quote. Same non-destructive rule as
 * the sync: an empty upstream value never blanks one already stored.
 *
 * `guestName` is passed only by a caller that knows the booking now carries that
 * name; an itinerary-only refresh must not claim a rename it did not make.
 */
export async function saveAsExtras(
  bookingRef: string,
  mapped: MappedBookingInput,
  opts: { guestName?: string | null } = {},
): Promise<void> {
  try {
    // Agent ID / Sales Person as the voucher prints them, for callers that did
    // not already ask the AI Quotation system (refetch, public API). Import and
    // sync ask first, and this then makes no second call. See flow-parties.ts.
    mapped = await withFlowParties(mapped)
    const prev = await getAsExtras(bookingRef)
    const next: AsBookingExtras = {
      agentId: mapped.agentId ?? prev?.agentId ?? null,
      salesPerson: mapped.salesPerson ?? prev?.salesPerson ?? null,
      dayRoutes: mapped.dayRoutes.length > 0 ? mapped.dayRoutes : prev?.dayRoutes ?? [],
      guestEmail: mapped.contactEmail ?? prev?.guestEmail ?? null,
      guestName: opts.guestName || prev?.guestName || null,
      updatedAt: new Date().toISOString(),
    }
    const value = JSON.stringify(next)
    await prisma.systemSetting.upsert({
      where: { key: keyOf(bookingRef) },
      create: { key: keyOf(bookingRef), value },
      update: { value },
    })
  } catch (err) {
    console.error('[as-extras] write failed:', err)
  }
}

/**
 * Fill Agent ID / Sales Person ONLY where the stored value is blank — the
 * day routes and any value already on file are kept exactly as they are.
 * Returns the extras as stored afterwards, or null when nothing was written.
 * One row by key (`as_extras:<ref>`). Never throws.
 */
export async function fillAsExtrasBlanks(
  bookingRef: string,
  fill: { agentId?: string | null; salesPerson?: string | null },
): Promise<AsBookingExtras | null> {
  try {
    const prev = await getAsExtras(bookingRef)
    const agentId = prev?.agentId || fill.agentId || null
    const salesPerson = prev?.salesPerson || fill.salesPerson || null
    if (agentId === (prev?.agentId ?? null) && salesPerson === (prev?.salesPerson ?? null)) return null
    const next: AsBookingExtras = {
      agentId,
      salesPerson,
      dayRoutes: prev?.dayRoutes ?? [],
      guestEmail: prev?.guestEmail ?? null,
      guestName: prev?.guestName ?? null,
      updatedAt: new Date().toISOString(),
    }
    const value = JSON.stringify(next)
    await prisma.systemSetting.upsert({
      where: { key: keyOf(bookingRef) },
      create: { key: keyOf(bookingRef), value },
      update: { value },
    })
    return next
  } catch (err) {
    console.error('[as-extras] fill failed:', err)
    return null
  }
}

/**
 * The AppleSystem `quotation_no` behind a stored CNTL number. AS imports now
 * store `reference_numbers.control` ("499592CNTL"), and TC emails carry the same
 * shape ("471416CNTL" / "CNTL459773"), but the AS API itself wants the bare
 * digits.
 */
export function quotationNoFromCntl(cntl: string | null | undefined): string | null {
  const s = (cntl ?? '').trim()
  if (!s) return null
  return s.replace(/^CNTL\s*/i, '').replace(/\s*CNTL$/i, '').trim() || null
}

/** Every stored spelling a quotation number may have, for lookups. */
export function cntlCandidates(quotationNo: string): string[] {
  const bare = quotationNoFromCntl(quotationNo) ?? quotationNo.trim()
  return Array.from(new Set([quotationNo.trim(), bare, `${bare}CNTL`, `CNTL${bare}`]))
}
