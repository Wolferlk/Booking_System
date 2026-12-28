/**
 * The Aahaas B2C Detailed P&L as a file: PDF (A4 landscape) and Excel.
 *
 * Both are built from the same statement the panel shows
 * (`b2c-accounts-pnl-panel.tsx`), through one row reader, so a download can
 * never say something the screen does not. Browser only for the two
 * `download…` functions; the builders are pure.
 */
import type ExcelJS from 'exceljs'
import type { B2cAccountsPnl, B2cStatement, B2cStatementRow } from './b2c-accounts-pnl'

export const fmt = (n: number | null | undefined, dp = 2) =>
  Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
export const fmtRate = (n: number | null | undefined) =>
  n == null ? '—' : Number(n).toFixed(Math.abs(n - Math.round(n)) < 1e-9 ? 4 : 6)

/** "A 10.00 · C 5.00", or the plain total when the line has no per-person split. */
export function units(u: Record<string, number | null> | undefined): string {
  if (!u) return '—'
  const parts: string[] = []
  if (u.adult != null && u.adult !== 0) parts.push(`A ${fmt(u.adult)}`)
  if (u.child != null && u.child !== 0) parts.push(`C ${fmt(u.child)}`)
  if (u.package != null && u.package !== 0) parts.push(`P ${fmt(u.package)}`)
  if (!parts.length && u.total != null) parts.push(fmt(u.total))
  return parts.join(' · ') || '—'
}

/** The words of one line, as the screen and both files print them. */
export function rowText(r: B2cStatementRow) {
  const d = r.detail ?? {}
  const tr = d.transport
  return {
    product: r.product ?? '—',
    meta: [d.product_id ? `ID ${d.product_id}` : null, d.sku, r.supplier].filter(Boolean).join(' · '),
    transport: tr
      ? [tr.vehicle, tr.class, tr.basis, tr.km_chargeable ? `${fmt(tr.km_chargeable)} km charged` : null].filter(Boolean).join(' · ')
      : '',
    location: d.location ?? '',
    date: tr?.start ? `${String(tr.start).slice(0, 10)} → ${String(tr.end ?? '').slice(0, 10)}` : (r.service_date ?? '—'),
    slot: d.time_slot ?? '',
    currency: d.product_currency ?? r.currency ?? '—',
    sell: units(d.units?.sell),
    cost: units(d.units?.cost),
    qty: tr ? `${tr.vehicles ?? 1} veh.` : `${d.adults ?? r.pax ?? '—'} / ${d.children ?? 0}`,
  }
}

export interface B2cPnlExport {
  pnl: B2cAccountsPnl
  /** The statement currency on screen: the PDF's only one, Excel's first tab. */
  code: string
  /** The booking's original order: AHS-<orderId>. */
  orderId: number
  /** The order version the figures were priced from. */
  pricedOrderId: number
  /** The order the booking is on now; higher than `pricedOrderId` = out of date. */
  liveOrderId: number
}

const HEADS = [
  '#', 'Product', 'Service date', 'Ccy', 'Selling (unit)', 'Cost (unit)', 'Qty A / C',
  'Discount', 'Ex. rate', 'Sale total', 'Cost total', 'Line profit',
]

const sum = (rows: B2cStatementRow[], k: 'discount_x' | 'sale_x' | 'cost_x' | 'profit_x') => rows.reduce((s, r) => s + r[k], 0)
const big = (n: number) => Math.abs(n) > 0.004

const safe = (s: string) => s.replace(/[^\w.-]+/g, '-')
export const exportName = (x: B2cPnlExport, ext: string) =>
  safe(`PNL-AHS-${x.orderId}${x.pricedOrderId !== x.orderId ? `-order-${x.pricedOrderId}` : ''}${ext === 'pdf' ? `-${x.code}` : ''}.${ext}`)

/** Heading facts, notes and total lines shared by both files. */
function parts(x: B2cPnlExport, st: B2cStatement) {
  const d = x.pnl.detail
  const t = st.totals
  const facts: [string, string][] = [
    ['Invoice', d.invoice_no || `AHS-${x.orderId}`],
    ['Store order', `#${x.pricedOrderId}`],
    ['Customer', d.customer || '—'],
    ['Order date', d.order_date || '—'],
    ['Travel date', d.service_date || '—'],
    ['Rate', `1 ${d.rates.report} = ${fmtRate(st.rate)} ${st.code} (${st.label ?? 'Order-time'})`],
  ]
  const notes: string[] = []
  if (d.is_cancelled) notes.push('This order is cancelled.')
  if (x.pricedOrderId < x.liveOrderId) {
    notes.push(`Out of date: these figures are from order #${x.pricedOrderId}, before the amendment. The booking is now order #${x.liveOrderId}.`)
  }
  if (x.pnl.notice) notes.push(x.pnl.notice)

  const adjust = big(t.charges) || big(t.header_discount) || big(t.rounding)
  const sale: [string, number, boolean][] = [
    [`Lines (${t.items})`, t.lines_sale, false],
    ...(adjust ? [
      ['+ Service charges', t.charges, false],
      ['− Order discount', -t.header_discount || 0, false],
      ...(big(t.rounding) ? [['± Rounding (to charged total)', t.rounding, false]] : []),
    ] as [string, number, boolean][] : []),
    ['Sale (what the customer was charged)', t.sale, true],
  ]
  const cost: [string, number, boolean][] = [
    ['Lines cost', t.lines_cost, false],
    ...(big(t.service_cost) ? [['+ Service charges (paid to supplier)', t.service_cost, false]] as [string, number, boolean][] : []),
    ['Cost', t.cost, true],
    [`Profit (${fmt(t.margin_pct)}%)`, t.profit, true],
  ]
  const other: [string, number][] = [['Discount given', t.discount], ['Refund', t.refund], ['Delivery', t.delivery]]
  const source = `Figures from the Accounts B2C P&L${d.synced_at ? `, stored ${d.synced_at}` : ''} · order-time rate only`
  return { facts, notes, sale, cost, other, source }
}

// ─── PDF ─────────────────────────────────────────────────────────────────────

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/**
 * One table for every category, so the PDF maker repeats its header on each
 * page and never leaves a category heading (`band`) alone at the foot of one.
 *
 * Two quirks of that maker shape the CSS. It resets the font size set on a
 * `table`, so sizes sit on the cells: on the table, rows drew taller than they
 * were measured and pages cut through them. And it draws text a little low, so
 * boxes carry more padding below than above.
 */
export function b2cPnlHtml(x: B2cPnlExport, printedAt = new Date()): string {
  const st = x.pnl.statements[x.code]
  const { facts, notes, sale, cost, other, source } = parts(x, st)
  const t = st.totals
  const c = st.code
  const tone = (n: number) => (n >= 0 ? 'pos' : 'neg')
  const tiles: [string, number, string][] = [['Sale', t.sale, ''], ['Cost', t.cost, ''], ['Profit', t.profit, tone(t.profit)]]

  const body = Object.entries(st.sections).map(([name, rows]) => `
    <tr class="band"><td colspan="9">${esc(name)} (${rows.length})</td>
      <td class="r">${fmt(sum(rows, 'sale_x'))}</td><td class="r">${fmt(sum(rows, 'cost_x'))}</td><td class="r">${fmt(sum(rows, 'profit_x'))}</td></tr>
    ${rows.map((r) => {
      const w = rowText(r)
      const small = [w.meta, w.transport, w.location].filter(Boolean).map((s) => `<small>${esc(s)}</small>`).join('')
      return `<tr><td>${r.n}</td><td><b>${esc(w.product)}</b>${small}</td>
        <td>${esc(w.date)}${w.slot ? `<small>${esc(w.slot)}</small>` : ''}</td><td>${esc(w.currency)}</td>
        <td class="r">${esc(w.sell)}</td><td class="r">${esc(w.cost)}</td><td class="r">${esc(w.qty)}</td>
        <td class="r">${fmt(r.discount_x)}</td><td class="r">${fmtRate(r.ex)}</td>
        <td class="r"><b>${fmt(r.sale_x)}</b></td><td class="r">${fmt(r.cost_x)}</td><td class="r ${tone(r.profit_x)}">${fmt(r.profit_x)}</td></tr>`
    }).join('')}`).join('')

  const lines = (rows: [string, number, boolean][]) => rows.map(([l, v, strong]) =>
    `<div class="ln${strong ? ' st' : ''}"><span>${esc(l)}</span><span${l.startsWith('Profit') ? ` class="${tone(v)}"` : ''}>${c} ${fmt(v)}</span></div>`).join('')

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>P&amp;L AHS-${x.orderId}</title><style>
*{box-sizing:border-box}body{margin:0;font:11px/1.4 Arial,Helvetica,sans-serif;color:#0f172a;background:#fff}
.sheet{width:100%;padding:4px 28px 6px}
h1{font-size:19px;margin:0}.sub{color:#64748b;margin:2px 0 8px}
.facts{display:flex;flex-wrap:wrap;margin-bottom:10px}.facts div{width:33.33%;padding:2px 8px 2px 0}.facts span{color:#64748b;display:inline-block;width:78px}
.tiles{display:flex;margin-bottom:10px}.tiles div{flex:1;border:1px solid #e2e8f0;padding:3px 12px 11px;margin-right:10px}.tiles div:last-child{margin-right:0}
.tiles p{margin:0;color:#64748b;font-size:10px}.tiles b{font-size:17px}
.note{border:1px solid #fcd34d;background:#fffbeb;color:#92400e;padding:2px 10px 9px;margin-bottom:8px}
table{width:100%;border-collapse:collapse}
th{background:#f1f5f9;color:#475569;text-align:left;padding:2px 6px 9px;font-size:9px}
td{padding:1px 6px 8px;font-size:10px;border-bottom:1px solid #e2e8f0;vertical-align:top}
th.r,td.r{text-align:right;white-space:nowrap}small{display:block;color:#64748b;font-size:9px}
.band td{background:#1e293b;color:#fff;font-weight:bold}
.pos{color:#15803d}.neg{color:#dc2626}
.tot{display:flex;margin-top:10px}.tot>div{flex:1;border:1px solid #e2e8f0;padding:2px 12px 8px;margin-right:12px}.tot>div:last-child{margin-right:0}
.ln{display:flex;justify-content:space-between;padding:0 0 6px}.st{font-weight:bold;border-top:1px solid #e2e8f0}
.src{color:#64748b;font-size:9px;margin:6px 0 0;padding-bottom:6px}
</style></head><body><div class="sheet">
<h1>Detailed P&amp;L — AHS-${x.orderId}</h1>
<p class="sub">Aahaas B2C · all totals in ${esc(c)}</p>
<div class="facts">${facts.map(([k, v]) => `<div><span>${esc(k)}</span> <b>${esc(v)}</b></div>`).join('')}</div>
<div class="tiles">${tiles.map(([k, v, cl]) => `<div><p>${k}</p><b class="${cl}">${esc(c)} ${fmt(v)}</b></div>`).join('')}</div>
${notes.map((n) => `<div class="note">${esc(n)}</div>`).join('')}
<table><thead><tr>${HEADS.map((h, i) => `<th${i > 3 ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>
<div class="tot"><div>${lines(sale)}</div><div>${lines(cost)}</div><div>${lines(other.map(([l, v]) => [l, v, false]))}</div></div>
<p class="src">${esc(source)} · downloaded ${esc(printedAt.toLocaleString('en-GB'))}</p>
</div></body></html>`
}

export async function downloadB2cPnlPdf(x: B2cPnlExport): Promise<void> {
  const { htmlToPagedPdfDownload } = await import('./html-document-pdf')
  await htmlToPagedPdfDownload(b2cPnlHtml(x), exportName(x, 'pdf'), { landscape: true, footer: `P&L AHS-${x.orderId} · ${x.code}` })
}

// ─── Excel ───────────────────────────────────────────────────────────────────

/** One tab per statement currency, the one on screen first. Category totals are live sums. */
export async function b2cPnlWorkbook(x: B2cPnlExport): Promise<ExcelJS.Workbook> {
  const { newWorkbook, P, FONT, fill } = await import('./excel-kit')
  const wb = newWorkbook(`P&L AHS-${x.orderId}`)
  const codes = [x.code, ...Object.keys(x.pnl.statements).filter((c) => c !== x.code)]
  const MONEY = '#,##0.00;[Red]-#,##0.00'

  for (const code of codes) {
    const st = x.pnl.statements[code]
    const { facts, notes, sale, cost, other, source } = parts(x, st)
    const ws = wb.addWorksheet(`P&L ${code}`, {
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
      views: [{ showGridLines: false }],
    })
    ;[6, 46, 25, 8, 22, 22, 11, 13, 12, 16, 16, 16].forEach((w, i) => { ws.getColumn(i + 1).width = w })
    const font = (o: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> => ({ name: FONT, size: 11, color: { argb: P.ink }, ...o })

    ws.addRow([`Detailed P&L — AHS-${x.orderId}`]).font = font({ size: 16, bold: true })
    ws.addRow([`Aahaas B2C · all totals in ${code}`]).font = font({ color: { argb: P.muted } })
    ws.addRow([])
    for (const [k, v] of facts) {
      const r = ws.addRow([k, null, v])
      r.font = font({ bold: true })
      r.getCell(1).font = font({ color: { argb: P.muted } })
    }
    for (const n of notes) ws.addRow([n]).font = font({ color: { argb: P.warnInk } })
    ws.addRow([])

    const head = ws.addRow(HEADS)
    head.eachCell((c, i) => {
      c.font = font({ bold: true, color: { argb: P.white } })
      c.fill = fill(P.header)
      c.alignment = { horizontal: i > 4 ? 'right' : 'left' }
    })
    ws.pageSetup.printTitlesRow = `${head.number}:${head.number}`

    for (const [name, rows] of Object.entries(st.sections)) {
      const band = ws.addRow([`${name} (${rows.length})`])
      const from = band.number + 1
      const to = band.number + rows.length
      for (const [col, k] of [[8, 'discount_x'], [10, 'sale_x'], [11, 'cost_x'], [12, 'profit_x']] as const) {
        const L = 'ABCDEFGHIJKL'[col - 1]
        band.getCell(col).value = rows.length ? { formula: `SUM(${L}${from}:${L}${to})`, result: sum(rows, k) } : 0
      }
      for (let i = 1; i <= HEADS.length; i++) {
        const c = band.getCell(i)
        c.fill = fill(P.line)
        c.font = font({ bold: true })
        if (i > 4) c.numFmt = MONEY
      }
      for (const r of rows) {
        const w = rowText(r)
        const small = [w.meta, w.transport, w.location].filter(Boolean)
        const row = ws.addRow([
          r.n, [w.product, ...small].join('\n'), [w.date, w.slot].filter(Boolean).join('\n'), w.currency,
          unitCell(r.detail?.units?.sell), unitCell(r.detail?.units?.cost), w.qty,
          r.discount_x, r.ex, r.sale_x, r.cost_x, r.profit_x,
        ])
        row.height = 15 * Math.max(1 + small.length, w.slot ? 2 : 1)
        row.eachCell({ includeEmpty: true }, (c, i) => {
          c.font = font(i === 12 && r.profit_x >= 0 ? { color: { argb: P.green } } : {})
          c.alignment = { vertical: 'top', horizontal: i > 4 ? 'right' : 'left', wrapText: i <= 3 }
          c.border = { bottom: { style: 'thin', color: { argb: P.line } } }
          if (i === 9) c.numFmt = '0.000000'
          else if (i > 4) c.numFmt = MONEY
        })
      }
    }

    const block = (title: string, rows: [string, number, boolean][]) => {
      ws.addRow([])
      ws.addRow([title]).font = font({ bold: true, color: { argb: P.muted } })
      for (const [l, v, strong] of rows) {
        const r = ws.addRow([l])
        r.getCell(3).value = v
        r.getCell(3).numFmt = MONEY
        r.font = font({ bold: strong })
      }
    }
    block(`Sale (${code})`, sale)
    block(`Cost and profit (${code})`, cost)
    block(`Other (${code})`, other.map(([l, v]) => [l, v, false]))
    ws.addRow([])
    ws.addRow([source]).font = font({ size: 9, color: { argb: P.muted } })
  }
  return wb
}

/** A real number when the unit price is one figure; words only for an adult/child split. */
function unitCell(u: Record<string, number | null> | undefined): number | string {
  if (!u) return '—'
  const set = [u.adult, u.child, u.package].filter((n) => n != null && n !== 0)
  return set.length === 0 && u.total != null ? u.total : units(u)
}

export async function downloadB2cPnlExcel(x: B2cPnlExport): Promise<void> {
  const { downloadWorkbook } = await import('./excel-kit')
  await downloadWorkbook(await b2cPnlWorkbook(x), exportName(x, 'xlsx'))
}
