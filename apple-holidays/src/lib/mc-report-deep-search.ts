/**
 * MC Report deep search — the one rule for "does this movement contain the
 * text?". The page's search box and the automated MC reports both use it, so
 * an automation saved with "phu quoc" sends the same rows the desk saw.
 */
import { mealPrefsText, bookingRequestsText, type McMealPref, type McBookingRequest } from '@/lib/mc-report-fields'

/** The slice of a chart row deep search reads — the page's row type satisfies it. */
export interface DeepSearchRow {
  location: string | null
  fromPoint: string | null
  toPoint: string | null
  details: string | null
  mealPlan?: string | null
  meetingTime?: string | null
  vendor?: string | null
  driverName?: string | null
  guideName?: string | null
  tourVendorName?: string | null
  vehicleType?: string | null
  vehiclePlate?: string | null
  leadGuest?: string | null
  leadGuestPhone?: string | null
  guestWhatsapp?: string | null
  agent?: string | null
  vnCode: string
  isNumber?: string | null
  agentBookingId?: string | null
  vehicleTypeHint?: { value: string } | null
  flights?: { flightNo: string; fromApt: string; toApt: string; airline?: string | null }[]
  mealPrefs?: McMealPref[] | null
  bookingRequests?: McBookingRequest[] | null
  mcDetails?: { specialRequest?: unknown } | null
  isHotelOnlyBooking?: boolean
  bookingStatus?: string | null
  cancelReason?: string | null
  cancelRequestedBy?: string | null
}

/** Every text a deep search looks in, in the order the page lists them. */
export function deepSearchFields(row: DeepSearchRow): (string | null | undefined)[] {
  return [
    row.location, row.fromPoint, row.toPoint, row.details,
    row.mealPlan, row.meetingTime, row.vendor, row.driverName,
    row.guideName, row.tourVendorName,
    row.vehicleType, row.vehiclePlate, row.leadGuest, row.leadGuestPhone, row.guestWhatsapp, row.agent,
    row.vnCode, row.isNumber, row.agentBookingId,
    row.vehicleTypeHint?.value,
    (row.flights ?? []).map(f => `${f.flightNo} ${f.fromApt} ${f.toApt} ${f.airline ?? ''}`).join(' ') || null,
    mealPrefsText(row.mealPrefs ?? undefined) || null,
    bookingRequestsText(row.bookingRequests ?? undefined) || null,
    row.mcDetails?.specialRequest != null ? String(row.mcDetails.specialRequest) : null,
    // Searchable by name: typing "hotel only" pulls up every accommodation-only
    // file, which is the fastest way to answer "who has no tour this week?"
    row.isHotelOnlyBooking ? 'hotel only booking accommodation only' : null,
    // Same trick for the approval queue: "cancel pending" pulls up every file
    // waiting on accounts, and the reason text is searchable with it.
    String(row.bookingStatus ?? '') === 'PENDING_CANCELLATION'
      ? `requested to cancel cancel pending cancellation approval ${row.cancelReason ?? ''} ${row.cancelRequestedBy ?? ''}`
      : null,
  ]
}

/** `q` is already trimmed and lower-cased. */
export function rowMatchesDeep(row: DeepSearchRow, q: string): boolean {
  return deepSearchFields(row).some(v => v?.toLowerCase().includes(q))
}
