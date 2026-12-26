/**
 * The agent a TravelQuoteGPT quotation was made for → the OPS booking page.
 *
 * QA 26 Dec: a TravelQuoteGPT booking shows only "Aahaas B2C" as its agent.
 * `bookings.agent` cannot carry the agency's name — that exact text is what
 * marks a booking as B2C everywhere (lib/booking-source) — so the agency is read
 * live from TravelQuoteGPT and shown beside it:
 *
 *   order → quotation → tbl_future_travel_quote_state.agency_id → ai_users (the partner account)
 *
 * READ-ONLY on both sides. Nothing is saved on the booking: a stored agent
 * email / WhatsApp would start agenda mails and guest-automation routing to the
 * agent, which is the desk's decision (they can copy the details into the form).
 */
import type mysql from 'mysql2/promise'
import { b2cQuery, isB2cConfigured } from '@/lib/b2c-db'
import { resolveQuotePortfolios } from '@/lib/b2c-file-handler'

export interface B2cQuoteAgent {
  /** What TravelQuoteGPT confirmed it as. */
  type: 'b2b' | 'b2c' | null
  agencyId: number | null
  /** Null = the quotation has no agency on it. */
  agency: string | null
  contactName: string | null
  email: string | null
  phone: string | null
}

type Row = mysql.RowDataPacket & Record<string, unknown>
const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Null when no TravelQuoteGPT quotation is behind this booking. Throws when the store cannot be read. */
export async function getB2cQuoteAgent(bookingRef: string): Promise<B2cQuoteAgent | null> {
  if (!/^\d+$/.test(bookingRef) || !isB2cConfigured()) return null
  const pid = (await resolveQuotePortfolios([bookingRef])).portfolioOf.get(Number(bookingRef))?.pid
  if (!pid) return null

  const [state] = await b2cQuery<Row>(
    `SELECT s.agency_id, s.confirmation_type, u.agency_name, u.name, u.email, u.agency_email, u.agency_phone
       FROM tbl_future_travel_quote_state s
       LEFT JOIN ai_users u ON u.id = s.agency_id
      WHERE s.portfolio_id = ? LIMIT 1`,
    [pid],
  )
  const type = String(state?.confirmation_type ?? '').trim().toLowerCase()
  const agencyId = Number(state?.agency_id)
  const has = Number.isInteger(agencyId) && agencyId > 0
  return {
    type: type === 'b2b' || type === 'b2c' ? type : null,
    agencyId: has ? agencyId : null,
    agency: has ? txt(state?.agency_name) ?? txt(state?.name) ?? `Agency #${agencyId}` : null,
    contactName: has ? txt(state?.name) : null,
    email: has ? txt(state?.agency_email) ?? txt(state?.email) : null,
    phone: has ? txt(state?.agency_phone) : null,
  }
}
