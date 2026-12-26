/**
 * Aahaas (B2C) and TravelQuoteGPT numbers → the OPS booking they belong to, for
 * the WhatsApp inbox search.
 *
 * OPS files a store order under its FIRST order number ("17088"). Staff also
 * type numbers OPS does not hold: the quotation ("AH520067"), the order number
 * of an amendment (17092 is on file 17088), or the invoice ("AHS-17088R2").
 *
 * Read-only on the store. A store that is slow or down only means these extra
 * numbers find nothing; the normal search goes on.
 */
import type { RowDataPacket } from 'mysql2/promise'
import { b2cQuery, isB2cConfigured } from '@/lib/b2c-db'

export interface StoreQuery {
  /** Order number: "17081", "#17081", "AHS-17081R2". */
  order: string | null
  /** Quotation number: "AH520067", "AH520067/AMD7". */
  quote: string | null
}

export function parseStoreQuery(q: string): StoreQuery {
  const c = q.toLowerCase().replace(/[^a-z0-9]/g, '')
  return {
    order: /^(?:ahs|b2c|order)?(\d{4,7})(?:r\d{1,3})?$/.exec(c)?.[1] ?? null,
    quote: /^ah(\d{5,9})(?:(?:amd|v)\d{1,3})?$/.exec(c)?.[1]?.replace(/^/, 'AH') ?? null,
  }
}

/** The inbox repeats an open search every few seconds; the store is asked once a minute per number. */
const TTL_MS = 60_000
const TIMEOUT_MS = 4_000
const MAX_CACHED = 200
const cache = new Map<string, { at: number; refs: Promise<Map<string, string>> }>()

type Row = RowDataPacket & Record<string, unknown>
const idOf = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null }

/** booking ref → what to show as the reason it was found. */
export async function storeRefsForSearch(q: string): Promise<Map<string, string>> {
  const { order, quote } = parseStoreQuery(q)
  const out = new Map<string, string>()
  if (order) out.set(order, order) // the order number is itself a booking ref
  if (!isB2cConfigured()) return out

  const key = quote ?? order
  if (!key) return out
  const hit = cache.get(key)
  let refs = hit && Date.now() - hit.at < TTL_MS ? hit.refs : null
  if (!refs) {
    refs = (quote ? refsOfQuote(quote) : refsOfOrder(Number(order))).catch(err => {
      console.warn('[whatsapp-search] store lookup failed:', err instanceof Error ? err.message : err)
      return new Map<string, string>()
    })
    if (cache.size >= MAX_CACHED) cache.clear()
    cache.set(key, { at: Date.now(), refs })
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const found = await Promise.race([
    refs,
    new Promise<Map<string, string>>(done => { timer = setTimeout(() => done(new Map()), TIMEOUT_MS) }),
  ])
  clearTimeout(timer)
  found.forEach((why, ref) => { if (!out.has(ref)) out.set(ref, why) })
  return out
}

/** First order of each order's amendment chain. */
async function firstOrders(ids: number[]): Promise<Map<number, number>> {
  const roots = new Map(ids.map(id => [id, id]))
  if (!ids.length) return roots
  const rows = await b2cQuery<Row>(
    `SELECT id, original_order_id FROM tbl_checkout_ids WHERE id IN (?) AND original_order_id IS NOT NULL LIMIT 200`, [ids])
  for (const r of rows) {
    const id = idOf(r.id), root = idOf(r.original_order_id)
    if (id && root) roots.set(id, root)
  }
  return roots
}

async function refsOfOrder(order: number): Promise<Map<string, string>> {
  const root = (await firstOrders([order])).get(order)!
  return root === order ? new Map() : new Map([[String(root), `${root} · amended order ${order}`]])
}

async function refsOfQuote(quote: string): Promise<Map<string, string>> {
  const rows = await b2cQuery<Row>(
    `SELECT cart_id, confirmed_order_id, paid_order_id FROM tbl_future_travel_quotation WHERE quotation_ref = ? LIMIT 200`, [quote])
  const orders = new Set<number>()
  const carts = new Set<number>()
  for (const r of rows) {
    const own = [idOf(r.confirmed_order_id), idOf(r.paid_order_id)].filter((n): n is number => n !== null)
    own.forEach(id => orders.add(id))
    const cart = idOf(r.cart_id)
    if (!own.length && cart) carts.add(cart)
  }
  // Older quotations: the order is only on the checkout of their cart.
  if (!orders.size && carts.size) {
    const paid = await b2cQuery<Row>(
      `SELECT order_id FROM travel_ai_checkout_sessions WHERE cart_id IN (?) AND order_id IS NOT NULL LIMIT 200`, [Array.from(carts)])
    for (const r of paid) { const id = idOf(r.order_id); if (id) orders.add(id) }
  }
  const out = new Map<string, string>()
  ;(await firstOrders(Array.from(orders))).forEach(root => out.set(String(root), `${root} · quotation ${quote}`))
  return out
}
