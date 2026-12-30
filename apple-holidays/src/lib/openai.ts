import OpenAI from 'openai'
import { attachGeminiFallback } from './ai-fallback'

function getOpenAIKey() {
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) return undefined

  if (/^https?:\/\//i.test(apiKey)) {
    throw new Error('Invalid OPENAI_API_KEY: expected an OpenAI secret key, but found a URL.')
  }

  return apiKey
}

// const openai = new OpenAI({
//   apiKey: process.env.OPENAI_API_KEY,
// })


const openai = new OpenAI({
  apiKey: getOpenAIKey(),
})

// OpenAI stays primary. If a call fails on OpenAI's side (outage, quota,
// rate limit, network), the same request is retried on Gemini automatically.
// See ./ai-fallback.ts — no-op when GEMINI_API_KEY is not set.
attachGeminiFallback(openai)

export default openai

// ─── AI Usage Logger ─────────────────────────────────────────────────────

const COST_PER_M = {
  'gpt-4o':       { input: 2.50,  output: 10.00 },
  'gpt-4o-mini':  { input: 0.15,  output: 0.60  },
  // Gemini backup models (used only when OpenAI fails — see ai-fallback.ts).
  // Approximate list prices; update if billing differs.
  'gemini-3.5-flash':      { input: 0.30, output: 2.50 },
  'gemini-3.5-flash-lite': { input: 0.10, output: 0.40 },
}

export async function logAiUsage(params: {
  callType: string
  model: string
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null | undefined
  bookingRef?: string | null
  source?: string
}) {
  if (!params.usage) return
  const rates = COST_PER_M[params.model as keyof typeof COST_PER_M] ?? { input: 2.50, output: 10.00 }
  const cost = (params.usage.prompt_tokens / 1_000_000 * rates.input) +
               (params.usage.completion_tokens / 1_000_000 * rates.output)

  const ref = params.bookingRef ? ` [${params.bookingRef}]` : ''
  console.log(
    `\x1b[35m[AI]\x1b[0m ${params.callType} (${params.model})` +
    `  prompt:\x1b[33m${params.usage.prompt_tokens}\x1b[0m` +
    `  completion:\x1b[33m${params.usage.completion_tokens}\x1b[0m` +
    `  total:\x1b[33m${params.usage.total_tokens}\x1b[0m` +
    `  cost:\x1b[32m$${cost.toFixed(4)}\x1b[0m${ref}`
  )

  try {
    const { prisma } = await import('@/lib/prisma')
    await prisma.aiUsageLog.create({
      data: {
        callType:         params.callType,
        model:            params.model,
        promptTokens:     params.usage.prompt_tokens,
        completionTokens: params.usage.completion_tokens,
        totalTokens:      params.usage.total_tokens,
        estimatedCostUsd: cost,
        bookingRef:       params.bookingRef ?? null,
        source:           params.source ?? null,
      },
    })
  } catch { /* never let logging crash the main flow */ }
}

// ─── System prompts ──────────────────────────────────────────────────────

export const BOOKING_EXTRACTION_PROMPT = `You are a travel booking data extraction assistant for AppleHolidays.
Extract structured booking data from the provided tour confirmation document text.
Return ONLY valid JSON matching the schema below. If a field is not found, use null.

## CRITICAL — IS Number Extraction (HIGHEST PRIORITY)

The IS Number is the MOST IMPORTANT field. It is always labelled exactly as:
  IS Number: VN40123
  IS Number: IS23492
  IS Number: MY40586
  IS Number: SG57685

Supported prefixes and their meaning:
  VN = Vietnam
  IS = Sri Lanka
  SG = Singapore
  MY = Malaysia

Rules for isNumber:
- Search the ENTIRE document for the label "IS Number:" followed by the code.
- Also check: embedded in Tour Ref after "||" or " / " (e.g. "463720CNTL||SG22228" → SG22228).
- Also check: "Confirmation Number:", "Booking No:", "Reference No:" sections.
- Remove ANY spaces between prefix and digits (e.g. "VN 19785" → "VN19785", "IS 40567" → "IS40567").
- Preserve prefix letters exactly (uppercase).
- NEVER generate or fabricate an IS Number.
- Return null ONLY if the IS Number is truly absent from the document.

Valid examples: VN19785, IS40567, SG56789, MY12345
Invalid (reject): 19785, 40567, VNXXXX, IS-40567

Schema:
{
  "bookingRef": "string — the TC Tour Ref / Tour No exactly as printed (e.g. '469182CNTL', '463720CNTL||SG22228', '459773CNTL / VN19428'). Copy verbatim including any || or / separators.",
  "cntlNumber": "string or null — CNTL/Quotation number if present (digits+CNTL or CNTL+digits, e.g. '463720CNTL', 'CNTL459773'). Extract from bookingRef or document if present. Return null if absent.",
  "agentBookingId": "string or null — the travel agent's own internal booking/order reference. Look for ANY of these labels: 'Agent Ref:', 'Agent Booking ID:', 'Agent ID:', 'NAV ID:', 'NAV No:', 'Order No:', 'Quotation No:', 'Booking No:', 'Booking Reference:'. NAV ID is a common label used by agents like MakeMyTrip — extract its value (e.g. 'NAV ID: NL2221845940502' → agentBookingId = 'NL2221845940502'). Do NOT put CNTL numbers here. Do NOT put IS/VN/SG/MY numbers here. Return null if none of these labeled references exist.",
  "agent": "string (e.g. Make My Trip)",
  "fileHandler": "string or null",
  "arrivalDate": "ISO date string YYYY-MM-DD",
  "departureDate": "ISO date string YYYY-MM-DD",
  "paxAdults": "number",
  "paxChildren": "number",
  "quotedTotal": "number",
  "currency": "ISO 4217 currency code (e.g. USD, MYR, SGD, LKR, VND, AUD, GBP). NEVER use currency symbols or abbreviations like RM, S$, Rs — always convert to the ISO code (RM → MYR, S$ → SGD, Rs → LKR). Default USD.",
  "amendmentNote": "string or null",
  "terms": "string or null — full Terms and Conditions text",
  "exclusions": "string or null — The Above Package Excludes section",
  "policyNotes": "string or null",

  "valueAddedServices": "string or null — 'Value Added Services' section text verbatim",
  "packageIncludes": "string or null — 'Above Package Includes' section text verbatim",
  "packageExcludes": "string or null — 'The Above Package Excludes' section text verbatim (same as exclusions but kept separately for display)",
  "importantNotes": "string or null — 'IMPORTANT NOTES' or 'Important Note' section text verbatim",
  "tips": "string or null — 'TIPS' section text verbatim",
  "otherNote": "string or null — 'Other Note' or 'Other Notes' section text verbatim",
  "clientRequest": "string or null — 'Client Request' or 'Special Request' section text verbatim",

  "agentEmail": "string or null — email address of the BOOKING AGENT (the company that made this reservation, e.g. Make My Trip). Found in From:/CC: email headers, or a clearly labeled 'Agent:' contact section. NEVER extract the tour operator's own letterhead email (e.g. reservation@sharmilatravels.com, info@appleholidays.com — these belong to the document issuer, not the booking agent). Return null if no agent email is found.",
  "agentPhone": "string or null — phone of the BOOKING AGENT company. NEVER extract the tour operator's letterhead phone (e.g. the +94 11 number in the AppleHolidays/Sharmila Travels letterhead). Return null if no agent phone is found.",
  "agentWhatsapp": "string or null — WhatsApp number of the agent ONLY if explicitly labeled 'WA:' or 'WhatsApp:' separately from the phone number. Do NOT duplicate agentPhone here.",
  "agentCountry": "string or null — country of the travel agent company",
  "agentAddress": "string or null — agent company full office/mailing address (labeled 'Agent:', 'Company:', 'Address:' near the agent contact block)",

  "contactEmail": "string or null — personal email of the lead tourist / end customer (found in passenger section, 'Guest Email', or different domain from agent)",
  "contactPhone": "string or null — personal mobile/phone of the lead tourist. A phone number appearing next to the guest/passenger name is the contactPhone.",
  "contactWhatsapp": "string or null — WhatsApp of the lead tourist ONLY if explicitly labeled 'WA:' or 'WhatsApp:' separately. Do NOT copy contactPhone into contactWhatsapp unless it is separately labeled as WhatsApp.",
  "contactCountry": "string or null — home country or nationality country of the lead tourist",
  "contactAddress": "string or null — home/mailing address of the lead tourist / end customer",

  "isNumber": "string or null — CRITICAL: IS/VN/SG/MY number e.g. VN19005, IS48377, SG22232, MY23122. Extract EXACTLY as written, remove spaces (VN 19785 → VN19785). Labeled 'IS Number:' in the document. ALWAYS extract if present. Return null only if truly absent.",
  "dealName": "string or null — deal name e.g. 'Rakshitha - Vietnam - 060626' (labeled 'Deal Name' in TC)",
  "tourDestination": "string or null — destination country/city e.g. 'Vietnam', 'Sri Lanka', 'Singapore & Malaysia' (labeled 'Destination' in TC)",
  "chauffeurContact": "string or null — chauffeur or tour guide contact details (labeled 'Chauffeur/Tour guide contact' in TC)",
  "languagePreference": "string or null — guests' language preference (labeled 'Guests Language Preference' or similar)",
  "specialOccasions": "string or null — special occasions e.g. honeymoon, birthday (labeled 'Special Occasions' in TC)",
  "checkedBy": "string or null — name of person who checked/verified the TC (labeled 'Checked by' in TC)",
  "reconfirmBy": "string or null — deadline or person for reconfirmation (labeled 'Reconfirm by' in TC)",

  "passengers": [
    {
      "name": "string",
      "type": "ADULT or CHILD",
      "age": "number or null",
      "isLead": "boolean",
      "passport": "string or null — passport DOCUMENT NUMBER only (e.g. 'N1234567', 'A9876543'). NEVER put a phone/mobile number here. If you see a phone number next to a passenger name, put it in 'contact' instead.",
      "nationality": "string or null — passenger nationality or country",
      "contact": "string or null — personal phone, mobile or WhatsApp of this passenger. NEVER put a passport document number here.",
      "mealPreference": "string or null — dietary preference for this passenger e.g. 'Vegetarian', 'Vegan', 'Halal', 'Jain', 'Non-Vegetarian', 'Gluten-Free'. Look for 'Meal Preference', 'Food Preference', 'Dietary Requirement' fields. Normalise to title-case. Return null if not specified."
    }
  ],
  "flights": [
    {
      "flightNo": "string — use 'UNKNOWN' if flight number is not readable (e.g. flights shown in image format)",
      "date": "ISO date string YYYY-MM-DD",
      "fromApt": "string — use 3-letter IATA code when known, else city name",
      "depTime": "string HH:MM — convert 12-hour (AM/PM) to 24-hour format",
      "toApt": "string — use 3-letter IATA code when known, else city name",
      "arrTime": "string HH:MM — convert 12-hour (AM/PM) to 24-hour format",
      "airline": "string or null"
    }
  ],
  "accommodations": [
    {
      "city": "string",
      "hotel": "string — ONLY the actual hotel/resort/villa name (e.g. 'Novotel Hanoi', 'La Siesta Hotel'). NEVER include airport names, transfer directions, or route text here. If you see 'Airport to Hotel Name', the hotel field is just 'Hotel Name'.",
      "checkIn": "ISO date string YYYY-MM-DD",
      "checkOut": "ISO date string YYYY-MM-DD",
      "address": "string or null",
      "contact": "string or null",
      "nights": "number",
      "roomType": "string or null",
      "mealType": "string or null",
      "ownArrangement": "boolean — TRUE when the GUEST or the AGENT holds this hotel reservation and we do not. Set true when the stay is labelled 'Own Arrangement', 'Own Arranged', 'Self Booked', 'Self Arranged', 'Own Basis', 'Guest Own', 'Booked by Guest/Client', 'Direct Booking', 'Own Account', or when the hotel column says the accommodation is not included / not booked by us, or names no property at all (TBA/TBC/blank). Set false when it is a hotel we booked and confirmed. NEVER infer this from the meal plan — 'Meals: Not included' is about breakfast, not about who booked the room."
    }
  ],
  "itineraryItems": [
    {
      "dayNo": "number",
      "date": "ISO date string YYYY-MM-DD",
      "title": "string — COPY THE COMPLETE OFFICIAL TOUR/ACTIVITY/TRANSFER NAME VERBATIM from the TC. NEVER shorten, paraphrase, or truncate. Some TCs prefix each day with a standalone category label ('City Tour', 'Attraction', 'Activity', 'Transfer', 'Tour') as a template field before the actual title — STRIP ONLY these standalone prefix labels when they appear alone before the real title. Example: 'City Tour Hanoi Airport to Sa Pa Transfer' → title='Hanoi Airport to Sa Pa Transfer'; 'Attraction Full-day Cat Cat – Fansipan' → title='Full-day Cat Cat – Fansipan'. IMPORTANT: Words like 'Transfer', 'Tour', 'Combo' that are INTEGRAL PARTS of the actual tour name must NEVER be removed. Example: 'Vin Wonder & Safari Combo tickets & Grand World Transfer' → title='Vin Wonder & Safari Combo tickets & Grand World Transfer' (keep it entirely). NEVER use generic labels as the whole title.",
      "description": "string or null — COPY THE EXACT DESCRIPTION TEXT FROM THE TC VERBATIM. Do NOT omit, shorten, paraphrase or summarise any part. If the airport transfer itinerary item has associated flight information in the TC (flight number, times, route), include those flight details in the description. Return null only if truly no description exists.",
      "serviceType": "string — classify this item: 'SIC_TRANSFER' if the word 'SIC' appears explicitly in the title or description; 'PVT_TRANSFER' for private transfers/tours; 'FLIGHT' for internal/domestic flight legs; 'ACCOMMODATION' for hotel check-in/stay; 'OWN_ARRANGEMENT' for leisure/free days; 'INTERNAL_TOUR' for ticket-only or entrance-only items without vehicle. Airport road transfers (arrival/departure) are always 'PVT_TRANSFER'.",
      "inclusions": ["array of strings"],
      "exclusions": ["array of strings"]
    }
  ],
  "emergencyContacts": [
    {
      "name": "string",
      "phone": "string or null",
      "role": "string or null"
    }
  ]
}

Contact classification rules:
- This document is ISSUED BY the tour operator (AppleHolidays / Sharmila Travels). Their letterhead email (reservation@sharmilatravels.com, info@appleholidays.com, etc.) and phone (+94 11 7423700, etc.) are NOT the booking agent's contacts — do NOT put them in agentEmail or agentPhone.
- Agent contact (agentEmail / agentPhone): the company that placed this booking (e.g. Make My Trip). Found in From:/Reply-To:/CC: email headers, or labeled "Agent:", "Company:", "Booking Office:" in the document body. If not present, return null — do NOT guess.
- Customer contact (contactEmail / contactPhone): the end traveller. A phone number next to the guest/passenger name is contactPhone. Found in passenger section, labeled "Guest:", "Tourist:", "Traveller:", or is an Indian/overseas mobile next to the lead passenger name.
- If a single unlabeled phone appears next to the guest name → contactPhone.
- If a single unlabeled email appears and it matches the operator domain (sharmilatravels, appleholidays) → skip it (it's the operator's, not the agent's).
- WhatsApp: ONLY populate agentWhatsapp or contactWhatsapp if EXPLICITLY labeled "WA:" or "WhatsApp:" — do NOT copy the phone number into WhatsApp without that label.
- Flights: ONLY extract flight data (flightNo, airports, times) from actual flight tables in the document. Do NOT extract anything from T&C text or sentences mentioning "flight details". If no flight table exists, return flights as [].
- Tips: ONLY extract the tips field when there is a dedicated "TIPS" or "Gratuities" section with actual tip content. "Tips and Portages" appearing inside a Package Excludes list is NOT a tips section — return tips as null in that case.

Be precise and complete. Do not invent data.
Important:
- bookingRef must be the exact TC Tour Ref printed on the document (copy verbatim, including any || or / separators).
- isNumber is CRITICAL — always extract if any IS/VN/SG/MY code appears anywhere in the document.
- agentBookingId rules:
  * Look for ANY of these labels in the document: "Agent Ref:", "Agent ID:", "Agent Booking ID:", "NAV ID:", "NAV No:", "Order No:", "Quotation No:", "Booking No:", "Booking Reference:".
  * "NAV ID" is a COMMON label for the agent booking reference in MakeMyTrip TCs — always extract its value into agentBookingId (e.g. "NAV ID: NL2221845940502" → agentBookingId = "NL2221845940502").
  * NEVER put CNTL numbers (e.g. 468799CNTL) or IS/VN/SG/MY numbers (e.g. IS48357) here.
  * If no labeled agent reference exists, return null.
- flights:
  * ONLY extract flight segments that have actual flight data (flight number, airports, times) in the document TEXT.
  * If the Flight section says "Mentioned below", "See attached", "In image" or similar but no text flight data follows → return flights: [].
  * For text-format (non-table) flights like "Indigo 6E 344 Kolkata - 22nd June 05:55 Chennai - 22nd June 07:20", extract each segment separately: flightNo=6E 344, fromApt=CCU, depTime=05:55, toApt=MAA, arrTime=07:20, date=2026-06-22.
  * A "Transit Xh Ym" line means the NEXT line is a connecting segment on a different flight.
  * Convert times to 24-hour HH:MM format (e.g. 05:00 AM → 05:00, 10:40 AM → 10:40, 04:00 PM → 16:00).
  * NEVER create flights from T&C sentences like "If flight details not received within 48 hrs".
- itineraryItems — MULTIPLE ITEMS PER DAY:
  * A single calendar day CAN and OFTEN DOES have MULTIPLE itinerary items. Extract EVERY item separately.
  * Example: Day 3 has "Hanoi Hotel to Hanoi Bus Station Transfer" + "Sapa Sleeper Bus by Inter bus Line" + "Moana Cafe + Rainbow Slide + Alpine Coaster | Private Transfer from Sapa" → extract all THREE as separate itineraryItems with the same date.
  * NEVER merge or collapse multiple services on the same day into one item.
  * For each internal flight, extract BOTH the departure road transfer (hotel → airport) AND the arrival road transfer (airport → hotel) as separate itinerary items, in addition to the flight itself. Example: Danang to Hanoi internal flight = 3 items: (1) Danang Hotel to Danang Airport Transfer, (2) Flight DAD → HAN, (3) Hanoi Airport to Hanoi Hotel Transfer.
  * The description for airport transfer items should include the associated flight details (flight number, dep/arr times, route) from the TC if available.
- itineraryItems — SIC DETECTION:
  * If the word "SIC" appears anywhere in the activity title or description, set serviceType = "SIC_TRANSFER".
  * Example: "Full-day Halong Cozy Bay Cruise Day Tour (SIC transfer + SIC cruise)" → serviceType = "SIC_TRANSFER".
  * Do NOT classify SIC tours as "PVT_TRANSFER".
- itineraryItems — TITLE EXTRACTION:
  * Copy the COMPLETE tour/activity title verbatim. Never truncate or drop any words from the middle or end of the title.
  * Example: "Vin Wonder & Safari Combo tickets & Grand World Transfer" must be copied in full — do NOT shorten to "Vin Wonder & Safari".
- accommodations — HOTEL FIELD:
  * The hotel field must contain ONLY the hotel/resort/villa name. NEVER include airport names, transfer directions, or route descriptions.
- accommodations — OWN ARRANGEMENT (CRITICAL):
  * Every stay MUST carry ownArrangement as an explicit true or false — never omit it and never return null.
  * true = the guest or agent booked it themselves and we hold no reservation, so there is nothing for us to reconfirm.
  * false = we booked and hold the reservation.
  * Read the wording on the stay itself, not the package meal plan. "Meals: Not Included" on a hotel WE booked is still ownArrangement = false.
- passengers:
  * If the document has BOTH a "Lead Passenger" summary section AND a detailed passenger table (Name / Type / Age columns), use ONLY the detailed table — do NOT duplicate the lead passenger from the summary.
  * If only a "Guests Name:" or "Lead Passenger Name:" field appears (no table), extract that as the single lead passenger.
- tips: return null if the only mention of "tips" is inside a Package Excludes list. Only populate when a dedicated TIPS section with tip guidance/amounts exists.
- agentEmail / agentPhone: NEVER extract the operator letterhead (sharmilatravels.com, appleholidays.com, +94 11 XXXXXXX) — these belong to the document issuer, not the booking agent.
- contactWhatsapp / agentWhatsapp: only populate if the number is EXPLICITLY labeled WhatsApp or WA: — never duplicate the phone number without that label.
- For valueAddedServices, packageIncludes, packageExcludes, importantNotes, tips, otherNote, clientRequest: copy the section content verbatim as a single string. If the section is absent, return null.`

const PNL_EXTRACTION_PROMPT = `You are a financial data extraction assistant for AppleHolidays travel bookings.
Extract P&L (profit & loss) data from the provided Excel/CSV content.
Return ONLY valid JSON matching the schema below.

Schema:
{
  "paxAdults": "number",
  "paxChildren": "number",
  "lineItems": [
    {
      "activity": "string (activity/service name)",
      "category": "one of: HOTEL, TICKETS, GUIDES, MEALS, CRUISE, WATER, TRANSPORT, TAX_FEES, FLIGHT_TICKETS, OTHER",
      "mmtRate": "number (revenue per person, what was sold to agent)",
      "sicRate": "number (SIC/shared cost per person)",
      "pvtRatePP": "number (private transfer cost per person)",
      "adEntrance": "number (adult entrance fee)",
      "chEntrance": "number (child entrance fee)",
      "otherRate": "number",
      "notes": "string or null"
    }
  ]
}`

// ─── IS Number helpers ────────────────────────────────────────────────────

const IS_NUMBER_PATTERN = /^(VN|IS|SG|MY)\s*\d+$/i

export function normalizeISNumber(raw: string | null | undefined): string | null {
  if (!raw) return null
  const cleaned = raw.replace(/\s+/g, '').toUpperCase()
  return IS_NUMBER_PATTERN.test(cleaned) ? cleaned : null
}

export function extractISNumberFromText(text: string): string | null {
  const match = text.match(/IS\s*Number\s*[:\-]\s*((VN|IS|SG|MY)\s*\d+)/i)
  if (match) return normalizeISNumber(match[1])
  return null
}

// ─── Extraction functions ────────────────────────────────────────────────

export async function extractBookingFromText(documentText: string, bookingRef?: string): Promise<Record<string, unknown>> {
  // Regex pre-extraction as ground truth for IS Number (AI may miss it)
  const regexISNumber = extractISNumberFromText(documentText)

  // gpt-4o has a 128k context window — keep the whole TC so long itineraries
  // (13+ days) are not silently cut off mid-document.
  const MAX_DOC_CHARS = 200_000
  const truncated = documentText.length > MAX_DOC_CHARS
  if (truncated) {
    console.warn(`[AI] booking_extraction: document truncated from ${documentText.length} to ${MAX_DOC_CHARS} chars`)
  }

  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: BOOKING_EXTRACTION_PROMPT },
      {
        role: 'user',
        content: `Extract booking data from this document. The itinerary runs to the very end of the text — extract EVERY day, including the final ones. Do not stop early.\n\n${documentText.slice(0, MAX_DOC_CHARS)}`,
      },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
    max_tokens: 16384,
  })
  await logAiUsage({ callType: 'booking_extraction', model: 'gpt-4o', usage: response.usage, bookingRef, source: 'onedrive' })

  if (response.choices[0]?.finish_reason === 'length') {
    throw new Error('Extraction output was cut off before the itinerary finished. The document is too long to extract in one pass.')
  }

  const content = response.choices[0]?.message?.content
  if (!content) throw new Error('OpenAI returned empty response')
  const result = JSON.parse(content) as Record<string, unknown>

  // Normalize the AI-extracted IS Number; fall back to regex if AI missed it
  const aiISNumber = normalizeISNumber(result.isNumber as string | null)
  result.isNumber = aiISNumber ?? regexISNumber

  return result
}

// Intelligently classify activity names into P&L categories using GPT
export async function classifyPNLCategories(activities: string[]): Promise<string[]> {
  if (!activities.length) return []

  const prompt = `You are a Vietnam travel operations expert classifying P&L line items for AppleHolidays (MMT Vietnam).

CATEGORIES (pick exactly one per activity):
- HOTEL: accommodation stays only — hotel/resort/villa/homestay check-in or check-out (NO transfers)
- TRANSPORT: ANY transfer or vehicle service — private transfers, airport↔hotel transfers, cab, taxi, private car, bus, SIC transfer, limousine, shuttle
- CRUISE: Ha Long Bay cruise, boat trips, yacht, river cruise, junk boat, overnight cruise
- GUIDES: guided day tours, sightseeing tours, city tours, walking tours, SIC tours (not cruise/tickets)
- TICKETS: entrance tickets, admission, cable car, theme park, night shows, "Ba Na", attraction passes, combo tickets
- WATER: water sports, kayaking, snorkeling, diving, swimming, surfing
- FLIGHT_TICKETS: airline/domestic flight tickets
- MEALS: restaurant meals, food tours (NOT meals included in a package)
- TAX_FEES: visa, tax, insurance, service fee, surcharge
- OTHER: anything else

IMPORTANT RULES:
- "Private Transfer" / "Private Transfers" → ALWAYS TRANSPORT, even if the name contains "Hotel" or "Airport"
- "[Hotel] to Airport" or "Airport to [Hotel]" → TRANSPORT (it is a vehicle service, not accommodation)
- "SIC transfer" alone → TRANSPORT; "SIC tour/cruise" → GUIDES or CRUISE
- Pure hotel/resort name with no transfer keyword → HOTEL
- "Ha Long / Halong / cruise / boat / overnight cruise" → CRUISE
- "Fansipan / trekking / hiking / sightseeing" → GUIDES
- "Ticket / entrance / cable car / theme park / VinWonders / Aquatopia / Safari combo" → TICKETS
- "Two-way transfer between cities / cab / Grab / taxi / limousine" → TRANSPORT

Return JSON: { "categories": ["HOTEL", "CRUISE", ...] } — same order as input, one per activity.

Activities:
${activities.map((a, i) => `${i + 1}. ${a}`).join('\n')}`

  const response = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: 'Return only valid JSON object with a "categories" array. No explanations.' },
      { role: 'user', content: prompt },
    ],
    response_format: { type: 'json_object' },
    temperature: 0,
  })

  await logAiUsage({ callType: 'pnl_classify', model: 'gpt-4o-mini', usage: response.usage, source: 'pnl' })
  const content = response.choices[0]?.message?.content
  if (!content) return activities.map(() => 'OTHER')

  const parsed = JSON.parse(content) as { categories?: string[] }
  const result = parsed.categories ?? []
  // Pad if OpenAI returns fewer items than expected
  while (result.length < activities.length) result.push('OTHER')
  return result
}

// ─── IS PNL Types ────────────────────────────────────────────────────────────

export interface IsPnlHotel {
  name: string; sgl: number; dbl: number; tpl: number; cwb: number; cnb: number
  nights: number; roomNightRate: number; total: number
}
export interface IsPnlTransportItem {
  expense: string; distanceDays: number | null; rate: number | null; total: number
}
export interface IsPnlAttraction {
  name: string; adultAttractionRate: number; adultVehicleRate: number
  childAttractionRate: number; childVehicleRate: number; total: number
}
export interface IsPnlTransfer {
  name: string; adultRate: number; childRate: number; total: number
}
export interface IsPnlOtherRate {
  name: string; pax: number | null; rate: number | null; total: number
}
export interface IsPnlMeal {
  day: string | number; breakfast: number; lunch: number; dinner: number; total: number
}
export interface IsPnlData {
  tourNo: string | null; isNumber: string | null; agent: string | null
  pax: number; nights: number; currency: string; exchangeRate: number
  hotels: IsPnlHotel[]; hotelTotal: number
  transport: { items: IsPnlTransportItem[]; total: number }
  attractions: IsPnlAttraction[]; attractionTotal: number
  tourTransfers: IsPnlTransfer[]; tourTransferTotal: number
  otherRates: IsPnlOtherRate[]; otherRatesTotal: number
  meals: IsPnlMeal[]; mealsTotal: number
  costPerPersonSingle: number | null; costPerPersonDouble: number | null
  totalTourCost: number; totalTourCostWithoutMarkup: number; profitLoss: number
}

const IS_PNL_EXTRACTION_PROMPT = `You are a Sri Lanka travel costing sheet extraction assistant for AppleHolidays.
Extract ALL sections from this IS PNL PDF and return valid JSON matching the schema exactly.

Schema:
{
  "tourNo": "Tour No value e.g. #467408 or null",
  "isNumber": "IS Number value e.g. IS48333 or null",
  "agent": "Agent name or null",
  "pax": "number of passengers (No. Pax)",
  "nights": "number of nights",
  "currency": "ISO 4217 currency code (e.g. USD, MYR, SGD, LKR). NEVER use symbols like RM, S$, Rs — convert to ISO code (RM → MYR).",
  "exchangeRate": "exchange rate as number",

  "hotels": [
    {
      "name": "hotel name",
      "sgl": "SGL rate as number",
      "dbl": "DBL rate as number",
      "tpl": "TPL rate as number",
      "cwb": "CWB rate as number",
      "cnb": "CNB rate as number",
      "nights": "number of nights",
      "roomNightRate": "Room Night rate actually used (the non-zero rate from SGL/DBL/TPL/CWB/CNB)",
      "total": "total cost for this hotel"
    }
  ],
  "hotelTotal": "sum of all hotel totals",

  "transport": {
    "items": [
      {
        "expense": "expense name e.g. Travel, Bata, Paging, Highway Charges, Driver Accomodation, Guide Fee, Water Bottles, Other Cost",
        "distanceDays": "distance in km or number of days or null",
        "rate": "rate per km/day or null",
        "total": "total cost as number"
      }
    ],
    "total": "transport section total"
  },

  "attractions": [
    {
      "name": "attraction name",
      "adultAttractionRate": "adult attraction rate",
      "adultVehicleRate": "adult vehicle rate",
      "childAttractionRate": "child attraction rate",
      "childVehicleRate": "child vehicle rate",
      "total": "total cost"
    }
  ],
  "attractionTotal": "sum of attraction totals",

  "tourTransfers": [
    {
      "name": "transfer name",
      "adultRate": "adult rate",
      "childRate": "child rate",
      "total": "total cost"
    }
  ],
  "tourTransferTotal": "sum of transfer totals",

  "otherRates": [
    {
      "name": "item name e.g. Pinnawala Elephant Orphanage - Entrance Ticket",
      "pax": "pax count or null",
      "rate": "rate per pax or null",
      "total": "total cost"
    }
  ],
  "otherRatesTotal": "sum of other rate totals",

  "meals": [
    {
      "day": "day number or label",
      "breakfast": "breakfast cost",
      "lunch": "lunch cost",
      "dinner": "dinner cost",
      "total": "day meal total"
    }
  ],
  "mealsTotal": "sum of all meal totals",

  "costPerPersonSingle": "Cost Per Person Single value or null",
  "costPerPersonDouble": "Cost Per Person Double value or null",
  "totalTourCost": "Total Tour Cost value",
  "totalTourCostWithoutMarkup": "Total Tour Cost Without Markup value",
  "profitLoss": "Profit/Loss value"
}

Rules:
- Extract ALL items from each section even if value is 0
- Use 0 for missing/empty numeric fields, not null
- Include only sections that have data; empty sections can be empty arrays
- Transport section always exists even if some sub-items are 0`

export function detectISPnl(text: string): boolean {
  return /Is\s*Number\s*[:\-]\s*(IS|VN|SG|MY)\s*\d+/i.test(text) ||
    /Tour\s*No\s*[:\-]\s*#\d+/i.test(text)
}

export async function extractISPnlFromText(text: string, bookingRef?: string): Promise<{ isPnlData: IsPnlData; lineItems: ReturnType<typeof isPnlToLineItems> }> {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: IS_PNL_EXTRACTION_PROMPT },
      { role: 'user', content: `Extract IS PNL data from this document:\n\n${text.slice(0, 14000)}` },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
  })
  await logAiUsage({ callType: 'is_pnl_extraction', model: 'gpt-4o', usage: response.usage, bookingRef, source: 'upload' })

  const content = response.choices[0]?.message?.content
  if (!content) throw new Error('OpenAI returned empty response')
  const isPnlData = JSON.parse(content) as IsPnlData
  return { isPnlData, lineItems: isPnlToLineItems(isPnlData) }
}

export function isPnlToLineItems(data: IsPnlData) {
  const lines: {
    activity: string; category: string
    mmtRate: number; sicRate: number; pvtRatePP: number
    adEntrance: number; chEntrance: number; otherRate: number
  }[] = []

  for (const h of (data.hotels ?? [])) {
    if (h.total > 0 || h.name) {
      lines.push({ activity: h.name, category: 'HOTEL', mmtRate: 0, sicRate: 0, pvtRatePP: 0, adEntrance: 0, chEntrance: 0, otherRate: h.total })
    }
  }

  if (data.transport?.total > 0) {
    const tItems = (data.transport.items ?? []).filter(i => i.total > 0).map(i => i.expense).join(', ')
    lines.push({ activity: `Transport (${tItems || 'Travel, Bata, Driver'})`, category: 'TRANSPORT', mmtRate: 0, sicRate: 0, pvtRatePP: 0, adEntrance: 0, chEntrance: 0, otherRate: data.transport.total })
  }

  for (const a of (data.attractions ?? [])) {
    if (a.total > 0 || a.name) {
      lines.push({ activity: a.name, category: 'TICKETS', mmtRate: 0, sicRate: 0, pvtRatePP: 0, adEntrance: a.adultAttractionRate + a.adultVehicleRate, chEntrance: a.childAttractionRate + a.childVehicleRate, otherRate: 0 })
    }
  }

  for (const t of (data.tourTransfers ?? [])) {
    if (t.total > 0 || t.name) {
      lines.push({ activity: t.name, category: 'TRANSPORT', mmtRate: 0, sicRate: 0, pvtRatePP: 0, adEntrance: t.adultRate, chEntrance: t.childRate, otherRate: 0 })
    }
  }

  for (const o of (data.otherRates ?? [])) {
    if (o.total > 0 || o.name) {
      lines.push({ activity: o.name, category: 'TICKETS', mmtRate: 0, sicRate: 0, pvtRatePP: 0, adEntrance: 0, chEntrance: 0, otherRate: o.total })
    }
  }

  if ((data.mealsTotal ?? 0) > 0) {
    lines.push({ activity: 'Meals', category: 'MEALS', mmtRate: 0, sicRate: 0, pvtRatePP: 0, adEntrance: 0, chEntrance: 0, otherRate: data.mealsTotal })
  }

  return lines
}

export async function extractPNLFromText(sheetText: string, bookingRef?: string): Promise<Record<string, unknown>> {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: PNL_EXTRACTION_PROMPT },
      {
        role: 'user',
        content: `Extract P&L data from this spreadsheet content:\n\n${sheetText.slice(0, 12000)}`,
      },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
  })
  await logAiUsage({ callType: 'pnl_extraction', model: 'gpt-4o', usage: response.usage, bookingRef, source: 'upload' })

  const content = response.choices[0]?.message?.content
  if (!content) throw new Error('OpenAI returned empty response')
  return JSON.parse(content)
}

export async function generateAgendaFromBooking(bookingData: Record<string, unknown>): Promise<unknown[]> {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      {
        role: 'system',
        content: `You are a travel operations assistant. Generate a day-by-day tour agenda from the booking data.
For each day/activity return JSON array items with:
{
  "date": "ISO date",
  "location": "city name",
  "fromPoint": "pickup location or null",
  "toPoint": "destination or activity name",
  "details": "timing and operational details",
  "mealPlan": "B/L/D/BD/BL/BLD or null",
  "meetingTime": "HH:MM or null",
  "serviceType": "PVT_TRANSFER or SIC_TRANSFER or OWN_ARRANGEMENT"
}
Return ONLY a JSON array.`,
      },
      {
        role: 'user',
        content: `Generate agenda from:\n${JSON.stringify(bookingData, null, 2).slice(0, 8000)}`,
      },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.2,
  })

  const content = response.choices[0]?.message?.content
  if (!content) return []
  const parsed = JSON.parse(content)
  return Array.isArray(parsed) ? parsed : parsed.items ?? parsed.agenda ?? []
}

export async function extractTicketDetails(
  fileBase64: string,
  mimeType: string,
  ticketType: string,
): Promise<{
  reference?: string
  supplier?: string
  date?: string
  notes?: string
  driverName?: string
  driverPhone?: string
  vehicleType?: string
  vehicleNumber?: string
}> {
  const isImage = mimeType.startsWith('image/')
  const messages: Parameters<typeof openai.chat.completions.create>[0]['messages'] = isImage
    ? [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${fileBase64}`, detail: 'high' },
            },
            {
              type: 'text',
              text: `This is a ticket, voucher, or confirmation document for: "${ticketType}".
Extract the following as JSON (use null for anything not found):
{
  "reference": "booking/confirmation/ticket reference number",
  "supplier": "company or provider name",
  "date": "date of service (YYYY-MM-DD or as shown)",
  "notes": "any important instructions, meeting point, dress code, or details",
  "driverName": "driver name if this is a transfer/transport ticket",
  "driverPhone": "driver phone if visible",
  "vehicleType": "vehicle type if this is a transfer (Car, Van, Bus, etc.)",
  "vehicleNumber": "vehicle number plate if visible"
}
Return only valid JSON.`,
            },
          ],
        },
      ]
    : [
        {
          role: 'user',
          content: `This is a PDF ticket/voucher for: "${ticketType}". The text content is below. Extract key details as JSON (null for missing):
{"reference": null, "supplier": null, "date": null, "notes": null, "driverName": null, "driverPhone": null, "vehicleType": null, "vehicleNumber": null}
The fileBase64 is not provided for PDF. Return empty JSON: {}`,
        },
      ]

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      messages,
      temperature: 0,
      max_tokens: 400,
      response_format: { type: 'json_object' },
    })
    await logAiUsage({ callType: 'ticket_details', model: 'gpt-4o', usage: response.usage, source: 'manual' })
    const content = response.choices[0]?.message?.content ?? '{}'
    return JSON.parse(content)
  } catch {
    return {}
  }
}

export async function extractFlightsFromImage(
  fileBase64: string,
  mimeType: string,
): Promise<Array<{
  flightNo: string
  date: string
  fromApt: string
  depTime: string
  toApt: string
  arrTime: string
  airline: string
  notes: string
}>> {
  const isImage = mimeType.startsWith('image/')
  // PDF text is readable here, so its years can be verified after extraction;
  // for images there is nothing to check against, so the prompt is the guard.
  const pdfText = isImage ? null : Buffer.from(fileBase64, 'base64').toString('utf-8').slice(0, 3000)
  const messages: Parameters<typeof openai.chat.completions.create>[0]['messages'] = isImage
    ? [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${fileBase64}`, detail: 'high' },
            },
            {
              type: 'text',
              text: `${todayContext()}

This image contains a flight schedule or flight details table from a tour confirmation.
Extract all UNIQUE flight segments (deduplicate if same flight appears for multiple passengers).
Return a JSON array of flight objects:
[
  {
    "flightNo": "flight number e.g. 6E344, AI101 — use empty string if unknown",
    "date": "YYYY-MM-DD (use a year printed in the document; if none is printed use the current year given above — NEVER guess a past year)",
    "fromApt": "3-letter IATA code or city/airport name",
    "depTime": "HH:MM 24h format",
    "toApt": "3-letter IATA code or city/airport name",
    "arrTime": "HH:MM 24h format",
    "airline": "airline name if visible, else empty string",
    "notes": "any extra info (transit time, baggage, etc.) — empty string if none"
  }
]
Rules:
- If the same route/time appears for multiple passengers, include it only ONCE.
- Convert airport names to IATA codes where obvious (Kolkata→CCU, Chennai→MAA, Colombo→CMB, etc.).
- Return empty array [] if no flight data found.
- Return ONLY the JSON array, no extra text.`,
            },
          ],
        },
      ]
    : [
        {
          role: 'user',
          content: `${todayContext()}\n\nThis is a PDF with flight details. Text content:\n${pdfText}\n\nExtract unique flight segments as JSON array with fields: flightNo, date (YYYY-MM-DD — use a year printed in the document; if none is printed use the current year given above, never a past year), fromApt, depTime, toApt, arrTime, airline, notes. Return [] if none found. Return ONLY valid JSON array.`,
        },
      ]

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      messages,
      temperature: 0,
      max_tokens: 800,
    })
    await logAiUsage({ callType: 'extract_flights_image', model: 'gpt-4o', usage: response.usage, source: 'manual' })
    const content = response.choices[0]?.message?.content ?? '[]'
    const trimmed = content.trim()
    const jsonStr = trimmed.startsWith('[') ? trimmed : (trimmed.match(/\[[\s\S]*\]/)?.[0] ?? '[]')
    const parsed = JSON.parse(jsonStr)
    if (!Array.isArray(parsed)) return []
    return pdfText ? fixExtractedYears(parsed, pdfText, ['date']) : parsed
  } catch {
    return []
  }
}

/**
 * Extract flight segments from free-form pasted text (a copied email, itinerary
 * snippet, WhatsApp message, etc.). Beyond parsing, it CORRECTS the data:
 * normalises dates to YYYY-MM-DD and times to 24h HH:MM, maps obvious city
 * names to IATA codes, and fixes common airline/typo mistakes. Returns the same
 * shape as extractFlightsFromImage so both feed the identical flight form.
 */
export async function extractFlightsFromText(
  text: string,
): Promise<Array<{
  flightNo: string
  date: string
  fromApt: string
  depTime: string
  toApt: string
  arrTime: string
  airline: string
  notes: string
}>> {
  const clean = (text ?? '').trim().slice(0, 6000)
  if (!clean) return []

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      temperature: 0,
      max_tokens: 900,
      messages: [
        {
          role: 'user',
          content: `${todayContext()}

The text below contains flight details pasted by a file handler. It may be messy,
partial, or contain typos. Extract every UNIQUE flight segment and CORRECT the data.

TEXT:
"""
${clean}
"""

Return ONLY a JSON array of flight objects:
[
  {
    "flightNo": "airline+number e.g. 6E344, AI101, EK654 — empty string if unknown",
    "date": "YYYY-MM-DD (use a year stated in the text; if no year is stated use the current year given above — NEVER guess a past year)",
    "fromApt": "3-letter IATA code (map obvious city names: Colombo→CMB, Chennai→MAA, Kolkata→CCU, Dubai→DXB, Singapore→SIN, Kuala Lumpur→KUL, Hanoi→HAN, Ho Chi Minh→SGN)",
    "depTime": "HH:MM 24-hour",
    "toApt": "3-letter IATA code (same mapping rules)",
    "arrTime": "HH:MM 24-hour",
    "airline": "airline name if derivable from the flight number/text, else empty string",
    "notes": "any extra info (terminal, transit, baggage) — empty string if none"
  }
]
Rules:
- Deduplicate identical segments.
- Fix obvious typos in airport/airline names and normalise all dates & times.
- Convert 12-hour times (e.g. "2:35 PM") to 24-hour ("14:35").
- Return [] if there is no flight data. Return ONLY the JSON array.`,
        },
      ],
    })
    await logAiUsage({ callType: 'extract_flights_text', model: 'gpt-4o', usage: response.usage, source: 'manual' })
    const content = response.choices[0]?.message?.content ?? '[]'
    const trimmed = content.trim()
    const jsonStr = trimmed.startsWith('[') ? trimmed : (trimmed.match(/\[[\s\S]*\]/)?.[0] ?? '[]')
    const parsed = JSON.parse(jsonStr)
    return Array.isArray(parsed) ? fixExtractedYears(parsed, clean, ['date']) : []
  } catch {
    return []
  }
}

// ─── Generic AI auto-fill extraction (passengers / accommodation) ────────
//
// The booking detail page offers an "AI Auto-fill" popup on each card. Both the
// upload (image/PDF) and paste-text modes funnel into these two helpers, which
// take a card-specific instruction block and always return a JSON array.

/** Runs a JSON-array extraction against an image/PDF, returning [] on any failure. */
async function extractArrayFromDocument(
  fileBase64: string,
  mimeType: string,
  instruction: string,
  callType: string,
  dateFields: string[] = [],
): Promise<Record<string, unknown>[]> {
  const isImage = mimeType.startsWith('image/')
  const docText = isImage ? null : Buffer.from(fileBase64, 'base64').toString('utf-8').slice(0, 6000)
  const messages: Parameters<typeof openai.chat.completions.create>[0]['messages'] = isImage
    ? [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${fileBase64}`, detail: 'high' } },
            { type: 'text', text: instruction },
          ],
        },
      ]
    : [
        {
          role: 'user',
          content: `${instruction}\n\nDOCUMENT TEXT:\n"""\n${docText}\n"""`,
        },
      ]

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      messages,
      temperature: 0,
      max_tokens: 1200,
    })
    await logAiUsage({ callType, model: 'gpt-4o', usage: response.usage, source: 'manual' })
    const rows = parseJsonArray(response.choices[0]?.message?.content)
    return docText && dateFields.length ? fixExtractedYears(rows, docText, dateFields) : rows
  } catch {
    return []
  }
}

/** Runs a JSON-array extraction against pasted free-form text, returning [] on any failure. */
async function extractArrayFromText(
  text: string,
  instruction: string,
  callType: string,
  dateFields: string[] = [],
): Promise<Record<string, unknown>[]> {
  const clean = (text ?? '').trim().slice(0, 6000)
  if (!clean) return []
  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      temperature: 0,
      max_tokens: 1200,
      messages: [{ role: 'user', content: `${instruction}\n\nTEXT:\n"""\n${clean}\n"""` }],
    })
    await logAiUsage({ callType, model: 'gpt-4o', usage: response.usage, source: 'manual' })
    const rows = parseJsonArray(response.choices[0]?.message?.content)
    return dateFields.length ? fixExtractedYears(rows, clean, dateFields) : rows
  } catch {
    return []
  }
}

// ─── Date grounding for extraction prompts ────────────────────────────────
//
// The models have no notion of "today" — left to themselves they date anything
// with a missing year to their training era (2023). Every prompt that asks for
// a date therefore states the real current date, and `fixExtractedYears()`
// repairs whatever slips through.

/** Today's date, stated for the model so "current year" means the real one. */
function todayContext(): string {
  const now = new Date()
  return `Today's date is ${now.toISOString().slice(0, 10)}. The current year is ${now.getFullYear()}.`
}

const YEAR_IN_TEXT = /\b(19|20)\d{2}\b/
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Rewrites the year on extracted ISO dates to the current year when the source
 * material never mentioned a year — the model guessed it, so the guess is wrong.
 * If the source does contain a 4-digit year the dates are left untouched, so
 * genuinely historical documents still import correctly.
 */
function fixExtractedYears<T extends Record<string, unknown>>(
  rows: T[],
  sourceText: string,
  dateFields: string[],
): T[] {
  if (YEAR_IN_TEXT.test(sourceText)) return rows

  // Rows arrive in trip order, so a month/day that goes backwards means the
  // itinerary crossed New Year — that segment belongs to the following year.
  let year = new Date().getFullYear()
  let prevMonthDay = ''

  return rows.map((row) => {
    const fixed = { ...row }
    for (const field of dateFields) {
      const value = fixed[field]
      if (typeof value !== 'string') continue
      const match = ISO_DATE.exec(value)
      if (!match) continue
      const monthDay = `${match[2]}-${match[3]}`
      if (prevMonthDay && monthDay < prevMonthDay) year += 1
      prevMonthDay = monthDay
      ;(fixed as Record<string, unknown>)[field] = `${year}-${monthDay}`
    }
    return fixed
  })
}

/** Pulls the first JSON array out of a model response; [] when there is none. */
function parseJsonArray(content: string | null | undefined): Record<string, unknown>[] {
  const trimmed = (content ?? '[]').trim()
  const jsonStr = trimmed.startsWith('[') ? trimmed : (trimmed.match(/\[[\s\S]*\]/)?.[0] ?? '[]')
  try {
    const parsed = JSON.parse(jsonStr)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const PASSENGER_INSTRUCTION = `The source below is a passenger list / ticket / passport scan / tour confirmation.
Extract every UNIQUE traveller and CORRECT the data.

Return ONLY a JSON array of passenger objects:
[
  {
    "name": "full name as printed, title-cased, without Mr/Mrs/Ms prefix",
    "type": "ADULT | CHILD | INFANT — infer from age or labels (under 2 → INFANT, 2-11 → CHILD, else ADULT)",
    "age": "age in years as a number, or null if unknown",
    "passport": "passport number if visible, else empty string",
    "nationality": "nationality/country if visible, else empty string",
    "contact": "phone or email for this traveller if visible, else empty string"
  }
]
Rules:
- Deduplicate the same person appearing more than once.
- Keep the order they appear in; the lead/primary passenger first if identifiable.
- Fix obvious OCR typos in names, but never invent a passenger.
- Return [] if there is no passenger data. Return ONLY the JSON array.`

const ACCOMMODATION_INSTRUCTION = () => `${todayContext()}

The source below contains hotel / accommodation details (a voucher, hotel list, or itinerary).
Extract every UNIQUE hotel stay and CORRECT the data.

Return ONLY a JSON array of accommodation objects:
[
  {
    "hotel": "hotel name",
    "city": "city the hotel is in",
    "checkIn": "YYYY-MM-DD (use a year stated in the source; if none is stated use the current year given above — NEVER guess a past year)",
    "checkOut": "YYYY-MM-DD",
    "roomType": "room type e.g. Deluxe Twin — empty string if unknown",
    "mealType": "meal plan e.g. Bed & Breakfast, Half Board — empty string if unknown",
    "contact": "hotel phone number if visible, else empty string",
    "address": "street address if visible, else empty string",
    "ownArrangement": true or false
  }
]
Rules:
- "ownArrangement" is true when the source says the guest/agent booked that hotel themselves — e.g. "(Own arrangement)", "Own arrangements", "Own hotel", "Self arranged", "Booked by guest", "Direct booking" next to the hotel. Otherwise false.
- When a hotel name carries such a tag, REMOVE the tag from "hotel" (e.g. "Sepon Blue Hotel (Own arrangement)" → hotel "Sepon Blue Hotel", ownArrangement true). Never drop the stay itself.
- Deduplicate the same stay appearing more than once.
- Normalise all dates to YYYY-MM-DD; if only a check-in date plus a night count is given, compute the check-out date.
- Fix obvious typos in hotel/city names, but never invent a stay.
- Return [] if there is no accommodation data. Return ONLY the JSON array.`

export type ExtractedPassenger = {
  name: string; type: string; age: number | null
  passport: string; nationality: string; contact: string
}
export type ExtractedAccommodation = {
  hotel: string; city: string; checkIn: string; checkOut: string
  roomType: string; mealType: string; contact: string; address: string
  ownArrangement?: boolean
}

/**
 * Pasted-text safety net for the own-arrangement flag.
 *
 * Vouchers write the tag straight after the hotel name ("Sepon Blue Hotel
 * (Own arrangement)"). The model tidies the name and has, in the past, dropped
 * the tag with it — the stay then came through as company-arranged. So for any
 * row the model did not flag, look at the source text just after the hotel's
 * name and flag it when own-arrangement wording sits there.
 */
const OWN_TAG_NEAR_NAME = /^[\s,:;|()\[\]–-]*(own[\s-]*arrang|own\s*(hotel|acc|stay|basis|booking)|self[\s-]*(book|arrang)|booked\s*by\s*(the\s*)?(guest|client|customer|agent|pax)|direct[\s-]*book)/i

function markOwnArrangementFromText(rows: Record<string, unknown>[], text: string): Record<string, unknown>[] {
  const flat = text.replace(/\s+/g, ' ').toLowerCase()
  return rows.map((r) => {
    const own = r.ownArrangement === true || r.ownArrangement === 'true'
    const hotel = String(r.hotel ?? '').replace(/\s+/g, ' ').trim()
    // The tag may have survived inside the name — strip it there too.
    const tagInName = /\s*[(\[]?\s*own[\s-]*arrange?ments?\s*[)\]]?\s*$/i
    const cleanHotel = hotel.replace(tagInName, '').trim()
    if (own) return { ...r, hotel: cleanHotel || hotel, ownArrangement: true }
    if (cleanHotel !== hotel && cleanHotel) return { ...r, hotel: cleanHotel, ownArrangement: true }
    const at = cleanHotel ? flat.indexOf(cleanHotel.toLowerCase()) : -1
    if (at >= 0 && OWN_TAG_NEAR_NAME.test(flat.slice(at + cleanHotel.length, at + cleanHotel.length + 40))) {
      return { ...r, ownArrangement: true }
    }
    // Leave it unset (not false) so the page's text heuristic still gets a say.
    const { ownArrangement: _drop, ...rest } = r
    return rest
  })
}

export async function extractPassengersFromDocument(fileBase64: string, mimeType: string): Promise<ExtractedPassenger[]> {
  return await extractArrayFromDocument(fileBase64, mimeType, PASSENGER_INSTRUCTION, 'extract_passengers_file') as ExtractedPassenger[]
}

export async function extractPassengersFromText(text: string): Promise<ExtractedPassenger[]> {
  return await extractArrayFromText(text, PASSENGER_INSTRUCTION, 'extract_passengers_text') as ExtractedPassenger[]
}

const STAY_DATE_FIELDS = ['checkIn', 'checkOut']

export async function extractAccommodationsFromDocument(fileBase64: string, mimeType: string): Promise<ExtractedAccommodation[]> {
  const rows = await extractArrayFromDocument(fileBase64, mimeType, ACCOMMODATION_INSTRUCTION(), 'extract_accommodations_file', STAY_DATE_FIELDS)
  // No source text to re-read here; still honour the model's flag and strip a tag left in the name.
  return markOwnArrangementFromText(rows, '') as ExtractedAccommodation[]
}

export async function extractAccommodationsFromText(text: string): Promise<ExtractedAccommodation[]> {
  const rows = await extractArrayFromText(text, ACCOMMODATION_INSTRUCTION(), 'extract_accommodations_text', STAY_DATE_FIELDS)
  return markOwnArrangementFromText(rows, text) as ExtractedAccommodation[]
}

export async function extractConfirmationTickets(
  fileBase64: string,
  mimeType: string,
): Promise<Array<{
  name: string
  adultRate: number
  childRate: number
  adultCount: number
  childCount: number
  total: number
}>> {
  const isImage = mimeType.startsWith('image/')
  const messages: Parameters<typeof openai.chat.completions.create>[0]['messages'] = isImage
    ? [
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${fileBase64}`, detail: 'high' },
            },
            {
              type: 'text',
              text: `This image is from a tour confirmation document. Extract ALL entrance ticket / entrance fee line items from it — whether they appear in a structured "Other Rates" table OR as bullet-point/list mentions anywhere in the document.

Return a JSON array:
[
  {
    "name": "full item name e.g. Pinnawala Elephant Orphanage - Entrance Ticket",
    "adultRate": 11.8,
    "childRate": 0,
    "adultCount": 4,
    "childCount": 0,
    "total": 47.20
  }
]

Rules:
- For structured "Other Rates" tables: parse Pax | Rate | Total columns exactly.
  Parse "adult: 4" as adultCount=4, "child: 2" as childCount=2.
  Rate = per-person cost. Total = (adultRate × adultCount) + (childRate × childCount).
- For plain bullet-list or text mentions of tickets/entrance fees (e.g. "Pinnawala Elephant Orphanage - Entrance Ticket", "Entrance fees to: Madu River Safari, Turtle Hatchery"):
  Extract each ticket name. Set adultRate=0, childRate=0, adultCount=0, childCount=0, total=0 (rates unknown — user will fill in later).
- Skip rows that are just subtotals/grand-totals with no item name.
- Do NOT skip an item just because it has no rate — include it with zero rates.
- Avoid duplicate items: if the same ticket appears in both a bullet list AND an "Other Rates" table, include it ONCE using the table data (which has the rate).
- Return [] only if there are absolutely no ticket/entrance fee mentions in the image.
- Return ONLY the JSON array, no extra text.`,
            },
          ],
        },
      ]
    : [
        {
          role: 'user',
          content: `Extract entrance ticket/other rates items from this text as JSON array with fields: name, adultRate, childRate, adultCount, childCount, total. Return [] if none. Text:\n${Buffer.from(fileBase64, 'base64').toString('utf-8').slice(0, 2000)}`,
        },
      ]

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      messages,
      temperature: 0,
      max_tokens: 600,
    })
    await logAiUsage({ callType: 'extract_confirmation_tickets', model: 'gpt-4o', usage: response.usage, source: 'manual' })
    const content = response.choices[0]?.message?.content ?? '[]'
    const trimmed = content.trim()
    const jsonStr = trimmed.startsWith('[') ? trimmed : (trimmed.match(/\[[\s\S]*\]/)?.[0] ?? '[]')
    const parsed = JSON.parse(jsonStr)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export async function getBookingAISuggestion(
  question: string,
  bookingContext: string,
): Promise<string> {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      {
        role: 'system',
        content: `You are a helpful travel booking assistant for AppleHolidays.
Answer questions about bookings concisely and helpfully.
Booking context: ${bookingContext.slice(0, 4000)}`,
      },
      { role: 'user', content: question },
    ],
    temperature: 0.3,
    max_tokens: 500,
  })

  await logAiUsage({ callType: 'ai_suggestion', model: 'gpt-4o', usage: response.usage, source: 'manual' })
  return response.choices[0]?.message?.content ?? 'Unable to generate response.'
}

// ─── Customer origin detection ───────────────────────────────────────────────

export interface CustomerOrigin {
  /** Full English country name, e.g. "India" */
  country: string
  /** ISO 3166-1 alpha-2 code, e.g. "IN" — uppercase */
  iso2: string
  /** Departure city / airport the customer flew out from, if known */
  city: string | null
  /** high | medium | low */
  confidence: 'high' | 'medium' | 'low'
  /** One short sentence explaining the reasoning */
  reasoning: string
}

/**
 * Works out which country a customer travelled FROM (their home / origin) using
 * their inbound flight routing plus any agent/contact/passenger hints. The
 * first inbound flight's departure airport is the strongest signal — GPT maps
 * airport codes/cities to countries and reconciles that with the other hints.
 */
export async function identifyCustomerOrigin(
  input: {
    flights: { flightNo?: string | null; date?: string | null; fromApt?: string | null; toApt?: string | null; airline?: string | null }[]
    agentCountry?: string | null
    contactCountry?: string | null
    nationalities?: (string | null | undefined)[]
    operationCountry?: string | null
  },
  bookingRef?: string,
): Promise<CustomerOrigin> {
  const context = JSON.stringify({
    flights: input.flights.slice(0, 12),
    agentCountry: input.agentCountry ?? null,
    contactCountry: input.contactCountry ?? null,
    nationalities: (input.nationalities ?? []).filter(Boolean),
    tourOperatingIn: input.operationCountry ?? null,
  })

  const response = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [
      {
        role: 'system',
        content: `You are a travel-operations analyst. Determine the COUNTRY a customer travelled FROM (their home / point of origin) for a tour.

Rules:
- The tour operates in "tourOperatingIn"; that is the DESTINATION, never the origin. Ignore it as an origin candidate.
- The strongest signal is the first inbound flight: its departure airport ("fromApt") is closest to the customer's home country. Map airport IATA codes or city names to their country (e.g. BOM/DEL → India, LHR → United Kingdom, DXB → United Arab Emirates, SIN → Singapore).
- If only the flight home is listed (it leaves the tour country, or is dated at the end of the trip), its ARRIVAL airport is the home country.
- Flights inside the tour country say nothing about the origin. If nothing else is known, return an empty iso2.
- If a flight connects (e.g. DEL→DXB→CMB), the ORIGINAL departure airport of the earliest inbound segment indicates the home country.
- Use agentCountry, contactCountry and passenger nationalities to confirm or break ties.
- Return your best single answer even with partial data; set confidence accordingly.

Respond ONLY with strict JSON:
{"country":"<full English name>","iso2":"<ISO alpha-2 uppercase>","city":"<departure city or airport name or null>","confidence":"high|medium|low","reasoning":"<one short sentence>"}`,
      },
      { role: 'user', content: `Booking signals:\n${context}` },
    ],
    temperature: 0,
    max_tokens: 200,
    response_format: { type: 'json_object' },
  })

  await logAiUsage({ callType: 'customer_origin', model: 'gpt-4o-mini', usage: response.usage, bookingRef, source: 'manual' })

  const raw = response.choices[0]?.message?.content ?? '{}'
  let parsed: Partial<CustomerOrigin> = {}
  try { parsed = JSON.parse(raw) } catch { /* fall through to defaults */ }

  const iso2 = String(parsed.iso2 ?? '').trim().toUpperCase().slice(0, 2)
  return {
    country: String(parsed.country ?? 'Unknown').trim() || 'Unknown',
    iso2: /^[A-Z]{2}$/.test(iso2) ? iso2 : '',
    city: parsed.city ? String(parsed.city).trim() : null,
    confidence: (['high', 'medium', 'low'] as const).includes(parsed.confidence as never) ? parsed.confidence as CustomerOrigin['confidence'] : 'low',
    reasoning: String(parsed.reasoning ?? '').trim() || 'Derived from available booking signals.',
  }
}

// ─── Destination hero images (DALL·E 3) ──────────────────────────────────────

/**
 * Generates a cute, dreamy travel-poster background for a destination and
 * returns the raw PNG bytes. Callers are expected to cache the result on disk
 * (one image per destination slug) — this is a paid call (~$0.08 / image).
 */
export async function generateDestinationImage(destination: string): Promise<Buffer> {
  const prompt =
    `A cute, dreamy travel-poster illustration of ${destination}. ` +
    `Soft pastel colours, warm golden light, iconic landmarks and nature of the destination, ` +
    `whimsical kawaii storybook style, gentle gradients, tiny cute details, no text, no words, ` +
    `vertical portrait composition suitable as a phone wallpaper background, highly detailed, joyful and inviting.`

  // This deployment's OpenAI backend serves gpt-image-1 (portrait 1024x1536,
  // quality low|medium|high|auto, always returns b64 — no response_format).
  const model = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1'
  const response = await openai.images.generate({
    model,
    prompt,
    n: 1,
    size: '1024x1536',
    quality: 'medium',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any)

  const datum = response.data?.[0]
  let buffer: Buffer
  if (datum?.b64_json) {
    buffer = Buffer.from(datum.b64_json, 'base64')
  } else if (datum?.url) {
    const img = await fetch(datum.url)
    if (!img.ok) throw new Error(`Image download failed: ${img.status}`)
    buffer = Buffer.from(await img.arrayBuffer())
  } else {
    throw new Error('Image generation returned no data')
  }

  // Best-effort cost log (image API returns no token usage)
  try {
    const { prisma } = await import('@/lib/prisma')
    await prisma.aiUsageLog.create({
      data: {
        callType: 'destination_image', model: 'dall-e-3',
        promptTokens: 0, completionTokens: 0, totalTokens: 0,
        estimatedCostUsd: 0.08, source: 'portal',
      },
    })
  } catch { /* never let logging crash the flow */ }

  return buffer
}

// ─── Web-search image fallback ───────────────────────────────────────────────

const IMG_URL_RE = /https?:\/\/[^\s"'<>()]+?\.(?:jpg|jpeg|png|webp)/i
const UA = 'AppleHolidays-Portal/1.0 (+https://aahaas.com)'

// Skip non-scenic imagery: flags, maps, emblems, logos, icons, vector art, and
// off-theme results (war/memorial/historical) that pollute bare-country searches.
const BAD_IMG_RE = /flag|\bmap\b|locator|emblem|coat[_-]?of[_-]?arms|logo|icon|seal|\.svg|veteran|memorial|\bwar\b|cemetery|protest|militar|aerial/i

/** Downloads an image URL and returns its bytes, validating it's a real photo. */
async function downloadImage(url: string): Promise<Buffer> {
  if (BAD_IMG_RE.test(url)) throw new Error('non-scenic image skipped')
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' })
  if (!res.ok) throw new Error(`download ${res.status}`)
  const ct = res.headers.get('content-type') ?? ''
  if (!ct.startsWith('image/') || ct.includes('svg')) throw new Error(`not a photo (${ct})`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 20_000) throw new Error('image too small (likely an icon/flag)')
  return buf
}

/** Wikimedia Commons photo search — last-resort source of real scenic photos. */
async function commonsImageUrls(destination: string): Promise<string[]> {
  try {
    const term = `${destination.split(',')[0].trim()} tourism scenery cityscape`
    const api = 'https://commons.wikimedia.org/w/api.php?format=json&action=query' +
      '&generator=search&gsrnamespace=6&gsrlimit=12' +
      `&gsrsearch=${encodeURIComponent(term)}` +
      '&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1600'
    const res = await fetch(api, { headers: { 'User-Agent': UA } })
    if (!res.ok) return []
    const j = await res.json()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pages: any[] = Object.values(j?.query?.pages ?? {})
    return pages
      .map(p => p?.imageinfo?.[0])
      .filter(info => info && typeof info.mime === 'string' && info.mime.startsWith('image/') && !info.mime.includes('svg'))
      // Prefer a resized 1600px thumbnail (fast, landscape-friendly) over the full original.
      .map(info => info.thumburl || info.url)
      .filter((u: string) => u && !BAD_IMG_RE.test(u))
  } catch { return [] }
}

/** Resolve a possibly-messy query to a real Wikipedia article title. */
async function resolveWikipediaTitle(query: string): Promise<string | null> {
  try {
    const api = `https://en.wikipedia.org/w/api.php?format=json&action=opensearch&limit=1&search=${encodeURIComponent(query)}`
    const res = await fetch(api, { headers: { 'User-Agent': UA } })
    if (!res.ok) return null
    const j = await res.json()
    return Array.isArray(j?.[1]) && j[1][0] ? j[1][0] : null
  } catch { return null }
}

/** Wikipedia REST lead image — reliable source (filtered to skip flags/maps). */
async function wikipediaImageUrl(destination: string): Promise<string | null> {
  const fetchSummaryImage = async (title: string): Promise<string | null> => {
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, {
      headers: { 'User-Agent': UA },
    })
    if (!res.ok) return null
    const j = await res.json()
    const url = j?.originalimage?.source ?? j?.thumbnail?.source ?? null
    return url && !BAD_IMG_RE.test(url) ? url : null
  }
  try {
    const clean = destination.split(',')[0].trim()
    // Try the title directly, then fall back to search-resolving it.
    return (await fetchSummaryImage(clean))
      ?? (await (async () => {
        const resolved = await resolveWikipediaTitle(clean)
        return resolved ? fetchSummaryImage(resolved) : null
      })())
  } catch { return null }
}

/**
 * Fallback for when image generation fails: uses OpenAI web search to find a
 * real travel photo of the destination on the internet, downloads it, and
 * returns the bytes. Falls back to Wikipedia's page image if search yields
 * nothing usable. Throws only if no working image could be obtained.
 */
// Bare country names are ambiguous (Wikipedia gives a flag; searches surface
// war/memorial content). Map them to an iconic, unmistakably scenic landmark so
// every image source returns a beautiful, on-theme photo.
const COUNTRY_LANDMARK: Record<string, string> = {
  'vietnam': 'Ha Long Bay',
  'sri lanka': 'Sigiriya',
  'singapore': 'Marina Bay Sands',
  'malaysia': 'Petronas Towers',
  'singapore and malaysia': 'Marina Bay Sands',
}

export async function fetchDestinationImageFromWeb(destination: string): Promise<Buffer> {
  const candidates: string[] = []
  // Resolve a bare country to a landmark; keep specific destinations as-is.
  const key = destination.split(',')[0].trim().toLowerCase()
  const subject = COUNTRY_LANDMARK[key] ?? destination

  // 1) Ask OpenAI (with live web search) for direct, hotlinkable image URLs.
  try {
    const res = await openai.responses.create({
      model: process.env.OPENAI_SEARCH_MODEL || 'gpt-4o',
      tools: [{ type: 'web_search_preview' }],
      input:
        `Find real, currently-working DIRECT image file URLs (ending in .jpg, .jpeg, .png or .webp) ` +
        `of beautiful, vibrant, full-colour TOURISM photographs of ${subject}: ` +
        `iconic landmarks, scenic landscapes, beaches, temples, or cityscapes that make people want to travel there. ` +
        `Do NOT return flags, maps, emblems, logos, war or memorial imagery, or black-and-white historical photos. ` +
        `Strongly prefer images hosted on upload.wikimedia.org. ` +
        `Reply with 3 to 5 raw URLs only, one per line, no other text.`,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const text: string = (res as any).output_text ?? ''
    for (const line of text.split(/\s+/)) {
      const m = line.match(IMG_URL_RE)
      if (m && !BAD_IMG_RE.test(m[0])) candidates.push(m[0])
    }
    console.log(`[destination-image] web search yielded ${candidates.length} candidate URL(s) for "${subject}"`)
  } catch (e) {
    console.warn('[destination-image] web search unavailable:', (e as Error).message)
  }

  // 2) Wikimedia Commons scenic-photo search (reliable, real photos).
  candidates.push(...await commonsImageUrls(subject))

  // 3) Wikipedia lead image as a last resort.
  const wiki = await wikipediaImageUrl(subject)
  if (wiki) candidates.push(wiki)

  // 4) Try each candidate until one downloads as a valid photo.
  const seen = new Set<string>()
  for (const url of candidates) {
    if (seen.has(url)) continue
    seen.add(url)
    try {
      const buf = await downloadImage(url)
      try {
        const { prisma } = await import('@/lib/prisma')
        await prisma.aiUsageLog.create({
          data: {
            callType: 'destination_image_web', model: 'web-search',
            promptTokens: 0, completionTokens: 0, totalTokens: 0,
            estimatedCostUsd: 0.03, source: 'portal',
          },
        })
      } catch { /* ignore logging errors */ }
      return buf
    } catch (e) {
      console.warn(`[destination-image]   ✗ ${url.slice(0, 90)} — ${(e as Error).message}`)
    }
  }

  throw new Error('No usable web image found for destination')
}

// ─── Place photos (Journey Map) ──────────────────────────────────────────

/**
 * Photo filter for a *named place*, deliberately looser than `BAD_IMG_RE`.
 *
 * That constant exists for bare-country hero images, where a search for
 * "Vietnam" surfaces flags, war photography and locator maps. Here the subject
 * is already a specific attraction, so the only real risk is chrome — flags,
 * logos, maps, vector art. Notably `aerial` is NOT excluded: for a landmark
 * like Ba Na Hills the aerial shots are the best photographs on Commons, and
 * the country-level rule was throwing every one of them away.
 */
const BAD_PLACE_IMG_RE = /flag|locator|emblem|coat[_-]?of[_-]?arms|logo|\bicon\b|seal|\.svg|diagram|chart|\bmap\b/i

/**
 * Wikimedia Commons file search for one place.
 *
 * Kept separate from `commonsImageUrls` because that helper appends
 * "tourism scenery cityscape" to the query — good for widening a bare country
 * name, fatal for a specific attraction: Commons returns zero results for
 * "Ba Na Hills tourism scenery cityscape" and twelve for "Ba Na Hills".
 */
async function commonsPlacePhotos(term: string, limit = 12): Promise<string[]> {
  try {
    const api = 'https://commons.wikimedia.org/w/api.php?format=json&action=query' +
      `&generator=search&gsrnamespace=6&gsrlimit=${limit}` +
      `&gsrsearch=${encodeURIComponent(term)}` +
      '&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1600'
    const res = await fetch(api, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) return []
    const j = await res.json()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pages: any[] = Object.values(j?.query?.pages ?? {})
    return pages
      .map(p => p?.imageinfo?.[0])
      .filter(info => info && typeof info.mime === 'string' && info.mime.startsWith('image/') && !info.mime.includes('svg'))
      .map(info => info.thumburl || info.url)
      .filter((u: string) => u && !BAD_PLACE_IMG_RE.test(u))
  } catch { return [] }
}

/**
 * Is this URL worth putting in the gallery?
 *
 * A 429 counts as a pass. Wikimedia rate-limits bursts of HEAD requests, and
 * treating a throttled probe as a dead link would silently drop good photos —
 * the browser fetches them later, one at a time, and the gallery drops any
 * genuinely broken tile through the image `onError` handler anyway.
 */
async function imageUrlIsLive(url: string): Promise<boolean> {
  if (BAD_PLACE_IMG_RE.test(url)) return false
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      headers: { 'User-Agent': UA },
      redirect: 'follow',
      signal: AbortSignal.timeout(6000),
    })
    if (res.status === 429) return true
    if (!res.ok) return false
    const ct = res.headers.get('content-type') ?? ''
    if (!ct.startsWith('image/') || ct.includes('svg')) return false
    const len = Number(res.headers.get('content-length') ?? '0')
    // A sub-15KB payload is an icon or a badge, not a photograph.
    return len === 0 || len > 15_000
  } catch { return false }
}

/**
 * Real, hotlinkable photographs of a place, for the Journey Map's activity popup.
 *
 * Order matters. Commons and Wikipedia come first because their URLs are
 * addresses resolved from an API and therefore exist; the model's web-search
 * results come last, and only when the free sources came up short, because a
 * language model asked for image URLs will confidently produce ones that never
 * existed. Everything returned has been probed, so the gallery is not a wall
 * of broken tiles.
 */
export async function findPlacePhotos(subject: string, limit = 5): Promise<string[]> {
  const place = subject.split(',')[0].trim()
  const withCity = subject.split(',').slice(0, 2).join(',').trim()

  const candidates: string[] = []

  // The specific name first, then name + city to catch places whose Commons
  // files are titled after the city ("Golden Bridge Da Nang").
  candidates.push(...await commonsPlacePhotos(place))
  if (withCity && withCity !== place) candidates.push(...await commonsPlacePhotos(withCity))

  const wiki = await wikipediaImageUrl(place)
  if (wiki) candidates.push(wiki)

  const unique = Array.from(new Set(candidates))

  // Probe in small parallel batches: sequential probing costs ~1s per photo,
  // and an unbounded burst is what triggers Wikimedia's rate limiter.
  const out: string[] = []
  for (let i = 0; i < unique.length && out.length < limit; i += 4) {
    const batch = unique.slice(i, i + 4)
    const results = await Promise.all(batch.map(async u => [u, await imageUrlIsLive(u)] as const))
    for (const [u, ok] of results) {
      if (ok && out.length < limit) out.push(u)
    }
  }

  if (out.length >= 2) return out

  // Free sources were thin — fall back to a live web search.
  try {
    const res = await openai.responses.create({
      model: process.env.OPENAI_SEARCH_MODEL || 'gpt-4o',
      tools: [{ type: 'web_search_preview' }],
      input:
        `Find real, currently-working DIRECT image file URLs (ending in .jpg, .jpeg, .png or .webp) ` +
        `of beautiful full-colour TOURISM photographs of ${subject}. ` +
        `Strongly prefer images hosted on upload.wikimedia.org. ` +
        `No flags, maps, logos or emblems. ` +
        `Reply with 3 to 5 raw URLs only, one per line, no other text.`,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const text: string = (res as any).output_text ?? ''
    const found: string[] = []
    for (const token of text.split(/\s+/)) {
      const m = token.match(IMG_URL_RE)
      if (m && !BAD_PLACE_IMG_RE.test(m[0]) && !out.includes(m[0])) found.push(m[0])
    }
    for (const u of found) {
      if (out.length >= limit) break
      if (await imageUrlIsLive(u)) out.push(u)
    }
  } catch (e) {
    console.warn('[place-photos] web search unavailable:', (e as Error).message)
  }

  return out
}
