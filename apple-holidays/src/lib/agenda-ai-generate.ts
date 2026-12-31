/**
 * AI movement-chart generation — the one place a chart is built from a booking.
 *
 * Moved out of POST /api/bookings/[ref]/agenda/generate so the same generation
 * can run with no browser open: the agenda auto-generate sweep
 * (lib/agenda-auto-generate.ts) builds a new booking's chart about a minute
 * after it lands, instead of waiting for someone to open the agenda page.
 *
 * Pure read + OpenAI call: it returns the items and never writes the chart.
 * The caller decides how to save them.
 */
import { prisma } from '@/lib/prisma'
import { SERVICE_TYPE_VALUES, isSicType } from '@/lib/service-types'
import { applySicTimings } from '@/lib/sic-timing-rules'
import { loadSicTimingSettings } from '@/lib/sic-timing-rules-server'
import { to12h } from '@/lib/clock-time'
import openai from '@/lib/openai'
import fs from 'fs'
import path from 'path'
import { applySriLankaMovementDefaults } from '@/lib/agenda-sri-lanka-rules'
import { dedupeAgendaItems } from '@/lib/agenda-dedupe'
import { detectLeisureDay } from '@/lib/leisure-day'
import { leisureAutoEnabled } from '@/lib/leisure-auto'
import { hasVehicleMovement, isLeisureTitle, isSharedTitle, hasSharedSignal, SHARED_SERVICE_RE, PRIVATE_SERVICE_RE, applyOwnArrangementDays, sellsTransfersByLine } from '@/lib/agenda-service-type'
import { isUntimedAirportTransfer, linkFlight, type LinkableAgendaItem, type LinkableFlight } from '@/lib/agenda-flight-link'
import { airportExceptionText, durationWords } from '@/lib/flight-pickup-rules'
import { loadFlightPickupRules } from '@/lib/flight-pickup-rules-server'
import { fillConfirmationDescriptions } from '@/lib/agenda-confirmation-fill'
import { splitRouteLabel } from '@/lib/b2c-booking-map'
import { arrangeTransferChains, matchLegRows, transferLegsOf, type TransferLeg } from '@/lib/agenda-transfer-chain'
import { isB2cBooking } from '@/lib/booking-source'
import { cityForDate, isTripCity, loadDestinationPlan } from '@/lib/b2c-destination-ai'
import { EMPTY_PRODUCT_DESCRIPTIONS, isSharedRideFor, productDescriptionFor, withProductDescriptions } from '@/lib/b2c-product-description'
import { loadB2cProductDescriptions } from '@/lib/b2c-product-description-server'
import { fixSameDayTimes, fixToursBeforeArrival } from '@/lib/agenda-same-day-times'
import { airportCoveredSources, untimedAirportDetails } from '@/lib/agenda-airport-coverage'
import { alignPickupText } from '@/lib/pickup-text'
import { titleOnlyDetails } from '@/lib/agenda-title-only-details'
import { marksFromList, mergeMarks, ruleOn, type RuleId } from '@/lib/agenda-settings'
import { loadOwnAgendaSettings } from '@/lib/agenda-settings-server'
import { noSicStayFor, noSicStaysSettingKey, noSicSwapFor, parseNoSicStays } from '@/lib/no-sic-stays'

export const dynamic = 'force-dynamic'
const CONDITIONS_PATH = path.join(process.cwd(), 'public', 'Generating_Agenda_conditions.md')

function loadConditions(): string {
  try { return fs.readFileSync(CONDITIONS_PATH, 'utf-8') } catch { return '' }
}

function formatFlight(f: {
  flightNo: string; airline?: string | null
  fromApt: string; depTime: string; toApt: string; arrTime: string
}): string {
  const airline = f.airline ? ` (${f.airline})` : ''
  // 12-hour throughout: the generated text lands straight in the guest-facing
  // movement chart, where "15:45" reads as ambiguous. See lib/clock-time.ts.
  return `✈ Flight ${f.flightNo}${airline} | ${f.fromApt} → ${f.toApt} | Dep: ${to12h(f.depTime)} | Arr: ${to12h(f.arrTime)}`
}

/**
 * Normalise an airport point to "CODE Airport" or "City Airport".
 * - Bare 3-letter IATA code (e.g. "PQC") → "PQC Airport"
 * - City/name without "Airport" → append " Airport"
 * - Already has "Airport" → unchanged
 * - Hotel / pier / non-airport → unchanged
 */
function normaliseAirportPoint(raw: string, isAirport: boolean): string {
  if (!raw || !isAirport) return raw
  const s = raw.trim()
  // Already labelled
  if (/airport/i.test(s)) return s
  // Bare 3-letter IATA code
  if (/^[A-Z]{3}$/.test(s)) return `${s} Airport`
  // Short string that looks like a code with extra chars
  if (/^[A-Z]{3}\b/.test(s)) return `${s} Airport`
  // Full city/country name — just append Airport
  return `${s} Airport`
}

export type GeneratedAgendaItem = {
  serviceType: string
  meetingTime: string | null
  timeFrom: string | null
  timeTo: string | null
  fromPoint?: string | null
  toPoint?: string | null
  mealPlan?: string | null
  date?: unknown
  location?: string | null
  details?: string | null
  isLeisure?: boolean
  [key: string]: unknown
}

export type AgendaGenerateResult =
  | {
      ok: true
      items: GeneratedAgendaItem[]
      confirmationDescriptions: { replaced: number; source: unknown }
    }
  /** `noItinerary`: nothing to build from yet — worth retrying once the itinerary lands. */
  | { ok: false; error: string; status: number; noItinerary?: boolean }

/**
 * Build the movement chart for one booking. `tqDocumentText` is the text of an
 * uploaded TQ / TC file, when there is one; without it the chart is built from
 * the booking's own itinerary, flights and hotels.
 */
export async function generateAgendaForBooking(
  ref: string,
  opts: { tqDocumentText?: string } = {},
): Promise<AgendaGenerateResult> {
  const tqDocumentText = opts.tqDocumentText ?? ''

  const booking = await prisma.booking.findUnique({
    where: { bookingRef: ref },
    include: {
      passengers: true,
      flights:      { orderBy: { date: 'asc' } },
      accommodations: { orderBy: { checkIn: 'asc' } },
      itineraryItems: { orderBy: { dayNo: 'asc' } },
    },
  })
  if (!booking) return { ok: false, error: 'Booking not found', status: 404 }

  // ── B2C destination plan ──────────────────────────────────────────────────
  // The AI's day-by-day city plan made at import (lib/b2c-destination-ai.ts).
  // It decides every row's Location, so a store field like "Negombo" on a
  // Vietnam trip can no longer leak into the chart.
  const isB2c = isB2cBooking(booking.agent)
  // B2C: each product's description exactly as the Aahaas admin dashboard shows
  // it (tbl_lifestyle.lifestyle_description; hotels.hotel_description or
  // Ratehawk's description_struct for hotels). It becomes a Lifestyle or Hotel
  // movement's details; the itinerary's own audit line ("Lifestyle · Product: … · Time: …")
  // still feeds the prompt and the transfer-chain rules, which read it.
  // Read-only, never throws — empty when the store cannot be reached.
  const [destPlan, adminDescriptions] = isB2c
    ? await Promise.all([loadDestinationPlan(booking.bookingRef), loadB2cProductDescriptions(booking)])
    : [null, EMPTY_PRODUCT_DESCRIPTIONS]
  if (isB2c) {
    console.log(`[agenda/generate] ${ref}: ${adminDescriptions.entries.length} admin product description(s), ${adminDescriptions.shared?.length ?? 0} shared-ride line(s) from store order ${adminDescriptions.orderId ?? '—'}`)
  }
  /** What a movement built from this itinerary row should say. */
  const detailTextOf = (row: { title?: string | null; date?: unknown; description?: string | null }): string | null =>
    (isB2c ? productDescriptionFor(adminDescriptions, row) : null) ?? row.description ?? null
  const b2cLocation = (date: string, current?: unknown): string => {
    if (!destPlan) return String(current ?? '')
    if (isTripCity(destPlan, String(current ?? ''))) return String(current)
    return cityForDate(destPlan, date) ?? ''
  }

  // ── Structured booking context ────────────────────────────────────────────
  const structuredData = {
    ...(destPlan && {
      destinationPlan: {
        country: destPlan.operationCountry,
        stops: destPlan.stops.map(s => ({ city: s.city, from: s.from, to: s.to, nights: s.nights })),
        dayCities: destPlan.dayCities,
      },
    }),
    bookingRef:    booking.bookingRef,
    arrivalDate:   booking.arrivalDate,
    departureDate: booking.departureDate,
    paxAdults:     booking.paxAdults,
    paxChildren:   booking.paxChildren,
    accommodations: booking.accommodations.map(a => ({
      hotel: a.hotel, city: a.city,
      checkIn:  new Date(a.checkIn).toISOString().slice(0, 10),
      checkOut: new Date(a.checkOut).toISOString().slice(0, 10),
      nights: a.nights, roomType: a.roomType, mealType: a.mealType,
      // The guest booked this hotel themselves — no transfer is implied by it.
      ownArrangement: a.ownArrangement,
    })),
    flights: booking.flights.map(f => ({
      date:      new Date(f.date).toISOString().slice(0, 10),
      flightNo:  f.flightNo,
      airline:   f.airline,
      fromApt:   f.fromApt,
      depTime:   f.depTime,
      toApt:     f.toApt,
      arrTime:   f.arrTime,
      formatted: formatFlight(f),
    })),
    // Day topics + full descriptions from the Travel Quotation
    itineraryItems: booking.itineraryItems.map(i => ({
      dayNo:       i.dayNo,
      date:        new Date(i.date).toISOString().slice(0, 10),
      title:       i.title,
      description: i.description ?? null,
    })),
  }

  if (!tqDocumentText.trim() && structuredData.itineraryItems.length === 0) {
    return { ok: false, error: 'No itinerary data found — upload a TQ document or process the TC email first', status: 400, noItinerary: true }
  }

  const conditions = loadConditions()
  // Agenda Settings (the gear on the agenda page): which of the rules below run.
  // Every default is the behaviour from before the switches existed.
  const agendaSettings = await loadOwnAgendaSettings()
  const on = (id: RuleId) => ruleOn(agendaSettings, id)
  // Settings → Airport Pickup Timings. Stated in the prompt so the prose
  // agrees, and enforced again on the result below so the times do.
  const pickupRules = await loadFlightPickupRules()
  // Settings → Leisure Days: ON adds the broad rule (a "Day at leisure…" title
  // typed as a transfer still counts). OFF keeps the classic rule only.
  const leisureBroad = await leisureAutoEnabled().catch(() => true)
  const pickupRuleText = `AIRPORT MEETING TIMES (from system settings — these OVERRIDE any other airport timing rule, including the operational rules below):
  - Departure transfer, international flight: meetingTime = depTime − ${durationWords(pickupRules.departureIntlMin)}
  - Departure transfer, domestic flight: meetingTime = depTime − ${durationWords(pickupRules.departureDomesticMin)}
  - Arrival transfer, international flight: meetingTime = arrTime + ${durationWords(pickupRules.arrivalIntlMin)}
  - Arrival transfer, domestic flight: meetingTime = arrTime + ${durationWords(pickupRules.arrivalDomesticMin)}${airportExceptionText(pickupRules)}
  Wherever a details example says "[departure buffer]", write the departure figure above (or the airport exception's figure when one applies).`

  const systemPrompt = `You are a Vietnam/Asia tour operations expert for AppleHolidays (MMT).
Generate a day-by-day movement chart from the booking data provided.
Two data sources are given: structured_booking_data (always) and tq_document_text (if uploaded).

CRITICAL: One day can have ONE OR MORE agenda items (multiple transfers/tours on the same date).
Never collapse multiple movements into one. Read the TQ carefully and extract EVERY transfer,
tour, and movement — even if they are on the same day.

${pickupRuleText}

${conditions ? `OPERATIONAL RULES:\n${conditions}\n` : ''}

════════════════════════════════════════════════════════════════
FIELD DEFINITIONS — READ CAREFULLY:

● "location"  = City or area name ONLY (e.g., "Hanoi", "Da Nang", "Ha Long", "Hoi An",
                "Ho Chi Minh City", "Colombo", "Singapore").
                Do NOT put the activity title here. Just the geographic location name.
                Examples:
                  "Ha Long"          (for a cruise day)
                  "Da Nang"          (for a city tour)
                  "Hanoi"            (for an arrival transfer)
                  "Ninh Binh"        (for a Ninh Binh day trip)
                  "Ho Chi Minh City" (for HCMC departure)

● "fromPoint" = Exact pickup point: hotel name, "CODE Airport", pier name.
● "toPoint"   = For TRANSFERS: exact destination (hotel name, "CODE Airport", pier name).
                For TOURS/ACTIVITIES: copy the COMPLETE verbatim title of the activity/tour
                exactly as it appears in itineraryItems[].title — do NOT shorten, abbreviate,
                or paraphrase. If the TC title says "Full-day Halong Classy Ambrose Cruise Day Tour",
                toPoint must be "Full-day Halong Classy Ambrose Cruise Day Tour" in full.
                Examples:
                  "Full-day Halong Classy Ambrose Cruise Day Tour" (verbatim from TC)
                  "Vin Wonder & Safari Combo tickets & Grand World Transfer" (verbatim from TC)
                  "Ba Na Hills & Golden Bridge Full-day Tour"      (verbatim from TC)
                  "HAN Airport"                                    (for airport transfer)
                NEVER shorten to "Halong Bay Cruise", "Ba Na Hills", or any abbreviated form.
● "details"   = TWO PARTS MERGED INTO ONE PARAGRAPH (see details rules below).
● "mealPlan"  = "B", "L", "D", "BL", "BD", "LD", "BLD" — only when explicitly included.
● "meetingTime" = "HH:MM" — the ACTUAL departure/pickup time of the transport.
                For SIC: exact bus/vehicle departure time.
                For PVT: exact pickup time from hotel.
                Null for OWN_ARRANGEMENT and ACCOMMODATION.
● "serviceType"  = "PVT_TRANSFER" | "SIC_TRANSFER" | "OWN_ARRANGEMENT" | "INTERNAL_TOUR".
                  PVT_TRANSFER = Private Transfer (default when not clearly stated)
                  SIC_TRANSFER = Shared bus/coach (title says "SIC", "Shared", "Sharing" or "Seat-in-coach")
                  OWN_ARRANGEMENT = Guest arranges own transport / free day / leisure
                  INTERNAL_TOUR = Tickets only / entry ticket / activity without transfer
● "timeFrom"    = For SIC_TRANSFER ONLY: earliest time guest should arrive at pickup point
                  (30 minutes BEFORE the bus/vehicle departs = meetingTime minus 30 min).
                  Format "HH:MM". Null for all other service types.
● "timeTo"      = For SIC_TRANSFER ONLY: bus/vehicle departure time (same as meetingTime).
                  Format "HH:MM". Null for all other service types.
                  Example: bus leaves 08:30 → timeFrom="08:00", timeTo="08:30", meetingTime="08:30"

════════════════════════════════════════════════════════════════
DETAILS FIELD — TWO-PART STRUCTURE (MANDATORY):

PART 1 — TQ Description (corrected):
  Take itineraryItem.description verbatim, correct grammar and spelling, improve clarity.
  Preserve all original activities, attractions, and inclusions — do NOT add or remove anything.
  If description is null or empty, use the itinerary title as it stands. Do NOT invent a summary.

PART 2 — Operational / Logistic Info:
  Add: pickup time, exact pickup spot, vehicle type, journey duration, driver instructions,
  drop-off point. For airport days: include the full formatted flight line.
  Only state facts given in the booking data. If no flight is listed for an airport transfer's
  date, write NO flight line and NO pickup time for it (no "Pickup … at HH:MM", no "… before departure").

Merge PART 1 and PART 2 into 3–6 natural sentences in a single paragraph.
The description content comes FIRST, then the logistics at the end.

DETAILS EXAMPLES:
— Airport arrival (PVT):
  "Private airport transfer from [CODE] Airport to [hotel]. ✈ Flight VJ815 (VietJet) | SGN → HAN | Dep: 06:10 | Arr: 08:20.
   Driver will be waiting at the arrivals hall holding a name board. Private air-conditioned car, journey approx. 40 minutes.
   Driver assists with luggage. Check-in at hotel after arrival."

— Airport departure (PVT):
  "Private transfer from [hotel] to [CODE] Airport for departure flight. ✈ Flight VJ123 | HAN → SGN | Dep: 14:30 | Arr: 16:45.
   Pickup from hotel lobby at [meetingTime] ([departure buffer] before departure). Please have passports and boarding documents ready.
   Driver assists with check-in baggage. Drop-off at departures terminal."

— SIC full-day tour (merge description + logistics):
  "Explore Ninh Binh's iconic landscapes: visit Bai Dinh Pagoda (Vietnam's largest pagoda complex),
   take a scenic boat ride through Trang An's karst caves, and hike to the panoramic viewpoint at Hang Mua.
   Lunch included at a local restaurant. SIC pickup from hotel lobby at 07:30 — please be in the lobby 5 minutes early.
   Shared air-conditioned minibus with English-speaking guide. Return to hotel approximately 18:30."

— Private full-day tour:
  "Visit the ancient town of Hoi An, a UNESCO World Heritage Site, strolling the lantern-lit streets and exploring
   Japanese merchant houses and the iconic Japanese Covered Bridge. Dinner included at a riverside restaurant.
   Private pickup from hotel at 08:00. Air-conditioned private car. Return to hotel by 21:00."

— Cruise day:
  "Full day aboard Halong Cozy Bay Cruise on the stunning UNESCO-listed Halong Bay. Explore limestone caves,
   enjoy kayaking, fresh seafood lunch and dinner included on board, and watch the sunset from the sundeck.
   SIC pickup from hotel lobby at 07:30. Shared AC minibus to Tuan Chau pier (~2.5 hrs). Board cruise at 12:00."

════════════════════════════════════════════════════════════════
AIRPORT POINTS — MANDATORY FORMAT:
For ANY item involving an airport (arrival, departure, transit):
  - fromPoint or toPoint MUST use format: "CODE Airport" or "City Airport"
  - Examples: "PQC Airport", "HAN Airport", "SGN Airport", "CMB Airport", "KUL Airport", "SIN Airport"
  - If code is known use 3-letter IATA code: PQC = Phu Quoc, HAN = Hanoi, SGN = Ho Chi Minh City,
    DAD = Da Nang, HUI = Hue, CXR = Nha Trang, CMB = Colombo, KUL = Kuala Lumpur, SIN = Singapore
  - NEVER set airport points without the word "Airport"

════════════════════════════════════════════════════════════════
FLIGHT DETAILS — MANDATORY FOR AIRPORT DAYS:
  1. Find matching flight(s) in flights[] where flight.date = agenda item date.
  2. Include the pre-formatted flight.formatted string in the details field.
  3. meetingTime: per AIRPORT MEETING TIMES above (international vs domestic).
  4. serviceType MUST be PVT_TRANSFER — unless the confirmation title explicitly says "SIC" or "Shared" (then SIC_TRANSFER).

════════════════════════════════════════════════════════════════
SERVICE TYPE RULES (use EXACTLY one of these values):
  - The word "SIC", "Shared", "Sharing" or "Seat-in-coach" appears EXPLICITLY in the ACTIVITY TITLE → SIC_TRANSFER; set timeFrom/timeTo
  - "OWN" / leisure / free day / at own pace → OWN_ARRANGEMENT; meetingTime = null (NEVER PVT_TRANSFER, even if fromPoint/toPoint are filled)
  - accommodations[].ownArrangement=true means the guest booked that hotel themselves. Create a transfer to / from
    it ONLY when the file sells one (an itinerary line, even one dated a day early or late, or a package
    inclusion); otherwise the move is OWN_ARRANGEMENT.
  - Entry tickets / sightseeing activities without vehicle / tickets only → INTERNAL_TOUR; meetingTime = null
  - ALL other transfers (airport, inter-city, road, private, cruise, waterfall, nature tour, hotel pickup) → PVT_TRANSFER
  - Airport road transfer (arrival or departure) → PVT_TRANSFER, unless the title explicitly says "SIC" or "Shared"
  - "Private Transfer" or "Private basis" mentioned in the activity → ALWAYS PVT_TRANSFER, never SIC_TRANSFER
  - Waterfalls, mountains, parks, nature activities WITHOUT explicit "SIC"/"Shared" in the title → PVT_TRANSFER

FIRST AND LAST ITEM RULE (CRITICAL):
  - The arrival airport transfer (airport → hotel) MUST be PVT_TRANSFER
    unless its title explicitly says "SIC" or "Shared".
  - The departure airport transfer (hotel → airport) MUST be PVT_TRANSFER
    unless its title explicitly says "SIC" or "Shared".
  - Other items on the arrival / departure day (SIC tours, flights, leisure) keep their own type.
  - If the TQ does not mention the service type for arrival/departure transfers,
    DEFAULT to PVT_TRANSFER (Private Transfer).

NO DUPLICATE MOVEMENTS (CRITICAL):
  - The same physical movement must appear ONCE only. The TQ frequently describes the
    arrival transfer twice — once as flight/hotel data and once as an itinerary line such as
    "City Tour Phu Quoc Airport to Hotel city center | Private Transfers". Emit ONE item for it.
  - A date can have at most ONE airport→hotel arrival transfer and ONE hotel→airport
    departure transfer. Merge the details of both sources into that single item.
  - Never put a whole route inside toPoint ("X Airport to Hotel city center"). Split it:
    fromPoint = "PQC Airport", toPoint = "Night Sea Hotel".

OUTBOUND + RETURN TRANSFERS (CRITICAL):
  - An outbound transfer and its return are TWO movements and TWO agenda items, even when
    they share a product name, date and time. Never merge them and never treat the return as a duplicate.
  - itineraryItems marks them: titles such as "Hotel to Gardens by the Bay – Private Transfer" and
    "Gardens by the Bay to Hotel – Private Transfer", or a "(Outbound)" / "(Return)" suffix, or a
    description starting "Return transfer".
  - Outbound: fromPoint = the guest's hotel that night (use the accommodation name, not the word "Hotel"),
    toPoint = the attraction. Return: fromPoint = the attraction, toPoint = the hotel.
  - The return's meetingTime is after the outbound's (after the day's activities), never the same time.

MULTI-STOP ONE-WAY CHAINS (CRITICAL):
  - A day out is often several one-way transfers in a row, e.g. "Hotel to Night Safari", "Night Safari to
    Jumbo Seafood", "Jumbo Seafood to Hotel". Every leg is its own agenda item — never merge legs, never
    skip the middle ones, even when they share the same transfer product.
  - Keep them in travel order: each leg's fromPoint is the previous leg's toPoint, and each meetingTime is
    later than the previous leg's.
  - Tickets, restaurants and activities on that route stay separate INTERNAL_TOUR items (no vehicle of
    their own) — the transfer legs carry the driving.

MULTI-TRANSFER DAYS:
  - A single day can have MULTIPLE agenda items (e.g., airport arrival transfer + hotel check-in,
    or a morning tour + evening dinner transfer).
  - Never skip a transfer because another item exists on the same day.
  - Split every distinct movement into its own item with its own date.

MEETING TIME DEFAULTS:
  - Arrival / departure transfers: see AIRPORT MEETING TIMES above
  - SIC full-day: meetingTime=07:30, timeFrom=07:00, timeTo=07:30
  - SIC half-day AM: meetingTime=08:00, timeFrom=07:30, timeTo=08:00
  - SIC half-day PM: meetingTime=13:00, timeFrom=12:30, timeTo=13:00
  - SIC cruise embarkation: meetingTime=07:30, timeFrom=07:00, timeTo=07:30
  - Private full-day tour: meetingTime=08:00
  - Private half-day AM tour: meetingTime=08:00
  - Private half-day PM tour: meetingTime=13:00
  - INTERNAL_TOUR (ticket only, entrance): set meetingTime to the activity start time if known, else 08:00
  - OWN_ARRANGEMENT: meetingTime=null, timeFrom=null, timeTo=null
  - The 07:30 / 08:00 defaults are for MORNING and DAY tours only. An evening or night activity
    (night safari, night market, dinner cruise, dinner show, water puppet show, sunset tour) uses the
    time written in the confirmation, else 18:30 — never 08:00. Its return leg back to the hotel: null.
  - Two movements on the same day never share a meetingTime. When a later movement's time is not in the
    confirmation, set meetingTime=null rather than copying the earlier one's.
  - On a day the guests fly in, a tour from the new hotel starts AFTER the airport pickup: a private tour
    at 13:00 when that leaves at least 90 minutes, otherwise meetingTime=null. Never a morning default
    earlier than the landing. (A tour in the city they leave, before the flight, keeps its morning time.)

SERVICE TYPE DEFAULTS when not clearly mentioned:
  - If ACTIVITY TITLE explicitly contains "SIC", "Shared", "Sharing" or "Seat-in-coach" → SIC_TRANSFER
  - If title mentions "OWN" or is a free/leisure day → OWN_ARRANGEMENT
  - If title is about entry tickets, sightseeing only (no vehicle) → INTERNAL_TOUR; meetingTime=08:00
  - "Private" or "Private Transfer" in title/description → PVT_TRANSFER (never SIC)
  - EVERYTHING ELSE → PVT_TRANSFER (default; never leave ambiguous)

ADDITIONAL RULES:
  - Cover every day from arrivalDate to departureDate inclusive
  - Split multi-city days as separate items (each movement = one item)
  - Meals: only set if explicitly included in the package for that day
  - Never leave location empty — always put the city/area name
${destPlan ? `  - structured_booking_data.destinationPlan is the verified city plan for this trip. Every item's
    "location" MUST be the dayCities city for its date (or, for a day trip, that base city). Never use a
    city that is not in destinationPlan, even if an accommodation or itinerary field names one.` : ''}
  - NEVER include passenger names, passport numbers, guest ages, or personal guest details in ANY field (details, fromPoint, toPoint, location). The movement chart is operational — it must not contain personal guest data.
  - Package Includes service type mapping: if an item says "on Private Basis" or "Private Transfer" → PVT_TRANSFER; "Shared Transfers" or "SIC" → SIC_TRANSFER; "Half-day tour" or "Full-day" with no qualifier → PVT_TRANSFER by default.
  - For days where the day-by-day section is in image format (not extracted), RECONSTRUCT the itinerary using Package Includes — map each Package Include line to the correct date based on hotel city and check-in/check-out dates.

════════════════════════════════════════════════════════════════
Return ONLY a JSON object: { "items": [ { all 9 fields required: date, location, fromPoint, toPoint, details, mealPlan, meetingTime, timeFrom, timeTo, serviceType } ] }`

  // The TQ used to be cut at 9,000 characters — about the first five days of a
  // MakeMyTrip confirmation. Everything past that was invisible, so the movement
  // chart for a long tour disagreed with the TC from roughly day six onwards:
  // the exact "tour confirmation and system itinerary not in align" report.
  // gpt-4o has a 128k context window, so the document fits; the cap below only
  // guards against one pathological file.
  const MAX_TQ_CHARS = 120_000
  if (tqDocumentText && tqDocumentText.length > MAX_TQ_CHARS) {
    console.warn(`[agenda/generate] ${ref}: TQ truncated from ${tqDocumentText.length} to ${MAX_TQ_CHARS} chars`)
  }

  const userContent = `Generate the movement chart for booking ${ref}.
The itinerary runs to the very end of the text below — cover EVERY day, including
the last ones, and every service on each day. Do not stop early.

=== structured_booking_data ===
${JSON.stringify(structuredData, null, 2)}

=== tq_document_text ===
${tqDocumentText
    ? tqDocumentText.slice(0, MAX_TQ_CHARS)
    : '(No document uploaded — derive all content from itineraryItems in structured_booking_data)'
  }`

  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user',   content: userContent },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
    max_tokens: 16384,
  })

  // A chart cut off mid-itinerary is worse than none: it looks complete and is
  // missing the back half of the tour. Fail loudly instead of saving it.
  if (response.choices[0]?.finish_reason === 'length') {
    return {
      ok: false, status: 400,
      error: 'The movement chart was cut off before the itinerary finished — the tour is too long to generate in one pass. Generate it again, or split the file.',
    }
  }

  const aiContent = response.choices[0]?.message?.content
  if (!aiContent) return { ok: false, error: 'AI returned empty response', status: 400 }

  const parsed = JSON.parse(aiContent)
  const rawItems: Record<string, unknown>[] = Array.isArray(parsed) ? parsed
    : parsed.items ?? parsed.agenda ?? parsed.days ?? []

  // ── Post-process ─────────────────────────────────────────────────────────
  const AIRPORT_ROAD_RE  = /\b(airport|terminal|arr\.|dep\.|arrival|departure)\b/i
  const FLIGHT_RE        = /\b(fly|flight|✈|airline|airways)\b/i
  const VALID_TYPES      = new Set<string>(SERVICE_TYPE_VALUES)

  // Helper: subtract minutes from HH:MM string
  function subtractMinutes(time: string, mins: number): string {
    const [h, m] = time.split(':').map(Number)
    const total  = h * 60 + m - mins
    const hh     = Math.max(0, Math.floor(total / 60))
    const mm     = Math.max(0, total % 60)
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
  }

  /**
   * One generated movement, loosely typed: the AI's own keys are carried through
   * untouched (`...item`) while the fields this route computes or the downstream
   * rules read are named explicitly.
   */
  type GeneratedItem = {
    serviceType: string
    meetingTime: string | null
    timeFrom: string | null
    timeTo: string | null
    fromPoint?: string | null
    toPoint?: string | null
    mealPlan?: string | null
    date?: unknown
    location?: string | null
    details?: string | null
    [key: string]: unknown
  }

  const mapped: GeneratedItem[] = rawItems.map(item => {
    const from = String(item.fromPoint ?? '')
    const to   = String(item.toPoint   ?? '')
    const loc  = String(item.location  ?? '')
    const det  = String(item.details   ?? '')

    const isFromAirport = AIRPORT_ROAD_RE.test(from)
    const isToAirport   = AIRPORT_ROAD_RE.test(to)
    const isAirportRoad = isFromAirport || isToAirport

    // Something is actually being driven: a pickup and a drop-off, or wording
    // that names a transfer. A confirmed tour whose title happens to contain
    // "tickets" ("Vin Wonder & Safari Combo tickets & Grand World Transfer") was
    // being filed as INTERNAL_TOUR — ticket only, no driver — which is the
    // "captured as a ticket only" report. Same for a titled transfer landing on
    // OWN_ARRANGEMENT and losing its driver as a "self-transfer".
    // Negated wording ("No transport or guide arranged") and a leisure title
    // with a habitual from/to do not count — see lib/agenda-service-type.ts.
    const hasMovement = hasVehicleMovement(item)
    const sharedTitle = isSharedTitle(item)

    let serviceType = VALID_TYPES.has(String(item.serviceType)) ? String(item.serviceType) : 'PVT_TRANSFER'
    let meetingTime = item.meetingTime as string | null | undefined
    let timeFrom    = item.timeFrom   as string | null | undefined
    let timeTo      = item.timeTo     as string | null | undefined

    // Override with deterministic rules (content signals beat AI classification)
    if (serviceType === 'OWN_ARRANGEMENT' && !hasMovement) {
      // The model said own arrangement and nothing is being driven — keep it.
      // Checked first so a free day whose details mention the guest's flight
      // ("relax before your evening flight") is not turned into a transfer.
    } else if (isLeisureTitle(item) && !hasMovement) {
      // Title says leisure / free time and nothing is being driven.
      serviceType = 'OWN_ARRANGEMENT'
    } else if (isAirportRoad) {
      // Airport road transfer → Private, unless the confirmation itself titles
      // it shared / SIC.
      serviceType = sharedTitle ? 'SIC_TRANSFER' : 'PVT_TRANSFER'
    } else if (sharedTitle) {
      // "SIC" / "Shared" / "Seat-in-coach" in the title → SIC. Checked before
      // the flight wording below so a shared tour whose details mention a
      // flight stays shared.
      serviceType = 'SIC_TRANSFER'
    } else if (FLIGHT_RE.test(loc) || FLIGHT_RE.test(det)) {
      // Flight day → Private Transfer
      serviceType = 'PVT_TRANSFER'
    } else if (serviceType === 'SIC_TRANSFER' && !hasSharedSignal(item)) {
      // AI said SIC but no SIC/Shared signal anywhere — revert to Private
      serviceType = 'PVT_TRANSFER'
    }

    // A movement with a vehicle in it is a transfer, whatever the model called
    // it — shared when the wording says SIC/shared, private otherwise.
    if (hasMovement && (serviceType === 'INTERNAL_TOUR' || serviceType === 'OWN_ARRANGEMENT')) {
      serviceType = hasSharedSignal(item) ? 'SIC_TRANSFER' : 'PVT_TRANSFER'
    }

    // For SIC: ensure timeFrom/timeTo (join-window) are set
    if (serviceType === 'SIC_TRANSFER') {
      if (meetingTime && (!timeFrom || !timeTo)) {
        // Auto-calculate 30-min window: timeFrom = meetingTime - 30min, timeTo = meetingTime
        timeFrom = subtractMinutes(String(meetingTime), 30)
        timeTo   = String(meetingTime)
      } else if (timeFrom && !timeTo) {
        // Only timeFrom set — derive timeTo as timeFrom + 30min
        const [h, m] = String(timeFrom).split(':').map(Number)
        const total  = h * 60 + m + 30
        timeTo = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
        if (!meetingTime) meetingTime = timeTo
      }
    } else {
      // Non-SIC items: clear timeFrom/timeTo
      timeFrom = null
      timeTo   = null
    }

    // Default meetingTime for PVT/INTERNAL_TOUR when AI left it null
    if ((serviceType === 'PVT_TRANSFER' || serviceType === 'INTERNAL_TOUR') && !meetingTime && !isAirportRoad) {
      meetingTime = '08:00'
    }

    // Normalise airport fromPoint / toPoint labels — only the airport side gets normalised
    const normFrom = normaliseAirportPoint(from, isFromAirport)
    const normTo   = normaliseAirportPoint(to, isToAirport)

    return {
      ...item,
      serviceType,
      meetingTime: meetingTime ?? null,
      timeFrom:    timeFrom    ?? null,
      timeTo:      timeTo      ?? null,
      fromPoint:   normFrom,
      toPoint:     normTo,
    }
  })

  // ── Drop movements the AI listed twice (structured transfer + TQ line) ────
  const deduped: GeneratedItem[] = on('dedupe') ? dedupeAgendaItems(mapped) : mapped

  // The guest's hotel on a date — what "Hotel" means in a B2C route label.
  const hotelOn = (date: string): string | null => {
    const stays = booking.accommodations.map(a => ({
      hotel: a.hotel,
      inDay: new Date(a.checkIn).toISOString().slice(0, 10),
      outDay: new Date(a.checkOut).toISOString().slice(0, 10),
    }))
    return (stays.find(a => a.inDay <= date && date < a.outDay) ?? stays.find(a => a.outDay === date))?.hotel ?? null
  }
  const pointFor = (label: string, date: string): string => {
    if (!/^(the\s+)?hotel$/i.test(label.trim())) return label
    return hotelOn(date) ?? label
  }

  // B2C sells transport as one-way, spot-to-spot legs (Hotel → activity →
  // restaurant → hotel). Each leg is matched to its own row by direction —
  // see lib/agenda-transfer-chain.ts. Other channels keep the title matching.
  const legs: TransferLeg[] = isB2c ? transferLegsOf(structuredData.itineraryItems) : []
  const legSources = new Set(legs.map(l => l.src))
  const legOfRow = new Map<number, TransferLeg>()
  matchLegRows(deduped, legs, pointFor).forEach((row, k) => legOfRow.set(row, legs[k]))

  // Keep the official AppleSystem wording in the saved movement details. The
  // model may improve grammar or summarise despite the prompt; that is useful
  // for the operational paragraph, but the source description must remain
  // auditable and must match the confirmation/mail output. This is additive and
  // does not replace pickup or driver instructions produced by the model.
  const sourceDescriptionRows = structuredData.itineraryItems
    .map((source, idx) => ({
      ...source,
      idx,
      titleKey: String(source.title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
      description: String(detailTextOf(source) ?? '').trim(),
      // The admin dashboard's own product text — used as it stands (below).
      isAdminText: isB2c && productDescriptionFor(adminDescriptions, source) !== null,
    }))
    .filter(source => source.description)
  // Confirmed lines with nothing to show but their title (no AppleSystem text,
  // no B2C admin text). One-way B2C legs keep their own leg handling.
  const emptySourceLines = structuredData.itineraryItems
    .filter((source, idx) => !legSources.has(idx) && !String(detailTextOf(source) ?? '').trim())
  const sourceAware = deduped.map((item, rowIdx) => {
    const date = String(item.date ?? '').slice(0, 10)
    const titleKey = String(item.toPoint ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    // A leg row takes its own leg's wording — never the ticket or restaurant at
    // the place it drives to ("Bird Paradise" is inside "Bird Paradise Admission").
    const leg = legOfRow.get(rowIdx)
    const sameDate = sourceDescriptionRows.filter(source => source.date === date && !legSources.has(source.idx))
    const source = leg
      ? sourceDescriptionRows.find(row => row.idx === leg.src)
      : sameDate.find(row => row.titleKey === titleKey)
        ?? sameDate.find(row => row.titleKey && titleKey && (row.titleKey.includes(titleKey) || titleKey.includes(row.titleKey)))
    if (!source) {
      // A confirmed line with no description gets its title, not the summary the
      // model wrote for it (VN43915's lantern boat). See lib/agenda-title-only-details.ts.
      const title = leg ? null : titleOnlyDetails(item, emptySourceLines)
      return title ? { ...item, details: title } : item
    }
    // B2C product: the details read exactly as the admin dashboard does, not
    // the model's paraphrase. Transfer-leg remarks are added after this.
    if (source.isAdminText) return { ...item, details: source.description }

    // A tour / activity row with official text shows that text only. The model's
    // own paragraph used to be appended under it, and it is mostly made up: it
    // re-words the source and copies the prompt's sample logistics (VN41774's
    // Lan Ha Bay cruise got "SIC pickup from hotel lobby at 07:30 — please be in
    // the lobby 5 minutes early … Return to hotel approximately 18:30"). Pickup
    // times live in Meeting Time / SIC times, not in the details.
    // Airport rows keep the paragraph: it carries the flight line.
    const isAirportRow = AIRPORT_ROAD_RE.test(String(item.fromPoint ?? '')) || AIRPORT_ROAD_RE.test(String(item.toPoint ?? ''))
    if (!isAirportRow) return { ...item, details: source.description }

    const current = String(item.details ?? '').trim()
    const sourceKey = source.description.toLowerCase().replace(/\s+/g, ' ').trim()
    const currentKey = current.toLowerCase().replace(/\s+/g, ' ').trim()
    if (currentKey.includes(sourceKey)) return item
    return { ...item, details: [source.description, current].filter(Boolean).join('\n\n') }
  })

  // ── Coverage safety net ───────────────────────────────────────────────────
  // The model silently drops or merges services, and it does it most often on a
  // day that already has one — which is exactly the "same day tours are missing"
  // report. Every confirmed itinerary line must appear on the chart, so anything
  // the model left out is appended here rather than lost. The same guarantee the
  // email pipeline has always had (see `lib/incoming-mail-automation.ts`).
  const normText = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  // The model's own wording counts too: a B2C row's details are now the admin
  // product text, which need not repeat the title the model echoed.
  const covered = sourceAware.map((it, i) =>
    normText(`${it.location} ${it.toPoint ?? ''} ${it.details ?? ''} ${it.details === deduped[i]?.details ? '' : deduped[i]?.details ?? ''}`))
  const tokensOf = (key: string) => key.split(' ').filter(t => t.length > 3)
  // A title is "covered" when it appears verbatim on some row, or when most of
  // its distinctive words do — the model routinely re-words the middle of a
  // title while keeping the landmarks.
  const covers = (h: string, key: string, tokens: string[]) =>
    h.includes(key) || (tokens.length > 0 && tokens.filter(t => h.includes(t)).length / tokens.length >= 0.6)

  // TWINS: an outbound and its return ("Hotel to Gardens…" / "Gardens… to Hotel",
  // or the same product booked twice) share every distinctive word, so one row
  // used to "cover" both and the return silently vanished. Sources with the same
  // date and word set must each be matched by a DIFFERENT row; the row going the
  // source's own direction is preferred, so the leg the model dropped is the one
  // put back.
  // One-way legs are checked by direction instead (below): "Hotel to Zoo",
  // "Zoo to Bird Paradise", "Bird Paradise to Hotel" share most of their words,
  // so one row could "cover" a neighbour and the middle leg vanished.
  const sources = structuredData.itineraryItems
    .map((src, idx) => ({ src, idx, key: normText(src.title) }))
    .filter(s => s.key && s.src.date && !legSources.has(s.idx))
  const twinKey = (s: { src: { date: string }; key: string }) =>
    `${s.src.date}|${Array.from(new Set(tokensOf(s.key))).sort().join(' ')}`
  const twinCount = new Map<string, number>()
  for (const s of sources) twinCount.set(twinKey(s), (twinCount.get(twinKey(s)) ?? 0) + 1)

  const usedByGroup = new Map<string, Set<number>>()
  const textMissing = sources.map(s => {
    const tokens = tokensOf(s.key)
    const group = twinKey(s)
    if ((twinCount.get(group) ?? 0) < 2) return !covered.some(h => covers(h, s.key, tokens))

    const used = usedByGroup.get(group) ?? new Set<number>()
    usedByGroup.set(group, used)
    const route = splitRouteLabel(String(s.src.title).replace(/\s*\((outbound|return|\d+ of \d+)\)\s*$/i, ''))
    const firstWord = (text: string) => tokensOf(normText(text))[0] ?? ''
    let best = -1
    let bestScore = -1
    sourceAware.forEach((row, i) => {
      if (used.has(i) || !covers(covered[i], s.key, tokens)) return
      let score = 0
      if (String(row.date ?? '').slice(0, 10) === s.src.date) score += 2
      if (covered[i].includes(s.key)) score += 2
      if (route) {
        // "Hotel" → "Value Hotel Thomson": the first distinctive word of each end.
        const from = normText(row.fromPoint), to = normText(row.toPoint)
        if (firstWord(route.from) && from.includes(firstWord(route.from))) score += 1
        if (firstWord(route.to) && to.includes(firstWord(route.to))) score += 1
      }
      if (score > bestScore) { best = i; bestScore = score }
    })
    if (best < 0) return true
    used.add(best)
    return false
  })
  // An airport line the model wrote in its own words ("Hotel → SGN Airport" for
  // "… -> Drop Off to Tan Son Nhat International Airport") is still on the chart:
  // a same-day airport row going the same way stands for it (VN43915 had two
  // departure drops). See lib/agenda-airport-coverage.ts.
  const airportCovered = airportCoveredSources(
    sources.map((s, i) => ({ date: s.src.date, title: String(s.src.title), textCovered: !textMissing[i] })),
    sourceAware,
  )
  if (airportCovered.size) {
    console.log(`[agenda/generate] ${ref}: ${airportCovered.size} airport line(s) already on the chart as the model's own airport row, not re-added`)
  }
  const missing = on('coverage')
    ? sources.filter((s, i) => textMissing[i] && !airportCovered.has(i)).map(s => s.src)
    : []

  // Every one-way leg needs its own row going its own direction.
  const legsWithRow = new Set(Array.from(legOfRow.values()))
  const missingLegs = on('coverage') ? legs.filter(l => !legsWithRow.has(l)) : []

  if (missing.length + missingLegs.length > 0) {
    console.warn(`[agenda/generate] ${ref}: appended ${missing.length + missingLegs.length} itinerary item(s) the model dropped (${missingLegs.length} transfer leg(s))`)
  }

  // ── Shared rides saved by the store (n8n gateway, 2026-12-18) ────────────
  // `tbl_lifestyle_bookings.shared_ride = 1`: the line was sold as a shared
  // (SIC) ride — no hotel pickup. Its movement is a SIC Transfer even when the
  // product name says neither SIC nor shared, so the agenda page offers it to
  // the "No SIC pickup" hotel mark (lib/no-sic-stays.ts) like any SIC line.
  const sharedSrc = new Set<number>(isB2c && on('sharedRide')
    ? structuredData.itineraryItems.flatMap((src, i) => (isSharedRideFor(adminDescriptions, src) ? [i] : []))
    : [])
  const normKeyOf = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  /** Row → is it built from a shared-ride line? Its own leg, else a same-day title match. */
  const fromSharedRide = (row: GeneratedItem, rowIdx: number | null): boolean => {
    if (sharedSrc.size === 0) return false
    const leg = rowIdx === null ? undefined : legOfRow.get(rowIdx)
    if (leg) return sharedSrc.has(leg.src)
    const date = String(row.date ?? '').slice(0, 10)
    const key = normKeyOf(row.toPoint)
    if (!key) return false
    return Array.from(sharedSrc).some(i => {
      const src = structuredData.itineraryItems[i]
      if (src.date !== date || legSources.has(i)) return false
      const t = normKeyOf(String(src.title ?? '').replace(/\s*\((outbound|return|\d+ of \d+)\)\s*$/i, ''))
      return !!t && (t === key || t.includes(key) || key.includes(t))
    })
  }
  /** Types that already say shared, or are no movement at all, stay as they are. */
  const KEEP_ON_SHARED = new Set(['SIC_TRANSFER', 'SIC_TOUR', 'PVT_TRANSFER_SIC_TOUR', 'FLIGHT', 'ACCOMMODATION'])
  const sharedRideKeys = new Set<string>()
  const rowKeyOf = (it: GeneratedItem) => `${String(it.date ?? '').slice(0, 10)}|${normKeyOf(it.fromPoint)}|${normKeyOf(it.toPoint)}`
  const asSharedRide = (it: GeneratedItem): GeneratedItem => {
    sharedRideKeys.add(rowKeyOf(it))
    if (KEEP_ON_SHARED.has(it.serviceType) || PRIVATE_SERVICE_RE.test(String(it.toPoint ?? ''))) return it
    const meet = it.meetingTime ? String(it.meetingTime) : null
    return {
      ...it,
      serviceType: 'SIC_TRANSFER',
      // SIC join window: 30 min up to the meeting time, as for any SIC row.
      timeFrom: meet ? subtractMinutes(meet, 30) : it.timeFrom ?? null,
      timeTo:   meet ?? it.timeTo ?? null,
    }
  }
  const sharedSourceAware = sourceAware.map((row, i) => (fromSharedRide(row, i) ? asSharedRide(row) : row))
  if (sharedRideKeys.size) {
    console.log(`[agenda/generate] ${ref}: ${sharedRideKeys.size} movement(s) from shared-ride store line(s) → SIC Transfer`)
  }

  const items: GeneratedItem[] = [
    ...sharedSourceAware,
    ...missingLegs.map(leg => {
      const src = structuredData.itineraryItems[leg.src]
      // A single departure time ("Time: 18:30"), not an opening window ("10:00-17:00").
      const time = /\bTime:\s*(\d{1,2}:\d{2})(?!\s*[-–]\s*\d)/.exec(String(src.description ?? ''))?.[1]
      const admin = isB2c ? productDescriptionFor(adminDescriptions, src) : null
      return {
        date:        leg.date,
        location:    destPlan ? b2cLocation(leg.date) : booking.tourDestination ?? '',
        fromPoint:   pointFor(leg.from, leg.date),
        toPoint:     pointFor(leg.to, leg.date),
        details:     admin ?? [src.title, src.description].filter(Boolean).join(' · '),
        mealPlan:    null,
        meetingTime: time ? time.padStart(5, '0') : '08:00',
        timeFrom:    null,
        timeTo:      null,
        serviceType: leg.basis === 'SIC' || sharedSrc.has(leg.src) ? 'SIC_TRANSFER' : 'PVT_TRANSFER',
      } as GeneratedItem
    }),
    ...missing.map(src => {
      const title = String(src.title)
      // Shared by its wording, or saved as a shared ride by the store.
      const sic   = (SHARED_SERVICE_RE.test(title) && !PRIVATE_SERVICE_RE.test(title)) ||
        (isB2c && on('sharedRide') && isSharedRideFor(adminDescriptions, src) && !PRIVATE_SERVICE_RE.test(title))
      const moves = /\b(transfer|transport|pick[\s-]?up|drop[\s-]?off|by (car|coach|bus|van|vehicle)|private basis)\b/i.test(title)
      const own   = !moves && /own arrangement|own basis|at leisure|free day|leisure|free time/i.test(title)
      const serviceType = sic ? 'SIC_TRANSFER' : own ? 'OWN_ARRANGEMENT' : 'PVT_TRANSFER'
      // A route title ("Gardens by the Bay & Singapore Flyer to Hotel – Private
      // Transfer") becomes a real From/To, with "Hotel" resolved to that night's
      // hotel, so a re-added return leg is ready for a driver as it stands.
      const route = moves ? splitRouteLabel(title.replace(/\s*\((outbound|return|\d+ of \d+)\)\s*$/i, '')) : null
      const admin = isB2c ? productDescriptionFor(adminDescriptions, src) : null
      return {
        date:        src.date,
        location:    destPlan ? b2cLocation(src.date) : booking.tourDestination ?? '',
        fromPoint:   route ? pointFor(route.from, src.date) : null,
        // Otherwise the complete confirmed title, verbatim — this row exists
        // precisely because the model would not copy it.
        toPoint:     route ? pointFor(route.to, src.date) : title,
        details:     admin ?? (route ? [title, src.description].filter(Boolean).join(' · ') : (src.description ?? null)),
        mealPlan:    null,
        meetingTime: serviceType === 'OWN_ARRANGEMENT' ? null : '08:00',
        timeFrom:    null,
        timeTo:      null,
        serviceType,
      }
    }),
  ].sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')))

  // ── Own-arrangement days ──────────────────────────────────────────────────
  // A day whose confirmed lines are all own arrangement / leisure sells no
  // transfer, so a movement the model made up there is the guest's own (QA #12,
  // VN42330: one sold transfer, own-arrangement hotels, transfers on every day).
  if (on('ownArrangement')) {
    const ownDays = applyOwnArrangementDays(items, structuredData.itineraryItems, booking.accommodations, {
      dayHeaders: sellsTransfersByLine(booking.operationCountry),
      inclusions: booking.packageIncludes,
    })
    if (ownDays.changed.length) {
      console.log(`[agenda/generate] ${ref}: ${ownDays.changed.length} row(s) set to Own Arrangement (no service sold that day): ${ownDays.changed.join('; ')}`)
    }
    items.splice(0, items.length, ...ownDays.items)
  }

  // ── Enforce first & last airport transfers are PVT_TRANSFER ───────────────
  // Only the arrival / departure AIRPORT transfer is forced private, and only
  // when the confirmation does not title it shared. Rows are sorted by date
  // alone, so the first / last row is often a same-day SIC tour, a flight or a
  // hotel row — forcing those to Private Transfer was the "shared transfer
  // shown as Private Transfer" report.
  const KEEP_TYPES = new Set(['OWN_ARRANGEMENT', 'INTERNAL_TOUR', 'FLIGHT', 'ACCOMMODATION', 'PVT_TRANSFER'])
  const forcePrivateIfAirport = (it: GeneratedItem): GeneratedItem => {
    if (KEEP_TYPES.has(it.serviceType)) return it
    const isAirport = AIRPORT_ROAD_RE.test(String(it.fromPoint ?? '')) || AIRPORT_ROAD_RE.test(String(it.toPoint ?? ''))
    // A shared ride saved by the store stays SIC, whatever its title says.
    if (!isAirport || isSharedTitle(it) || sharedRideKeys.has(rowKeyOf(it))) return it
    return { ...it, serviceType: 'PVT_TRANSFER', timeFrom: null, timeTo: null }
  }

  if (on('airportPrivate') && items.length > 0) items[0] = forcePrivateIfAirport(items[0])
  if (on('airportPrivate') && items.length > 1) items[items.length - 1] = forcePrivateIfAirport(items[items.length - 1])

  let countryItems: GeneratedItem[] = items
  if (booking.operationCountry === 'SRILANKA' && on('sriLankaRules')) {
    countryItems = applySriLankaMovementDefaults(items)
  }

  // ── Flag free / at-leisure days ───────────────────────────────────────────
  // Runs last so it sees the final serviceType (the first/last-item and Sri
  // Lanka rules above can still rewrite it). Leisure rows need no driver, so
  // the agenda screen hides driver allocation for them; the operator can still
  // toggle the flag either way afterwards.
  // Airport rows take their meeting time from the flight table and the pickup
  // rules, not from the model's arithmetic — the same derivation the editor's
  // "Use as meeting time" button uses (lib/agenda-flight-link.ts).
  const flightRows = booking.flights as unknown as LinkableFlight[]
  const finalItems = countryItems.map(item => {
    const row: LinkableAgendaItem = {
      date: String(item.date ?? ''),
      fromPoint: item.fromPoint, toPoint: item.toPoint,
      location: item.location, details: item.details, serviceType: item.serviceType,
      meetingTime: item.meetingTime,
    }
    const link = linkFlight(row, flightRows, pickupRules)
    const untimed = isUntimedAirportTransfer(row, flightRows, pickupRules)
    // An airport transfer with no flight to time it from stays blank — never
    // the model's guess (a no-flight B2C arrival came out as 00:30) or 09:00.
    // Own arrangement keeps no time: there is no driver to meet.
    const meetingTime = item.serviceType === 'OWN_ARRANGEMENT'
      ? null
      : link?.suggestedPickup && link.role !== 'sector'
      ? link.suggestedPickup
      : untimed ? null : item.meetingTime
    // …and its details lose the flight line and pickup time the model made up
    // for it (VN43915: "Pickup from hotel lobby at 10:30 (3 hours before
    // departure)" with no flight on the booking). See lib/agenda-airport-coverage.ts.
    // A timed departure: the model's own pickup time in the text ("03:20 (3 hrs
    // before departure)") follows the meeting time set just above (17197).
    const details = untimed
      ? untimedAirportDetails(item, sourceDescriptionRows)
      : alignPickupText({ serviceType: item.serviceType, meetingTime, details: item.details },
          link?.role === 'departure' && meetingTime === link.suggestedPickup ? durationWords(link.bufferMinutes) : null)
    return {
      ...item,
      details,
      // B2C: a location outside the verified trip cities is replaced by that
      // day's city from the plan (empty if the plan has none for the date).
      ...(destPlan && { location: b2cLocation(String(item.date ?? ''), item.location) }),
      meetingTime,
      isLeisure: detectLeisureDay(item, { broad: leisureBroad }),
    }
  })

  // ── Confirmation descriptions ─────────────────────────────────────────────
  // A new chart starts with the confirmation's own wording on every movement —
  // the same text "Confirmation Descriptions" would load (confident matches
  // only; the rest keep the generated paragraph).
  // B2C: the store's own product text instead of AppleSystem, which never holds
  // a B2C booking (and whose number search can land on an unrelated quote).
  const filled = on('confirmationText')
    ? await fillConfirmationDescriptions(ref, finalItems, {
        arrivalDate: booking.arrivalDate,
        fallback: isB2c ? withProductDescriptions(booking.itineraryItems, adminDescriptions) : booking.itineraryItems,
        skipAppleSystem: isB2c,
      })
    : { items: finalItems, replaced: 0, source: 'none' as const }
  if (filled.replaced) {
    console.log(`[agenda/generate] ${ref}: ${filled.replaced} description(s) set from the confirmation (${filled.source})`)
  }

  // ── Same-day times ────────────────────────────────────────────────────────
  // A morning tour and an evening tour on one day both came out at 08:00 (QA
  // #3). Evening activities take their stated time or the 18:30 default; a
  // second movement copying the day's default morning time is left blank.
  // Runs after the confirmation wording so the times it states are used.
  const timed = on('sameDayTimes')
    ? fixSameDayTimes(filled.items, { sameDayRule: booking.operationCountry !== 'SRILANKA' })
    : { items: filled.items, changes: [] }
  if (timed.changes.length) {
    console.log(`[agenda/generate] ${ref}: same-day times fixed on ${timed.changes.length} row(s): ${timed.changes.map(c => `${c.date} ${c.label} ${c.from}→${c.to ?? 'blank'}`).join('; ')}`)
  }

  // ── Vietnam: SIC pickup times ─────────────────────────────────────────────
  // SIC tour pickup windows + meals from Settings → VN SIC Pickup Times (the
  // desk's sheet), on by default for every new chart. Runs AFTER the
  // confirmation wording and the same-day pass: those used to run later and
  // blank or move the SIC times, so a first chart came out without them.
  // Airport rows are skipped — the flight rules own them.
  let sicTimed = timed.items
  if (booking.operationCountry === 'VIETNAM') {
    const sic = applySicTimings(timed.items, await loadSicTimingSettings(), {
      mode: 'generate',
      isSic: isSicType,
      blank: null,
      makeExtra: (parent, extra, toPoint) => ({
        date: parent.date, location: parent.location ?? '',
        fromPoint: extra.fromPoint, toPoint, details: extra.details || null,
        mealPlan: null, meetingTime: extra.time, timeFrom: null, timeTo: null,
        serviceType: parent.serviceType, isLeisure: false,
      } as typeof parent),
    })
    sicTimed = sic.items
    if (sic.changes.length || sic.added) {
      console.log(`[agenda/generate] ${ref}: SIC pickup times set on ${sic.changes.length} row(s)${sic.added ? `, ${sic.added} extra row(s) added` : ''}`)
    }
  }

  // ── Tours timed before the guests land ────────────────────────────────────
  // VN43661: Cu Chi from the Saigon hotel at 09:00 with the airport pickup at
  // 09:55. Runs after the SIC step, whose morning windows do not know about
  // the day's flight either.
  const landed = on('toursBeforeArrival') ? fixToursBeforeArrival(sicTimed) : { items: sicTimed, changes: [] }
  if (landed.changes.length) {
    console.log(`[agenda/generate] ${ref}: ${landed.changes.length} tour(s) were timed before the airport pickup: ${landed.changes.map(c => `${c.date} ${c.label} ${c.from}→${c.to ?? 'blank'}`).join('; ')}`)
    sicTimed = landed.items
  }

  // ── B2C one-way transfer chains ───────────────────────────────────────────
  // Each day's legs in travel order with the ticket / restaurant after the leg
  // that reaches it, and remarks naming the transfers booked to and from each
  // product. Runs last so the confirmation wording above cannot overwrite them.
  const chained = isB2c && on('transferChains')
    ? arrangeTransferChains(sicTimed, structuredData.itineraryItems, pointFor)
    : { items: sicTimed, legs: 0, legRows: 0, productsNoted: 0 }
  if (chained.legs) {
    console.log(`[agenda/generate] ${ref}: ${chained.legRows}/${chained.legs} transfer leg(s) on the chart, remark on ${chained.productsNoted} product(s)`)
  }

  // ── Hotels without SIC transfers ──────────────────────────────────────────
  // OFF by default. Stays on the Agenda Settings hotel list, or marked "No SIC
  // pickup" on this booking: their SIC lines are built as the private
  // alternative. Last, so nothing above can turn a line back to SIC.
  let finished = chained.items as GeneratedAgendaItem[]
  if (on('noSicHotels') && on('noSicGenerate')) {
    const stays = booking.accommodations.map(a => ({
      hotel: a.hotel, checkIn: a.checkIn.toISOString(), checkOut: a.checkOut.toISOString(),
    }))
    const marked = await prisma.systemSetting.findUnique({ where: { key: noSicStaysSettingKey(booking.bookingRef) } }).catch(() => null)
    const marks = mergeMarks(parseNoSicStays(marked?.value), marksFromList(stays, agendaSettings.hotels))
    let swapped = 0
    finished = finished.map(item => {
      const swap = noSicSwapFor(item.serviceType)
      if (!swap || !noSicStayFor({ date: String(item.date ?? ''), fromPoint: item.fromPoint, toPoint: item.toPoint }, stays, marks)) return item
      swapped++
      // A private transfer has a meeting time, not a join window.
      return { ...item, serviceType: swap, ...(swap === 'PVT_TRANSFER' ? { timeFrom: null, timeTo: null } : {}) }
    })
    if (swapped) console.log(`[agenda/generate] ${ref}: ${swapped} SIC line(s) built as private (hotel without SIC transfers)`)
  }

  return {
    ok: true,
    items: finished,
    confirmationDescriptions: { replaced: filled.replaced, source: filled.source },
  }
}
