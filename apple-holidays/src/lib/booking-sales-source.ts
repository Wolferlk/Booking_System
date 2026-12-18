/**
 * Booking origin — server side. Decides the `BookingOriginKey` for a batch of
 * bookings (labels and colours live in `booking-sales-source-labels.ts`).
 *
 * STRICTLY READ-ONLY. Two upstreams, both through their read-only clients:
 *
 *  1. Apple bookings → the AI Quotation DB (`apple_quote_ai`, via quote-ai-db).
 *     Every quote the n8n AI Quotation system sends to AppleSystem is kept in
 *     `tbl_quote_draft` (Small & Medium) and `tbl_corporate_thread` /
 *     `tbl_corporate_parties` (Corporate) under Apple's quotation number —
 *     the digits of our `cntlNumber` ("511633CNTL" → 511633). Found = NEW AI
 *     SYSTEM, not found = OLD APPLE SYSTEM. The whole number set is small
 *     (~10k quotes on 2026-12-18), so it is read once and kept in memory, and
 *     refreshed when stale or when a booking newer than the copy is asked about.
 *     (Checked 2026-12-18 on the replica, bookings created since 1 Nov:
 *     VN 1017/1055, IS 132/287, MY 14/22, SG 5/6 matched.)
 *
 *  2. Aahaas B2C bookings → the storefront (`production_live1`, via b2c-db),
 *     the same three reads and the same rules as the ERP's B2C invoice / P&L
 *     report (ERP `B2cOrderOriginService::classify`) and Flow's boards
 *     (n8n `flow.segment.js`):
 *       agency portal account (b2buser / B2B wallet) → B2B Agent Portal
 *       channel whatsapp                              → AI WhatsApp Chat
 *       channel call                                  → AI Call
 *       travel_quote_gpt / in the quotation register / an AahaasFlow booking
 *         row → TravelQuoteGPT, B2B or B2C as chosen on the confirm panel
 *         (`tbl_future_travel_quote_state.confirmation_type`, NULL = B2B)
 *       app → Aahaas App · web → Aahaas Website · anything else → Other
 *
 * Never throws: an upstream that cannot be read gives the plain family label
 * ("Apple System" / "Aahaas B2C") instead of a guess.
 */

import type { RowDataPacket } from 'mysql2/promise'
import { isQuoteAiConfigured, quoteAiQuery } from '@/lib/quote-ai-db'
import { b2cQuery, isB2cConfigured } from '@/lib/b2c-db'
import { isB2cBooking } from '@/lib/booking-source'
import { isAppleRef, makeOrigin, type BookingOrigin } from '@/lib/booking-sales-source-labels'

export interface OriginInput {
  bookingRef: string
  agent: string | null
  cntlNumber: string | null
  isNumber: string | null
  createdAt: Date
}

const READ_TIMEOUT_MS = 8_000

function withTimeout<T>(p: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  p.catch(() => { /* surfaced by the race */ })
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} did not answer in ${READ_TIMEOUT_MS / 1000}s`)), READ_TIMEOUT_MS)
    }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
}

const digits = (v: unknown): string | null => {
  const m = String(v ?? '').match(/\d{3,}/)
  return m ? m[0] : null
}

// ── 1. Apple: the AI Quotation number set ────────────────────────────────────

interface FlowQuote { lane: 'sme' | 'corporate'; by: string | null }
interface FlowSet { at: number; quotes: Map<string, FlowQuote>; isNumbers: Set<string> }

const FLOW_TTL_MS = 10 * 60_000
/** A refresh forced by a brand-new booking, at most this often. */
const FLOW_MIN_GAP_MS = 2 * 60_000

let flowSet: FlowSet | null = null
let flowLoading: Promise<FlowSet | null> | null = null
let lastFlowAttempt = 0

async function readFlowSet(): Promise<FlowSet> {
  const [drafts, parties, threads] = await Promise.all([
    quoteAiQuery<RowDataPacket & { q: string | null; r: string | null; who: string | null }>(
      `SELECT quotation_no AS q, reference_id AS r, created_by_email AS who
         FROM tbl_quote_draft WHERE quotation_no IS NOT NULL AND quotation_no <> ''`,
    ),
    quoteAiQuery<RowDataPacket & { q: string | null; isn: string | null; who: string | null }>(
      `SELECT quotation_no AS q, is_number AS isn, saved_by AS who FROM tbl_corporate_parties`,
    ),
    quoteAiQuery<RowDataPacket & { q: string | null }>(
      `SELECT quotation_no AS q FROM tbl_corporate_thread WHERE quotation_no IS NOT NULL AND quotation_no <> ''`,
    ),
  ])
  const quotes = new Map<string, FlowQuote>()
  const isNumbers = new Set<string>()
  const by = (v: unknown) => {
    const s = String(v ?? '').trim()
    return s ? s.replace(/@.*$/, '') : null
  }
  for (const r of drafts) {
    const entry: FlowQuote = { lane: 'sme', by: by(r.who) }
    for (const n of [digits(r.q), digits(r.r)]) if (n && !quotes.has(n)) quotes.set(n, entry)
  }
  // Corporate wins over SME where both hold the number — it is the more specific lane.
  for (const r of threads) {
    const n = digits(r.q)
    if (n) quotes.set(n, { lane: 'corporate', by: quotes.get(n)?.by ?? null })
  }
  for (const r of parties) {
    const n = digits(r.q)
    if (n) quotes.set(n, { lane: 'corporate', by: quotes.get(n)?.by ?? by(r.who) })
    const isn = String(r.isn ?? '').trim().toUpperCase()
    if (isn) isNumbers.add(isn)
  }
  return { at: Date.now(), quotes, isNumbers }
}

async function getFlowSet(newestBooking: number): Promise<FlowSet | null> {
  if (!isQuoteAiConfigured()) return null
  const now = Date.now()
  const stale = !flowSet || now - flowSet.at > FLOW_TTL_MS || (newestBooking > flowSet.at && now - lastFlowAttempt > FLOW_MIN_GAP_MS)
  if (!stale) return flowSet
  if (!flowLoading) {
    lastFlowAttempt = now
    flowLoading = withTimeout(readFlowSet(), 'AI Quotation database')
      .then((s) => { flowSet = s; return s })
      .catch((err) => {
        console.warn('[booking-sales-source] AI Quotation numbers not read:', err instanceof Error ? err.message : err)
        return flowSet // keep the older copy, if any
      })
      .finally(() => { flowLoading = null })
  }
  return flowLoading
}

function appleOrigin(b: OriginInput, set: FlowSet | null): BookingOrigin {
  if (!set) return makeOrigin('APPLE')
  const q = digits(b.cntlNumber)
  const hit = q ? set.quotes.get(q) : undefined
  if (hit) {
    const lane = hit.lane === 'corporate' ? 'AI Quotation · Corporate' : 'AI Quotation · Small & Medium'
    return makeOrigin('APPLE_AI', `${lane} · quote ${q}${hit.by ? ` · by ${hit.by}` : ''}`)
  }
  if (set.isNumbers.has(b.bookingRef.toUpperCase())) return makeOrigin('APPLE_AI', 'AI Quotation · Corporate')
  return makeOrigin('APPLE_OLD', q ? `Apple quote ${q} — not in the AI Quotation system` : 'No Apple quotation number on file')
}

// ── 2. Aahaas B2C: the storefront order ──────────────────────────────────────

/** Same lists as ERP config/reports.php → b2c_origin. */
const BANGALORE_TEAM = ['hameed.a@aahaas.com', 'siddiq.kr@aahaas.com', 'sindhu.s@aahaas.com', 'prem.kumar@aahaas.com']
const SRI_LANKA_TEAM = ['nimhan.jainudeen@aahaas.com', 'kumali.oshara@aahaas.com', 'parinda.sathsara@aahaas.com']

interface OrderFacts {
  channel: string | null
  role: string
  userType: string
  payCategory: string
  inRegister: boolean
  ctype: string | null
  ownerName: string | null
  ownerEmail: string
  agency: string | null
}

const ORDER_TTL_MS = 10 * 60_000
const orderCache = new Map<number, { at: number; facts: OrderFacts | null }>()

const lc = (v: unknown) => String(v ?? '').trim().toLowerCase()

async function readOrderFacts(ids: number[]): Promise<Map<number, OrderFacts>> {
  const list = ids.filter((n) => Number.isInteger(n) && n > 0)
  const out = new Map<number, OrderFacts>()
  if (!list.length) return out
  const inList = list.join(',') // integers only, checked above

  const [orders, register, flow] = await Promise.all([
    b2cQuery<RowDataPacket & { id: number; channel: string | null; pay_category: string | null; user_role: string | null; user_type: string | null }>(
      `SELECT c.id, c.channel, c.pay_category, u.user_role, u.user_type
         FROM tbl_checkout_ids c LEFT JOIN users u ON u.id = c.user_id
        WHERE c.id IN (${inList})`,
    ),
    b2cQuery<RowDataPacket & { order_id: number; ctype: string | null }>(
      `SELECT q.confirmed_order_id AS order_id, MAX(s.confirmation_type) AS ctype
         FROM tbl_future_travel_quotation q
         LEFT JOIN tbl_future_travel_quote_state s ON s.portfolio_id = q.portfolio_id
        WHERE q.confirmed_order_id IN (${inList})
        GROUP BY q.confirmed_order_id`,
    ).catch((err) => {
      console.warn('[booking-sales-source] quotation register not read:', err instanceof Error ? err.message : err)
      return [] as (RowDataPacket & { order_id: number; ctype: string | null })[]
    }),
    b2cQuery<RowDataPacket & { order_id: number; owner_name: string | null; owner_email: string | null; agency_name: string | null }>(
      `SELECT order_id, owner_name, owner_email, agency_name
         FROM ai_flow_booking WHERE order_id IN (${inList}) ORDER BY id`,
    ).catch((err) => {
      console.warn('[booking-sales-source] AahaasFlow bookings not read:', err instanceof Error ? err.message : err)
      return [] as (RowDataPacket & { order_id: number; owner_name: string | null; owner_email: string | null; agency_name: string | null })[]
    }),
  ])

  const reg = new Map(register.map((r) => [Number(r.order_id), r]))
  // ORDER BY id: the last row per order wins — the newest names who finally booked it.
  const fl = new Map<number, (typeof flow)[number]>()
  for (const r of flow) fl.set(Number(r.order_id), r)

  for (const o of orders) {
    const id = Number(o.id)
    const r = reg.get(id)
    const f = fl.get(id)
    out.set(id, {
      channel: lc(o.channel) || null,
      role: lc(o.user_role),
      userType: lc(o.user_type),
      payCategory: lc(o.pay_category),
      inRegister: !!r,
      ctype: r ? lc(r.ctype) || null : null,
      ownerName: String(f?.owner_name ?? '').trim() || null,
      ownerEmail: lc(f?.owner_email),
      agency: String(f?.agency_name ?? '').trim() || null,
    })
  }
  return out
}

function b2cOrigin(o: OrderFacts | null | undefined): BookingOrigin {
  if (!o) return makeOrigin('B2C')

  if (o.role.startsWith('b2b') || o.userType === 'b2b' || o.payCategory.includes('b2b wallet')) {
    return makeOrigin('B2B_PORTAL', o.agency)
  }
  if (o.channel === 'whatsapp') return makeOrigin('B2C_WHATSAPP')
  if (o.channel === 'call') return makeOrigin('B2C_CALL')

  if (o.channel === 'travel_quote_gpt' || o.inRegister || o.ownerEmail) {
    const segment = o.ctype === 'b2c' ? 'b2c' : 'b2b'
    const team = BANGALORE_TEAM.includes(o.ownerEmail)
      ? 'Bangalore team'
      : SRI_LANKA_TEAM.includes(o.ownerEmail)
        ? 'Sri Lanka team'
        : segment === 'b2c' ? 'Sri Lanka team' : 'Bangalore team'
    const staff = o.ownerName || (o.ownerEmail ? o.ownerEmail.replace(/@.*$/, '') : null)
    const detail = [team, staff, o.agency, o.channel === 'email' ? 'from email' : null].filter(Boolean).join(' · ')
    return makeOrigin(segment === 'b2c' ? 'TQGPT_B2C' : 'TQGPT_B2B', detail)
  }

  if (o.channel === 'app') return makeOrigin('B2C_APP')
  if (o.channel === 'web') return makeOrigin('B2C_WEB')
  return makeOrigin('B2C_OTHER', o.channel ? `channel: ${o.channel}` : null)
}

/** Store order id of a B2C booking: the numeric ref, else its IS number field. */
export function b2cOrderIdOf(b: Pick<OriginInput, 'bookingRef' | 'isNumber'>): number | null {
  const raw = /^\d+$/.test(b.bookingRef) ? b.bookingRef : String(b.isNumber ?? '').trim()
  const n = Number(raw)
  return /^\d+$/.test(raw) && Number.isInteger(n) && n > 0 ? n : null
}

async function b2cFactsFor(ids: number[]): Promise<Map<number, OrderFacts | null> | null> {
  const now = Date.now()
  const out = new Map<number, OrderFacts | null>()
  const need: number[] = []
  for (const id of ids) {
    const hit = orderCache.get(id)
    if (hit && now - hit.at < ORDER_TTL_MS) out.set(id, hit.facts)
    else need.push(id)
  }
  if (!need.length) return out
  if (!isB2cConfigured()) return out.size ? out : null
  try {
    for (let i = 0; i < need.length; i += 300) {
      const chunk = need.slice(i, i + 300)
      const facts = await withTimeout(readOrderFacts(chunk), 'Aahaas store')
      for (const id of chunk) {
        const f = facts.get(id) ?? null
        orderCache.set(id, { at: now, facts: f })
        out.set(id, f)
      }
    }
  } catch (err) {
    console.warn('[booking-sales-source] Aahaas store not read:', err instanceof Error ? err.message : err)
  }
  if (orderCache.size > 8000) {
    orderCache.forEach((v, k) => { if (now - v.at > ORDER_TTL_MS) orderCache.delete(k) })
  }
  return out
}

// ── Entry point ──────────────────────────────────────────────────────────────

/** Origin per bookingRef. Never throws. */
export async function resolveBookingOrigins(bookings: OriginInput[]): Promise<Record<string, BookingOrigin>> {
  const result: Record<string, BookingOrigin> = {}
  const apple: OriginInput[] = []
  const b2c: { b: OriginInput; id: number | null }[] = []

  for (const b of bookings) {
    if (isB2cBooking(b.agent) || /^\d+$/.test(b.bookingRef)) b2c.push({ b, id: b2cOrderIdOf(b) })
    else if (isAppleRef(b.bookingRef)) apple.push(b)
    else result[b.bookingRef] = makeOrigin('OTHER')
  }

  const [set, facts] = await Promise.all([
    apple.length
      ? getFlowSet(Math.max(...apple.map((b) => b.createdAt.getTime()))).catch(() => null)
      : Promise.resolve(null),
    b2c.length
      ? b2cFactsFor(b2c.map((x) => x.id).filter((n): n is number => n != null)).catch(() => null)
      : Promise.resolve(null),
  ])

  for (const b of apple) result[b.bookingRef] = appleOrigin(b, set)
  for (const { b, id } of b2c) {
    result[b.bookingRef] = facts && id != null && facts.has(id) ? b2cOrigin(facts.get(id)) : makeOrigin('B2C')
  }
  return result
}
