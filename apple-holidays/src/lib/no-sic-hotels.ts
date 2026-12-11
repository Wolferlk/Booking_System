/**
 * Hotels with no SIC pickup (QA #24, 2026-12-11).
 *
 * Some hotels are outside every SIC tour / SIC transfer pickup zone: the shared
 * coach does not stop there. The desk keeps them in Settings → "Hotels with no
 * SIC" (one JSON row in `system_settings`, key `no_sic_hotels`, no SQL), and
 * the agenda editor does not offer "SIC Tour" / "SIC Transfer" on a movement
 * at such a hotel. "Private Transfer + SIC Tour" stays: that is how a guest
 * from one of these hotels still joins the shared tour.
 *
 * Which hotel a movement is "at": the stay that covers the movement's date
 * (check-in ≤ date < check-out, else the stay checking out that day), or a
 * listed hotel named in its From / To point.
 *
 * Pure — used by the Settings card and the agenda page alike.
 */

export const NO_SIC_HOTELS_KEY = 'no_sic_hotels'

/** The service types that pick the guest up with the shared coach. */
export const SIC_PICKUP_TYPES = ['SIC_TOUR', 'SIC_TRANSFER'] as const

export interface NoSicHotel {
  id: string
  /** Hotel name as the desk writes it, e.g. "Vinpearl Resort & Spa Phu Quoc". */
  hotel: string
  /** Optional: city / area, shown only. */
  city: string
  /** Optional: why (e.g. "outside Old Quarter pickup zone"). */
  note: string
  enabled: boolean
}

export interface NoSicHotelSettings {
  enabled: boolean
  hotels: NoSicHotel[]
}

export const DEFAULT_NO_SIC_HOTELS: NoSicHotelSettings = { enabled: true, hotels: [] }

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function parseNoSicHotels(raw: string | null | undefined): NoSicHotelSettings {
  if (!raw) return DEFAULT_NO_SIC_HOTELS
  try {
    const v = JSON.parse(raw) as Partial<NoSicHotelSettings> | null
    const list = Array.isArray(v?.hotels) ? v!.hotels : []
    return {
      enabled: v?.enabled !== false,
      hotels: list
        .map((h, i) => ({
          id: str(h?.id, 40) || `h${i + 1}`,
          hotel: str(h?.hotel),
          city: str(h?.city, 80),
          note: str(h?.note, 300),
          enabled: h?.enabled !== false,
        }))
        .filter(h => h.hotel),
    }
  } catch {
    return DEFAULT_NO_SIC_HOTELS
  }
}

/** Words that say nothing about WHICH hotel it is. */
const GENERIC = new Set([
  'hotel', 'hotels', 'resort', 'resorts', 'spa', 'and', 'the', 'by', 'a', 'an', 'of', 'at', 'in', '&',
])

/** Lower-case, no accents (Vietnamese ones too), no punctuation, generic words dropped. */
export function hotelTokens(text: string | null | undefined): string[] {
  return String(text ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(w => w && !GENERIC.has(w))
}

/**
 * Does `text` name the listed hotel? Every meaningful word of the listed name
 * must be there, so "Vinpearl Resort & Spa Phu Quoc" matches "Vinpearl Phu Quoc
 * Resort and Spa" but "Vinpearl Nha Trang" does not.
 */
export function namesHotel(listed: string, text: string | null | undefined): boolean {
  const need = hotelTokens(listed)
  if (!need.length) return false
  const have = new Set(hotelTokens(text))
  return need.every(w => have.has(w))
}

export interface StayLike { hotel: string; checkIn: string; checkOut: string }
export interface MovementLike { date: string; fromPoint?: string | null; toPoint?: string | null }

const day = (s: string | null | undefined) => String(s ?? '').slice(0, 10)

/** The listed no-SIC hotel this movement is at, or null. */
export function noSicHotelFor(row: MovementLike, stays: StayLike[], settings: NoSicHotelSettings): NoSicHotel | null {
  if (!settings.enabled) return null
  const listed = settings.hotels.filter(h => h.enabled && h.hotel)
  if (!listed.length) return null
  const d = day(row.date)
  const staying = d
    ? stays.find(s => day(s.checkIn) <= d && d < day(s.checkOut)) ?? stays.find(s => day(s.checkOut) === d)
    : undefined
  const texts = [staying?.hotel, row.fromPoint, row.toPoint].filter((t): t is string => !!t && !!t.trim())
  for (const h of listed) if (texts.some(t => namesHotel(h.hotel, t))) return h
  return null
}

export const isSicPickupType = (v: string | null | undefined) => (SIC_PICKUP_TYPES as readonly string[]).includes(String(v ?? ''))
