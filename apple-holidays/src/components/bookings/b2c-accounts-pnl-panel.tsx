'use client'

/**
 * Aahaas B2C P&L — the Accounts system's figures for a store booking, the same
 * ones its "B2C PNL" modal shows (sale = what the customer was charged with
 * the order discount and service charges in, transport included, service
 * charges at cost, every amount at the order-time rate).
 *
 * `variant="summary"` replaces the booking page's P&L Summary card for B2C
 * bookings (OPS's own import-time P&L leaves transport and the header
 * discount out); `variant="full"` replaces the Detailed P&L sheet, which is
 * matched on IS number and never exists for a store order.
 *
 * Read-only: GET /api/bookings/[ref]/b2c-pnl.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Loader2, RefreshCw, TrendingUp, ChevronRight, ChevronDown, ExternalLink, Table2, AlertTriangle,
  Download, FileSpreadsheet, FileText,
} from 'lucide-react'
import { toast } from 'sonner'
import { Card, CardHeader, CardBody } from '@/components/ui/card'
import Button from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { TransportCostLines } from '@/components/bookings/transport-journey'
import type { TransportJourney } from '@/lib/transport-cost'
import type { B2cAccountsPnl, B2cStatement, B2cStatementRow } from '@/lib/b2c-accounts-pnl'
import { downloadB2cPnlExcel, downloadB2cPnlPdf, fmt, fmtRate, rowText } from '@/lib/b2c-pnl-export'

type Payload =
  | { b2c: false }
  | { b2c: true; available: false; orderId: number; message: string; accountsUrl: string }
  | ({ b2c: true; available: true; orderId: number; liveOrderId: number; pricedOrderId?: number; accountsUrl: string; transportJourneys?: TransportJourney[] } & B2cAccountsPnl)

type OkPayload = Extract<Payload, { available: true }>

/** The order version the Accounts figures were priced from (older servers: assume the booking's own). */
function pricedFrom(ok: OkPayload): number {
  return ok.pricedOrderId ?? ok.detail.live_order_id ?? ok.liveOrderId
}

/**
 * Accounts still holds an older version than the booking is on (AHS-16968:
 * amended into #16969 at 10:29, P&L stayed on #16968 until the next sweep).
 */
function StaleNotice({ ok, compact }: { ok: OkPayload; compact?: boolean }) {
  const priced = pricedFrom(ok)
  if (!(priced < ok.liveOrderId)) return null
  const text = `These figures are from order #${priced}, before the amendment. This booking is now order #${ok.liveOrderId} — Accounts has not re-priced it yet (usually within 15 minutes). Press Refresh to check again.`
  return compact ? (
    <p className="mt-3 text-[11px] text-red-700 flex items-center gap-1 justify-center">
      <AlertTriangle className="w-3 h-3" /> Out of date: from order #{priced}, booking is now #{ok.liveOrderId}.
    </p>
  ) : (
    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {text}
    </div>
  )
}

// One request per booking per page, shared by the summary and the full panel.
const inflight = new Map<string, { at: number; promise: Promise<Payload> }>()
const SHARE_MS = 30_000

function fetchPnl(ref: string, fresh = false): Promise<Payload> {
  const hit = inflight.get(ref)
  if (!fresh && hit && Date.now() - hit.at < SHARE_MS) return hit.promise
  const promise = fetch(`/api/bookings/${encodeURIComponent(ref)}/b2c-pnl${fresh ? '?fresh=1' : ''}`)
    .then(async (res) => {
      const json = await res.json().catch(() => ({}))
      if (!json.success) throw new Error(json.error || `Could not load the B2C P&L (HTTP ${res.status})`)
      return json.data as Payload
    })
  inflight.set(ref, { at: Date.now(), promise })
  promise.catch(() => inflight.delete(ref))
  return promise
}

export function useB2cAccountsPnl(ref: string, enabled = true) {
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(enabled)

  const load = useCallback(async (fresh = false) => {
    setLoading(true)
    setError(null)
    try {
      setData(await fetchPnl(ref, fresh))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the B2C P&L')
    } finally {
      setLoading(false)
    }
  }, [ref])

  useEffect(() => { if (enabled) load() }, [enabled, load])

  return { data, error, loading, reload: () => load(true) }
}

const sym = (code: string) => (code === 'USD' ? '$' : code === 'LKR' ? 'Rs ' : `${code} `)
const money = (n: number | null | undefined, code: string) => `${sym(code)}${fmt(n)}`

interface Props {
  bookingRef: string
  variant: 'summary' | 'full'
}

export default function B2cAccountsPnlPanel({ bookingRef, variant }: Props) {
  const { data, error, loading, reload } = useB2cAccountsPnl(bookingRef)

  if (data && !data.b2c) return null

  return variant === 'summary'
    ? <SummaryCard bookingRef={bookingRef} data={data} error={error} loading={loading} />
    : <FullCard data={data} error={error} loading={loading} reload={reload} />
}

// ─── Summary (replaces "P&L Summary" for B2C) ────────────────────────────────

function SummaryCard({ bookingRef, data, error, loading }: {
  bookingRef: string; data: Payload | null; error: string | null; loading: boolean
}) {
  const ok = data && data.b2c && data.available ? data : null
  const report = ok?.detail.rates.report ?? 'USD'
  const paid = ok?.detail.rates.paid?.toUpperCase() ?? null
  const base = ok?.statements[report]
  const paidSt = paid && paid !== report ? ok?.statements[paid] : undefined

  return (
    <Card>
      <CardHeader
        action={
          <Link href={`/dashboard/bookings/${bookingRef}/pnl`} className="text-xs text-brand-600 hover:underline flex items-center gap-1">
            Full P&L <ChevronRight className="w-3 h-3" />
          </Link>
        }
      >
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 flex-wrap">
          <TrendingUp className="w-4 h-4 text-slate-400" /> P&L Summary
          <span className="text-[11px] font-normal text-slate-500">Accounts · Aahaas B2C P&amp;L</span>
          {ok && <Badge color="blue">AHS-{ok.orderId}</Badge>}
        </h3>
      </CardHeader>
      <CardBody>
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Reading the Accounts B2C P&amp;L…
          </div>
        ) : error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : data && data.b2c && !data.available ? (
          <p className="text-sm text-slate-600">{data.message}</p>
        ) : ok && base ? (
          <>
            <div className="grid grid-cols-3 gap-6 text-center">
              <SummaryFigure label="Revenue" value={base.totals.sale} code={report} sub={paidSt ? money(paidSt.totals.sale, paidSt.code) : null} />
              <SummaryFigure label="Cost" value={base.totals.cost} code={report} sub={paidSt ? money(paidSt.totals.cost, paidSt.code) : null} />
              <SummaryFigure
                label="Profit"
                value={base.totals.profit}
                code={report}
                tone={base.totals.profit >= 0 ? 'text-green-600' : 'text-red-600'}
                sub={`${paidSt ? `${money(paidSt.totals.profit, paidSt.code)} · ` : ''}${fmt(base.totals.margin_pct)}% margin`}
              />
            </div>
            <StaleNotice ok={ok} compact />
            {ok.notice && (
              <p className="mt-3 text-[11px] text-amber-700 flex items-center gap-1 justify-center">
                <AlertTriangle className="w-3 h-3" /> {ok.notice}
              </p>
            )}
          </>
        ) : null}
      </CardBody>
    </Card>
  )
}

function SummaryFigure({ label, value, code, sub, tone }: {
  label: string; value: number; code: string; sub: string | null; tone?: string
}) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`text-xl font-bold mt-1 ${tone ?? 'text-slate-900'}`}>{money(value, code)}</p>
      {sub && <p className="text-[11px] text-slate-500 mt-0.5">{sub}</p>}
    </div>
  )
}

// ─── Full statement (replaces the Detailed P&L sheet for B2C) ────────────────

function FullCard({ data, error, loading, reload }: {
  data: Payload | null; error: string | null; loading: boolean; reload: () => void
}) {
  const ok = data && data.b2c && data.available ? data : null
  const codes = useMemo(() => (ok ? Object.keys(ok.statements) : []), [ok])
  const defaultCode = ok
    ? (ok.detail.rates.paid && ok.statements[ok.detail.rates.paid.toUpperCase()] ? ok.detail.rates.paid.toUpperCase() : ok.detail.rates.report)
    : null
  const [code, setCode] = useState<string | null>(null)
  const active = code && ok?.statements[code] ? code : defaultCode
  const st = active && ok ? ok.statements[active] : undefined

  return (
    <Card>
      <CardHeader
        action={
          <div className="flex items-center gap-2">
            {ok && (
              <a href={ok.accountsUrl} target="_blank" rel="noopener noreferrer"
                className="text-xs text-brand-600 hover:underline flex items-center gap-1">
                Open in Accounts <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {ok && active && <DownloadMenu ok={ok} code={active} disabled={loading} />}
            <Button variant="ghost" size="sm" onClick={reload} disabled={loading}>
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Refresh
            </Button>
          </div>
        }
      >
        <div className="flex items-center gap-2 flex-wrap">
          <Table2 className="w-4 h-4 text-indigo-600" />
          <h3 className="font-semibold text-slate-900">Detailed P&amp;L</h3>
          <span className="text-xs text-slate-500">Accounts · Aahaas B2C P&amp;L</span>
          {ok && <Badge color="blue">AHS-{ok.orderId}{pricedFrom(ok) !== ok.orderId ? ` · order #${pricedFrom(ok)}` : ''}</Badge>}
          {ok?.detail.is_cancelled && <Badge color="red">Cancelled</Badge>}
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Reading the Accounts B2C P&amp;L…
          </div>
        ) : error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
        ) : data && data.b2c && !data.available ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            {data.message}{' '}
            <a href={data.accountsUrl} target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline">Open B2C PNL in Accounts</a>
          </div>
        ) : ok && st ? (
          <>
            {/* Statement currency */}
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Statement in</span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                {codes.map((c) => (
                  <button
                    key={c}
                    onClick={() => setCode(c)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${c === active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    {c}
                    <span className="ml-1 text-[9px] font-normal opacity-70">
                      {c === ok.detail.rates.report ? 'BASE' : c === ok.detail.rates.paid?.toUpperCase() ? 'PAID' : ''}
                    </span>
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-600">
                1 {ok.detail.rates.report} = <strong>{fmtRate(st.rate)}</strong> {st.code}
                {st.label ? <span className="text-slate-400"> · {st.label}</span> : null}
              </span>
            </div>

            {/* Figures */}
            <Kpis ok={ok} st={st} />

            <StaleNotice ok={ok} />

            {ok.notice && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5" /> {ok.notice}
              </div>
            )}

            {/* Lines by category */}
            {Object.entries(st.sections).map(([section, rows]) => (
              <Section key={section} name={section} rows={rows} code={st.code} journeys={ok.transportJourneys} />
            ))}

            <Totals st={st} />

            <p className="text-[11px] text-slate-400">
              Figures from the Accounts B2C P&amp;L{ok.detail.synced_at ? `, stored ${ok.detail.synced_at}` : ''}
              {ok.detail.invoice_no ? ` · ${ok.detail.invoice_no}` : ''} · order-time rate only
              {ok.source === 'accounts-db' ? ' · read from the Accounts database' : ''}.
            </p>
          </>
        ) : null}
      </CardBody>
    </Card>
  )
}

/** The statement as shown, in the currency picked, as a PDF or an Excel file. */
function DownloadMenu({ ok, code, disabled }: { ok: OkPayload; code: string; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const run = async (kind: 'PDF' | 'Excel') => {
    setOpen(false)
    setBusy(true)
    try {
      const x = { pnl: ok, code, orderId: ok.orderId, pricedOrderId: pricedFrom(ok), liveOrderId: ok.liveOrderId }
      await (kind === 'PDF' ? downloadB2cPnlPdf(x) : downloadB2cPnlExcel(x))
      toast.success(`P&L ${kind} downloaded`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `P&L ${kind} failed`)
    } finally {
      setBusy(false)
    }
  }

  const item = 'flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50'
  return (
    <div className="relative" ref={box}>
      <Button variant="secondary" size="sm" onClick={() => setOpen((o) => !o)} disabled={disabled || busy} aria-haspopup="menu" aria-expanded={open}>
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
        Download P&amp;L
        <ChevronDown className="w-3 h-3 -mr-0.5" />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-52 rounded-xl border border-slate-200 bg-white shadow-lg py-1">
          <button role="menuitem" onClick={() => run('PDF')} className={item}>
            <FileText className="w-3.5 h-3.5 text-rose-600" /> PDF
            <span className="ml-auto text-[10px] font-normal text-slate-500">in {code}</span>
          </button>
          <button role="menuitem" onClick={() => run('Excel')} className={item}>
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Excel (.xlsx)
            <span className="ml-auto text-[10px] font-normal text-slate-500">all currencies</span>
          </button>
        </div>
      )}
    </div>
  )
}

function Kpis({ ok, st }: { ok: B2cAccountsPnl; st: B2cStatement }) {
  const t = st.totals
  const c = st.code
  const tiles: { label: string; value: string; sub: string; tone: string; text?: string }[] = [
    {
      label: `Sale · ${c}`,
      value: money(t.sale, c),
      sub: `lines ${fmt(t.lines_sale)}${t.charges ? ` + charges ${fmt(t.charges)}` : ''}${t.header_discount ? ` − disc. ${fmt(t.header_discount)}` : ''}`,
      tone: 'border-l-blue-500',
    },
    {
      label: `Cost · ${c}`,
      value: money(t.cost, c),
      sub: `lines ${fmt(t.lines_cost)}${t.service_cost ? ` + service charges ${fmt(t.service_cost)}` : ''}`,
      tone: 'border-l-orange-500',
    },
    {
      label: `Profit · ${c}`,
      value: money(t.profit, c),
      sub: `${fmt(t.margin_pct)}% margin${c !== ok.detail.rates.report ? ` · ${ok.detail.rates.report} ${fmt(ok.statements[ok.detail.rates.report]?.totals.profit)}` : ''}`,
      tone: 'border-l-amber-500',
      text: t.profit >= 0 ? 'text-green-600' : 'text-red-600',
    },
    {
      label: 'Discount given',
      value: money(t.discount, c),
      sub: `order header ${fmt(t.header_discount)} · lines ${fmt(t.line_discount)}`,
      tone: 'border-l-teal-500',
    },
    {
      label: 'Refund · Delivery',
      value: money(t.refund, c),
      sub: `delivery ${money(t.delivery, c)}`,
      tone: 'border-l-slate-400',
    },
    {
      label: 'Rate',
      value: fmtRate(st.rate),
      sub: `1 ${ok.detail.rates.report} · ${st.label ?? 'Order-time'}`,
      tone: 'border-l-violet-500',
    },
  ]
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      {tiles.map((k) => (
        <div key={k.label} className={`rounded-lg border border-slate-200 border-l-4 ${k.tone} bg-white px-3 py-2.5`}>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{k.label}</p>
          <p className={`text-lg font-bold mt-0.5 ${k.text ?? 'text-slate-900'}`}>{k.value}</p>
          <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">{k.sub}</p>
        </div>
      ))}
    </div>
  )
}

/** The store trip behind a Transport line, matched on its own booking id, never by position. */
function journeyOf(r: B2cStatementRow, journeys: TransportJourney[] | undefined): TransportJourney | null {
  const tr = r.detail?.transport
  if (!tr) return null
  const id = Number(tr.booking_id ?? r.detail?.product_id)
  return journeys?.find((j) => j.bookingId === id) ?? null
}

function Section({ name, rows, code, journeys }: { name: string; rows: B2cStatementRow[]; code: string; journeys?: TransportJourney[] }) {
  const sale = rows.reduce((s, r) => s + r.sale_x, 0)
  const cost = rows.reduce((s, r) => s + r.cost_x, 0)
  const profit = rows.reduce((s, r) => s + r.profit_x, 0)
  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800 px-4 py-2 text-white">
        <span className="text-xs font-bold uppercase tracking-wide">
          {name} <span className="ml-1 rounded-full bg-white/15 px-1.5 text-[10px]">{rows.length}</span>
        </span>
        <span className="text-[11px] text-slate-200">
          in {code} · Sale <strong>{fmt(sale)}</strong> · Cost <strong>{fmt(cost)}</strong> · Profit{' '}
          <strong className={profit >= 0 ? 'text-emerald-300' : 'text-red-300'}>{fmt(profit)}</strong>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left">#</th>
              <th className="px-3 py-2 text-left">Product</th>
              <th className="px-3 py-2 text-left">Service date</th>
              <th className="px-3 py-2 text-left">Ccy</th>
              <th className="px-3 py-2 text-right">Selling (unit)</th>
              <th className="px-3 py-2 text-right">Cost (unit)</th>
              <th className="px-3 py-2 text-right">Qty A / C</th>
              <th className="px-3 py-2 text-right">Discount</th>
              <th className="px-3 py-2 text-right">Ex. rate</th>
              <th className="px-3 py-2 text-right">Sale total</th>
              <th className="px-3 py-2 text-right">Cost total</th>
              <th className="px-3 py-2 text-right">Line profit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const w = rowText(r)
              const trip = journeyOf(r, journeys)
              return (
                <Fragment key={`${r.n}-${r.line_id ?? ''}`}>
                <tr className="align-top">
                  <td className="px-3 py-2 text-slate-400">{r.n}</td>
                  <td className="px-3 py-2">
                    <p className="font-medium text-slate-800">{w.product}</p>
                    {w.meta && <p className="text-[10px] text-slate-500">{w.meta}</p>}
                    {w.transport && <p className="text-[10px] text-slate-500">{w.transport}</p>}
                    {w.location && <p className="text-[10px] text-slate-400">{w.location}</p>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-700">
                    {w.date}
                    {w.slot && <p className="text-[10px] text-slate-400">{w.slot}</p>}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{w.currency}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap text-slate-700">{w.sell}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap text-slate-700">{w.cost}</td>
                  <td className="px-3 py-2 text-right text-slate-700">
                    {w.qty}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-700">{fmt(r.discount_x)}</td>
                  <td className="px-3 py-2 text-right font-mono text-[11px] text-slate-500">{fmtRate(r.ex)}</td>
                  <td className="px-3 py-2 text-right font-semibold text-slate-900">{fmt(r.sale_x)}</td>
                  <td className="px-3 py-2 text-right text-slate-700">{fmt(r.cost_x)}</td>
                  <td className={`px-3 py-2 text-right font-semibold ${r.profit_x >= 0 ? 'text-green-700' : 'text-red-600'}`}>{fmt(r.profit_x)}</td>
                </tr>
                {trip?.costs && (
                  <tr>
                    <td colSpan={12} className="p-0">
                      <TransportCostLines journey={trip} code={code} cost={r.cost_x} sale={r.sale_x} profit={r.profit_x} />
                    </td>
                  </tr>
                )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Totals({ st }: { st: B2cStatement }) {
  const t = st.totals
  const c = st.code
  const hasAdjust = Math.abs(t.charges) > 0.004 || Math.abs(t.header_discount) > 0.004 || Math.abs(t.rounding) > 0.004
  const Row = ({ label, value, strong, tone }: { label: string; value: number; strong?: boolean; tone?: string }) => (
    <div className={`flex justify-between gap-6 px-4 py-1.5 ${strong ? 'font-bold border-t border-slate-200' : ''}`}>
      <span className="text-slate-600">{label}</span>
      <span className={tone ?? 'text-slate-900'}>{money(value, c)}</span>
    </div>
  )
  return (
    <div className="grid md:grid-cols-2 gap-4 text-xs">
      <div className="rounded-xl border border-slate-200 py-1">
        <p className="px-4 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Sale</p>
        <Row label={`Lines (${t.items})`} value={t.lines_sale} />
        {hasAdjust && (
          <>
            <Row label="+ Service charges" value={t.charges} />
            <Row label="− Order discount" value={-t.header_discount || 0} />
            {Math.abs(t.rounding) > 0.004 && <Row label="± Rounding (to charged total)" value={t.rounding} />}
          </>
        )}
        <Row label="Sale (what the customer was charged)" value={t.sale} strong />
      </div>
      <div className="rounded-xl border border-slate-200 py-1">
        <p className="px-4 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Cost &amp; profit</p>
        <Row label="Lines cost" value={t.lines_cost} />
        {Math.abs(t.service_cost) > 0.004 && <Row label="+ Service charges (paid to supplier)" value={t.service_cost} />}
        <Row label="Cost" value={t.cost} strong />
        <Row label={`Profit (${fmt(t.margin_pct)}%)`} value={t.profit} strong tone={t.profit >= 0 ? 'text-green-600' : 'text-red-600'} />
      </div>
    </div>
  )
}
