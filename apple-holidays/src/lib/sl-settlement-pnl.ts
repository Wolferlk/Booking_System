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
import { rowId, type TransportLine, type TransportPnlBasis } from './sl-settlement-docs'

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
  /** Rupees per dollar the P&L was costed at, as recovered. Editable; never printed. */
  lkrRate: number
  vehicle: string
  /** Km to settle — already net of the allowance. */
  km: number | null
  battaDays: number | null
  /** The dollar prices behind the rupee boxes; `applyLkrRate` converts them. */
  basis: TransportPnlBasis
  /** Every other charged transport row, as an undated line carrying its dollar basis. */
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
  /** The recovered rupee rate; 1 when the P&L is costed in rupees already. */
  lkrRate: number
  transport: PnlTransportFill | null
  tickets: PnlTicketRow[]
}

/** P&L transport rows settled elsewhere, or not with the driver at all. */
const NOT_THE_DRIVERS = /^(guide fee|guide accommodation|guide transport)$/i

/** The vehicle rows the rate is recovered from, if the P&L has the SL shape. */
function vehicleRows(detail: DetailedPnl) {
  const rows = detail.tables.transport
  const find = (desc: string, unit?: string) =>
    rows.find(r => r.desc === desc && (!unit || r.unit === unit) && !r.info)
  return {
    rows,
    drive: find('Transport', 'KM'),
    bata: find('Bata', 'Days'),
    paging: find('Paging'),
    highway: find('Highway Charges'),
  }
}

/** The rupee rate this P&L was costed at. */
export function pnlLkrRate(detail: DetailedPnl, hintRate: number | null): number {
  if ((detail.currency || 'USD').toUpperCase() === 'LKR') return 1
  const v = vehicleRows(detail)
  return inferLkrRate(
    [num(v.drive?.rate), num(v.bata?.rate), num(v.paging?.rate), num(v.highway?.rate)],
    num(v.bata?.rate),
    hintRate,
  )
}

export function transportFill(
  detail: DetailedPnl,
  vehicleName: string | null,
  lkrRate: number,
): PnlTransportFill | null {
  const { rows, drive, bata, highway } = vehicleRows(detail)
  if (!rows.length) return null

  // A transfer-priced tour (one charge per leg, no per-km rate) is not the SL
  // vehicle model the sheet is drawn for; leave it to the desk.
  if (!drive && !bata) return null

  const costedKm = drive ? Math.round(num(drive.count)) : 0

  const lines: TransportLine[] = []
  let n = 0
  for (const r of rows) {
    if (r === drive || r === bata || r === highway) continue
    if (r.info || !r.total || NOT_THE_DRIVERS.test(r.desc)) continue
    lines.push({
      id: rowId('pnl', ++n),
      date: '',
      description: r.desc,
      amount: null,
      pnl: {
        label: r.desc,
        count: num(r.count) || null,
        unit: r.unit,
        usdRate: num(r.rate) || null,
        usdTotal: num(r.total),
      },
    })
  }

  return {
    lkrRate,
    vehicle: (vehicleName ?? '').trim(),
    km: drive ? Math.max(0, costedKm - SETTLEMENT_KM_ALLOWANCE) : null,
    battaDays: bata ? num(bata.count) || null : null,
    basis: {
      perKmUsd: drive && num(drive.rate) ? num(drive.rate) : null,
      battaUsd: bata && num(bata.rate) ? num(bata.rate) : null,
      highwayUsd: highway && num(highway.total) ? num(highway.total) : null,
    },
    lines,
  }
}

/**
 * The attractions, priced per head the way the P&L costed them.
 *
 * Returned in the P&L's own currency; the draft converts them to rupees with
 * the same rate as the transport figures. Zero-priced rows are dropped: a "without entrance" city tour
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
      adultRate: aRate || null,
      adultCount: aRate && adults ? adults : null,
      childRate: cRate || null,
      childCount: cRate && children ? children : null,
      total: num(p.total) || null,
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
      data: (() => {
        const rate = pnlLkrRate(res.detail, opts.lkrRateHint)
        return {
          currency: res.detail.currency,
          lkrRate: rate,
          transport: transportFill(res.detail, res.payload.names?.vehicle ?? null, rate),
          tickets: ticketRows(res.detail),
        }
      })(),
    }
  } catch (err) {
    console.error('[sl-settlement-pnl] P&L read failed', err)
    return { ok: false, reason: 'The Apple System P&L could not be read, so mileage, batta and the entrance tickets are not prefilled.' }
  }
}
