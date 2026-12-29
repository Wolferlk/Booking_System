/**
 * "Private car & driver" — what the Aahaas store charged for a chauffeur trip,
 * line by line, and the road it was priced on. The same working Travel Quote
 * GPT shows on its Cost breakdown tab, rebuilt from what the store saved.
 *
 * Pure: no database, safe to import from client components.
 *
 * The store keeps one `km_amount` with three things inside it: the plain
 * kilometres, the zone uplift (hill country / airport, a multiplier on each
 * leg) and the season uplift. Quote GPT shows the first two as one row, so its
 * "992.3 km × LKR 95" does not multiply out to the figure beside it. Here the
 * uplift is its own row, worked out leg by leg:
 *
 *   km_amount = Σ km × rate  +  Σ km × rate × (zone − 1)  +  season
 *
 * Checked 2026-12-29 against every store order with a transport line: the
 * legs reproduce the stored amount to within a few rupees (km are stored to 2
 * decimals). When they do not, nothing is guessed: the row says "not itemised".
 * The rows always add up to the store's own net amount.
 */

export type CostKey = 'km' | 'zone' | 'season' | 'bata' | 'night' | 'airport' | 'highway' | 'other'

export interface CostPart {
  key: CostKey
  label: string
  /** How the figure was reached, in one sentence. */
  why: string
  /** In the booking's currency. */
  amount: number
}

export interface TransportStop {
  from: string
  to: string
  km: number | null
  /** 'drive' between two places, a 'tour' inside one town, 'extra' km the desk added. */
  kind: 'drive' | 'tour' | 'extra'
  /** Zone names lifting this leg ("Hill Side") and by how much (1.5). */
  zone: string | null
  multiplier: number
  /** The place could not be found exactly, so its town was used. */
  approximate: boolean
}

export interface TransportDay {
  day: number
  date: string
  km: number
  from: string | null
  to: string | null
  /** Where the driver sleeps that night; null on the last day. */
  overnight: string | null
  stops: TransportStop[]
}

export interface TransportCosts {
  parts: CostPart[]
  net: number
  marginPct: number
  margin: number
  tax: number
  total: number
  ratePerKm: number | null
  /** False when the store saved a price without the working behind it. */
  itemised: boolean
}

export interface TransportJourney {
  bookingId: number
  orderId: number
  vehicle: string
  vehicleCount: number
  pax: number
  currency: string
  start: string | null
  end: string | null
  measuredKm: number | null
  extraKm: number
  chargedKm: number | null
  airportRuns: number
  highwayDrives: number
  driverNights: number
  days: TransportDay[]
  checks: string[]
  /** Money: only for users who may read the P&L. */
  costs?: TransportCosts
}

// ── What the store rows look like (decimals arrive as strings) ───────────────
type Num = number | string | null | undefined

export interface TransportBookingRow {
  order_id: Num
  booking_id: Num
  vehicle_label: string | null
  vehicle_model: string | null
  vehicle_count: Num
  transfer_basis: string | null
  pax_charged: Num
  adults: Num
  children: Num
  currency: string | null
  km_actual: Num
  km_chargeable: Num
  extra_km: Num
  rate_per_km_used: Num
  km_amount: Num
  wait_hours: Num
  wait_amount: Num
  bata_days: Num
  bata_amount: Num
  driver_nights: Num
  driver_amount: Num
  airport_runs: Num
  airport_amount: Num
  highway_drives: Num
  toll_amount: Num
  zone_flat_amount: Num
  night_amount: Num
  net_amount: Num
  tax_amount: Num
  margin_pct: Num
  margin_amount: Num
  total_amount: Num
  travel_start_date: string | null
  travel_end_date: string | null
}

export interface TransportLegRow {
  booking_id: Num
  seq: Num
  travel_date: string | null
  from_label: string | null
  to_label: string | null
  distance_km: Num
  zone_multiplier: Num
  zone_note: string | null
  note: string | null
}

export interface TransportSeasonRow {
  label: string | null
  valid_from: string | null
  valid_to: string | null
  uplift_type: string | null
  uplift_value: Num
}

// ── helpers ──────────────────────────────────────────────────────────────────
const n = (v: Num): number => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}
const orNull = (v: Num): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const r2 = (v: number) => Math.round(v * 100) / 100
const clean = (s: string | null | undefined) => String(s ?? '').trim()
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

export const fmtKm = (v: number) => `${v.toLocaleString('en-US', { maximumFractionDigits: 1 })} km`
export const fmtMoney = (v: number, code: string, digits = 0) =>
  `${code} ${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
/** "2026-12-29" → "29 Dec" */
export function shortDay(d: string | null | undefined): string {
  if (!d) return ''
  const dt = new Date(`${String(d).slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(dt.getTime()) ? '' : dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}
/** "Bandaranaike International Airport, Katunayake" → "Bandaranaike International Airport" */
export const shortPlace = (s: string) => s.split(',')[0].trim()

const isAirport = (s: string) => /\bairport\b/i.test(s)
/** Extra airport kilometres are only written in the leg's note: "+12 km zone allowance (airport)". */
const allowanceKm = (note: string) => {
  const m = /\+\s*([\d.]+)\s*km zone allowance/i.exec(note)
  return m ? n(m[1]) : 0
}

interface Leg {
  date: string
  from: string
  to: string
  km: number | null
  mult: number
  zone: string | null
  note: string
  allowance: number
  kind: TransportStop['kind']
}

function readLegs(rows: TransportLegRow[]): Leg[] {
  return [...rows]
    .sort((a, b) => n(a.seq) - n(b.seq))
    .map((l) => {
      const from = clean(l.from_label)
      const to = clean(l.to_label)
      const note = clean(l.note)
      const extra = /^additional mileage/i.test(from) || /added by the desk/i.test(note)
      return {
        date: clean(l.travel_date).slice(0, 10),
        from, to, note,
        km: orNull(l.distance_km),
        mult: Math.max(1, n(l.zone_multiplier) || 1),
        zone: clean(l.zone_note) || null,
        allowance: allowanceKm(note),
        kind: extra ? 'extra' : from === to ? 'tour' : 'drive',
      }
    })
}

function buildDays(legs: Leg[]): TransportDay[] {
  const byDate = new Map<string, Leg[]>()
  for (const l of legs) {
    if (!l.date) continue
    const list = byDate.get(l.date)
    if (list) list.push(l)
    else byDate.set(l.date, [l])
  }
  const dates = Array.from(byDate.keys()).sort()
  const first = dates[0] ? Date.parse(`${dates[0]}T00:00:00Z`) : 0
  return dates.map((date, i) => {
    const list = byDate.get(date) as Leg[]
    const drives = list.filter((l) => l.kind === 'drive')
    const to = drives.length ? drives[drives.length - 1].to : null
    return {
      // Counted on the calendar: a day with no driving still has its number.
      day: Math.round((Date.parse(`${date}T00:00:00Z`) - first) / 86_400_000) + 1,
      date,
      km: r2(list.reduce((a, l) => a + (l.km ?? 0) + l.allowance, 0)),
      from: drives[0]?.from ?? null,
      to,
      overnight: i < dates.length - 1 ? to : null,
      stops: list.map((l) => ({
        from: l.from, to: l.to, km: l.km, kind: l.kind, zone: l.zone, multiplier: l.mult,
        approximate: /^approximate|; approximate/i.test(l.note),
      })),
    }
  })
}

/** "Earls Reef 2 nights · Mirissa 1 night" — only when it agrees with the nights charged. */
function staysText(days: TransportDay[], nights: number): string {
  const stays: { place: string; nights: number }[] = []
  for (const d of days) {
    if (!d.overnight) continue
    const place = shortPlace(d.overnight)
    const last = stays[stays.length - 1]
    if (last?.place === place) last.nights++
    else stays.push({ place, nights: 1 })
  }
  if (stays.reduce((a, s) => a + s.nights, 0) !== nights) return ''
  return stays.map((s) => `${s.place} ${plural(s.nights, 'night')}`).join(' · ')
}

function airportText(days: TransportDay[], runs: number): string {
  const out: string[] = []
  for (const d of days) {
    const drives = d.stops.filter((s) => s.kind === 'drive')
    drives.forEach((s, i) => {
      if (isAirport(s.from) && (i === 0 || drives[i - 1].to !== s.from)) out.push(`Day ${d.day} (${shortDay(d.date)}) pickup at ${shortPlace(s.from)}`)
      if (isAirport(s.to)) out.push(`Day ${d.day} (${shortDay(d.date)}) drop at ${shortPlace(s.to)}`)
    })
  }
  return out.length === runs ? out.join(' · ') : ''
}

function buildCosts(b: TransportBookingRow, legs: Leg[], days: TransportDay[], seasons: TransportSeasonRow[]): TransportCosts {
  const cur = clean(b.currency).toUpperCase() || 'LKR'
  const vehicles = Math.max(1, n(b.vehicle_count) || 1)
  const heads = b.transfer_basis === 'sic' ? Math.max(1, n(b.pax_charged) || 1) : 1
  const rate = orNull(b.rate_per_km_used)
  const net = n(b.net_amount)
  // The store saves each charge for ONE vehicle and multiplies only the net.
  const kmAmount = n(b.km_amount) * vehicles
  const each = (amount: number, count: number) => fmtMoney(count > 0 ? amount / count : amount, cur)
  const perVehicle = vehicles > 1 ? ` × ${vehicles} vehicles` : ''
  const parts: CostPart[] = []
  const add = (key: CostKey, label: string, amount: number, why: string) => {
    if (Math.abs(amount) >= 0.005) parts.push({ key, label, amount: r2(amount), why })
  }

  // ── Kilometres, zones, season ──
  const priced = legs.filter((l) => l.km != null)
  const kmTotal = n(b.km_chargeable)
  const kmWhy = `${fmtKm(n(b.km_actual))} measured by road${n(b.extra_km) > 0 ? ` + ${fmtKm(n(b.extra_km))} added by the desk` : ''}`
  const unit = (rate ?? 0) * heads * vehicles
  const base = priced.reduce((a, l) => a + ((l.km as number) + l.allowance) * unit, 0)
  const zone = priced.reduce((a, l) => a + (l.km as number) * (l.mult - 1) * unit, 0)
  const rest = kmAmount - base - zone
  const slack = Math.max(10 * vehicles * heads, kmAmount * 0.0005)

  // What a season WOULD have added; it is only named when the money agrees.
  const tally = seasons.map((s) => ({ s, km: 0, amount: 0 }))
  for (const l of priced) {
    let best: { i: number; lift: number } | null = null
    seasons.forEach((s, i) => {
      if (!l.date || (s.valid_from && l.date < s.valid_from.slice(0, 10)) || (s.valid_to && l.date > s.valid_to.slice(0, 10))) return
      const lift = s.uplift_type === 'per_km' ? n(s.uplift_value) : (rate ?? 0) * n(s.uplift_value) / 100
      // Two seasons on one day: the dearer one, never both (the store's rule).
      if (lift > 0 && (!best || lift > best.lift)) best = { i, lift }
    })
    const hit = best as { i: number; lift: number } | null
    if (!hit) continue
    tally[hit.i].km += (l.km as number) + l.allowance
    tally[hit.i].amount += ((l.km as number) * l.mult + l.allowance) * hit.lift * heads * vehicles
  }
  const expected = tally.reduce((a, t) => a + t.amount, 0)

  const legsExplain = unit > 0 && priced.length > 0 && priced.length === legs.length && rest >= -slack
  if (!legsExplain) {
    add('km', kmTotal > 0 ? `Kilometres · ${fmtKm(kmTotal)}` : 'Kilometres', kmAmount,
      `${kmWhy}${rate ? ` · base rate ${fmtMoney(rate, cur)}/km` : ''} · zone and season charges included, not itemised by the store`)
  } else {
    const small = Math.abs(rest) <= slack
    const season = small ? 0 : rest
    add('km', `Kilometres · ${fmtKm(kmTotal)} × ${fmtMoney(rate as number, cur)}${heads > 1 ? ` × ${heads} seats` : ''}${perVehicle}`,
      kmAmount - r2(zone) - r2(season), `${kmWhy} · ${fmtMoney(rate as number, cur)}/km is this vehicle's rate`)

    const zones = new Map<string, { km: number; amount: number; mults: Set<number> }>()
    for (const l of priced) {
      if (l.mult <= 1) continue
      const key = l.zone ?? 'Zone'
      const z = zones.get(key) ?? { km: 0, amount: 0, mults: new Set<number>() }
      z.km += l.km as number
      z.amount += (l.km as number) * (l.mult - 1) * unit
      z.mults.add(l.mult)
      zones.set(key, z)
    }
    const zoneList = Array.from(zones.entries()).sort((x, y) => y[1].amount - x[1].amount)
    add('zone', `Zone uplift · ${zoneList.map(([name]) => name).join(', ')}`, zone,
      zoneList.map(([name, z]) => {
        const pct = Array.from(z.mults).sort().map((m) => `+${Math.round((m - 1) * 100)}%`).join(' / ')
        return `${name}: ${fmtKm(z.km)} at ${pct} = ${fmtMoney(z.amount, cur)}`
      }).join(' · '))

    if (season) {
      if (expected > 0 && Math.abs(expected - rest) <= Math.max(slack, expected * 0.01)) {
        const used = tally.filter((t) => t.amount > 0)
        add('season', used.map(({ s, km }) => `${clean(s.label) || 'Season'} · ${s.uplift_type === 'per_km' ? `+${fmtMoney(n(s.uplift_value), cur)}/km` : `+${n(s.uplift_value)}%`} on ${fmtKm(km)}`).join(' · '),
          season,
          used.map(({ s }) => `${clean(s.label) || 'Season'} runs ${shortDay(s.valid_from)} – ${shortDay(s.valid_to)}; kilometres driven on those dates cost more, zone uplift included`).join(' · '))
      } else {
        add('season', 'Other kilometre charge', season, 'Inside the store\'s kilometre amount, but not explained by the legs, zones or seasons it saved')
      }
    }
  }

  // ── The driver and the road ──
  const bata = n(b.bata_amount) * vehicles
  const night = n(b.driver_amount) * vehicles
  const air = n(b.airport_amount) * vehicles
  const toll = n(b.toll_amount) * vehicles
  const bataDays = n(b.bata_days), nights = n(b.driver_nights), runs = n(b.airport_runs), drives = n(b.highway_drives)
  const stays = staysText(days, nights)
  const airports = airportText(days, runs)
  add('bata', `Driver bata · ${plural(bataDays, 'day')}`, bata, `${plural(bataDays, 'day')} × ${each(bata / vehicles, bataDays)} a day${perVehicle} · the driver's daily allowance`)
  add('night', `Driver accommodation · ${plural(nights, 'night')}`, night, `${plural(nights, 'night')} × ${each(night / vehicles, nights)} a night${perVehicle}${stays ? ` · ${stays}` : ''}`)
  add('airport', `Airport charges · ${plural(runs, 'run')}`, air, `${plural(runs, 'run')} × ${each(air / vehicles, runs)}${perVehicle}, parking and entry${airports ? ` · ${airports}` : ''}`)
  add('highway', `Highway charges · ${plural(drives, 'drive')}`, toll, `${plural(drives, 'drive')} × ${each(toll / vehicles, drives)}${perVehicle}, the expressway toll`)

  // ── Whatever is left of the store's net, named as far as it can be ──
  const waiting = n(b.wait_amount) * vehicles, flat = n(b.zone_flat_amount) * vehicles, late = n(b.night_amount) * vehicles
  const other = net - parts.reduce((a, p) => a + p.amount, 0)
  const itemised = parts.length > 0
  if (!itemised) {
    add('other', 'Vehicle & driver', net, 'The store saved one price for this trip, without the working behind it')
  } else if (Math.abs(other) >= 0.005) {
    const named = [
      waiting > 0 ? `waiting ${fmtMoney(waiting, cur)} (${n(b.wait_hours)} h)` : null,
      flat > 0 ? `zone charges ${fmtMoney(flat, cur)}` : null,
      late > 0 ? `night driving ${fmtMoney(late, cur)}` : null,
    ].filter(Boolean)
    add('other', 'Other charges', other, named.length ? named.join(' · ') : 'In the store\'s net amount but not itemised, such as a minimum-km top-up')
  }

  return {
    parts, net,
    marginPct: n(b.margin_pct), margin: n(b.margin_amount), tax: n(b.tax_amount), total: n(b.total_amount),
    ratePerKm: rate, itemised,
  }
}

function buildChecks(legs: Leg[]): string[] {
  const out: string[] = []
  const approx = Array.from(new Set(legs.filter((l) => /approximate/i.test(l.note)).map((l) => `${shortPlace(l.from)} → ${shortPlace(l.to)}`)))
  if (approx.length) out.push(`Measured to the town, not the exact place: ${approx.join(', ')}.`)
  const defaults = Array.from(new Set(legs.filter((l) => /default distance/i.test(l.note)).map((l) => `${l.from} (${fmtKm(l.km ?? 0)})`)))
  if (defaults.length) out.push(`City tour on a default distance: ${defaults.join(', ')}.`)
  const missing = legs.filter((l) => l.km == null).length
  if (missing) out.push(`${plural(missing, 'leg')} without a measured distance.`)
  return out
}

export function buildTransportJourney(b: TransportBookingRow, legRows: TransportLegRow[], seasons: TransportSeasonRow[]): TransportJourney {
  const legs = readLegs(legRows)
  const days = buildDays(legs)
  return {
    bookingId: n(b.booking_id),
    orderId: n(b.order_id),
    vehicle: clean(b.vehicle_label) || clean(b.vehicle_model) || 'Vehicle',
    vehicleCount: Math.max(1, n(b.vehicle_count) || 1),
    pax: n(b.adults) + n(b.children),
    currency: clean(b.currency).toUpperCase() || 'LKR',
    start: clean(b.travel_start_date).slice(0, 10) || null,
    end: clean(b.travel_end_date).slice(0, 10) || null,
    measuredKm: orNull(b.km_actual),
    extraKm: n(b.extra_km),
    chargedKm: orNull(b.km_chargeable),
    airportRuns: n(b.airport_runs),
    highwayDrives: n(b.highway_drives),
    driverNights: n(b.driver_nights),
    days,
    checks: buildChecks(legs),
    costs: buildCosts(b, legs, days, seasons),
  }
}

/** The same trip with every money figure taken out, for users without P&L access. */
export function withoutCosts(j: TransportJourney): TransportJourney {
  const { costs: _costs, ...rest } = j
  return rest
}
