/**
 * Booking mail thread — reading the facts out of a confirmation email.
 *
 * Pure functions only (no database, no Graph), so the parser runs the same on
 * the server and can be checked against a saved email by hand. The format it
 * knows best is the Apple System "TOUR CONFIRMATION" voucher the ERP imports:
 *
 *   Flight      6E1633 IndiGo · 11 Feb 2027 · DEL 12:20 → HAN 18:05<br>…
 *   Hotels      <td>Hanoi<br><i>Feb 11, 2027 - Feb 13, 2027</i></td><td>Bonne Nuit…</td><td>2</td>…
 *   Programme   DAY 1 - Feb 11, 2027 : Hanoi  …text…
 *
 * Anything it cannot recognise is simply left out — a check that finds nothing
 * says "not in this mail", it never invents a mismatch.
 */

export interface MailFlight {
  no: string
  airline: string
  /** YYYY-MM-DD */
  date: string | null
  from: string
  dep: string
  to: string
  arr: string
}

export interface MailHotel {
  city: string
  name: string
  /** YYYY-MM-DD */
  checkIn: string | null
  checkOut: string | null
  nights: number | null
  room: string
  meal: string
}

export interface MailDay {
  n: number
  /** YYYY-MM-DD */
  date: string | null
  title: string
  text: string
}

export interface MailFacts {
  flights: MailFlight[]
  hotels: MailHotel[]
  days: MailDay[]
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10,
  november: 11, december: 12,
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "Feb 11, 2027" · "11 Feb 2027" · "2027-2 -11" → "2027-02-11"; null when unreadable. */
export function parseLooseDate(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim().replace(/\s+/g, ' ')
  if (!s) return null
  let m = s.match(/^(\d{4})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})/)
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/)
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(+m[2])}`
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/)
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(+m[1])}`
  return null
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rarr;/gi, '→')
    .replace(/&middot;/gi, '·')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
}

/** Visible text of an HTML email, one line per row / paragraph / line break. */
export function htmlToLines(html: string): string[] {
  const s = decodeEntities(
    String(html ?? '')
      .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(tr|p|div|li|h[1-6]|table|td|th|strong|b)>/gi, m => (/strong|b>/i.test(m) ? ' ' : '\n'))
      .replace(/<[^>]+>/g, ' '),
  )
  return s.split('\n').map(l => l.replace(/[\s\u00a0]+/g, ' ').trim()).filter(Boolean)
}

/** Cells of every innermost table row — nested layout tables are skipped over. */
function tableRows(html: string): string[][] {
  const rows: string[][] = []
  const rowRe = /<tr\b(?:(?!<tr\b)[\s\S])*?<\/tr>/gi
  for (const row of String(html ?? '').match(rowRe) ?? []) {
    const cells = Array.from(row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi), m =>
      decodeEntities(m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
        .split('\n').map(x => x.replace(/[\s\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n'))
    if (cells.length) rows.push(cells)
  }
  return rows
}

const FLIGHT_RE =
  /^([A-Z0-9]{2})\s?(\d{1,4}[A-Z]?)\s+(.*?)\s*[^\w\s]*\s*(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\s*[^\w\s]*\s*([A-Z]{3})\s+(\d{1,2}:\d{2})\s*[^\w\s:]{0,3}\s*([A-Z]{3})\s+(\d{1,2}:\d{2})/

function parseFlights(lines: string[]): MailFlight[] {
  const out: MailFlight[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    const m = line.match(FLIGHT_RE)
    if (!m) continue
    // The two-character code must hold a letter: "12 3456" is not a flight.
    if (!/[A-Z]/.test(m[1])) continue
    const no = `${m[1]}${m[2]}`.toUpperCase()
    const date = parseLooseDate(m[4])
    const key = `${no}|${date}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      no,
      // Drops the "·" separator (and its mangled forms) the voucher puts after the airline.
      airline: m[3].replace(/[^A-Za-z0-9\u00C0-\u024F\s&.'-]+/g, ' ').replace(/\s+/g, ' ').trim(),
      date,
      from: m[5], dep: m[6], to: m[7], arr: m[8],
    })
  }
  return out
}

const RANGE_RE = /([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})\s*[-–to]+\s*([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})/

function parseHotels(html: string): MailHotel[] {
  const out: MailHotel[] = []
  for (const cells of tableRows(html)) {
    if (cells.length < 2) continue
    const m = cells[0].match(RANGE_RE)
    if (!m) continue
    const name = (cells[1] ?? '').replace(/\n/g, ' ').trim()
    if (!name || name.length > 160) continue
    const nights = Number.parseInt(cells[2] ?? '', 10)
    out.push({
      city: cells[0].slice(0, m.index).replace(/\n/g, ' ').trim(),
      name,
      checkIn: parseLooseDate(m[1]),
      checkOut: parseLooseDate(m[2]),
      nights: Number.isFinite(nights) ? nights : null,
      room: (cells[3] ?? '').replace(/^-$/, '').trim(),
      meal: (cells[4] ?? '').replace(/^-$/, '').trim(),
    })
  }
  return out
}

/** Where the day programme stops: sign-offs and boilerplate after the last day. */
const DAY_END_RE = /\b(Thank you|Thanks? (and|&) regards|Best regards|Warm regards|Kind regards|Yours sincerely|Terms and Conditions|Above Package (Includes|Excludes))\b/i

function parseDays(lines: string[]): MailDay[] {
  const text = lines.join('\n')
  const re = /DAY\s*(\d{1,2})\s*[-–:]\s*([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4})\s*:?\s*/gi
  const hits = Array.from(text.matchAll(re))
  const out: MailDay[] = []
  hits.forEach((m, i) => {
    const start = (m.index ?? 0) + m[0].length
    const end = i + 1 < hits.length ? hits[i + 1].index ?? text.length : text.length
    let body = text.slice(start, end)
    const stop = body.search(DAY_END_RE)
    if (stop > 0) body = body.slice(0, stop)
    const [first = '', ...rest] = body.split('\n').map(l => l.trim()).filter(Boolean)
    out.push({
      n: Number(m[1]),
      date: parseLooseDate(m[2]),
      title: first.slice(0, 140),
      text: rest.join(' ').replace(/\s+/g, ' ').trim().slice(0, 900),
    })
  })
  // A voucher repeated in a quoted reply lists every day twice — keep the first.
  const seen = new Set<string>()
  return out.filter(d => {
    const k = `${d.n}|${d.date}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export function extractMailFacts(html: string): MailFacts {
  const lines = htmlToLines(html)
  return {
    flights: parseFlights(lines),
    hotels: parseHotels(html),
    days: parseDays(lines),
  }
}

// ─── Comparing with the booking ──────────────────────────────────────────────

export type CheckStatus = 'ok' | 'warn' | 'info'

export interface MailCheck {
  key: string
  label: string
  status: CheckStatus
  detail: string
}

export const normFlightNo = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

const HOTEL_NOISE = new Set([
  'hotel', 'hotels', 'resort', 'resorts', 'spa', 'the', 'and', 'own', 'arrangement', 'holidays', 'holiday',
  'selections', 'selection', 'suites', 'suite', 'boutique', 'villa', 'villas', 'inn', 'by', 'of', 'at', 'room',
])

function hotelTokens(name: string): string[] {
  return String(name ?? '').toLowerCase().replace(/\(.*?\)/g, ' ').split(/[^a-z0-9]+/)
    .filter(t => t.length >= 3 && !HOTEL_NOISE.has(t))
}

/** Same hotel when the distinctive words overlap (name spellings differ between systems). */
export function sameHotel(a: string, b: string): boolean {
  const ta = hotelTokens(a)
  const tb = new Set(hotelTokens(b))
  if (!ta.length || !tb.size) return false
  const hit = ta.filter(t => tb.has(t)).length
  return hit >= Math.min(2, ta.length, tb.size)
}

export const isOwnArrangementHotel = (name: string) => /own\s*arrangement/i.test(name)
