/**
 * Aahaas B2C P&L — the Accounts system's figures, shown in OPS.
 *
 * The Accounts app keeps one P&L row per store order (`pnl_records`,
 * source = 'b2c', control_number = the order chain's ORIGINAL order id). Its
 * B2C PNL modal shows that row through B2cReportService::pnlDetail() and
 * ::statement(): sale = what the customer was charged (header net, order
 * discount and service charges in), service charges at cost, every amount
 * restated at the order-time rate. OPS's own import-time P&L does not do any
 * of that (no transport, no header discount), so a B2C booking shows these
 * figures instead.
 *
 * Two ways in, both READ-ONLY:
 *   1. `POST {ACCOUNTS_APP_URL}/api/integrations/b2c-pnl` — the Accounts app
 *      runs its own pnlDetail() + statement(); the figures are its figures.
 *   2. Fallback while that route is not deployed / not reachable: read the
 *      same `pnl_records` row through the existing read-only Accounts DB
 *      connection and apply a port of the same PHP. Keep `detailFromRow()` and
 *      `statement()` in step with B2cReportService / B2cSalePolicy /
 *      B2cOrderRate if those change.
 *
 * Nothing is written anywhere.
 */
import type { RowDataPacket } from 'mysql2/promise'
import { accountsQuery } from './accounts-db'
import { fetchAccountsB2cPnl } from './accounts-b2c-client'

// ─── Shapes (as the Accounts app serialises them) ────────────────────────────

export interface B2cPnlLineDetail {
  product_id?: number | string | null
  sku?: string | null
  time_slot?: string | null
  location?: string | null
  product_currency?: string | null
  paid_currency?: string | null
  ex_product?: number | null
  ex_paid?: number | null
  units?: { sell?: Record<string, number | null>; cost?: Record<string, number | null> }
  adults?: number | null
  children?: number | null
  quantity?: number | null
  tax?: number | null
  hotel?: Record<string, unknown> | null
  transport?: {
    booking_id?: number | string | null
    vehicle?: string | null
    model?: string | null
    class?: string | null
    basis?: string | null
    start?: string | null
    end?: string | null
    vehicles?: number | null
    km_actual?: number | null
    km_chargeable?: number | null
    rate_per_km?: number | null
    legs?: unknown[]
  } | null
  [k: string]: unknown
}

export interface B2cPnlLine {
  line_id?: number
  category?: string | null
  product?: string | null
  supplier?: string | null
  pax?: number
  currency?: string | null
  gross?: number
  discount?: number
  sale?: number
  cost?: number
  profit?: number
  refund?: number
  status?: string | null
  service_date?: string | null
  priced_from?: string | null
  exact?: { sale?: number; cost?: number; profit?: number; discount?: number; refund?: number }
  detail?: B2cPnlLineDetail
  [k: string]: unknown
}

export interface B2cPnlAdjust {
  charges?: number
  discount?: number
  rounding?: number
  total?: number
  rate?: number
  cost?: number
  charged?: { charges?: number; discount?: number; net?: number; cost?: number }
  [k: string]: unknown
}

export interface B2cPnlDetail {
  id: number
  order_id: number
  /** The order version these figures were priced from (ERP chainRef); = order_id until amended. */
  live_order_id?: number
  invoice_no: string | null
  customer: string | null
  category: string | null
  currency: string | null
  order_date: string
  service_date: string | null
  sale: number
  cost: number
  profit: number
  margin: number
  refund: number
  delivery: number
  discount: number
  adjust: B2cPnlAdjust | null
  pax: number
  charged: Record<string, unknown> | null
  is_cancelled: boolean
  synced_at: string | null
  lines: B2cPnlLine[]
  detail_version: number
  header: {
    currency?: string | null
    total?: number | null
    discount?: number
    paid?: number | null
    balance?: number
    method?: string | null
    status?: string | null
    lines_total?: number
  } | null
  rates: { report: string; basis: string; paid: string | null; order: Record<string, number> }
  contact: Record<string, unknown> | null
  live: boolean
}

export interface B2cStatementRow extends B2cPnlLine {
  n: number
  ex: number | null
  sale_x: number
  cost_x: number
  profit_x: number
  discount_x: number
  tax_x: number
}

export interface B2cStatementTotals {
  items: number
  sale: number
  cost: number
  profit: number
  refund: number
  discount: number
  tax: number
  lines_sale: number
  line_discount: number
  charges: number
  header_discount: number
  rounding: number
  lines_cost: number
  service_cost: number
  delivery: number
  margin_pct: number
}

export interface B2cStatement {
  code: string
  rate: number
  label: string | null
  /** Category → rows, in the Accounts order (Lifestyle, Hotels, Transport, …). */
  sections: Record<string, B2cStatementRow[]>
  totals: B2cStatementTotals
}

export interface B2cAccountsPnl {
  detail: B2cPnlDetail
  /** One statement per currency the order froze an order-time rate for. */
  statements: Record<string, B2cStatement>
  /** The Accounts "sale price shown at cost" warning, when that switch is on. */
  notice: string | null
  /** Where the figures came from: the Accounts app itself, or its DB row read here. */
  source: 'accounts-api' | 'accounts-db'
}

export type B2cAccountsPnlResult =
  | { status: 'ok'; data: B2cAccountsPnl; apiNote: string | null }
  | { status: 'none'; message: string }

// ─── Entry point ─────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 60_000
const cache = new Map<number, { at: number; value: B2cAccountsPnlResult }>()

/**
 * The stored B2C P&L for this order chain. `orderId` is the booking's original
 * order (OPS's baseOrderId), which is what the Accounts row is filed under.
 *
 * @throws only when neither the Accounts app nor its database can be read.
 */
export async function loadB2cAccountsPnl(orderId: number, opts: { fresh?: boolean } = {}): Promise<B2cAccountsPnlResult> {
  const hit = cache.get(orderId)
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value

  const value = await loadUncached(orderId)
  cache.set(orderId, { at: Date.now(), value })
  if (cache.size > 500) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return value
}

async function loadUncached(orderId: number): Promise<B2cAccountsPnlResult> {
  const api = await fetchAccountsB2cPnl<Omit<B2cAccountsPnl, 'source'> & { source?: string }>(orderId)

  if (api.status === 'ok' && api.data?.detail) {
    return {
      status: 'ok',
      data: { ...api.data, statements: normaliseStatements(api.data.statements), source: 'accounts-api' },
      apiNote: null,
    }
  }
  // The deployed route answering "no row" is authoritative.
  if (api.status !== 'ok' && api.code === 'no_pnl') {
    return { status: 'none', message: api.message }
  }

  // Route missing (Accounts not deployed yet), secret not configured or the
  // app unreachable — read the same row ourselves.
  const data = await loadFromAccountsDb(orderId)
  if (!data) {
    return { status: 'none', message: `The Accounts system has no B2C P&L stored for order #${orderId} yet.` }
  }
  return { status: 'ok', data, apiNote: api.message }
}

/** PHP serialises an empty array as `[]`; the page wants an object. */
function normaliseStatements(s: unknown): Record<string, B2cStatement> {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return {}
  const out: Record<string, B2cStatement> = {}
  for (const [k, v] of Object.entries(s as Record<string, B2cStatement>)) {
    out[k] = { ...v, sections: v.sections && !Array.isArray(v.sections) ? v.sections : {} }
  }
  return out
}

// ─── Fallback: the Accounts DB row, read-only ────────────────────────────────

interface PnlRow extends RowDataPacket {
  id: number
  control_number: string
  is_number: string | null
  category: string | null
  currency: string | null
  date: string | Date | null
  amount: string | number | null
  cost_total: string | number | null
  profit_loss: string | number | null
  total_pax: number | null
  is_cancelled: number | null
  extracted_data: unknown
  last_updated_at: Date | string | null
}

async function loadFromAccountsDb(orderId: number): Promise<B2cAccountsPnl | null> {
  const rows = await accountsQuery<PnlRow>(
    `SELECT id, control_number, is_number, category, currency, \`date\`, amount, cost_total, profit_loss,
            total_pax, is_cancelled, extracted_data, last_updated_at
       FROM pnl_records
      WHERE source = 'b2c' AND control_number = ?
      LIMIT 1`,
    [String(orderId)],
  )
  const row = rows[0]
  if (!row) return null

  const settings = await accountsQuery<RowDataPacket & { key: string; value: string | null }>(
    "SELECT `key`, `value` FROM app_settings WHERE `key` IN ('b2c.sale_equals_cost', 'b2c.flights_sale_equals_cost') LIMIT 2",
  ).catch(() => [] as (RowDataPacket & { key: string; value: string | null })[])
  const flag = (k: string) => phpBool(settings.find((s) => s.key === k)?.value)
  const policy = { all: flag('b2c.sale_equals_cost'), flights: flag('b2c.flights_sale_equals_cost') }

  const detail = detailFromRow(row, policy)
  const statements: Record<string, B2cStatement> = {}
  for (const [code, rate] of Object.entries(detail.rates.order)) {
    if (!(rate > 0)) continue
    statements[code] = statement(detail, code, rate, code === detail.rates.report ? 'Base' : 'Order-time')
  }

  const notice = policy.all
    ? 'Sale price is shown at cost — B2C profit is suppressed by a settings switch.'
    : policy.flights
      ? 'Flight sale prices are shown at cost — B2C flight profit is suppressed by a settings switch. Every other category is real.'
      : null

  return { detail, statements, notice, source: 'accounts-db' }
}

/** PHP filter_var(…, FILTER_VALIDATE_BOOLEAN). */
function phpBool(v: unknown): boolean {
  return ['1', 'true', 'on', 'yes'].includes(String(v ?? '').trim().toLowerCase())
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : 0
}
const round = (v: number, dp = 2) => {
  const f = 10 ** dp
  return Math.round((v + Number.EPSILON * Math.sign(v)) * f) / f
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function parseData(v: unknown): Record<string, unknown> {
  if (isObj(v)) return v
  if (typeof v === 'string' && v.trim()) {
    try {
      const p = JSON.parse(v)
      return isObj(p) ? p : {}
    } catch { return {} }
  }
  return {}
}

/** Naive DB datetime ("as stored") → "d/m/Y H:i", the way the Accounts modal prints it. */
function fmtStamp(v: Date | string | null): string | null {
  if (!v) return null
  if (typeof v === 'string') {
    const m = v.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/)
    return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : v
  }
  const p = (n: number) => String(n).padStart(2, '0')
  // The connection reads naive datetimes as UTC, so UTC getters give them back as written.
  return `${p(v.getUTCDate())}/${p(v.getUTCMonth() + 1)}/${v.getUTCFullYear()} ${p(v.getUTCHours())}:${p(v.getUTCMinutes())}`
}
function fmtDate(v: Date | string | null): string {
  if (!v) return ''
  if (typeof v === 'string') return v
  return v.toISOString().slice(0, 19).replace('T', ' ')
}

const FLIGHT_CATEGORY = 'Flights'
const isFlightLine = (l: B2cPnlLine) =>
  Number((l as Record<string, unknown>).main_category_id) === 6 ||
  String(l.category ?? '').trim().toLowerCase() === FLIGHT_CATEGORY.toLowerCase()
const isFlightOnly = (categories: string | null) => {
  const parts = String(categories ?? '').split(',').map((p) => p.trim()).filter(Boolean)
  return parts.length > 0 && parts.every((p) => p.toLowerCase() === FLIGHT_CATEGORY.toLowerCase())
}
/** B2cSalePolicy::line() */
const atCost = (l: B2cPnlLine): B2cPnlLine => ({ ...l, sale: round(num(l.cost)), profit: 0 })

/**
 * Port of B2cReportService::pnlDetail() — with B2cSalePolicy::record(),
 * adjustFor(), atCostUnits(), orderRates() and serviceChargesAtCost().
 */
function detailFromRow(row: PnlRow, policy: { all: boolean; flights: boolean }): B2cPnlDetail {
  let amount = num(row.amount)
  const costTotal = num(row.cost_total)
  let profitLoss = num(row.profit_loss)
  const data = parseData(row.extracted_data)
  let lines: B2cPnlLine[] = Array.isArray(data.lines) ? (data.lines as B2cPnlLine[]) : []

  // B2cSalePolicy::record()
  if (policy.all) {
    amount = round(costTotal)
    profitLoss = 0
    data.margin = 0
    lines = lines.map(atCost)
  } else if (policy.flights) {
    let suppressed = 0
    if (lines.length) {
      const restated = lines.map((l) => {
        if (!isFlightLine(l)) return l
        suppressed += l.profit !== undefined && l.profit !== null ? num(l.profit) : num(l.sale) - num(l.cost)
        return atCost(l)
      })
      if (suppressed !== 0) {
        lines = restated
        amount = round(amount - suppressed)
        profitLoss = round(profitLoss - suppressed)
        data.margin = amount !== 0 ? round((profitLoss / amount) * 100) : 0
      }
    } else if (isFlightOnly(row.category)) {
      suppressed = amount - costTotal
      amount = round(amount - suppressed)
      profitLoss = round(profitLoss - suppressed)
    }
  }

  // atCostUnits()
  if (policy.all || policy.flights) {
    lines = lines.map((l) => {
      const { exact: _drop, ...rest } = l
      void _drop
      const out: B2cPnlLine = { ...rest }
      const restated = policy.all || l.category === FLIGHT_CATEGORY
      const units = l.detail?.units
      if (restated && units?.cost) {
        out.detail = { ...l.detail, units: { ...units, sell: units.cost } }
      }
      return out
    })
  }

  const currency = row.currency || 'USD'
  const customer = isObj(data.customer) ? (data.customer.name as string | null) ?? null : null

  const d: B2cPnlDetail = {
    id: row.id,
    order_id: parseInt(row.control_number, 10),
    live_order_id: Number(data.checkout_id) || parseInt(row.control_number, 10),
    invoice_no: row.is_number,
    customer,
    category: row.category,
    currency: row.currency,
    order_date: fmtDate(row.date) || String(data.checkout_date ?? ''),
    service_date: (data.service_date as string | null) ?? null,
    sale: amount,
    cost: costTotal,
    profit: profitLoss,
    margin: num(data.margin),
    refund: num(data.refund),
    delivery: num(data.delivery),
    discount: num(data.discount),
    adjust: !policy.all && isObj(data.adjust) ? (data.adjust as B2cPnlAdjust) : null,
    pax: Number(row.total_pax ?? 0),
    charged: isObj(data.charged) ? data.charged : null,
    is_cancelled: !!Number(row.is_cancelled ?? 0),
    synced_at: fmtStamp(row.last_updated_at),
    lines,
    detail_version: Number(data.detail_version ?? 1) || 1,
    header: isObj(data.header) ? (data.header as B2cPnlDetail['header']) : null,
    rates: orderRates(data, currency),
    contact: isObj(data.contact) ? data.contact : null,
    live: false,
  }

  return serviceChargesAtCost(d)
}

/** B2cReportService::serviceChargesAtCost() — older rows booked service charges as profit. */
function serviceChargesAtCost(d: B2cPnlDetail): B2cPnlDetail {
  const a = d.adjust
  if (!a || Object.prototype.hasOwnProperty.call(a, 'cost')) return d
  const svc = num(a.charges)
  d.adjust = { ...a, cost: svc, charged: { ...(a.charged ?? {}), cost: num(a.charged?.charges) } }
  if (Math.abs(svc) >= 0.000001) {
    d.cost = round(d.cost + svc)
    d.profit = round(d.profit - svc)
    d.margin = d.sale !== 0 ? round((d.profit / d.sale) * 100) : 0
  }
  return d
}

/** B2cReportService::orderRates() + B2cOrderRate::all() */
function orderRates(data: Record<string, unknown>, currency: string): B2cPnlDetail['rates'] {
  const rates = isObj(data.rates) ? data.rates : {}
  const header = isObj(data.header) ? data.header : {}
  const charged = isObj(data.charged) ? data.charged : {}
  const dataCurrency = (data.currency as string | undefined) ?? currency
  const report = String((rates.report as string) || dataCurrency || 'USD').toUpperCase()

  const of = (codeIn: string): number | null => {
    const code = codeIn.trim().toUpperCase()
    if (!code) return null
    if (code === report) return 1
    const order = isObj(rates.order) ? rates.order : {}
    const r = num(order[code])
    if (r > 0) return r
    if (String(charged.currency ?? '').toUpperCase() !== code) return null
    if (String(charged.report_currency ?? report).toUpperCase() !== report) return null
    const snap = num(charged.snapshot_rate)
    if (snap > 0) return snap
    return charged.basis === 'order-time' && num(charged.rate) > 0 ? num(charged.rate) : null
  }

  const out: Record<string, number> = { [report]: 1 }
  for (const code of Object.keys(isObj(rates.order) ? rates.order : {})) {
    const r = of(code)
    if (r !== null) out[code.toUpperCase()] = r
  }
  const chargedCode = String(charged.currency ?? '').toUpperCase()
  if (chargedCode && !(chargedCode in out)) {
    const r = of(chargedCode)
    if (r !== null) out[chargedCode] = r
  }

  return {
    report,
    basis: 'order-time',
    paid: ((rates.paid as string) || (header.currency as string) || (charged.currency as string)) || null,
    order: out,
  }
}

const SECTION_ORDER = ['Lifestyle', 'Hotels', 'Transport', 'Essentials', 'Education', 'Flights']

/** Port of B2cReportService::statement() — the modal's totals in any currency. */
export function statement(d: B2cPnlDetail, codeIn: string, rate: number, label: string | null = null): B2cStatement {
  const code = codeIn.toUpperCase()
  const sections: Record<string, B2cStatementRow[]> = {}
  const t = { items: 0, sale: 0, cost: 0, profit: 0, refund: 0, discount: 0, tax: 0 }

  d.lines.forEach((l, i) => {
    const det = l.detail ?? {}
    const cat = l.category ?? 'Other'
    const key = cat === 'Essential' || cat === 'Non Essential' ? 'Essentials' : cat
    const ex = l.exact ?? {}
    const pick = (k: 'sale' | 'cost' | 'profit' | 'discount' | 'refund') => num(ex[k] ?? l[k] ?? 0)

    // PHP `$l + [...]`: the line's own keys win.
    const row = {
      n: i + 1,
      ex: det.ex_product !== undefined && det.ex_product !== null ? num(det.ex_product) * rate : null,
      sale_x: pick('sale') * rate,
      cost_x: pick('cost') * rate,
      profit_x: pick('profit') * rate,
      discount_x: pick('discount') * rate,
      tax_x: num(det.tax) * rate,
      ...l,
    } as B2cStatementRow

    ;(sections[key] ??= []).push(row)
    t.items++
    t.sale += row.sale_x
    t.cost += row.cost_x
    t.profit += row.profit_x
    t.discount += row.discount_x
    t.tax += row.tax_x
    t.refund += pick('refund') * rate
  })

  const a = d.adjust && Object.keys(d.adjust).length ? d.adjust : null
  const linesSale = t.sale
  const lineDiscount = t.discount
  const charges = num(a?.charges) * rate
  const headerDiscount = num(a?.discount) * rate
  const adjustTarget = (adj: B2cPnlAdjust, lsale: number) => {
    const net = num(adj.charged?.net)
    const r = num(adj.rate)
    return net > 0 && r > 0 ? net / r : lsale + num(adj.total)
  }
  const target = a ? adjustTarget(a, linesSale / (rate || 1)) * rate : t.sale
  const rounding = a ? target - linesSale - charges + headerDiscount : 0
  const linesCost = t.cost
  const serviceCost = charges
  t.cost += serviceCost
  t.profit += target - t.sale - serviceCost
  t.sale = target
  t.discount += headerDiscount

  const ordered: Record<string, B2cStatementRow[]> = {}
  const rank = (k: string) => (SECTION_ORDER.indexOf(k) === -1 ? 99 : SECTION_ORDER.indexOf(k))
  for (const k of Object.keys(sections).sort((x, y) => rank(x) - rank(y))) ordered[k] = sections[k]

  return {
    code,
    rate,
    label,
    sections: ordered,
    totals: {
      ...t,
      lines_sale: linesSale,
      line_discount: lineDiscount,
      charges,
      header_discount: headerDiscount,
      rounding,
      lines_cost: linesCost,
      service_cost: serviceCost,
      delivery: num(d.delivery) * rate,
      margin_pct: t.sale !== 0 ? (t.profit / t.sale) * 100 : 0,
    },
  }
}
