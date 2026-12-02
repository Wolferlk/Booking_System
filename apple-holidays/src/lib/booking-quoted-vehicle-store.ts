/**
 * The vehicle a booking was SOLD on, kept in OPS (`booking_quoted_vehicles`).
 *
 * Written when an AppleSystem booking is created (`importMappedBooking`) and on
 * every re-sync (`syncBookingFromAs`), from the quote that is already in hand —
 * no extra quote read. The code is named from Apple's vehicle catalogue
 * (as-vehicle-catalog.ts); if the catalogue is slow the code is still saved
 * with `resolved = false` and the booking page names it later.
 *
 * Writes only its own one row per booking (upsert by bookingRef). NEVER throws:
 * a failure here is logged and the import carries on — including when the
 * table has not been created yet (prisma/sql/2026-12-02-booking-quoted-vehicles.sql).
 */
import { prisma } from './prisma'
import { resolveAsVehicle, asVehicleLabel, AS_COUNTRY_ID_BY_OPERATION, type AsVehicleRow } from './as-vehicle-catalog'
import type { MappedQuotedVehicle } from './as-booking-map'

export interface StoredQuotedVehicle {
  bookingRef: string
  source: string
  quotationNo: string | null
  revision: number | null
  vehicleCode: string
  countryId: string | null
  vehicleName: string | null
  label: string
  typeId: number | null
  paxMin: number | null
  paxMax: number | null
  distanceKm: number | null
  quoteCurrency: string | null
  ratePerKm: number | null
  bata: number | null
  paging: number | null
  catalogueCurrency: string | null
  cataloguePerKm: number | null
  catalogueBata: number | null
  resolved: boolean
  updatedAt: Date
}

/** How long import waits for the catalogue before saving the bare code. */
const IMPORT_RESOLVE_MS = 8000

const tag = (ref: string) => `[quoted-vehicle] ${ref}`

/** Missing table (SQL not applied yet) — log once, not on every import. */
let missingTableLogged = false
function logFailure(ref: string, action: string, err: unknown) {
  const msg = (err as Error)?.message ?? String(err)
  if (/booking_quoted_vehicles|P2021|doesn't exist/i.test(msg)) {
    if (!missingTableLogged) {
      missingTableLogged = true
      console.warn(`[quoted-vehicle] table booking_quoted_vehicles is missing — run prisma/sql/apply-booking-quoted-vehicles.sh. Not saving until then.`)
    }
    return
  }
  console.error(`${tag(ref)}: ${action} failed:`, msg)
}

export function countryIdFor(v: { countryId: string | null } | null, operationCountry: string | null | undefined): string | null {
  return v?.countryId ?? (operationCountry ? AS_COUNTRY_ID_BY_OPERATION[operationCountry] ?? null : null)
}

/** Insert or replace a booking's quoted vehicle. Never throws. */
export async function upsertQuotedVehicle(row: Omit<StoredQuotedVehicle, 'updatedAt'>): Promise<boolean> {
  try {
    const { bookingRef, ...data } = row
    await prisma.bookingQuotedVehicle.upsert({
      where: { bookingRef },
      create: { bookingRef, ...data },
      update: data,
    })
    return true
  } catch (err) {
    logFailure(row.bookingRef, 'save', err)
    return false
  }
}

/** The stored quoted vehicle, or null (none saved / table missing). Never throws. */
export async function getStoredQuotedVehicle(bookingRef: string): Promise<StoredQuotedVehicle | null> {
  try {
    return await prisma.bookingQuotedVehicle.findUnique({
      where: { bookingRef },
      select: {
        bookingRef: true, source: true, quotationNo: true, revision: true, vehicleCode: true, countryId: true,
        vehicleName: true, label: true, typeId: true, paxMin: true, paxMax: true, distanceKm: true,
        quoteCurrency: true, ratePerKm: true, bata: true, paging: true,
        catalogueCurrency: true, cataloguePerKm: true, catalogueBata: true, resolved: true, updatedAt: true,
      },
    })
  } catch (err) {
    logFailure(bookingRef, 'read', err)
    return null
  }
}

/** Build the stored row from the quote's vehicle + its catalogue entry. */
export function quotedVehicleRow(
  bookingRef: string,
  v: MappedQuotedVehicle,
  cat: AsVehicleRow | null,
  extra: { countryId: string | null; quotationNo: string | null; revision: number | null },
): Omit<StoredQuotedVehicle, 'updatedAt'> {
  return {
    bookingRef,
    source: 'applesystem',
    quotationNo: extra.quotationNo || null,
    revision: extra.revision,
    vehicleCode: v.code,
    countryId: extra.countryId,
    vehicleName: cat?.name ?? null,
    label: (asVehicleLabel(cat) ?? `AppleSystem vehicle #${v.code}`).slice(0, 255),
    typeId: cat?.typeId ?? null,
    paxMin: cat?.paxMin ?? null,
    paxMax: cat?.paxMax ?? null,
    distanceKm: v.distanceKm,
    quoteCurrency: v.quoteCurrency,
    ratePerKm: v.perKm,
    bata: v.bata,
    paging: v.paging,
    catalogueCurrency: v.catalogueCurrency ?? (extra.countryId === '62' ? 'LKR' : null),
    cataloguePerKm: cat?.rate ?? null,
    catalogueBata: cat?.bata ?? null,
    resolved: !!cat,
  }
}

/**
 * Save the vehicle a just-imported / just-synced AppleSystem booking was quoted
 * on. Uses the mapped quote's vehicle; does nothing when the quote sells none.
 * Never throws.
 */
export async function saveQuotedVehicleFromMapped(
  bookingRef: string,
  mapped: {
    quotedVehicle?: MappedQuotedVehicle | null
    operationCountry?: string | null
    source?: { quotationNo?: string | null; revision?: number | null }
  },
  operationCountry?: string | null,
): Promise<void> {
  const v = mapped.quotedVehicle
  if (!v) return
  try {
    const countryId = countryIdFor(v, operationCountry ?? mapped.operationCountry)
    const cat = await resolveAsVehicle(countryId, v.code, { deadlineMs: IMPORT_RESOLVE_MS })
    // Keep a name we already have when the catalogue is slow this time and
    // the code has not changed.
    if (!cat) {
      const prev = await getStoredQuotedVehicle(bookingRef)
      if (prev && prev.resolved && prev.vehicleCode === v.code) {
        await upsertQuotedVehicle({
          ...prev,
          quotationNo: mapped.source?.quotationNo || prev.quotationNo,
          revision: mapped.source?.revision ?? prev.revision,
          distanceKm: v.distanceKm,
          quoteCurrency: v.quoteCurrency,
          ratePerKm: v.perKm,
          bata: v.bata,
          paging: v.paging,
        })
        return
      }
    }
    const ok = await upsertQuotedVehicle(quotedVehicleRow(bookingRef, v, cat, {
      countryId,
      quotationNo: mapped.source?.quotationNo ?? null,
      revision: mapped.source?.revision ?? null,
    }))
    if (ok) console.log(`${tag(bookingRef)}: saved vehicle ${v.code}${cat ? ` = ${asVehicleLabel(cat)}` : ' (name pending)'}`)
  } catch (err) {
    logFailure(bookingRef, 'capture', err)
  }
}
