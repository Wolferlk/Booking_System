/**
 * AppleSystem vehicle code → what the vehicle actually is.
 *
 * WHAT THE CODE MEANS. A quotation's `transport.vehicle.vehicle_type` (e.g. "981"
 * on IS 49675) is NOT an `apple_vehicle_type` id — that table stops at ~69. It is
 * the id of an `apple_vehicle_rate` row (Apple's `Transport.php`:
 * `$TransportRates['vehicle']['vehicle_type'] = $VehicleType->ID`, where
 * `$VehicleType` is a `Vehicle` = `apple_vehicle_rate`). That row is one vehicle
 * on one pax band in one country:
 *
 *   apple_vehicle_rate.ID       981            ← the code in the quote
 *   apple_vehicle_rate.vehicle  → apple_vehicle_type.ID → name ("Van (F/R)")
 *   pax_min / pax_max           the party size this vehicle was picked for
 *   rate                        per-km rate, Apple's own currency (LKR for SL)
 *   bata                        driver's daily allowance, same currency
 *
 * The quote itself carries rate/bata/paging already converted to the quote
 * currency (LKR 78 → USD 0.236), which is why it looks like a decimal.
 *
 * HOW IT IS RESOLVED. Apple exposes the catalogue only as
 * `GET /api/content/vehicle?country=` — 15 rows a page, ordered by id, no id
 * filter, 1,000+ rows for Sri Lanka. The old `vehicleMap()` read page 1 only, so
 * any id past ~15 came back as a bare "#981". This searches the pages (gallop,
 * then halve — ~7 reads) and keeps every row it sees. Same approach as the
 * n8n project's `apple-vehicle-catalog.js`.
 *
 * Read-only and NEVER throws: a failure is a missing name, not an error.
 */
import { getVehicleCatalogPage } from './applesystem'

export interface AsVehicleRow {
  /** apple_vehicle_rate.ID — the code a quotation stores. */
  id: number
  /** apple_vehicle_type.ID */
  typeId: number | null
  name: string | null
  paxMin: number | null
  paxMax: number | null
  /** Per-km rate in Apple's own currency (LKR for Sri Lanka). */
  rate: number | null
  bata: number | null
  country: string | null
}

/** Apple's country ids, as the content API wants them. */
export const AS_COUNTRY_ID_BY_OPERATION: Record<string, string> = {
  SRILANKA: '62',
  VIETNAM: '256',
  SINGAPORE: '64',
  MALAYSIA: '63',
  SINGAPORE_MALAYSIA: '64',
}

const MAX_PAGE_READS = 16
const MISS_TTL_MS = 10 * 60 * 1000
const ROW_TTL_MS = 12 * 60 * 60 * 1000
const DEFAULT_DEADLINE_MS = 9000

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || String(v).trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function toRow(raw: Record<string, unknown>): AsVehicleRow | null {
  const id = num(raw.id ?? raw.ID)
  if (id === null || id <= 0) return null
  return {
    id,
    typeId: num(raw.vehicle_type),
    name: String(raw.vehicle_name ?? '').trim() || null,
    paxMin: num(raw.pax_min),
    paxMax: num(raw.pax_max),
    rate: num(raw.rate),
    bata: num(raw.bata),
    country: raw.country != null ? String(raw.country) : null,
  }
}

/** Apple's own dropdown wording: "Van (F/R) (4 - 4)". */
export function asVehicleLabel(row: Pick<AsVehicleRow, 'name' | 'paxMin' | 'paxMax'> | null): string | null {
  if (!row?.name) return null
  if (row.paxMin == null || row.paxMax == null) return row.name
  return `${row.name} (${row.paxMin} - ${row.paxMax})`
}

// ── in-process state (survives across requests in one server process) ──────
const rows = new Map<string, { at: number; row: AsVehicleRow }>()
const misses = new Map<string, number>()
const inFlight = new Map<string, Promise<AsVehicleRow | null>>()
/** country → page → [first id, last id]; plus the first page known empty. */
const pageIndex = new Map<string, { bounds: Map<number, [number, number]>; emptyFrom: number }>()

const keyOf = (country: string, id: number) => `${country}:${id}`

function indexFor(country: string) {
  let idx = pageIndex.get(country)
  if (!idx) { idx = { bounds: new Map(), emptyFrom: Infinity }; pageIndex.set(country, idx) }
  return idx
}

async function readPage(country: string, page: number): Promise<AsVehicleRow[]> {
  const list = (await getVehicleCatalogPage(country, page)).map(toRow).filter((r): r is AsVehicleRow => !!r)
  const now = Date.now()
  for (const r of list) rows.set(keyOf(country, r.id), { at: now, row: r })
  const idx = indexFor(country)
  if (!list.length) idx.emptyFrom = Math.min(idx.emptyFrom, page)
  else idx.bounds.set(page, [list[0].id, list[list.length - 1].id])
  return list
}

function cached(key: string): AsVehicleRow | null | undefined {
  const hit = rows.get(key)
  if (hit && Date.now() - hit.at < ROW_TTL_MS) return hit.row
  const missUntil = misses.get(key)
  if (missUntil && Date.now() < missUntil) return null
  return undefined
}

/**
 * Find one id among pages ordered by id. Every answer comes from a row whose id
 * matches exactly; an unordered or incomplete catalogue ends with null, never a
 * neighbouring vehicle.
 */
async function search(country: string, id: number, key: string): Promise<AsVehicleRow | null> {
  const idx = indexFor(country)
  let low = 0
  let high = idx.emptyFrom
  for (const [page, [first, last]] of Array.from(idx.bounds)) {
    if (last < id) low = Math.max(low, page)
    else if (first > id) high = Math.min(high, page)
    else { misses.set(key, Date.now() + MISS_TTL_MS); return null }
  }

  let reads = 0
  while (reads < MAX_PAGE_READS && low + 1 < high) {
    const page = high === Infinity ? Math.max(1, low * 2) : Math.floor((low + high) / 2)
    const list = await readPage(country, page)
    reads++
    const hit = rows.get(key)
    if (hit) return hit.row
    if (!list.length) { high = Math.min(high, page); continue }
    const first = list[0].id
    const last = list[list.length - 1].id
    if (id < first) high = Math.min(high, page)
    else if (id > last) low = Math.max(low, page)
    else break
  }
  misses.set(key, Date.now() + MISS_TTL_MS)
  return null
}

/**
 * The catalogue row for one AppleSystem vehicle code, or null.
 * Gives up on the ANSWER after `deadlineMs`; the search keeps going and fills
 * the cache, so the next page load has it.
 */
export async function resolveAsVehicle(
  countryId: string | number | null | undefined,
  vehicleId: string | number | null | undefined,
  { deadlineMs = DEFAULT_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<AsVehicleRow | null> {
  const country = String(countryId ?? '').trim()
  const id = Number(vehicleId)
  if (!/^\d+$/.test(country) || !Number.isInteger(id) || id <= 0) return null
  const key = keyOf(country, id)

  const known = cached(key)
  if (known !== undefined) return known

  let job = inFlight.get(key)
  if (!job) {
    job = search(country, id, key)
      .catch((err) => {
        console.warn(`[as-vehicle-catalog] lookup ${key} failed: ${(err as Error)?.message}`)
        return null
      })
      .finally(() => { inFlight.delete(key) })
    inFlight.set(key, job)
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, deadlineMs))
    ;(timer as { unref?: () => void }).unref?.()
  })
  try {
    return await Promise.race([job, deadline])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
