/**
 * WHAT EACH AAHAAS (B2C) LINE WAS SOLD AS — the grey text under a product in
 * Travel Quote GPT: "Regular (4 seats) · 08:00-09:00 · chosen by hand",
 * "Deluxe cruise - Standard transfer with local lunch package", "REMARK …".
 *
 * Two sources, joined line by line on product + date:
 *   the store order   `life_style_rates_packages` (package, seats) and
 *                     `tbl_lifestyle_inventory.pickup_time` — what was BOOKED;
 *   the quotation     the `trip_snapshot` of the version the order was made
 *                     from — what the desk PICKED, and the remark.
 * They normally hold the same package id. When they do not (order 17166: a
 * 4-seat vehicle picked, the 8-seat rate booked) both are shown.
 *
 * Seat rules are a port of n8n-project `gateway-aahaasv3/vehicle-shelf.js`
 * (seatCapacityOf / vehicleLabel); keep the wording the same in both.
 *
 * Pure and client-safe: no DB. Shown only, never written into the agenda.
 * What documents (PDF, Word, print, automatic sends) print is `soldDocText`.
 */
import { packageLabel } from './b2c-package'
import { to12h } from './clock-time'

/** One Lifestyle line of the store order (from `fetchOrderVehicles`). */
export interface StoreLine {
  service_date: string | null
  product_name: string | null
  lifestyle_name?: string | null
  lifestyle_id?: number | null
  package_id?: number | null
  package_name: string | null
  /** `package_type`, aliased by the query. */
  vehicle_label: string | null
  total_occupancy?: number | null
  max_adult_occupancy?: number | null
  inventory_vehicle_type?: string | null
  pickup_time?: string | null
  adults?: number | null
  children?: number | null
  shared_ride?: number | null
}

/** One line of the quotation version the order was placed from. */
export interface QuoteLine {
  date: string | null
  type: string | null
  planned: string | null
  lifestyleId: number | null
  category: string | null
  remark: string | null
  packageId: number | null
  /** The vehicle picked on a transfer; null on tickets and tours. */
  vehicle: { name: string | null; seats: number | null; copies: number; window: string | null } | null
  packageLabel: string | null
  window: string | null
  byHand: boolean
}

export interface SoldLine {
  date: string | null
  /** Every name the agenda may know this line by. */
  titles: string[]
  productId: number | null
  /** "Transport", "Tours", "Tickets" — only when a quotation is known. */
  category: string | null
  /** "Regular (4 seats)", "Van 9 seater". Null on tickets and shared tours. */
  vehicle: string | null
  /** The same without the seats — "Regular", "Van". */
  vehicleName: string | null
  /** More than one of it, when nothing on the rate seats the party alone. */
  vehicleCount: number | null
  seats: number | null
  /** False when the store names no real vehicle ("Regular", "2 Pax"). */
  vehicleNamed: boolean
  package: string | null
  hours: string | null
  travelling: number | null
  byHand: boolean
  remark: string | null
  /** What the store order was booked on, when it is not what the quotation picked. */
  bookedAs: string | null
  /** `bookedAs` is only another size of vehicle: documents print the one the quotation picked. */
  vehiclePicked?: boolean
  /** A chauffeur leg / stop of the quotation with no store product: remark only. */
  quoteOnly?: boolean
}

const text = (v: unknown): string | null => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim()
  return s && !/^(null|none|non|n\/?a)$/i.test(s) ? s : null
}
const pos = (v: unknown): number | null => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null }
const ymd = (v: unknown): string | null => /^\d{4}-\d{2}-\d{2}/.exec(String(v ?? ''))?.[0] ?? null

const NAMED_SEATS = /(?:^|\D)(\d{1,2})\s*-?\s*(?:seaters?|seats?|pax|persons?|passengers?)\b/i
const VEHICLE_WORDS = /\b(car|cars|van|vans|minivan|seat|seats|seater|seaters|coach|bus|jeep|suv|sedan|mpv|vehicle|tuk|limo|limousine|taxi|cab|hiace|alphard|innova|prius)\b|\d+\s*-?\s*seat/i
const NOT_A_VEHICLE = /\bticket\b|\bcable[- ]?cars?\b|^non(e)?$|^vehicle(?:\s*type)?$/i

/** A storefront package_type that actually names a vehicle. */
export function looksLikeVehicle(value: string | null | undefined): boolean {
  const v = String(value ?? '').trim()
  return !!v && VEHICLE_WORDS.test(v) && !NOT_A_VEHICLE.test(v)
}

/** One sentence for a vehicle: "Regular (4 seats)", "Van 9 seater", "Van 16 seater (9 seats on this rate)". */
export function vehicleLabel(name: string | null, seats: number | null): string | null {
  if (!name) return seats ? `${seats} seats` : null
  if (!seats) return name
  const badge = pos(NAMED_SEATS.exec(name)?.[1])
  if (badge === seats) return name
  return badge ? `${name} (${seats} seats on this rate)` : `${name} (${seats} seats)`
}

/** Seats sold on a package row: the contract, never more than the vehicle's own name says. */
function seatsOf(l: StoreLine, name: string | null): number | null {
  const contracted = Math.max(pos(l.total_occupancy) ?? 0, pos(l.max_adult_occupancy) ?? 0)
  if (!contracted) return null
  const badge = pos(NAMED_SEATS.exec(name ?? '')?.[1])
  return badge ? Math.min(contracted, badge) : contracted
}

const SHARED_RE = /\bsic\b|\bseat[- ]in[- ]coach\b/i
const TICKET_RE = /\bticket(s)?\b|\bvisa\b|\binsurance\b/i
const PRIVATE_RIDE_RE = /\bpvt\b|\bprivate\b|\btransfers?\b/i

function storeVehicle(l: StoreLine): { label: string | null; name: string | null; seats: number | null; named: boolean } {
  const none = { label: null, name: null, seats: null, named: false }
  const title = `${l.product_name ?? ''} ${l.lifestyle_name ?? ''}`
  const shared = Number(l.shared_ride) === 1 || SHARED_RE.test(title)
  // The vehicle is the package type; the inventory's own column only when the
  // package says nothing (it is mostly blank / "Non" / wrong).
  const named = [
    l.vehicle_label,
    !shared && PRIVATE_RIDE_RE.test(title) ? l.package_name : null,
    text(l.vehicle_label) ? null : l.inventory_vehicle_type,
  ].map(text).find((v) => looksLikeVehicle(v)) ?? null
  if (!named && (shared || TICKET_RE.test(title) || !PRIVATE_RIDE_RE.test(title))) return none
  // "Regular" / "Private" is all the store says; a head count ("8 Pax") is the seats, not a name.
  const plain = [l.vehicle_label, l.package_name].map(text).find((v) => /^(regular|private|standard)$/i.test(v ?? '')) ?? null
  // On a shared ride the occupancy is how many may book, not the vehicle.
  const seats = shared ? null : seatsOf(l, named)
  const name = named ? named.charAt(0).toUpperCase() + named.slice(1) : plain ?? 'Private vehicle'
  return { label: vehicleLabel(name, seats), name, seats, named: !!named }
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** The day's lines of `trip_snapshot.days`; dropped and unsold suggestions are left out. */
export function parseQuoteLines(days: unknown): QuoteLine[] {
  let raw = days
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { return [] } }
  if (!Array.isArray(raw)) return []
  const out: QuoteLine[] = []
  for (const d of raw) {
    if (!Array.isArray(d?.lines)) continue
    for (const l of d.lines) {
      if (!l || l.state !== 'PICKED') continue
      const p = l.product ?? {}
      const v = p.vehicle ?? null
      const c = p.chosen_package ?? null
      out.push({
        date: ymd(d.date),
        type: text(l.type),
        planned: text(l.planned),
        lifestyleId: pos(p.lifestyle_id),
        category: text(p.category),
        remark: text(typeof l.remark === 'string' ? l.remark : l.remark?.text),
        packageId: pos(v?.package_id) ?? pos(c?.package_id),
        vehicle: v ? { name: text(v.name), seats: pos(v.seats), copies: pos(v.copies) ?? 1, window: text(v.pickup_window) } : null,
        packageLabel: text(c?.label),
        window: text(v?.pickup_window) ?? text(c?.window),
        byHand: v?.chosen_by === 'CUSTOMER' || c?.chosen_by === 'CUSTOMER',
      })
    }
  }
  return out
}

export function buildSoldLines(store: StoreLine[], quote: QuoteLine[] = []): SoldLine[] {
  const free = new Set(quote.map((_, i) => i))
  const take = (test: (q: QuoteLine) => boolean): QuoteLine | null => {
    const i = Array.from(free).find((n) => test(quote[n]))
    if (i === undefined) return null
    free.delete(i)
    return quote[i]
  }
  // The same product twice on one day (hotel → sight, sight → hotel) is told
  // apart by its label first, so every labelled line pairs before the rest.
  const pairs: (QuoteLine | null)[] = store.map((l) => {
    const label = norm(l.product_name)
    return take((q) => !!q.lifestyleId && q.lifestyleId === Number(l.lifestyle_id) && q.date === ymd(l.service_date) && norm(q.planned) === label)
  })
  store.forEach((l, i) => {
    pairs[i] ??= take((q) => !!q.lifestyleId && q.lifestyleId === Number(l.lifestyle_id) && q.date === ymd(l.service_date))
  })

  const out: SoldLine[] = store.map((l, i) => {
    const q = pairs[i]
    const own = storeVehicle(l)
    const storePackage = packageLabel(l.package_name, l.vehicle_label, l.product_name)
    const differs = !!q?.packageId && !!pos(l.package_id) && q.packageId !== Number(l.package_id)

    let vehicle = own.label
    let vehicleName = own.name
    let seats = own.seats
    let pkg = storePackage
    let bookedAs: string | null = null
    let vehiclePicked = false
    if (differs && q) {
      if (own.label && q.vehicle) {
        const picked = vehicleLabel(q.vehicle.name ?? 'Private vehicle', q.vehicle.seats)
        if (picked && norm(picked) !== norm(own.label)) {
          vehicle = picked
          vehicleName = q.vehicle.name ?? 'Private vehicle'
          seats = q.vehicle.seats
          bookedAs = own.label
          vehiclePicked = true
        }
      } else if (q.packageLabel && norm(q.packageLabel) !== norm(storePackage)) {
        bookedAs = storePackage ?? text(l.package_name)
        pkg = packageLabel(q.packageLabel, null, l.product_name) ?? q.packageLabel
      }
    }
    const copies = vehicle && q?.vehicle && q.vehicle.copies > 1 ? q.vehicle.copies : null
    if (copies) vehicle = `${copies} × ${vehicle}`
    // The vehicle line already says it.
    if (own.label && pkg && norm(own.label).includes(norm(pkg))) pkg = null

    return {
      date: ymd(l.service_date),
      titles: Array.from(new Set([text(l.product_name), text(l.lifestyle_name), q?.planned].filter((t): t is string => !!t))),
      productId: pos(l.lifestyle_id),
      category: q?.category ?? null,
      vehicle, vehicleName, vehicleCount: copies, seats,
      vehicleNamed: vehiclePicked ? looksLikeVehicle(vehicleName) : own.named,
      package: pkg,
      hours: (differs ? q?.window : null) ?? text(l.pickup_time) ?? q?.window ?? null,
      travelling: pos((Number(l.adults) || 0) + (Number(l.children) || 0)),
      byHand: !!q?.byHand,
      remark: q?.remark ?? null,
      bookedAs,
      vehiclePicked,
    }
  })

  // Chauffeur legs and stops have no store product, but staff leave remarks on them.
  for (const i of Array.from(free)) {
    const q = quote[i]
    if (q.lifestyleId || !q.remark || !q.planned) continue
    out.push({
      date: q.date, titles: [q.planned], productId: null, category: null, vehicle: null, vehicleName: null, vehicleCount: null, seats: null,
      vehicleNamed: false, package: null, hours: null, travelling: null, byHand: false, remark: q.remark,
      bookedAs: null, quoteOnly: true,
    })
  }
  return out
}

// ─── Agenda row → sold line ──────────────────────────────────────────────────

export interface AgendaRowLike { date: unknown; fromPoint?: string | null; toPoint?: string | null; location?: string | null }

const STOP = new Set(['the', 'and', 'of', 'to', 'from', 'in', 'at', 'a', 'with', 'or', 'private', 'pvt', 'sic', 'transfer', 'transfers', 'way', 'one', 'only', 'by', 'hotel', 'tour'])
const words = (s: string) => new Set(norm(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)))
const TWIN_SUFFIX_RE = /\s*\((outbound|return|\d+ of \d+)\)\s*$/i

/** 0…1: how sure we are that this row is that line. The date is checked by the caller. */
function titleScore(row: AgendaRowLike, line: SoldLine): number {
  const to = norm(String(row.toPoint ?? '').replace(TWIN_SUFFIX_RE, ''))
  if (!to) return 0
  // "Hotel → Universal Studios" on the row, "Hotel to Universal Studios – Private Transfer" on the line.
  const route = norm(row.fromPoint) ? `${norm(row.fromPoint)} to ${to}` : ''
  let best = 0
  for (const t of line.titles) {
    const key = norm(t)
    if (!key) continue
    if (key === to) return 1
    if (route && (key === route || key.startsWith(`${route} `))) { best = Math.max(best, 0.97); continue }
    if (Math.min(key.length, to.length) >= 12 && (key.includes(to) || to.includes(key))) best = Math.max(best, 0.9)
    // Direction matters: "Zoo to Hotel" is not "Hotel to Zoo". Route titles only match in order, above.
    if (/ to /.test(` ${key} `)) continue
    const a = words(t)
    const b = words(String(row.toPoint ?? ''))
    if (a.size < 2 || b.size < 2) continue
    const shared = Array.from(a).filter((w) => b.has(w)).length
    best = Math.max(best, 0.88 * (shared / Math.max(a.size, b.size)))
  }
  return best
}

/**
 * The sold line behind each agenda row (null = none, or not sure). Best match
 * first, one line per row. A row moved to another day still finds its line, but
 * only on an exact title that nothing else on the order shares.
 */
export function matchSoldLines(rows: AgendaRowLike[], lines: SoldLine[]): (SoldLine | null)[] {
  const out: (SoldLine | null)[] = rows.map(() => null)
  const used = new Set<number>()
  const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : ymd(v))
  const pairs: { r: number; l: number; score: number }[] = []
  rows.forEach((row, r) => lines.forEach((line, l) => {
    if (dayOf(row.date) !== line.date) return
    const score = titleScore(row, line)
    if (score >= (line.quoteOnly ? 0.85 : 0.6)) pairs.push({ r, l, score: line.quoteOnly ? score - 0.01 : score })
  }))
  pairs.sort((a, b) => b.score - a.score || a.r - b.r || a.l - b.l)
  for (const p of pairs) {
    if (out[p.r] || used.has(p.l)) continue
    out[p.r] = lines[p.l]
    used.add(p.l)
  }
  rows.forEach((row, r) => {
    if (out[r]) return
    const hits = lines.map((line, l) => ({ line, l })).filter(({ line, l }) => !used.has(l) && !line.quoteOnly && titleScore(row, line) === 1)
    if (hits.length !== 1) return
    if (rows.some((o, i) => i !== r && !out[i] && titleScore(o, hits[0].line) === 1)) return
    out[r] = hits[0].line
    used.add(hits[0].l)
  })
  return out
}

// ─── Documents ───────────────────────────────────────────────────────────────

/** What a booking / agenda document prints about the sale. Built by `guestTripDetails`. */
export interface GuestTripDetails {
  /** Vehicle(s) sold for the trip: "Van 9 seater", "Car (3 seats)". */
  vehicles: string[]
  lines: SoldLine[]
}

/** "07:30-18:20" → "7:30 AM – 6:20 PM". Text already in 12-hour form is left alone. */
function docHours(hours: string): string {
  if (/[ap]\.?m\b/i.test(hours)) return hours
  return hours.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, (t) => to12h(t)).replace(/\s*[-–]\s*/g, ' – ')
}

/**
 * One sold line in the words a guest may read:
 * "Package: Limousine transfer  ·  Runs 7:30 AM – 6:20 PM  ·  2 travelling".
 * '' when there is nothing to say. Kept out on purpose:
 *   • the desk's remark, product number and "chosen by hand" (internal);
 *   • the package when quotation and order disagree (`bookedAs`): the desk has
 *     not settled which one the guest gets. A vehicle they disagree on prints
 *     as the quotation picked it, the one the guest was offered (QA 17230);
 *   • the pickup window of a vehicle, which reads like a second meeting time.
 */
export function soldDocText(line: SoldLine | null | undefined): string {
  if (!line || line.quoteOnly) return ''
  const settled = !line.bookedAs
  const vehicle = !(settled || line.vehiclePicked) || !line.vehicle ? null
    : line.vehicleNamed ? line.vehicle
    : line.seats ? `${line.vehicleCount ? `${line.vehicleCount} × ` : ''}${vehicleLabel('Private vehicle', line.seats)}` : null
  const parts = [
    vehicle ? `Vehicle: ${vehicle}` : null,
    settled && line.package ? `Package: ${line.package}` : null,
    !line.vehicle && line.hours ? `Runs ${docHours(line.hours)}` : null,
  ].filter(Boolean)
  if (!parts.length) return ''
  if (line.travelling) parts.push(`${line.travelling} travelling`)
  return parts.join('  ·  ')
}

/** The document text for each agenda row, '' where nothing was sold or matched. */
export function soldDocTexts(rows: AgendaRowLike[], lines: SoldLine[]): string[] {
  return lines.length ? matchSoldLines(rows, lines).map(soldDocText) : rows.map(() => '')
}

/** For a document made before the agenda exists: every sold line on its own. */
export function soldDocList(lines: SoldLine[]): { date: string | null; title: string; text: string }[] {
  return lines
    .map((l) => ({ date: l.date, title: l.titles[0] ?? '', text: soldDocText(l) }))
    .filter((l) => l.title && l.text)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
}
