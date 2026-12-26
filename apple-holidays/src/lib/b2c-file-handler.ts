/**
 * TravelQuoteGPT file handler → the OPS booking's "File Handler".
 *
 * QA 24 Dec: a booking made on TravelQuoteGPT showed no file handler under
 * Tour Confirmation details (17017, 17019 — NULL). The store order carries no
 * handler; TravelQuoteGPT keeps it on the quotation desk. Same rule as its
 * order-confirmation email (n8n order-notify.js `fileHandlerOf`), so the name
 * OPS shows is the colleague the team was copied on:
 *
 *   1. the quote's own handler      tbl_future_travel_quote_handler scope='quote',  subject = portfolio
 *   2. else the agency's handler    tbl_future_travel_quote_handler scope='agency', subject = quote_state.agency_id
 *      (a live loan — tbl_future_travel_agency_delegation — is noted as "covering";
 *       it becomes the handler only when the agency has no permanent one)
 *   3. else the colleague who built the quotation (portfolio owner, an active
 *      Aahaas staff account — never a partner / guest / WhatsApp "wa:" owner)
 *
 * Written ONLY when the field is empty, or still holds what OPS itself wrote
 * last time (KV `b2c_file_handler:<ref>`). A name somebody typed in OPS is
 * never overwritten — it is reported as "set by hand" instead. Store reads are
 * read-only; the only writes are the OPS booking field, the KV and a log line.
 */
import type mysql from 'mysql2/promise'
import { prisma } from '@/lib/prisma'
import { b2cQuery, isB2cConfigured } from '@/lib/b2c-db'
import { logBookingEvent } from '@/lib/booking-logs'

export type HandlerSource = 'quote' | 'agency' | 'delegate' | 'owner'

export interface B2cFileHandler {
  name: string
  email: string | null
  source: HandlerSource
  portfolioId: string
  agencyId: number | null
  /** A colleague covering the agency on a live loan, when it is not the handler itself. */
  coveredBy?: { name: string; until: string | null } | null
}

export interface FileHandlerMark {
  name: string | null
  email: string | null
  source: HandlerSource | null
  portfolioId: string | null
  /** What OPS last wrote into bookings.fileHandler (null = never wrote). */
  written: string | null
  /** The field holds a name somebody typed, different from TravelQuoteGPT. */
  manual?: boolean
  coveredBy?: { name: string; until: string | null } | null
  at: string
}

export const FILE_HANDLER_KEY_PREFIX = 'b2c_file_handler:'
const SWEEP_AT_KEY = 'b2c_file_handler_sweep_at'
const ENABLED_KEY = 'b2c_file_handler_sync_enabled'
const SWEEP_EVERY_MS = 30 * 60_000
const SWEEP_LIMIT = 400
const STAFF_ROLES = new Set(['super_admin', 'manager', 'leader', 'staff'])

const intList = (ids: number[]) =>
  Array.from(new Set(ids.filter((n) => Number.isInteger(n) && n > 0))).join(',')
const txt = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const sameName = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === (b ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

type Row = mysql.RowDataPacket & Record<string, unknown>

/**
 * OPS booking refs (the chain's first order id) → the TravelQuoteGPT quotation
 * (portfolio) behind them. Plain store orders are absent. Read-only.
 */
export async function resolveQuotePortfolios(
  bookingRefs: string[],
): Promise<{ portfolioOf: Map<number, { pid: string; version: number }> }> {
  const portfolioOf = new Map<number, { pid: string; version: number }>()
  const chains = bookingRefs.map(Number).filter((n) => Number.isInteger(n) && n > 0)
  if (!chains.length) return { portfolioOf }

  // 1. Every order of each chain (amendments are new orders on the same quotation).
  const orderRows = await b2cQuery<Row>(
    `SELECT id, original_order_id FROM tbl_checkout_ids
      WHERE deleted_at IS NULL AND (id IN (${intList(chains)}) OR original_order_id IN (${intList(chains)}))`,
  ).catch(() => [] as Row[])
  const chainOf = new Map<number, number>(chains.map((c) => [c, c]))
  for (const r of orderRows) {
    const id = Number(r.id)
    const orig = Number(r.original_order_id)
    chainOf.set(id, chains.includes(orig) ? orig : chainOf.get(id) ?? id)
  }
  const orders = Array.from(chainOf.keys())

  // 2. The quotation behind them — confirmed / paid as one of the orders, newest version wins.
  const keep = (orderId: number, pid: unknown, version: unknown) => {
    const chain = chainOf.get(orderId)
    const p = txt(String(pid ?? ''))
    if (chain == null || !p) return
    const v = Number(version) || 0
    const cur = portfolioOf.get(chain)
    if (!cur || v >= cur.version) portfolioOf.set(chain, { pid: p, version: v })
  }
  const quotes = await b2cQuery<Row>(
    `SELECT portfolio_id, version, confirmed_order_id, paid_order_id FROM tbl_future_travel_quotation
      WHERE portfolio_id IS NOT NULL AND (confirmed_order_id IN (${intList(orders)}) OR paid_order_id IN (${intList(orders)}))`,
  )
  for (const q of quotes) {
    for (const id of [Number(q.confirmed_order_id), Number(q.paid_order_id)]) {
      if (chainOf.has(id)) keep(id, q.portfolio_id, q.version)
    }
  }
  const viaCartFor = orders.filter((id) => !portfolioOf.has(chainOf.get(id)!))
  if (viaCartFor.length) {
    const viaCart = await b2cQuery<Row>(
      `SELECT s.order_id, q.portfolio_id, q.version
         FROM travel_ai_checkout_sessions s
         JOIN tbl_future_travel_quotation q ON q.cart_id = s.cart_id
        WHERE s.order_id IN (${intList(viaCartFor)}) AND q.portfolio_id IS NOT NULL`,
    ).catch(() => [] as Row[])
    for (const r of viaCart) keep(Number(r.order_id), r.portfolio_id, r.version)
  }
  return { portfolioOf }
}

/**
 * OPS booking refs → their TravelQuoteGPT file handler. Refs with no quotation
 * behind them (plain store orders) are absent. Read-only. Throws only when the
 * store cannot be read at all.
 */
export async function resolveB2cFileHandlers(bookingRefs: string[]): Promise<Map<string, B2cFileHandler>> {
  const out = new Map<string, B2cFileHandler>()
  const { portfolioOf } = await resolveQuotePortfolios(bookingRefs)
  const pids = Array.from(new Set(Array.from(portfolioOf.values()).map((p) => p.pid)))
  if (!pids.length) return out

  // 3. Desk state (agency), handlers, loans and owners — one read each.
  const [states, owners] = await Promise.all([
    b2cQuery<Row>(`SELECT portfolio_id, agency_id FROM tbl_future_travel_quote_state WHERE portfolio_id IN (?)`, [pids]),
    b2cQuery<Row>(
      `SELECT p.portfolio_id, p.user_email, u.name, u.role, u.status
         FROM tbl_future_travel_portfolio p
         LEFT JOIN ai_users u ON u.email = p.user_email
        WHERE p.portfolio_id IN (?)`,
      [pids],
    ).catch(() => [] as Row[]),
  ])
  const agencyOf = new Map<string, number>()
  for (const s of states) {
    const a = Number(s.agency_id)
    if (Number.isInteger(a) && a > 0) agencyOf.set(String(s.portfolio_id), a)
  }
  const agencies = Array.from(new Set(agencyOf.values()))
  const subjects = [...pids, ...agencies.map(String)]
  const [handlers, loans] = await Promise.all([
    b2cQuery<Row>(
      `SELECT scope, subject_id, handler_name, handler_email FROM tbl_future_travel_quote_handler
        WHERE scope IN ('quote','agency') AND subject_id IN (?)`,
      [subjects],
    ),
    agencies.length
      ? b2cQuery<Row>(
          `SELECT agency_id, delegate_name, delegate_email, expires_at FROM tbl_future_travel_agency_delegation
            WHERE agency_id IN (${intList(agencies)}) AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP()
            ORDER BY expires_at DESC`,
        ).catch(() => [] as Row[])
      : Promise.resolve([] as Row[]),
  ])
  const handlerOf = new Map<string, { name: string; email: string | null }>()
  for (const h of handlers) {
    const name = txt(h.handler_name) ?? txt(h.handler_email)
    if (name) handlerOf.set(`${h.scope}:${h.subject_id}`, { name, email: txt(h.handler_email) })
  }
  const loanOf = new Map<number, { name: string; email: string | null; until: string | null }>()
  for (const l of loans) {
    const a = Number(l.agency_id)
    const name = txt(l.delegate_name) ?? txt(l.delegate_email)
    if (name && !loanOf.has(a)) {
      const until = l.expires_at instanceof Date ? l.expires_at.toISOString() : txt(String(l.expires_at ?? ''))
      loanOf.set(a, { name, email: txt(l.delegate_email), until })
    }
  }
  const ownerOf = new Map<string, { name: string; email: string }>()
  for (const o of owners) {
    const email = txt(o.user_email)
    // Partners / guests / WhatsApp chats build quotes too — they are the
    // customer side, not a colleague who can handle the file.
    if (!email || email.startsWith('wa:') || o.status !== 'active') continue
    if (!STAFF_ROLES.has(String(o.role ?? '').trim().toLowerCase())) continue
    ownerOf.set(String(o.portfolio_id), { name: txt(o.name) ?? email.split('@')[0], email })
  }

  // 4. The rule.
  for (const [chain, { pid }] of Array.from(portfolioOf.entries())) {
    const agencyId = agencyOf.get(pid) ?? null
    const loan = agencyId != null ? loanOf.get(agencyId) ?? null : null
    const quote = handlerOf.get(`quote:${pid}`)
    const agency = agencyId != null ? handlerOf.get(`agency:${agencyId}`) : undefined
    const owner = ownerOf.get(pid)
    const covering = (who: { name: string }) =>
      loan && !sameName(loan.name, who.name) ? { name: loan.name, until: loan.until } : null
    const pick: Omit<B2cFileHandler, 'portfolioId' | 'agencyId'> | null =
      quote ? { ...quote, source: 'quote', coveredBy: null }
        : agency ? { ...agency, source: 'agency', coveredBy: covering(agency) }
        : loan ? { name: loan.name, email: loan.email, source: 'delegate', coveredBy: null }
        : owner ? { ...owner, source: 'owner', coveredBy: null }
        : null
    if (pick) out.set(String(chain), { ...pick, portfolioId: pid, agencyId })
  }
  return out
}

export async function getFileHandlerMark(ref: string): Promise<FileHandlerMark | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key: FILE_HANDLER_KEY_PREFIX + ref } })
  if (!row?.value) return null
  try { return JSON.parse(row.value) as FileHandlerMark } catch { return null }
}

async function putMark(ref: string, mark: FileHandlerMark) {
  const key = FILE_HANDLER_KEY_PREFIX + ref
  const value = JSON.stringify(mark)
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
}

export interface FileHandlerSyncResult {
  checked: number
  written: string[]
  manual: string[]
  unresolved: number
  failed: number
}

/**
 * Bring these B2C bookings' File Handler in line with TravelQuoteGPT.
 * Only touches a field that is empty or still holds OPS's own last write.
 */
export async function syncB2cFileHandlers(
  bookingRefs: string[],
  opts: { dryRun?: boolean; actor?: { id?: string | null; name?: string | null } } = {},
): Promise<FileHandlerSyncResult> {
  const res: FileHandlerSyncResult = { checked: 0, written: [], manual: [], unresolved: 0, failed: 0 }
  const refs = Array.from(new Set(bookingRefs.filter((r) => /^\d+$/.test(r))))
  if (!refs.length || !isB2cConfigured()) return res

  const resolved = await resolveB2cFileHandlers(refs)
  const bookings = await prisma.booking.findMany({
    where: { bookingRef: { in: refs } },
    select: { bookingRef: true, fileHandler: true, status: true },
  })
  const marks = new Map<string, FileHandlerMark>()
  const markRows = await prisma.systemSetting.findMany({ where: { key: { in: refs.map((r) => FILE_HANDLER_KEY_PREFIX + r) } } })
  for (const m of markRows) {
    try { marks.set(m.key.slice(FILE_HANDLER_KEY_PREFIX.length), JSON.parse(m.value)) } catch { /* rewritten below */ }
  }
  const at = new Date().toISOString()

  for (const b of bookings) {
    res.checked++
    const h = resolved.get(b.bookingRef)
    if (!h) { res.unresolved++; continue }
    try {
      const prev = marks.get(b.bookingRef)
      const current = txt(b.fileHandler)
      const ownsField = !current || (!!prev?.written && sameName(prev.written, current))
      const differs = !sameName(current, h.name)
      const mark: FileHandlerMark = {
        name: h.name, email: h.email, source: h.source, portfolioId: h.portfolioId,
        written: prev?.written ?? null, coveredBy: h.coveredBy ?? null, at,
      }
      if (differs && ownsField && b.status !== 'CANCELLED') {
        if (!opts.dryRun) {
          await prisma.booking.update({ where: { bookingRef: b.bookingRef }, data: { fileHandler: h.name } })
          mark.written = h.name
          await putMark(b.bookingRef, mark)
          await logBookingEvent({
            bookingRef: b.bookingRef,
            section: 'overview',
            action: 'b2c_file_handler',
            summary: `File handler from TravelQuoteGPT: ${h.name} (${SOURCE_LABEL[h.source]})`,
            changes: [{ field: 'fileHandler', from: current, to: h.name }],
            status: 'ok',
            actor: opts.actor ?? { name: 'TravelQuoteGPT sync' },
            source: 'b2c-file-handler',
          }).catch(() => { /* informational */ })
        }
        res.written.push(b.bookingRef)
        continue
      }
      // Already right, or a person typed a different name: record what
      // TravelQuoteGPT says so the page can show it, and change nothing.
      mark.manual = differs && !ownsField
      if (!differs && !current) mark.written = h.name
      if (mark.manual) res.manual.push(b.bookingRef)
      const changed = !prev || prev.name !== mark.name || prev.source !== mark.source || !!prev.manual !== !!mark.manual
        || (prev.coveredBy?.name ?? null) !== (mark.coveredBy?.name ?? null)
      if (changed && !opts.dryRun) await putMark(b.bookingRef, mark)
    } catch (err) {
      res.failed++
      console.warn(`[b2c-file-handler] ${b.bookingRef}:`, err instanceof Error ? err.message : err)
    }
  }
  return res
}

export const SOURCE_LABEL: Record<HandlerSource, string> = {
  quote: 'quote handler',
  agency: 'agency handler',
  delegate: 'covering the agency',
  owner: 'built the quotation — no handler assigned',
}

/**
 * Every 30 min from the B2C watch: B2C bookings whose trip is not over yet.
 * A handler re-assigned on TravelQuoteGPT reaches OPS within half an hour.
 * Never throws.
 */
export async function sweepB2cFileHandlers(opts: { force?: boolean } = {}): Promise<FileHandlerSyncResult | null> {
  try {
    if (!isB2cConfigured()) return null
    const settings = await prisma.systemSetting.findMany({ where: { key: { in: [ENABLED_KEY, SWEEP_AT_KEY] } } })
    const get = (k: string) => settings.find((s) => s.key === k)?.value
    if (get(ENABLED_KEY) === 'false') return null
    const last = Date.parse(get(SWEEP_AT_KEY) ?? '')
    if (!opts.force && Number.isFinite(last) && Date.now() - last < SWEEP_EVERY_MS) return null
    const now = new Date().toISOString()
    await prisma.systemSetting.upsert({ where: { key: SWEEP_AT_KEY }, update: { value: now }, create: { key: SWEEP_AT_KEY, value: now } })

    const since = new Date(Date.now() - 2 * 86_400_000)
    const rows = await prisma.booking.findMany({
      where: { departureDate: { gte: since }, status: { not: 'CANCELLED' } },
      select: { bookingRef: true },
      orderBy: { arrivalDate: 'asc' },
    })
    // B2C bookings are numbered by their store order; AppleSystem refs carry a country prefix.
    const refs = rows.map((r) => r.bookingRef).filter((r) => /^\d+$/.test(r)).slice(0, SWEEP_LIMIT)
    const out: FileHandlerSyncResult = { checked: 0, written: [], manual: [], unresolved: 0, failed: 0 }
    for (let i = 0; i < refs.length; i += 100) {
      const r = await syncB2cFileHandlers(refs.slice(i, i + 100))
      out.checked += r.checked; out.unresolved += r.unresolved; out.failed += r.failed
      out.written.push(...r.written); out.manual.push(...r.manual)
    }
    return out
  } catch (err) {
    console.error('[b2c-file-handler] sweep failed:', err instanceof Error ? err.message : err)
    return null
  }
}
