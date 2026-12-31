/**
 * Airport transfers in the agenda builders.
 *
 * 1. Coverage safety net (`airportCoveredSources`, below).
 * 2. No-flight details (`untimedAirportDetails`, at the end of the file).
 *
 * The safety net puts back any confirmed itinerary line the AI seems to have
 * dropped, judged by how many of the line's title words appear on some row.
 * Airport transfers fail that test even when the AI made the row: the model
 * writes "Alagon City Hotel → SGN Airport" for the confirmed line
 * "Ho Chi Minh City (Saigon) -> Drop Off to Tan Son Nhat International Airport"
 * (4 of 7 words), so the line was added a second time and the last day had two
 * departure drops (VN43915, QA "one extra day is added").
 *
 * Here an airport line counts as present when the chart has an airport row on
 * the same date going the same way (arrival / departure). Each row stands for
 * one line only, and a row whose words already matched another airport line
 * that day is used up, so a real second transfer on one day is still put back.
 *
 * Two-way products (QA 31 Dec 2026, 17197): the store sells "Hanoi Airport –
 * Hanoi Centre or Vice Versa Transfer", which names no direction, so it never
 * counted as present and was added again next to the model's own airport row.
 * Such a line stands for a row at the SAME airport going either way. The airport
 * has to match because one day can have a drop at Da Nang and a pickup at Hanoi.
 *
 * Pure: no database, no network.
 */

import { airportByName } from './ops-geo'

export type AirportDirection = 'arrival' | 'departure'

const AIRPORT_RE = /\bairports?\b/i
const ROUTE_RE = /^(.+?)\s+(?:to|→|->)\s+(.+)$/i
const DEPARTURE_WORDS_RE = /\b(departure|departing|home\s*bound|drop[\s-]*off\s+(?:at|to)\b[^.]*\bairport|to\s+(?:the\s+)?[^.]*\bairport)\b/i
const ARRIVAL_WORDS_RE = /\b(arrival|arriving|meet\s*(?:and|&)\s*greet|pick[\s-]*up\s+(?:at|from)\b[^.]*\bairport|airport\s+(?:to|→|->))\b/i

function dayOf(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10)
  return String(value ?? '').slice(0, 10)
}

/** Which way a confirmed itinerary title goes, or null when it is not an airport road transfer. */
export function airportDirectionOfTitle(title: string): AirportDirection | null {
  const text = String(title ?? '').trim()
  if (!AIRPORT_RE.test(text)) return null
  // A flight sector ("Flight HAN to SGN") is not a road transfer.
  if (/\bflight\b/i.test(text) && !/\b(transfer|drop|pick)/i.test(text)) return null

  // Drop a trailing service qualifier first: " – Private Transfer", " | SIC".
  const core = text.replace(/\s*[–—|-]\s*(private|sic|shared|seat[\s-]*in[\s-]*coach)\b.*$/i, '').trim()
  const route = ROUTE_RE.exec(core)
  if (route) {
    const fromAirport = AIRPORT_RE.test(route[1])
    const toAirport = AIRPORT_RE.test(route[2])
    if (toAirport && !fromAirport) return 'departure'
    if (fromAirport && !toAirport) return 'arrival'
    if (fromAirport && toAirport) return null
  }
  const dep = DEPARTURE_WORDS_RE.test(text)
  const arr = ARRIVAL_WORDS_RE.test(text)
  if (dep && !arr) return 'departure'
  if (arr && !dep) return 'arrival'
  return null
}

export type AirportRowLike = {
  date?: unknown
  fromPoint?: string | null
  toPoint?: string | null
  serviceType?: string | null
}

/** Which way an agenda row drives, or null when it is not an airport road transfer. */
export function airportDirectionOfRow(row: AirportRowLike): AirportDirection | null {
  if (String(row.serviceType ?? '').toUpperCase() === 'FLIGHT') return null
  const fromAirport = AIRPORT_RE.test(String(row.fromPoint ?? ''))
  const toAirport = AIRPORT_RE.test(String(row.toPoint ?? ''))
  if (toAirport && !fromAirport) return 'departure'
  if (fromAirport && !toAirport) return 'arrival'
  return null
}

export type CoverageSource = {
  date?: unknown
  title: string
  /** true when the word check already found this line on some row. */
  textCovered: boolean
}

/** "Hanoi Airport – Hanoi Centre or Vice Versa Transfer": one airport transfer, either way. */
export function isTwoWayAirportTitle(title: string): boolean {
  const text = String(title ?? '')
  return AIRPORT_RE.test(text) && /\bvice[\s-]*versa\b|[↔⇄⇆]/i.test(text)
}

const airportCode = (text: unknown): string | null => airportByName(String(text ?? ''))?.iata ?? null

/**
 * Indexes of `sources` that the word check missed but that an airport row on
 * the same date and in the same direction stands for (either direction for a
 * two-way product, at the same airport).
 */
export function airportCoveredSources(sources: CoverageSource[], rows: AirportRowLike[]): Set<number> {
  type Row = { day: string; dir: AirportDirection; code: string | null; used: boolean }
  const pool: Row[] = []
  for (const row of rows) {
    const dir = airportDirectionOfRow(row)
    const day = dayOf(row.date)
    if (!dir || !day) continue
    pool.push({ day, dir, code: airportCode(dir === 'arrival' ? row.fromPoint : row.toPoint), used: false })
  }

  type Line = { idx: number; day: string; dir: AirportDirection | 'either'; code: string | null; textCovered: boolean; done: boolean }
  const lines: Line[] = []
  sources.forEach((s, idx) => {
    const dir = isTwoWayAirportTitle(s.title) ? 'either' as const : airportDirectionOfTitle(s.title)
    const day = dayOf(s.date)
    if (!dir || !day) return
    lines.push({ idx, day, dir, code: airportCode(s.title), textCovered: s.textCovered, done: false })
  })

  const out = new Set<number>()
  const claim = (textCovered: boolean, fits: (l: Line, r: Row) => boolean) => {
    for (const l of lines) {
      if (l.done || l.textCovered !== textCovered) continue
      const row = pool.find(r => !r.used && r.day === l.day && fits(l, r))
      if (!row) continue
      row.used = true
      l.done = true
      if (!textCovered) out.add(l.idx)
    }
  }
  const sameWay = (l: Line, r: Row) => l.dir === 'either' || l.dir === r.dir
  const sameAirport = (l: Line, r: Row) => l.code !== null && l.code === r.code
  const maybeSameAirport = (l: Line, r: Row) => l.code === null || r.code === null || l.code === r.code

  // Lines the word check found use up their own rows first, best match first.
  claim(true, (l, r) => sameWay(l, r) && sameAirport(l, r))
  // …a one-way product sold for the opposite trip ("Da Nang Airport to Beach
  // Hotel" on the day the guest leaves from Da Nang) still belongs to that airport.
  claim(true, sameAirport)
  claim(true, (l, r) => sameWay(l, r) && maybeSameAirport(l, r))
  // Then the missed ones.
  claim(false, (l, r) => sameWay(l, r) && sameAirport(l, r))
  claim(false, (l, r) => sameWay(l, r) && (l.dir !== 'either' || maybeSameAirport(l, r)))
  return out
}

// ── Airport rows with no flight ─────────────────────────────────────────────
// The AI prompt asks for a flight line and "Pickup from hotel lobby at [time]
// ([buffer] before departure)" on airport days. With no flight on the booking the
// model makes both up: VN43915's departure read "Pickup from hotel lobby at 10:30
// (3 hours before departure)… Driver assists with check-in baggage" while the
// booking has no flight and the meeting time was (rightly) left blank.

export type AirportSourceText = { date?: unknown; title?: string | null; description?: string | null }

const CLOCK_RE = /\b\d{1,2}[:h]\d{2}\b/i
const INVENTED_SENTENCE_RE = /✈|\bflight\s+(no\.?\s*)?[A-Z0-9]{2}\s?\d{2,4}\b|\b(dep|arr)\s*:|\bbefore\s+(the\s+)?departure\b|\bafter\s+(landing|arrival)\b|\[[^\]]*\]/i

/**
 * Details for an airport row that has no flight to time it from: the confirmed
 * text of that day's airport line going the same way when there is exactly one,
 * otherwise the model's text without the sentences that carry an invented time
 * or flight. Returns the row's own details unchanged when it is not an airport
 * transfer.
 */
export function untimedAirportDetails(
  row: AirportRowLike & { details?: string | null },
  sources: AirportSourceText[],
): string | null {
  const dir = airportDirectionOfRow(row)
  const current = row.details ?? null
  if (!dir) return current

  const day = dayOf(row.date)
  const confirmed = sources.filter(s =>
    day && dayOf(s.date) === day
    && String(s.description ?? '').trim()
    && airportDirectionOfTitle(String(s.title ?? '')) === dir)
  if (confirmed.length === 1) return String(confirmed[0].description).trim()

  if (!current) return current
  const kept = current
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s && !CLOCK_RE.test(s) && !INVENTED_SENTENCE_RE.test(s))
  return kept.length ? kept.join(' ') : null
}
