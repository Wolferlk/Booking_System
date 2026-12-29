/**
 * Hotel changed on the booking → which movement-chart texts must follow.
 *
 * Pure (no database) — the writer is lib/agenda-hotel-name-sync.ts.
 *
 * Rules (conservative — the chart is hand-edited):
 *  - Only movements dated inside the OLD stay (check-in to check-out, both
 *    included) are looked at, and only text that names the old hotel changes.
 *  - From / To / Location / Details: the old name is swapped where it stands, so
 *    the rest of the sentence is kept.
 *  - From / To also follow when they spell the same hotel a little differently
 *    ("Rivendell Kandy" for "Rivendell Hotel Kandy"), or, for a stay that had no
 *    name yet, when they just say "Hotel".
 *  - A hotel removed and another added for the same nights counts as a change.
 *    A hotel removed with nothing in its place changes nothing.
 *  - All swaps are worked out from the original text, so A→B and B→C in one
 *    save never chain into A→C.
 */
import { hotelTokens } from './no-sic-hotels'

export interface HotelStay {
  id: string
  hotel: string | null
  city?: string | null
  checkIn: Date | string
  checkOut: Date | string
}

export interface ChartRow {
  id: string
  date: Date | string
  location: string
  fromPoint: string | null
  toPoint: string | null
  details: string | null
}

export type ChartTextField = 'location' | 'fromPoint' | 'toPoint' | 'details'
export interface ChartRowPatch { id: string; data: Partial<Record<ChartTextField, string>> }

const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10)
const clean = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim()

function prevDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

interface Span { id: string; hotel: string; city: string; from: string; to: string }
const span = (s: HotelStay): Span => ({
  id: s.id, hotel: clean(s.hotel), city: clean(s.city), from: ymd(s.checkIn), to: ymd(s.checkOut),
})
const sleeps = (s: Span, night: string) => s.from <= night && night < s.to

// Built from a string: the project's TypeScript target rejects the `u` flag on a literal.
const WORDS = new RegExp('[\\p{L}\\p{N}]+', 'gu')

/** Same words in the same order, whatever the case, spacing or punctuation. */
const phraseKey = (s: string) => (s.toLowerCase().match(WORDS) ?? []).join(' ')
const phraseSource = (s: string) => (s.match(WORDS) ?? []).join('[^\\p{L}\\p{N}]+')

/** The name is only the town ("Kandy Hotel" in Kandy): too vague to match loosely. */
function onlyNamesTheCity(s: Span): boolean {
  const city = new Set(hotelTokens(s.city))
  return hotelTokens(s.hotel).every(t => city.has(t))
}

/** A From / To point that is this hotel, spelled a little differently. */
function sameHotelPoint(s: Span, point: string): boolean {
  if (!s.hotel) return /^(the |your |guest'?s? )?hotel$/i.test(point)
  if (onlyNamesTheCity(s)) return false
  const need = hotelTokens(s.hotel)
  const have = hotelTokens(point)
  const city = new Set(hotelTokens(s.city))
  return need.length > 0 && need.every(t => have.includes(t))
    && have.every(t => need.includes(t) || city.has(t))
}

/** Each hotel change the save made, as "Old → New" (for messages and logs). */
export function hotelNameChanges(before: HotelStay[], after: HotelStay[]): string[] {
  const { olds, successors } = pair(before, after)
  const out: string[] = []
  for (const o of olds) {
    for (const n of successors(o)) {
      if (n.hotel && n.hotel !== o.hotel) out.push(`${o.hotel || 'Hotel'} → ${n.hotel}`)
    }
  }
  return Array.from(new Set(out))
}

function pair(before: HotelStay[], after: HotelStay[]) {
  const olds = before.map(span)
  const news = after.map(span)
  const oldIds = new Set(olds.map(o => o.id))
  const added = news.filter(n => !oldIds.has(n.id))
  /** What an old stay became: the same row, else the new rows sharing a night with it. */
  const successors = (o: Span): Span[] => {
    const kept = news.find(n => n.id === o.id)
    return kept ? [kept] : added.filter(n => n.from < o.to && o.from < n.to)
  }
  return { olds, news, successors }
}

export function planHotelNameSync(before: HotelStay[], after: HotelStay[], rows: ChartRow[]): ChartRowPatch[] {
  if (!hotelNameChanges(before, after).length) return []
  const { olds, news, successors } = pair(before, after)

  // Every hotel name in play, longest first: "Sunrise" is then never swapped
  // inside "Sunrise Nha Trang", and a text already showing the new name stays.
  const names = Array.from(new Set([...olds, ...news].map(s => s.hotel).filter(h => phraseKey(h))))
    .sort((a, b) => phraseKey(b).length - phraseKey(a).length)
  const anyName = names.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(phraseSource).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
    : null

  const patches: ChartRowPatch[] = []
  for (const row of rows) {
    const d = ymd(row.date)
    const here = olds.filter(o => o.from <= d && d <= o.to)
    if (!here.length) continue

    /** The new name for whichever of today's old stays `is` accepts, or null to leave the text. */
    const swap = (is: (o: Span) => boolean, night: string): string | null => {
      const hits = here.filter(is)
      const old = hits.find(o => sleeps(o, night)) ?? hits[0]
      if (!old) return null
      const next = successors(old)
      const to = next.find(n => sleeps(n, night))
        ?? next.find(n => n.from <= d && d <= n.to)
      return to?.hotel && to.hotel !== old.hotel ? to.hotel : null
    }

    const data: ChartRowPatch['data'] = {}
    for (const field of ['location', 'fromPoint', 'toPoint', 'details'] as const) {
      const text = row[field]
      if (!text?.trim()) continue
      // Leaving from where they woke up; everything else is about tonight's hotel.
      const night = field === 'fromPoint' ? prevDay(d) : d
      const isPoint = field === 'fromPoint' || field === 'toPoint'

      let named = false
      let next = anyName
        ? text.replace(anyName, hit => {
            named = true
            const key = phraseKey(hit)
            // In running text a hotel called just "Kandy" is usually the town.
            return swap(o => phraseKey(o.hotel) === key && (isPoint || !onlyNamesTheCity(o)), night) ?? hit
          })
        : text
      if (!named && isPoint) next = swap(o => sameHotelPoint(o, clean(text)), night) ?? text
      if (next !== text) data[field] = next
    }
    if (Object.keys(data).length) patches.push({ id: row.id, data })
  }
  return patches
}
