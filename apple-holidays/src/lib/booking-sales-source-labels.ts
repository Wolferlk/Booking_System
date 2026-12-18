/**
 * Where a booking ORIGINATED — the label shown on All Bookings and on the
 * booking page. Dependency-free so client components can import it; the
 * server side that decides the key is `booking-sales-source.ts`.
 *
 * Two families:
 *
 *  • Apple bookings (IS / VN / SG / MY) — confirmed in the old AppleSystem.
 *      NEW AI SYSTEM   the quotation was built in the AI Quotation system
 *                      (n8n-project / Aahaas Flow) and pushed into AppleSystem.
 *                      Flow keeps its own copy of every quote it sends
 *                      (`apple_quote_ai.tbl_quote_draft` — Small & Medium, and
 *                      `tbl_corporate_thread` / `tbl_corporate_parties` —
 *                      Corporate), keyed by Apple's quotation number = our CNTL.
 *      OLD APPLE SYSTEM the quotation was typed in AppleSystem itself (or the
 *                      file came in by TC mail / OneDrive), no Flow record.
 *
 *  • Aahaas bookings (the storefront, `agent = 'Aahaas B2C'`) — the same
 *    categories the ERP's B2C invoice / P&L report uses
 *    (ERP `B2cOrderOriginService::classify`, n8n `flow.segment.js`):
 *      AI WhatsApp Chat · AI Call · TravelQuoteGPT B2B · TravelQuoteGPT B2C ·
 *      Aahaas App · Aahaas Website · B2B Agent Portal · Other.
 */

export type BookingOriginKey =
  | 'APPLE_AI'
  | 'APPLE_OLD'
  | 'APPLE'
  | 'B2C_WHATSAPP'
  | 'B2C_CALL'
  | 'TQGPT_B2B'
  | 'TQGPT_B2C'
  | 'B2C_APP'
  | 'B2C_WEB'
  | 'B2B_PORTAL'
  | 'B2C_OTHER'
  | 'B2C'
  | 'OTHER'

export type BookingOriginFamily = 'APPLE' | 'AAHAAS' | 'OTHER'

export interface BookingOrigin {
  key: BookingOriginKey
  family: BookingOriginFamily
  /** Short badge text, e.g. "New AI System", "AI WhatsApp Chat". */
  label: string
  /** The system the booking lives in, e.g. "Apple System", "Aahaas B2C". */
  system: string
  /** One line of supporting fact for the tooltip (team, staff, lane, channel). */
  detail?: string | null
}

export const ORIGIN_LABEL: Record<BookingOriginKey, string> = {
  APPLE_AI: 'New AI System',
  APPLE_OLD: 'Old Apple System',
  APPLE: 'Apple System',
  B2C_WHATSAPP: 'AI WhatsApp Chat',
  B2C_CALL: 'AI Call',
  TQGPT_B2B: 'TravelQuoteGPT B2B',
  TQGPT_B2C: 'TravelQuoteGPT B2C',
  B2C_APP: 'Aahaas App',
  B2C_WEB: 'Aahaas Website',
  B2B_PORTAL: 'B2B Agent Portal',
  B2C_OTHER: 'Aahaas (Other)',
  B2C: 'Aahaas B2C',
  OTHER: 'Manual / Other',
}

/** What each label means — the badge tooltip. */
export const ORIGIN_HELP: Record<BookingOriginKey, string> = {
  APPLE_AI: 'Quoted in the NEW AI Quotation system (Aahaas Flow / n8n) and sent to AppleSystem',
  APPLE_OLD: 'Quoted directly in the OLD AppleSystem — no AI Quotation record',
  APPLE: 'AppleSystem booking — the AI Quotation records could not be read just now',
  B2C_WHATSAPP: 'Aahaas B2C order placed through the AI WhatsApp chat',
  B2C_CALL: 'Aahaas B2C order placed through the AI call desk',
  TQGPT_B2B: 'Aahaas order confirmed on Travel Quote GPT as B2B',
  TQGPT_B2C: 'Aahaas order confirmed on Travel Quote GPT as B2C',
  B2C_APP: 'Aahaas B2C order placed by the customer on the mobile app',
  B2C_WEB: 'Aahaas B2C order placed by the customer on the website',
  B2B_PORTAL: 'Aahaas order placed by an agency on the B2B portal',
  B2C_OTHER: 'Aahaas order from another channel',
  B2C: 'Aahaas B2C order — the store could not be read just now',
  OTHER: 'Created manually in OPS / not from AppleSystem or the Aahaas store',
}

/** Badge colours (Tailwind), one per key. */
export const ORIGIN_STYLE: Record<BookingOriginKey, string> = {
  APPLE_AI: 'bg-violet-600 text-white border-violet-700',
  APPLE_OLD: 'bg-slate-100 text-slate-700 border-slate-300',
  APPLE: 'bg-slate-50 text-slate-500 border-slate-200',
  B2C_WHATSAPP: 'bg-emerald-50 text-emerald-700 border-emerald-300',
  B2C_CALL: 'bg-teal-50 text-teal-700 border-teal-300',
  TQGPT_B2B: 'bg-sky-50 text-sky-700 border-sky-300',
  TQGPT_B2C: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-300',
  B2C_APP: 'bg-orange-50 text-orange-700 border-orange-300',
  B2C_WEB: 'bg-amber-50 text-amber-700 border-amber-300',
  B2B_PORTAL: 'bg-indigo-50 text-indigo-700 border-indigo-300',
  B2C_OTHER: 'bg-pink-50 text-pink-700 border-pink-200',
  B2C: 'bg-pink-50 text-pink-600 border-pink-200',
  OTHER: 'bg-slate-50 text-slate-500 border-slate-200',
}

const FAMILY_OF: Record<BookingOriginKey, BookingOriginFamily> = {
  APPLE_AI: 'APPLE', APPLE_OLD: 'APPLE', APPLE: 'APPLE',
  B2C_WHATSAPP: 'AAHAAS', B2C_CALL: 'AAHAAS', TQGPT_B2B: 'AAHAAS', TQGPT_B2C: 'AAHAAS',
  B2C_APP: 'AAHAAS', B2C_WEB: 'AAHAAS', B2B_PORTAL: 'AAHAAS', B2C_OTHER: 'AAHAAS', B2C: 'AAHAAS',
  OTHER: 'OTHER',
}

export function makeOrigin(key: BookingOriginKey, detail?: string | null): BookingOrigin {
  const family = FAMILY_OF[key]
  return {
    key,
    family,
    label: ORIGIN_LABEL[key],
    system: family === 'APPLE' ? 'Apple System' : family === 'AAHAAS' ? 'Aahaas B2C' : 'OPS',
    detail: detail ?? null,
  }
}

/** AppleSystem booking refs: IS (Sri Lanka), VN, SG, MY. */
export function isAppleRef(ref: string | null | undefined): boolean {
  return /^(IS|VN|SG|MY)\d+$/i.test(String(ref ?? '').trim())
}
