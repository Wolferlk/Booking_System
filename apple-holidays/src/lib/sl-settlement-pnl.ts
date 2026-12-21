/**
 * The Apple System P&L, read as settlement figures.
 *
 * The Detailed P&L (`detailed-pnl/`) already decodes the stored Apple System
 * payload into the costing sheet the booking page shows: Transport as a list of
 * expense rows (km × rate, bata × days, paging, highway, the driver's room…)
 * and the attractions as one row per product with an adult and a child rate.
 * This file turns those rows into what the Transport and Tour settlement sheets
 * print. It reads; it never writes.
 *
 * ---- Rupees ----
 *
 * The Sri Lankan quotation is costed in rupees and handed out in dollars: every
 * vehicle figure on the payload is a round rupee price divided by the rate the
 * quotation was built at (0.2727… = 90 / 330, 6.0606… = 2,000 / 330). The
 * settlement sheets are rupees, because rupees are what a driver is paid, so the
 * figures are multiplied back. The rate is not stored anywhere on the payload
 * (`quotation_info.exchange_rate` is the agent's currency, 1.00 for USD), so it
 * is recovered from the figures themselves: the whole-number rate, nearest the
 * accounts system's own rupee rate, at which every vehicle figure comes back to
 * a whole rupee and the bata to a round fifty. A booking whose figures admit no
 * such rate falls back to the accounts rate as it stands.
 *
 * ---- Mileage ----
 *
 * The km printed for settlement is the costed distance less a fixed allowance
 * (`SETTLEMENT_KM_ALLOWANCE`). That is an internal settlement rule, not a fact
 * about the tour, so it is applied here and nowhere else and is deliberately
 * never written on the sheet, in the editor, or in a line description.
 */

import { loadDetailedPnl, isLoaded, type DetailedPnl } from './detailed-pnl'
import { rowId, type TransportLine } from './sl-settlement-docs'

/** Km taken off the costed distance before it is settled. Internal — never printed. */
const SETTLEMENT_KM_ALLOWANCE = 50

/** Used only when neither the payload nor the accounts system offers a rate. */
const DEFAULT_LKR_RATE = 330

const round2 = (n: number) => Math.round(n * 100) / 100
const num = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, ''))
  return Number.isFinite(n) ? n : 0
}
const whole = (n: number) => Math.abs(n - Math.round(n)) < 0.011

/**
 * The rupee rate the quotation was costed at.
 *
 * `figures` are the per-unit vehicle prices in dollars; `bata` is the day rate,
 * which the desk always prices in round fifties. Every whole-number rate in a
 * sane window that brings all of them back to whole rupees is a candidate, and
 * the one nearest the accounts rate wins — 297, 330 and 363 all turn 6.0606…
 * into a round figure, and only the nearest is the rate anybody used.
 */
export function inferLkrRate(figures: number[], bata: number, hint: number | null): number {
  const anchor = hint && hint > 50 ? hint : DEFAULT_LKR_RATE
  const vals = figures.filter(v => v > 0)
  if (!vals.length) return round2(anchor)

  let best: number | null = null
  for (let r = 200; r <= 500; r++) {
    if (!vals.every(v => whole(v * r))) continue
    if (bata > 0 && Math.round(bata * r) % 50 !== 0) continue
    if (best === null || Math.abs(r - anchor) < Math.abs(best - anchor)) best = r
  }
  return best ?? round2(anchor)
}

export interface PnlTransportFill {
  /** Rupees per dollar the figures below were converted at. Not printed. */
  lkrRate: number
  vehicle: string
  /** Km to settle — already net of the allowance. */
  km: number | null
  perKmRate: number | null
  mileageAmount: number | null
  battaRate: number | null
  battaDays: number | null
  battaAmount: number | null
  highway: number | null
  /** Every other charged transport row, as an undated line on the sheet. */
  lines: TransportLine[]
}

export interface PnlTicketRow {
  name: string
  adultRate: number | null
  adultCount: number | null
  childRate: number | null
  childCount: number | null
  total: number | null
}

export interface PnlForSettlement {
  currency: string
  transport: PnlTransportFill | null
  tickets: PnlTicketRow[]
}

/** P&L transport rows settled elsewhere, or not with the driver at all. */
const NOT_THE_DRIVERS = /^(guide fee|guide accommodation|guide transport)$/i

/** "2 Nights × 2,640.00" — what a line was worked out from, for the description. */
function basisText(count: number | string, unit: string, rate: number | null): string {
  const c = num(count)
  const u = unit && unit !== 'NA' ? unit.toLowerCase() : ''
  const parts: string[] = []
  if (c && u) parts.push(`${c} ${c === 1 ? u.replace(/s$/, '') : u}`)
  else if (c && u === '' && rate) parts.push(String(c))
  if (rate) parts.push(`× ${rate.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
  return parts.join(' ')
}

export function transportFill(
  detail: DetailedPnl,
  vehicleName: string | null,
  hintRate: number | null,
): PnlTransportFill | null {
  const rows = detail.tables.transport
  if (!rows.length) return null

  const find = (desc: string, unit?: string) =>
    rows.find(r => r.desc === desc && (!unit || r.unit === unit) && !r.info)
  const drive  = find('Transport', 'KM')
  const bata   = find('Bata', 'Days')
  const paging = find('Paging')
  const highway = find('Highway Charges')

  // A transfer-priced tour (one charge per leg, no per-km rate) is not the SL
  // vehicle model the sheet is drawn for; leave it to the desk.
  if (!drive && !bata) return null

  const currency = (detail.currency || 'USD').toUpperCase()
  const rate = currency === 'LKR'
    ? 1
    : inferLkrRate(
        [num(drive?.rate), num(bata?.rate), num(paging?.rate), num(highway?.rate)],
        num(bata?.rate),
        hintRate,
      )
  const lkr = (v: number) => round2(v * rate)

  const costedKm  = drive ? Math.round(num(drive.count)) : 0
  const km        = drive ? Math.max(0, costedKm - SETTLEMENT_KM_ALLOWANCE) : null
  const perKmRate = drive && num(drive.rate) ? lkr(num(drive.rate)) : null
  const battaRate = bata && num(bata.rate) ? lkr(num(bata.rate)) : null
  const battaDays = bata ? num(bata.count) || null : null

  const lines: TransportLine[] = []
  let n = 0
  for (const r of rows) {
    if (r === drive || r === bata || r === highway) continue
    if (r.info || !r.total || NOT_THE_DRIVERS.test(r.desc)) continue
    const unitRate = num(r.rate) ? lkr(num(r.rate)) : null
    const basis = basisText(r.count, r.unit, unitRate !== null && lkr(r.total) !== unitRate ? unitRate : null)
    lines.push({
      id: rowId('pnl', ++n),
      date: '',
      description: [r.desc, basis].filter(Boolean).join(' — '),
      amount: lkr(r.total),
    })
  }

  return {
    lkrRate: rate,
    vehicle: (vehicleName ?? '').trim(),
    km,
    perKmRate,
    mileageAmount: km !== null && perKmRate !== null ? round2(km * perKmRate) : null,
    battaRate,
    battaDays,
    battaAmount: battaRate !== null && battaDays !== null ? round2(battaRate * battaDays) : null,
    highway: highway && num(highway.total) ? lkr(num(highway.total)) : null,
    lines,
  }
}

/**
 * The attractions, priced per head the way the P&L costed them.
 *
 * Gate prices are dollars at the gate as well as on the quotation, so these are
 * left in the P&L's own currency — the same figures the Tickets page and the
 * rate card carry. Zero-priced rows are dropped: a "without entrance" city tour
 * has nothing to settle at a gate.
 */
function ticketRows(detail: DetailedPnl): PnlTicketRow[] {
  const out: PnlTicketRow[] = []
  for (const p of detail.tables.products) {
    const aRate = num(p.entranceRate) || num(p.adultRate)
    const cRate = num(p.childEntranceRate) || num(p.childRate)
    const adults = num(p.adultCount), children = num(p.childCount)
    if (!aRate && !cRate) continue
    out.push({
      name: String(p.name ?? '').trim(),
      adultRate: aRate ? round2(aRate) : null,
      adultCount: aRate && adults ? adults : null,
      childRate: cRate ? round2(cRate) : null,
      childCount: cRate && children ? children : null,
      total: num(p.total) ? round2(num(p.total)) : null,
    })
  }
  return out.filter(r => r.name)
}

/**
 * The P&L figures for one booking's settlement sheets, or the reason there are none.
 *
 * Reads the Accounts DB (SELECT only, through `loadDetailedPnl`). Never throws:
 * the paperwork has to print on a booking whose P&L has not been costed yet.
 */
export async function pnlForSettlement(opts: {
  isNumber: string | null
  bookingRef: string
  agentBookingId: string | null
  /** The accounts system's rupee rate, used only to choose between candidates. */
  lkrRateHint: number | null
}): Promise<{ ok: true; data: PnlForSettlement } | { ok: false; reason: string }> {
  try {
    const res = await loadDetailedPnl({
      isNumber: opts.isNumber, tourRef: opts.bookingRef, invoiceNumber: opts.agentBookingId,
    })
    if (!isLoaded(res)) {
      return { ok: false, reason: 'No Apple System P&L was found for this booking, so mileage, batta and the entrance tickets are not prefilled.' }
    }
    return {
      ok: true,
      data: {
        currency: res.detail.currency,
        transport: transportFill(res.detail, res.payload.names?.vehicle ?? null, opts.lkrRateHint),
        tickets: ticketRows(res.detail),
      },
    }
  } catch (err) {
    console.error('[sl-settlement-pnl] P&L read failed', err)
    return { ok: false, reason: 'The Apple System P&L could not be read, so mileage, batta and the entrance tickets are not prefilled.' }
  }
}
