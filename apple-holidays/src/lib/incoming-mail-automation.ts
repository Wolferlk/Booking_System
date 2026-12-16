import { agendaSealFor, noteHeld } from '@/lib/agenda-confirm'
import { prisma } from '@/lib/prisma'
import { logActivity, ACTION } from '@/lib/activity'
import { classifyPNLCategories } from '@/lib/openai'
import { extractBookingFromEmail, type ProcessedEmail, type MailboxKind, type EmailAttachment } from '@/lib/mail-processor'
import { parsePNLXlsx } from '@/lib/parsers/xlsx-parser'
import { detectCountryFromText, detectCountryFromRef } from '@/lib/country-detection'
import { normalizeCurrencyCode } from '@/lib/utils'
import { applySriLankaMovementDefaults } from '@/lib/agenda-sri-lanka-rules'
import { isUntimedAirportTransfer, type LinkableFlight } from '@/lib/agenda-flight-link'
import { loadFlightPickupRules } from '@/lib/flight-pickup-rules-server'
import { dedupeAgendaItems } from '@/lib/agenda-dedupe'
import { fillConfirmationDescriptions } from '@/lib/agenda-confirmation-fill'
import { SERVICE_TYPE_VALUES } from '@/lib/service-types'
import { hasVehicleMovement, isLeisureTitle, isSharedTitle, hasSharedSignal, SHARED_SERVICE_RE, PRIVATE_SERVICE_RE, applyOwnArrangementDays, sellsTransfersByLine, type OwnStay } from '@/lib/agenda-service-type'
import { recordAmendmentVersion, bumpVersionAndSnapshot, snapshotInitialVersion } from '@/lib/booking-versions'
import { statusAfterAmendment } from '@/lib/state-machine'
import { loadChildGuard, resyncFlights } from '@/lib/data-protection-server'
import fs from 'fs'
import path from 'path'
import { autoLeisureFlag, leisureAutoEnabled } from '@/lib/leisure-auto'
import { fixSameDayTimes, fixToursBeforeArrival } from '@/lib/agenda-same-day-times'
import { airportCoveredSources } from '@/lib/agenda-airport-coverage'

// ── Terminal logging helpers ──────────────────────────────────────────────────

const SEP = '─'.repeat(60)

function mailLog(label: string, value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return
  const pad = 14
  console.log(`[Mail]  ${label.padEnd(pad)}: ${value}`)
}

function mailHeader(type: string, subject: string, from: string, fromName: string) {
  console.log(`\n${SEP}`)
  console.log(` NEW EMAIL  →  ${type}`)
  console.log(`  From    : ${fromName ? `${fromName} <${from}>` : from}`)
  console.log(`  Subject : ${subject}`)
  console.log(SEP)
}

type SyncResult = {
  bookingRef: string
  bookingId: string
  mode: 'TOUR_CONFIRMATION' | 'PNL'
  isNew: boolean
  pnlLines: number
  agendaItems: number
  status: 'GT_REVIEW' | 'PNL_WAITING'
}

const TICKETABLE_CATEGORIES = new Set(['HOTEL', 'TICKETS', 'CRUISE', 'WATER', 'GUIDES', 'FLIGHT_TICKETS'])

// Use IS number (VN/IS/SG/MY prefix) as the system ref when available; fall back to AH-prefixed ref
function generateRef(isNumber?: string | null): string {
  if (isNumber && IS_NUMBER_RE.test(isNumber)) return isNumber.toUpperCase()
  return `AH${Date.now().toString(36).toUpperCase().slice(-6)}`
}

// IS Number pattern: VN / IS / SG / MY / AH followed by digits
const IS_NUMBER_RE = /^(VN|IS|SG|MY|AH)\d{3,}/i

// CNTL number pattern: digits followed by CNTL, or CNTL followed by digits
const CNTL_RE = /^\d+CNTL$|^CNTL\d+$/i

/**
 * Some TC Tour Refs embed the IS Number after `||` or ` / `.
 * e.g. "463720CNTL||SG22228" or "459773CNTL / VN19428"
 * Returns { tourRef, isNumber, cntlNumber } where cntlNumber is populated
 * when the tourRef portion matches a CNTL pattern.
 */
function splitTourRef(raw: string | null): { tourRef: string | null; isNumber: string | null; cntlNumber: string | null } {
  if (!raw) return { tourRef: null, isNumber: null, cntlNumber: null }

  let before: string = raw
  let embeddedIsNumber: string | null = null

  // Check for || separator
  const pipeIdx = raw.indexOf('||')
  if (pipeIdx !== -1) {
    const b = raw.slice(0, pipeIdx).trim()
    const a = raw.slice(pipeIdx + 2).trim()
    if (IS_NUMBER_RE.test(a)) { before = b; embeddedIsNumber = a.toUpperCase() }
  }
  // Check for " / " separator
  if (!embeddedIsNumber) {
    const slashIdx = raw.indexOf(' / ')
    if (slashIdx !== -1) {
      const b = raw.slice(0, slashIdx).trim()
      const a = raw.slice(slashIdx + 3).trim()
      if (IS_NUMBER_RE.test(a)) { before = b; embeddedIsNumber = a.toUpperCase() }
    }
  }

  const cntlNumber = CNTL_RE.test(before) ? before.toUpperCase() : null
  const tourRef    = cntlNumber ? null : (before || null)
  return { tourRef, isNumber: embeddedIsNumber, cntlNumber }
}

function normalizeType(type: MailboxKind): 'TOUR_CONFIRMATION' | 'PNL' {
  return type === 'PNL' ? 'PNL' : 'TOUR_CONFIRMATION'
}

function pickAttachment(attachments: EmailAttachment[], extensions: string[]): EmailAttachment | null {
  return attachments.find(att => extensions.some(ext => att.name.toLowerCase().endsWith(ext))) ?? null
}

function loadConditions(): string {
  const conditionsPath = path.join(process.cwd(), 'public', 'Generating_Agenda_conditions.md')
  try {
    return fs.readFileSync(conditionsPath, 'utf-8')
  } catch {
    return ''
  }
}

const MEAL_ABBREV: Record<string, string> = {
  'B':   'Breakfast',
  'L':   'Lunch',
  'D':   'Dinner',
  'BL':  'Breakfast, Lunch',
  'LB':  'Breakfast, Lunch',
  'BD':  'Breakfast, Dinner',
  'DB':  'Breakfast, Dinner',
  'LD':  'Lunch, Dinner',
  'DL':  'Lunch, Dinner',
  'BLD': 'Breakfast, Lunch, Dinner',
  'BDL': 'Breakfast, Lunch, Dinner',
  'LBD': 'Breakfast, Lunch, Dinner',
}

function normalizeMealPlan(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null
  const trimmed = raw.trim()
  const upper = trimmed.toUpperCase().replace(/[\s,\/]+/g, '')
  if (MEAL_ABBREV[upper]) return MEAL_ABBREV[upper]
  return trimmed
}

/**
 * How much of the booking document the movement-chart call may read.
 *
 * This used to be 10,000 characters, which is roughly the first five days of a
 * MakeMyTrip TC — everything after that was invisible to the model, so the later
 * days of a long tour came back missing or invented and the chart no longer
 * matched the confirmation. gpt-4o has a 128k context window, so the whole
 * document fits; the cap only exists to keep one pathological file from running
 * away.
 */
const MAX_AGENDA_DOC_CHARS = 120_000

async function buildAgendaItems(data: Awaited<ReturnType<typeof extractBookingFromEmail>>, bookingRef: string): Promise<any[]> {
  const openaiModule = await import('@/lib/openai')
  const openai = openaiModule.default
  const { logAiUsage } = openaiModule
  const conditions = loadConditions()

  const docText = JSON.stringify({
    bookingRef,
    tourDestination: data.tourDestination,
    arrivalDate:    data.arrivalDate,
    departureDate:  data.departureDate,
    paxAdults:      data.paxAdults,
    paxChildren:    data.paxChildren,
    flights:        data.flights,
    accommodations: data.accommodations,
    // Confirmed services (each MUST become at least one agenda item)
    packageIncludes: data.packageIncludes,
    itineraryItems: data.itineraryItems,
  }, null, 2)

  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      {
        role: 'system',
        content: `Vietnam/Asia tour operations expert. Generate movement chart from booking data.
RULES: ${conditions}

COVERAGE — MANDATORY (do NOT miss any confirmation):
- Produce at least ONE agenda item for EVERY entry in itineraryItems[]. Never merge, skip, drop, or collapse two confirmed services into one item.
- Also cover every service listed in packageIncludes[] — if a Package-Includes service has no matching itinerary day, RECONSTRUCT its date from the hotel city / check-in dates and add it as its own item.
- A single calendar date can (and often does) have MULTIPLE items — output them all separately.
- If itineraryItems has N entries, the output MUST have N items or more.

LOCATION + TITLE — MANDATORY (destination must travel with the tour title):
- "location" = the destination city / area for that item (e.g. "Phu Quoc", "Hanoi", "Da Nang", "Ha Long", "Colombo"). NEVER leave it empty. If a specific city is unclear, use the booking's tourDestination.
- "toPoint" for a TOUR/ACTIVITY = the COMPLETE verbatim activity title copied EXACTLY from itineraryItems[].title (or the packageIncludes line). Never shorten, paraphrase, or truncate. e.g. "Phu Quoc Airport to Hotel city center | Private Transfer" stays in full.
- "toPoint" for a TRANSFER = the exact destination (hotel name, or "CODE Airport").
- Together the item reads as "<destination city> — <full tour title>". Both must always be present.

SERVICE TYPE — MANDATORY (use exactly one of these values):
- International/domestic flight leg → serviceType="FLIGHT", meetingTime = depTime minus 3 hours, fromPoint = "Flight <flightNo>" (e.g. "Flight VZ123"), toPoint = destination airport code
- ARRIVAL airport road transfer (airport → hotel) → serviceType="PVT_TRANSFER" (or "SIC_TRANSFER" only if its title explicitly says "SIC"/"Shared"), meetingTime = flight arrTime PLUS 30 minutes (NOT 45), fromPoint = "Airport" or flight number, toPoint = hotel name
- DEPARTURE airport road transfer (hotel → airport) → serviceType="PVT_TRANSFER" (or "SIC_TRANSFER" only if its title explicitly says "SIC"/"Shared"), meetingTime = flight depTime minus 3 hours, fromPoint = hotel name, toPoint = "Airport"
- Shared / SIC tour or transfer: the word "SIC", "Shared", "Sharing" or "Seat-in-coach" must be EXPLICITLY in the ACTIVITY TITLE → serviceType="SIC_TRANSFER"
- Private tour / private transfer / waterfall / nature activity / "Private basis" → serviceType="PVT_TRANSFER"
- Hotel check-in / accommodation stay only → serviceType="ACCOMMODATION", meetingTime=null
- Private guided day tour (not SIC) → serviceType="PVT_TRANSFER"
- "Own Arrangement" / leisure day / free time / at leisure — PRESERVE EXACTLY, never convert to PVT_TRANSFER (even if fromPoint/toPoint are filled) → serviceType="OWN_ARRANGEMENT", meetingTime=null
- Ticket-only / self-guided / entrance only (no vehicle transfer) → serviceType="INTERNAL_TOUR", meetingTime=activity start time or 08:00
- Evening / night activity (night safari, night market, dinner cruise, dinner show, water puppet show, sunset tour) → the time in the confirmation, else 18:30 — never 08:00; its return leg to the hotel → meetingTime=null
- Two movements on the same day never share a meetingTime: if a later one's time is not in the confirmation, meetingTime=null rather than a copy

MEAL PLAN — Always use full English names (NEVER abbreviations like B, L, D):
- "Breakfast" (not B)
- "Lunch" (not L)
- "Dinner" (not D)
- "Breakfast, Lunch" (not BL)
- "Breakfast, Dinner" (not BD)
- "Breakfast, Lunch, Dinner" (not BLD)
- If TC states "Not Included" or meals are not provided, use null

ARRIVAL TRANSFER TIMING: meetingTime for arrival road transfer = flight arrival time + 30 minutes exactly.

SIC TIME RANGE — For SIC_TRANSFER items, always include timeFrom and timeTo fields:
- timeFrom: pickup/meeting time (e.g. "07:30")
- timeTo: estimated return time (e.g. "18:00")

Return JSON { "items": [{"date":"YYYY-MM-DD","location":"string","fromPoint":"string|null","toPoint":"string|null","details":"string|null","mealPlan":"Breakfast|Lunch|Dinner|Breakfast, Lunch|Breakfast, Dinner|Breakfast, Lunch, Dinner|null","meetingTime":"HH:MM or null","timeFrom":"HH:MM or null","timeTo":"HH:MM or null","serviceType":"PVT_TRANSFER|SIC_TRANSFER|OWN_ARRANGEMENT|FLIGHT|INTERNAL_TOUR|ACCOMMODATION"}] }`,
      },
      {
        role: 'user',
        content: `Generate movement chart for booking ${bookingRef}. `
          + `Cover the itinerary to the very last day — do not stop early.\n\n`
          + docText.slice(0, MAX_AGENDA_DOC_CHARS),
      },
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
    max_tokens: 16384,
  })
  await logAiUsage({ callType: 'agenda_generation', model: 'gpt-4o', usage: response.usage, bookingRef, source: 'email' })

  const content = response.choices[0]?.message?.content
  if (!content) return []
  try {
    const parsed = JSON.parse(content) as { items?: any[] }
    const rawItems: any[] = Array.isArray(parsed) ? parsed : (parsed.items ?? [])

    const AIRPORT_ROAD_RE  = /\b(airport|terminal|arr\.|dep\.|arrival|departure)\b/i
    const FLIGHT_RE        = /\b(fly|flight|✈|airline|airways)\b/i
    const ACCOMMODATION_RE = /\b(check.?in|check.?out|hotel stay|accommodation)\b/i
    const VALID_TYPES      = new Set<string>(SERVICE_TYPE_VALUES)

    const aiItems = rawItems.map((item: any) => {
      const from = String(item.fromPoint ?? '')
      const to   = String(item.toPoint   ?? '')
      const det  = String(item.details   ?? '')
      const loc  = String(item.location  ?? '')
      // Something is actually being driven: there is a pickup and a drop-off, or
      // the wording names a transfer. Used below to stop leisure/ticket wording
      // from stripping the driver off a movement that plainly has one.
      // Negated wording ("No transport or guide arranged" — the leisure template
      // in Generating_Agenda_conditions.md) and a leisure title with a habitual
      // from/to do not count — see lib/agenda-service-type.ts.
      const hasMovement = hasVehicleMovement(item)
      const sharedTitle = isSharedTitle(item)
      // An item the model failed to classify defaults to a PRIVATE TRANSFER, not
      // to OWN_ARRANGEMENT. The old default meant every unclassified confirmed
      // tour landed on the chart as the guest's own arrangement — no driver, no
      // vehicle, nobody allocated — which is exactly the "captured as
      // self-transfers" complaint. PVT is also what the interactive generator in
      // `api/bookings/[ref]/agenda/generate` defaults to, so the two pipelines
      // now agree. A free day still comes through: the model says so explicitly,
      // or isLeisureTitle() below reads it off the title.
      const aiType: string = VALID_TYPES.has(item.serviceType) ? item.serviceType : 'PVT_TRANSFER'
      let serviceType = aiType

      // OWN_ARRANGEMENT from the AI is preserved — unless the movement plainly
      // has a vehicle in it. "Vin Wonder & Safari Combo tickets & Grand World
      // Transfer" is a confirmed private transfer that the model likes to file as
      // the guest's own arrangement (or as tickets only) because of the words
      // "tickets" and "own"; charting it that way loses the driver allocation
      // entirely. A titled transfer wins over the model's label.
      if (aiType === 'OWN_ARRANGEMENT' && !hasMovement) {
        serviceType = 'OWN_ARRANGEMENT'
      } else if (aiType === 'INTERNAL_TOUR' && !hasMovement) {
        // Genuinely ticket-only: entrance or activity with no transport.
        serviceType = 'INTERNAL_TOUR'
      } else if (isLeisureTitle(item) && !hasMovement) {
        // Read off the movement's own title / destination, never off `details`.
        // Tour descriptions are full of "free time for shopping" and "relax on
        // the beach", and matching those turned confirmed, driven tours into
        // own-arrangement free days. A title that says leisure AND carries no
        // pickup or drop-off is a genuine free day. Checked before the flight
        // wording so "free time before your flight" stays a free day.
        serviceType = 'OWN_ARRANGEMENT'
      } else if (AIRPORT_ROAD_RE.test(from) || AIRPORT_ROAD_RE.test(to)) {
        // Airport road transfer → Private, unless the title says shared / SIC.
        serviceType = sharedTitle ? 'SIC_TRANSFER' : 'PVT_TRANSFER'
      } else if (sharedTitle) {
        // "SIC" / "Shared" / "Seat-in-coach" in the title → SIC. Before the
        // flight wording so a shared tour mentioning a flight stays shared.
        serviceType = 'SIC_TRANSFER'
      } else if (FLIGHT_RE.test(loc) || FLIGHT_RE.test(det)) {
        serviceType = 'FLIGHT'
      } else if (ACCOMMODATION_RE.test(det) || ACCOMMODATION_RE.test(loc)) {
        serviceType = 'ACCOMMODATION'
      }

      // Last word on the two labels that silently drop the driver: a movement
      // with a vehicle in it is a transfer, whatever the model called it. Shared
      // if the wording says SIC, private otherwise.
      if (hasMovement && (serviceType === 'OWN_ARRANGEMENT' || serviceType === 'INTERNAL_TOUR')) {
        serviceType = hasSharedSignal(item) ? 'SIC_TRANSFER' : 'PVT_TRANSFER'
      }

      const meetingTime = serviceType === 'OWN_ARRANGEMENT' || serviceType === 'ACCOMMODATION'
        ? null
        : (item.meetingTime ?? null)

      // Destination must always be present on the visible title line.
      const location = loc.trim() || (data.tourDestination ?? '')

      return {
        ...item,
        location,
        serviceType,
        meetingTime,
        mealPlan: normalizeMealPlan(item.mealPlan),
        timeFrom: item.timeFrom ?? null,
        timeTo:   item.timeTo   ?? null,
      }
    })

    // ── Coverage safety net ──────────────────────────────────────────────────
    // The AI can silently drop or merge confirmed services. Guarantee that every
    // itinerary confirmation appears as an agenda item — append any that the AI
    // left out, so no confirmation is ever missed.
    const norm = (s: string) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    const haystacks = aiItems.map(it => norm(`${it.location} ${it.toPoint ?? ''} ${it.details ?? ''}`))

    const appended: any[] = []
    const checked = (data.itineraryItems ?? [])
      .map(it => ({ it, title: String(it.title ?? '').trim() }))
      .filter(c => c.title && c.it.date)
      .map(c => {
        const key    = norm(c.title)
        const tokens = key.split(' ').filter(t => t.length > 3)
        const covered = haystacks.some(h => {
          if (key && h.includes(key)) return true
          if (!tokens.length) return false
          const hits = tokens.filter(t => h.includes(t)).length
          return hits / tokens.length >= 0.6
        })
        return { ...c, covered }
      })
    // An airport line the AI wrote in its own words is still on the chart when a
    // same-day airport row goes the same way (VN43915: two departure drops).
    const airportCovered = airportCoveredSources(
      checked.map(c => ({ date: c.it.date, title: c.title, textCovered: c.covered })),
      aiItems,
    )
    for (let idx = 0; idx < checked.length; idx++) {
      const { it, title, covered } = checked[idx]
      if (covered || airportCovered.has(idx)) continue

      const sic = SHARED_SERVICE_RE.test(title) && !PRIVATE_SERVICE_RE.test(title)
      // A title naming a transfer is a driven movement even when it also says
      // "leisure" ("Free day — private transfer to the beach"), so the transfer
      // wins. Same rule the classifier above applies.
      const moves = /\b(transfer|transport|pick[\s-]?up|drop[\s-]?off|by (car|coach|bus|van|vehicle)|private basis)\b/i.test(title)
      const own = !moves && /own arrangement|own basis|at leisure|free day|leisure|free time/i.test(title)
      const serviceType = sic ? 'SIC_TRANSFER' : own ? 'OWN_ARRANGEMENT' : 'PVT_TRANSFER'
      appended.push({
        date:        it.date,
        location:    data.tourDestination ?? '',
        fromPoint:   null,
        toPoint:     title,                              // full verbatim confirmation title
        details:     it.description ?? null,
        mealPlan:    null,
        meetingTime: serviceType === 'OWN_ARRANGEMENT' ? null : '08:00',
        timeFrom:    null,
        timeTo:      null,
        serviceType,
      })
    }

    const all = [...aiItems, ...appended]
    all.sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')))
    return all
  } catch {
    return []
  }
}

// Builds a minimal fallback agenda from raw booking data when OpenAI returns nothing.
function buildSkeletonAgenda(data: Awaited<ReturnType<typeof extractBookingFromEmail>>): any[] {
  if (!data.arrivalDate || !data.departureDate) return []

  const items: any[] = []

  // Arrival transfer
  const firstHotel = data.accommodations[0]?.hotel ?? 'Hotel'
  items.push({
    date:        data.arrivalDate,
    location:    'Arrival',
    fromPoint:   'Airport',
    toPoint:     firstHotel,
    details:     `Airport → ${firstHotel} transfer${data.paxAdults > 0 ? ` · ${data.paxAdults} Adults${data.paxChildren > 0 ? ` ${data.paxChildren} Children` : ''}` : ''}`,
    mealPlan:    null,
    meetingTime: null,
    serviceType: 'PVT_TRANSFER',
  })

  // One item per accommodation stay
  for (const acc of data.accommodations) {
    if (!acc.checkIn) continue
    items.push({
      date:        acc.checkIn,
      location:    acc.city ?? acc.hotel,
      fromPoint:   null,
      toPoint:     acc.hotel,
      details:     `Check-in ${acc.hotel}${acc.nights ? ` · ${acc.nights} night${acc.nights > 1 ? 's' : ''}` : ''}${acc.mealType ? ` · ${acc.mealType}` : ''}`,
      mealPlan:    acc.mealType ?? null,
      meetingTime: null,
      serviceType: 'OWN_ARRANGEMENT',
    })
  }

  // Flights as transfer items
  for (const flight of data.flights) {
    if (!flight.date) continue
    const depM = flight.depTime ? (() => {
      const [h, m] = flight.depTime!.split(':').map(Number)
      const total = h * 60 + m - 180
      const nh = Math.max(0, Math.floor(total / 60))
      const nm = ((total % 60) + 60) % 60
      return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`
    })() : null
    items.push({
      date:        flight.date,
      location:    flight.fromApt,
      fromPoint:   flight.fromApt,
      toPoint:     flight.toApt,
      details:     `Flight ${flight.flightNo}${flight.depTime ? ` dep ${flight.depTime}` : ''}${flight.arrTime ? ` arr ${flight.arrTime}` : ''}`,
      mealPlan:    null,
      meetingTime: depM,
      serviceType: 'PVT_TRANSFER',
    })
  }

  // Departure transfer
  const lastHotel = data.accommodations.at(-1)?.hotel ?? 'Hotel'
  if (data.departureDate !== data.arrivalDate) {
    items.push({
      date:        data.departureDate,
      location:    'Departure',
      fromPoint:   lastHotel,
      toPoint:     'Airport',
      details:     `${lastHotel} → Airport transfer`,
      mealPlan:    null,
      meetingTime: null,
      serviceType: 'PVT_TRANSFER',
    })
  }

  // Sort by date then location
  items.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  return items
}

async function getAutomationUserId(): Promise<string> {
  const user = await prisma.user.findFirst({
    where: { role: 'SUPER_ADMIN' },
    select: { id: true },
  })
  if (user?.id) return user.id

  const bt = await prisma.user.findFirst({
    where: { role: 'BT_USER' },
    select: { id: true },
  })
  if (bt?.id) return bt.id

  throw new Error('No automation user found')
}

// Flights, and any section a person has locked, go through data protection
// (lib/data-protection.ts) instead of being wiped — same as the OneDrive path.
async function replaceBookingChildren(
  bookingId: string,
  extracted: Awaited<ReturnType<typeof extractBookingFromEmail>>,
  opts: { actorId?: string; bookingRef?: string } = {},
) {
  const guard = await loadChildGuard(bookingId)
  const keepPassengers = guard.isLocked('passengers')
  const keepHotels     = guard.isLocked('accommodations')

  if (!keepPassengers) await prisma.passenger.deleteMany({ where: { bookingId } })
  if (!keepHotels)     await prisma.accommodation.deleteMany({ where: { bookingId } })
  await prisma.itineraryItem.deleteMany({ where: { bookingId } })
  await prisma.emergencyContact.deleteMany({ where: { bookingId } })

  if (!keepPassengers && extracted.passengers.length > 0) {
    await prisma.passenger.createMany({
      data: extracted.passengers.map(p => ({
        bookingId,
        name:           p.name,
        type:           (p.type === 'CHILD' ? 'CHILD' : 'ADULT') as 'ADULT' | 'CHILD',
        isLead:         p.isLead ?? false,
        age:            (p as Record<string, unknown>).age as number | null ?? null,
        passport:       (p as Record<string, unknown>).passport as string | null ?? null,
        nationality:    (p as Record<string, unknown>).nationality as string | null ?? null,
        contact:        (p as Record<string, unknown>).contact as string | null ?? null,
        mealPreference: (p as Record<string, unknown>).mealPreference as string | null ?? null,
      })),
    })
  }

  await resyncFlights(
    bookingId,
    extracted.flights.map(f => ({
      flightNo: f.flightNo,
      date: new Date(f.date),
      fromApt: f.fromApt,
      depTime: f.depTime ?? '',
      toApt: f.toApt,
      arrTime: f.arrTime ?? '',
      airline: f.airline ?? null,
      notes: null,
    })),
    { guard, source: 'mail', ...opts },
  )

  if (!keepHotels && extracted.accommodations.length > 0) {
    await prisma.accommodation.createMany({
      data: extracted.accommodations.map(a => ({
        bookingId,
        hotel: a.hotel,
        city: a.city,
        checkIn: new Date(a.checkIn),
        checkOut: new Date(a.checkOut),
        nights: a.nights,
        roomType: a.roomType ?? null,
        mealType: a.mealType ?? null,
        // Who holds the reservation, straight from the TC — the text heuristic in
        // `lib/own-arrangement.ts` is only a fallback for rows without it.
        ownArrangement: a.ownArrangement ?? false,
      })),
    })
  }

  if (extracted.itineraryItems.length > 0) {
    await prisma.itineraryItem.createMany({
      data: extracted.itineraryItems.map(item => ({
        bookingId,
        dayNo: item.dayNo,
        date: new Date(item.date),
        title: String(item.title ?? '').slice(0, 1000),
        description: item.description ?? null,
      })),
    })
  }

  if (extracted.emergencyContacts.length > 0) {
    await prisma.emergencyContact.createMany({
      data: extracted.emergencyContacts.map(ec => ({
        bookingId,
        name: ec.name,
        phone: ec.phone ?? null,
        role: ec.role ?? null,
      })),
    })
  }
}

export async function upsertAgenda(
  bookingId: string,
  bookingRef: string,
  extracted: Awaited<ReturnType<typeof extractBookingFromEmail>>,
  skipIfExists = false,
) {
  if (!extracted.arrivalDate || !extracted.departureDate) return 0

  // If the caller wants to preserve an already-generated agenda, skip
  if (skipIfExists) {
    const existing = await prisma.tourAgenda.findUnique({ where: { bookingId } })
    if (existing) return 0
  }

  // Agenda Confirmed seal: a new document never rebuilds a TE-confirmed chart.
  if (await agendaSealFor(bookingRef)) {
    await noteHeld(bookingRef, 'Mail / OneDrive rebuild', 'A new confirmation document would have rebuilt the whole movement chart')
    return 0
  }

  try {
    // Check if AI agenda generation is enabled (default: true)
    const agendaSetting = await prisma.systemSetting.findUnique({ where: { key: 'ai_auto_agenda_generate' } })
    const agendaAIEnabled = agendaSetting?.value !== 'false'

    // 1st attempt: AI-generated movement chart (skipped if setting is OFF)
    let agendaItems: any[] = agendaAIEnabled
      ? await buildAgendaItems(extracted, bookingRef)
      : []

    if (!agendaAIEnabled) {
      console.log(`[Automation] AI agenda generation disabled for ${bookingRef} — using skeleton only`)
    }

    // 2nd attempt (fallback): build a minimal skeleton from raw booking data
    if (!agendaItems.length) {
      console.warn(`[Automation] OpenAI returned no agenda items for ${bookingRef} — using skeleton fallback`)
      agendaItems = buildSkeletonAgenda(extracted)
    }

    if (!agendaItems.length) return 0

    // Same movement often arrives twice (structured transfer + TQ itinerary line)
    const beforeDedupe = agendaItems.length
    agendaItems = dedupeAgendaItems(agendaItems)
    if (agendaItems.length < beforeDedupe) {
      console.log(`[Automation] Removed ${beforeDedupe - agendaItems.length} duplicate agenda item(s) for ${bookingRef}`)
    }

    // A day whose confirmed lines are all own arrangement / leisure sells no
    // transfer — movements the model made up there are the guest's own (QA #12).
    // Same rule as AI Generate (lib/agenda-service-type.ts).
    {
      const ownDays = applyOwnArrangementDays(
        agendaItems,
        (extracted.itineraryItems ?? []) as { date: unknown; title?: unknown; description?: unknown }[],
        (extracted.accommodations ?? []) as OwnStay[],
        { dayHeaders: sellsTransfersByLine(detectCountryFromRef(bookingRef)), inclusions: extracted.packageIncludes },
      )
      agendaItems = ownDays.items
      if (ownDays.changed.length) {
        console.log(`[Automation] ${ownDays.changed.length} agenda row(s) set to Own Arrangement (no service sold that day) for ${bookingRef}`)
      }
    }

    if (detectCountryFromRef(bookingRef) === 'SRILANKA') {
      agendaItems = applySriLankaMovementDefaults(agendaItems)
    }

    // An airport transfer with no flight to time it from stays blank — not the
    // model's guess, and not the 09:00 default above. Same rule as AI Generate.
    {
      const flights = (extracted.flights ?? []) as unknown as LinkableFlight[]
      const pickupRules = await loadFlightPickupRules()
      agendaItems = agendaItems.map(item =>
        item.meetingTime && isUntimedAirportTransfer({
          date: String(item.date ?? ''),
          fromPoint: item.fromPoint, toPoint: item.toPoint,
          location: item.location, details: item.details, serviceType: item.serviceType,
        }, flights, pickupRules)
          ? { ...item, meetingTime: null }
          : item,
      )
    }

    // Start every movement with the confirmation's own description — the same
    // text the agenda screen's "Confirmation Descriptions" would load.
    const filled = await fillConfirmationDescriptions(bookingRef, agendaItems, {
      arrivalDate: extracted.arrivalDate,
      fallback: extracted.itineraryItems,
    })
    agendaItems = filled.items
    if (filled.replaced) {
      console.log(`[Automation] ${filled.replaced} agenda description(s) set from the confirmation for ${bookingRef} (${filled.source})`)
    }

    // A morning tour and an evening tour on one day must not both start at
    // 08:00 (QA #3). Same pass as AI Generate — lib/agenda-same-day-times.ts.
    {
      const timed = fixSameDayTimes(agendaItems, { sameDayRule: detectCountryFromRef(bookingRef) !== 'SRILANKA' })
      agendaItems = timed.items
      if (timed.changes.length) {
        console.log(`[Automation] same-day times fixed on ${timed.changes.length} agenda row(s) for ${bookingRef}`)
      }
      // A tour from the new hotel cannot start before the airport pickup (VN43661).
      const landed = fixToursBeforeArrival(agendaItems)
      agendaItems = landed.items
      if (landed.changes.length) {
        console.log(`[Automation] ${landed.changes.length} tour(s) timed before the airport pickup fixed for ${bookingRef}`)
      }
    }

    let agenda = await prisma.tourAgenda.findUnique({ where: { bookingId } })
    if (!agenda) {
      agenda = await prisma.tourAgenda.create({ data: { bookingId } })
    } else {
      await prisma.agendaItem.deleteMany({ where: { agendaId: agenda.id } })
    }

    // Settings → Leisure Days: decide each row's leisure mark now, so a "Day at
    // leisure" row never reaches the driver count as pending.
    const leisureAuto = await leisureAutoEnabled().catch(() => false)

    for (const item of agendaItems as any[]) {
      if (!item.date) continue
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (prisma.agendaItem as any).create({
          data: {
            agendaId:    agenda.id,
            date:        new Date(item.date),
            location:    item.location ?? '',
            fromPoint:   item.fromPoint ?? null,
            toPoint:     item.toPoint ?? null,
            details:     item.details ?? null,
            mealPlan:    item.mealPlan ?? null,
            meetingTime: item.meetingTime ?? null,
            timeFrom:    item.timeFrom ?? null,
            timeTo:      item.timeTo ?? null,
            serviceType: item.serviceType ?? 'OWN_ARRANGEMENT',
            isLeisure:   typeof item.isLeisure === 'boolean'
              ? item.isLeisure
              : autoLeisureFlag({ ...item, serviceType: item.serviceType ?? 'OWN_ARRANGEMENT' }, leisureAuto),
          },
        })
      } catch (itemErr) {
        console.error(`[Automation] Failed to save agenda item for ${bookingRef}:`, itemErr)
      }
    }

    return agendaItems.length
  } catch (err) {
    console.error(`[Automation] Agenda generation failed for ${bookingRef}:`, err)
    return 0
  }
}

async function syncTourConfirmation(
  extracted: Awaited<ReturnType<typeof extractBookingFromEmail>>,
  createdById: string,
): Promise<SyncResult> {
  // Split TC Tour Ref: may embed IS Number after || or " / "; CNTL part goes to cntlNumber
  const { tourRef: tcTourRef, isNumber: embeddedIsNumber, cntlNumber: embeddedCntlNumber } = splitTourRef(extracted.bookingRef as string | null)

  // Prefer explicitly extracted IS Number (from "IS Number:" label in body via regex override,
  // or AI extraction). Fall back to IS number embedded in Tour Ref via || or " / " separator.
  // Do NOT fall back to tcTourRef even if it matches the IS pattern — agent codes like VN473119
  // look like IS numbers but are not.
  const resolvedIsNumber: string | null =
    (extracted.isNumber as string | null) ??
    embeddedIsNumber ??
    null

  // CNTL number: from AI extraction or embedded in TC Tour Ref
  const resolvedCntlNumber: string | null = extracted.cntlNumber ?? embeddedCntlNumber ?? null

  // Non-CNTL, non-IS agent reference (agent's own booking ID like "402007769660")
  // tcTourRef must not be an IS Number — if GPT put the IS number in bookingRef, splitTourRef
  // returns it as tourRef, but it should go to isNumber, not agentBookingId.
  const tcTourRefIsIsNumber = tcTourRef ? IS_NUMBER_RE.test(tcTourRef) : false
  const resolvedAgentBookingId: string | null =
    (tcTourRef && !tcTourRefIsIsNumber ? tcTourRef : null) ??
    (extracted.agentBookingId as string | null) ??
    null

  // Try to find an existing booking to update (e.g. amendment of an existing TC):
  // 1. Match by cntlNumber (most specific for quotation-based TCs)
  // 2. Match by agentBookingId (non-CNTL agent refs, or legacy CNTL stored before new field)
  // 3. Match by isNumber
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let existing = resolvedCntlNumber
    ? await (prisma.booking.findFirst as any)({ where: { cntlNumber: resolvedCntlNumber } })
    : null
  if (!existing && resolvedAgentBookingId) {
    existing = await prisma.booking.findFirst({ where: { agentBookingId: resolvedAgentBookingId } })
  }
  if (!existing && resolvedIsNumber) {
    existing = await prisma.booking.findFirst({ where: { isNumber: resolvedIsNumber }, orderBy: { createdAt: 'desc' } })
  }

  // Prefer IS number as bookingRef; fall back to AH-prefixed ref for new bookings
  const bookingRef = existing?.bookingRef ?? generateRef(resolvedIsNumber)
  const isNew = !existing

  if (!extracted.arrivalDate || !extracted.departureDate) {
    throw new Error(`Missing arrival/departure dates for tour confirmation ${bookingRef}`)
  }

  // Detect country from IS number prefix (VN/IS/SG/MY), TC Tour Ref, or email text
  const detectedCountry =
    (resolvedIsNumber ? detectCountryFromRef(resolvedIsNumber) : null) ??
    (tcTourRef        ? detectCountryFromRef(tcTourRef)         : null) ??
    (extracted as any)._detectedCountry ??
    null

  const bookingData = {
    bookingRef,
    agentBookingId:   resolvedAgentBookingId,
    cntlNumber:       resolvedCntlNumber,
    agent:            extracted.agent ?? 'Unknown Agent',
    fileHandler:      extracted.fileHandler,
    arrivalDate:      new Date(extracted.arrivalDate),
    departureDate:    new Date(extracted.departureDate),
    paxAdults:        extracted.paxAdults,
    paxChildren:      extracted.paxChildren,
    quotedTotal:      extracted.quotedTotal ?? 0,
    currency:         normalizeCurrencyCode(extracted.currency),
    terms:            extracted.terms,
    exclusions:       extracted.exclusions,
    valueAddedServices: extracted.valueAddedServices ?? undefined,
    packageIncludes:    extracted.packageIncludes    ?? undefined,
    packageExcludes:    extracted.packageExcludes    ?? undefined,
    importantNotes:     extracted.importantNotes     ?? undefined,
    tips:               extracted.tips               ?? undefined,
    otherNote:          extracted.otherNote          ?? undefined,
    clientRequest:      extracted.clientRequest      ?? undefined,
    agentEmail:       extracted.agentEmail,
    agentPhone:       extracted.agentPhone,
    agentWhatsapp:    extracted.agentWhatsapp,
    agentCountry:     extracted.agentCountry,
    agentAddress:     extracted.agentAddress,
    contactEmail:     extracted.contactEmail,
    contactPhone:     extracted.contactPhone,
    contactWhatsapp:  extracted.contactWhatsapp,
    contactCountry:   extracted.contactCountry,
    contactAddress:   extracted.contactAddress,
    operationCountry: detectedCountry ?? undefined,
    status:           'GT_REVIEW' as const,
    // TC-specific fields
    isNumber:           resolvedIsNumber            ?? undefined,
    dealName:           extracted.dealName         ?? undefined,
    tourDestination:    extracted.tourDestination  ?? undefined,
    chauffeurContact:   extracted.chauffeurContact ?? undefined,
    languagePreference: extracted.languagePreference ?? undefined,
    specialOccasions:   extracted.specialOccasions ?? undefined,
    checkedBy:          extracted.checkedBy        ?? undefined,
    reconfirmBy:        extracted.reconfirmBy      ?? undefined,
    ...(isNew ? { createdById } : {}),
  }

  // Amendment of an existing booking: snapshot the current state as its version
  // before we overwrite it, so the previous version is preserved (V1 → V2 …).
  if (!isNew && existing) {
    await recordAmendmentVersion(existing.id, { createdById, source: 'mail' })
  }

  const booking = isNew
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ? await (prisma.booking.create as any)({ data: { ...bookingData, createdById } })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    : await (prisma.booking.update as any)({
      where: { bookingRef },
      data: {
        agentBookingId:     bookingData.agentBookingId,
        cntlNumber:         bookingData.cntlNumber,
        agent:              bookingData.agent,
        fileHandler:        bookingData.fileHandler,
        arrivalDate:        bookingData.arrivalDate,
        departureDate:      bookingData.departureDate,
        paxAdults:          bookingData.paxAdults,
        paxChildren:        bookingData.paxChildren,
        quotedTotal:        bookingData.quotedTotal,
        currency:           bookingData.currency,
        terms:              bookingData.terms,
        exclusions:         bookingData.exclusions,
        valueAddedServices: bookingData.valueAddedServices,
        packageIncludes:    bookingData.packageIncludes,
        packageExcludes:    bookingData.packageExcludes,
        importantNotes:     bookingData.importantNotes,
        tips:               bookingData.tips,
        otherNote:          bookingData.otherNote,
        clientRequest:      bookingData.clientRequest,
        agentEmail:         bookingData.agentEmail,
        agentPhone:         bookingData.agentPhone,
        agentWhatsapp:      bookingData.agentWhatsapp,
        agentCountry:       bookingData.agentCountry,
        agentAddress:       bookingData.agentAddress,
        contactEmail:       bookingData.contactEmail,
        contactPhone:       bookingData.contactPhone,
        contactWhatsapp:    bookingData.contactWhatsapp,
        contactCountry:     bookingData.contactCountry,
        contactAddress:     bookingData.contactAddress,
        isNumber:           bookingData.isNumber,
        dealName:           bookingData.dealName,
        tourDestination:    bookingData.tourDestination,
        chauffeurContact:   bookingData.chauffeurContact,
        languagePreference: bookingData.languagePreference,
        specialOccasions:   bookingData.specialOccasions,
        checkedBy:          bookingData.checkedBy,
        reconfirmBy:        bookingData.reconfirmBy,
        // Forward-only lifecycle: an amendment must never drag a booking that
        // has already advanced past review back to GT_REVIEW.
        status: statusAfterAmendment(existing!.status),
      },
    })

  await replaceBookingChildren(booking.id, extracted, { actorId: createdById, bookingRef })

  const agendaItems = await upsertAgenda(booking.id, bookingRef, extracted)

  // Record the version: bump to the next version on amendment, or write the
  // initial v1 snapshot for a brand-new booking.
  if (isNew) {
    await snapshotInitialVersion(booking.id, { createdById, source: 'mail' })
  } else {
    await bumpVersionAndSnapshot(booking.id, { createdById, source: 'mail' })
  }

  // ── Terminal output ───────────────────────────────────────────────────────
  console.log(`[Mail]  Booking ref  : ${bookingRef}  (${isNew ? 'CREATED NEW' : 'UPDATED existing'})`)
  mailLog('Agent',        extracted.agent)
  mailLog('Deal',         extracted.dealName)
  mailLog('Destination',  extracted.tourDestination)
  mailLog('Arrive',       extracted.arrivalDate)
  mailLog('Depart',       extracted.departureDate)
  mailLog('Pax',          `${extracted.paxAdults} adult${extracted.paxAdults !== 1 ? 's' : ''}${extracted.paxChildren ? ` + ${extracted.paxChildren} child${extracted.paxChildren !== 1 ? 'ren' : ''}` : ''}`)
  mailLog('Passengers',   extracted.passengers.length ? extracted.passengers.map(p => p.name).join(', ') : null)
  mailLog('Flights',      extracted.flights.length ? `${extracted.flights.length} flight(s)` : null)
  mailLog('Hotels',       extracted.accommodations.length ? extracted.accommodations.map(a => a.hotel).join(' → ') : null)
  mailLog('Agenda items', agendaItems > 0 ? `${agendaItems} generated` : 'none')
  console.log(`[Mail]  ✓ DONE${SEP.slice(8)}\n`)
  // ─────────────────────────────────────────────────────────────────────────

  await logActivity({
    userId: createdById,
    action: ACTION.BOOKING_CREATED,
    entityType: 'Booking',
    entityId: booking.id,
    details: { source: 'email', emailType: 'TOUR_CONFIRMATION', bookingRef, agendaItems, pnlLines: 0 },
  })

  return {
    bookingRef,
    bookingId: booking.id,
    mode: 'TOUR_CONFIRMATION',
    isNew,
    pnlLines: 0,
    agendaItems,
    status: 'GT_REVIEW' as const,
  }
}

async function syncPnL(
  extracted: Awaited<ReturnType<typeof extractBookingFromEmail>>,
  attachments: EmailAttachment[],
  createdById: string,
): Promise<SyncResult> {
  // Parse XLSX once up-front so we get both the booking ref and the line items
  const xlsxAttachment = pickAttachment(attachments, ['.xlsx', '.xls'])
  let xlsxParsed: ReturnType<typeof parsePNLXlsx> | null = null
  if (xlsxAttachment) {
    try { xlsxParsed = parsePNLXlsx(xlsxAttachment.buffer) } catch { /* ignore parse errors */ }
  }

  // Prefer the ref embedded in the XLSX (row 1, col 1) over the OpenAI extraction
  const rawTcRef = (xlsxParsed?.bookingRef ?? extracted.bookingRef ?? '') as string

  // Split || or " / " from PNL Tour Ref to get IS Number too
  const { tourRef: pnlTourRef, isNumber: pnlEmbeddedIsNumber } = splitTourRef(rawTcRef || null)
  const pnlIsNumber: string | null = (extracted.isNumber as string | null) ?? pnlEmbeddedIsNumber ?? null

  // Match in order:
  // 1. agentBookingId = TC Tour Ref (most reliable since we now always store TC Tour Ref there)
  // 2. isNumber = extracted IS Number from PNL
  // 3. bookingRef exact/numeric fallback (legacy AH-ref bookings)
  let booking = pnlTourRef
    ? await prisma.booking.findFirst({ where: { agentBookingId: pnlTourRef }, orderBy: { createdAt: 'desc' } })
    : null
  if (!booking && pnlIsNumber) {
    booking = await prisma.booking.findFirst({ where: { isNumber: pnlIsNumber }, orderBy: { createdAt: 'desc' } }) ?? null
  }
  if (!booking && rawTcRef) {
    // Legacy numeric fallback
    const numericPart = rawTcRef.replace(/[^0-9]/g, '')
    if (numericPart.length >= 4) {
      booking = await prisma.booking.findFirst({
        where: { bookingRef: { endsWith: numericPart } },
        orderBy: { createdAt: 'desc' },
      }) ?? null
      if (!booking) {
        booking = await prisma.booking.findFirst({
          where: { bookingRef: { startsWith: numericPart } },
          orderBy: { createdAt: 'desc' },
        }) ?? null
      }
    }
  }

  // Use IS number as bookingRef when found; fall back to raw Tour No / AH ref.
  // This ensures PNL bookings get the same IS-number-based ref as TC bookings.
  const bookingRef =
    booking?.bookingRef ??
    (pnlIsNumber && IS_NUMBER_RE.test(pnlIsNumber) ? pnlIsNumber : null) ??
    rawTcRef

  if (!booking) {
    // PNL emails never contain travel dates — they only carry cost data.
    // Return PNL_WAITING so the caller stores the email for retry (without writing
    // the dedup key). When the TQ booking arrives the cron will re-process it.
    if (!extracted.arrivalDate || !extracted.departureDate) {
      const waitingRef = pnlIsNumber ?? rawTcRef
      console.log(`[Mail]  PNL "${waitingRef}" — no matching booking yet, will retry when TQ arrives`)
      return {
        bookingRef: waitingRef,
        bookingId:  '',
        mode:       'PNL' as const,
        isNew:      false,
        pnlLines:   0,
        agendaItems: 0,
        status:     'PNL_WAITING' as const,
      }
    }

    const created = await prisma.booking.create({
      data: {
        bookingRef,
        isNumber:       pnlIsNumber ?? undefined,
        agentBookingId: extracted.agentBookingId,
        agent: extracted.agent ?? 'Unknown Agent',
        fileHandler: extracted.fileHandler,
        arrivalDate: new Date(extracted.arrivalDate),
        departureDate: new Date(extracted.departureDate),
        paxAdults: extracted.paxAdults,
        paxChildren: extracted.paxChildren,
        quotedTotal: extracted.quotedTotal ?? 0,
        currency: normalizeCurrencyCode(extracted.currency),
        terms: extracted.terms,
        exclusions: extracted.exclusions,
        agentEmail: extracted.agentEmail,
        agentPhone: extracted.agentPhone,
        agentWhatsapp: extracted.agentWhatsapp,
        agentCountry: extracted.agentCountry,
        agentAddress: extracted.agentAddress,
        contactEmail: extracted.contactEmail,
        contactPhone: extracted.contactPhone,
        contactWhatsapp: extracted.contactWhatsapp,
        contactCountry: extracted.contactCountry,
        contactAddress: extracted.contactAddress,
        status: 'GT_REVIEW',
        createdById,
      },
    })

    await replaceBookingChildren(created.id, extracted, { actorId: createdById, bookingRef })
    await logActivity({
      userId: createdById,
      action: ACTION.BOOKING_CREATED,
      entityType: 'Booking',
      entityId: created.id,
      details: { source: 'email', emailType: 'PNL', bookingRef, agendaItems: 0, pnlLines: 0 },
    })
  }

  const fullBooking = await prisma.booking.findUnique({
    where: { bookingRef },
    include: { pnl: { include: { lineItems: { orderBy: { sortOrder: 'asc' } } } } },
  })

  if (!fullBooking) {
    throw new Error(`Unable to load booking ${bookingRef} for PNL sync`)
  }

  let pnlLines = extracted.pnlLines ?? []
  let paxAdults = extracted.paxAdults
  let paxChildren = extracted.paxChildren

  if (xlsxParsed) {
    paxAdults = xlsxParsed.paxAdults || paxAdults
    paxChildren = xlsxParsed.paxChildren || paxChildren
    pnlLines = xlsxParsed.lineItems.map(item => ({
      activity: item.activity,
      category: item.category,
      mmtRate: item.mmtRate,
      sicRate: item.sicRate,
      pvtRatePP: item.pvtRatePP,
      adEntrance: item.adEntrance,
      chEntrance: item.chEntrance,
      otherRate: item.otherRate,
    }))
  }

  if (pnlLines.length > 0 && process.env.OPENAI_API_KEY) {
    const classifySetting = await prisma.systemSetting.findUnique({ where: { key: 'ai_pnl_auto_classify' } })
    const classifyEnabled = classifySetting?.value !== 'false'
    if (classifyEnabled) {
      try {
        const aiCats = await classifyPNLCategories(pnlLines.map(l => l.activity))
        pnlLines = pnlLines.map((l, i) => ({ ...l, category: aiCats[i] ?? l.category }))
      } catch {
        // Keep extracted categories when classification fails.
      }
    } else {
      console.log('[Automation] AI PNL classify disabled — keeping keyword-based categories')
    }
  }

  let pnl = await prisma.pNL.findUnique({ where: { bookingId: fullBooking.id } })
  if (!pnl) {
    pnl = await prisma.pNL.create({
      data: { bookingId: fullBooking.id, paxAdults, paxChildren },
    })
  } else {
    pnl = await prisma.pNL.update({
      where: { id: pnl.id },
      data: { paxAdults, paxChildren },
    })
  }

  await prisma.ticket.updateMany({
    where: { bookingId: fullBooking.id, activated: false },
    data: { pnlLineId: null },
  })
  await prisma.pNLLineItem.deleteMany({ where: { pnlId: pnl.id } })

  const createdLines = []
  for (let i = 0; i < pnlLines.length; i++) {
    const line = pnlLines[i]
    const created = await prisma.pNLLineItem.create({
      data: {
        pnlId: pnl.id,
        activity: line.activity,
        category: line.category as any,
        mmtRate: line.mmtRate,
        sicRate: line.sicRate,
        pvtRatePP: line.pvtRatePP,
        adEntrance: line.adEntrance,
        chEntrance: line.chEntrance,
        otherRate: line.otherRate,
        sortOrder: i,
      },
    })
    createdLines.push(created)

    if (TICKETABLE_CATEGORIES.has(line.category)) {
      await prisma.ticket.create({
        data: {
          bookingId: fullBooking.id,
          pnlLineId: created.id,
          type: line.activity,
          qty: paxAdults + paxChildren,
          currency: fullBooking.currency ?? 'USD',
          status: 'DRAFT',
          activated: false,
        },
      })
    }
  }

  if (fullBooking.status === 'DRAFT') {
    await prisma.booking.update({
      where: { id: fullBooking.id },
      data: { status: 'GT_REVIEW' },
    })
  }

  // ── Terminal output ───────────────────────────────────────────────────────
  console.log(`[Mail]  Booking ref  : ${bookingRef}`)
  mailLog('Pax',       `${paxAdults} adult${paxAdults !== 1 ? 's' : ''}${paxChildren ? ` + ${paxChildren} child${paxChildren !== 1 ? 'ren' : ''}` : ''}`)
  mailLog('PNL lines',  createdLines.length.toString())
  for (const line of pnlLines.slice(0, 15)) {
    console.log(`[Mail]    ${String(line.category).padEnd(14)}  ${line.activity}`)
  }
  if (pnlLines.length > 15) console.log(`[Mail]    ... and ${pnlLines.length - 15} more`)
  console.log(`[Mail]  ✓ DONE${SEP.slice(8)}\n`)
  // ─────────────────────────────────────────────────────────────────────────

  await logActivity({
    userId: createdById,
    action: ACTION.BOOKING_UPDATED,
    entityType: 'Booking',
    entityId: fullBooking.id,
    details: { source: 'email', emailType: 'PNL', bookingRef, pnlLines: createdLines.length },
  })

  return {
    bookingRef,
    bookingId: fullBooking.id,
    mode: 'PNL',
    isNew: false,
    pnlLines: createdLines.length,
    agendaItems: 0,
    status: 'GT_REVIEW' as const,
  }
}

export async function processIncomingMail(
  email: ProcessedEmail,
  type: MailboxKind,
  attachments: EmailAttachment[] = [],
): Promise<SyncResult> {
  const normalizedType = normalizeType(type)

  // ── Print header so every email is visible in the terminal immediately ───
  mailHeader(normalizedType, email.subject, email.from, email.fromName)
  if (attachments.length > 0) {
    console.log(`[Mail]  Attachments  : ${attachments.map(a => a.name).join(', ')}`)
  }
  console.log(`[Mail]  Extracting data via OpenAI...`)
  // ─────────────────────────────────────────────────────────────────────────

  const createdById = await getAutomationUserId()

  // If PNL mail extraction is disabled, skip without calling OpenAI
  if (normalizedType === 'PNL') {
    const pnlSetting = await prisma.systemSetting.findUnique({ where: { key: 'ai_pnl_auto_extract' } })
    if (pnlSetting?.value === 'false') {
      console.log(`[Mail]  PNL skipped — ai_pnl_auto_extract is OFF${SEP.slice(8)}\n`)
      return { bookingRef: '', bookingId: '', mode: 'PNL', isNew: false, pnlLines: 0, agendaItems: 0, status: 'GT_REVIEW' as const }
    }
  }

  const extracted = await extractBookingFromEmail(email.rawBody, normalizedType, email.subject)

  // Attach detected country to extracted object so syncTourConfirmation can use it
  if (normalizedType === 'TOUR_CONFIRMATION') {
    const country = detectCountryFromText(email.subject, email.rawBody)
    ;(extracted as any)._detectedCountry = country
    return syncTourConfirmation(extracted, createdById)
  }

  return syncPnL(extracted, attachments, createdById)
}

export async function processMailboxEmail(
  email: ProcessedEmail,
  type: MailboxKind,
  attachments: EmailAttachment[] = [],
): Promise<{ bookingRef: string; bookingId: string; pnlLines: number; agendaItems: number; status: string }> {
  const result = await processIncomingMail(email, type, attachments)
  return {
    bookingRef:  result.bookingRef,
    bookingId:   result.bookingId,
    pnlLines:    result.pnlLines,
    agendaItems: result.agendaItems,
    status:      result.status,
  }
}
