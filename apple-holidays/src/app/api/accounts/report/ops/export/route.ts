/**
 * GET /api/accounts/report/ops/export?format=xlsx|pdf — the Ops Board as a file.
 *
 * The web builds its Excel in the browser (lib/reports/ops-board-workbook.ts);
 * the phone app cannot, so this route builds the SAME workbook on the server
 * (excel-kit is isomorphic) and adds a compact PDF of the same rows (QA OD0064).
 *
 * Read-only: same roles, country lock and query parameters as
 * /api/accounts/report/ops, so the file always matches the board on screen.
 * `view` (onground | arrivals | departures) and the optional `refs` list narrow
 * the "Your View" tab / the PDF to what the app's chips were showing.
 * No money on it, same as the board.
 */
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import PDFDocument from 'pdfkit'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { resolveBookingOrigins } from '@/lib/booking-sales-source'
import { buildApiError } from '@/lib/utils'
import { canSeeAllCountries } from '@/lib/rbac'
import { collectOpsDay, type OpsDayBoard, type OpsDayRow } from '@/lib/reports/ops-day-data'
import { buildOpsBoardWorkbook } from '@/lib/reports/ops-board-workbook'
import { workbookBuffer } from '@/lib/excel-kit'
import type { OperationCountry } from '@/lib/country-detection'
import type { UserRole } from '@prisma/client'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

const ALLOWED: UserRole[] = ['AC_USER', 'GT_VN_USER', 'SUPER_ADMIN', 'ULTRA_SUPER_ADMIN']
const VIEW_LABEL: Record<string, string> = { onground: 'On ground', arrivals: 'Arrivals', departures: 'Departures' }

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session) return buildApiError('Unauthorized', 401)
  const role = session.user.role as UserRole
  if (!ALLOWED.includes(role)) return buildApiError('Forbidden', 403)

  const sp = req.nextUrl.searchParams
  const format = sp.get('format') === 'pdf' ? 'pdf' : 'xlsx'
  const userCountry = session.user.country as OperationCountry | undefined
  const country = canSeeAllCountries(role, userCountry ?? 'ALL') ? sp.get('country') : (userCountry ?? null)

  let board: OpsDayBoard
  try {
    board = await collectOpsDay({
      date: sp.get('date'), from: sp.get('from'), to: sp.get('to'), country, search: sp.get('search'),
      includeCancelled: sp.get('cancelled') !== 'exclude',
      includeTest: sp.get('test') !== 'exclude',
    })
  } catch (err) {
    console.error('[report/ops/export] failed', err)
    return buildApiError('Failed to build the operations board', 500)
  }

  const viewKey = sp.get('view') ?? 'onground'
  const refs = new Set((sp.get('refs') ?? '').split(',').map(s => s.trim()).filter(Boolean))
  const view = board.rows.filter(r =>
    (viewKey === 'arrivals' ? r.isArrival : viewKey === 'departures' ? r.isDeparture : true)
    && (!refs.size || refs.has(r.bookingRef)))
  const viewLabel = [VIEW_LABEL[viewKey] ?? 'On ground', sp.get('viewLabel')?.slice(0, 80)].filter(Boolean).join(' · ')
  const stem = `ops-board-${board.from}${board.from === board.to ? '' : `_to_${board.to}`}`

  if (format === 'xlsx') {
    // Booking source column — a slow store / quote database leaves it generic, never fails the file.
    const bookings = await prisma.booking.findMany({
      where: { bookingRef: { in: board.rows.map(r => r.bookingRef) } },
      select: { bookingRef: true, agent: true, cntlNumber: true, isNumber: true, createdAt: true },
    }).catch(() => [])
    const origins = await resolveBookingOrigins(bookings)
    const wb = buildOpsBoardWorkbook({ board, view, viewLabel, today: todayIn(board.timezone), origins })
    const buf = new Uint8Array(await workbookBuffer(wb))
    return new Response(buf, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${stem}.xlsx"`,
        'cache-control': 'no-store',
      },
    })
  }

  const pdf = await opsBoardPdf(board, view, viewLabel)
  return new Response(new Uint8Array(pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${stem}.pdf"`,
      'cache-control': 'no-store',
    },
  })
}

function todayIn(tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()) } catch { return new Date().toISOString().slice(0, 10) }
}

const WORD: Record<string, string> = { DONE: 'Done', PARTIAL: 'Part', PENDING: 'Open', NA: '–' }
// Same rule as the board (`reconfirmState`): the Reconfirmation desk's verdict
// (AI call / WhatsApp / email) is DONE on its own.
const recon = (r: OpsDayRow) => (r.hotelOnly || r.cancelled || r.cancelPending ? 'NA' : r.deskReconfirm ? 'DONE' : r.clientConfirmed && r.preTourCall ? 'DONE' : r.clientConfirmed || r.preTourCall ? 'PARTIAL' : 'PENDING')

/** A4 landscape table: summary on top, one line per file, the outstanding work last. */
function opsBoardPdf(board: OpsDayBoard, view: OpsDayRow[], viewLabel: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32, info: { Title: `Ops Board ${board.label}` } })
    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const s = board.summary
    const live = view.filter(r => !r.cancelled)
    const ready = live.filter(r => r.ready).length
    const pct = live.length ? Math.round((ready / live.length) * 100) : 0

    doc.font('Helvetica-Bold').fontSize(16).fillColor('#0f172a').text(`Operations Board — ${board.label}`)
    doc.font('Helvetica').fontSize(9).fillColor('#64748b')
      .text(`${viewLabel} · exported ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · times in ${board.timezone}`)
    doc.moveDown(0.5)
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a')
      .text(`On ground ${s.onGround} (${s.paxOnGround} pax)   ·   Arriving ${s.arrivals} (${s.paxArriving} pax)   ·   Departing ${s.departures} (${s.paxDeparting} pax)   ·   Ready ${ready} of ${live.length} (${pct}%)`)
    if (board.hidden.cancelled || board.hidden.test) {
      doc.font('Helvetica').fontSize(8).fillColor('#64748b').text(`Hidden by the board options: ${board.hidden.cancelled} cancelled, ${board.hidden.test} test`)
    }
    doc.moveDown(0.6)

    const cols = [
      { h: 'Ref', w: 62 }, { h: 'Guest', w: 120 }, { h: 'Pax', w: 26 }, { h: 'Day', w: 34 }, { h: 'Arrival - Departure', w: 92 },
      { h: 'Agent', w: 92 }, { h: 'Recon', w: 34 }, { h: 'Driver', w: 34 }, { h: 'Tickets', w: 36 }, { h: 'QC', w: 30 },
      { h: 'Ready', w: 34 }, { h: 'Still to do', w: 184 },
    ]
    const x0 = doc.page.margins.left
    const header = () => {
      let x = x0
      const y = doc.y
      doc.rect(x0, y - 2, cols.reduce((a, c) => a + c.w, 0), 14).fill('#f1f5f9')
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#334155')
      for (const c of cols) { doc.text(c.h, x + 2, y + 1, { width: c.w - 4, lineBreak: false }); x += c.w }
      doc.y = y + 15
    }
    header()
    const day = (d: string) => d.slice(5, 10).split('-').reverse().join('/')
    for (const r of view) {
      const cells = [
        r.bookingRef, r.leadPassenger ?? '', String(r.pax), `${r.dayNo}/${r.totalDays}`, `${day(r.arrivalDate)} - ${day(r.departureDate)}`,
        r.agent ?? '', WORD[recon(r)], WORD[r.driver.state], WORD[r.tickets.state], WORD[r.qc.state],
        r.cancelled ? 'Cxl' : r.ready ? 'Yes' : 'No',
        r.cancelled ? 'Cancelled' : r.hotelOnly ? 'Hotel only' : r.outstanding.join(', '),
      ]
      doc.font('Helvetica').fontSize(7.5)
      const h = Math.max(12, ...cells.map((t, i) => doc.heightOfString(t, { width: cols[i].w - 4 }))) + 3
      if (doc.y + h > doc.page.height - doc.page.margins.bottom) { doc.addPage(); header() }
      const y = doc.y
      let x = x0
      cells.forEach((t, i) => {
        doc.fillColor(r.cancelled ? '#94a3b8' : i === 10 ? (r.ready ? '#047857' : '#b91c1c') : '#0f172a')
          .text(t, x + 2, y + 1, { width: cols[i].w - 4 })
        x += cols[i].w
      })
      doc.moveTo(x0, y + h).lineTo(x, y + h).lineWidth(0.4).strokeColor('#e2e8f0').stroke()
      doc.y = y + h + 1
    }
    if (!view.length) doc.font('Helvetica').fontSize(10).fillColor('#64748b').text('Nobody on the ground in this window.', x0)
    doc.end()
  })
}
